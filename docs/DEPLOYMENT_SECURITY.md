# Production Security & Deployment Readiness Guide — LostFinder Bangladesh

This guide defines the mandatory security configuration, TLS reverse proxy setup, administrator credential management, demo data cleanup, and external integration settings required before public deployment.

---

## 1. Required Production Environment Variables

Generate two **separate** 64-character hexadecimal secrets:
```bash
node -e "console.log('SESSION_SECRET=' + require('crypto').randomBytes(32).toString('hex'))"
node -e "console.log('DATA_ENCRYPTION_KEY=' + require('crypto').randomBytes(32).toString('hex'))"
```

In `NODE_ENV=production`, `src/config/environment.js` enforces fail-fast startup validation:
- `NODE_ENV=production`
- `APP_URL=https://your-domain.example` (must start with `https://`)
- `TRUST_PROXY=1` (behind Nginx/Caddy) or `2` (behind Cloudflare + Nginx)
- `COOKIE_SECURE=true`, `COOKIE_SAMESITE=lax`
- `SESSION_SECRET`: 64-char hex string (distinct from `DATA_ENCRYPTION_KEY`)
- `DATA_ENCRYPTION_KEY`: 64-char hex string (distinct from `SESSION_SECRET`)
- `DB_CLIENT=mysql` (SQLite fallback is strictly disabled in production)
- `DB_HOST`, `DB_PORT`, `DB_NAME=lostfinder_db`, `DB_USER` (dedicated non-root MySQL user), `DB_PASSWORD`

---

## 2. HTTPS Reverse Proxy Setup (Nginx / Caddy / Cloudflare)

LostFinder Bangladesh terminates HTTP/WebSocket traffic on localhost (`PORT=3000`) and relies on a TLS reverse proxy in production.

### A. Nginx (1 Proxy Hop — set `TRUST_PROXY=1`)
```nginx
server {
    listen 80;
    server_name lostfinder.example.com;
    return 301 https://$host$request_uri;
}

server {
    listen 443 ssl http2;
    server_name lostfinder.example.com;

    ssl_certificate     /etc/letsencrypt/live/lostfinder.example.com/fullchain.pem;
    ssl_certificate_key /etc/letsencrypt/live/lostfinder.example.com/privkey.pem;
    ssl_protocols       TLSv1.2 TLSv1.3;

    client_max_body_size 25M;

    location / {
        proxy_pass http://127.0.0.1:3000;
        proxy_http_version 1.1;
        proxy_set_header Upgrade $http_upgrade;
        proxy_set_header Connection "upgrade";
        proxy_set_header Host $host;
        proxy_set_header X-Real-IP $remote_addr;
        proxy_set_header X-Forwarded-For $proxy_add_x_forwarded_for;
        proxy_set_header X-Forwarded-Proto $scheme;
    }
}
```

### B. Caddy (Automatic HTTPS, 1 Proxy Hop — set `TRUST_PROXY=1`)
```caddyfile
lostfinder.example.com {
    reverse_proxy 127.0.0.1:3000
}
```
*(Caddy automatically sets `X-Forwarded-For`, `X-Forwarded-Proto`, and handles WebSocket upgrades for Socket.IO.)*

### C. Cloudflare + Origin Proxy (2 Proxy Hops — set `TRUST_PROXY=2`)
- Set Cloudflare SSL/TLS mode to **Full (Strict)** with an Origin Certificate on Nginx/Caddy.
- Enable **Always Use HTTPS**.
- Set `TRUST_PROXY=2` so Express resolves client IP and `X-Forwarded-Proto: https` accurately for rate limiting and `Secure` session cookies.

---

## 3. Administrator Login & Safe Password Rotation

### Admin Login URL
- There is **no public admin registration page** and **no hardcoded admin password in source code**.
- Administrators authenticate through the standard login endpoint:
  - **URL:** `/auth/login` (e.g., `http://localhost:3000/auth/login`)
  - Upon successful login, users with role `admin` are redirected automatically to `/admin`.
  - All `/admin/*` routes enforce server-side `requireAdmin` middleware (`403 Forbidden` for regular users, `302 -> /auth/login` for guests).

### Rotating an Existing Administrator Password
Updating `SEED_ADMIN_PASSWORD` in `.env` **never overwrites** an existing administrator account. To safely rotate an existing administrator's password:

```powershell
# PowerShell (avoid saving passwords in command history)
$env:NEW_ADMIN_PASSWORD = "<strong-12+-char-password>"
npm run admin:rotate-password -- --email admin@lostfinder.bd
Remove-Item Env:NEW_ADMIN_PASSWORD
```
This script validates password complexity (>= 12 chars, upper/lower/digit/symbol), hashes with `bcryptjs` (cost 12), updates the database, invalidates old sessions for that admin in `sessions`, and writes an audit log entry.

---

## 4. Safe Demo Data Audit & Cleanup
1. Inspect demo records without modifying any data (dry-run by default):
   ```bash
   npm run demo:cleanup
   ```
2. When ready to remove **only** `is_demo = 1` accounts, demo reports, and demo organization entries (strictly preserving all real users, real reports, real claims, and real messages):
   ```bash
   npm run demo:cleanup -- --confirm
   ```
   *(The script automatically aborts if any real user has an active claim attached to a demo report.)*

---

## 5. External Integrations Configuration

| Integration | Environment Variables | Local Fallback Behavior |
|---|---|---|
| **SMTP Email** | `SMTP_HOST`, `SMTP_PORT`, `SMTP_SECURE`, `SMTP_USER`, `SMTP_PASS`, `MAIL_FROM` | When `SMTP_HOST` is empty, `mailService` runs in simulated local preview mode (`sent: false, simulated: true`) and UI clearly notifies users no external email was sent. |
| **Bangladesh SMS OTP** | `OTP_PROVIDER=sslwireless` (`SMS_API_URL`, `SMS_API_TOKEN`, `SMS_SID`) or `OTP_PROVIDER=bulksmsbd` (`SMS_API_URL`, `SMS_API_KEY`, `SMS_SENDER_ID`) | When `OTP_PROVIDER=dev` or credentials are missing, `smsService` runs in simulated mode (`sent: false, simulated: true`). Dev OTP hints are suppressed when `NODE_ENV=production`. |
| **OpenAI-Compatible LLM** | `AI_PROVIDER=openai`, `OPENAI_API_KEY`, `OPENAI_BASE_URL`, `OPENAI_MODEL`, `AI_TIMEOUT_MS` | When `AI_PROVIDER=local` or `OPENAI_API_KEY` is empty (or on timeout/HTTP error), `aiService` falls back cleanly to deterministic Bangladesh-aware NLP extraction. |
