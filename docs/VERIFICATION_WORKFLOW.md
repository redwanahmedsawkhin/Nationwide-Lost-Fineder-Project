# Ownership Verification, Disputes & Safe Handover Workflow

## 1. Three Strictly Separated Status Systems
LostFinder Bangladesh enforces three independent verification lifecycles:

1. **Report Status** (`lost_reports.report_status`, `found_reports.report_status`):
   `draft` → `pending_review` → `published` → `matched` → `under_verification` → `recovered` / `closed` / `rejected`
2. **User Verification** (`users.user_verification_status`):
   `unverified` → `email_verified` / `phone_verified` → `identity_verified`
3. **Ownership Verification** (`claims.claim_status`):
   `not_submitted` → `pending` → `under_review` → `approved` / `rejected` / `disputed`

## 2. Verification & Handover Flow

```mermaid
flowchart TD
    A["Finder posts Found Report + Encrypted Private Details & Questions"] --> B["Matching Engine scores against Lost Reports"]
    B --> C["Claimant submits Ownership Claim + Answers + Private Evidence"]
    C --> D{"Other active claims on same item?"}
    D -->|Yes| E["Flagged as DISPUTED (Admin resolution required)"]
    D -->|No| F["Claim status: PENDING (Finder or Admin reviews)"]
    E --> G["Admin compares all competing claims & private evidence"]
    F --> H["Finder/Admin compares private answers & evidence"]
    G -->|Approved| I["Claim APPROVED + Private Chat Opened"]
    H -->|Approved| I
    G -->|Rejected| J["Claim REJECTED + Claimant Notified"]
    H -->|Rejected| J
    I --> K["Schedule Private Safe Handover (HND-...)"]
    K --> L["Owner confirms physical handover"]
    K --> M["Finder confirms physical handover"]
    L --> N{"Both parties confirmed?"}
    M --> N
    N -->|Yes| O["Handover COMPLETED -> Reports RECOVERED -> Recovery Record REC-..."]
```

## 3. Privacy Invariants
- Finder's `private_item_details` and `verification_questions.expected_answer_encrypted` are NEVER rendered on public Found Report pages, search APIs, or claimant-facing claim pages.
- Private ownership evidence files (`storage/private/`) are streamed only via `GET /files/private/evidence/:id` after validating that the requester is the claimant, the finder, or an administrator.
- Scheduled handover meeting locations are encrypted at rest and never exposed on any public route.
