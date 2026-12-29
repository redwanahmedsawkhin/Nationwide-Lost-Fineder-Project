# System Architecture — LostFinder Bangladesh

## 1. High-Level Architecture
LostFinder Bangladesh follows a layered MVC + Service-Oriented Monolith architecture built on Node.js and Express.js, with real-time WebSocket channels via Socket.IO and a relational database abstraction supporting MySQL 8.x (`mysql2/promise`) as primary and Node 24's built-in `node:sqlite` as a zero-setup local development fallback.

```mermaid
flowchart TB
    Browser["Web Browser (EJS + Bootstrap 5 + Leaflet + Chart.js + Socket.IO Client)"]
    Express["Express.js Server (Helmet CSP, Session, CSRF, Rate Limiter, Multer)"]
    SocketIO["Socket.IO Server (Session-Authenticated Rooms)"]

    Browser -->|HTTP/HTTPS SSR & REST /api/v1| Express
    Browser <-->|WebSocket Real-Time Chat & Notifications| SocketIO

    subgraph Controllers["Controllers Layer"]
        C1["Home / Auth / Dashboard"]
        C2["Lost & Found Reports"]
        C3["Matches / Claims / Private Files"]
        C4["Chat / Handover / Notifications"]
        C5["Admin & REST API"]
    end

    subgraph Services["Domain Services Layer"]
        S1["matchingService (9-Attribute Weighted Engine)"]
        S2["privacyService (AES-256-GCM + PII Detector + Serializers)"]
        S3["aiService (OpenAI Optional + Local Deterministic NLP)"]
        S4["notificationService + mailService"]
        S5["caseIdService + auditService"]
    end

    subgraph Data["Storage & Persistence"]
        DB[("MySQL 8.x (mysql2) / SQLite Dev Fallback")]
        PubFS["src/public/uploads/public/ (Safe Public Photos)"]
        PrivFS["storage/private/ (Restricted Evidence & Sensitive Files)"]
    end

    Express --> Controllers
    SocketIO --> C4
    Controllers --> Services
    Services --> DB
    Controllers --> DB
    Controllers --> PubFS
    Controllers --> PrivFS
```

## 2. Security & Request Pipeline
1. **Helmet CSP**: Restricts script origins and prevents inline script injection.
2. **Static Public Assets**: Only `src/public/` is served statically; private storage (`storage/private/`) resides strictly outside the webroot.
3. **Session & Auth Hydration**: `express-session` manages `httpOnly` `sameSite: 'lax'` cookies; `attachUserToLocals` verifies active user status against the database on every request.
4. **CSRF Protection**: `attachCsrfToken` mints per-session cryptographic tokens; `verifyCsrf` enforces timing-safe token validation on all mutating requests (non-multipart globally, and immediately after Multer parsing for multipart uploads).
5. **File Upload Security**: Multer enforces MIME allowlists and file size limits; `verifyUploadedFiles` checks binary magic bytes (`FF D8 FF`, `89 50 4E 47`, `RIFF..WEBP`, `%PDF`) and deletes spoofed uploads immediately.
6. **Real-Time Socket Authorization**: `io.engine.use(sessionMiddleware)` shares session state; `chat:join` and `chat:send` verify database conversation membership and block status on every socket event.
