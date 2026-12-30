# Attendance Ledger

A personal and small-team attendance record. Clock in and out, or enter days by
hand; the app computes hours worked against a configurable daily target, tracks
punctuality and annual leave, and produces a printable timesheet with signature
lines.

Static front end on GitHub Pages, Supabase (Postgres) for auth and data. The
source runs exactly as it is written — open `index.html` from any static server
and that is the app, with nothing to compile. What is *published* is built from
it: a workflow minifies the scripts and styles and publishes only the files the
app loads (see **Publishing**).

## Files

| Path | What it is |
|---|---|
| `index.html` | Markup, styles, and the Content-Security-Policy. No inline script. |
| `app.js` | The entire application. Extracted from `index.html` so the page can ship a real CSP (an inline module would force `script-src 'unsafe-inline'`). |
| `theme-boot.js` | Reads the saved palette and light/dark choice and stamps them on `<html>`. Loaded **blocking, in `<head>`**, so the page never paints in the wrong theme first — and external for the same CSP reason as `app.js`. Being the first script to run, it is also where the page refuses to work inside another site's frame: GitHub Pages cannot send `frame-ancestors`, so the clickjacking guard lives here. |
| `vendor/supabase-js.min.js` | The one runtime dependency, pinned to **2.118.0** and committed (2.105+ is needed for passkeys). Built with esbuild from the npm package: `export { createClient } from "@supabase/supabase-js"`, bundled with `esbuild --bundle --format=esm --minify --platform=browser --target=es2020`. |
| `sw.js` | Service worker. Keeps a copy of the app shell and opens the app from it, at once, online or off; a new release is saved beside the running one and taken at a safe moment (see **Publishing**). |
| `manifest.json`, `*.png` | PWA manifest and icons. |
| `supabase/migrations/` | Database schema, policies, functions and triggers. |
| `tools/` | Not shipped. `palettes.mjs` generates the seven palettes' CSS and measures every pair against WCAG AA; `apply-palettes.mjs` writes the result into `index.html`. `build.mjs` makes the published copy; `stamp-release.mjs` moves the release label on (both under **Publishing**). |
| `tests/` | Regression suites. See below. |

## Running locally

Any static server works; the app needs `http://`, not `file://`, because it
loads an ES module.

```bash
python3 -m http.server 8000
# then open http://localhost:8000/index.html
```

Configuration lives at the top of `app.js` (`SUPABASE_URL`,
`SUPABASE_ANON_KEY`). The anon key is designed to be public — authority comes
from Row Level Security, not from the key. **That means RLS is the only thing
protecting the data; treat changes to it as security-critical.**

## Publishing

Two rules here replaced earlier ones on 2026-11-15, both by the owner's
decision. They are written down because each undoes something this file used to
state as a principle.

**The published copy is built.** It used to be "no build step — deployment is a
file copy", and for the source that is still true. But `app.js` is a third
commentary by weight and `index.html` carries 400KB of commented stylesheet,
and both were going to every phone as written. `node tools/build.mjs` writes
`dist/`: each script and the stylesheet minified in place (names kept, so a
crash report from the field still reads `at handleSignedIn`), comments removed,
and nothing else from the repository — the tests, migrations and notes were
being served beside the app only because they shared a folder. A first visit
goes from about 400KB to about 200KB compressed. It is a transform of each
file, not a bundle: `dist/` has the same files at the same paths as the source,
so the preload hints and the service worker's list mean the same in both.

`.github/workflows/deploy.yml` runs it after the test workflow passes on `main`
and publishes `dist/`. **It publishes only once Pages is switched over:**
Settings → Pages → Build and deployment → Source → *GitHub Actions*. Until then
the workflow builds, says so, and stops, and Pages goes on publishing the
repository root exactly as before.

**The app opens from its saved copy.** The service worker used to ask the
network first and fall back to its copy after three seconds, so every launch
waited on a request for the page before anything could draw. It now answers
from the copy at once and does not ask. The cost is that a release no longer
arrives by itself: an installed app hears of one only because `sw.js` has
changed. So:

- `sw.js` carries a fingerprint of every file it saves, and the
  `service-worker` suite fails if any of them has changed since. Run
  `node tools/stamp-release.mjs` — it moves the label (`v47` → `v48`) in `sw.js`
  and `index.html` and records the new fingerprint. The build stamps `dist/` by
  itself on every deploy, so this is about the source tree staying honest.
- A new release is saved in the background beside the running one and never
  takes over underneath a page in use. The page moves onto it at launch if it
  was already waiting (before the app draws or sends a request, so the open is
  not done twice), on coming back after five minutes with nothing open, on
  Refresh, or on sign-out; until then a toast says it is ready.
- An install that fails, or whose page names a different release than its
  worker, is discarded whole. The release already running keeps its copy.

## Database

The schema is in `supabase/migrations/`. It was previously not in version
control at all, which meant the entire authorisation model existed only in the
live project with no review trail.

Apply migrations with the Supabase CLI:

```bash
supabase db push
```

…or paste a migration into **Dashboard → SQL Editor → Run**.

Each file's header records what it covers and how it was verified, and every
file here is applied to the live project, the newest
(`20261115135254_input_bounds_least_privilege_and_cron_history.sql`) on
2026-11-15. Each is named after the version the project recorded for it. Note that the second
file keeps its original `pending_` name so that its filename matches the version
recorded in the remote migration history — it is applied, not pending.

## The outbox

A punch is the one write that cannot be repeated later — the whole value of a
clock-in is the minute it happened, so "try again when you have signal" records
the wrong time by definition. Everything else the app writes can wait for a
connection and be retyped unchanged. That asymmetry is the whole justification
for the queue; it is not a general sync layer and should not grow into one.

- The queue holds **intentions** (*clock out at 06:12 on this date*), not rows.
  Storing a row would freeze that day's type, note and other half-shift at the
  moment the connection dropped, and uploading it later would silently revert
  whatever else had changed. On flush the current row is read and only the
  punched field is written over it.
- A queued punch is **shown in its day like any other**, because it is one — the
  record exists, only the upload is outstanding. A banner says so. Hiding it
  would show "not clocked in" to someone who just clocked in, and get them to
  punch again.
- The day is not editable or deletable while a punch on it is queued; the flush
  is about to write to it, and an edit made now would be overwritten silently.
- Flushes are triggered by the `online` event, by the app becoming visible (a
  phone that slept through the reconnection fires no event), and at sign-in.
- A punch the server *rejects* — as opposed to one it never received — is
  dropped rather than retried forever, loudly, with a toast naming the day.
  Retrying it would wedge every punch queued behind it.
- The queue is keyed by user id and survives sign-out, since an unsent punch is
  that person's record rather than this session's state.

## The Admin console

Everything an administrator can do lives in one screen, opened from the **Admin**
button in the header and visible only to admins. It is deliberately not a tab:
the tab strip holds views of your own attendance, and this manages the
organisation.

Its sections run in three groups, most used first:

- **People** — the **Open sign-up** switch (saves the moment it moves; it
  warns when no Team Schedule is set), then every account: search and filter;
  grant or revoke admin; open someone's record; edit their schedule; send a
  password reset; deactivate or delete. Accounts on a schedule of their own are
  marked *Own schedule*, and accounts with no `user_settings` row *No schedule*.
- **Team Schedule** — `app_settings.default_settings`, the schedule everyone
  works to unless given their own. `handle_new_user()` copies it into each new
  account; saving it moves everyone on it and leaves people with their own.
  Like Settings › Schedule, Save says *Unsaved changes* and offers Discard.
- **Who's Away** and **Leave Carry-Over** (2026-12-27) -- up to
  `LEAVE_CARRY_MAX` unused days of annual leave moved into the next year, kept
  as `leaveCarry` in the person's `user_settings`, which only an admin can
  write; they expire with that year. Then **Company-Wide Days** (2026-12-29: what is marked for the whole team,
  by name, among the Saudi holidays not marked yet; each row marks, adds
  whoever joined since, or takes the day off everyone again, with Undo. A day
  counts as company-wide when more than half the team holds it, since marking
  writes one entry per person; a form beside it takes any other days, and its
  Mark as offers no Sick Leave), **Notifications** and
  **Announcement** (posted and taken down, not ticked and saved).
- **Labels** (2026-11-22) — the team's own wording for any text in the app,
  in English and Arabic: every text listed by the app's English, a box for
  each language with the app's wording as its placeholder, search, *Changed
  only*, Reset per row, and *Unsaved changes* with Discard. A reworded pattern
  must keep its `{…}` parts. Saved in `app_settings.label_overrides`
  (migration `20261122120000_label_overrides`, which also teaches the
  Activity Log trigger to name the labels that moved); everyone already loads
  it at startup, and each device keeps a copy so the first paint says it.
  Until that migration is applied the section reads but does not save.
- **Data & Backup** (data checks that run as counted queries: open shifts from
  past days, blank working days, implausible dates, people with no schedule,
  with checks that pass listed too; the team backup; storage by table),
  **Activity Log** (filter by activity, person and date, page through, download
  for Excel) and **Crash Reports**. An empty list shows a sentence, not filters
  and column headings.

The header's refresh button, and pull-to-refresh on a phone, reload the console.

The header button is hidden for employees, `renderAdmin()` refuses to paint for a
non-admin, and every RPC and RLS policy behind the screen re-checks `is_admin()`
server-side. The client-side half is convenience; the database is the authority.

### Signing out

Signing out reloads the page. Hiding the app was not enough: whatever the last
person had on screen — the Admin console's list of every account, say — stayed
in the page, and the next person to sign in on the same machine opened on it.
A fresh page has nothing in it to leave behind. The device is also taken off
that person's notifications on the way out, and put back without a prompt when
they sign in again.

### Authorisation model

- `is_admin()` drives every policy. Admins can read and write anyone's data.
- `profiles.role` is **not** writable through the API. `authenticated` holds a
  column grant on `full_name` only, and a `BEFORE UPDATE` trigger rejects role,
  id and email changes. Role changes go through `admin_set_user_role()`, which
  re-checks admin rights and refuses to remove the last administrator.
- `audit_log` is append-only by construction: there is no INSERT, UPDATE or
  DELETE policy, and rows are written solely by `SECURITY DEFINER` triggers.

## Tests

```bash
cd tests
npm install      # first time only (Playwright, pinned to the CI image's release)
npx playwright install    # first time only (Chromium, Firefox and WebKit)
npm test         # everything
npm run test:regression   # just the audit regression suites
```

| Suite | Covers |
|---|---|
| `parsers` | CSV date/time/type parsing |
| `modal` | Confirm dialog, focus trap, keyboard handling |
| `clock` | Punch serialisation and button state under load; which calendar day an overnight clock-out lands on; the offline outbox |
| `regression/audit-logic` | Hours arithmetic, leave, streak, week start, long-shift guard |
| `regression/audit-dom` | Boot failure, banner rendering, contrast, ARIA, CSP |
| `regression/service-worker` | `sw.js` run as written: opening never waits on the network, a page and its files are always one release, a bad install is discarded whole, and `sw.js` cannot be left unstamped when the shell changes |
| `regression/app-update` | When an open page moves onto a new release: never mid-task, never on a password-reset link, never twice, and otherwise at the first moment it costs nothing; at launch, before the app has drawn or sent anything |
| `regression/build-output` | The published copy is the same app: complete and consistent, every element styled as in the source on every screen measured, all fourteen palette compositions equal, and it boots and works |
| `regression/release-e2e` | One release replacing another, in a real browser with the real (built) service worker: installs, opens again without one request to the server, fetches the next release behind the open app, moves onto it on Refresh, and still opens with the server gone |
| `regression/admin-tab` | Admin console: admin-only gating, people/roles, health checks, defaults, log |
| `regression/stale-resume` | A page that outlives its copy of the record: a punch or a save refused because another device got there first reloads and says so; coming back to the app after five minutes re-reads quietly, and stands down for a form in progress |
| `regression/request-rounds` | Round trips to the database, with 300ms added to every request: Admin sends everything in one round, no open ever asks who is in today, the bell's history goes with the first round, the Team Schedule shares the app settings request -- and Coming up, the People list, the data checks and Who's Away still draw what they did |
| `regression/punch-flood` | The animation a saved punch plays: it starts at the control that was pressed and covers its stage (the screen on a phone, the sky or sticky bar above that), says the minute that was saved, turns back to where that control has moved to, leaves by itself, never passes a tap through, and is not built at all under reduced motion. Also the chime and the vibration: the notes asked for, the press tick and the two beats, nothing for a refused punch, and the two Settings switches |
| `regression/undo-and-replace` | What one tap could lose: Undo after a clock-out (saved, or waiting on the device) that never writes over a newer change; no blank Regular day from the entry form; Replace says what it replaces and offers Undo; messages above the phone's bottom bar; Admin's Download Team Backup holds every account, entry and schedule |
| `regression/device-copy` | Opening on the record kept on the device: no sign-in form flash, the record and the tab bar before the server answers, the Day Types ring not redrawn for the same days, the copy kept and labelled when the server is unreachable, a punch queued while the session is renewed, nobody else's copy, gone on sign-out; day one lasting through the first shift |
| `regression/recap` | The Recap tab (replaced the Calendar, 2026-11-22): the month against the three months before it, a tip only where an area slipped, no figure the Overview shows, no "not logged" before the first entry or for a day still open, last month's recap opening on days 1-7, the year picture starting where logging did and last year compared on the same months only, public holidays left out of time off; every verdict shown with the figure that decided it (logging slipping on late entries leads with them), late days counted as the app counts them (after 8:00 on a day that came up short: starts at 8:25 with full hours are no late days and get no advice), Hours as the first card, months between logging stretches reading "Nothing logged" rather than dozens of not-logged days, no "your" on an admin's view of someone else, a newcomer's headline of what the month holds, the phone's row of verdicts and See all opening Shortfall on the month, remote days not counted as time off and half days as half; then the tab itself on a phone and a desktop: outside the tab card, one page (a headline and four area cards, side by side on a desktop, stacked on a phone), the arrow keys stepping the month, the Year switch, a missed day's Add opening the form on that date, and the new-month dot |
| `regression/coming-up` | The Overview's Coming up card (replaced In today, 2026-12-27): Ramadan from the schedule and Eid the day after it, never guessed; the two fixed public holidays; days an admin marks taking their place; leave across a weekend as one stretch and leave already running; past and worked days left out; and, on a phone and a desktop, for an employee and an admin, that who clocked in today is never asked for |
| `regression/leave-carry` | Unused leave carried into the next year (2026-12-27): at most 5 days, half days, carried days used first and never carried twice; Admin's list filled in from each record, nothing saved until Save, a sixth day refused, a change somebody made to their own times meanwhile kept; and the Leave Balance in that year, before it and after it |
| `regression/company-days` | Company-Wide Days (2026-12-29): which days count as the whole team's, the holidays not marked yet, marking and removing for everyone with working accounts, Undo giving back the leave a holiday replaced, recorded hours left alone, and the page in Arabic |
| `regression/new-year` | The turn of the year (2026-12-27): midnight with the app open moves the Log, Overview and leave to January and leaves a chosen month and an unsaved edit alone; empty first days say so; Recap's Year opens on the year that ended; next year's holidays show in December; + Ramadan takes the last one's hours and never offers the same Ramadan twice; the Activity Log's dates reach past the newest rows |
| `regression/motion` | Motion that shows what just happened (2026-11-23), on a phone and a desktop with every animation the page starts recorded: a saved day brought into view clear of the phone's bottom bar and lit, a deleted row fading out while the rows below close over it, Undo bringing it back the same way and lighting it, a month picked or stepped coming in from its side (Recap and the Log), the sliding highlight on every segmented control with the button's own fill stepping aside, Recap drawing in when opened and not again on a refresh, a palette or mode change crossfading; then the same actions under reduced motion, where nothing moves, a saved day is marked without a fade and Dark is applied without a crossfade |
| `regression/arabic` | Arabic: plurals in all their forms, the patterns that translate sentences built from parts (a number never eats a word; an untranslated sentence stays whole), ص/م and س/د, every entry's placeholders; then every tab on a phone and a desktop in Arabic: right to left, nothing left in English on screen but names and product names, nothing off the side, Recap's cards in view right to left (its Year included), and the switch back to English |
| `regression/sidebar` | The glass sidebar (2026-12-29): the hour named alike before the first paint and after it; folding to icons, kept on the device, with every name, the viewer list and Sign Out still in reach; the Night mode switch and Settings as one setting; short windows; the right-hand side in Arabic; the ring round the phone's clock button |
| `regression/sky` | The sky over the Overview (2026-12-29): what it says on a computer, on a phone, over somebody else's record and when nothing loaded; its words measured against the real pixels behind them at every hour and width, light and dark; the sun as far along as the day; Arabic mirrored; still readable with no picture; the opening once, with the clock button working through it and nothing left behind, and none of it under reduced motion; all of that for both views, Riyadh and Jeddah, and choosing between them in Settings › Appearance: kept on the device, through a palette or mode change and a reload, with only the chosen view's pictures fetched |
| `regression/labels` | Admin › Labels: the team's wording shows in English and in Arabic, a reworded pattern fills in its number, taking it away restores the app's own text; then the app: the wording on the first screen, an edit saved and shown at once, a pattern that loses its `{n}` refused, Reset, and an Arabic rewording in Arabic |
| `regression/sign-out-clean` | Nothing of one person is left for the next: the page starts over after a sign-out (or is emptied by hand where it cannot), and the device stops receiving the last person's notifications |
| `regression/csv-export` | The exported file as a spreadsheet reads it: notes cannot run as formulas, figures stay figures, Arabic survives Excel, and the file imports back unchanged |
| `regression/frame-guard` | The app refuses to run inside another page's frame, on another site or its own origin; the description, no-index and no-JavaScript notices |
| `regression/send-push-guards` | `send-push` run as written: only the scheduler or an administrator may trigger it, it only ever contacts a real push service, a reminder is urgent and dropped at midnight, and an iPhone is sent a message it can show without waking the app |
| `mobile/*` | Responsive grid, control sizing, collision scanning |
| `mobile/everywhere` | The app on the web, on phones and tablets, and installed (2026-12-29): Chromium, Firefox and Safari's engine, the Android shapes that differ, and the installed app under a notch, upright and on its side, in Arabic too. On each: every tab opens at its start with nothing off the side, nothing under the notch or the sidebar, and clocking in is saved. Also what a phone reads in the manifest before it offers to install |
| `hostile/hostile` | Boots the real app against a scripted Supabase (`hostile/backend.js`) to check what the golden path never exercises: a viewer-switch race, a failed/hung load left readable (not presented as an empty account, and not writable over), double-submit guards, hostile names (unbroken strings, emoji, RTL, CJK) not breaking layout, and PWA-specific cases — the offline outbox still queuing alongside a failing background load, and every portrait-width breakpoint of the header/sign-in screen reserving `env(safe-area-inset-top)` for an installed app's notch/Dynamic Island. `hostile/scan.js` is the exploratory sweep this suite's cases were found with, not an assertion suite itself — run it by hand (`npm run scan:hostile`) when hunting for more. |

Suites extract their subject **verbatim from the shipping source at run time**
rather than reimplementing it (see `tests/extract.js`). Anchors are matched
across both `app.js` and `index.html`. This is deliberate: an earlier version of
the regression suite reimplemented two functions and consequently could not see
the fixes it was meant to verify.

To confirm a test genuinely catches the bug it was written for, point it at an
older revision:

```bash
git show HEAD~1:app.js > /tmp/old-app.js
ATTENDANCE_APP_SRC=/tmp/old-app.js npm run test:regression
```

## Known limitations

- **Offline covers punches only.** A clock-in or clock-out made with no
  connection is queued on the device and uploads by itself when the connection
  returns (see *The outbox* below). Nothing else is queued: a hand-entered day,
  a settings change or an admin action still needs a connection. The service
  worker caches the shell, not the data. The signed-in person's own record
  (profile, entries, schedule) is kept in `localStorage` as
  `attendance.record.v1` so the app opens straight into it and can be read
  with no signal (approved by the owner 2026-11-17); it is removed on sign-out
  and never drawn for anyone but its owner. It is a copy to look at, not a
  sync layer: Settings will not save from it.
- **No cross-tab sync.** Two open tabs hold independent state and will not see
  each other's edits as they happen. The gap closes by itself rather than
  waiting for a refresh: a page that has been in the background for five
  minutes re-reads the record when it comes back, and a save the server
  refuses because the screen was behind reloads it and says so.
- **No optimistic concurrency.** Two admins editing the same day overwrite each
  other; `entries.updated_at` exists but is never compared.
- **Punch times come from the device clock** and are therefore unverifiable.
- **Single tenant.** Every admin sees every user; there is no organisation or
  department boundary in the schema.
- **English and Arabic, app only.** Each person picks the language in
  Settings › Appearance (kept on the device, starting in the phone's
  language). Arabic is right to left, with Western digits and the Gregorian
  calendar. The text is looked up by its English in `src/i18n-ar-*.js`:
  fixed text is swapped where it lands (`translateTree` / `watch` in
  `src/i18n.js`), and sentences app.js builds from parts are matched by
  `{placeholder}` patterns, so most of app.js writes English and needs no
  change. Push notifications, the reminder function and the sign-up email
  are still English. User-authored text (`dir="auto"`) is never translated.
- **Ledger is the only pre-redesign world brought back.** The old codebase
  also shipped Kinetic (scroll-reveal motion) and Velocity (a full dark/3D
  alternate world with its own fonts) alongside it, switched by an
  admin-wide `app_settings.theme` column — deliberately not revived; see
  DESIGN.md's **Palettes and modes** for why Ledger runs through the same
  personal, per-browser mechanism as the other six instead.

## Audit

`QA_Audit_Report.txt` is a full audit from 2026-08-15 and the remediation record
that follows it.
