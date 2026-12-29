// The Overview's "Coming up" card (2026-12-27). It replaced "In today", which
// showed everyone when their colleagues came and went, so two things matter:
// the list is right, and nothing about anybody else is fetched for it.
require("../no-network");
const path = require("path");
const { pathToFileURL } = require("url");
const { boot, settle, PHONE, DESKTOP } = require("../hostile/harness");
const D = require("../hostile/data");

let pass = 0, fail = 0;
const failures = [];
function ok(cond, label, detail){
  if(cond) pass++;
  else { fail++; failures.push(`${label}${detail !== undefined ? "\n     " + detail : ""}`); }
}

const TODAY = "2026-12-27";   // a Sunday
const RAMADAN = { id: "r", name: "Ramadan 2027", start: "2027-02-08", end: "2027-03-08", standardIn: "08:00", standardOut: "14:00", targetMin: 360 };
const S = Object.assign({}, D.SETTINGS, { workDays: [0, 1, 2, 3, 4], periods: [RAMADAN] });
const day = (date, type, note, clockIn) => ({ date, type, note: note || "", clockIn: clockIn || "", clockOut: "" });
const brief = list => list.map(i => `${i.title || i.name || i.type} ${i.from}${i.to !== i.from ? ".." + i.to : ""}`).join(" | ");

(async () => {
  const { comingUp } = await import(pathToFileURL(path.join(__dirname, "..", "..", "src", "upcoming.js")).href);

  let got = brief(comingUp([], S, TODAY));
  ok(got === "Ramadan 2027-02-08..2027-03-08 | Founding Day 2027-02-22 | Eid al-Fitr 2027-03-09 | Eid al-Adha 2027-05-16 | National Day 2027-09-23",
    "with nothing booked: Ramadan from the schedule, the fixed days, Eid the day after Ramadan ends and Eid al-Adha 68 days on", got);

  got = brief(comingUp([], Object.assign({}, S, { periods: [Object.assign({}, RAMADAN, { end: "2027-03-09" })] }), TODAY));
  ok(/Eid al-Fitr 2027-03-10 \| Eid al-Adha 2027-05-17/.test(got), "moving Ramadan's end in the schedule moves both Eids with it", got);

  got = brief(comingUp([day("2027-05-13", "holiday", "Hajj break")], S, TODAY));
  ok(/Eid al-Fitr 2027-03-09 \| Hajj break 2027-05-13 \|/.test(got) && !/Adha/.test(got), "Eid al-Adha steps aside once its days are marked", got);

  got = brief(comingUp([], Object.assign({}, S, { periods: [] }), TODAY));
  ok(got === "Founding Day 2027-02-22 | National Day 2027-09-23", "no Ramadan in the schedule: neither it nor Eid is guessed", got);

  got = brief(comingUp([day("2026-12-31", "leave"), day("2027-01-03", "leave"), day("2027-01-05", "leave")], S, TODAY));
  ok(/^leave 2026-12-31\.\.2027-01-03 \| leave 2027-01-05 \|/.test(got),
    "leave over a weekend is one stretch, and a workday between two makes them two", got);

  const eid = comingUp([day("2027-02-22", "holiday"), day("2027-03-09", "holiday", "Eid break"), day("2027-03-10", "holiday", "Eid break")], S, TODAY);
  got = brief(eid);
  ok(got === "Ramadan 2027-02-08..2027-03-08 | Founding Day 2027-02-22 | Eid break 2027-03-09..2027-03-10 | Eid al-Adha 2027-05-16 | National Day 2027-09-23",
    "days the admin marks take the place of the fixed and expected ones", got);

  got = comingUp([day("2027-03-09", "holiday", "عيد الفطر"), day("2027-01-05", "holiday", "Office move")], S, TODAY).filter(i => i.kind === "entry").map(i => i.title || "their own: " + i.name).join(" | ");
  ok(got === "their own: Office move | Eid al-Fitr", "a holiday marked under the app's name for it, in either language, is read in each person's own", got);

  const running = comingUp([day("2026-12-24", "leave"), day("2026-12-27", "leave"), day("2026-12-28", "leave")], S, TODAY);
  ok(running[0].type === "leave" && running[0].inDays < 0 && running[0].to === "2026-12-28", "leave already running is listed until it ends", brief(running));

  got = brief(comingUp([day("2026-12-26", "leave"), day("2026-12-27", "wfh", "", "08:00"), day("2026-12-28", "regular")], S, TODAY));
  ok(/^Ramadan/.test(got), "past days, a day being worked and ordinary days are not coming up", got);

  got = comingUp([], S, "2027-09-24").map(i => i.title + " " + i.from);
  ok(got.includes("National Day 2028-09-23") && got.includes("Founding Day 2028-02-22"), "after a fixed day, next year's is listed", got.join(" | "));

  // ---- On the page -------------------------------------------------------------
  const other = D.profile(2, { full_name: "Someone Else" });
  for(const role of ["user", "admin"]) for(const [label, viewport] of [["desktop", DESKTOP], ["phone", PHONE]]){
    const who = `${role}, ${label}`;
    const me = D.profile(1, { full_name: "Test Person", role });
    const row = (id, uid, date, type, note, i) => ({ id, user_id: uid, date, type, note, clock_in: i || null, clock_out: null, updated_at: "2026-01-01T00:00:00Z" });
    const h = await boot({ viewport, meId: me.id, beforeLoad: ({ page }) => page.clock.setFixedTime(new Date(2026, 11, 27, 10, 0, 0)),
      seed: { profiles: [me, other],
        entries: [row("a", me.id, "2026-12-24", "regular", "", "08:00:00"), row("b", me.id, "2026-12-28", "leave", ""),
          row("c", me.id, "2026-12-29", "leave", ""), row("d", me.id, "2027-01-10", "holiday", "<b>Company day</b>"),
          row("e", other.id, "2026-12-27", "regular", "", "08:03:00")],
        user_settings: [{ user_id: me.id, settings: S }] } });
    try {
      await settle(h.page, 900);
      const v = await h.page.evaluate(() => ({
        rows: [...document.querySelectorAll("#comingUpList .cu-row")].map(r => [".cu-title", ".cu-when"].map(s => r.querySelector(s).textContent).join(" / ")),
        sub: document.querySelector("#comingUpList .cu-sub").innerText.replace(/\s+/g, " "),
        wide: document.getElementById("comingUpCard").scrollWidth <= document.getElementById("comingUpCard").clientWidth + 1,
        overview: document.getElementById("tab-overview").innerText
      }));
      ok(v.rows.slice(0, 4).join(" | ") === "Annual Leave / Tomorrow | <b>Company day</b> / in 14 days | Ramadan / in 43 days | Founding Day / in 57 days",
        `${who}: the card lists what is ahead, soonest first`, v.rows.join(" | "));
      ok(/Dec 28 – Dec 29/.test(v.sub) && /2 days/.test(v.sub) && v.wide, `${who}: with its dates, inside the card`, JSON.stringify(v.sub));
      ok(!/Someone Else|In today/.test(v.overview), `${who}: and nobody else's day is on the Overview`);
      ok(!h.backend.state.log.some(r => /list_today_presence/.test(r.path)), `${who}: who clocked in today is never asked for`);
      ok(h.errors.length === 0, `${who}: no script errors`, h.errors.join(" | "));
    } finally { await h.close(); }
  }

  console.log(`  coming-up  pass ${pass}   fail ${fail}`);
  failures.forEach(f => console.log("  FAIL " + f));
  process.exit(fail ? 1 : 0);
})().catch(err => { console.error(err); process.exit(1); });
