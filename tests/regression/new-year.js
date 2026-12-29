// The turn of the year (2026-12-27, checking the app for 2027): midnight with
// the app open, the first days of January, next year's holidays marked in
// December, and the next Ramadan.
require("../no-network");
const { boot, settle, goTab, PHONE, DESKTOP } = require("../hostile/harness");
const D = require("../hostile/data");

let pass = 0, fail = 0;
const failures = [];
function ok(cond, label, detail){
  if(cond) pass++;
  else { fail++; failures.push(`${label}${detail !== undefined ? "\n     " + detail : ""}`); }
}
const pad = n => String(n).padStart(2, "0");
const ds = d => `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
const at = (...when) => async ({ page }) => {
  await page.clock.setFixedTime(new Date(...when));
  // The fake sign-in lasts an hour from the real now; these dates are later.
  await page.addInitScript(() => Object.keys(localStorage).filter(k => k.endsWith("-auth-token")).forEach(k => {
    const s = JSON.parse(localStorage.getItem(k)); s.expires_at = 4102444800; localStorage.setItem(k, JSON.stringify(s)); }));
};
const RAMADAN = { name: "Ramadan 2027", start: "2027-02-09", end: "2027-03-08", targetMin: 360, standardIn: "10:00", standardOut: "16:00" };
const S = { workDays: [0, 1, 2, 3, 4], targetMin: 480, standardIn: "08:00", standardOut: "16:00", annualLeaveDays: 23, periods: [RAMADAN] };
let id = 0;
const row = (p, date, type, i, o) => ({ id: "y" + (++id), user_id: p.id, date, type: type || "regular", clock_in: i || null, clock_out: o || null, note: "",
  created_at: date + "T05:00:00Z", updated_at: date + "T05:00:00Z" });
function workdays(p, from, to){
  const out = [];
  for(let d = new Date(from + "T00:00:00"); ds(d) <= to; d.setDate(d.getDate() + 1)) if(d.getDay() < 5) out.push(row(p, ds(d), "regular", "08:00", "16:10"));
  return out;
}
const me = D.profile(1, { full_name: "Sara Ali" });
const boss = D.profile(2, { full_name: "Boss Admin", role: "admin" });
const text = (page, sel) => page.evaluate(s => document.querySelector(s).textContent, sel);
const value = (page, sel) => page.evaluate(s => document.querySelector(s).value, sel);
// Reads until it says what is wanted, or five seconds have gone: a fixed wait
// is too short on a busy machine.
async function soon(read, want){
  let got;
  for(let i = 0; i < 50; i++){
    got = await read();
    if(got === want) break;
    await new Promise(r => setTimeout(r, 100));
  }
  return got;
}

(async () => {
  // ---- Midnight, 31 December, the app open on the Log -------------------------
  {
    const h = await boot({ viewport: PHONE, meId: me.id, beforeLoad: at(2026, 11, 31, 23, 59), seed: { profiles: [me],
      entries: workdays(me, "2026-09-01", "2026-12-31").concat(row(me, "2026-08-31", "leave")), user_settings: [{ user_id: me.id, settings: S }] } });
    const p = h.page;
    try {
      await settle(p, 500);
      await goTab(p, "log");
      await settle(p, 400);
      ok(await value(p, "#logPeriodSelect") === "2026-12", "before midnight the Log is on December", await value(p, "#logPeriodSelect"));
      ok(await text(p, "#leaveBalanceDetail") === "1 of 23 used this year", "and 2026's leave is counted", await text(p, "#leaveBalanceDetail"));
      await p.clock.setFixedTime(new Date(2027, 0, 1, 0, 0, 5));
      await settle(p, 2300);
      ok(await soon(() => value(p, "#logPeriodSelect"), "2027-01") === "2027-01", "after midnight it has moved to January by itself", await value(p, "#logPeriodSelect"));
      ok(await text(p, "#logEmpty") === "Nothing logged in January 2027 yet.", "an empty new month is not 'no days match'", await text(p, "#logEmpty"));
      ok(await text(p, "#heroMonthLabel") === "January 2027" && await text(p, "#leaveBalanceDetail") === "0 of 23 used this year" && await text(p, "#leaveBalance") === "23d",
        "the Overview starts the new month, and the new year's leave", await text(p, "#heroMonthLabel") + " / " + await text(p, "#leaveBalanceDetail"));

      await goTab(p, "trends");
      await settle(p, 500);
      ok(await text(p, "#monthlyEmpty") === "Nothing logged in 2027 yet.", "Trends does not tell somebody with a year of days that they have none", await text(p, "#monthlyEmpty"));

      // ---- The first week: the year that ended is the one to look back on
      await p.clock.setFixedTime(new Date(2027, 0, 4, 9, 0, 0));
      await goTab(p, "recap");
      await settle(p, 500);
      ok(await text(p, "#recapTitle") === "December 2026", "Recap opens on December", await text(p, "#recapTitle"));
      await p.evaluate(() => document.querySelector('[data-recap-mode="year"]').click());
      await settle(p, 500);
      ok(await text(p, "#recapTitle") === "2026" && !/Nothing logged/.test(await text(p, "#recapBody")), "and its Year on 2026, not an empty 2027",
        await text(p, "#recapTitle") + " / " + (await text(p, "#recapBody")).slice(0, 80));

      // ---- A period somebody chose stays when the month turns
      await goTab(p, "log");
      await p.selectOption("#logPeriodSelect", "2026-10");
      await settle(p, 300);
      await p.clock.setFixedTime(new Date(2027, 1, 1, 9, 0, 0));
      await settle(p, 2300);
      ok(await value(p, "#logPeriodSelect") === "2026-10" && await text(p, "#heroMonthLabel") === "February 2027",
        "a month somebody chose stays chosen", await value(p, "#logPeriodSelect") + " / " + await text(p, "#heroMonthLabel"));
      ok(h.errors.length === 0, "midnight: no script errors", h.errors.join(" | "));
    } finally { await h.close(); }
  }

  // ---- An admin in December, setting up the next year ---------------------------
  {
    // 150 changes this month on top of the ones the dates ask for: more than
    // the hundred the Activity Log shows at first.
    const log = (when, who) => ({ id: "a" + (++id), actor_email: who, actor_id: boss.id, target_user_id: me.id, action: "update", table_name: "entries",
      record_id: "x", target_email: me.email, entry_date: "2026-11-02", old_values: {}, new_values: {}, created_at: when.toISOString() });
    const audit = [log(new Date(2026, 10, 30, 23, 50), "last@x.sa"), log(new Date(2026, 11, 1, 0, 30), "first@x.sa")]
      .concat(Array.from({ length: 150 }, (_, i) => log(new Date(2026, 11, 20, 9, 0, i), "busy@x.sa")));
    const h = await boot({ viewport: DESKTOP, meId: boss.id, beforeLoad: at(2026, 11, 27, 10), seed: { profiles: [boss, me], audit_log: audit,
      entries: workdays(boss, "2026-12-01", "2026-12-24").concat(["2026-09-23", "2027-02-22", "2027-03-09", "2027-03-10"].flatMap(d => [row(me, d, "holiday"), row(boss, d, "holiday")])),
      user_settings: [boss, me].map(x => ({ user_id: x.id, settings: S })), app_settings: [{ id: 1, default_settings: S, allow_registration: true }] } });
    const p = h.page;
    try {
      await goTab(p, "admin");
      await settle(p, 800);
      ok(await soon(() => text(p, "#cnavDescBulk"), "3 public holidays in 2027") === "3 public holidays in 2027", "in December the holidays row is about the coming year", await text(p, "#cnavDescBulk"));
      const lines = await p.evaluate(() => ["#companyDaysList", "#companyDaysPastList"].map(id => [...document.querySelectorAll(id + " .day-row:not(.is-open)")]
        .map(r => r.querySelector(".cu-month").textContent + " " + r.querySelector(".cu-day").textContent).join(", ")).join(" | "));
      ok(lines === "Feb 22, Mar 9 | Sep 23", "both years' days are listed, the coming ones first", lines);

      // Ramadan 2027 starts a day later than the table says (the moon): it is
      // the same Ramadan, so the button adds 2028, with 2027's hours.
      await p.evaluate(() => document.getElementById("cnav-admin-defaults").click());
      await settle(p, 300);
      await p.evaluate(() => document.getElementById("addDefaultsRamadanBtn").click());
      const periods = await p.evaluate(() => [...document.querySelectorAll("#defaultsPeriodsList [data-period]")].map(r =>
        ["name", "start", "end", "in", "out"].map(k => r.querySelector(`[data-p="${k}"]`).value).join(" ")));
      ok(periods.length === 2 && periods[1] === "Ramadan 2028 2028-01-28 2028-02-25 10:00 16:00", "+ Ramadan adds the next one, with the team's own hours", periods.join(" | "));

      const other = await p.evaluate(() => { document.getElementById("addDefaultsPeriodBtn").click();
        const r = [...document.querySelectorAll("#defaultsPeriodsList [data-period]")].pop(); return r.querySelector('[data-p="start"]').value; });
      ok(other === "2027-01-01", "+ Other Dates suggests a month still to come", other);

      // The Activity Log's dates reach past the newest rows, by this clock's day.
      await p.evaluate(() => document.getElementById("cnav-admin-audit").click());
      await settle(p, 300);
      const audited = () => p.evaluate(() => document.getElementById("auditCount").textContent + ": " +
        [...new Set([...document.querySelectorAll("#auditBody .c-primary")].map(c => c.textContent.replace(/^Who/, "")))].join(", "));
      const pick = async (sel, v) => { await p.fill(sel, v); await p.dispatchEvent(sel, "change"); await settle(p, 400); };
      ok(await soon(audited, "100+ entries: busy@x.sa") === "100+ entries: busy@x.sa", "the newest hundred first", await audited());
      await pick("#auditFilterUntil", "2026-11-30");
      ok(await soon(audited, "1 entry: last@x.sa") === "1 entry: last@x.sa", "until 30 November finds the older one", await audited());
      await pick("#auditFilterSince", "2026-12-01");
      await pick("#auditFilterUntil", "2026-12-01");
      ok(await soon(audited, "1 entry: first@x.sa") === "1 entry: first@x.sa", "half past midnight belongs to the new day", await audited());
      await p.selectOption("#auditFilterUser", me.id);
      await settle(p, 400);
      ok(await soon(audited, "1 entry: first@x.sa") === "1 entry: first@x.sa", "and the person filter still works", await audited());

      // An unfinished edit is not swept away at midnight.
      await goTab(p, "settings");
      await p.evaluate(() => document.getElementById("cnav-hours").click());
      await p.fill("#sLeaveDays", "26");
      await p.clock.setFixedTime(new Date(2027, 0, 1, 0, 0, 5));
      await settle(p, 2300);
      ok(await value(p, "#sLeaveDays") === "26", "midnight does not take back what is being typed", await value(p, "#sLeaveDays"));

      // Team's arrow keys follow the direction the row reads in. The app
      // moves on to January with the first clock tick after Settings is left,
      // so wait for that: a key pressed before it would be undone by it.
      await goTab(p, "team");
      const moved = await soon(() => value(p, "#logPeriodSelect"), "2027-01");
      ok(moved === "2027-01", "leaving the edit lets the new month in", moved);
      const press = key => p.evaluate(k => document.getElementById("tab-team").dispatchEvent(new KeyboardEvent("keydown", { key: k, bubbles: true })), key);
      const label = () => text(p, "#teamMonthLabel");
      const start = await soon(label, "January 2027");
      await p.waitForFunction(() => !document.getElementById("teamPrevMonth").disabled);
      await p.evaluate(() => { document.documentElement.dir = "rtl"; });
      await press("ArrowRight");
      const back = await soon(label, "December 2026");
      await press("ArrowLeft");
      const again = await soon(label, start);
      ok(start === "January 2027" && back === "December 2026" && again === start, "right goes back in time in Arabic", [start, back, again].join(" > "));
      ok(h.errors.length === 0, "December: no script errors", h.errors.join(" | "));
    } finally { await h.close(); }
  }

  console.log(`  new-year  pass ${pass}   fail ${fail}`);
  failures.forEach(f => console.log("  FAIL " + f));
  process.exit(fail ? 1 : 0);
})().catch(err => { console.error(err); process.exit(1); });
