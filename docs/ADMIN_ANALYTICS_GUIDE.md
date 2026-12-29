# Admin Analytics, Audit Viewer & Moderation Guide

## 1. Real Database-Backed Analytics (`/admin`)
All KPIs and charts in `src/controllers/adminExtendedController.js` (`computeAdminAnalytics`) query live MySQL/SQLite tables with zero hardcoded metrics:
- **Date Range Filters:** `?days=30`, `?days=90`, `?days=365`, or `?days=all`.
- **KPIs:** Total & Active Users, Lost & Found Reports, Open & Matched Reports, AI Candidate Matches, Pending / Accepted / Rejected Claims, Completed Recoveries, Recovery Success Rate (%), Average Recovery Time (hours), Open Safety & Rule-Based Fraud Flags.
- **Real Chart.js Visualizations (Dark & Light Theme Aware):**
  1. Reports by Category (Lost vs. Found grouped bar chart)
  2. Reports by Bangladesh Division (doughnut chart)
  3. Top Districts by Report Volume (horizontal bar chart)
  4. Monthly Report Activity Trend (line chart)
- **Top Community Contributors:** Displays real event-backed contribution points (`contribution_events`) and verified recovery counts.
- **Exports:** Admin-only PDF Analytics Summary (`/admin/analytics/export.pdf`) and CSV Analytics (`/admin/analytics/export.csv`), plus formula-safe CSV exports for Lost Reports, Found Reports, Claims, Recoveries, and Users.

## 2. AI Insights Dashboard (`/admin/ai`)
Displays real candidate match statistics, classification breakdown (Strong / Possible / Low-Confidence), visual similarity & duplicate pHash detections, local model health, queue status, processing duration, memory usage, and Admin-triggered safe reprocessing (with duplicate notification prevention). Candidate matches are explicitly distinguished from confirmed recoveries.

## 3. Searchable Audit Log Viewer (`/admin/audit-logs`)
Read-only, paginated (25/page) administrative and security audit log viewer supporting filters by:
- Actor name / email / keyword
- Role
- Action name
- Entity type
- IP address
- Date range (`date_from` / `date_to`)

Passwords, verification tokens, SMTP secrets, and private evidence are never written to `audit_logs`.

## 4. Report Archiving & Suspicious Activity Review
- **Safe Report Archiving (`/admin/reports/archive-expired`):** Archives inactive reports older than the configurable `report_expiry_days` setting (default 90 days) into `closed` + `archived_at` while strictly skipping any report with an active claim or handover. Owners and admins can reactivate eligible archived reports.
- **Rule-Based Suspicious Activity Flags (`/admin/safety`):** Deterministic review warnings (`repeated_rejected_claims`, `high_claim_frequency`, `abnormal_report_burst`, `repeated_image_reuse`) surfaced for human moderator review — never automatic bans and never mislabeled as machine learning.
