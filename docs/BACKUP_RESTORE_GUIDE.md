# Local MySQL Backup & Restore Guide (CLI & Admin UI)

LostFinder Bangladesh provides both CLI scripts (`scripts/db/`) and a secure Admin Web Interface (`/admin/backups`) powered by the exact same AES-256-GCM encrypted backup engine.

## Security Architecture
- **Compression & Encryption:** `mysqldump --single-transaction --quick --routines --triggers --hex-blob` -> `gzip` -> **AES-256-GCM** using `DATA_ENCRYPTION_KEY` (never printed or exposed in UI/logs).
- **Database Credentials:** Passed to `mysqldump` / `mysql` strictly via the child `MYSQL_PWD` environment variable — never via CLI arguments or hardcoded strings.
- **Integrity Manifests (`.meta.json`):** Stores SHA-256 checksums for encrypted archive, gzipped payload, and plaintext SQL dump, plus schema table markers.
- **Retention Policy:** Daily backups retained for 14 days; weekly backups retained for 8 weeks (56 days).
- **Storage Location:** `storage/backups/daily/` and `storage/backups/weekly/` (excluded from Git via `.gitignore` and never served under `src/public/`).

## Admin Web Interface (`/admin/backups`)
- **Access Control:** `requireAdmin` + CSRF protection + rate limiting + immutable audit logging.
- **Capabilities:**
  1. **Create Daily / Weekly Encrypted Backup** (`POST /admin/backups/create`).
  2. **List Backups** with filename, tier, size, timestamp, and truncated SHA-256 prefix.
  3. **Verify Integrity** (`POST /admin/backups/verify`) — validates SHA-256 checksums, AES-256-GCM authentication tag, gzip stream, and core table markers without modifying MySQL.
  4. **Safe Verification Restore** (`POST /admin/backups/restore`) — requires typing `RESTORE`, validates strict filename regex (blocks `../` path traversal), and restores ONLY into a separate verification database (e.g., `lostfinder_db_restore_verify`), refusing to overwrite the active database from the web UI.
  5. **Backup & Restore History:** Displays sanitized operation logs from `backup-history.jsonl`.

## CLI Commands
```bash
# Create daily encrypted backup
npm run db:backup

# Create weekly encrypted backup
npm run db:backup:weekly

# Verify latest backup integrity
npm run db:backup:verify

# Restore into a disposable verification database
node scripts/db/restore-mysql.js --file=storage/backups/daily/<archive>.sql.gz.enc --target-db=lostfinder_restore_verify --confirm-restore=YES
```
Live database overwrite via CLI additionally requires `--allow-live-overwrite=I_UNDERSTAND` and should only be performed after taking a fresh backup and verifying the archive on a disposable database first.
