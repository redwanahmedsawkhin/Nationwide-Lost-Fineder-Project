# AMPPS MySQL Database Setup Guide — LostFinder Bangladesh

This guide explains how to connect **LostFinder Bangladesh** (Node.js + Express.js backend) to **AMPPS MySQL 8.x** using `mysql2/promise`.

---

## 1. Install and Start AMPPS
1. Download and install AMPPS for Windows (typically installed at `C:\Program Files\Ampps\`).
2. Launch **AMPPS** (`Ampps.exe`) from the Start Menu or desktop shortcut.

## 2. Start Apache and MySQL
1. Open the AMPPS Control Panel.
2. Click **Start** next to **Apache** (needed for phpMyAdmin).
3. Click **Start** next to **MySQL** (verified on this host: **MySQL Community Server 8.0.46**, listening on TCP port `3306`).
4. Confirm both indicators show green/running.

## 3. Access phpMyAdmin
1. Open a browser and visit: `http://localhost/phpmyadmin/`
2. Log in with your AMPPS MySQL credentials:
   - Default AMPPS Username: `root`
   - Default AMPPS Password: `mysql` *(or the password you configured in AMPPS)*

## 4. Create the `lostfinder_db` Database
You can create `lostfinder_db` either automatically via `npm run migrate` (which safely executes `CREATE DATABASE IF NOT EXISTS lostfinder_db`) OR manually in phpMyAdmin:
1. Click **New** in the left sidebar of phpMyAdmin.
2. Enter Database Name: `lostfinder_db`
3. Select Collation: `utf8mb4_unicode_ci`
4. Click **Create**.

*(Note: Never drop an existing database with live user records.)*

## 5. Configure Database Credentials
- For local development with AMPPS, `root` / `mysql` on `127.0.0.1:3306` works out of the box.
- For stronger isolation or production, create a dedicated MySQL user in phpMyAdmin or SQL:
  ```sql
  CREATE USER 'lostfinder_app'@'localhost' IDENTIFIED BY 'StrongRandomPassword!2026';
  GRANT ALL PRIVILEGES ON lostfinder_db.* TO 'lostfinder_app'@'localhost';
  FLUSH PRIVILEGES;
  ```

## 6. Update `.env`
Copy `.env.example` to `.env` inside `lostfinder-bangladesh/` and configure your verified AMPPS MySQL values:

```env
NODE_ENV=development
PORT=3000

DB_CLIENT=mysql
DB_AUTO_FALLBACK=false

DB_HOST=127.0.0.1
DB_PORT=3306
DB_NAME=lostfinder_db
DB_USER=root
DB_PASSWORD=mysql
DB_CONNECTION_LIMIT=10

SESSION_SECRET=replace_with_a_64_char_random_hex_secret
DATA_ENCRYPTION_KEY=replace_with_a_64_char_random_hex_key
```

> **Security Rule:** Never commit `.env` to Git. Keep `DB_PASSWORD` out of source code.

## 7. Run Migrations
Migrations safely create all missing tables (34 tables including `sessions` and `schema_migrations`, 73 foreign keys) while preserving all existing records:

```bash
cd lostfinder-bangladesh
npm run migrate
```

## 8. Seed Initial Data
Seeds all 4 roles, 16 English/Bangla categories, all 8 Divisions & 64 Districts (with Upazilas and Local Areas), default platform settings, the environment-configured development administrator, and clearly marked demo records:

```bash
npm run seed
```

*(Or run `npm run db:setup` to execute both migrations and seeding.)*

## 9. Test Database Connectivity
Run the dedicated connection check script:

```bash
npm run db:test
```

Expected output:
```text
[DB Test] Connection OK | Engine: mysql | MySQL 8.0.46 (lostfinder_db) | Tables: 34 | Latency: 4ms
```

Once the server is running (`npm start`), verify the live health check endpoint:
```bash
GET http://localhost:3000/api/health
```

Expected JSON response:
```json
{
  "status": "ok",
  "service": "lostfinder-bangladesh",
  "database": {
    "connected": true,
    "engine": "mysql",
    "latencyMs": 2
  }
}
```

## 10. Troubleshooting Common Connection Errors

| Error Code | Cause | Fix |
|---|---|---|
| `ER_ACCESS_DENIED_ERROR` | Wrong `DB_USER` or `DB_PASSWORD` in `.env` (AMPPS default is `mysql`, not blank) | Verify password in phpMyAdmin and update `DB_PASSWORD` in `.env` |
| `ECONNREFUSED 127.0.0.1:3306` | AMPPS MySQL is stopped or listening on another port | Open AMPPS Control Panel, start MySQL, and check `C:\Program Files\Ampps\mysql\my.ini` for `port=` |
| `ER_BAD_DB_ERROR` | `lostfinder_db` has not been created yet | Run `npm run migrate` or create `lostfinder_db` in phpMyAdmin |
| `EADDRINUSE :3306` | Another MySQL/MariaDB service is occupying port 3306 | Stop the conflicting service or update AMPPS MySQL port and matching `DB_PORT` in `.env` |
| Sessions lost after restart | `sessions` table missing | Run `npm run migrate` to apply `002_sessions_table.sql` |
