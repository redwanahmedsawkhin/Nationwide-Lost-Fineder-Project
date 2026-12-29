'use strict';

const db = require('../config/database');
const env = require('../config/environment');
const privacyService = require('../services/privacyService');

function shouldExcludeDemo() {
  return env.isProd || process.env.NODE_ENV === 'production';
}

async function getHomepage(req, res, next) {
  try {
    const excludeDemo = shouldExcludeDemo();
    const demoLostClause = excludeDemo ? 'AND lr.is_demo = 0' : '';
    const demoFoundClause = excludeDemo ? 'AND fr.is_demo = 0' : '';
    const demoRecClause = excludeDemo ? 'AND rr.is_demo = 0' : '';

    const [categories] = await db.query(
      `SELECT c.id, c.name, c.name_bn, c.slug, c.icon,
              (SELECT COUNT(*) FROM lost_reports lr JOIN items i ON lr.item_id = i.id WHERE i.category_id = c.id AND lr.deleted_at IS NULL ${demoLostClause} AND lr.report_status IN ('published','matched','under_verification')) +
              (SELECT COUNT(*) FROM found_reports fr JOIN items i ON fr.item_id = i.id WHERE i.category_id = c.id AND fr.deleted_at IS NULL ${demoFoundClause} AND fr.report_status IN ('published','matched','under_verification')) AS active_count
       FROM categories c
       WHERE c.is_active = 1
       ORDER BY c.sort_order ASC LIMIT 12`
    );

    const [divisions] = await db.query('SELECT id, name, name_bn FROM divisions WHERE is_active = 1 ORDER BY name ASC');

    const [recentLostRows] = await db.query(
      `SELECT lr.*, i.category_id, i.item_name, i.brand, i.model, i.color, i.description, i.unique_characteristics,
              c.name AS category_name, c.icon AS category_icon,
              dv.name AS division_name, ds.name AS district_name, u.name AS upazila_name,
              usr.full_name AS reporter_name, usr.is_phone_verified AS reporter_phone_verified,
              usr.is_email_verified AS reporter_email_verified,
              (SELECT filename FROM item_images im WHERE im.report_type = 'lost' AND im.report_id = lr.id AND im.storage_zone = 'public' ORDER BY im.id ASC LIMIT 1) AS cover_image
       FROM lost_reports lr
       JOIN items i ON lr.item_id = i.id
       JOIN categories c ON i.category_id = c.id
       JOIN divisions dv ON lr.division_id = dv.id
       JOIN districts ds ON lr.district_id = ds.id
       LEFT JOIN upazilas u ON lr.upazila_id = u.id
       JOIN users usr ON lr.user_id = usr.id
       WHERE lr.deleted_at IS NULL ${demoLostClause} AND lr.report_status IN ('published','matched','under_verification')
       ORDER BY lr.created_at DESC LIMIT 6`
    );

    const [recentFoundRows] = await db.query(
      `SELECT fr.*, i.category_id, i.item_name, i.brand, i.model, i.color, i.description,
              c.name AS category_name, c.icon AS category_icon,
              dv.name AS division_name, ds.name AS district_name, u.name AS upazila_name,
              usr.full_name AS reporter_name, usr.is_phone_verified AS reporter_phone_verified,
              usr.is_email_verified AS reporter_email_verified,
              (SELECT filename FROM item_images im WHERE im.report_type = 'found' AND im.report_id = fr.id AND im.storage_zone = 'public' ORDER BY im.id ASC LIMIT 1) AS cover_image
       FROM found_reports fr
       JOIN items i ON fr.item_id = i.id
       JOIN categories c ON i.category_id = c.id
       JOIN divisions dv ON fr.division_id = dv.id
       JOIN districts ds ON fr.district_id = ds.id
       LEFT JOIN upazilas u ON fr.upazila_id = u.id
       JOIN users usr ON fr.user_id = usr.id
       WHERE fr.deleted_at IS NULL ${demoFoundClause} AND fr.report_status IN ('published','matched','under_verification')
       ORDER BY fr.created_at DESC LIMIT 6`
    );

    // Strictly database-driven statistics — excludes demo records in production
    const lostStats = await db.queryOne(
      `SELECT COUNT(*) AS total, SUM(CASE WHEN is_demo = 0 THEN 1 ELSE 0 END) AS real_total
       FROM lost_reports lr WHERE lr.deleted_at IS NULL ${demoLostClause}`
    );
    const foundStats = await db.queryOne(
      `SELECT COUNT(*) AS total, SUM(CASE WHEN is_demo = 0 THEN 1 ELSE 0 END) AS real_total
       FROM found_reports fr WHERE fr.deleted_at IS NULL ${demoFoundClause}`
    );
    const matchStats = await db.queryOne(
      excludeDemo
        ? `SELECT COUNT(*) AS total FROM matches m JOIN lost_reports lr ON m.lost_report_id = lr.id JOIN found_reports fr ON m.found_report_id = fr.id WHERE lr.is_demo = 0 AND fr.is_demo = 0`
        : 'SELECT COUNT(*) AS total FROM matches'
    );
    const recoveryStats = await db.queryOne(
      `SELECT COUNT(*) AS total, SUM(CASE WHEN is_demo = 0 THEN 1 ELSE 0 END) AS real_total
       FROM recovery_records rr WHERE 1=1 ${demoRecClause}`
    );
    const districtCount = await db.queryOne('SELECT COUNT(*) AS total FROM districts WHERE is_active = 1');

    const [recoveryStories] = await db.query(
      `SELECT rr.recovery_code, rr.recovery_story, rr.recovered_at, rr.is_demo,
              c.name AS category_name, d.name AS district_name
       FROM recovery_records rr
       JOIN categories c ON rr.category_id = c.id
       JOIN districts d ON rr.district_id = d.id
       WHERE rr.share_public_story = 1 ${demoRecClause}
       ORDER BY rr.recovered_at DESC LIMIT 4`
    );

    const recentLost = recentLostRows.map((r) => ({
      ...privacyService.serializePublicReport(r, 'lost'),
      cover_image: r.cover_image
    }));
    const recentFound = recentFoundRows.map((r) => ({
      ...privacyService.serializePublicReport(r, 'found'),
      cover_image: r.cover_image
    }));

    return res.render('pages/home', {
      title: 'LostFinder Bangladesh — Lost Something? Let\'s Find It Together.',
      categories,
      divisions,
      recentLost,
      recentFound,
      recoveryStories,
      stats: {
        lostTotal: Number(lostStats?.total || 0),
        lostReal: Number(lostStats?.real_total || 0),
        foundTotal: Number(foundStats?.total || 0),
        foundReal: Number(foundStats?.real_total || 0),
        matchesTotal: Number(matchStats?.total || 0),
        recoveriesTotal: Number(recoveryStats?.total || 0),
        recoveriesReal: Number(recoveryStats?.real_total || 0),
        districtsCovered: Number(districtCount?.total || 64)
      }
    });
  } catch (err) {
    return next(err);
  }
}

function getHowItWorks(req, res) {
  return res.render('pages/how-it-works', {
    title: 'How It Works — LostFinder Bangladesh'
  });
}

function getSafetyCenter(req, res) {
  return res.render('pages/safety-center', {
    title: 'Safety & Privacy Center — LostFinder Bangladesh'
  });
}

async function getAbout(req, res, next) {
  try {
    const [verifiedOrgs] = await db.query(
      `SELECT o.name, o.org_type, dv.name AS division_name, ds.name AS district_name, o.verified_at
       FROM organizations o
       LEFT JOIN divisions dv ON o.division_id = dv.id
       LEFT JOIN districts ds ON o.district_id = ds.id
       WHERE o.verification_status = 'verified' AND o.is_active = 1
       ORDER BY o.name ASC`
    );
    return res.render('pages/about', {
      title: 'About Us — LostFinder Bangladesh',
      verifiedOrgs
    });
  } catch (err) {
    return next(err);
  }
}

module.exports = {
  getHomepage,
  getHowItWorks,
  getSafetyCenter,
  getAbout
};
