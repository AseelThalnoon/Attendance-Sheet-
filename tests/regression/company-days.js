// Admin > Company-Wide Days (2026-12-29): what is marked for the whole team,
// what isn't yet, and taking a day back. src/company-days.js works the list
// out; marking and removing write one entry per person, so what they leave
// alone matters as much as what they change.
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

const TODAY = "2026-12-29";   // a Tuesday
const RAMADAN = { id: "r", name: "Ramadan 2027", start: "2027-02-08", end: "2027-03-08", standardIn: "10:00", standardOut: "16:00", targetMin: 360 };
const S = Object.assign({}, D.SETTINGS, { workDays: [0, 1, 2, 3, 4], periods: [RAMADAN] });
const brief = list => list.map(i => `${i.kind} ${i.title || i.name || i.type} ${i.from}${i.to !== i.from ? ".." + i.to : ""}${i.missing.length ? " -" + i.missing : ""}`).join(" | ");
const EID = ["2027-03-07", "2027-03-08", "2027-03-09", "2027-03-10", "2027-03-11"];

(async () => {
  const { companyDays } = await import(pathToFileURL(path.join(__dirname, "..", "..", "src", "company-days.js")).href);
  const e = (who, date, type, note) => ({ user_id: who, date, type: type || "holiday", note: note || "" });
  const all = (people, dates, type, note) => dates.flatMap(d => people.map(p => e(p, d, type, note)));
  const team = ["a", "b", "c", "d"];
  const see = (rows, people) => companyDays(rows, people || team, S, TODAY);

  let got = see([]);
  ok(brief(got.ahead) === "day Founding Day 2027-02-22 | eid Eid al-Fitr 2027-03-09 | eid Eid al-Adha 2027-05-16 | day National Day 2027-09-23" && !got.earlier.length,
    "with nothing marked: the fixed days and the expected Eids, no Ramadan", brief(got.ahead));

  got = see(all(["a", "b"], ["2026-09-23", "2027-02-22"]));
  ok(!got.earlier.length && !got.holidays.length && /^day Founding Day/.test(brief(got.ahead)),
    "a holiday half the team typed in for themselves was not marked for everyone", brief(got.ahead.concat(got.earlier)));

  got = see(all(["a", "b", "c"], EID, "holiday", "عيد الفطر").concat(all(team, ["2026-09-23"])));
  ok(brief(got.ahead) === "day Founding Day 2027-02-22 | entry Eid al-Fitr 2027-03-07..2027-03-11 -d | eid Eid al-Adha 2027-05-16 | day National Day 2027-09-23",
    "a marked Eid is one row, by the app's name for it, and says who joined since", brief(got.ahead));
  ok(brief(got.earlier) === "entry National Day 2026-09-23" && got.holidays.length === 6, "days gone by are apart, and every date is counted once", brief(got.earlier) + " " + got.holidays.length);

  got = see(all(team, ["2026-12-31", "2027-01-03"], "leave", "Winter break").concat(all(team, ["2027-01-14"], "training", "First aid"), all(team, ["2027-01-17"], "training", "Excel")));
  ok(/^entry Winter break 2026-12-31..2027-01-03 \| entry First aid 2027-01-14 \| entry Excel 2027-01-17 \|/.test(brief(got.ahead)) && got.ahead[0].dates.length === 2,
    "leave over a weekend is one stretch; two trainings with different names stay two", brief(got.ahead));

  got = see([e("a", "2027-01-10", "leave"), e("a", "2027-01-11"), e("gone", "2027-01-12")], ["a"]);
  ok(brief(got.ahead).split(" | ")[0] === "entry holiday 2027-01-11", "alone in a team, your own leave is not a company day", brief(got.ahead));

  // ---- On the page ---------------------------------------------------------------
  const boss = D.profile(1, { full_name: "Boss Person", role: "admin" });
  const [omar, lina, neda] = ["Omar", "Lina", "Neda"].map((n, i) => D.profile(i + 2, { full_name: n, role: "user" }));
  const left = D.profile(9, { full_name: "Left Us", role: "user", deactivated: true });
  let id = 0;
  const row = (p, date, type, note, i, o) => ({ id: "c" + (++id), user_id: p.id, date, type, note: note || "", clock_in: i || null, clock_out: o || null, updated_at: "2026-01-01T00:00:00Z" });
  const open = async (viewport, ar) => {
    const h = await boot({ viewport, meId: boss.id, beforeLoad: async ({ page }) => {
      await page.clock.setFixedTime(new Date(2026, 11, 29, 10, 0, 0));
      if(ar) await page.addInitScript(() => localStorage.setItem("attendance.language", "ar"));
    }, seed: { profiles: [boss, omar, lina, neda, left], app_settings: [{ id: 1, default_settings: S, allow_registration: true }],
      user_settings: [boss, omar, lina, neda].map(p => ({ user_id: p.id, settings: S })),
      entries: [row(omar, "2027-02-22", "leave", "Trip home"), row(lina, "2027-09-23", "regular", "", "08:00:00", "16:00:00")]
        .concat([boss, omar, lina].flatMap(p => EID.map(d => row(p, d, "holiday", "Eid al-Fitr")))) } });
    await settle(h.page, 700);
    await goTab(h.page, "admin");
    await settle(h.page, 500);
    await h.page.evaluate(() => document.getElementById("cnav-admin-bulk").click());
    await h.page.waitForSelector("#companyDaysList .day-remove");
    return h;
  };
  const text = (p, sel) => p.evaluate(s => { const el = document.querySelector(s); return el ? el.innerText.replace(/\s+/g, " ").trim() : ""; }, sel);
  const rows = p => p.evaluate(() => [...document.querySelectorAll("#companyDaysList .day-row")].map(r =>
    r.querySelector(".cu-title").textContent + ": " + [...r.querySelectorAll(".cu-sub span")].map(s => s.textContent).join(", ")));
  const until = async (fn, want) => { let v; for(let i = 0; i < 40; i++){ v = await fn(); if(want(v)) return v; await new Promise(r => setTimeout(r, 100)); } return v; };
  const act = (p, name, a) => p.evaluate(([name, a]) => [...document.querySelectorAll("#companyDaysList .day-row")]
    .find(r => r.querySelector(".cu-title").textContent === name).querySelector(`[data-act="${a}"]`).click(), [name, a]);
  const held = (h, date) => h.backend.state.entries.filter(x => x.date === date).map(x => x.user_id === omar.id ? "omar " + x.type + " " + x.note : x.type).sort().join(", ");
  const undo = p => p.evaluate(() => [...document.querySelectorAll(".toast-action")].pop().click());
  // .show: a question just answered is still on the page while it fades out.
  const dialog = async p => { await p.waitForSelector(".modal-overlay.show .modal-confirm"); return text(p, ".modal-overlay.show .modal-card"); };

  for(const [label, viewport] of [["desktop", DESKTOP], ["phone", PHONE]]){
    const h = await open(viewport), p = h.page;
    try {
      let seen = await rows(p);
      ok(seen.join(" | ") === "Founding Day: Monday, Not marked yet | Eid al-Fitr: Mar 7 – Mar 11, 5 days, 3 of 4 people | Eid al-Adha: Sunday, Expected | National Day: Thursday, Not marked yet",
        `${label}: the list says what is marked and what isn't`, seen.join(" | "));
      ok(await text(p, "#cnavDescBulk") === "5 public holidays in 2027" || viewport === PHONE, `${label}: the menu row counts the marked ones`, await text(p, "#cnavDescBulk"));
      const box = await p.evaluate(() => { const at = s => document.querySelector(s).getBoundingClientRect(), eid = document.querySelector('[data-act="add"]').closest(".day-row");
        return { over: document.documentElement.scrollWidth - document.documentElement.clientWidth, beside: at("#companyDaysForm").left >= at("#companyDaysList").right,
          bin: Math.abs(eid.querySelector(".day-remove").getBoundingClientRect().top - eid.querySelector(".cu-text").getBoundingClientRect().top),
          small: [...document.querySelectorAll("#companyDaysList button")].filter(b => b.getBoundingClientRect().height < 30).length }; });
      ok(box.over <= 0 && box.beside === (viewport !== PHONE) && box.bin < 40 && !box.small, `${label}: the form is ${viewport === PHONE ? "under" : "beside"} the list and every row fits`, JSON.stringify(box));

      // Mark: everyone with a working account, saying whose leave it replaces.
      const before = held(h, "2027-02-22");
      await act(p, "Founding Day", "mark");
      let said = await dialog(p);
      ok(/Founding Day \(Public Holiday\) for all 4 people, on Feb 22, 2027/.test(said) && /replaces 1 other day already logged/.test(said), `${label}: the question says which day, for whom, and what it replaces`, said);
      await p.click(".modal-overlay.show .modal-confirm");
      await until(() => rows(p), v => /Everyone/.test(v[0]));
      ok(held(h, "2027-02-22") === "holiday, holiday, holiday, omar holiday Founding Day" && (await rows(p))[0] === "Founding Day: Monday, Everyone",
        `${label}: one tap marks it for the four who work here`, held(h, "2027-02-22"));
      await undo(p);
      await until(() => rows(p), v => /Not marked/.test(v[0]));
      ok(held(h, "2027-02-22") === before && before === "omar leave Trip home", `${label}: Undo gives the leave back and leaves no empty days`, held(h, "2027-02-22"));

      // Add: only whoever is missing.
      const writes = () => h.backend.state.log.filter(r => r.method === "POST" && /\/entries/.test(r.path)).length;
      await act(p, "Eid al-Fitr", "add");
      said = await dialog(p);
      ok(/Add 1 person\?/.test(said) && /for 1 person, from .*5 days/.test(said), `${label}: Add is about the one who joined since`, said);
      await p.click(".modal-overlay.show .modal-confirm");
      await until(() => rows(p), v => /Everyone/.test(v[1]));
      ok(h.backend.state.entries.filter(x => x.user_id === neda.id && EID.includes(x.date) && x.note === "Eid al-Fitr").length === 5, `${label}: and gives them the same five days`);

      // Remove, and Undo.
      const eid = () => h.backend.state.entries.filter(x => EID.includes(x.date)).length;
      await act(p, "Eid al-Fitr", "remove");
      said = await dialog(p);
      ok(/Remove Eid al-Fitr\?/.test(said) && /all 4 people/.test(said), `${label}: Remove says what goes and for whom`, said);
      await p.click(".modal-overlay.show .modal-confirm");
      await until(() => rows(p), v => /Expected/.test(v[1]));
      ok(eid() === 0 && (await rows(p))[1] === "Eid al-Fitr: Tuesday, Expected", `${label}: the days come off everyone, and the Eid is expected again`, eid() + " " + (await rows(p))[1]);
      await undo(p);
      await until(() => rows(p), v => /Everyone/.test(v[1]));
      ok(eid() === 20, `${label}: Undo puts all of them back`, eid());

      // Recorded hours are never touched unless said.
      await act(p, "National Day", "mark");
      ok(/already contain recorded hours/.test(await dialog(p)), `${label}: hours on the day are asked about first`);
      await p.click(".modal-overlay.show .modal-cancel");
      said = await until(() => dialog(p), v => /Mark for everyone/.test(v));
      ok(/1 day with recorded hours stays as it is/.test(said), `${label}: and left alone unless said otherwise`, said);
      await p.click(".modal-overlay.show .modal-confirm");
      await until(() => rows(p), v => /3 of 4/.test(v[3]));
      const worked = h.backend.state.entries.find(x => x.user_id === lina.id && x.date === "2027-09-23");
      ok(worked.clock_in === "08:00:00" && worked.type === "regular", `${label}: the hours are still there`, JSON.stringify(worked));

      // An Eid's own days are the admin's to say.
      await act(p, "Eid al-Adha", "dates");
      const form = await p.evaluate(() => ["bulkApplyFromDate", "bulkApplyToDate", "bulkApplyType", "bulkApplyNote"].map(i => document.getElementById(i).value).join(" "));
      ok(form === "2027-05-16 2027-05-16 holiday Eid al-Adha", `${label}: Set Dates opens the form on the expected day`, form);
      await p.fill("#bulkApplyToDate", "2027-05-18");
      await p.click("#bulkApplyBtn");
      await dialog(p);
      await p.click(".modal-overlay.show .modal-confirm");
      seen = await until(() => rows(p), v => /May 16/.test(v[2]));
      ok(seen[2] === "Eid al-Adha: May 16 – May 18, 3 days, Everyone", `${label}: and the days chosen take its place`, seen[2]);
      ok(!h.backend.state.entries.some(x => x.user_id === left.id), `${label}: nothing is written for a deactivated account`);
      ok(h.errors.length === 0, `${label}: no script errors`, h.errors.join(" | "));
    } finally { await h.close(); }
  }

  // ---- In Arabic: no English left on the page, its questions or its messages --------
  {
    const h = await open(PHONE, true), p = h.page;
    const latin = async sel => ((await text(p, sel)).match(/[A-Za-z]{2,}/g) || []).join(" ");
    try {
      ok(!await latin("#csec-admin-bulk"), "Arabic: the page", await latin("#csec-admin-bulk"));
      const labels = await p.evaluate(() => [...document.querySelectorAll("#companyDaysList button")].map(b => b.getAttribute("aria-label")).join(" "));
      ok(!/[A-Za-z]{2,}/.test(labels), "Arabic: the buttons' own names", labels);
      for(const [name, a] of [["يوم التأسيس", "mark"], ["عيد الفطر", "add"], ["عيد الفطر", "remove"]]){
        await act(p, name, a);
        await dialog(p);
        ok(!await latin(".modal-overlay.show .modal-card"), `Arabic: the question for ${a}`, await text(p, ".modal-overlay.show .modal-card"));
        const n = await p.evaluate(() => document.querySelectorAll(".toast").length);
        await p.click(".modal-overlay.show .modal-confirm");
        await until(() => p.evaluate(() => document.querySelectorAll(".toast").length), v => v > n);
        await settle(p, 300);
        ok(!await latin("#toastStack"), `Arabic: the message for ${a}`, await text(p, "#toastStack"));
      }
      ok(h.backend.state.entries.filter(x => x.date === "2027-02-22" && x.note === "يوم التأسيس").length === 4, "Arabic: the day is marked under its Arabic name");
      ok(h.errors.length === 0, "Arabic: no script errors", h.errors.join(" | "));
    } finally { await h.close(); }
  }

  console.log(`  company-days  pass ${pass}   fail ${fail}`);
  failures.forEach(f => console.log("  FAIL " + f));
  process.exit(fail ? 1 : 0);
})().catch(err => { console.error(err); process.exit(1); });
