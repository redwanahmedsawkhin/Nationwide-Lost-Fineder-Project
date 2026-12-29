'use strict';

const express = require('express');
const router = express.Router();
const { requireStaff, requireAdmin } = require('../middleware/auth');
const { apiLimiter } = require('../middleware/rateLimit');
const adminController = require('../controllers/adminController');
const adminUserController = require('../controllers/adminUserController');
const adminAiController = require('../controllers/adminAiController');
const adminExtendedController = require('../controllers/adminExtendedController');

// Server-side staff/admin authorization + rate limiting enforced for EVERY admin route
router.use(requireStaff);
router.use(apiLimiter);

router.get('/', adminController.getAdminDashboard);
router.get('/analytics/export.pdf', requireAdmin, adminExtendedController.exportAnalytics);
router.get('/analytics/export.csv', requireAdmin, adminExtendedController.exportAnalytics);
router.get('/exports/:entity.csv', requireAdmin, adminExtendedController.exportAdminCsv);

// Complete Admin User Management (fine-grained role enforcement inside routes & controller)
router.get('/users', adminUserController.listUsers);
router.get('/users/export.csv', requireAdmin, adminUserController.exportUsersCsv);
router.post('/users/bulk', adminUserController.bulkUserAction);
router.get('/users/:id', adminUserController.getUserDetails);
router.post('/users/:id/edit', adminUserController.editUser);
router.post('/users/:id/role', requireAdmin, adminUserController.updateUserRole);
router.post('/users/:id/suspend', adminUserController.suspendUser);
router.post('/users/:id/reactivate', adminUserController.reactivateUser);
router.post('/users/:id/resend-verification', adminUserController.adminResendVerification);
router.post('/users/:id/reset-verification', requireAdmin, adminUserController.adminResetVerification);
router.post('/users/:id/deactivate', requireAdmin, adminUserController.deactivateUser);
router.post('/users/:id/delete-permanent', requireAdmin, adminUserController.permanentDeleteUser);
router.post('/users/:id/contribution-adjust', requireAdmin, adminExtendedController.postAdjustContributionScore);

// Reports & Claims Moderation (Staff: Super Admin, Admin, Moderator)
router.get('/reports', adminController.listReportsAdmin);
router.post('/reports/archive-expired', requireAdmin, adminExtendedController.postRunReportArchiving);
router.post('/reports/:type/:id/moderate', adminController.moderateReport);
router.get('/claims', adminController.listClaimsAdmin);

// Taxonomy & Locations (Admin / Super Admin only)
router.get('/categories', requireAdmin, adminController.listCategoriesAdmin);
router.post('/categories', requireAdmin, adminController.createOrUpdateCategory);
router.get('/locations', requireAdmin, adminController.listLocationsAdmin);
router.post('/locations/upazilas', requireAdmin, adminController.addUpazilaAdmin);

// Fraud & Safety (Staff)
router.get('/safety', adminController.listFraudAndSafetyAdmin);
router.post('/safety/fraud/:id', adminController.reviewFraudFlag);
router.post('/safety/report/:id', adminController.reviewUserReport);

// Verified Organizations (Admin / Super Admin only)
router.get('/organizations', requireAdmin, adminController.listOrganizationsAdmin);
router.post('/organizations/:id', requireAdmin, adminController.updateOrganizationAdmin);

// Local AI Engine Controls & Diagnostics (Admin / Super Admin only)
router.get('/ai', requireAdmin, adminAiController.getAdminAiPage);
router.post('/ai/settings', requireAdmin, adminAiController.updateAdminAiSettings);
router.post('/ai/rebuild-embeddings', requireAdmin, adminAiController.postRebuildEmbeddings);
router.post('/ai/reprocess-matches', requireAdmin, adminAiController.postReprocessMatches);
router.post('/ai/clear-cache', requireAdmin, adminAiController.postClearAiCaches);
router.post('/ai/health-check', requireAdmin, adminAiController.postRefreshHealth);

// Searchable Immutable Audit Log Viewer (Admin / Super Admin only)
router.get('/audit-logs', requireAdmin, adminExtendedController.listAuditLogsAdmin);

// Encrypted Backup & Restore Management (Admin / Super Admin only)
router.get('/backups', requireAdmin, adminExtendedController.getBackupsAdmin);
router.post('/backups/create', requireAdmin, adminExtendedController.postCreateBackupAdmin);
router.post('/backups/verify', requireAdmin, adminExtendedController.postVerifyBackupAdmin);
router.post('/backups/restore', requireAdmin, adminExtendedController.postRestoreBackupAdmin);

// Platform Settings, SMTP Diagnostics & Immutable Audit Logs (Admin / Super Admin only)
router.get('/settings', requireAdmin, adminController.getSettingsAndAuditAdmin);
router.post('/settings', requireAdmin, adminController.updateSettingAdmin);
router.post('/settings/smtp-test', requireAdmin, adminUserController.postSmtpTestConnection);
router.post('/settings/smtp-send-test', requireAdmin, adminUserController.postSmtpSendTestEmail);

module.exports = router;
