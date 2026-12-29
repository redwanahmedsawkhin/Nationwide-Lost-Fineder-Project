# LostFinder Bangladesh — Presenter Speaker Notes (12 Slides)

> **Target Pacing:** ~30–60 seconds per slide (approx. 8–10 minutes total, leaving time for live demo and examiner Q&A).  
> **Note:** Every slide's speaker notes are also embedded directly inside `LostFinder_Bangladesh_Final_Presentation.pptx` (PowerPoint Presenter View).

---

## Slide 1 — Title Slide (~30s)
Good morning/afternoon respected teachers and examiners.  
Today we are presenting **LostFinder Bangladesh**, a nationwide Lost and Found Management System developed for our Software Engineering Lab Final Examination.  
Our goal is to replace scattered, informal social-media posts with a centralized, privacy-protected, AI-assisted recovery platform built specifically for Bangladesh.  
*Transition:* Let us begin by looking at the real-world problem that motivated this project.

## Slide 2 — Introduction & Problem Statement (~45s)
Losing personal belongings—such as smartphones, wallets, backpacks, keys, or university documents—happens every day across campuses, bus terminals, and markets in Bangladesh.  
Currently, people rely on Facebook groups or physical notice boards. Posts get buried within hours, manual searching across Bengali, English, and Banglish descriptions is slow, and sharing phone numbers or ID details publicly exposes users to scams and false claims.  
As shown on the right, LostFinder Bangladesh converts these fragmented channels into a structured, private, and verifiable recovery workflow.  
*Transition:* Next, let us look at our main objectives and the end-to-end user journey.

## Slide 3 — Project Objectives & Proposed Solution (~45s)
We designed the platform around six core objectives: centralized reporting across all 8 divisions and 64 districts of Bangladesh, intelligent local AI matching, secure ownership verification, protected in-app communication, dual-party handover confirmation, and administrative oversight.  
At the bottom is the complete lifecycle: a verified user files a Lost or Found report, the matching engine identifies candidate pairs, a claimant submits private proof, both parties confirm the physical handover, and the system records a verified recovery.  
*Transition:* Now let us examine the system architecture and confirmed technology stack.

## Slide 4 — System Architecture & Technology Stack (~50s)
LostFinder Bangladesh uses a clean four-layer MVC and service-oriented architecture.  
The Presentation Layer uses EJS templates, Bootstrap 5, Light/Dark/System themes, an English/Bengali switcher, Chart.js, Leaflet maps, and a static-only PWA Service Worker.  
The Application Layer runs on Node.js and Express.js with Socket.IO for live updates, CSRF protection, RBAC middleware, and Multer upload guards.  
The Services and Local AI Layer runs quantized ONNX models, perceptual hashing, Sharp image processing, PDFKit, and QR code generation entirely on the local CPU, backed by AMPPS MySQL 8 with SQLite 3 test parity.  
External SMTP email and OpenStreetMap tiles are strictly optional and degrade gracefully offline.  
*Transition:* Let us look at the core user features using screenshots from the running application.

## Slide 5 — Core Features & User Workflow (~45s)
These three screenshots show the live application interface.  
Users register with mandatory email verification and can file Lost or Found reports using separate dedicated forms with cascading Bangladesh Division, District, and Upazila selectors, local browser draft saving, and an optional AI report assistant.  
The multilingual search engine supports Bengali, English, Banglish—such as searching "kalo mobile" or "কালো মোবাইল"—as well as typo tolerance. Users can also save items to a watchlist, download printable QR posters or PDF summaries, and track everything on their dashboard.  
*Transition:* Next, let us explain how the local AI matching engine identifies matching reports automatically.

## Slide 6 — Local AI-Powered Matching System (~60s)
Whenever a Lost or Found report is submitted or updated, our local matching pipeline runs automatically without sending data to any cloud AI API.  
As shown on the left, it retrieves bounded candidates, computes multilingual semantic similarity using local ONNX MiniLM embeddings plus Bengali/English/Banglish normalization, scores location and date relevance, and compares images using OpenCLIP visual embeddings and 64-bit DCT perceptual hashing for duplicate photos.  
On the right is a real Match Analysis screen matching two different photographs of the same brown leather backpack near BUET Campus with 79% text similarity and 78% OpenCLIP visual similarity (86% overall).  
Crucially, similarity scores are assistive rankings—not probabilities—and never automatically approve ownership.  
*Transition:* Let us see how users submit and verify ownership claims directly.

## Slide 7 — Direct Claim & Ownership Verification (~50s)
Every active Lost Report offers two frictionless direct claim actions without requiring the user to file a separate Found Report.  
First, **"I Found This Item"** lets someone who physically holds the item report where and when they found it with an optional private photo; answering "No" to physical possession blocks misleading submission.  
Second, **"This Item Belongs to Me"** allows an owner to submit an encrypted private identifying feature for manual verification.  
As shown in the screenshots, the report owner can review details, request more information, accept, or reject with private internal notes—and accepting a claim never marks the item recovered until physical handover is confirmed.  
*Transition:* Let us see how notifications, messaging, and dual-party handover complete the recovery.

## Slide 8 — Notifications, Messaging & Safe Recovery (~45s)
When a qualifying match is detected, both the Lost Report owner and Found Report owner receive real-time Socket.IO alerts and persistent database notifications explaining the matched signals, while duplicate notifications are suppressed for unchanged pairs.  
Users coordinate safely inside authenticated in-app chat rooms with advance-fee scam reminders—never exposing personal phone numbers or emails.  
Finally, both the owner and finder must independently confirm the physical handover inside a database transaction, generating an official Recovery Record, printable PDF Recovery Certificate, and deduplicated contribution points.  
*Transition:* Now let us look at the administrative and analytical capabilities.

## Slide 9 — Admin Dashboard, Analytics & Operations (~45s)
Authorized administrators and moderators have a full operations dashboard powered strictly by live MySQL queries.  
The left screenshot shows real KPIs, date range filters (30d, 90d, 1 year, All), PDF/CSV analytics exports, and Chart.js visualizations by category and Bangladesh division.  
The right screenshot shows the Local AI Engine dashboard displaying local ONNX model status, match classifications, and safe match reprocessing.  
Admins also manage user roles and suspensions, inspect searchable immutable audit logs, and create or verify AES-256-GCM encrypted MySQL backups directly from the interface.  
*Transition:* Next, let us review the security controls and relational database design behind the platform.

## Slide 10 — Security Architecture, Database & Reliability (~50s)
Security and reliability are built into every layer of the system.  
We enforce bcrypt password hashing, mandatory email verification, MySQL session persistence, strict RBAC, global and post-Multer CSRF tokens, rate limiting, parameterized SQL queries, EJS XSS escaping, open redirect sanitization, and CSV formula injection protection.  
Private finder secrets and handover venues are encrypted with AES-256-GCM, uploaded images undergo magic-byte checks and EXIF metadata stripping, and IDOR checks guard claims, chats, receipts, and certificates.  
The database contains 45 normalized MySQL tables managed through 9 migrations with full SQLite 3 test parity and SHA-256 verified encrypted backups.  
*Transition:* Let us conclude our technical overview with actual test results and future improvements.

## Slide 11 — Testing, Verified Results & Future Improvements (~50s)
All metrics on the left come from actual executed test runs.  
All 86 automated unit, integration, and security tests pass via `npm test`, verifying end-to-end workflows, SQLi/XSS/CSRF/IDOR resistance, handover concurrency, and production demo lockouts.  
Our strict offline verification script blocked all external network calls and confirmed zero outbound requests while achieving 0.81 Bengali-to-English matching, 0.85 Banglish-to-English matching, and 0.83 OpenCLIP visual similarity across two angles of the same backpack.  
Live browser QA confirmed zero console errors. On the right, we clearly separate planned future enhancements such as fine-tuned Bengali vision models, offline vector map tiles, and a native mobile app.  
*Transition:* Let us wrap up on our final slide.

## Slide 12 — Conclusion & Thank You (~25s)
In summary, LostFinder Bangladesh turns an unstructured everyday problem into an organized, privacy-first, AI-assisted recovery platform designed for Bangladesh.  
It unifies nationwide reporting, local multilingual and visual matching, direct claims, secure communication, and verified handover recovery—all running reliably on localhost.  
Thank you very much for your time and attention. We are now happy to answer your questions and begin a live demonstration.

---

## Quick Examiner Q&A Prep Sheet
- **Q: Does the AI require an internet connection or paid API key?**  
  *A:* No. Quantized ONNX models (`paraphrase-multilingual-MiniLM-L12-v2` and `clip-vit-base-patch32`) and 64-bit DCT pHash run 100% locally on the CPU after one-time installation, verified with 0 external network calls.
- **Q: Can the AI automatically approve a claim if the match score is high?**  
  *A:* Never. Match scores are assistive rankings only; every claim requires human ownership verification and dual-party physical handover confirmation before an item is marked Recovered.
- **Q: How do you protect private evidence and personal contact details?**  
  *A:* Finder secrets, private identifying features, and handover venues are encrypted with AES-256-GCM; private uploads live outside `src/public/` in `storage/private/` behind strict IDOR authorization checks; EXIF/GPS metadata is stripped from public photos.
- **Q: What happens if a feature like OpenStreetMap or SMTP is unavailable offline?**  
  *A:* The app degrades gracefully: Leaflet displays a saved Bangladesh location fallback card offline, and unconfigured SMTP logs previews to a dev-only local outbox without ever falsely claiming delivery.
