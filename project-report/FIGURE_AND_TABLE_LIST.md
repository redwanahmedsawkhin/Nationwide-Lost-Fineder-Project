# LostFinder Bangladesh — Complete Figure and Table Inventory

This document catalogs every numbered figure (10 technical design diagrams + 11 live application screenshots = **21 figures**) and every formal table (**19 tables**) included in `LostFinder_Bangladesh_Lab_Final_Report.docx` and `LostFinder_Bangladesh_Lab_Final_Report.pdf`.

---

## Part I — List of Figures (21 Total)

### A. Software Engineering & System Design Diagrams (10 Figures — 300 DPI)

| Figure No. | Caption | Source Asset | Location |
|---|---|---|---|
| **Figure 3.1** | Software Development Lifecycle — Modified Waterfall Model with Iterative Refinement | `assets/diagrams/fig_3_1_waterfall_methodology.png` | Chapter 3 |
| **Figure 4.1** | LostFinder Bangladesh — Local-First Four-Layer System Architecture | `assets/diagrams/fig_4_1_system_architecture.png` | Chapter 4 |
| **Figure 4.2** | Context Diagram (Level-0 Data Flow Diagram) | `assets/diagrams/fig_4_2_context_diagram.png` | Chapter 4 |
| **Figure 4.3** | Level-1 Data Flow Diagram — Core Processes and Data Stores | `assets/diagrams/fig_4_3_level1_dfd.png` | Chapter 4 |
| **Figure 4.4** | UML Use Case Diagram — Actors and System Capabilities | `assets/diagrams/fig_4_4_use_case_diagram.png` | Chapter 4 |
| **Figure 4.5** | UML Activity Diagram — End-to-End Lost and Found Recovery Process | `assets/diagrams/fig_4_5_activity_diagram.png` | Chapter 4 |
| **Figure 4.6** | UML Sequence Diagram — Automatic Local AI Matching and Deduplicated Notification | `assets/diagrams/fig_4_6_ai_sequence_diagram.png` | Chapter 4 |
| **Figure 4.7** | Entity-Relationship Diagram — Core Implemented Relational Schema | `assets/diagrams/fig_4_7_er_diagram.png` | Chapter 4 |
| **Figure 4.8** | Direct Claim and Ownership Verification Workflow | `assets/diagrams/fig_4_8_direct_claim_workflow.png` | Chapter 4 |
| **Figure 4.9** | Dual-Party Safe Handover and Verified Recovery Transaction Workflow | `assets/diagrams/fig_4_9_handover_recovery_workflow.png` | Chapter 4 |

### B. Live Application Screenshots (11 Figures — Real Browser Captures from `localhost:3000`)

| Figure No. | Caption | Source Asset | Location |
|---|---|---|---|
| **Figure 8.1** | LostFinder Bangladesh Homepage — Nationwide Discovery Portal and Quick Actions | `assets/screenshots/01_homepage.png` | Chapter 8 |
| **Figure 8.2** | Lost Items Browse Page — Multilingual Smart Search and Bangladesh Location Filters | `assets/screenshots/02_lost_listings.png` | Chapter 8 |
| **Figure 8.3** | Lost Item Reporting Form — Local Category Prediction, Map Picker, and Offline Drafts | `assets/screenshots/03_lost_report_form.png` | Chapter 8 |
| **Figure 8.4** | Item Detail View — Direct Claim Action Buttons, Lifecycle Timeline, and QR Poster | `assets/screenshots/04_report_detail.png` | Chapter 8 |
| **Figure 8.5** | Local AI Match Detail View — Explainable Scoring Breakdown and Matched Attributes | `assets/screenshots/05_ai_matching_detail.png` | Chapter 8 |
| **Figure 8.6** | Direct Claim Form ("I Found This Item") with Physical Possession Verification | `assets/screenshots/06_direct_claim_found.png` | Chapter 8 |
| **Figure 8.7** | Real-Time Socket.IO Private Messaging Interface Between Claim Parties | `assets/screenshots/09_chat_room.png` | Chapter 8 |
| **Figure 8.8** | Administrator Dashboard — Live KPIs, Charts, and Platform Governance Controls | `assets/screenshots/10_admin_dashboard.png` | Chapter 8 |
| **Figure A.1** | Claim Review Interface — Owner Verification Decision and Status History | `assets/screenshots/07_claim_review_detail.png` | Appendix A |
| **Figure A.2** | Notifications Center — Automatic AI Match Alerts and Claim Status Updates | `assets/screenshots/08_notifications.png` | Appendix A |
| **Figure A.3** | Administrator Local AI Insights Panel — Model Status, Embeddings, and Reprocessing | `assets/screenshots/11_admin_ai_insights.png` | Appendix A |

---

## Part II — List of Tables (19 Numbered Tables)

| Table No. | Title | Location |
|---|---|---|
| **Table 2.1** | Core Functional Requirements Specification | Chapter 2 |
| **Table 2.2** | Non-Functional Requirements Specification | Chapter 2 |
| **Table 2.3** | Hardware and Software Environment Requirements | Chapter 2 |
| **Table 2.4** | Role-Based Access Control (RBAC) Permissions Matrix | Chapter 2 |
| **Table 3.1** | Iterative Development Phases and Engineering Milestones | Chapter 3 |
| **Table 4.1** | Verified Implemented Technology Stack and Runtime Libraries | Chapter 4 |
| **Table 5.1** | Feature Implementation Status Matrix (Implemented vs. Optional vs. Future) | Chapter 5 |
| **Table 6.1** | Complete 45-Table Relational Schema Grouped by Functional Domain | Chapter 6 |
| **Table 6.2** | Schema Definition of the `users` Table | Chapter 6 |
| **Table 6.3** | Schema Definition of the `lost_reports` and `found_reports` Tables | Chapter 6 |
| **Table 6.4** | Schema Definition of the `matches` Table | Chapter 6 |
| **Table 6.5** | Schema Definition of the `claims` Table | Chapter 6 |
| **Table 6.6** | Schema Definition of the `handover_records` and `recovery_records` Tables | Chapter 6 |
| **Table 6.7** | Schema Definition of the `audit_logs` Table | Chapter 6 |
| **Table 6.8** | Database Schema Migration History (Migrations 001 to 009) | Chapter 6 |
| **Table 7.1** | Automated Unit and Integration Test Suite Inventory (86/86 Passing) | Chapter 7 |
| **Table 7.2** | Functional and Security End-to-End Test Cases (TC-01 to TC-18) | Chapter 7 |
| **Table 7.3** | Verified Local Offline AI Matching and Visual Similarity Benchmarks | Chapter 7 |
| **Table 9.1** | Proposed Future Work and Production Scalability Roadmap | Chapter 9 |
