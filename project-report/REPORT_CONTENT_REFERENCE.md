# LostFinder Bangladesh — Academic Report Content & Source Traceability Reference

**Institution:** Faridpur Engineering College  
**Department:** Department of Computer Science & Engineering (CSE)  
**Course:** Software Engineering Lab (`CSE-3112`)  
**Project Title:** LostFinder Bangladesh — A Nationwide Lost and Found Management System  
**Submitted To:** Md. Khalil Uddin, Associate Professor, Department of CSE  
**Submitted By:** Redwan Ahmed, Roll: 1560, 3rd Year 1st Semester, Session: 2022–23  
**Date of Submission:** 29/12/2026  

---

## 1. Deliverable Inventory

| Deliverable File | Format | Purpose |
|---|---|---|
| `LostFinder_Bangladesh_Lab_Final_Report.docx` | Microsoft Word (`.docx`) | Primary editable A4 academic report with official FEC cover, Roman/Arabic numbering, and live Word TOC field |
| `LostFinder_Bangladesh_Lab_Final_Report.pdf` | Adobe PDF (`.pdf`) | Native Word-exported submission PDF matching `.docx` pagination and formatting |
| `assets/fec_official_logo.jpg` | JPEG (`715×715`) | Official Faridpur Engineering College logo preserved unmodified |
| `assets/diagrams/` | 10 PNGs (300 DPI) | High-resolution SDLC, architecture, DFD, UML, ERD, and workflow diagrams |
| `assets/screenshots/` | 11 PNGs (`1400×788`) | Live application screenshots captured from `http://localhost:3000` with AMPPS MySQL 8 |
| `REPORT_CONTENT_REFERENCE.md` | Markdown | Report structure and codebase traceability guide |
| `FIGURE_AND_TABLE_LIST.md` | Markdown | Complete numbered figure and table catalog |

---

## 2. Chapter-to-Codebase Source Traceability

| Report Section | Verified Codebase / Evidence Sources |
|---|---|
| **Front Matter** | Cover format per FEC CSE-3112 instructions; official logo `assets/fec_official_logo.jpg`; unsigned approval & declaration placeholders |
| **Chapter 1: Introduction** | Project scope & nationwide 8-division Bangladesh domain grounded in `README.md`, `database/seeds/`, and running platform |
| **Chapter 2: Requirements Analysis** | Functional/Non-Functional specs, 4-tier RBAC (`src/middleware/auth.js`), hardware/software stack (`package.json`) |
| **Chapter 3: Software Development Methodology** | Modified Waterfall lifecycle spanning Core -> Phase 1 Hardening -> Phase 2 Local AI -> Final Local Polish (`docs/`, `database/migrations/001–009`) |
| **Chapter 4: System Design** | 4-layer MVC + Local AI architecture (`src/app.js`, 16 controllers, 30 services), DFD, UML, ERD, Direct Claim & Dual Handover workflows |
| **Chapter 5: System Implementation** | `src/controllers/*` (16 files), `src/services/*` (22 core + 8 AI modules in `src/services/ai/`), `src/utils/safeRedirect.js`, `src/services/privacyService.js`, `src/public/sw.js`, `src/public/js/report-drafts.js` |
| **Chapter 6: Database Design** | 45 InnoDB tables across `database/migrations/001_initial_schema.sql` through `009_local_features_and_lifecycle.sql`, `src/config/database.js` (AMPPS MySQL 8 + SQLite 3 parity) |
| **Chapter 7: Testing and Validation** | 17 test suites (`tests/unit/` + `tests/integration/`, 86/86 passing via `npm test`), offline AI benchmark (`0` external calls; `BN↔EN 0.81`, `Banglish↔EN 0.85`, `OpenCLIP 0.83`, `pHash 0/64`), Live Browser E2E QA (`0` console errors) |
| **Chapter 8: Results and Discussion** | 8 embedded live browser screenshots (`assets/screenshots/01`–`06`, `09`, `10`), honest hardware/SMTP/SMS/PWA limitations |
| **Chapter 9: Conclusion & Future Work** | Strict separation between verified implemented capabilities and future production roadmap (HTTPS cluster, institutional portals, carrier SMS OTP, native mobile apps, HNSW vector index) |
| **References** | 16 genuine IEEE references covering Node.js, Express, MySQL, SQLite, Socket.IO, Bootstrap, Leaflet, Chart.js, MiniLM, OpenCLIP, Sharp, PDFKit, Sommerville, Pressman, OWASP, Transformers.js |
| **Appendices A–F** | 3 additional screenshots (`07`, `08`, `11`), diagram index, safe SQL DDL excerpts (`005`, `007`), `npm test` summary, AMPPS setup guide, 6-step exam demo script |

---

## 3. Security & Academic Integrity Verification

- **Zero Secrets Exposed:** No `.env` credentials, database passwords, session secrets, encryption keys, password hashes, or SMTP app passwords appear anywhere in the `.docx`, `.pdf`, or companion Markdown files.
- **Zero Fabricated Results:** Every test count (`86/86`), table count (`45`), migration count (`9`), similarity score (`0.81`, `0.85`, `0.83`, `0/64`), and screenshot reflects verified execution against the project.
- **Unsigned Approval Placeholders:** Certificate of Approval and Declaration preserve clean signature lines for manual signing prior to binding/submission.
