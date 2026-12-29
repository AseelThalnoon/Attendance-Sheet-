// The glass sidebar (2026-12-29): the light of the hour, folding to icons, the
// Night mode switch, and the ring round the phone's clock button.
//
// What can go wrong here is mostly two files disagreeing: theme-boot.js sets
// the hour and the fold before the first paint, src/sidebar.js carries on from
// there, and Settings > Appearance is the other place light and dark are
// chosen. The rest is what folding could take away: a name for a screen
// reader, and the way out of the account.
require("../no-network");
const fs = require("fs");
const path = require("path");
const { pathToFileURL } = require("url");
const { boot, settle, goTab, PHONE } = require("../hostile/harness");
const D = require("../hostile/data");

const ROOT = path.join(__dirname, "..", "..");
let pass = 0, fail = 0;
const failures = [];
function ok(cond, label, detail){
  if(cond) pass++;
  else { fail++; failures.push(`${label}${detail !== undefined ? "\n     " + detail : ""}`); }
}
const pad = n => String(n).padStart(2, "0");
const hm = m => pad(Math.floor(m / 60)) + ":" + pad(m % 60);

(async () => {
  // ---- One answer for the hour ----------------------------------------------
  const { partOfDay, FOLD_KEY } = await import(pathToFileURL(path.join(ROOT, "src", "sidebar.js")).href);
  const bootSrc = fs.readFileSync(path.join(ROOT, "theme-boot.js"), "utf8");
  const expr = bootSrc.match(/"data-hour", ([^;]+)\);/);
  ok(!!expr, "theme-boot.js sets the hour before the first paint");
  const atBoot = expr ? new Function("hour", "return " + expr[1]) : () => "";
  const apart = [...Array(24).keys()].filter(h => atBoot(h) !== partOfDay(h));
  ok(!apart.length, "theme-boot.js and src/sidebar.js name every hour alike", "apart at " + apart.join(", "));
  ok([4, 5, 8, 16, 19].map(partOfDay).join() === "night,dawn,day,sunset,night", "the day runs dawn, day, sunset, night");
  ok(bootSrc.includes('"' + FOLD_KEY + '"'), "and both read the fold from one key", FOLD_KEY);

  const people = D.roster(3).map((p, i) => Object.assign({}, p, { full_name: ["Rana Haddad", "Omar Aziz", "Lina Saleh"][i], role: i ? "employee" : "admin" }));
  const me = people[0];
  const now = new Date(), m = now.getHours() * 60 + now.getMinutes(), start = Math.max(0, m - 240);
  const row = (id, out) => ({ id, user_id: me.id, date: D.dateStr(now), type: "regular", clock_in: hm(start) + ":00", clock_out: out, note: "", updated_at: "2026-01-01T00:00:00Z" });
  const seed = entries => ({ profiles: people, entries, user_settings: people.map(p => ({ user_id: p.id, settings: D.SETTINGS })) });

  // ---- A desktop --------------------------------------------------------------
  {
    const h = await boot({ viewport: { width: 1280, height: 800 }, meId: me.id, seed: seed([row("t1", null)]) });
    const p = h.page;
    const look = () => p.evaluate(() => {
      const box = el => el.getBoundingClientRect(), rail = box(document.querySelector(".rail"));
      const label = document.querySelector('.rail-item[data-rail-tab="log"] > span:last-child');
      return { folded: document.documentElement.getAttribute("data-rail") === "folded", saved: localStorage.getItem("attendance.rail"),
        width: Math.round(rail.width), right: rail.right, shell: box(document.querySelector(".shell")).left, title: box(document.getElementById("headGreeting")).left,
        name: document.getElementById("railFold").getAttribute("aria-label"), out: document.getElementById("railLogoutBtn").checkVisibility(),
        label: label.textContent, seen: getComputedStyle(label).opacity, words: label.checkVisibility() };
    });
    try {
      const open = await look();
      ok(!open.folded && open.width === 232 && open.name === "Collapse Menu", "the rail starts open", JSON.stringify(open));
      ok(open.right <= open.shell, "and the page starts clear of it", JSON.stringify(open));
      const pills = await p.evaluate(() => [".rail-nav-indicator", ".rail-night i"].map(s => getComputedStyle(document.querySelector(s)).borderTopLeftRadius));
      ok(pills.every(r => parseFloat(r) >= 11), "the current page and the switch are pills, not boxes", pills.join());

      await p.click("#railFold");
      await settle(p, 700);
      const shut = await look();
      ok(shut.folded && shut.width === 72 && shut.saved === "folded" && shut.name === "Expand Menu", "the round button folds it, and the choice is kept", JSON.stringify(shut));
      ok(shut.shell < open.shell - 100 && shut.right <= shut.shell && shut.title > shut.right, "the page takes the room", JSON.stringify(shut));
      // Folded, a laptop's page is wider than the 1280px the cards stop at.
      await p.setViewportSize({ width: 1440, height: 800 });
      await settle(p, 500);
      const edges = await p.evaluate(() => { const m = document.querySelector("main"); return [document.querySelector(".head-titles").getBoundingClientRect().left, m.getBoundingClientRect().left + parseFloat(getComputedStyle(m).paddingLeft)].map(Math.round); });
      ok(edges[0] === edges[1], "the heading still starts where the cards do", edges.join());
      await p.setViewportSize({ width: 1280, height: 800 });
      await settle(p, 500);
      ok(shut.words && shut.label === "Log" && shut.seen === "0", "folded, a button keeps its name and shows the icon", JSON.stringify(shut));
      ok(shut.out, "and signing out is still there");
      await p.hover('.rail-item[data-rail-tab="log"]');
      await settle(p, 400);
      const tip = await p.evaluate(() => { const s = document.querySelector('.rail-item[data-rail-tab="log"] > span:last-child'), r = s.getBoundingClientRect(); return { o: getComputedStyle(s).opacity, clear: r.left >= document.querySelector(".rail").getBoundingClientRect().right, in: r.right < innerWidth }; });
      ok(tip.o === "1" && tip.clear && tip.in, "hovering an icon says its name beside the rail", JSON.stringify(tip));
      await p.selectOption("#viewerSelect", people[1].id);
      await settle(p, 900);
      ok(await p.evaluate(id => document.getElementById("viewerSelect").value === id, people[1].id), "whose record is showing can still be changed");
      await p.selectOption("#viewerSelect", me.id);
      await settle(p, 600);

      // Folded before the first paint, not after app.js has started.
      await p.addInitScript(() => { new MutationObserver((_, o) => { if(document.body){ window.__foldAtBody = document.documentElement.getAttribute("data-rail"); o.disconnect(); } }).observe(document, { childList: true, subtree: true }); });
      await p.reload();
      await p.waitForSelector("#appShell:not([style*='display: none'])");
      await settle(p, 500);
      ok(await p.evaluate(() => window.__foldAtBody) === "folded", "opened again, it is folded before anything is drawn");
      await p.click("#railFold");
      await settle(p, 700);
      const again = await look();
      ok(!again.folded && again.saved === "open" && again.width === 232, "and it unfolds", JSON.stringify(again));

      // Night mode, here and in Settings, are one setting.
      const theme = () => p.evaluate(() => ({ theme: document.documentElement.getAttribute("data-theme"), mode: document.documentElement.getAttribute("data-theme-mode"),
        on: document.getElementById("railNight").getAttribute("aria-checked"), saved: (JSON.parse(localStorage.getItem("attendance.appearance") || "{}")).mode,
        seg: (document.querySelector('#modeSeg [aria-checked="true"]') || { getAttribute(){} }).getAttribute("data-mode") }));
      const t0 = await theme();
      ok(t0.mode === "system" && t0.on === String(t0.theme === "dark"), "following the device, the switch shows what is on screen", JSON.stringify(t0));
      await p.click("#railNight");
      await settle(p, 700);
      const t1 = await theme();
      ok(t1.theme === "dark" && t1.on === "true" && t1.saved === "dark" && t1.seg === "dark", "the switch turns night on, and Settings agrees", JSON.stringify(t1));
      await goTab(p, "settings");
      await p.evaluate(() => document.querySelector('#modeSeg [data-mode="light"]').click());
      await settle(p, 700);
      const t2 = await theme();
      ok(t2.theme === "light" && t2.on === "false", "and light chosen in Settings turns the switch off", JSON.stringify(t2));

      // Every window it can be opened in still reaches every control.
      for(const height of [800, 700, 620, 520]){
        await p.setViewportSize({ width: 1024, height });
        await settle(p, 400);
        const r = await p.evaluate(() => {
          const rail = document.querySelector(".rail"), foot = document.querySelector(".rail-foot").getBoundingClientRect(), nav = document.getElementById("railNav").getBoundingClientRect();
          rail.scrollTop = 9999; const out = document.getElementById("railLogoutBtn").getBoundingClientRect(), box = rail.getBoundingClientRect(); rail.scrollTop = 0;
          return { overlap: Math.round(nav.bottom - foot.top), out: out.bottom <= box.bottom + 1 && out.top >= box.top, bottom: box.bottom <= innerHeight };
        });
        ok(r.overlap <= 0 && r.out && r.bottom, `at ${height}px tall nothing in the rail is covered or out of reach`, JSON.stringify(r));
      }
      ok(!h.errors.length, "desktop: no script errors", h.errors.slice(0, 2).join(" | "));
    } finally { await h.close(); }
  }

  // ---- In Arabic, the other side ---------------------------------------------
  {
    const h = await boot({ viewport: { width: 1280, height: 800 }, meId: me.id, seed: seed([row("t4", null)]),
      beforeLoad: ({ page }) => page.addInitScript(() => { localStorage.setItem("attendance.language", "ar"); }) });
    try {
      for(const folded of [false, true]){
        if(folded){ await h.page.click("#railFold"); await settle(h.page, 700); }
        const a = await h.page.evaluate(() => { const b = s => document.querySelector(s).getBoundingClientRect(), r = b(".rail"), f = b("#railFold"), s = b(".shell");
          return { rail: innerWidth - r.right, shell: s.right <= r.left, fold: Math.abs(f.left + f.width / 2 - r.left) <= 4, name: document.getElementById("railFold").getAttribute("aria-label"), night: document.querySelector("#railNight > span").textContent }; });
        ok(Math.round(a.rail) === 14 && a.shell && a.fold, `Arabic, ${folded ? "folded" : "open"}: the rail is on the right with its button on the inner edge`, JSON.stringify(a));
        if(!folded){
          const latin = await h.page.evaluate(() => [...document.querySelectorAll(".rail .seal p, .rail-item > span, .rail-user-role")].map(e => e.textContent).filter(s => /[A-Za-z]{2,}/.test(s)));
          ok(!latin.length, "with a shift running, nothing in it is left in English", latin.join(" | "));
        }
        ok(a.name === (folded ? "توسيع القائمة" : "طي القائمة") && a.night === "الوضع الليلي", "and its new words are Arabic", JSON.stringify(a));
      }
    } finally { await h.close(); }
  }

  // ---- The ring on a phone -----------------------------------------------------
  const ring = async (entries, label, check) => {
    const h = await boot({ viewport: PHONE, meId: me.id, seed: seed(entries) });
    try {
      await settle(h.page, 900);
      const r = await h.page.evaluate(() => { const c = document.getElementById("bnRing"), nav = document.getElementById("bottomNav").getBoundingClientRect(), btn = document.getElementById("bnClockBtn").getBoundingClientRect(), box = c.closest("svg").getBoundingClientRect();
        return { left: c.getAttribute("data-left"), shown: getComputedStyle(c).opacity !== "0", float: nav.left > 4 && nav.right < innerWidth - 4 && nav.bottom < innerHeight - 4,
          middle: Math.abs(btn.left + btn.width / 2 - innerWidth / 2) < 1.5, round: Math.abs((box.left + box.right) - (btn.left + btn.right)) < 1 && box.width > btn.width, rail: document.querySelector(".rail").checkVisibility() || document.getElementById("railFold").checkVisibility() }; });
      ok(check(r), label, JSON.stringify(r));
      ok(r.float && r.middle && r.round && !r.rail, "the bar floats, the clock is in its middle with the ring round it, and there is no rail", JSON.stringify(r));
      ok(!h.errors.length, "phone: no script errors", h.errors.slice(0, 2).join(" | "));
    } finally { await h.close(); }
  };
  await ring([], "not clocked in, the ring is empty", r => !r.shown && r.left === "100");
  await ring([row("t2", null)], "part way through, it is that far round", r => Math.abs(+r.left - (100 - Math.round((m - start) / 480 * 100))) <= 1);
  if(m > start + 1) await ring([row("t3", hm(m - 1) + ":00")], "clocked out, it is full", r => r.shown && r.left === "0");

  console.log(`sidebar: ${pass} passed, ${fail} failed`);
  if(fail){ failures.forEach(f => console.log("  ✗ " + f)); process.exit(1); }
})().catch(e => { console.error(e); process.exit(1); });
