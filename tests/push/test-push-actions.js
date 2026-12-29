// consumeShortcutAction() is the one thing standing between a push
// notification's "Clock Out" action button (sw.js's notificationclick
// navigates to ?action=out-date&date=YYYY-MM-DD) and an actual write — this
// suite is what protects that dispatch from silently breaking, since nothing
// else in the app would notice a regression here until someone tapped the
// button on a real device.
//
// What this suite deliberately does NOT cover: whether a push is actually
// delivered. That needs a real push service and a real device, and is
// listed as a manual verification step in the push-notifications plan —
// send-push and check-clockout-reminders (Supabase Edge Functions) have no
// local equivalent to run them against here.
const { chromium } = require("playwright");
const { OUT } = require("./build-harness");

const PAGE = "file://" + OUT;

let pass = 0, fail = 0;
const failures = [];
function eq(actual, expected, label){
  const a = JSON.stringify(actual), e = JSON.stringify(expected);
  if(a === e) pass++;
  else { fail++; failures.push(`${label}\n     expected: ${e}\n     actual:   ${a}`); }
}

async function run(browser, query, entries, clock){
  const page = await browser.newPage();
  await page.goto(PAGE + query);
  if(clock) await page.evaluate((c) => { window.__today = c.today; window.__now = c.now; }, clock);
  if(entries) await page.evaluate((list) => window.setEntries(list), entries);
  await page.evaluate(() => window.consumeShortcutAction());
  const state = await page.evaluate(() => ({
    punchCalls: window.__punchCalls,
    upsertCalls: window.__upsertCalls,
    applyCalls: window.__applyCalls,
    search: location.search,
  }));
  await page.close();
  return state;
}

(async () => {
  const browser = await chromium.launch();

  {
    const s = await run(browser, "?action=in", []);
    eq(s.punchCalls, ["in"], "?action=in still reaches punchClock (manifest shortcut, unchanged)");
    eq(s.upsertCalls.length, 0, "?action=in never touches sbUpsertEntry directly");
    eq(s.search, "", "the query string is stripped after ?action=in");
  }
  {
    const s = await run(browser, "?action=out", []);
    eq(s.punchCalls, ["out"], "?action=out still reaches punchClock (manifest shortcut, unchanged)");
  }
  {
    const entries = [{ id:"e1", date:"2026-08-13", clockIn:"22:00", clockOut:"", type:"regular", note:"" }];
    const s = await run(browser, "?action=out-date&date=2026-08-13", entries);
    eq(s.punchCalls.length, 0, "a shift from days ago is not clocked out at the current time");
    eq(s.upsertCalls.length, 1, "it finds the matching open entry and saves it");
    eq(s.upsertCalls[0].payload.date, "2026-08-13", "closing the exact day named in the notification, not today");
    eq(s.upsertCalls[0].payload.clockIn, "22:00", "the original clock-in survives the close");
    eq(s.upsertCalls[0].payload.clockOut, "16:00", "closes at the person's own standard end time");
    eq(s.upsertCalls[0].existingId, "e1", "updates the existing row rather than inserting a new one");
    eq(s.search, "", "the query string is stripped even for the out-date case");
  }
  {
    // The same-day reminder, tapped while still at work. It wrote the 4 PM
    // standard end: in at 10:00, reminded at 18:30, and the day read 6h
    // instead of 8h 30m (2026-12-29). A clock-out now is punchClock's job.
    const entries = [{ id:"t1", date:"2026-08-20", clockIn:"10:00", clockOut:"", type:"regular", note:"" }];
    const s = await run(browser, "?action=out-date&date=2026-08-20", entries, { today: "2026-08-20", now: "18:30" });
    eq(s.punchCalls, ["out"], "today's shift: clocked out now, like every other clock button");
    eq(s.upsertCalls.length, 0, "today's shift: the standard end is not written");
    eq(s.search, "", "today's shift: the query string is stripped");
  }
  {
    // A half day is no different while it is still today.
    const entries = [{ id:"t2", date:"2026-08-20", clockIn:"08:00", clockOut:"", type:"halfleave", note:"" }];
    const s = await run(browser, "?action=out-date&date=2026-08-20", entries, { today: "2026-08-20", now: "12:40" });
    eq([s.punchCalls, s.upsertCalls.length], [["out"], 0], "today's half day: clocked out now too");
  }
  {
    // Evening shift, tapped after midnight: still running, so punchClock,
    // which asks before it closes yesterday.
    const entries = [{ id:"n1", date:"2026-08-19", clockIn:"16:00", clockOut:"", type:"regular", note:"" }];
    const s = await run(browser, "?action=out-date&date=2026-08-19", entries, { today: "2026-08-20", now: "00:45" });
    eq([s.punchCalls, s.upsertCalls.length], [["out"], 0], "last night's shift, still running: clocked out now");
  }
  {
    // Yesterday's reminder tapped this morning: that day is over, and "now"
    // would record a 24-hour shift.
    const entries = [{ id:"y1", date:"2026-08-19", clockIn:"08:00", clockOut:"", type:"regular", note:"" }];
    const s = await run(browser, "?action=out-date&date=2026-08-19", entries, { today: "2026-08-20", now: "08:05" });
    eq(s.punchCalls.length, 0, "yesterday's forgotten shift: not clocked out at this morning's time");
    eq(s.upsertCalls[0] && s.upsertCalls[0].payload.clockOut, "16:00", "yesterday's forgotten shift: closed at the standard end");
  }
  {
    // A new shift today must not swallow a tap about yesterday's.
    const entries = [
      { id:"y2", date:"2026-08-19", clockIn:"08:00", clockOut:"", type:"regular", note:"" },
      { id:"t3", date:"2026-08-20", clockIn:"08:00", clockOut:"", type:"regular", note:"" }];
    const s = await run(browser, "?action=out-date&date=2026-08-19", entries, { today: "2026-08-20", now: "08:05" });
    eq([s.punchCalls.length, s.upsertCalls.length && s.upsertCalls[0].existingId], [0, "y2"],
      "clocked in again today: the tap closes the day it was about, not today's");
  }
  {
    // A half-day leave owes 4 of the 8 hours: the push's Clock Out writes the
    // moment they were done (clock-in + 4h, Overview's "Leave at"), not the
    // 4 PM standard end, which recorded a full day on a half day.
    const entries = [{ id:"h1", date:"2026-11-12", clockIn:"07:44", clockOut:"", type:"halfleave", note:"" }];
    const s = await run(browser, "?action=out-date&date=2026-11-12", entries);
    eq(s.upsertCalls.length, 1, "half day: the open half day is saved");
    eq(s.upsertCalls[0] && s.upsertCalls[0].payload.clockOut, "11:44",
      "half day: closes when its 4 hours were done, not at the standard end");
  }
  {
    // No entry for that date at all -- a stale notification tapped after the
    // day was already fixed by hand some other way.
    const s = await run(browser, "?action=out-date&date=2026-08-13", []);
    eq(s.upsertCalls.length, 0, "no matching entry means no write is attempted");
    eq(s.search, "", "the query string is still stripped so a refresh can't retry a stale action");
  }
  {
    // Already closed -- the same day-was-already-fixed case, but the row
    // exists this time instead of being entirely gone.
    const entries = [{ id:"e1", date:"2026-08-13", clockIn:"22:00", clockOut:"06:00", type:"regular", note:"" }];
    const s = await run(browser, "?action=out-date&date=2026-08-13", entries);
    eq(s.upsertCalls.length, 0, "an already-closed shift is never re-written");
  }
  {
    const s = await run(browser, "", []);
    eq(s.punchCalls.length, 0, "no action param means nothing fires");
    eq(s.upsertCalls.length, 0, "no action param means nothing fires (upsert)");
  }

  await browser.close();
  console.log(`  push      pass ${pass}   fail ${fail}`);
  if(failures.length){ failures.forEach(f => console.log("  FAIL " + f)); process.exit(1); }
})();
