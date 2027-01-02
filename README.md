# Hiyorisando POS · ERP

English | [한국어](README.ko.md)

An **in-house web POS + lightweight ERP** built for the real store operations of **Hiyorisando** — [@Hiyorisando_official](https://www.instagram.com/hiyorisando_official/) — a bakery brand that runs pop-up stores nationwide. This isn't a demo or a portfolio project; it's a system in daily production use for checkout and settlement across multiple pop-up locations.

It covers the full back-office workload a pop-up store operation needs in one system: order entry and checkout (POS), inventory management, HR management (candidate tracking, per-part roster assignment, a kitchen attendance kiosk, automated payroll settlement with deductions and social-insurance eligibility, e-signed employment contracts, monthly labor reports for the tax accountant), and sales analytics.

---

## Core features

| Module | Description |
|--------|-------------|
| **Login & signup** | Pick a workplace (pop-up or kitchen) first, then sign in with email/password or **Kakao** — on phones the KakaoTalk app opens directly (Kakao JS SDK), and login finishes even when Kakao returns in a new tab. Show-password buttons, the last workplace is remembered, a "forgot password? ask an admin" hint appears only after a wrong password. "Create account" offers **signing up directly with Kakao** or by email. Signup needs an invite code, and a phone number that already has an account is sent to that account instead of creating a second one; a new member who isn't in HR yet gets a **temporary profile at the workplace they chose**, so they can log in right away |
| **POS** | Touch/keyboard-friendly cashier checkout showing only the menus each pop-up sells, tier-based revenue banners and confetti, a "today" panel (per-menu sales, cumulative curve, vs. yesterday / same weekday last week / the same run-day of the store's previous pop-up, all at the same minute), a warning when checking out under a pop-up that has already ended, a live sales battle between pop-ups running the same day, and a shared co-edited note. Checkout never waits behind data loads (reads go through a GET route, not the one-at-a-time Server Action queue), and a retried checkout can't save the same order twice (client request id + unique index). The cart survives a reload or a tab switch for 10 minutes, and payments taken offline are kept on the device and saved with their original time once back online. The screen stays awake while the POS is open |
| **Customer display** | Real-time cart mirroring screen relayed purely over WebSocket, no checkout capability |
| **Inventory** | Dual-unit tracking of sealed/opened ingredient remainders, restock history, a visual storage board (drag-and-drop shelves/fridges) — *temporarily disabled (`lib/features.ts`)* |
| **HR management (HRM)** | Candidate/active/retired worker status, per-popup/per-part roster assignment (optimistic-update grid, last-week copy, assigning one person to many days by weekday), a shift-notice copy dialog (choose phone numbers, breaks and parts, then edit the text), per-popup closed days (department-store holidays) excluded from bulk assignment; a hiring tab shows unfilled cashier slots on a calendar and list and copies a ready-to-paste job post per pop-up; workers active at multiple stores are tracked via an N:M popup-assignment history table. Putting someone on a roster records them as that pop-up's staff automatically, and shifts already booked at another pop-up that day are flagged. A pop-up's default shift follows its period when the dates are edited. Profiles created at signup carry a "가입 · 시급 필요" badge and a "배치 필요" filter until an hourly rate is set. Kitchen rosters can be filled from each worker's fixed weekdays without touching existing entries |
| **Attendance kiosk** | A kitchen iPad logged in with a dedicated `kiosk` role: clock-in/out by phone number; clock-out overwrites that day's roster assignment with the actual times (planned times kept for audit). Days with a roster entry but no clock-in are flagged in payroll and sent to Discord every morning |
| **Payroll** | Paid hours from a single work-hour module (break rules, overnight shifts), monthly (kitchen) or per-pop-up (cashier) settlement, saved adjustments and paid checkmarks, quick deductions (freelance withholding, employment insurance, national pension, health insurance + long-term care — withholding follows the payment date: 3.3% in 2026, 2.2% from 2027; insurance follows the work month; saved deductions keep the rate they were saved with), per-worker default deductions with bulk apply, national pension/health insurance eligibility per month, KakaoTalk-ready pay slip text (including the payout account). Hourly rates apply by work date — from 2027-01-01 a company floor of ₩13,000 (above minimum wage ₩10,700 × 1.2 weekly-holiday factor), and periods spanning Dec–Jan are split by date. The screen walks through check → deductions → payout, with exports in one menu |
| **Labor reports** | One click per month: an Excel file for the tax accountant (1–31 day grid, days/hours/pay, eligible-for-insurance list with national ID and start date) and the official *근로내용 확인신고서 (daily workers)* form rendered as PDF, 4 workers per page |
| **My shifts** (내 근무) | Workers see their monthly calendar and an estimated pay card that mirrors the admin payroll detail (base pay, adjustments, optional withholding preview, insurance deductions, paid status, per-day breakdown). The pay figure counts up on open. The next shift (date, time, store, coworkers' names) sits on top, upcoming and past shifts are listed separately, and workers can ask to drop or re-time a future shift — the roster changes only after an admin approves |
| **MY** | Profile, bank account, health certificate, avatar, email, Kakao link status (linked date), password change, order stats, contracts to sign. A new member waiting for an hourly rate sees a "근무 준비 중" notice. Unsigned contracts and missing details are gathered in a to-do list, with a red dot on the MY tab |
| **E-signed employment contracts** | Standard employment contract PDF generated and previewed server-side in real time, signed by workers directly in the app. States the weekly-holiday-inclusive wage breakdown, blocks saving below minimum wage, notes a mid-contract rate change (2027), and uses each day's scheduled break |
| **Sales analytics** | One screen: ① today (revenue card, per-pop-up curves, yesterday / last week / previous pop-up comparison, item ranking; the order list loads only when expanded) ② monthly calendar — tap a date for a per-pop-up day sheet to view and correct revenue, orders, hours and menu quantities in place and step to the previous or next day; tap a pop-up row to open its analysis ③ pop-up analysis (loads when expanded; paste an Excel sales sheet, report PDF) ④ lifetime total (loads when scrolled into view). Per-pop-up fixed fee rates give an expected settlement (revenue − fee), and a floating calculator bubble (settlement / deductions) opens from anywhere. A to-do card on top lists shift-change requests (approve/reject in place), inactive pop-ups about to open, open shifts this week, unpaid ended pop-ups and unsigned contracts. Amounts are labelled as rough POS figures or department-store figures entered later, and each pop-up shows what is left after fees, cashier labor and material cost |
| **Settings** | Menu CRUD and per-pop-up menu on/off, pop-up periods / closed days / fee rates, users and roles, developer tools (deployed version, disabled features, server-action checks, DB schema). Admins can switch the whole app to what staff see, and back, with one button in the top nav. A pop-up that has not opened yet shows a preparation checklist and can copy menus, prices, fee and shifts from an earlier pop-up |
| **Notifications** | Discord webhooks — tapping the title opens the related screen. Logins (workplace, Kakao/password), signups (how they signed up, HR placement), orders ("today's Nth order", line amounts, cashier, today's totals, best sellers), kitchen clock-in/out (time, break, hours worked), role changes (before → after), contract signing, account deletion, Kakao link/unlink, password resets, server-action failures (excluding kiosk input mistakes such as a wrong phone number), and a daily 09:00 KST missing-clock-in digest (Vercel Cron). No phone numbers, national IDs, bank accounts or emails are sent |

---

## Screenshots

<table>
  <tr>
    <td align="center" colspan="2"><b>POS checkout screen</b><br/><img src="public/screenshots/pos.png" alt="POS" width="100%"/></td>
  </tr>
  <tr>
    <td align="center"><b>Sales analytics — today vs. yesterday / last week</b><br/><img src="public/screenshots/stats_1.png" alt="Stats today" width="100%"/></td>
    <td align="center"><b>Sales analytics — per-pop-up analysis</b><br/><img src="public/screenshots/stats_2.png" alt="Stats per pop-up" width="100%"/></td>
  </tr>
  <tr>
    <td align="center"><b>Sales analytics — single-day drill-down</b><br/><img src="public/screenshots/stats_3.png" alt="Stats day detail" width="100%"/></td>
    <td align="center"><b>HR — per-part roster assignment</b><br/><img src="public/screenshots/schedule.png" alt="Roster" width="100%"/></td>
  </tr>
  <tr>
    <td align="center"><b>Payroll — deductions & pension/health eligibility</b><br/><img src="public/screenshots/payroll.png" alt="Payroll" width="100%"/></td>
    <td align="center"><b>Attendance kiosk</b><br/><img src="public/screenshots/attendance.png" alt="Attendance" width="100%"/></td>
  </tr>
  <tr>
    <td align="center"><b>My shifts — estimated pay</b><br/><img src="public/screenshots/worker_schedule.png" alt="Worker schedule" width="100%"/></td>
    <td align="center"><b>Inventory — visual storage board</b><br/><img src="public/screenshots/inventory.png" alt="Inventory" width="100%"/></td>
  </tr>
  <tr>
    <td align="center"><b>Settings — menu CRUD, pop-up management</b><br/><img src="public/screenshots/settings.png" alt="Settings" width="100%"/></td>
    <td></td>
  </tr>
</table>

> Staff names, phone numbers, national ID numbers and bank accounts in the screenshots are replaced with fake values.

---

## Tech stack

| Area | Technology | Why |
|------|-----------|-----|
| Framework | Next.js 16 (App Router) | Server Actions minimize the server/client boundary; no separate API server needed |
| Language | TypeScript 6 | End-to-end type safety for Server Action return types, all the way to the client |
| UI | React 19 + Tailwind CSS 4 + Framer Motion | Declarative animation alongside server components |
| Server state | TanStack Query v5 | Optimistic updates + query cache invalidation |
| Form validation | Zod | Schema validation of Server Action inputs |
| Charts | Recharts | Sales analytics visualization |
| Auth | Supabase Auth (email + password) + Kakao Login | 3-tier role system (admin > manager > user), route-level protection in `proxy.ts` |
| Realtime | Supabase Realtime Broadcast + Presence | No need to manage WebSocket infrastructure directly; fully compatible with Vercel serverless |
| Database | Supabase (PostgreSQL) | Principle of least privilege via RLS + separated service role |
| PDF generation | @react-pdf/renderer + pdfjs-dist | Employment contracts, pop-up reports and the labor-report form; the preview reuses the same component (mobile falls back to pdfjs-dist canvas rendering since iframe PDF viewers aren't supported) |
| Spreadsheets | ExcelJS | Monthly labor-report workbook for the tax accountant, loaded only when the button is pressed |
| Collaborative editing | Yjs | Conflict-free shared POS note across iPads (CRDT over Realtime Broadcast) |
| Testing | Vitest | Unit tests for pure logic like payroll and work-hour calculations |
| Deployment | Vercel | Edge network + Cron (daily missing-clock-in digest) |

---

## Architecture decision records

### Server Actions vs API Routes
**Decision:** Unify all DB calls under Server Actions (`app/actions/`); admin-only actions re-verify the role inside the action itself.
**Why:** API Routes require a separate `fetch` call and serialization, while Server Actions can be used like plain function calls and aren't included in the client bundle. A single `wrap()` helper handles all errors consistently as `ApiResponse<T>`. However, a Server Action is effectively a public POST endpoint, so `proxy.ts`'s page-level protection doesn't apply to it — sensitive actions (permission changes, PII lookups) directly re-check the role inside the action itself via the `requireAdmin()` / `getManagerSession()` pattern.

```
app/actions/
├── _base.ts        # wrap() helper, shared error handling
├── menu.ts          # Menu CRUD
├── orders.ts        # Order save/query/delete
├── stats.ts         # Sales analytics, manual sales entry
├── inventory.ts      # Stock deduction/restock
├── schedule.ts        # Popup (store) CRUD
├── staff.ts            # Candidate/active worker profile management
├── staffPopups.ts       # Worker ↔ popup many-to-many assignment
├── roster.ts              # Part definitions, per-date assignment, tier ranking
├── payroll.ts                # Payroll settlement, deductions, pension/health eligibility, labor reports
├── attendance.ts              # Kitchen attendance kiosk (clock-in/out, missing clock-ins)
├── storage.ts                  # Visual storage board for inventory
├── workers.ts                 # Staff accounts/profiles, invite-code signup
├── shiftRequests.ts            # Shift change requests and approval
├── popupSetup.ts / popupCosts.ts # Pop-up opening checklist & copy, material cost
├── contracts.ts                # Employment contract creation, e-signature, deletion
├── pos-note.ts                  # Shared POS note (Yjs document)
├── devtools.ts / error-report.ts # Diagnostics, client error reporting
└── discord.ts                    # Discord notifications
```

### Migrating from a temporary password/token scheme to a unified Supabase Auth system
**Decision:** Retire the env-based staff password + localStorage token scheme in favor of unifying all staff and admins under Supabase Auth (email + password) accounts, introducing a 3-tier role system (`admin > manager > user`).
**Why:** The old scheme became more cumbersome to operate as headcount grew (shared passwords), and the server had no way to identify who was actually logged in. After the switch to Supabase Auth, the source of truth for roles lives in `user_profiles.worker_role` and a database trigger mirrors it into the Auth `app_metadata.role` claim in the same transaction (users cannot edit `app_metadata`, unlike `user_metadata`). Signup is gated by invite code only. Initial passwords are set to the worker's phone number so onboarding requires no separate instructions, and if forgotten, an admin can instantly reset it to that default from the Settings tab.

### POS reads through a GET route, not Server Actions
**Decision:** The POS screen's data loads (menu, today's sales, recent orders, per-pop-up sales, comparisons) go through `GET /api/pos/read` (`lib/posRead.ts`); only `saveOrder` stays a Server Action.
**Why:** The Next.js client sends Server Actions one at a time. After each checkout about six refreshes queued up, and the next customer's `saveOrder` waited behind them. Reads over GET run in parallel and never block a checkout. The route calls the same action functions, so auth checks are unchanged.

### Kakao login without a Supabase OAuth provider
**Decision:** Kakao OAuth is handled directly (`app/api/auth/kakao/start`, `/callback`, `lib/kakao.ts`) with HMAC-signed `kakao_state` / `kakao_pending` cookies; once a Kakao user is matched to an account, the server issues a normal Supabase session (admin `generateLink` + `verifyOtp`). The chosen workplace rides in the signed state so login completes even when KakaoTalk returns in a new tab.
**Why:** Accounts stay one Supabase Auth system with the same role claims, workplace check and admin second code; Kakao is only another way to prove who you are. Existing staff link Kakao with their password once; new staff leave with `signup` in the signed state and land straight on the signup form (if a matching account is found, linking is offered first). An admin password reset clears `kakao_only`, so the account can also use a password.

### Migration versions checked at build
**Decision:** `prebuild` runs `scripts/check-migrations.mjs`, which compares the versions applied on the remote DB (service-role-only RPC `list_migration_versions()`) with `supabase/migrations/*.sql`. A remote version missing locally fails the build and names the file to rename; a local file not yet applied only warns. `lib/migrations.test.ts` checks file-name format and duplicate versions offline.
**Why:** Migrations applied through the Supabase MCP get the apply time as their version; a hand-named local file drifted and the deploy reported "Remote migration versions not found in local migrations directory".

### Broadcast vs DB polling
**Decision:** Use Supabase Realtime Broadcast for cart state synchronization.
**Why:** The cart is ephemeral data until checkout — there's no reason to persist it in the DB. Broadcast relays over WebSocket with no DB I/O, and is unaffected by Vercel serverless function restarts.

### Service role key isolation
**Decision:** Isolate `lib/supabase-admin-client.ts` as a separate module.
**Why:** This physically prevents accidental `NEXT_PUBLIC_` prefix mistakes. Because the file itself is only imported from Server Actions, it can never end up in the client bundle. The roles of the anon client (`supabase-browser.ts`, `supabase-server.ts`) and the admin client (`supabase-admin-client.ts`) are cleanly separated at the code level.

### Employment contract PDFs — server-rendered, with the original JSONB payload retained
**Decision:** PDFs are always generated server-side (via `@react-pdf/renderer`'s `renderToBuffer`), and the entire form data as filled in at authoring time is stored alongside it in `contracts.contract_data` (JSONB). `contracts.worker_id` only ever references `staff_profiles.id`, the single source of truth for workers.
**Why:** When a worker e-signs, every field the employer entered (hourly rate, work days, insurance enrollment, etc.) must be preserved exactly, with only the signature data appended, in order to regenerate the PDF. The preview (`PDFPreviewPanel`) reuses the same `ContractDocument` component client-side, eliminating any visual mismatch between the authoring screen and the final PDF. Workers used to be split across an event-scoped table (`workers`) and an account-scoped table with independent id spaces, which once caused data corruption from id collisions — this was consolidated into a single reference to `staff_profiles`.

### Modeling multi-store workers — an N:M join table
**Decision:** A worker's "current popup" stays a single value on `staff_profiles.popup_id` (cashier-only), while the history of popups they've worked across is tracked separately in `staff_popup_assignments` (worker ↔ popup many-to-many).
**Why:** Given the nature of pop-up stores, it's common for one person to work at different stores across different periods. A single popup value alone can't represent past work history, so the roster candidates and the "add existing worker" feature in the HR tab were designed specifically around this join table.

### Soft delete
**Decision:** Deleting a menu item sets `is_active = false`.
**Why:** `order_items.menu_item_id` references `menu_items.id` as a foreign key. A hard delete would break that FK for past orders, making sales aggregation impossible. Soft delete permanently preserves order history and revenue integrity.

### Sales corrections — one precedence rule, in the database
**Decision:** Daily figures follow *pop-up correction (`popup_daily_sales`) > that pop-up's POS rollup (`sales_daily`)*, and a whole-day correction (`daily_sales`) overrides the sum of pop-ups. The rule lives only in the SQL functions `get_popup_day_sales` / `get_day_sales`; every screen (calendar, lifetime totals, pop-up stats, today, POS banner) calls them.
**Why:** Pop-ups inside department stores are settled on the store's official figures, which differ slightly from the POS. The same rule used to be re-implemented in four places, and one day's revenue showed different numbers on different screens.

### Attendance overwrites the roster with actual times
**Decision:** Clocking out rewrites that day's `roster_assignments` row with the measured times and break; the planned values are kept in `attendance_records.planned_*`. Payroll still reads only the assignment row.
**Why:** Payroll, the roster and the worker's own screen must agree on one number. Keeping actuals in a separate table would have forced every payroll query to merge two sources.

### Deductions and insurance eligibility as pure functions
**Decision:** Withholding, insurance premiums (`lib/payroll-deductions.ts`) and the monthly national pension/health insurance eligibility rule (`lib/nationalPension.ts`: 8+ days, 60+ paid hours or ₩2.2M+, and only if the worker also worked the previous month) are pure, unit-tested functions. Admin payroll, the bulk-apply button, the worker's estimated pay, the labor reports and the deduction calculator all call them.
**Why:** These numbers go to workers and to government filings. A single tested source keeps the admin screen, the worker screen and the exported documents identical.

---

## Realtime sync architecture

The cashier and customer-facing screens relay over Supabase Realtime Broadcast via WebSocket with no DB persistence, and are fully compatible with Vercel serverless.

```
Cashier (/pos)                               Customer (/display)
┌────────────────────────┐                  ┌────────────────────────┐
│  counts state changes   │  cart_update     │  View mode             │
│  → sends cart_update    │ ──── Broadcast ──→│  Real-time cart mirror │
│                        │                  │  Shows color/qty/total  │
│  receives customer_update│←─── Broadcast ───│  Order mode            │
│  → updates counts        │  customer_update  │  Menu tap → sends delta│
└────────────────────────┘                  └────────────────────────┘
       │  checkout_complete ──────────────────────────────→ Checkout complete overlay
       │                                                    + confetti animation
       └── Presence ──────────────────── Live list of connected cashiers

Channels: orders-{popupId}, cart-display-{popupId}, pos-presence-{popupId},
          pos-note-*(+ pos-note-editors Presence), inventory-*, stats-today-*, menu-items-stock-*
```

---

## Auth & security design

```
proxy.ts (Next.js 16, replaces middleware.ts — creating both causes a conflict, so
          middleware.ts must never be created)
  admin only:      /stats, /hr, /settings
  any logged-in:   /inventory (editing is guarded inside the Server Actions)
  kiosk role:      locked to /attendance (admins may also open it)
  Behavior: validates the JWT locally on every request via supabase.auth.getClaims()
            (asymmetric key, JWKS cached in-instance) — eliminates the per-request
            Auth-server round trip that getUser() requires
            Unauthenticated or insufficient role → redirect to /pos

app/password-gate.tsx (client, wraps the whole app)
  Public paths (bypassed): /, /display
  Login: supabase.auth.signInWithPassword() or Kakao (server-issued session) → popup-access check
         → admins must enter ADMIN_LOGIN_CODE (verified server-side, stored as an
           httpOnly per-session proof cookie; without it proxy/actions treat them as user)
  Signup: createWorkerAccount() Server Action — after invite-code verification,
          creates the Auth account + inserts into user_profiles; initial
          password = phone number (Kakao signups get a random password nobody knows).
          If HR has no matching person, a staff_profiles row is created at the
          chosen workplace (auto_created) so the new member can log in

app/(admin)/layout.tsx, app/(staff)/layout.tsx (server components)
  Additional protection via getSession() — since proxy.ts has already
  validated the session, reading cookies directly is sufficient without
  the network round trip getUser() would require

Server Action self-guards
  proxy.ts only protects page routes — a Server Action is effectively a
  public POST endpoint, so sensitive actions (permission changes, PII
  lookups, password resets, etc.) re-verify the session and role directly
  inside the action via the requireAdmin() / getManagerSession() pattern
```

**Client/server key isolation**

```
lib/supabase-browser.ts  ← ANON_KEY, client-side login/signup/storage uploads
lib/supabase-server.ts   ← ANON_KEY, auth checks in server components/actions
lib/supabase-admin-client.ts    ← SERVICE_ROLE_KEY, imported only from Server Actions
lib/supabase.ts          ← ANON_KEY, dedicated singleton for client realtime channels
```

`supabase-admin-client.ts` is a server-only module and is never included in the client bundle.

**Sensitive data encryption** — highly sensitive personal data such as national ID numbers is encrypted at rest with `PII_ENCRYPTION_KEY`, and only masked values are ever shown on screen.

---

## User roles

| Role | Description | Accessible routes |
|------|-------------|-------------------|
| **Guest** | Ordering customer | `/display` |
| **Staff** (user) | Cashier / kitchen worker | `/pos`, `/my`, `/schedule`, `/inventory` (read-only) |
| **Manager** | On-site manager | All of the above + `/inventory` (edit) |
| **Kiosk** | Kitchen iPad account for clocking in/out | `/attendance` only |
| **Admin** | Overall operations lead | All routes + `/stats`, `/hr`, `/settings`, `/attendance` |

All roles share the same Supabase Auth account system; permissions are distinguished solely by the `app_metadata.role` JWT claim, evaluated in one place (`lib/auth-role.ts`) by both `proxy.ts` and Server Actions. Never read the role from `user_metadata` — any logged-in user can rewrite it from the browser. The role read on the client is only used to decide what to show in the UI — actual access control is entirely enforced by `proxy.ts` and the in-action guards in Server Actions.

---

## Project structure

```
app/
├── page.tsx                    # Landing — role selection (no auth required)
├── proxy.ts                    # Route session validation (Next.js 16, replaces middleware.ts)
├── password-gate.tsx           # Login/signup gate (Supabase Auth)
├── providers.tsx                # TanStack Query provider
├── actions/                     # Server Actions — split by domain (see ADRs above)
├── pos/                          # Cashier POS main screen
├── display/                       # Customer display (view/order modes, no auth required)
├── my/                              # My info — edit profile, order stats, view/sign contracts
├── schedule/                         # Worker-facing schedule + estimated pay
├── attendance/                        # Kitchen attendance kiosk (kiosk / admin)
├── api/cron/attendance-alerts/        # Daily missing-clock-in digest (Vercel Cron, CRON_SECRET)
├── api/auth/kakao/                     # Kakao OAuth start / callback
├── api/pos/read/                       # POS reads over GET (keeps checkout out of the Server Action queue)
├── (admin)/                             # Protected by proxy.ts + layout.tsx (admin only)
│   ├── stats/                            # Sales analytics (split into custom hooks/components)
│   ├── settings/                          # Menu/popup management + user basics + dev tools
│   └── hr/                                 # HR — candidate/active management, roster assignment,
│                                             payroll settlement & deductions, labor reports (Excel/PDF),
│                                             contract authoring/signing/listing
└── (staff)/                               # Protected by proxy.ts + layout.tsx (admin, manager)
    ├── inventory/                          # Inventory (ingredients, stock in/out log)

components/
├── NavBar.tsx                   # Navigation — links shown vary by role tier
├── SalesBanner.tsx               # Today's revenue banner (tier-based gradient)
├── PosNoteWidget.tsx              # POS announcement memo widget (realtime sync + Presence)
├── WorkerSignModal.tsx             # Worker e-signature modal
├── PDFPreviewPanel.tsx              # Live PDF preview built on usePDF
├── ContractDocument.tsx              # Standard employment contract PDF template
└── SignaturePad.tsx                   # Canvas signature input

lib/
├── supabase-browser.ts / supabase-server.ts / supabase-admin-client.ts / supabase.ts
├── workhours.ts                  # Pure functions for payroll/paid-hour calculation (auto break deduction)
├── payroll-deductions.ts          # Withholding and insurance premium calculations
├── nationalPension.ts              # Monthly national pension / health insurance eligibility
├── insuranceReport.ts              # Labor-report rules (start date, daily average, job codes)
├── attendance.ts                   # Clock-in/out time rules
├── closedDays.ts                   # Pop-up closed-day rule
├── salesCurve.ts / dayDetail.ts     # Sales curve and minute-accurate comparisons, single-day drill-down
├── staffing.ts                    # Roster assignment candidate filtering/sorting
├── tiers.ts                        # Revenue tier system definitions
├── discord.ts                       # Discord webhook notifications (Discord length limits, deep links)
├── kakao.ts / kakao-server.ts / kakaoClient.ts  # Kakao OAuth, signed cookies, JS SDK (KakaoTalk app login)
├── posRead.ts                       # Client helper for GET /api/pos/read
└── utils.ts / date.ts                # Formatting / KST date utilities

scripts/
└── check-migrations.mjs             # prebuild: remote vs local migration versions

types/
├── api.ts                        # ApiResponse<T> and each action's return type
└── database.ts                    # Supabase table interfaces
```

---

## Database schema

31 tables on Supabase (PostgreSQL).

### Core domain

| Table | Key columns | Notes |
|-------|-------------|-------|
| `menu_items` | `id`, `name`, `price`, `color` (hex), `emoji`, `is_active`, `display_order` | Soft delete |
| `popup_menu_hidden` | `popup_id`, `menu_item_id` | Menus a pop-up does not sell (no row = sold) |
| `popup_menu_prices` | `popup_id`, `menu_item_id`, `price` | Price a pop-up charges instead of `menu_items.price` (no row = base price) |
| `orders` | `id`, `total_price`, `payment_method`, `payment_status`, `cashier_name`, `is_prepared`, `popup_id`, `client_request_id` (unique), `created_at` | KST filtering is applied at query time; `client_request_id` makes a retried checkout save once |
| `order_items` | `order_id`, `menu_item_id`, `quantity`, `unit_price`, `subtotal` | Kept for FK integrity |
| `popup_events` | `id`, `name`, `start_date`, `end_date`, `is_active`, `fee_percent` | The popup name itself doubles as the store identity; the fee rate drives the expected settlement in analytics |
| `daily_sales` | `sale_date` (UNIQUE), `total_revenue`, `total_orders`, `note` | Whole-day manual sales entry |
| `popup_daily_sales` | `popup_id`, `sale_date` (UNIQUE pair), `total_revenue`, `total_orders` | Per-pop-up correction from the store's official figures |
| `popup_closed_days` | `popup_id`, `closed_date`, `reason` | Days a pop-up does not open (department-store holidays) |
| `sales_daily` / `menu_sales_daily` | per date × pop-up (× menu) | POS rollups the sales functions read |

### Inventory

| Table | Key columns | Notes |
|-------|-------------|-------|
| `ingredients` | `id`, `name`, `category`, `unit_type` (`count`\|`weight`), `sealed_count`, `opened_remaining`, `reorder_at_containers` | Dual unit: sealed containers / opened remainder |
| `restock_events` | `id`, `ingredient_id`, `sealed_delta`, `opened_delta`, `note`, `created_by` | Manual restock log |
| `storage_objects` / `storage_object_items` | position, size, contained ingredients | Visual storage board |

### HR, roster & payroll

| Table | Key columns | Notes |
|-------|-------------|-------|
| `user_profiles` | `id`, `name`, `phone`, `bank_name`, `bank_account`, `worker_role`, `resident_reg_no_enc/masked`, `avatar_path`, `kakao_id`, `kakao_linked_at`, `kakao_only` | 1:1 with Auth account, source of truth for role |
| `staff_profiles` | `id`, `name`, `staff_role` (`kitchen`\|`cashier`), `popup_id`, `status` (`candidate`\|`confirmed`\|`inactive`), `hourly_rate`, `user_profile_id`, `auto_created` | Single source of truth for workers; `auto_created` = made at signup, shown as "needs setup" until an hourly rate is set |
| `staff_popup_assignments` | `staff_id`, `popup_id` | Worker ↔ popup many-to-many assignment |
| `roster_shifts` | `id`, `staff_role`, `popup_id`, `name`, `start_time`, `end_time`, `break_minutes` | Part definitions |
| `roster_shift_requirements` | `work_date`, `shift_id`, `required` | Required headcount per date |
| `roster_assignments` | `work_date`, `shift_id`, `staff_id`, `staff_role`, `popup_id`, `start_time`, `end_time`, `break_minutes` | Actual per-date assignment |
| `contracts` | `id`, `worker_id` (FK → `staff_profiles.id`), `popup_id`, `hourly_rate`, `pdf_url`, `contract_data` (jsonb), `worker_signed_at` | Employment contract; PDF lives in a private Storage bucket |
| `attendance_records` | `assignment_id`, `staff_id`, `work_date`, `clock_in_at`, `clock_out_at`, `planned_*`, `status` | Kiosk clock-ins; planned values kept after the assignment is overwritten |
| `payroll_payments` / `payroll_adjustments` / `payroll_adjustment_presets` | `period_key` (`month:Y-M` / `popup:id`), `staff_id`, `label`, `amount` | Paid checkmarks, deductions/allowances, reusable presets |

### Operations

| Table | Key columns | Notes |
|-------|-------------|-------|
| `memos` | `id`, `title`, `content`, `color`, `is_pinned`, `type` (`note`\|`checklist`) | **Unused** — the memo screen was removed 2026-10-09; the table is kept until the data is confirmed disposable |
| `pos_note` | `ydoc`, `epoch`, `content`, `updated_by` | Shared POS note (Yjs document), always a single row |
| `admin_code_attempts` | `user_id`, attempt counters | Rate limit for the admin second code |
| `manual_menu_sales` / `manual_daily_menu_sales` / `manual_hourly_sales` / `manual_daily_hourly_sales` | `popup_id`, (`sale_date`), `menu_item_id`/`hour`, `quantity`/`total_revenue` | Manual sales-correction entries per pop-up (whole period or per day) |

**Key design decisions:**
- `menu_items.is_active = false` — soft delete, preserves `order_items` FK integrity
- `orders.created_at` — converted to KST at query time (`getKSTDateBounds()`)
- `daily_sales.sale_date` UNIQUE constraint — guarantees upsert-on-conflict semantics
- `contracts.contract_data` (JSONB) — storage for reconstructing the original form data at signing time, to regenerate the PDF
- Work-hour calculations go through a single canonical pure function in `lib/workhours.ts` — payroll settlement, the schedule view, and per-worker totals all reuse the same function, eliminating any chance of the amount differing between screens

---

## Environment variables

Copy `.env.example` to `.env`:

```bash
cp .env.example .env
```

| Variable | Purpose | Exposure |
|----------|---------|----------|
| `NEXT_PUBLIC_SUPABASE_URL` | Supabase project URL | Public (browser) |
| `NEXT_PUBLIC_SUPABASE_ANON_KEY` | Supabase anon key | Public (browser) |
| `SUPABASE_SERVICE_ROLE_KEY` | Admin key that bypasses RLS | **Server only** |
| `SIGNUP_CODE` | Invite code required for signup | Server only |
| `ADMIN_LOGIN_CODE` | Second code admins must enter after their password; proxy and Server Actions treat an admin as a regular user until it is entered in that session. Changing it signs every admin out of admin rights. Empty = gate off | **Server only** |
| `PII_ENCRYPTION_KEY` | Encryption key for highly sensitive data such as national ID numbers (32 bytes, base64) | **Server only** |
| `CRON_SECRET` | Bearer token Vercel Cron sends to `/api/cron/attendance-alerts` | **Server only** |
| `DISCORD_WEBHOOK_URL` | Notifications for login / signup / order completion / clock-in·out / contract signing / menu reorder / role change / account deletion / Kakao link / password reset / action-failure alerts (optional) | Server only |
| `KAKAO_REST_API_KEY` / `KAKAO_CLIENT_SECRET` | Kakao Login (server-side token exchange). The redirect URI `/api/auth/kakao/callback` must be registered in the Kakao console for both the REST and JS keys | **Server only** |
| `KAKAO_STATE_SECRET` | HMAC key for the signed Kakao state / pending cookies | **Server only** |
| `NEXT_PUBLIC_KAKAO_JS_KEY` | Kakao JS SDK key — opens the KakaoTalk app for login on phones | Public (browser) |

To make someone an admin, use Settings → user management (it writes both `app_metadata.role` and `user_profiles.worker_role`). If you edit `user_profiles.worker_role` directly in the dashboard/SQL instead, the `user_profiles_sync_role` trigger copies it into `app_metadata.role`; either way the change takes effect on the user's next token refresh (≤ 1 hour) or re-login. Accounts created in Authentication → Users need a `user_profiles` row before they get any role.

---

## Running the project

```bash
yarn install
yarn dev      # http://localhost:3000
yarn build    # Production build (prebuild checks migration versions, then TypeScript type checking)
yarn lint     # ESLint check
yarn test     # Vitest — unit tests for pure logic like payroll and work-hour calculations
```
