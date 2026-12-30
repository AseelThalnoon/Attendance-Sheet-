// The sky over the Overview (2026-12-29): the heading, the clock and today on
// one picture of the city, lit for the hour.
//
// The words are the part that has to be right. They stand on a photograph, so
// their contrast is measured from the pixels actually behind them, at every
// hour and width; they say something different on a phone, on a computer and
// over somebody else's record; and they must still be there when no picture
// ever arrives. The rest is what the movement could spoil: a button that waits
// for it, something left behind by it, or any of it for a person who asked for
// less motion. There are two places to choose from, Riyadh and Jeddah
// (2026-12-30), and all of that holds for both.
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

const people = D.roster(3).map((p, i) => Object.assign({}, p, { full_name: ["Rana Haddad", "Omar Aziz", "Lina Saleh"][i], role: i ? "employee" : "admin" }));
const me = people[0], omar = people[1];
const everyDay = Object.assign({}, D.SETTINGS, { workDays: [0, 1, 2, 3, 4, 5, 6] });
const today = D.dateStr(new Date());
const row = (id, who, date, cin, cout) => ({ id, user_id: who.id, date, type: "regular", clock_in: cin, clock_out: cout, note: "", updated_at: "2026-01-01T00:00:00Z" });
const before = () => { const d = new Date(); d.setDate(d.getDate() - 1); return D.dateStr(d); };
const OPEN = [row("t", me, today, "07:30:00", null), row("o", omar, today, "08:00:00", null), row("y", me, before(), "07:30:00", "15:30:00")];
const DONE = [row("t", me, today, "07:30:00", "16:00:00"), row("y", me, before(), "07:30:00", "15:30:00")];
const NONE = [row("y", me, before(), "07:30:00", "15:30:00")];
const seed = entries => ({ profiles: people, entries: entries.map(e => Object.assign({}, e)), user_settings: people.map(p => ({ user_id: p.id, settings: everyDay })) });

// A device that has chosen its view.
const from = place => ({ page }) => page.addInitScript(p => { if(!localStorage.getItem("attendance.appearance")) localStorage.setItem("attendance.appearance", JSON.stringify({ palette: "atrium", mode: "system", sky: p })); }, place);
// The app at a chosen time of today. The clock runs on from there, and the
// pretend sign-in is made to last, or the app would spend the test renewing it.
const at = (time, opts) => boot(Object.assign({ meId: me.id }, opts, {
  beforeLoad: async ctx => {
    await ctx.page.addInitScript(time => {
      for(const k of Object.keys(localStorage)){
        try { const o = JSON.parse(localStorage.getItem(k)); if(o && o.expires_at){ o.expires_at += 172800; localStorage.setItem(k, JSON.stringify(o)); } } catch(e){}
      }
      const Real = Date, [h, m] = time.split(":").map(Number), off = new Real(new Real().setHours(h, m, 5, 0)) - Real.now();
      window.Date = class extends Real {
        constructor(...a){ if(a.length) super(...a); else super(Real.now() + off); }
        static now(){ return Real.now() + off; }
      };
    }, time);
    if(opts.beforeLoad) await opts.beforeLoad(ctx);
  }
}));
const read = page => page.evaluate(() => {
  const txt = id => document.getElementById(id).textContent, seen = el => !!el.getClientRects().length;
  return { hello: txt("headGreeting"), label: txt("skyLabel"), value: txt("liveClock"), sub: txt("skySub"), beside: seen(document.getElementById("qcNow")) ? txt("skyNow") : "", start: txt("skyStart"), end: txt("skyEnd"),
    ends: seen(document.getElementById("skyStart")), date: txt("liveDate"), dateSeen: seen(document.getElementById("liveDate")),
    actions: seen(document.querySelector(".quick-clock-actions")), hour: document.documentElement.getAttribute("data-hour") };
});

// Three seconds of a clock: what it said, how wide it was, and where the small
// one stands against the words. Watched inside the page, so none is missed.
const ticks = (page, sel) => page.evaluate(sel => new Promise(done => {
  const n = document.querySelector(sel), said = [], widths = new Set();
  new MutationObserver(() => { said.push(n.textContent); widths.add(Math.round(n.getBoundingClientRect().width * 10) / 10); }).observe(n, { childList: true, characterData: true, subtree: true });
  setTimeout(() => {
    const box = s => document.querySelector(s).getBoundingClientRect(), w = box(".quick-clock-time"), c = box(".qc-now"), v = box("#liveClock"), s = box("#skySub");
    done({ said, widths: [...widths], clear: c.right <= w.left, shown: c.left >= 0 && v.right <= innerWidth, level: c.width > 0 && c.bottom > v.top && c.bottom <= s.top + 1 });
  }, 4300);
}), sel);

// The lowest contrast behind an element's text: hide the words, photograph
// what is under them, and set each pixel against the colour the words have.
// The worst one pixel in fifty is let go: a palm leaf, a lane marking.
async function contrast(page, selectors){
  const boxes = await page.evaluate(selectors => {
    const out = [];
    for(const s of selectors) for(const el of document.querySelectorAll(s)){
      if(!el.getClientRects().length || !el.textContent.trim()) continue;
      const range = document.createRange(); range.selectNodeContents(el);
      const b = range.getBoundingClientRect(), cs = getComputedStyle(el);
      out.push({ s, x: b.left, y: b.top, width: b.width, height: b.height, color: cs.color, big: parseFloat(cs.fontSize) >= 18.66 && Number(cs.fontWeight) >= 700 });
    }
    const st = document.createElement("style"); st.id = "blank";
    st.textContent = selectors.map(s => s + "," + s + " *").join(",") + "{color:transparent !important}";
    document.head.appendChild(st);
    return out;
  }, selectors);
  const out = [];
  for(const b of boxes){
    const png = (await page.screenshot({ clip: { x: b.x, y: b.y, width: b.width, height: b.height }, scale: "css" })).toString("base64");
    const ratio = await page.evaluate(async ([png, color]) => {
      const img = new Image(); img.src = "data:image/png;base64," + png; await img.decode();
      const c = document.createElement("canvas"); c.width = img.width; c.height = img.height;
      const g = c.getContext("2d"); g.drawImage(img, 0, 0);
      const d = g.getImageData(0, 0, c.width, c.height).data, [r, gr, b, a = 1] = color.match(/[\d.]+/g).map(Number);
      const lum = p => { const f = p.map(v => { v /= 255; return v <= .03928 ? v / 12.92 : Math.pow((v + .055) / 1.055, 2.4); }); return .2126 * f[0] + .7152 * f[1] + .0722 * f[2]; };
      const all = [];
      for(let i = 0; i < d.length; i += 4){
        const under = [d[i], d[i + 1], d[i + 2]], over = [r, gr, b].map((v, k) => v * a + under[k] * (1 - a));
        const L = [lum(under), lum(over)].sort((x, y) => y - x);
        all.push((L[0] + .05) / (L[1] + .05));
      }
      all.sort((x, y) => x - y);
      return all[Math.floor(all.length * .02)];
    }, [png, b.color]);
    out.push({ s: b.s, big: b.big, ratio });
  }
  await page.evaluate(() => document.getElementById("blank").remove());
  return out;
}

(async () => {
  const { words, PARTS, SCENE_IDS, pictureName } = await import(pathToFileURL(path.join(ROOT, "src", "sky.js")).href);

  // ---- The pictures ---------------------------------------------------------------
  {
    const wanted = SCENE_IDS.flatMap(s => PARTS.flatMap(p => ["wide", "tall"].map(k => "scene/" + pictureName(s, k, p) + ".webp")))
      .concat(fs.readFileSync(path.join(ROOT, "index.html"), "utf8").match(/scene\/(view-[\w-]+|boat)\.webp/g))
      .concat(PARTS.slice(0, 3).map(p => "scene/cloud-" + p + ".webp")).sort();
    const there = fs.readdirSync(path.join(ROOT, "scene")).map(f => "scene/" + f).sort();
    ok(JSON.stringify(there) === JSON.stringify(wanted), "every hour of each place has its two pictures, and nothing else is in the folder", there.join(" "));
    const heavy = there.map(f => [f, fs.statSync(path.join(ROOT, f)).size]).filter(f => f[1] > 170 * 1024);
    ok(!heavy.length, "none of them is over 170KB", heavy.join(" "));
  }

  // ---- What it says ------------------------------------------------------------------
  {
    const day = o => words(Object.assign({ own: true, phone: false, tight: false, loaded: true, state: "open", now: "1:20:45 PM", since: "7:30 AM", out: "", leave: "3:30 PM",
      toGo: "2h 10m", hoursDone: false, share: .7, worked: "", status: "Not clocked in yet" }, o));
    const say = w => [w.label, w.value, w.sub, w.start, w.end, w.now].join(" | ");
    const done = { state: "done", out: "4:00 PM", worked: "8h 30m", leave: "", toGo: "" }, none = { state: "none", since: "", leave: "", toGo: "" };
    const cases = [
      ["computer, clocked in", {}, "Right now | 1:20:45 PM | 2h 10m to go | In 7:30 AM | Leave 3:30 PM | "],
      ["computer, no room for the ends of the path", { tight: true }, "Right now | 1:20:45 PM | Leave at 3:30 PM | In 7:30 AM | Leave 3:30 PM | "],
      ["computer, hours made", { hoursDone: true, toGo: "" }, "Right now | 1:20:45 PM | Your hours are done | In 7:30 AM | Hours done | "],
      ["computer, a day with no target", { leave: "", toGo: "" }, "Right now | 1:20:45 PM | In since 7:30 AM | In 7:30 AM |  | "],
      ["computer, done", done, "Today | 8h 30m | Done for the day | In 7:30 AM | Out 4:00 PM | 1:20:45 PM"],
      ["computer, not in", none, "Right now | 1:20:45 PM | Not clocked in yet |  |  | "],
      ["phone, clocked in", { phone: true }, "Leave at | 3:30 PM | In since 7:30 AM | In 7:30 AM | Leave 3:30 PM | 1:20:45 PM"],
      ["phone, hours made", { phone: true, hoursDone: true }, "Leave at | 3:30 PM | Hours done · in since 7:30 AM | In 7:30 AM | Hours done | 1:20:45 PM"],
      ["phone, a day with no target", { phone: true, leave: "", toGo: "" }, "In since | 7:30 AM |  | In 7:30 AM |  | 1:20:45 PM"],
      ["phone, done", Object.assign({ phone: true }, done), "Today | 8h 30m | 7:30 AM to 4:00 PM | In 7:30 AM | Out 4:00 PM | 1:20:45 PM"],
      ["phone, not in", Object.assign({ phone: true }, none), "Right now | 1:20:45 PM | Not clocked in yet |  |  | "],
      ["somebody else, not in", Object.assign({ own: false }, none, { status: "Annual Leave" }), "Today | Annual Leave |  |  |  | "],
      ["nothing loaded: the time, and no claim about the day", Object.assign({}, none, { loaded: false }), "Right now | 1:20:45 PM |  |  |  | "],
      ["somebody else, nothing loaded", Object.assign({}, none, { own: false, loaded: false }), "Today | — |  |  |  | "]
    ];
    for(const [name, o, want] of cases) ok(say(day(o)) === want, name, say(day(o)));
  }

  // ---- A computer, clocked in ---------------------------------------------------------
  {
    const h = await at("13:20", { viewport: { width: 1440, height: 900 }, seed: seed(OPEN) });
    const p = h.page;
    try {
      const w = await read(p);
      ok(w.hello === "Good afternoon, Rana" && w.label === "Right now" && /^1:20:\d\d PM$/.test(w.value) && !w.beside && w.sub === "2h 10m to go", "the greeting, the time and what is left", JSON.stringify(w));
      ok(w.ends && w.start === "In 7:30 AM" && w.end === "Leave 3:30 PM" && w.dateSeen && !/\d{4}/.test(w.date), "the two ends of the day, and the date", JSON.stringify(w));
      const tick = await ticks(p, "#liveClock");
      ok(tick.said.length >= 3 && tick.widths.length === 1, "the time runs second by second, and stands still as it does", JSON.stringify(tick));
      await settle(p, 3000);
      // The sun glides a step a frame, and a busy machine draws few of them.
      const sunAt = () => p.evaluate(() => document.querySelector(".sky-sun").getAttribute("transform"));
      for(let i = 0, was = ""; i < 50 && was !== (was = await sunAt()); i++) await settle(p, 400);
      const s = await p.evaluate(() => {
        const box = q => { const b = document.querySelector(q).getBoundingClientRect(); return [b.left, b.right, b.top, b.bottom]; };
        const sun = document.querySelector(".sky-sun").getAttribute("transform").match(/[\d.]+/g).map(Number), dots = [...document.querySelectorAll(".sky-dot")].map(d => Number(d.getAttribute("cx")));
        return { sky: box(".head-panel"), cards: box(".stats-row"), btn: box("#qcClockBtn"), start: box("#skyStart"), sun, dots,
          seal: !!document.querySelector(".rail .seal").getClientRects().length, land: document.querySelectorAll(".sky-land.is-on").length,
          // The other hours' are fetched four seconds later, however long this page took to get here.
          asked: performance.getEntriesByType("resource").filter(r => /scene\//.test(r.name)).filter((r, i, all) => r.startTime < all[0].startTime + 3500).map(r => r.name.split("/").pop()) };
      });
      ok(Math.abs(s.sky[0] - s.cards[0]) < 1 && Math.abs(s.sky[1] - s.cards[1]) < 1, "it is exactly as wide as the cards", JSON.stringify([s.sky, s.cards]));
      const share = (1 - Math.cos(Math.PI * (350 / 480))) / 2;
      ok(Math.abs((s.sun[0] - s.dots[0]) / (s.dots[1] - s.dots[0]) - share) < .02, "the sun is as far along as the day is", JSON.stringify([s.sun, s.dots, share]));
      ok(s.start[0] > s.btn[1], "its path starts clear of the button", JSON.stringify([s.btn, s.start]));
      ok(!s.seal, "the rail's card steps aside for it");
      ok(s.land === 1, "one picture is showing", String(s.land));
      ok(s.asked.length === 3 && s.asked.every(n => /-day\.webp$/.test(n) || n === "boat.webp"), "and only this hour's, and the boat, were asked for as the app opened", s.asked.join(" "));

      await goTab(p, "log");
      const log = await p.evaluate(() => ({ name: document.getElementById("headTabName").textContent, sky: [".sky", ".quick-clock", ".sky-end", ".head-date"].filter(q => document.querySelector(q).getClientRects().length),
        seal: !!document.querySelector(".rail .seal").getClientRects().length, h: document.querySelector("header.ledger-head").offsetHeight, bg: getComputedStyle(document.querySelector(".head-panel")).backgroundColor }));
      ok(log.name === "Log" && !log.sky.length && log.seal && log.h <= 90 && log.bg === "rgba(0, 0, 0, 0)", "on another tab it is a plain heading again, and the rail's card is back", JSON.stringify(log));
      await goTab(p, "overview");

      // The line about notifications, kept (owner, 2026-12-29).
      const line = await p.evaluate(() => {
        const l = document.getElementById("pushLine"), before = document.querySelector(".head-panel").offsetHeight; l.hidden = false;
        document.getElementById("pushLineText").textContent = "Notifications are off on this computer.";
        const b = l.getBoundingClientRect(), f = document.querySelector(".head-panel").getBoundingClientRect(), s = document.querySelector(".head-sky").getBoundingClientRect();
        const r = { in: b.left >= f.left && b.bottom <= f.bottom + 1 && b.top >= s.bottom - 1, grew: f.height - before, btn: document.getElementById("pushLineBtn").checkVisibility() };
        l.hidden = true; return r;
      });
      ok(line.in && line.grew <= 40 && line.btn, "the line about notifications sits under the view, in the same frame", JSON.stringify(line));

      // Somebody else's record.
      await p.selectOption("#viewerSelect", omar.id);
      await settle(p, 1600);
      const o = await read(p);
      ok(o.hello === "Omar Aziz" && o.label === "Leave at" && o.value === "4:00 PM" && o.sub === "In since 8:00 AM" && !o.beside, "over Omar's record it is headed Omar and tells Omar's day", JSON.stringify(o));
      ok(await p.evaluate(() => document.getElementById("qcClockBtn").disabled), "and the clock button is off");
      ok(h.errors.length === 0, "computer: no script errors", h.errors.join(" | "));
    } finally { await h.close(); }
  }

  // ---- Every hour, every width: the words can be read ------------------------------------
  const TEXT = [".head-title", ".head-date", ".qc-label", ".qc-time", ".quick-clock-time .qc-date", ".qc-now-time", ".sky-end"];
  for(const place of SCENE_IDS) for(const [time, hour, entries] of [["06:20", "dawn", NONE], ["11:00", "day", OPEN], ["17:20", "sunset", DONE], ["21:00", "night", DONE], ["14:00", "sunset", [row("t", me, today, "05:30:00", "13:45:00")]]]){
    for(const [name, viewport, lang] of [["1440", { width: 1440, height: 900 }], ["1000", { width: 1000, height: 800 }], ["phone", PHONE, "ar"], ["phone, on its side", { width: 740, height: 360 }]]){
      const h = await at(time, { viewport, seed: seed(entries), beforeLoad: async ctx => { await from(place)(ctx); if(lang) await ctx.page.addInitScript(l => localStorage.setItem("attendance.language", l), lang); } });
      try {
        await h.page.waitForFunction(() => document.querySelector(".sky-land.is-on") && !document.querySelector(".sky-rise"));
        await h.page.addStyleTag({ content: ".sky *, .head-sky *{transition:none !important; animation:none !important;}" });
        await settle(h.page, 300);
        const now = await h.page.evaluate(() => document.documentElement.getAttribute("data-hour"));
        const pic = await h.page.evaluate(() => [...document.querySelectorAll(".sky-land")].map(i => i.src.split("/").pop()).join(" "));
        ok(pic.split(" ").every(n => n.startsWith(place + "-")) && pic.includes("-" + hour + "."), `${place}, ${name}, ${time}: its own picture, and no other place's`, pic);
        ok(now === hour, `${time}: ${hour}${time === "14:00" ? ", because the day is done" : ""}`, now);
        for(const mode of ["light", "dark"]){
          await h.page.evaluate(m => document.documentElement.setAttribute("data-theme", m), mode);
          const got = await contrast(h.page, TEXT), low = got.filter(g => g.ratio < (g.big ? 3 : 4.5));
          ok(got.length >= 4 && !low.length, `${place}, ${name}, ${time}, ${mode}: every word on the sky is legible`, low.map(g => g.s + " " + g.ratio.toFixed(2)).join(", ") || "found " + got.length);
        }
        ok(h.errors.length === 0, `${place}, ${name}, ${time}: no script errors`, h.errors.join(" | "));
      } finally { await h.close(); }
    }
  }

  // ---- A phone ---------------------------------------------------------------------------
  {
    const h = await at("13:20", { viewport: PHONE, seed: seed(OPEN) });
    const p = h.page;
    try {
      const w = await read(p);
      ok(w.label === "Leave at" && w.value === "3:30 PM" && w.sub === "In since 7:30 AM" && !w.ends && !w.dateSeen, "a phone says when you can leave", JSON.stringify(w));
      ok(!w.actions, "and leaves the clock to the round button in the bar");
      const tick = await ticks(p, "#skyNow");
      ok(tick.said.length >= 3 && tick.said.every(t => /^1:2\d:\d\d PM$/.test(t)), "with the time running beside it, second by second", JSON.stringify(tick));
      ok(tick.widths.length === 1, "and standing still as the figures change", JSON.stringify(tick));
      ok(tick.clear && tick.shown && tick.level, "the time now on the left, when to leave on the right, on one line", JSON.stringify(tick));
      const s = await p.evaluate(() => ({ sky: document.querySelector(".head-panel").getBoundingClientRect().toJSON(), cards: document.querySelector(".stats-row").getBoundingClientRect().top,
        // Refresh is a pull on a phone; its button is 1px, for a screen reader.
        small: [...document.querySelectorAll(".head-action")].filter(b => b.getClientRects().length).map(b => b.getBoundingClientRect()).filter(b => b.width > 1 && (b.width < 44 || b.height < 44)).length,
        pic: getComputedStyle(document.querySelector(".head-sky")).getPropertyValue("--tall").trim(), side: document.documentElement.scrollWidth - innerWidth }));
      ok(s.sky.left === 0 && s.sky.top === 0 && Math.abs(s.sky.width - PHONE.width) < 1 && s.pic === "1", "it is the whole top of the screen, with the tall picture", JSON.stringify(s));
      ok(s.cards <= 330, "and the figures start in the top half", s.cards + "px");
      ok(s.small === 0 && s.side <= 0, "the buttons on it keep 44px, and nothing runs off the side", JSON.stringify(s));
      ok(h.errors.length === 0, "phone: no script errors", h.errors.join(" | "));
    } finally { await h.close(); }
  }
  for(const width of [320, 360]){
    // Late, with the hours made: the longest line under the figure.
    const h = await at("22:48", { viewport: { width, height: 640 }, seed: seed([row("t", me, today, "12:40:00", null), row("y", me, before(), "07:30:00", "15:30:00")]) });
    try {
      const s = await h.page.evaluate(() => { const t = document.querySelector(".head-title").getBoundingClientRect(), r = document.querySelector(".head-right").getBoundingClientRect();
        return { clear: t.right <= r.left, side: document.documentElement.scrollWidth - innerWidth, word: document.querySelector(".hello").scrollWidth <= document.querySelector(".head-words").clientWidth + 1 }; });
      const foot = await h.page.evaluate(() => { const b = q => document.querySelector(q).getBoundingClientRect(), r = document.createRange(); r.selectNodeContents(document.getElementById("skySub"));
        const sub = r.getBoundingClientRect(), now = b(".qc-now"), fig = document.createRange(); fig.selectNodeContents(document.getElementById("liveClock")); const f = fig.getBoundingClientRect();
        return { says: document.getElementById("skySub").textContent, one: r.getClientRects().length === 1 && sub.height < 24, in: sub.left >= 15 && sub.right <= innerWidth - 15 && f.right <= innerWidth - 15 && now.left >= 15, apart: now.right <= f.left, under: now.bottom <= sub.top + 1, dot: b(".sky-dot").bottom <= b("#skyLabel").top }; });
      ok(/^Hours done/.test(foot.says) && foot.one && foot.in && foot.apart && foot.under && foot.dot, `${width}px: the figure, the clock and the line under them all fit, clear of the sun's path`, JSON.stringify(foot));
      ok(s.clear && s.side <= 0 && s.word, `${width}px: the greeting and an administrator's four buttons fit side by side`, JSON.stringify(s));
    } finally { await h.close(); }
  }

  // ---- Arabic, read from the right -----------------------------------------------------------
  {
    const h = await at("13:20", { viewport: { width: 1440, height: 900 }, seed: seed(OPEN), beforeLoad: ({ page }) => page.addInitScript(() => localStorage.setItem("attendance.language", "ar")) });
    try {
      await settle(h.page, 600);
      const w = await read(h.page);
      ok(w.hello === "مساء الخير، Rana" && w.label === "الآن" && /^باقي /.test(w.sub) && /^الحضور /.test(w.start) && /^الانصراف /.test(w.end), "Arabic: every line of it", JSON.stringify(w));
      const s = await h.page.evaluate(() => { const c = q => { const b = document.querySelector(q).getBoundingClientRect(); return b.left + b.width / 2; }; const dots = [...document.querySelectorAll(".sky-dot")].map(d => { const b = d.getBoundingClientRect(); return b.left + b.width / 2; });
        const sky = document.querySelector(".head-sky").getBoundingClientRect(); return { time: c("#liveClock"), mid: sky.left + sky.width / 2, start: c("#skyStart"), end: c("#skyEnd"), dots }; });
      ok(s.time > s.mid && s.start > s.end && s.dots[0] > s.dots[1], "Arabic: the words on the right, and the day runs to the left", JSON.stringify(s));
      ok(Math.abs(s.start - s.dots[0]) < 40 && Math.abs(s.end - s.dots[1]) < 60, "Arabic: each end of the path has its own time by it", JSON.stringify(s));
      ok(h.errors.length === 0, "Arabic: no script errors", h.errors.join(" | "));
    } finally { await h.close(); }
  }

  // ---- The first day, and a record that will not load -------------------------------------------
  {
    const h = await at("09:10", { viewport: { width: 1280, height: 800 }, seed: seed([]) });
    try {
      const w = await read(h.page);
      ok(w.sub === "Not clocked in yet" && !w.actions, "first day: the card has the clock button, so the sky has none", JSON.stringify(w));
    } finally { await h.close(); }
  }
  {
    const h = await at("09:10", { viewport: { width: 1280, height: 800 }, seed: seed(OPEN), beforeLoad: ({ backend }) => backend.fail("rest/v1/entries", { status: 500 }, 50) });
    try {
      await settle(h.page, 1500);
      const w = await read(h.page);
      ok(/^9:10:\d\d AM$/.test(w.value) && !w.beside && w.sub === "", "a record that did not load: the time, and no claim that you are not in", JSON.stringify(w));
    } finally { await h.close(); }
  }

  // ---- Choosing the other place ------------------------------------------------------------
  for(const [name, viewport, kind] of [["computer", { width: 1280, height: 800 }, "wide"], ["phone", PHONE, "tall"]]){
    const h = await at("13:20", { viewport, seed: seed(OPEN) });
    const p = h.page;
    const look = () => p.evaluate(() => ({ on: [...document.querySelectorAll(".sky-land.is-on")].map(i => i.src.split("/").pop()).join(" "), scene: document.querySelector(".sky").getAttribute("data-scene"),
      tile: [...document.querySelectorAll('#viewGrid [aria-checked="true"]')].map(b => b.getAttribute("data-view")).join(), stops: document.querySelectorAll('#viewGrid [tabindex="0"]').length,
      saved: JSON.parse(localStorage.getItem("attendance.appearance") || "{}"), root: document.documentElement.getAttribute("data-sky") }));
    const open = async () => { await goTab(p, "settings"); await p.evaluate(() => document.querySelector('[data-console-target="appearance"]').click()); await settle(p, 400); };
    try {
      await p.waitForFunction(() => document.querySelector(".sky-land.is-on"));
      let s = await look();
      ok(s.on === pictureName("jeddah", kind, "day") + ".webp" && s.scene === "jeddah" && s.tile === "jeddah", `${name}: Jeddah until somebody chooses`, JSON.stringify(s));
      await open();
      await p.locator("#viewGrid").scrollIntoViewIfNeeded();
      await p.waitForFunction(() => [...document.querySelectorAll(".view-mini")].every(i => i.complete && i.naturalWidth), null, { timeout: 8000 }).catch(() => {});
      const t = await p.evaluate(() => [...document.querySelectorAll("#viewGrid [data-view]")].map(b => ({ pic: b.querySelector("img").naturalWidth > 0, w: b.offsetWidth, h: b.offsetHeight, in: b.getBoundingClientRect().right <= innerWidth })));
      ok(t.length === 2 && t.every(x => x.pic && x.h >= 44 && x.in), `${name}: Appearance shows both places, each with its picture`, JSON.stringify(t));
      await p.click('#viewGrid [data-view="kafd"]');
      s = await look();
      ok(s.tile === "kafd" && s.stops === 1 && s.saved.sky === "kafd" && s.saved.palette === "atrium" && s.root === "kafd", `${name}: Riyadh is chosen, and kept on this device`, JSON.stringify(s));
      await p.waitForFunction(() => document.querySelector(".sky-land.is-on"), null, { timeout: 8000 }).catch(() => {});
      await goTab(p, "overview");
      s = await look();
      ok(s.on === `kafd-${kind}-day.webp` && s.scene === "kafd", `${name}: and is the view on the way back to the Overview`, JSON.stringify(s));
      await p.waitForFunction(k => ["dawn", "sunset", "night"].every(x => performance.getEntriesByType("resource").some(r => r.name.endsWith(`kafd-${k}-${x}.webp`))), kind, { timeout: 12000 }).catch(() => {});
      ok(await p.evaluate(k => ["dawn", "sunset", "night"].every(x => performance.getEntriesByType("resource").some(r => r.name.endsWith(`kafd-${k}-${x}.webp`))), kind), `${name}: the rest of its day is fetched too`);
      await open();
      await p.click('#paletteGrid [data-palette="slate"]'); await settle(p, 500);
      await p.click('#modeSeg [data-mode="dark"]'); await settle(p, 500);
      s = await look();
      ok(s.saved.sky === "kafd" && s.saved.palette === "slate" && s.saved.mode === "dark", `${name}: a new palette and mode leave the view as it was`, JSON.stringify(s.saved));
      await p.reload();
      await p.waitForFunction(() => document.querySelector(".sky-land.is-on"), null, { timeout: 20000 });
      const asked = await p.evaluate(() => performance.getEntriesByType("resource").map(r => r.name.split("/").pop()).filter(n => /^(kafd|jeddah)-|^boat/.test(n)));
      ok(asked.length && asked.every(n => n.startsWith("kafd-")), `${name}: opened again it is Riyadh from the start, and Jeddah is not fetched`, asked.join(" "));
      await open();
      await p.focus('#viewGrid [data-view="kafd"]'); await p.keyboard.press("ArrowRight");
      s = await look();
      ok(s.tile === "jeddah" && await p.evaluate(() => document.activeElement.getAttribute("data-view")) === "jeddah", `${name}: the arrow keys choose too`, JSON.stringify(s));
      ok(h.errors.length === 0, `${name}, choosing: no script errors`, h.errors.join(" | "));
    } finally { await h.close(); }
  }
  {
    const h = await at("13:20", { viewport: PHONE, seed: seed(OPEN), beforeLoad: from("atlantis") });
    try { ok(await h.page.evaluate(() => document.querySelector(".sky").getAttribute("data-scene")) === "jeddah", "a view this release does not have falls back to Jeddah"); } finally { await h.close(); }
  }

  // ---- No picture ever comes ----------------------------------------------------------------------
  {
    const h = await at("13:20", { viewport: { width: 1280, height: 800 }, seed: seed(OPEN), beforeLoad: ({ page }) => page.route("**/scene/**", r => r.abort()) });
    try {
      await settle(h.page, 1200);
      const s = await h.page.evaluate(() => ({ air: getComputedStyle(document.querySelector(".sky-air.is-day")).opacity, broken: document.querySelectorAll(".sky-land, .sky-rise").length, sun: !!document.querySelector(".sky-sun").getAttribute("transform") }));
      ok(s.air === "1" && !s.broken && s.sun, "without pictures there is still a sky and a sun, and no broken image", JSON.stringify(s));
      const low = (await contrast(h.page, TEXT)).filter(g => g.ratio < (g.big ? 3 : 4.5));
      ok(!low.length, "and the words can still be read", low.map(g => g.s + " " + g.ratio.toFixed(2)).join(", "));
      const odd = h.errors.filter(e => !/ERR_FAILED|Failed to load resource/.test(e));
      ok(!odd.length, "with nothing reported as a fault", odd.join(" | "));
    } finally { await h.close(); }
  }

  // ---- The movement ----------------------------------------------------------------------------------
  // ---- Pictures that arrive once you are elsewhere -------------------------------------
  {
    const h = await at("13:20", { viewport: PHONE, seed: seed(DONE), beforeLoad: ({ page }) => page.route("**/scene/**", async r => {
      await new Promise(f => setTimeout(f, 1500));
      await r.continue().catch(() => {});
    }) });
    const p = h.page;
    try {
      await goTab(p, "log");
      ok(await p.evaluate(() => !document.querySelector(".sky-land.is-on")), "(the pictures are still on their way as the Log opens)");
      await p.waitForFunction(() => document.querySelector(".sky-land.is-on"), null, { timeout: 8000 }).catch(() => {});
      ok(await p.evaluate(() => /-sunset/.test((document.querySelector(".sky-land.is-on") || {}).src || "")), "a picture that arrives while another tab is open is there on the way back");
    } finally { await h.close(); }
  }

  // Signed in afresh once the day is done: midday's picture is asked for before
  // the record is in, then sunset's, and either can come first.
  for(const late of ["day", "sunset"]){
    const h = await at("13:20", { viewport: PHONE, seed: seed(DONE), beforeLoad: ({ page }) => page.route("**/scene/jeddah-*", async r => {
      if(r.request().url().includes("-" + late + ".")) await new Promise(f => setTimeout(f, 1200));
      await r.continue().catch(() => {});
    }) });
    try {
      await h.page.waitForFunction(() => { const all = [...document.querySelectorAll(".sky-lands > img")]; return all.length === 2 && all.every(i => i.complete && i.naturalWidth); }, null, { timeout: 20000 });
      await settle(h.page, 1500);
      const on = await h.page.evaluate(() => [...document.querySelectorAll(".sky-land.is-on")].map(i => i.src.split("/").pop()).join(" "));
      ok(on === pictureName("jeddah", "tall", "sunset") + ".webp", `a day already done ends at sunset when the ${late} picture comes last`, on);
    } finally { await h.close(); }
  }

  // What the opening builds, and whether the metro ran, noted as it happens.
  const watch = ({ page }) => page.addInitScript(() => {
    window.__seen = { rises: 0, trains: [], pieces: 0 };
    const animate = Element.prototype.animate;
    Element.prototype.animate = function(k, o){
      if(this.className === "sky-train") window.__seen.trains.push(k[0].transform < k[1].transform ? "out" : "in"), window.__seen.last = [parseFloat(k[0].transform.slice(11)), parseFloat(k[1].transform.slice(11))];
      if(this.classList.contains("stat-card")) window.__seen.pieces++;
      return animate.call(this, k, o);
    };
    document.addEventListener("DOMContentLoaded", () => new MutationObserver(l => l.forEach(m => m.addedNodes.forEach(n => { if(n.className === "sky-rise") window.__seen.rises++; })))
      .observe(document.body, { childList: true, subtree: true }));
  });
  {
    const h = await at("08:10", { viewport: { width: 1280, height: 800 }, seed: seed(NONE), beforeLoad: async ctx => { await from("kafd")(ctx); await watch(ctx); } });
    const p = h.page;
    try {
      await p.waitForFunction(() => window.__seen.rises === 1);
      // Pressed while the towers are still coming up.
      await p.click("#qcClockBtn");
      await settle(p, 700);
      const mine = h.backend.state.entries.filter(e => e.user_id === me.id && e.date === today);
      ok(mine.length === 1 && !!mine[0].clock_in, "the clock button works while the towers rise", JSON.stringify(mine));
      await p.waitForFunction(() => !document.querySelector(".sky-rise, .punch-flood"), null, { timeout: 8000 });
      await settle(p, 400);
      const s = await p.evaluate(() => Object.assign({ left: [...document.querySelectorAll(".sky-land")].filter(i => i.style.clipPath || i.style.transition).length }, window.__seen));
      ok(s.rises === 1 && s.left === 0 && s.pieces === 4, "the opening plays once and leaves nothing behind", JSON.stringify(s));
      ok(s.last && s.last[0] > s.last[1], "clocking in brings the metro into the station", JSON.stringify(s));
      const w = await read(p);
      ok(w.sub === "8h to go" || w.sub === "7h 59m to go", "and the sky answers with the day ahead", JSON.stringify(w));
      await p.click("#qcClockBtn");
      await p.waitForSelector(".punch-flood"); await p.waitForFunction(() => !document.querySelector(".punch-flood"), null, { timeout: 8000 });
      await settle(p, 300);
      const o = await p.evaluate(() => Object.assign({ hour: document.documentElement.getAttribute("data-hour") }, window.__seen));
      ok(o.hour === "sunset" && o.last[0] < o.last[1], "clocking out sets the sun, and the metro leaves with you", JSON.stringify(o));
      const shut = await p.evaluate(async () => { const b = document.getElementById("railFold"); b.click(); b.click(); b.click(); await new Promise(r => setTimeout(r, 900));
        return { folded: document.documentElement.getAttribute("data-rail"), kept: localStorage.getItem("attendance.rail"), hush: document.documentElement.hasAttribute("data-hush"), name: b.getAttribute("aria-label"), seen: getComputedStyle(document.querySelector(".rail-item")).opacity }; });
      ok(shut.folded === "folded" && shut.kept === "folded" && !shut.hush && shut.name === "Expand Menu" && shut.seen === "1", "the rail pressed three times in a hurry ends folded, and sharp", JSON.stringify(shut));
      ok(h.errors.length === 0, "movement: no script errors", h.errors.join(" | "));
    } finally { await h.close(); }
  }
  {
    const h = await at("08:10", { viewport: PHONE, seed: seed(NONE), beforeLoad: async ctx => { await from("jeddah")(ctx); await watch(ctx); } });
    const p = h.page;
    try {
      await p.waitForFunction(() => window.__seen.rises === 1);
      await p.waitForFunction(() => !document.querySelector(".sky-rise"), null, { timeout: 8000 });
      const up = await p.evaluate(() => Object.assign({ left: [...document.querySelectorAll(".sky-land")].filter(i => i.style.clipPath || i.style.transition || getComputedStyle(i).opacity !== "1").length }, window.__seen));
      ok(up.rises === 1 && up.left === 0 && up.last[0] < up.last[1], "Jeddah opens the same way, with a boat setting out", JSON.stringify(up));
      await p.click("#bnClockBtn");
      await p.waitForFunction(() => window.__seen.trains.length === 2, null, { timeout: 8000 });
      const home = await p.evaluate(() => ({ last: window.__seen.last, faces: getComputedStyle(document.querySelector(".sky-train")).transform }));
      ok(home.last[0] > home.last[1] && /^matrix\(-(1|0\.99)/.test(home.faces), "and clocking in brings it home, facing the way it sails", JSON.stringify(home));
      ok(h.errors.length === 0, "Jeddah: no script errors", h.errors.join(" | "));
    } finally { await h.close(); }
  }
  {
    const h = await at("08:10", { viewport: { width: 1280, height: 800 }, seed: seed(NONE), beforeLoad: async ctx => { await ctx.page.emulateMedia({ reducedMotion: "reduce" }); await watch(ctx); } });
    const p = h.page;
    try {
      await settle(p, 900);
      await goTab(p, "log"); await goTab(p, "overview");
      await p.click("#qcClockBtn");
      await settle(p, 900);
      const s = await p.evaluate(() => { document.getElementById("railFold").click(); return Object.assign({ hush: document.documentElement.hasAttribute("data-hush"), folded: document.documentElement.getAttribute("data-rail"), pic: document.querySelectorAll(".sky-land.is-on").length, drift: document.querySelector(".sky-cloud").getAnimations().length }, window.__seen); });
      ok(!s.rises && !s.trains.length && !s.pieces && !s.drift && !s.hush && s.folded === "folded", "less motion: none of it moves", JSON.stringify(s));
      const w = await read(p);
      ok(s.pic === 1 && /to go$/.test(w.sub), "and all of it is there", JSON.stringify([s.pic, w.sub]));
    } finally { await h.close(); }
  }

  console.log(`sky: ${pass} passed, ${fail} failed`);
  if(fail){ failures.forEach(f => console.log("  ✗ " + f)); process.exit(1); }
})().catch(e => { console.error(e); process.exit(1); });
