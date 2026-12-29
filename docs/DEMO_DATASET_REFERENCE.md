# LostFinder Bangladesh — Exam Demo Dataset & Asset Reference

All 20 preloaded Final Examination reports are deterministically seeded via `npm run demo:seed` ([`src/services/demoEnvironmentService.js`](file:///c:/Users/REDWAN%20AHMED%20SAWKHIN/Desktop/Lost%20FInder%20Project/lostfinder-bangladesh/src/services/demoEnvironmentService.js)), tagged `is_demo = 1` with Case IDs `LF-DEMO-2026-0001` through `LF-DEMO-2026-0020`, and paired with 100% local offline photographs in `src/public/uploads/public/demo/`.

---

## 1. Preconfigured Scenarios (A–H) & Measured Local AI Results

Scores below were measured directly from real local CPU inference (`Xenova/paraphrase-multilingual-MiniLM-L12-v2` + `Xenova/clip-vit-base-patch32` + 64-bit DCT pHash) on AMPPS MySQL:

| Scenario | Lost Case ID | Found Case ID / Claim | Purpose | Measured Local AI Result |
|---|---|---|---|---|
| **A** | `LF-DEMO-2026-0001` (Bangla Samsung S24, Dhanmondi) | `LF-DEMO-2026-0002` (Banglish Samsung S24, Dhanmondi) | Bangla ↔ Banglish cross-lingual match | **89.39%** (`possible_match`), Text AI `83.66%`, Visual `100%`, Notified = Yes |
| **B** | `LF-DEMO-2026-0003` (Bangla Brown Wallet, Mirpur) | `LF-DEMO-2026-0004` (English Brown Wallet, Mirpur) | Bengali ↔ English semantic match | **86.00%** (`possible_match`), Text AI `62.02%`, Visual `100%`, Notified = Yes |
| **C** | `LF-DEMO-2026-0005` (Blue Student Backpack, DU TSC) | `LF-DEMO-2026-0006` (Blue School Bag, Shahbagh) | Possible/low-confidence match without auto-approval | **65.26%** (`low_confidence`), Text AI `68.33%`, Visual `30.57%`, Notified = Yes |
| **D** | `LF-DEMO-2026-0007` (Silver HP Laptop, Uttara) | `LF-DEMO-2026-0008` (Black Wallet, Farmgate) | Non-match control (different category) | **No match created, 0 notifications** (Wallet `0003` vs `0008` also scored `43.65%` `below_threshold`, `0` notifications) |
| **E** | `LF-DEMO-2026-0009` (Brown Leather Backpack — Angle 1 indoor) | `LF-DEMO-2026-0010` (Brown Leather Backpack — Angle 2 outdoor) | **Visual Image Similarity** across 2 distinct photos | **86.49%** (`possible_match`), **OpenCLIP Visual `78.02%`** (`clip_visual`), Text AI `79.37%`, Notified = Yes |
| **F** | `LF-DEMO-2026-0011` (Casio Silver Watch, Sylhet) | `LF-DEMO-2026-0012` (Casio Analog Watch, Sylhet) | **Duplicate Image Detection** (64-bit DCT pHash) | **88.51%** (`possible_match`), **pHash Hamming `0/64`** (`100%`), Text AI `85.56%`, Notified = Yes |
| **G** | `LF-DEMO-2026-0013` (Black Anker Earbuds, Mohammadpur) | `CLM-DEMO-2026-G001` (`FOUND_BY_CLAIMANT`) | Direct Quick Found Claim workflow | Status `PENDING`, physical possession confirmed, secure chat ready |
| **H** | `LF-DEMO-2026-0014` (House Keys + Wooden Keychain, CU) | `CLM-DEMO-2026-H001` (`OWNER_CLAIM`) | Direct Ownership Claim workflow | Status `PENDING`, encrypted private identifying feature stored |

---

## 2. Complete 20-Report Catalog & Local Image Mapping

| Case ID | Type | Item Name | Category | Location (Bangladesh) | Local Offline Image (`src/public/uploads/public/`) |
|---|---|---|---|---|---|
| `LF-DEMO-2026-0001` | Lost | কালো Samsung Galaxy S24 ফোন | Mobile Phones | Dhanmondi, Dhaka | `demo/demo-01-samsung-s24-black.jpg` |
| `LF-DEMO-2026-0002` | Found | Black Samsung Galaxy S24 Mobile | Mobile Phones | Dhanmondi, Dhaka | `demo/demo-01-samsung-s24-black.jpg` |
| `LF-DEMO-2026-0003` | Lost | বাদামি চামড়ার মানিব্যাগ | Wallets | Mirpur, Dhaka | `demo/demo-09-wallet-brown-leather.jpg` |
| `LF-DEMO-2026-0004` | Found | Brown Leather Wallet | Wallets | Mirpur, Dhaka | `demo/demo-09-wallet-brown-leather.jpg` |
| `LF-DEMO-2026-0005` | Lost | Blue Student Backpack | Bags | University of Dhaka, Shahbagh | `demo/demo-12-backpack-blue-student.jpg` |
| `LF-DEMO-2026-0006` | Found | Blue School Bag | Bags | Shahbagh, Dhaka | `demo/demo-45-backpack-blue-campus.jpg` |
| `LF-DEMO-2026-0007` | Lost | Silver HP Pavilion Laptop | Laptops | Uttara, Dhaka | `demo/demo-05-hp-pavilion-silver.jpg` |
| `LF-DEMO-2026-0008` | Found | Black Leather Bifold Wallet | Wallets | Farmgate, Dhaka | `demo/demo-10-wallet-black-bifold.jpg` |
| `LF-DEMO-2026-0009` | Lost | Brown Leather Backpack | Bags | BUET Campus, Shahbagh | `demo/demo-48-brown-backpack-angle1.jpg` |
| `LF-DEMO-2026-0010` | Found | Brown Leather University Bag | Bags | BUET Campus, Shahbagh | `demo/demo-49-brown-backpack-angle2.jpg` |
| `LF-DEMO-2026-0011` | Lost | Casio Silver Wristwatch | Watches | Sylhet Sadar, Sylhet | `demo/demo-17-casio-watch-silver.jpg` |
| `LF-DEMO-2026-0012` | Found | Silver Casio Analog Watch | Watches | Sylhet Sadar, Sylhet | `demo/demo-17-casio-watch-silver.jpg` |
| `LF-DEMO-2026-0013` | Lost | Black Wireless Earbuds in Charging Case | Electronics | Mohammadpur, Dhaka | `demo/demo-20-earbuds-black-case.jpg` |
| `LF-DEMO-2026-0014` | Lost | House Keys with Wooden Keychain | Keys | Hathazari (CU), Chattogram | `demo/demo-25-keys-house-wooden.jpg` |
| `LF-DEMO-2026-0015` | Lost | Red Commuter Bicycle with White Frame Stripe | Bicycles | Motihar (RU), Rajshahi | `demo/demo-47-bicycle-commuter.jpg` |
| `LF-DEMO-2026-0016` | Lost | University Student ID Lanyard (Fictional Demo) | Documents | DU Curzon Hall, Dhaka | `demo/demo-32-lanyard-student-holder.jpg` |
| `LF-DEMO-2026-0017` | Found | Dark Grey Scientific Calculator | Electronics | BUET Library, Dhaka | `demo/demo-46-scientific-calculator.jpg` |
| `LF-DEMO-2026-0018` | Lost | Canon EOS DSLR Camera | Electronics | Shahbagh, Dhaka | `demo/demo-22-camera-canon-dslr.jpg` |
| `LF-DEMO-2026-0019` | Found | Black Compact Umbrella & Power Bank | Accessories | Farmgate, Dhaka | `demo/demo-35-umbrella-black-compact.jpg` |
| `LF-DEMO-2026-0020` | Found | Hardcover Software Engineering Notebook | Books | Dhanmondi 27, Dhaka | `demo/demo-33-books-hardcover-notebook.jpg` |
