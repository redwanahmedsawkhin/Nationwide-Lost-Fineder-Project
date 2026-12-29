# Database Design — LostFinder Bangladesh

## 1. Overview
The database is a normalized relational schema comprising **29 tables** defined in [schema.sql](../database/schema.sql) and versioned via [001_initial_schema.sql](../database/migrations/001_initial_schema.sql).

- **Primary Engine**: MySQL 8.x (`InnoDB`, `utf8mb4_unicode_ci`) via `mysql2/promise`.
- **Development Fallback**: Node.js built-in `node:sqlite` (`PRAGMA foreign_keys = ON`, WAL mode) via `src/config/database.js` when MySQL is unavailable locally (`DB_AUTO_FALLBACK=true`, disabled in production).
- **Data Protection**: Sensitive fields (`private_item_details.*`, `verification_questions.expected_answer_encrypted`, `verification_answers.answer_encrypted`, `handover_records.meeting_location_encrypted`, `items.imei_encrypted`, `items.serial_number_encrypted`) are encrypted at rest with AES-256-GCM.

## 2. Entity Relationship Diagram

```mermaid
erDiagram
    ROLES ||--o{ USERS : assigns
    USERS ||--|| USER_PROFILES : has
    USERS ||--o{ PASSWORD_RESETS : requests
    USERS ||--o{ USER_BLOCKS : blocks

    DIVISIONS ||--o{ DISTRICTS : contains
    DISTRICTS ||--o{ UPAZILAS : contains
    UPAZILAS ||--o{ LOCAL_AREAS : contains

    CATEGORIES ||--o{ ITEMS : classifies
    ITEMS ||--o| LOST_REPORTS : described_in
    ITEMS ||--o| FOUND_REPORTS : described_in
    ITEMS ||--o{ ITEM_IMAGES : has

    USERS ||--o{ LOST_REPORTS : files
    USERS ||--o{ FOUND_REPORTS : files
    FOUND_REPORTS ||--|| PRIVATE_ITEM_DETAILS : protects
    FOUND_REPORTS ||--o{ VERIFICATION_QUESTIONS : defines

    LOST_REPORTS ||--o{ MATCHES : matched_with
    FOUND_REPORTS ||--o{ MATCHES : matched_with

    FOUND_REPORTS ||--o{ CLAIMS : receives
    USERS ||--o{ CLAIMS : submits
    CLAIMS ||--o{ VERIFICATION_ANSWERS : includes
    VERIFICATION_QUESTIONS ||--o{ VERIFICATION_ANSWERS : answered_by
    CLAIMS ||--o{ OWNERSHIP_EVIDENCE : attaches

    CLAIMS ||--o| CONVERSATIONS : opens
    CONVERSATIONS ||--o{ MESSAGES : contains
    USERS ||--o{ NOTIFICATIONS : receives

    CLAIMS ||--o| HANDOVER_RECORDS : schedules
    HANDOVER_RECORDS ||--o| RECOVERY_RECORDS : completes

    USERS ||--o{ USER_REPORTS : reports
    USERS ||--o{ FRAUD_FLAGS : flagged_on
    ORGANIZATIONS ||--o{ ORGANIZATION_MEMBERS : has
    USERS ||--o{ AUDIT_LOGS : performs
```

## 3. Core Table Groups
1. **Identity & Access**: `roles`, `users`, `user_profiles`, `password_resets`, `user_blocks`.
2. **Bangladesh Geography & Categories**: `divisions` (8), `districts` (64), `upazilas`, `local_areas`, `categories` (16).
3. **Reporting & Media**: `case_sequences`, `items`, `lost_reports`, `found_reports`, `item_images`, `private_item_details`.
4. **Matching & Verification**: `matches` (unique pair `(lost_report_id, found_report_id)`), `verification_questions`, `claims`, `verification_answers`, `ownership_evidence`.
5. **Communication & Recovery**: `conversations`, `messages`, `notifications`, `handover_records`, `recovery_records`.
6. **Governance & Future-Ready Orgs**: `user_reports`, `fraud_flags`, `organizations`, `organization_members`, `platform_settings`, `audit_logs`.

## 4. Setup Instructions
```bash
# 1. Configure MySQL in .env (or leave DB_AUTO_FALLBACK=true for local SQLite dev)
# 2. Apply migrations
npm run migrate
# 3. Seed roles, 16 categories, all 8 divisions & 64 districts, admin & demo data
npm run seed
```
