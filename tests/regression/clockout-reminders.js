// The clock-out reminder rules in supabase/functions/check-clockout-reminders,
// run as written: the pure part of that file -- from RIYADH_OFFSET_MS down to
// Deno.serve -- is cut out, its TypeScript types stripped by Node, and run in
// a vm against fixed clocks. Nothing here talks to Supabase.
//
// Written for the 2026-11-09 fix: a shift left open on an earlier day was
// reminded on the first hourly run after midnight Riyadh time, and again
// every night until somebody fixed it, however old the shift was.
const fs = require("fs");
const path = require("path");
const vm = require("vm");
const { stripTypeScriptTypes } = require("module");

const SRC = path.join(__dirname, "..", "..", "supabase", "functions", "check-clockout-reminders", "index.ts");
const ts = fs.readFileSync(SRC, "utf8");
const from = ts.indexOf("const RIYADH_OFFSET_MS");
const to = ts.indexOf("Deno.serve(");
if(from === -1 || to === -1 || to < from){
  throw new Error("check-clockout-reminders/index.ts: extraction anchors not found");
}

// stripTypeScriptTypes is marked experimental and says so on stderr; that is
// about the API, not about anything this suite checks.
const emitWarning = process.emitWarning;
process.emitWarning = () => {};
const js = stripTypeScriptTypes(ts.slice(from, to));
process.emitWarning = emitWarning;

const sandbox = { Date, Math, JSON, Number, String, Array, Object, Map, Set, isFinite };
vm.createContext(sandbox);
vm.runInContext(js, sandbox);
const { dueReminders, dueClockInReminders, quietUserIds } = sandbox;

let pass = 0, fail = 0;
const failures = [];
function eq(actual, expected, name){
  const ok = JSON.stringify(actual) === JSON.stringify(expected);
  if(ok) pass++; else { fail++; failures.push(`${name}\n      expected ${JSON.stringify(expected)}, got ${JSON.stringify(actual)}`); }
}

// A Riyadh wall-clock time, as the instant the cron run happens at.
const at = (date, hhmm) => Date.parse(`${date}T${hhmm}:00+03:00`);
const shift = (date, clockIn, extra) =>
  Object.assign({ id: date, user_id: "u1", date, clock_in: clockIn, type: "regular" }, extra);
const sent = (entryDate, sentOn) => ({ user_id: "u1", entry_date: entryDate, sent_on: sentOn });
const mine = (settings) => new Map([["u1", settings || {}]]);
const titles = (res) => res.notifications.map(n => n.title);

// 8 Nov 2026 is a Sunday. Defaults: Sun-Thu, 08:00-16:00, 8 hours a day.
// Since 2026-11-17 the clock-out reminder mirrors the clock-in one: 30
// minutes after the day's hours are done, counted from clock-in.
{
  const open = [shift("2026-11-09", "08:00")];
  eq(titles(dueReminders(open, mine(), {}, [], at("2026-11-09", "16:29"))), [],
    "same day: nothing before the hours plus 30 minutes");
  const r = dueReminders(open, mine(), {}, [], at("2026-11-09", "16:30"));
  eq(titles(r), ["Still clocked in"], "same day: reminded 30 minutes after the 8 hours are done");
  eq(r.guards, [sent("2026-11-09", "2026-11-09")], "same day: recorded against today");
  eq(r.notifications[0].action_payload, { date: "2026-11-09", standard_out: "16:00", label: "Clock Out" },
    "same day: the Clock Out action carries the day and names no time -- the app clocks out when it is tapped");
  eq(titles(dueReminders(open, mine(), {}, [sent("2026-11-09", "2026-11-09")], at("2026-11-09", "18:00"))), [],
    "same day: not again on the next hourly run");
}

{
  // A half-day leave owes half the day: 4 of the 8 hours. The reminder comes
  // 30 minutes after those 4, not after 8, and its Clock Out writes the
  // moment they were done (Overview's "Leave at"), not the 4 PM end -- which
  // recorded a full day on a half day (2026-11-19).
  const open = [shift("2026-11-09", "08:00", { type: "halfleave" })];
  eq(titles(dueReminders(open, mine(), {}, [], at("2026-11-09", "12:29"))), [],
    "half day: nothing before its 4 hours plus 30 minutes");
  const r = dueReminders(open, mine(), {}, [], at("2026-11-09", "12:30"));
  eq(titles(r), ["Still clocked in"], "half day: reminded 30 minutes after its 4 hours, not its 8");
  eq(r.notifications[0] && r.notifications[0].action_payload,
    { date: "2026-11-09", standard_out: "12:00", label: "Clock Out" },
    "half day: the same on the day itself");

  const past = [shift("2026-11-08", "07:44", { type: "halfleave" })];
  const p = dueReminders(past, mine(), {}, [sent("2026-11-08", "2026-11-08")], at("2026-11-09", "08:00"));
  eq(p.notifications.length && p.notifications[0].action_payload.label, "Clock Out at 11:44 AM",
    "half day left open on an earlier day: the button names that time");
  eq(p.notifications.length && p.notifications[0].action_payload.standard_out, "11:44",
    "half day left open on an earlier day: the action writes clock-in plus 4 hours");

  // A full day is untouched: still 8 hours, still the standard end.
  const full = dueReminders([shift("2026-11-09", "08:00")], mine(), {}, [], at("2026-11-09", "12:30"));
  eq(titles(full), [], "a full day is not reminded at a half day's time");

  // Ramadan's 6h halves to 3h, and the period's end time does not apply.
  const ramadan = { periods: [{ start: "2026-11-01", end: "2026-11-30", targetMin: 360, standardIn: "10:00", standardOut: "16:00" }] };
  const rm = dueReminders([shift("2026-11-09", "10:00", { type: "halfleave" })], mine(ramadan), {}, [], at("2026-11-09", "13:30"));
  eq(rm.notifications.length && rm.notifications[0].action_payload.standard_out, "13:00",
    "half day in a seasonal period: half of the period's 6 hours");
}

{
  const open = [shift("2026-11-08", "08:00")];
  const sameDay = [sent("2026-11-08", "2026-11-08")];
  eq(titles(dueReminders(open, mine(), {}, sameDay, at("2026-11-09", "00:00"))), [],
    "earlier day: nothing at midnight");
  eq(titles(dueReminders(open, mine(), {}, sameDay, at("2026-11-09", "07:59"))), [],
    "earlier day: nothing before the person's start time");
  const r = dueReminders(open, mine(), {}, sameDay, at("2026-11-09", "08:00"));
  eq(titles(r), ["You never clocked out"],
    "earlier day: reminded at the start time, whether or not the same-day reminder went");
  eq(r.guards, [sent("2026-11-08", "2026-11-09")], "earlier day: recorded against the day it went out");
  eq(titles(dueReminders(open, mine(), {}, sameDay.concat([sent("2026-11-08", "2026-11-09")]), at("2026-11-10", "08:00"))), [],
    "earlier day: once only -- not again the next morning");
  eq(titles(dueReminders(open, mine(), {}, [sent("2026-11-08", "2026-11-09")], at("2026-11-12", "09:00"))), [],
    "earlier day: not days later either");
}

{
  // Left open on Thursday 12 Nov; Friday and Saturday are days off.
  const open = [shift("2026-11-12", "08:00")];
  eq(titles(dueReminders(open, mine(), {}, [], at("2026-11-13", "09:00"))), [],
    "earlier day: not on a day off (Friday)");
  eq(titles(dueReminders(open, mine(), {}, [], at("2026-11-14", "09:00"))), [],
    "earlier day: not on a day off (Saturday)");
  eq(titles(dueReminders(open, mine(), {}, [], at("2026-11-15", "08:00"))), ["You never clocked out"],
    "earlier day: on the next working morning (Sunday)");
}

{
  // A seasonal period moves the start and end times, as it does in the app.
  const ramadan = { periods: [{ start: "2026-11-01", end: "2026-11-30", standardIn: "10:00", standardOut: "15:00" }] };
  const open = [shift("2026-11-08", "10:00")];
  eq(titles(dueReminders(open, mine(ramadan), {}, [], at("2026-11-09", "09:30"))), [],
    "seasonal hours: waits for the period's own start time");
  const r = dueReminders(open, mine(ramadan), {}, [], at("2026-11-09", "10:00"));
  eq(titles(r), ["You never clocked out"], "seasonal hours: reminded at the period's start time");
  eq(r.notifications[0].action_payload.standard_out, "15:00",
    "seasonal hours: the Clock Out action uses the period's end time");
}

{
  // No user_settings row: the organisation default applies, whole.
  const open = [shift("2026-11-08", "08:00", { user_id: "nobody" })];
  const org = { standardIn: "09:00", workDays: [0, 1, 2, 3, 4] };
  eq(titles(dueReminders(open, mine(), org, [], at("2026-11-09", "08:30"))), [],
    "no settings row: the org default's start time applies");
  eq(titles(dueReminders(open, mine(), org, [], at("2026-11-09", "09:00"))), ["You never clocked out"],
    "no settings row: reminded at the org default's start time");
}

{
  eq(titles(dueReminders([shift("2026-11-08", "08:00", { type: "sick" })], mine(), {}, [], at("2026-11-09", "08:00"))), [],
    "excused days are never reminded");
  // A night shift from yesterday evening isn't "never clocked out" at 2am:
  // the hours threshold applies whatever the shift's date.
  eq(titles(dueReminders([shift("2026-11-08", "22:00")], mine({ standardIn: "00:00" }), {}, [], at("2026-11-09", "02:00"))), [],
    "a shift younger than its hours plus 30 minutes is left alone");
}

{
  // The same rule as the clock-in reminder, and the same kind of switch.
  const open = [shift("2026-11-09", "08:00")];
  eq(titles(dueReminders(open, mine({ remindClockOut: false }), {}, [], at("2026-11-09", "18:00"))), [],
    "switched off: no same-day reminder");
  eq(titles(dueReminders([shift("2026-11-08", "08:00")], mine({ remindClockOut: false }), {}, [], at("2026-11-09", "08:00"))), [],
    "switched off: no next-morning reminder either");
  // A late start is not nudged early: counted from the actual clock-in.
  const late = [shift("2026-11-09", "10:00")];
  eq(titles(dueReminders(late, mine(), {}, [], at("2026-11-09", "18:00"))), [],
    "a late start: not reminded at the usual end time");
  eq(titles(dueReminders(late, mine(), {}, [], at("2026-11-09", "18:30"))), ["Still clocked in"],
    "a late start: reminded 30 minutes after its own 8 hours");
  // The person's own day length, and a seasonal period's.
  eq(titles(dueReminders(open, mine({ targetMin: 360 }), {}, [], at("2026-11-09", "14:30"))), ["Still clocked in"],
    "a 6-hour day: reminded at 6 hours 30");
  const ramadan = { periods: [{ start: "2026-11-01", end: "2026-11-30", targetMin: 300 }] };
  eq(titles(dueReminders(open, mine(ramadan), {}, [], at("2026-11-09", "13:29"))), [],
    "a 5-hour seasonal day: nothing at 5 hours 29");
  eq(titles(dueReminders(open, mine(ramadan), {}, [], at("2026-11-09", "13:30"))), ["Still clocked in"],
    "a 5-hour seasonal day: reminded at 5 hours 30");
}

// ---------- The clock-in reminder (2026-11-17) ----------
// dueClockInReminders(userIds, settingsByUser, orgDefault, recentEntries,
// sentTodayIds, nowMs). 9 Nov 2026 is a Monday, a workday on the default
// Sun-Thu week; 13 Nov is a Friday.
{
  const due = (opts) => dueClockInReminders(
    opts.users || ["u1"], opts.settings || mine(), opts.org || {}, opts.recent || [],
    new Set(opts.sent || []), new Set(opts.gone || []), opts.now);
  eq(titles(due({ now: at("2026-11-09", "08:29") })), [],
    "clock-in: nothing before 30 minutes past the start time");
  const r = due({ now: at("2026-11-09", "08:30") });
  eq(titles(r), ["You haven't clocked in"], "clock-in: reminded 30 minutes after the start time");
  eq(r.guards, [{ user_id: "u1", sent_on: "2026-11-09" }], "clock-in: recorded against today");
  eq([r.notifications[0].action, r.notifications[0].action_payload],
    ["clock_in", { date: "2026-11-09", label: "Clock In Now" }], "clock-in: carries the Clock In action and its label");
  eq(/8:00 AM/.test(r.notifications[0].body), true, "clock-in: says when the day started");
  eq(titles(due({ now: at("2026-11-09", "09:30"), sent: ["u1"] })), [],
    "clock-in: once a day -- not again on the next run");
  eq(titles(due({ now: at("2026-11-09", "16:00") })), [],
    "clock-in: not once the working day is over");
  eq(titles(due({ now: at("2026-11-13", "09:00") })), [],
    "clock-in: not on a day off (Friday)");
  eq(titles(due({ now: at("2026-11-09", "09:00"),
    recent: [{ user_id: "u1", date: "2026-11-09", clock_in: "08:05", clock_out: null, type: "regular" }] })), [],
    "clock-in: not when today already has a punch");
  eq(titles(due({ now: at("2026-11-09", "09:00"),
    recent: [{ user_id: "u1", date: "2026-11-09", clock_in: null, clock_out: null, type: "leave" }] })), [],
    "clock-in: not on a day already logged as leave");
  eq(titles(due({ now: at("2026-11-09", "09:00"),
    recent: [{ user_id: "u1", date: "2026-11-08", clock_in: "22:00", clock_out: null, type: "regular" }] })), [],
    "clock-in: not while last night's shift is still open");
  eq(titles(due({ now: at("2026-11-09", "09:00"),
    recent: [{ user_id: "u2", date: "2026-11-09", clock_in: "08:00", clock_out: null, type: "regular" }] })),
    ["You haven't clocked in"], "clock-in: someone else's punch is not yours");
  eq(titles(due({ now: at("2026-11-09", "09:00"), settings: mine({ remindClockIn: false }) })), [],
    "clock-in: not for someone who switched it off");
  eq(titles(due({ now: at("2026-11-09", "09:00"), users: [] })), [],
    "clock-in: nobody without a device registered for notifications");
  const ramadan = { periods: [{ start: "2026-11-01", end: "2026-11-30", standardIn: "10:00", standardOut: "15:00" }] };
  eq(titles(due({ now: at("2026-11-09", "10:15"), settings: mine(ramadan) })), [],
    "clock-in: seasonal hours move the start time");
  eq(titles(due({ now: at("2026-11-09", "10:30"), settings: mine(ramadan) })), ["You haven't clocked in"],
    "clock-in: reminded 30 minutes after the period's start time");
  eq(titles(due({ now: at("2026-11-09", "09:15"), users: ["nobody"], settings: mine(), org: { standardIn: "09:00" } })), [],
    "clock-in: no settings row -- the org default's start time applies");
  eq(titles(due({ now: at("2026-11-09", "08:30"), users: ["u1", "u2"], gone: ["u2"] })), ["You haven't clocked in"],
    "clock-in: not to someone who stopped using the app");
}

// ---------- Who stopped using the app (2026-12-29) ----------
{
  const now = at("2026-12-28", "08:30");
  const seen = (id, when) => ({ id, last_seen_at: when });
  eq(quietUserIds(["old", "edge", "new", "never", "unlisted"], [
    seen("old", "2026-09-09T12:00:00+00:00"), seen("edge", "2026-12-14T08:30:00+03:00"),
    seen("new", "2026-12-27T05:00:00+00:00"), seen("never", null), seen("other", "2026-01-01T00:00:00+00:00")], now),
    ["old"], "quiet: only after more than 14 days, and never for somebody with no date on record");
}

// ---------- The whole job, against a pretend database ----------
// The rules above are only as good as the rows the handler hands them.
async function runJob(tables, now, failing){
  const inserted = {};
  const from = (table) => {
    let rows = (tables[table] || []).slice();
    const q = {
      select: () => q,
      eq: (c, v) => { rows = rows.filter(r => r[c] === v); return q; },
      neq: (c, v) => { rows = rows.filter(r => r[c] !== v); return q; },
      gte: (c, v) => { rows = rows.filter(r => r[c] >= v); return q; },
      lte: (c, v) => { rows = rows.filter(r => r[c] <= v); return q; },
      in: (c, v) => { rows = rows.filter(r => v.includes(r[c])); return q; },
      is: (c, v) => { rows = rows.filter(r => (r[c] ?? null) === v); return q; },
      not: (c, _op, v) => { rows = rows.filter(r => (r[c] ?? null) !== v); return q; },
      maybeSingle: () => Promise.resolve({ data: rows[0] || null, error: null }),
      insert: (r) => { (inserted[table] = inserted[table] || []).push(...r); return Promise.resolve({ error: null }); },
      upsert: (r) => { (inserted[table] = inserted[table] || []).push(...r); return Promise.resolve({ error: null }); },
      then: (res, rej) => Promise.resolve(failing === table
        ? { data: null, error: { message: "down" } } : { data: rows, error: null }).then(res, rej)
    };
    return q;
  };
  class FakeDate extends Date { static now(){ return now; } constructor(...a){ super(...(a.length ? a : [now])); } }
  let handler = null;
  process.emitWarning = () => {};
  const body = stripTypeScriptTypes(ts.slice(from0));
  process.emitWarning = emitWarning;
  const box = { Date: FakeDate, Math, JSON, Number, String, Array, Object, Map, Set, Promise, isFinite, Response, atob,
    Deno: { serve: (fn) => { handler = fn; } }, supabase: { from }, SERVICE_ROLE_KEY: "key" };
  vm.createContext(box);
  vm.runInContext(body, box);
  await handler({ headers: { get: () => "Bearer key" } });
  return (inserted.push_notifications || []).map(n => n.target_user_ids[0] + ": " + n.title);
}
const from0 = ts.indexOf("function calledByScheduler(");
if(from0 === -1) throw new Error("check-clockout-reminders/index.ts: handler anchors not found");

(async () => {
  // Monday 28 Dec 2026, 08:30. Five people with a device, nobody clocked in.
  const now = at("2026-12-28", "08:30");
  const ids = ["regular", "gone", "gone-holiday", "back-from-leave", "unknown"];
  const long = "2026-12-01T06:00:00+00:00";
  const tables = {
    push_subscriptions: ids.map(user_id => ({ user_id })),
    profiles: [
      { id: "regular", last_seen_at: "2026-12-27T13:00:00+00:00" },
      { id: "gone", last_seen_at: "2026-09-09T12:00:00+00:00" },
      { id: "gone-holiday", last_seen_at: long },
      { id: "back-from-leave", last_seen_at: long },
      { id: "unknown", last_seen_at: null }],
    entries: [
      { user_id: "gone", date: "2027-03-07", type: "holiday", clock_in: null, clock_out: null },
      { user_id: "gone", date: "2026-12-31", type: "leave", clock_in: null, clock_out: null },
      { user_id: "gone-holiday", date: "2026-12-20", type: "holiday", clock_in: null, clock_out: null },
      { user_id: "back-from-leave", date: "2026-12-27", type: "leave", clock_in: null, clock_out: null }]
  };
  eq(await runJob(tables, now), ["regular", "back-from-leave", "unknown"].map(u => u + ": You haven't clocked in"),
    "job: reminds whoever still uses the app and whoever was on leave; not somebody gone, public holidays or not");
  const back = Object.assign({}, tables, { profiles: tables.profiles.map(p => p.id === "gone" ? { id: "gone", last_seen_at: "2026-12-28T05:00:00+00:00" } : p) });
  eq((await runJob(back, now)).includes("gone: You haven't clocked in"), true, "job: opening the app once starts them again");
  eq(await runJob(tables, now, "profiles"), [], "job: when who-was-last-here cannot be read, nobody is reminded this run");
  const open = Object.assign({}, tables, { entries: [{ user_id: "gone", date: "2026-12-27", type: "regular", clock_in: "08:00", clock_out: null }] });
  eq((await runJob(open, now)).includes("gone: You never clocked out"), true, "job: an open shift is still followed up, whoever left it");

  console.log(`  clockout-reminders  pass ${pass}   fail ${fail}`);
  if(fail){ console.log(failures.map(f => "    x " + f).join("\n")); process.exit(1); }
})().catch(err => { console.error(err); process.exit(1); });
