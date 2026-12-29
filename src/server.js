'use strict';

// Load root .env and centralized config BEFORE importing any database, session, or email services
const env = require('./config/environment');
const http = require('http');
const { Server } = require('socket.io');
const db = require('./config/database');
const sessionMiddleware = require('./config/session');
const { createApp } = require('./app');
const { runMigrations } = require('../database/migrate');
const notificationService = require('./services/notificationService');
const sessionControlService = require('./services/sessionControlService');
const chatController = require('./controllers/chatController');
const { socketChatLimiter } = require('./middleware/rateLimit');
const { jobQueue } = require('./services/ai/jobQueueService');
const modelManager = require('./services/ai/modelManager');

async function startServer() {
  await db.initDatabase();
  await runMigrations({ silent: true });

  const app = createApp();
  const server = http.createServer(app);
  const io = new Server(server, {
    cors: { origin: false }
  });

  // Share Express session middleware with Socket.IO for authenticated real-time sockets
  io.engine.use(sessionMiddleware);

  io.use(async (socket, next) => {
    try {
      const req = socket.request;
      const userId = req.session && req.session.userId;
      if (!userId) {
        return next(new Error('Authentication required for real-time connection.'));
      }
      const user = await db.queryOne(
        `SELECT u.id, u.full_name, r.name AS role_name, u.account_status, u.is_email_verified
         FROM users u JOIN roles r ON u.role_id = r.id
         WHERE u.id = ? AND u.deleted_at IS NULL`,
        [userId]
      );
      if (!user || user.account_status !== 'active' || !Number(user.is_email_verified)) {
        return next(new Error('Verified active account required.'));
      }
      socket.user = user;
      return next();
    } catch (err) {
      return next(err);
    }
  });

  io.on('connection', (socket) => {
    const user = socket.user;
    socket.join(`user:${user.id}`);

    socket.on('chat:join', async (conversationId, ack) => {
      try {
        const convId = Number(conversationId);
        const conv = await chatController.canAccessConversation(convId, user);
        if (!conv) {
          if (typeof ack === 'function') ack({ ok: false, error: 'Forbidden' });
          return;
        }
        socket.join(`conv:${convId}`);
        if (typeof ack === 'function') ack({ ok: true });
      } catch (err) {
        if (typeof ack === 'function') ack({ ok: false, error: err.message });
      }
    });

    socket.on('chat:send', async (payload, ack) => {
      try {
        const rate = socketChatLimiter.consume(`user:${user.id}`);
        if (!rate.allowed) {
          if (typeof ack === 'function') {
            ack({ ok: false, error: `Too many messages sent. Please wait ${rate.retryAfterSec}s before sending again.` });
          }
          return;
        }
        const convId = Number(payload && payload.conversationId);
        const body = payload && payload.body;
        const msg = await chatController.sendMessageInternal({
          conversationId: convId,
          sender: user,
          body
        });
        if (typeof ack === 'function') ack({ ok: true, message: msg });
      } catch (err) {
        if (typeof ack === 'function') ack({ ok: false, error: err.message });
      }
    });
  });

  notificationService.bindSocketIo(io);
  sessionControlService.bindSocketIo(io);
  chatController.bindSocketIo(io);

  server.listen(env.port, () => {
    console.log(`LostFinder Bangladesh running at http://localhost:${env.port} (env=${env.nodeEnv}, db=${db.getActiveClient()})`);
  });

  const gracefulShutdown = async () => {
    try {
      await jobQueue.stop();
      await modelManager.unloadAllModels();
    } catch (_) {
      // ignore cleanup errors on shutdown
    }
    server.close(() => {
      db.closeDatabase().finally(() => process.exit(0));
    });
  };
  process.once('SIGINT', gracefulShutdown);
  process.once('SIGTERM', gracefulShutdown);

  return { app, server, io };
}

if (require.main === module) {
  startServer().catch((err) => {
    console.error('[Server] Startup failed:', err);
    process.exit(1);
  });
}

module.exports = { startServer };
