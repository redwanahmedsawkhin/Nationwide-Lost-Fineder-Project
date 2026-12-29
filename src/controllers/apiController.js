'use strict';

const db = require('../config/database');
const env = require('../config/environment');
const privacyService = require('../services/privacyService');
const aiService = require('../services/aiService');
const smartSearch = require('../services/smartSearchService');
const categoryPredictionService = require('../services/ai/categoryPredictionService');
const ocrService = require('../services/ai/ocrService');
const { cleanupUploadedFiles } = require('../middleware/upload');

async function getDivisions(req, res, next) {
  try {
    const [rows] = await db.query('SELECT id, name, name_bn, latitude, longitude FROM divisions WHERE is_active = 1 ORDER BY name ASC');
    return res.json({ data: rows });
  } catch (err) {
    return next(err);
  }
}

async function getDistricts(req, res, next) {
  try {
    const divisionId = req.query.division_id ? Number(req.query.division_id) : null;
    const sql = divisionId
      ? 'SELECT id, division_id, name, name_bn, latitude, longitude FROM districts WHERE is_active = 1 AND division_id = ? ORDER BY name ASC'
      : 'SELECT id, division_id, name, name_bn, latitude, longitude FROM districts WHERE is_active = 1 ORDER BY name ASC';
    const [rows] = await db.query(sql, divisionId ? [divisionId] : []);
    return res.json({ data: rows });
  } catch (err) {
    return next(err);
  }
}

async function getUpazilas(req, res, next) {
  try {
    const districtId = Number(req.query.district_id || 0);
    if (!districtId) return res.json({ data: [] });
    const [rows] = await db.query(
      'SELECT id, district_id, name, name_bn FROM upazilas WHERE is_active = 1 AND district_id = ? ORDER BY name ASC',
      [districtId]
    );
    return res.json({ data: rows });
  } catch (err) {
    return next(err);
  }
}

async function getLocalAreas(req, res, next) {
  try {
    const upazilaId = Number(req.query.upazila_id || 0);
    if (!upazilaId) return res.json({ data: [] });
    const [rows] = await db.query(
      'SELECT id, upazila_id, name, name_bn FROM local_areas WHERE is_active = 1 AND upazila_id = ? ORDER BY name ASC',
      [upazilaId]
    );
    return res.json({ data: rows });
  } catch (err) {
    return next(err);
  }
}

async function getCategories(req, res, next) {
  try {
    const [rows] = await db.query('SELECT id, name, name_bn, slug, icon, description FROM categories WHERE is_active = 1 ORDER BY sort_order ASC');
    return res.json({ data: rows });
  } catch (err) {
    return next(err);
  }
}

async function searchReports(filters) {
  const {
    type = 'all',
    q = '',
    category_id = '',
    brand = '',
    color = '',
    division_id = '',
    district_id = '',
    upazila_id = '',
    date_from = '',
    date_to = '',
    status = '',
    sort = 'newest',
    page = 1,
    limit = 12
  } = filters;

  const safePage = Math.max(1, parseInt(page, 10) || 1);
  const safeLimit = Math.max(1, Math.min(50, parseInt(limit, 10) || 12));
  const offset = (safePage - 1) * safeLimit;
  const queryInfo = q ? smartSearch.analyzeSearchQuery(q) : null;
  const useSmartTextRanking = Boolean(queryInfo && queryInfo.normalized && !queryInfo.isCaseId);

  const buildBranch = (branchType, { includeTextTerms = true } = {}) => {
    const isLost = branchType === 'lost';
    const table = isLost ? 'lost_reports' : 'found_reports';
    const dateCol = isLost ? 'lost_date' : 'found_date';
    const timeCol = isLost ? 'lost_time' : 'found_time';
    const allowedPublicStatuses = ['published', 'matched', 'under_verification', 'recovered'];
    const conds = ['r.deleted_at IS NULL'];
    if (status && allowedPublicStatuses.includes(status)) {
      conds.push('r.report_status = ?');
    } else {
      conds.push("r.report_status IN ('published','matched','under_verification')");
    }
    // Exclude demo records from public listings & search results by default in production
    if (env.isProd || process.env.NODE_ENV === 'production' || filters.excludeDemo === true) {
      conds.push('r.is_demo = 0');
    }
    const params = [];
    if (status && allowedPublicStatuses.includes(status)) {
      params.push(status);
    }
    const isMysql = db.getActiveClient() === 'mysql';
    const colExpr = (col) => (isMysql ? col : `LOWER(${col})`);

    if (category_id) { conds.push('i.category_id = ?'); params.push(Number(category_id)); }
    if (brand) {
      const bClean = String(brand).trim();
      conds.push(`${colExpr('i.brand')} LIKE ?`);
      params.push(isMysql ? `${bClean}%` : `%${bClean.toLowerCase()}%`);
    }
    if (color) {
      const cClean = String(color).trim();
      conds.push(`${colExpr('i.color')} LIKE ?`);
      params.push(isMysql ? `%${cClean}%` : `%${cClean.toLowerCase()}%`);
    }
    if (division_id) { conds.push('r.division_id = ?'); params.push(Number(division_id)); }
    if (district_id) { conds.push('r.district_id = ?'); params.push(Number(district_id)); }
    if (upazila_id) { conds.push('r.upazila_id = ?'); params.push(Number(upazila_id)); }
    if (date_from) { conds.push(`r.${dateCol} >= ?`); params.push(date_from); }
    if (date_to) { conds.push(`r.${dateCol} <= ?`); params.push(date_to); }

    if (q && queryInfo) {
      if (queryInfo.isCaseId) {
        conds.push('r.case_id LIKE ?');
        params.push(`${queryInfo.original.toUpperCase()}%`);
      } else if (includeTextTerms) {
        const terms = queryInfo.expandedTerms.length > 0 ? queryInfo.expandedTerms.slice(0, 12) : [queryInfo.normalized];
        const termOrs = [];
        for (const t of terms) {
          const needle = isMysql ? `%${t}%` : `%${t.toLowerCase()}%`;
          termOrs.push(`(${colExpr('i.item_name')} LIKE ? OR ${colExpr('i.description')} LIKE ? OR ${colExpr("COALESCE(i.brand,'')")} LIKE ? OR ${colExpr("COALESCE(i.model,'')")} LIKE ? OR ${colExpr("COALESCE(i.color,'')")} LIKE ? OR ${colExpr('r.approximate_location')} LIKE ? OR ${colExpr('r.case_id')} LIKE ?)`);
          params.push(needle, needle, needle, needle, needle, needle, needle);
        }
        if (termOrs.length > 0) {
          conds.push(`(${termOrs.join(' OR ')})`);
        }
      }
    }

    const sql = `
      SELECT '${branchType}' AS report_type, r.id, r.case_id, r.item_id, r.division_id, r.district_id, r.upazila_id, r.local_area_id,
             r.approximate_location, r.latitude, r.longitude, r.${dateCol} AS event_date, r.${timeCol} AS event_time,
             r.report_status, r.is_demo, r.created_at, r.updated_at,
             i.category_id, i.item_name, i.brand, i.model, i.color, i.description,
             ${isLost ? 'i.unique_characteristics' : 'NULL AS unique_characteristics'},
             c.name AS category_name, c.icon AS category_icon,
             dv.name AS division_name, ds.name AS district_name, up.name AS upazila_name,
             usr.full_name AS reporter_name, usr.is_phone_verified AS reporter_phone_verified, usr.is_email_verified AS reporter_email_verified
      FROM ${table} r
      JOIN items i ON r.item_id = i.id
      JOIN categories c ON i.category_id = c.id
      JOIN divisions dv ON r.division_id = dv.id
      JOIN districts ds ON r.district_id = ds.id
      LEFT JOIN upazilas up ON r.upazila_id = up.id
      JOIN users usr ON r.user_id = usr.id
      WHERE ${conds.join(' AND ')}
    `;
    return { sql, params };
  };

  const assembleUnion = (opts) => {
    if (type === 'lost') return buildBranch('lost', opts);
    if (type === 'found') return buildBranch('found', opts);
    const b1 = buildBranch('lost', opts);
    const b2 = buildBranch('found', opts);
    return { sql: `${b1.sql} UNION ALL ${b2.sql}`, params: [...b1.params, ...b2.params] };
  };

  // Strictly whitelisted ORDER BY clauses
  const orderMap = {
    newest: 'created_at DESC',
    oldest: 'created_at ASC',
    event_desc: 'event_date DESC, created_at DESC',
    event_asc: 'event_date ASC, created_at DESC',
    relevance: 'created_at DESC'
  };
  const orderBy = orderMap[sort] || orderMap.newest;

  let total = 0;
  let rows = [];

  if (useSmartTextRanking) {
    // Bounded multilingual candidate selection (max 160 rows), with typo-tolerant fallback pool (max 120 rows)
    const primary = assembleUnion({ includeTextTerms: true });
    let [candidates] = await db.query(
      `SELECT * FROM (${primary.sql}) AS combined ORDER BY ${orderBy} LIMIT 160`,
      primary.params
    );
    if (candidates.length === 0) {
      const fuzzyPool = assembleUnion({ includeTextTerms: false });
      [candidates] = await db.query(
        `SELECT * FROM (${fuzzyPool.sql}) AS combined ORDER BY created_at DESC LIMIT 120`,
        fuzzyPool.params
      );
    }

    const scored = candidates
      .map((row) => ({ row, score: smartSearch.scoreReportRelevance(row, queryInfo) }))
      .filter((entry) => entry.score >= 18);

    if (sort === 'relevance' || sort === 'newest') {
      scored.sort((a, b) => (b.score - a.score) || (new Date(b.row.created_at) - new Date(a.row.created_at)));
    }
    total = scored.length;
    rows = scored.slice(offset, offset + safeLimit).map((e) => ({ ...e.row, _relevance_score: e.score }));
  } else {
    const u = assembleUnion({ includeTextTerms: true });
    const countRow = await db.queryOne(`SELECT COUNT(*) AS total FROM (${u.sql}) AS combined`, u.params);
    total = Number(countRow?.total || 0);
    const [paged] = await db.query(
      `SELECT * FROM (${u.sql}) AS combined ORDER BY ${orderBy} LIMIT ${safeLimit} OFFSET ${offset}`,
      u.params
    );
    rows = paged;
  }

  // Batch-fetch cover images for only the returned page of reports (eliminates correlated per-row subqueries)
  const coverMap = new Map();
  if (rows.length > 0) {
    const lostIds = rows.filter((r) => r.report_type === 'lost').map((r) => Number(r.id));
    const foundIds = rows.filter((r) => r.report_type === 'found').map((r) => Number(r.id));
    const imgQueries = [];
    if (lostIds.length > 0) {
      const ph = lostIds.map(() => '?').join(',');
      imgQueries.push(
        db.query(
          `SELECT report_type, report_id, filename FROM item_images
           WHERE report_type = 'lost' AND report_id IN (${ph}) AND storage_zone = 'public'
           ORDER BY id ASC`,
          lostIds
        )
      );
    }
    if (foundIds.length > 0) {
      const ph = foundIds.map(() => '?').join(',');
      imgQueries.push(
        db.query(
          `SELECT report_type, report_id, filename FROM item_images
           WHERE report_type = 'found' AND report_id IN (${ph}) AND storage_zone = 'public'
           ORDER BY id ASC`,
          foundIds
        )
      );
    }
    const imgResults = await Promise.all(imgQueries);
    for (const [imgRows] of imgResults) {
      for (const img of imgRows) {
        const key = `${img.report_type}:${img.report_id}`;
        if (!coverMap.has(key)) coverMap.set(key, img.filename);
      }
    }
  }

  const items = rows.map((row) => ({
    ...privacyService.serializePublicReport(
      {
        ...row,
        lost_date: row.event_date,
        lost_time: row.event_time,
        found_date: row.event_date,
        found_time: row.event_time
      },
      row.report_type
    ),
    cover_image: coverMap.get(`${row.report_type}:${row.id}`) || null
  }));

  return {
    items,
    pagination: {
      page: safePage,
      limit: safeLimit,
      total,
      totalPages: Math.max(1, Math.ceil(total / safeLimit))
    }
  };
}

async function getSearchPage(req, res, next) {
  try {
    const [categories] = await db.query('SELECT id, name, name_bn FROM categories WHERE is_active = 1 ORDER BY sort_order ASC');
    const [divisions] = await db.query('SELECT id, name, name_bn FROM divisions WHERE is_active = 1 ORDER BY name ASC');
    const result = await searchReports(req.query);

    return res.render('reports/search', {
      title: 'Search Lost & Found Items — LostFinder Bangladesh',
      categories,
      divisions,
      filters: req.query,
      items: result.items,
      pagination: result.pagination
    });
  } catch (err) {
    return next(err);
  }
}

async function apiSearch(req, res, next) {
  try {
    const result = await searchReports(req.query);
    return res.json(result);
  } catch (err) {
    return next(err);
  }
}

async function apiSearchSuggestions(req, res, next) {
  try {
    const q = String(req.query.q || '').trim().toLowerCase();
    if (q.length < 2) return res.json({ suggestions: [] });
    const like = `%${q}%`;
    const excludeDemo = env.isProd || process.env.NODE_ENV === 'production';
    const demoClause = excludeDemo
      ? `AND (
           EXISTS (SELECT 1 FROM lost_reports lr WHERE lr.item_id = i.id AND lr.deleted_at IS NULL AND lr.is_demo = 0 AND lr.report_status IN ('published','matched','under_verification','recovered'))
           OR EXISTS (SELECT 1 FROM found_reports fr WHERE fr.item_id = i.id AND fr.deleted_at IS NULL AND fr.is_demo = 0 AND fr.report_status IN ('published','matched','under_verification','recovered'))
         )`
      : '';
    const [rows] = await db.query(
      `SELECT DISTINCT i.item_name AS label, c.name AS category
       FROM items i
       JOIN categories c ON i.category_id = c.id
       WHERE (LOWER(i.item_name) LIKE ? OR LOWER(COALESCE(i.brand,'')) LIKE ?)
       ${demoClause}
       LIMIT 8`,
      [like, like]
    );
    return res.json({ suggestions: rows });
  } catch (err) {
    return next(err);
  }
}

async function apiAiParseReport(req, res, next) {
  try {
    const text = String(req.body.text || '').trim();
    if (text.length < 6) {
      return res.status(400).json({ error: 'Please write at least a short sentence describing the item and location.' });
    }
    const result = await aiService.assistReportExtraction(text);
    return res.json(result);
  } catch (err) {
    return next(err);
  }
}

async function apiPredictCategory(req, res, next) {
  try {
    const itemName = String(req.body.item_name || '').trim();
    const brand = String(req.body.brand || '').trim();
    const description = String(req.body.description || '').trim();
    const text = String(req.body.text || '').trim();
    if ([itemName, brand, description, text].join('').length < 3) {
      return res.json({ suggestedCategory: null, confidence: 0, alternatives: [], userOverrideRequired: true });
    }
    const result = await categoryPredictionService.predictCategory({
      itemName,
      brand,
      description,
      text
    });
    return res.json(result);
  } catch (err) {
    return next(err);
  }
}

async function apiOcrPreview(req, res, next) {
  try {
    if (!req.file) {
      return res.status(400).json({ error: 'Please select a public item photograph for OCR preview.' });
    }
    const result = await ocrService.extractTextFromPublicImage(req.file.path, {
      originalName: req.file.originalname,
      storageZone: 'public',
      isSensitive: false
    });
    return res.json(result);
  } catch (err) {
    return next(err);
  } finally {
    // Always remove temporary OCR preview file immediately
    cleanupUploadedFiles(req);
  }
}

async function apiPrivacyCheck(req, res) {
  const text = String(req.body.text || '');
  const result = privacyService.detectSensitiveInfo(text);
  return res.json(result);
}

module.exports = {
  getDivisions,
  getDistricts,
  getUpazilas,
  getLocalAreas,
  getCategories,
  searchReports,
  getSearchPage,
  apiSearch,
  apiSearchSuggestions,
  apiAiParseReport,
  apiPredictCategory,
  apiOcrPreview,
  apiPrivacyCheck
};
