// Unused annual leave carried into the next year (2026-12-27): up to 5 days,
// once an admin says so, gone when that year ends. src/leave.js works it out,
// Admin > Leave Carry-Over sets it, the Overview's Leave Balance shows it.
require("../no-network");
const path = require("path");
const { pathToFileURL } = require("url");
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
// `n` days of leave on Sun-Thu workdays, from the year's first; .5 adds a half day.
function leave(year, n){
  const out = [];
  for(let d = new Date(year, 0, 4); out.length < Math.floor(n); d.setDate(d.getDate() + 1))
    if(d.getDay() < 5) out.push({ date: ds(d), type: "leave" });
  if(n % 1) out.push({ date: year + "-06-07", type: "halfleave" });   // a workday in 2026 and 2027
  return out;
}
const S = extra => Object.assign({}, D.SETTINGS, { workDays: [0, 1, 2, 3, 4], annualLeaveDays: 23, periods: [] }, extra);
const at = (y, m, d) => async ({ page }) => {
  await page.clock.setFixedTime(new Date(y, m - 1, d, 10, 0, 0));
  // The fake sign-in lasts an hour from the real now; these dates are later.
  await page.addInitScript(() => Object.keys(localStorage).filter(k => k.endsWith("-auth-token")).forEach(k => {
    const s = JSON.parse(localStorage.getItem(k)); s.expires_at = 4102444800; localStorage.setItem(k, JSON.stringify(s)); }));
};

(async () => {
  const src = f => import(pathToFileURL(path.join(__dirname, "..", "..", "src", f)).href);
  const { leaveYear } = await src("leave.js");
  const { normalizeSettings } = await src("storage.js");
  const workday = d => new Date(d + "T00:00:00").getDay() < 5;
  const of = (annual, used, carry) => leaveYear(leave(2026, used), S({ annualLeaveDays: annual, leaveCarry: carry }), 2026, workday);

  ok(of(27, 22).canCarry === 5 && of(26, 22).canCarry === 4, "what is left is what can be carried");
  ok(of(23, 10).canCarry === 5, "but never more than 5 days", of(23, 10).canCarry);
  ok(of(23, 20.5).canCarry === 2.5, "a half day counts as half", of(23, 20.5).canCarry);
  ok(of(25, 25).canCarry === 0 && of(25, 27).canCarry === 0, "nothing left, or overdrawn, carries nothing");
  const y = of(23, 3, { 2026: 5 });
  ok(y.total === 28 && y.left === 25 && y.canCarry === 5, "carried days add to the year", JSON.stringify(y));
  ok(of(23, 26, { 2026: 5 }).canCarry === 2 && of(1, 0, { 2026: 5 }).canCarry === 1,
    "they are used first, and any left at the year's end are not carried again");
  ok(leaveYear([{ date: "2026-01-02", type: "leave" }], S(), 2026, workday).used === 0, "leave on a weekend costs nothing");
  const n = normalizeSettings({ leaveCarry: { 2027: 9, 2028: "x", oops: 2, 2029: 1.3 } });
  ok(JSON.stringify(n.leaveCarry) === '{"2027":5,"2029":1.5}', "a stored figure is held to the limit and to half days", JSON.stringify(n.leaveCarry));
  ok(!("leaveCarry" in normalizeSettings({})), "and nobody gets the key without it");

  // ---- The admin's list, in December -----------------------------------------
  const boss = D.profile(1, { full_name: "Boss Admin", role: "admin" });
  const ann = D.profile(2, { full_name: "Ann Five" }), ben = D.profile(3, { full_name: "Ben Half" });
  const cat = D.profile(4, { full_name: "Cat Unlogged" }), gone = D.profile(5, { full_name: "Gone Person", deactivated: true });
  let id = 0;
  const rows = (p, list) => list.map(e => Object.assign({ id: "l" + (++id), user_id: p.id, clock_in: null, clock_out: null, note: "", updated_at: "2026-01-01T00:00:00Z" }, e));
  const seed = () => ({ profiles: [boss, ann, ben, cat, gone],
    entries: [].concat(rows(boss, leave(2026, 23)), rows(ann, leave(2026, 10)), rows(ben, leave(2026, 20.5)), rows(gone, leave(2026, 2))),
    user_settings: [boss, ann, ben, cat, gone].map(p => ({ user_id: p.id, settings: S() })) });
  const read = page => page.evaluate(() => ({
    rows: [...document.querySelectorAll("#carryList .carry-row")].map(r => { const i = r.querySelector("input");
      return [r.querySelector("strong").textContent, r.querySelector("em").textContent, i.value + (i.disabled ? " off" : "")].join(" / "); }).join(" | "),
    sub: (document.querySelector("#carryList .console-subhead") || {}).textContent, intro: document.getElementById("carryIntro").textContent,
    nav: document.getElementById("cnavDescCarry").textContent, note: document.getElementById("carryNote").textContent,
    save: document.getElementById("saveCarryBtn").textContent + (document.getElementById("saveCarryBtn").disabled ? " off" : ""),
    fits: document.documentElement.scrollWidth <= document.documentElement.clientWidth }));

  for(const [label, viewport] of [["desktop", DESKTOP], ["phone", PHONE]]){
    const h = await boot({ viewport, meId: boss.id, beforeLoad: at(2026, 12, 27), seed: seed() });
    const mine = p => h.backend.state.user_settings.find(r => r.user_id === p.id).settings;
    const type = (who, v) => h.page.evaluate(([w, v]) => {
      const i = [...document.querySelectorAll("#carryList .carry-row")].find(r => r.textContent.includes(w)).querySelector("input");
      i.value = v; i.dispatchEvent(new Event("input", { bubbles: true })); }, [who, v]);
    const save = async yes => { await h.page.click("#saveCarryBtn"); await settle(h.page, 400);
      if(yes){ await h.page.click(".modal-overlay .modal-confirm"); await settle(h.page, 700); } };
    try {
      await goTab(h.page, "admin");
      await settle(h.page, 600);
      await h.page.evaluate(() => document.getElementById("cnav-admin-carry").click());
      await settle(h.page, 500);
      let v = await read(h.page);
      ok(v.rows === "Ann Five / 13 of 23 days left / 5 | Ben Half / 2.5 of 23 days left / 2.5 | Boss Admin / No days left / 0 off | Cat Unlogged / 23 of 23 days left / 0",
        `${label}: filled in from each record, the limit applied, nobody deactivated`, v.rows);
      ok(v.sub === "No leave logged in 2026", `${label}: somebody with no leave logged is listed apart, at 0`, v.sub);
      ok(v.intro === "Unused leave from 2026, to use by the end of 2027. Up to 5 days each." && v.save === "Save for 2027" && v.note === "Filled in for you. Not saved yet." && v.fits,
        `${label}: in December it is about the coming year, and says nothing is saved`, JSON.stringify(v));
      ok(h.backend.state.user_settings.every(r => !r.settings.leaveCarry), `${label}: looking saves nothing`);

      await type("Ann Five", "6");
      await save(false);
      ok(h.backend.state.user_settings.every(r => !r.settings.leaveCarry) && await h.page.evaluate(() => /Ann Five can carry over up to 5 days/.test(document.body.innerText)),
        `${label}: a sixth day is refused, with the limit named`);
      await type("Ann Five", "4");
      // Ben changes his own hours while this screen is open.
      Object.assign(mine(ben), { standardIn: "09:00", standardOut: "17:00" });
      await save(true);
      ok(JSON.stringify([ann, ben, boss, cat, gone].map(p => mine(p).leaveCarry || null)) === '[{"2027":4},{"2027":2.5},null,null,null]',
        `${label}: only the people with something to carry are written`, JSON.stringify([ann, ben, boss, cat, gone].map(p => mine(p).leaveCarry || null)));
      ok(mine(ben).standardIn === "09:00" && mine(ben).annualLeaveDays === 23, `${label}: and what they changed meanwhile is kept`, JSON.stringify(mine(ben)));
      v = await read(h.page);
      ok(v.save === "Save for 2027 off" && v.note === "" && v.nav === "6.5 days carried into 2027", `${label}: then there is nothing left to save`, JSON.stringify(v));
      // Ann then takes most of what was left, after her 4 days were saved.
      leave(2026, 21).slice(10).forEach(e => h.backend.state.entries.push(rows(ann, [e])[0]));
      await h.page.evaluate(() => document.getElementById("refreshBtn").click());
      await settle(h.page, 1500);
      v = await h.page.evaluate(() => [...document.querySelectorAll("#carryList .carry-row")].filter(r => r.querySelector(".is-over")).map(r => r.innerText.replace(/\s+/g, " ").trim() + " " + r.querySelector("input").value).join("|"));
      ok(v === "Ann Five Only 2 of 23 days left 4", `${label}: a saved figure the record no longer covers is pointed out, not changed`, v);
      ok(h.errors.length === 0, `${label}: no script errors`, h.errors.join(" | "));
    } finally { await h.close(); }
  }

  // ---- What the person sees --------------------------------------------------
  for(const [when, clock, want] of [["in the year", at(2027, 1, 10), "26d / 2 of 28 used · 5 from 2026"], ["the year after", at(2028, 1, 9), "23d / 0 of 23 used this year"], ["before it", at(2026, 12, 27), "23d / 0 of 23 used this year"]]){
    const h = await boot({ viewport: PHONE, meId: ann.id, beforeLoad: clock, seed: { profiles: [boss, ann],
      entries: rows(ann, leave(2027, 2)).concat(rows(ann, [{ date: "2025-12-01", type: "regular" }])), user_settings: [{ user_id: ann.id, settings: S({ leaveCarry: { 2027: 5 } }) }] } });
    try {
      await settle(h.page, 700);
      const got = await h.page.evaluate(() => document.getElementById("leaveBalance").textContent + " / " + document.getElementById("leaveBalanceDetail").textContent);
      ok(got === want, `Leave Balance ${when}`, got);
      ok(h.errors.length === 0, `${when}: no script errors`, h.errors.join(" | "));
    } finally { await h.close(); }
  }

  console.log(`  leave-carry  pass ${pass}   fail ${fail}`);
  failures.forEach(f => console.log("  FAIL " + f));
  process.exit(fail ? 1 : 0);
})().catch(err => { console.error(err); process.exit(1); });
