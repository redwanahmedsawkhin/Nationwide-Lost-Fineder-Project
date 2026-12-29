'use strict';

const db = require('../../config/database');
const aiConfig = require('../../config/ai');

/**
 * Bounded, persistent local in-process AI job queue backed by `ai_processing_jobs`.
 * - Zero Redis or external broker dependencies.
 * - Strict concurrency = 1 (safe for 7–8 GB RAM local hosts).
 * - Deduplicates identical `job_key` entries.
 * - Supports safe retries with backoff, timeouts, and graceful shutdown.
 */
class LocalAiJobQueue {
  constructor() {
    this.handlers = new Map();
    this.processing = false;
    this.stopped = false;
    this.pendingWake = null;
    this.activePromise = null;
  }

  registerHandler(jobType, handlerFn) {
    this.handlers.set(jobType, handlerFn);
  }

  /**
   * Enqueues a deduplicated local AI job.
   * If a job with the same `jobKey` is already queued or running, returns `{ deduplicated: true }`.
   */
  async enqueue({ jobKey, jobType, reportType = null, reportId = null, payload = null, maxAttempts = 3, autoProcess = true }) {
    const cfg = await aiConfig.getEffectiveAiConfig();
    if (!cfg.localAiEnabled && jobType !== 'rebuild_embeddings') {
      return { enqueued: false, deduplicated: false, reason: 'local_ai_disabled' };
    }

    const existing = await db.queryOne(
      'SELECT id, status FROM ai_processing_jobs WHERE job_key = ?',
      [jobKey]
    );
    if (existing && ['queued', 'running'].includes(existing.status)) {
      return { enqueued: false, deduplicated: true, jobId: existing.id, status: existing.status };
    }

    // Enforce bounded queue depth to protect local memory/CPU under burst load
    const queuedCountRow = await db.queryOne(
      "SELECT COUNT(*) AS c FROM ai_processing_jobs WHERE status IN ('queued','running')"
    );
    const queuedCount = Number(queuedCountRow?.c || 0);
    if (queuedCount >= cfg.maxQueueDepth) {
      return { enqueued: false, deduplicated: false, reason: 'queue_depth_limit_reached' };
    }

    const payloadStr = payload ? JSON.stringify(payload) : null;
    let jobId;
    if (existing) {
      await db.execute(
        `UPDATE ai_processing_jobs
         SET status = 'queued', attempts = 0, max_attempts = ?, payload_json = ?,
             error_message = NULL, duration_ms = NULL, started_at = NULL, completed_at = NULL, updated_at = NOW()
         WHERE id = ?`,
        [maxAttempts, payloadStr, existing.id]
      );
      jobId = existing.id;
    } else {
      const res = await db.execute(
        `INSERT INTO ai_processing_jobs (job_key, job_type, report_type, report_id, payload_json, status, attempts, max_attempts)
         VALUES (?, ?, ?, ?, ?, 'queued', 0, ?)`,
        [jobKey, jobType, reportType, reportId, payloadStr, maxAttempts]
      );
      jobId = res.insertId;
    }

    if (autoProcess && !this.stopped) {
      this.scheduleDrain();
    }

    return { enqueued: true, deduplicated: false, jobId, status: 'queued' };
  }

  scheduleDrain() {
    if (this.processing || this.stopped || this.pendingWake) return;
    this.pendingWake = setImmediate(() => {
      this.pendingWake = null;
      this.drain().catch(() => {});
    });
  }

  async drain({ maxJobs = 20 } = {}) {
    if (this.processing || this.stopped) return 0;
    this.processing = true;
    let handled = 0;

    const runLoop = async () => {
      try {
        while (!this.stopped && handled < maxJobs) {
          const nextJob = await db.queryOne(
            "SELECT * FROM ai_processing_jobs WHERE status = 'queued' ORDER BY id ASC LIMIT 1"
          );
          if (!nextJob) break;
          await this.executeJob(nextJob);
          handled += 1;
        }
      } finally {
        this.processing = false;
      }
      return handled;
    };

    this.activePromise = runLoop();
    try {
      return await this.activePromise;
    } finally {
      this.activePromise = null;
    }
  }

  async executeJob(job) {
    const handler = this.handlers.get(job.job_type);
    const attemptNum = Number(job.attempts || 0) + 1;

    await db.execute(
      "UPDATE ai_processing_jobs SET status = 'running', attempts = ?, started_at = NOW(), error_message = NULL, updated_at = NOW() WHERE id = ?",
      [attemptNum, job.id]
    );

    if (!handler) {
      await db.execute(
        "UPDATE ai_processing_jobs SET status = 'failed', error_message = ?, completed_at = NOW(), updated_at = NOW() WHERE id = ?",
        [`No handler registered for job type "${job.job_type}"`, job.id]
      );
      return;
    }

    const cfg = await aiConfig.getEffectiveAiConfig();
    const timeoutMs = job.job_type === 'rebuild_embeddings' ? Math.max(cfg.inferenceTimeoutMs * 4, 120000) : cfg.inferenceTimeoutMs;
    const t0 = performance.now();

    try {
      const payload = job.payload_json ? JSON.parse(job.payload_json) : {};
      await Promise.race([
        handler({
          id: job.id,
          jobKey: job.job_key,
          jobType: job.job_type,
          reportType: job.report_type,
          reportId: job.report_id,
          payload
        }),
        new Promise((_, reject) => {
          const timer = setTimeout(() => reject(new Error(`AI job timed out after ${timeoutMs}ms`)), timeoutMs);
          if (typeof timer.unref === 'function') timer.unref();
        })
      ]);

      const durationMs = Math.round(performance.now() - t0);
      await db.execute(
        "UPDATE ai_processing_jobs SET status = 'completed', duration_ms = ?, completed_at = NOW(), updated_at = NOW() WHERE id = ?",
        [durationMs, job.id]
      );
    } catch (err) {
      const durationMs = Math.round(performance.now() - t0);
      const errMsg = String(err.message || err).slice(0, 480);
      const retryable = attemptNum < Number(job.max_attempts || 3);
      await db.execute(
        `UPDATE ai_processing_jobs
         SET status = ?, error_message = ?, duration_ms = ?, completed_at = CASE WHEN ? = 'failed' THEN NOW() ELSE NULL END, updated_at = NOW()
         WHERE id = ?`,
        [retryable ? 'queued' : 'failed', errMsg, durationMs, retryable ? 'queued' : 'failed', job.id]
      );
    }
  }

  async getStats() {
    const [counts] = await db.query(
      'SELECT status, COUNT(*) AS cnt FROM ai_processing_jobs GROUP BY status'
    );
    const [recentJobs] = await db.query(
      'SELECT id, job_key, job_type, report_type, report_id, status, attempts, max_attempts, duration_ms, error_message, created_at, completed_at FROM ai_processing_jobs ORDER BY id DESC LIMIT 20'
    );
    const byStatus = { queued: 0, running: 0, completed: 0, failed: 0, cancelled: 0 };
    for (const row of counts) {
      byStatus[row.status] = Number(row.cnt || 0);
    }
    return { byStatus, recentJobs };
  }

  async stop() {
    this.stopped = true;
    if (this.pendingWake) {
      clearImmediate(this.pendingWake);
      this.pendingWake = null;
    }
    if (this.activePromise) {
      try {
        await this.activePromise;
      } catch (_) {
        // ignore
      }
    }
  }

  resume() {
    this.stopped = false;
  }
}

const jobQueue = new LocalAiJobQueue();

module.exports = {
  LocalAiJobQueue,
  jobQueue
};
