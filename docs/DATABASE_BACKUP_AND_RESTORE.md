# LostFinder Bangladesh — Automated MySQL Backup & Restore Guide

## 1. Overview

LostFinder Bangladesh includes a built-in, cross-platform (Windows AMPPS & Linux) encrypted MySQL backup, verification, and safe restore system with zero extra npm dependencies:

- **Backup script:** `scripts/db/backup-mysql.js`
- **Verification script:** `scripts/db/verify-backup.js`
- **Safe restore script:** `scripts/db/restore-mysql.js`
- **Shared utilities:** `scripts/db/mysqlTools.js`

### Security & Integrity Guarantees
- Runs `mysqldump --single-transaction --quick --routines --triggers --hex-blob` for consistent InnoDB snapshots without locking live tables.
- Passes `DB_PASSWORD` exclusively via the child process `MYSQL_PWD` environment variable (never hardcoded, never passed in CLI arguments, never logged).
- Compresses dumps with `gzip` (level 9) and encrypts with **AES-256-GCM** using `BACKUP_ENCRYPTION_KEY` (or falls back to `DATA_ENCRYPTION_KEY` from `.env`).
- Writes a companion `.meta.json` manifest storing SHA-256 checksums of the plaintext SQL, compressed gzip, and encrypted `.sql.gz.enc` artifact.
- Records non-secret execution metadata to `backups/backup-history.jsonl`.
- `backups/`, `*.sql.gz`, and `*.sql.gz.enc` are excluded in `.gitignore`.

---

## 2. Environment Variables

Configure in `lostfinder-bangladesh/.env` (never commit `.env`):

```env
DB_HOST=127.0.0.1
DB_PORT=3306
DB_USER=root
DB_PASSWORD=<configured_mysql_password>
DB_NAME=lostfinder_db

# Optional dedicated 64-hex-char backup key (falls back to DATA_ENCRYPTION_KEY if unset)
BACKUP_ENCRYPTION_KEY=<64_hex_chars>

# Optional overrides
BACKUP_DIR=backups
BACKUP_DAILY_RETENTION_DAYS=14
BACKUP_WEEKLY_RETENTION_DAYS=56
MYSQL_BIN_DIR=C:\Program Files\Ampps\mysql\bin
```

---

## 3. Manual Commands

Run from `lostfinder-bangladesh/`:

```bash
# 1. Create a daily encrypted backup (14-day retention)
npm run db:backup

# 2. Create a weekly encrypted backup (8-week / 56-day retention)
npm run db:backup:weekly

# 3. Verify integrity of the latest backup (decrypts & validates all 3 SHA-256 checksums + SQL markers)
npm run db:backup:verify

# Verify a specific backup file
node scripts/db/verify-backup.js --file=backups/daily/lostfinder_db_daily_YYYYMMDD_HHMMSSZ.sql.gz.enc

# 4. Safe restore drill into a DISPOSABLE database (never touches live lostfinder_db)
node scripts/db/restore-mysql.js --file=backups/daily/<filename>.sql.gz.enc --target-db=lostfinder_restore_test --confirm-restore=YES
```

> **Live Database Overwrite Protection:** `restore-mysql.js` refuses to run without `--confirm-restore=YES`, and **blocks** overwriting the live `DB_NAME` unless `--allow-live-overwrite=I_UNDERSTAND` is also explicitly supplied. Always test into a disposable database first.

---

## 4. Automated Scheduling

### A. Windows Task Scheduler (AMPPS Local / Windows Server)

Create scheduled tasks from an elevated PowerShell prompt (adjust paths as needed):

```powershell
# Daily backup at 02:00 AM (14-day retention)
schtasks /Create /TN "LostFinder_MySQL_Daily_Backup" /SC DAILY /ST 02:00 `
  /TR "cmd /c cd /d \"C:\Users\REDWAN AHMED SAWKHIN\Desktop\Lost FInder Project\lostfinder-bangladesh\" && node scripts/db/backup-mysql.js --tier=daily && node scripts/db/verify-backup.js"

# Weekly backup every Sunday at 03:00 AM (8-week retention)
schtasks /Create /TN "LostFinder_MySQL_Weekly_Backup" /SC WEEKLY /D SUN /ST 03:00 `
  /TR "cmd /c cd /d \"C:\Users\REDWAN AHMED SAWKHIN\Desktop\Lost FInder Project\lostfinder-bangladesh\" && node scripts/db/backup-mysql.js --tier=weekly && node scripts/db/verify-backup.js"
```

### B. Linux Cron (Production VPS)

Add to `crontab -e` (replace `/var/www/lostfinder-bangladesh` with your deployment path):

```cron
# Daily encrypted MySQL backup + verification at 02:00 UTC (14-day retention)
0 2 * * * cd /var/www/lostfinder-bangladesh && /usr/bin/node scripts/db/backup-mysql.js --tier=daily && /usr/bin/node scripts/db/verify-backup.js >> /var/log/lostfinder-backup.log 2>&1

# Weekly encrypted MySQL backup + verification every Sunday at 03:00 UTC (8-week retention)
0 3 * * 0 cd /var/www/lostfinder-bangladesh && /usr/bin/node scripts/db/backup-mysql.js --tier=weekly && /usr/bin/node scripts/db/verify-backup.js >> /var/log/lostfinder-backup.log 2>&1
```

---

## 5. Disaster Recovery Procedure

1. Verify the candidate backup file first:
   ```bash
   node scripts/db/verify-backup.js --file=backups/daily/<file>.sql.gz.enc
   ```
2. Restore into a staging/disposable database first and inspect table & row counts:
   ```bash
   node scripts/db/restore-mysql.js --file=backups/daily/<file>.sql.gz.enc --target-db=lostfinder_recovery_check --confirm-restore=YES
   ```
3. Only after verifying `lostfinder_recovery_check` and stopping the Node.js application, perform an intentional live restore with explicit dual confirmation:
   ```bash
   node scripts/db/restore-mysql.js --file=backups/daily/<file>.sql.gz.enc --target-db=lostfinder_db --confirm-restore=YES --allow-live-overwrite=I_UNDERSTAND
   ```
4. Restart the application, check `GET /api/health`, and remove any temporary staging database (`DROP DATABASE lostfinder_recovery_check;`).
