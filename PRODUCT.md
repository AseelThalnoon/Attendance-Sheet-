# Product

<!-- impeccable:product-schema 1 -->

## Platform

web

## Users

The owner/admin and their own small team (a handful of trusted people, not a
multi-organisation customer base). Confirmed: this is an internal tool for
one team, not a product meant for other organisations to adopt — single
tenant is an acceptable permanent constraint, not a gap to close.

## Product Purpose

A personal and small-team attendance record: clock in/out or hand-enter days,
compute hours against a configurable daily target, track punctuality and
annual leave, and produce a printable timesheet with signature lines.

Confirmed success criterion: this is low-stakes, personal-habit-tracking
territory — visibility into hours, punctuality, and leave for the owner and a
small crew — not a payroll-grade system of record that has to survive a
formal dispute or payroll run.

## Positioning

A static front end with no framework, backed by Supabase Postgres for
auth/data, where Row Level Security (not the client) is the actual authority
over who can see or change what. The source runs as written, with nothing to
compile; the copy published to GitHub Pages is built from it by a workflow
that minifies it (decided 2026-11-15, replacing "no build step — deployment is
a file copy"; see README, **Publishing**).

## Operating Context

- Installed as a standalone PWA (portrait-primary), used primarily on mobile
  to clock in/out, with a desktop-capable admin console.
- Works the same on the web, on phones and tablets, and installed, always
  (owner, 2026-12-29): Chrome, Safari and Firefox, upright and on its side,
  English and Arabic. `tests/mobile/everywhere.js` and `tests/apple/` open it
  that way, and nothing is published until they pass.
- Admin work (people, org defaults, company-wide days, activity log, storage)
  lives in one dedicated Admin screen, not the tab strip used for the
  individual's own attendance views.
- In-app notices (announcement, open shift, backup due, unsent punch) do not
  sit on top of the screen: they are rows in a notification panel opened from a
  bell that carries a count, alongside the messages an admin sent. The bell is
  in the rail above 760px and the header row below it. Two exceptions stay in
  the page: the "you are viewing someone else's record" banner, a mode
  indicator rather than a notification, and the failed-load notice (moved out
  of the panel 2026-11-17), because it says the figures on screen cannot be
  trusted and has to be where they are.
- Notifications are asked for once per person per device, in a dialog straight
  after their first clock-in there; otherwise a quiet line under the Overview's
  sky says they are off and carries the button (owner's decision,
  2026-11-17, replacing "ask on every open until they are on").
- Offline is scoped to punches and nothing else: a clock-in/out made with no
  connection is queued on the device and uploads when the connection returns.
  Hand-entered days, settings changes and admin actions still require a
  connection. The service worker caches the shell (and the
  sky's pictures, as they are shown) only, and opens the app from
  that copy at once rather than asking the network first (decided 2026-11-15;
  a new release is taken at a safe moment, never mid-task). The signed-in
  person's own record is kept on the device so the app opens straight into it
  (decided 2026-11-17) and is removed on sign-out. This is deliberately not a
  general sync layer.

## Capabilities and Constraints

- Single tenant by design (confirmed, not a gap): every admin sees every
  user; there is no organisation/department boundary in the schema, and none
  is planned.
- No cross-tab sync; no optimistic concurrency (two admins editing the same
  day overwrite each other, `updated_at` exists but is unchecked).
- Web push exists: `push_subscriptions`, `push_notifications` and
  `push_deliveries`, a `send-push` edge function, and a scheduled clock-out
  reminder guarded to at most one per open shift per day. A reminder's Clock
  Out records the time it is tapped, and the standard end only once the day is
  over. Reminders are dropped at midnight if the phone never came on, and
  clock-in reminders stop for someone who has not opened the app in 14 days
  (time off does not count) until they open it again. An admin composes
  and targets messages from the Admin console and can see which devices
  actually received them. The installed icon still carries its own badge for
  open shifts, independently of push.
- Punch times come from the device clock and are therefore unverifiable —
  acceptable given the confirmed low-stakes/personal-tracking success bar.
- English and Arabic (owner's decision, 2026-11-22): each person picks in
  Settings › Appearance, per device, starting in the phone's language. Arabic
  is right to left, Western digits, Gregorian calendar (ar-SA with
  `ca-gregory`/`nu-latn`). The push notifications, the reminder function and
  the sign-up email are still English: a later step, which needs a migration
  and a function redeploy the owner approves. User-authored text stays
  bidi-isolated with `dir="auto"` and is never translated.
- `is_admin()` gates every policy; `profiles.role` is not writable through
  the API (role changes go through `admin_set_user_role()`, which refuses to
  remove the last administrator); `audit_log` is append-only by construction.

## Evidence on Hand

- `README.md` documents the file layout, admin console, authorisation model,
  and known limitations in detail — treat it as current product truth
  alongside this file.
- `QA_Audit_Report.txt` (2026-08-15) is a full audit and remediation record;
  open findings tracked separately in project memory.
- No testimonials, case studies, or press exist or should be fabricated.

## Product Principles

- The database is the authority, not the client: every admin affordance in
  the UI must have a server-side check behind it, never rely on hiding a
  button.
- Low-stakes personal tracking, not payroll infrastructure: don't add
  ceremony (formal approval chains, dispute workflows, audit rigor beyond
  what's already built) that the confirmed success bar doesn't call for.
- Single tenant is permanent, not provisional: don't hedge designs or schema
  choices for a multi-org future that was explicitly ruled out.
- Mobile clock-in is the primary moment; the admin console is a secondary,
  more desktop-tolerant surface.

## Accessibility & Inclusion

No product-specific requirement beyond standard practice (contrast, ARIA,
keyboard operability) — confirmed no special accessibility mandate exists
today.
