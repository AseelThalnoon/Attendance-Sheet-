// The app on the web, on phones and tablets, and installed (owner, 2026-12-29:
// "Make sure the app is always compatible for web, mobile and PWA").
//
// The other suites each look hard at one thing, nearly all of them in Chromium.
// This one looks at everything lightly: the same few things a person does --
// open it, visit every tab, clock in -- in all three browser engines, on the
// Android shapes that differ (tests/apple/devices.js has the Apple ones), and
// as an installed app under a notch. The publish waits for it.
//
// An engine that cannot start is skipped on a developer's machine and is a
// failure on the CI machine, where all three are always there.
const fs = require("fs");
const path = require("path");
const playwright = require("playwright");
const { boot, settle, goTab } = require("../hostile/harness");
const D = require("../hostile/data");
const { devices } = playwright;
const ROOT = path.join(__dirname, "..", "..");

let pass = 0, fail = 0;
const failures = [];
function ok(cond, label, detail){
  if(cond) pass++;
  else { fail++; failures.push(`${label}${detail !== undefined ? "\n     " + detail : ""}`); }
}

const people = D.roster(4), me = people[0], today = D.dateStr(new Date());
const seed = () => ({
  profiles: people,
  entries: D.entriesFor(me.id, 40).filter(e => e.date !== today).map(e => Object.assign({}, e, { note: "" })),
  user_settings: people.map(p => ({ user_id: p.id, settings: D.SETTINGS }))
});

// The status bar over the page, and the home bar under it. Upright, then on its side.
const NOTCH = { top: 59, topMax: 59, bottom: 34, bottomMax: 34 };
const SIDE = { left: 59, leftMax: 59, right: 59, rightMax: 59, bottom: 21, bottomMax: 21 };
const PLACES = [
  ["Firefox, computer", { engine: "firefox", viewport: { width: 1440, height: 900 } }],
  ["Firefox, phone width", { engine: "firefox", viewport: { width: 390, height: 800 } }],
  ["Safari, computer", { engine: "webkit", viewport: { width: 1440, height: 900 } }],
  ["Safari, small iPad", { engine: "webkit", device: devices["iPad Mini"] }],
  ["Chrome, small laptop", { viewport: { width: 1280, height: 640 } }],
  ["Android phone", { device: devices["Galaxy S24"] }],
  ["Android phone on its side", { device: devices["Pixel 9 landscape"] }],
  ["foldable, open", { device: devices["Galaxy Z Fold 7"] }],
  ["Android tablet", { device: devices["Galaxy Tab S9"] }],
  ["installed, under a notch", { device: devices["Pixel 9"], installed: NOTCH }],
  ["installed, on its side", { device: devices["Pixel 9 landscape"], installed: SIDE }],
  // Wide enough for the sidebar, with the camera on the sidebar's side.
  ["large phone on its side", { device: { viewport: { width: 852, height: 393 }, deviceScaleFactor: 3, isMobile: true, hasTouch: true }, installed: SIDE }],
  ["large phone on its side, Arabic", { device: { viewport: { width: 852, height: 393 }, deviceScaleFactor: 3, isMobile: true, hasTouch: true }, installed: SIDE, arabic: true }]
];

const install = (insets, arabic) => async ({ page }) => {
  if(arabic) await page.addInitScript(() => localStorage.setItem("attendance.language", "ar"));
  const cdp = await page.context().newCDPSession(page);
  await cdp.send("Emulation.setSafeAreaInsetsOverride", { insets });
  await page.addInitScript(() => {
    const real = window.matchMedia.bind(window);
    window.matchMedia = q => /display-mode:\s*standalone/.test(q) ? Object.assign(real("all"), {}) : real(q);
  });
};

// How light a control is as drawn, 0 to 1: the computed style says what was
// asked for, not what the engine painted.
async function lightness(page, selector){
  const b = await page.evaluate(s => { const n = document.querySelector(s); if(!n || !n.getClientRects().length) return null; const r = n.getBoundingClientRect(); return { x: r.left, y: r.top, width: r.width, height: r.height }; }, selector);
  if(!b) return null;
  const png = (await page.screenshot({ clip: b, scale: "css" })).toString("base64");
  return page.evaluate(async png => {
    const img = new Image(); img.src = "data:image/png;base64," + png; await img.decode();
    const c = document.createElement("canvas"); c.width = img.width; c.height = img.height;
    const g = c.getContext("2d"); g.drawImage(img, 0, 0);
    const d = g.getImageData(0, 0, c.width, c.height).data; let sum = 0;
    for(let i = 0; i < d.length; i += 4) sum += (d[i] + d[i + 1] + d[i + 2]) / 765;
    return sum / (d.length / 4);
  }, png);
}

async function visit(name, o){
  const h = await boot({ engine: o.engine, device: o.device, viewport: o.viewport, meId: me.id, seed: seed(), beforeLoad: o.installed && install(o.installed, o.arabic) });
  const p = h.page, inset = Object.assign({ top: 0, left: 0, right: 0, bottom: 0 }, o.installed);
  try {
    await settle(p, 900);
    for(const tab of ["log", "trends", "recap", "settings", "admin", "overview"]){
      // From far down the tab before it, as after reading a long Log.
      await p.evaluate(() => window.scrollTo(0, 900));
      await goTab(p, tab);
      await settle(p, 700);
      const s = await p.evaluate(tab => {
        const panel = document.querySelector(".tab-panel.active"), doc = document.documentElement;
        const card = document.getElementById("tabContentCard"), sky = document.getElementById("headSky").getBoundingClientRect();
        return { shown: panel.id === "tab-" + tab && panel.getClientRects().length > 0, over: doc.scrollWidth - doc.clientWidth,
          top: Math.round((card.hidden ? panel : card).getBoundingClientRect().top), sky: Math.round(sky.top), bar: !!document.querySelector(".bottom-nav").getClientRects().length };
      }, tab);
      ok(s.shown && s.over <= 1, `${name}: ${tab} opens, with nothing off the side`, JSON.stringify(s));
      // Admin, and Settings on a phone, are reached from the heading, which is
      // then on screen already.
      if(tab === "admin" || (s.bar && tab === "settings")) continue;
      if(!s.bar) ok(s.sky >= 0, `${name}: ${tab} opens at its heading`, JSON.stringify(s));
      else if(tab === "overview") ok(s.sky >= 0, `${name}: the Overview opens at the sky`, JSON.stringify(s));
      else ok(s.top >= inset.top, `${name}: ${tab} opens at its start, clear of the status bar`, JSON.stringify(s));
    }

    const at = await p.evaluate(() => {
      const box = n => { const r = n.getBoundingClientRect(); return { l: r.left, r: r.right, t: r.top, b: r.bottom }; };
      const seen = q => [...document.querySelectorAll(q)].filter(n => n.getClientRects().length);
      const tiles = seen(".overview-panel .stat-card").map(n => Math.round(n.getBoundingClientRect().top));
      const word = seen(".quick-clock .qc-label")[0], dot = seen(".sky-dot")[0];
      return { head: seen(".head-actions button, .head-title").map(box), nav: seen(".bottom-nav button").map(box), w: innerWidth, h: innerHeight,
        rows: Object.values(tiles.reduce((n, t) => (n[t] = (n[t] || 0) + 1, n), {})), picture: seen(".sky-land.is-on").length,
        word: word && box(word), dot: dot && box(dot), rail: seen(".rail").map(box)[0], page: seen(".head-panel, .overview-panel .card").map(box) };
    });
    ok(!at.rail || at.page.every(b => b.l >= at.rail.r || b.r <= at.rail.l), `${name}: the sidebar covers nothing`, JSON.stringify([at.rail, at.page[0]]));
    ok(at.picture === 1, `${name}: the skyline is drawn`, String(at.picture));
    ok(at.rows.join() === "4" || at.rows.join() === "2,2", `${name}: the four figures stand four abreast or two by two`, at.rows.join());
    const { word: w, dot: d } = at;
    ok(w && d && (d.r < w.l || d.l > w.r || d.b < w.t || d.t > w.b), `${name}: the sun's path keeps clear of the words`, JSON.stringify([w, d]));
    ok(at.head.every(b => b.t >= inset.top && b.l >= inset.left && b.r <= at.w - inset.right), `${name}: the heading is clear of the notch`, JSON.stringify(at.head));
    ok(at.nav.every(b => b.b <= at.h && b.l >= inset.left && b.r <= at.w - inset.right), `${name}: and so is the bottom bar`, JSON.stringify(at.nav));
    const light = await lightness(p, ".rail-viewer select");
    ok(light === null || light < .45, `${name}: whose record it is can be read in the sidebar`, `lightness ${light}`);

    // The one thing the app is for.
    await p.click(at.nav.length ? "#bnClockBtn" : "#qcClockBtn");
    let mine = [];
    for(let i = 0; i < 40 && !mine.length; i++){ await settle(p, 150); mine = h.backend.state.entries.filter(e => e.user_id === me.id && e.date === today && e.clock_in); }
    ok(mine.length === 1 && !mine[0].clock_out, `${name}: clocking in is saved`, JSON.stringify(mine));
    for(let i = 0; i < 40 && await p.evaluate(() => !!document.querySelector(".punch-flood")); i++) await settle(p, 150);
    const after = await p.evaluate(() => document.querySelector(".quick-clock").innerText.replace(/\s+/g, " "));
    ok(/Clock Out|Leave at|In since|تسجيل الانصراف/i.test(after), `${name}: and the page says so`, after);
    const errors = h.errors.filter(e => !/404/.test(e));
    ok(!errors.length, `${name}: no script errors`, errors.slice(0, 3).join("\n     "));
  } finally { await h.close(); }
}

// What a phone reads before it offers to install the app.
function manifest(){
  const m = JSON.parse(fs.readFileSync(path.join(ROOT, "manifest.json"), "utf8"));
  const there = u => fs.existsSync(path.join(ROOT, u.replace(/[?#].*$/, "")));
  ok(m.name && m.short_name && m.display === "standalone" && there(m.start_url), "the manifest names the app and opens it in a window of its own", JSON.stringify([m.name, m.display, m.start_url]));
  const size = f => { const b = fs.readFileSync(path.join(ROOT, f)); return b.readUInt32BE(16) + "x" + b.readUInt32BE(20); };
  const icons = m.icons.concat(...(m.shortcuts || []).map(s => s.icons || []));
  ok(icons.every(i => there(i.src) && size(i.src) === i.sizes), "every icon in it exists at the size it claims", icons.map(i => i.src).join(", "));
  ok(["192x192", "512x512"].every(s => ["any", "maskable"].every(k => m.icons.some(i => i.sizes === s && i.purpose === k))), "with the sizes and shapes an install needs");
  ok((m.shortcuts || []).every(s => there(s.url)), "and its shortcuts open the app");
  const html = fs.readFileSync(path.join(ROOT, "index.html"), "utf8");
  ok(/rel="manifest"/.test(html) && /rel="apple-touch-icon"/.test(html) && /viewport-fit=cover/.test(html) && /name="theme-color"/.test(html), "the page points to it, and has what an iPhone reads instead");
}

(async () => {
  manifest();
  const missing = {};
  for(const engine of ["chromium", "firefox", "webkit"]){
    try { await (await playwright[engine].launch()).close(); }
    catch(e){
      missing[engine] = true;
      if(process.env.CI) ok(false, `${engine} starts`, String(e).split("\n")[0]);
      else console.log(`  everywhere  SKIPPED ${engine} — it cannot start here. In tests/: npx playwright install ${engine}`);
    }
  }
  for(const [name, o] of PLACES){
    if(missing[o.engine || "chromium"]) continue;
    try { await visit(name, o); }
    catch(e){ ok(false, `${name}: gets through the visit`, String(e).split("\n").slice(0, 3).join(" ")); }
  }
  console.log(`  everywhere  pass ${pass}   fail ${fail}`);
  if(fail){ failures.forEach(f => console.log("  FAIL " + f)); process.exit(1); }
})().catch(e => { console.error(e); process.exit(1); });
