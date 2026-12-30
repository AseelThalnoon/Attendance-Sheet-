// The sky over the Overview (2026-12-29, owner: "Do it", to a preview): a
// view of Riyadh's financial district across the highway, or of Jeddah across
// its lagoon (2026-12-30; each person picks in Settings > Appearance), lit for
// dawn, day, sunset or night. The sun travels behind the towers from the
// minute you clocked in to the minute you can leave, and is down once you have
// left.
//
// The pictures (scene/) were made for this app, each place one 3D scene lit
// four ways: shapes of buildings, no signs and no logos. Only the buildings and
// the ground are a picture. The sky behind them is a gradient, the sun and its path are drawn
// here, and the words are the page's own text, so all of it still reads before
// a picture arrives or if one never does.
//
// index.html holds the look ("The sky" in the stylesheet). This file places
// what the stylesheet cannot: the sun, the ends of its path, and the moves.
// Nothing here is spoken; every fact it draws is also in the words beside it.
import { t } from "./i18n.js";

export var PARTS = ["dawn", "day", "sunset", "night"];
var DIR = "scene/";
var SOFT = "cubic-bezier(.22,1,.36,1)";
// The places. pics: what its pictures' names begin with; a picture that changes
// needs a new name, since devices keep the ones they have (sw.js). cuts: where one building ends and the next begins, as shares of
// a picture's width; the opening raises one slot at a time. ground: how far
// down the picture they stand. line: where what moves sets off from, the metro
// at its station in Riyadh and a boat on the water in Jeddah.
var SCENES = {
  kafd: {
    pics: "kafd",
    cuts: { wide: [.3, .42, .5, .538, .571, .596, .62, .632, .662, .701, .729, .746, .776, .787, .816, .858, .899, .949, 1],
            tall: [0, .11, .22, .285, .345, .39, .413, .472, .55, .63, .692, .722, .78, .812, .865, .9, 1] },
    ground: { wide: .872, tall: .652 }, line: { wide: .665, tall: .47 } },
  jeddah: {
    pics: "jeddah-v2",
    cuts: { wide: [.3, .356, .392, .439, .479, .525, .564, .61, .643, .678, .712, .764, .862, .925, 1],
            tall: [0, .045, .125, .204, .281, .353, .418, .482, .583, .757, .876, 1] },
    ground: { wide: .868, tall: .694 }, line: { wide: .6, tall: -.12 }, water: true }
};
export var SCENE_IDS = Object.keys(SCENES);
var place = "jeddah", lastShape = "";
export function pictureName(id, kind, p){ return SCENES[id].pics + "-" + kind + "-" + p; }

// ---------- What it says ----------
// day: { own, phone, tight, loaded, state: "none"|"open"|"done", now, since, out,
//        leave, toGo, hoursDone, worked, status }, times already written out;
//        now has its seconds.
// On a computer the sky is a clock and says how long is left, with the time
// you can leave at the end of the sun's path; where there is no room for that,
// the words say it instead. On a phone, and over somebody else's record, it is
// the day at a glance. Where the large figure is something other than the
// time, w.now is the running clock that stands beside it (owner, 2026-12-30:
// people missed the seconds). Not over somebody else's record.
export function words(day){
  var w = { label: t("Right now"), value: day.now, sub: "", start: "", end: "", now: "" };
  if(!day.loaded){
    if(!day.own) w.label = t("Today"), w.value = "—";
    return w;
  }
  var glance = day.phone || !day.own;
  if(day.state === "open"){
    w.start = t("In {t}", { t: day.since });
    w.end = day.hoursDone ? t("Hours done") : day.leave ? t("Leave {t}", { t: day.leave }) : "";
    var since = t("In since {t}", { t: day.since });
    if(glance){
      w.label = day.leave ? t("Leave at") : t("In since");
      w.value = day.leave || day.since;
      w.sub = !day.leave ? "" : day.hoursDone ? t("Hours done · in since {t}", { t: day.since }) : since;
    } else {
      w.sub = day.hoursDone ? t("Your hours are done") : day.tight && day.leave ? t("Leave at {t}", { t: day.leave }) : day.toGo ? t("{t} to go", { t: day.toGo }) : since;
    }
  } else if(day.state === "done"){
    w.start = t("In {t}", { t: day.since });
    w.end = t("Out {t}", { t: day.out });
    w.label = t("Today");
    w.value = day.worked;
    w.sub = glance ? t("{t} to {t2}", { t: day.since, t2: day.out }) : t("Done for the day");
  } else if(day.own){
    w.sub = day.status;
  } else {
    w.label = t("Today");
    w.value = day.status;
  }
  if(day.own && w.value !== day.now) w.now = day.now;
  return w;
}

// ---------- The scene ----------
var panel = null, sky = null, lands = null, rail = null, el = {};
var made = {}, shown = null, wanted = null, box = null, opening = 0;
var tight = false, geo = null, sun = null, share = 0, want = 0, state = "none", frame = 0;

function still(){ return !!(window.matchMedia && matchMedia("(prefers-reduced-motion: reduce)").matches); }
// No room at the ends of the sun's path for "In 7:30" and "Leave 3:30".
export function isTight(){ return tight; }
function rtl(){ return document.documentElement.dir === "rtl"; }
function part(){ return document.documentElement.getAttribute("data-hour") || "day"; }
// Which of the two pictures fits is the stylesheet's decision: it knows the
// panel's width and the window's height together.
function shape(){ return getComputedStyle(panel).getPropertyValue("--tall").trim() === "1" ? "tall" : "wide"; }
function visible(){ return !!(sky && sky.clientWidth); }

export function mountSky(head){
  panel = head;
  sky = head && head.querySelector(".sky");
  if(!sky) return;
  sky.setAttribute("data-scene", place);
  var seed = 5, stars = "";
  function rnd(){ return (seed = seed * 16807 % 2147483647) / 2147483647; }
  for(var i = 0; i < 60; i++) stars += '<circle class="sky-star" cx="' + (rnd() * 100).toFixed(2) + '%" cy="' + (4 + rnd() * 48).toFixed(2) + '%" r="' + (.35 + rnd() * .55).toFixed(2) + '"/>';
  sky.innerHTML = PARTS.map(function(p){ return '<i class="sky-air is-' + p + '"></i>'; }).join("") +
    '<div class="sky-clouds"></div>' +
    '<svg class="sky-draw is-far"><defs><radialGradient id="skyGlow"><stop class="g0" offset="0"/><stop class="g1" offset=".12"/><stop class="g2" offset=".42"/><stop class="g3" offset="1"/></radialGradient></defs>' +
    '<g>' + stars + '</g><path class="sky-path"/><path class="sky-path is-done"/>' +
    '<g class="sky-sun"><circle r="120" fill="url(#skyGlow)"/><circle class="sky-disc" r="13"/><path class="sky-moon" d="M0-9A9 9 0 0 1 0 9 10.5 10.5 0 0 0 0-9z" transform="rotate(-28)"/></g></svg>' +
    '<div class="sky-lands"><div class="sky-line"><b class="sky-train"></b></div></div><div class="sky-veil"></div>' +
    '<svg class="sky-draw"><circle class="sky-dot" r="3.5"/><circle class="sky-dot" r="3.5"/></svg>';
  lands = sky.querySelector(".sky-lands");
  rail = sky.querySelector(".sky-train");
  el = { all: sky.querySelector(".sky-path"), done: sky.querySelector(".sky-path.is-done"), sun: sky.querySelector(".sky-sun"),
         dots: sky.querySelectorAll(".sky-dot"), clouds: sky.querySelector(".sky-clouds"), ends: head.querySelectorAll(".sky-end") };
  // The words and the button too: the path starts clear of them, and they
  // change size with what they say.
  if(window.ResizeObserver){
    var watch = new ResizeObserver(function(){ layout(); });
    [head, head.querySelector(".quick-clock-time"), head.querySelector(".qc-now"), head.querySelector(".quick-clock-actions")].forEach(function(n){ if(n) watch.observe(n); });
  } else window.addEventListener("resize", layout);
  layout();
}

function url(name){ return DIR + name + ".webp"; }
function picture(name, cls, into){
  if(made[name]) return made[name];
  var img = new Image();
  img.alt = ""; img.className = cls; img.decoding = "async"; img.src = url(name);
  img.__ready = (img.decode ? img.decode() : new Promise(function(done, fail){ img.onload = done; img.onerror = fail; }));
  // A picture that did not come is asked for again the next time it is wanted.
  img.__ready.catch(function(){ if(made[name] === img){ delete made[name]; img.remove(); } });
  into.insertBefore(img, into === lands ? rail.parentNode : null);   // the metro runs in front
  return (made[name] = img);
}

// The picture for this part of the day, faded in over the one before it once
// it is ready, so there is never a gap between two.
function show(){
  if(!geo) return null;
  var p = part(), img = picture(pictureName(place, lastShape, p), "sky-land", lands);
  if(p !== "night"){
    var c = picture("cloud-" + p, "sky-cloud", el.clouds);
    c.setAttribute("data-part", p);
  }
  return bring(img);
}
function bring(img){
  wanted = img;
  // It may come while another tab is open, and is then there on the way back.
  if(img !== shown) img.__ready.then(function(){
    if(img === shown || img !== wanted) return;
    // The hour, or the shape of the window, changed while the towers rose.
    if(box){ opening = 0; endRise(); }
    if(shown) shown.classList.remove("is-on");
    shown = img;
    img.classList.add("is-on");
  }, function(){});
  return img;
}

// The other place. It is chosen in Settings, where there is no sky on the
// page: the old view goes at once and the new one is asked for, so that it is
// the one there on the way back.
export function setScene(name){
  if(!SCENES[name] || name === place) return;
  place = name;
  if(!sky) return;
  sky.setAttribute("data-scene", name);
  if(rail.getAnimations) rail.getAnimations().forEach(function(x){ x.cancel(); });
  if(box){ opening = 0; endRise(); }
  if(geo && visible()){ show(); return; }
  if(shown) shown.classList.remove("is-on");
  shown = null;
  if(lastShape) bring(picture(pictureName(name, lastShape, part()), "sky-land", lands));
}

// ---------- The sun ----------
function at(share){
  var a = Math.PI * share, x = geo.x0 + (geo.x1 - geo.x0) * (1 - Math.cos(a)) / 2;
  return [x, geo.y - Math.sin(a) * geo.amp];
}
function path(to){
  var d = "";
  for(var i = 0; i <= 60; i++){ var p = at(to * i / 60); d += (i ? "L" : "M") + p[0].toFixed(1) + " " + p[1].toFixed(1); }
  return d;
}
// Where the ends of the path go: clear of the words and the button on a wide
// panel, edge to edge above them on a phone. Measured from the side the page
// is read from; the stylesheet mirrors the whole view for Arabic. Everything
// is read before anything is written: this runs on every frame of the
// sidebar's fold.
function layout(){
  if(!visible()){ geo = null; return; }
  var b = panel.getBoundingClientRect(), w = b.width, h = b.height, flip = rtl(), tall = shape() === "tall";
  function far(sel){
    var n = panel.querySelector(sel), r = n && n.getClientRects().length ? n.getBoundingClientRect() : null;
    return r ? (flip ? b.right - r.left : r.right - b.left) : 0;
  }
  var head = panel.querySelector(".head-inner").getBoundingClientRect().bottom - b.top;
  var y = h * (tall ? .632 : .843), x0 = 34, x1 = w - (tall ? 34 : 40), room = true;
  if(!tall){
    x0 = Math.max(w * .43, far(".quick-clock-time") + 28, far(".qc-now") + 28, far(".quick-clock-actions") + 28);
    if(x1 - x0 < 260){ room = false; x0 = Math.max(34, x1 - 260); }
  }
  if(!geo || geo.w !== w || geo.h !== h) sun = null;
  lastShape = tall ? "tall" : "wide";
  geo = { w: w, h: h, tall: tall, x0: x0, x1: x1, y: y, amp: Math.max(36, tall ? y - head - 12 : y - 38) };
  tight = tall || !room || h - y < 32;
  panel.classList.toggle("is-tight", tight);
  [x0, w - x1].forEach(function(x, i){
    el.ends[i].style.setProperty("--sun-x", x.toFixed(1) + "px");
    el.ends[i].style.setProperty("--sun-y", y.toFixed(1) + "px");
  });
  el.all.setAttribute("d", path(1));
  [0, 1].forEach(function(i){ var p = at(i); el.dots[i].setAttribute("cx", p[0]); el.dots[i].setAttribute("cy", p[1]); });
  show();
  move();
}
// Where the sun is headed: along its path while you are in, just under the
// horizon before and after. At night there is a moon, high and out of the way.
function aim(){
  var p = at(share);
  if(part() === "night") return geo.tall ? [geo.w * .57, geo.y - geo.amp * .9] : [geo.x0 + 24, geo.y * .24];
  return state === "open" ? p : [p[0], p[1] + (state === "done" ? 34 : 6)];
}
function move(){ if(!frame && geo) frame = requestAnimationFrame(glide); }
function glide(){
  frame = 0;
  if(!geo) return;
  var now = still();
  share = now || Math.abs(want - share) < .0015 ? want : share + (want - share) * .09;
  var goal = aim();
  if(!sun || now) sun = goal;
  else { var k = share === want ? .07 : .22; sun = [sun[0] + (goal[0] - sun[0]) * k, sun[1] + (goal[1] - sun[1]) * k]; }
  el.sun.setAttribute("transform", "translate(" + sun[0].toFixed(1) + " " + sun[1].toFixed(1) + ")");
  el.done.setAttribute("d", share > .003 ? path(share) : "");
  if(share !== want || Math.hypot(goal[0] - sun[0], goal[1] - sun[1]) > .4) move();
}
// day.share: how much of today's hours are done, 0 to 1.
export function paintSky(day){
  if(!sky) return;
  var s = day.state, to = s === "done" ? 1 : s === "open" ? Math.max(0, Math.min(1, day.share)) : 0;
  if(s !== state || to !== want){ state = s; want = to; move(); }
  if(sky.getAttribute("data-part") !== part()){ sky.setAttribute("data-part", part()); move(); show(); }
}

// ---------- The moves ----------
function endRise(){
  if(!box) return;
  box.remove();
  box.__img.style.clipPath = box.__img.style.transition = "";
  box = null;
}
// The towers come up from behind the road one after another; after dark their
// windows come on once they are up.
function rise(img){
  endRise();
  var kind = shape(), cuts = SCENES[place].cuts[kind], ground = SCENES[place].ground[kind], w = panel.clientWidth / lands.offsetWidth, seen = kind === "tall" ? [.5 - w / 2, .5 + w / 2] : [1 - w, 1];
  var dark = part() !== "day", n = 0, last = 0, my = opening;
  if(shown && shown !== img) shown.classList.remove("is-on");
  shown = img;
  img.style.transition = "none"; img.classList.add("is-on");
  img.style.clipPath = "inset(" + (ground * 100) + "% 0 0 0)";
  box = document.createElement("div");
  box.className = "sky-rise";
  box.__img = img;
  cuts.slice(1).forEach(function(b, i){
    var a = i ? cuts[i] : 0;
    if(b <= seen[0] || a >= seen[1]) return;
    var slot = document.createElement("div"), tower = new Image(), delay = 120 + n++ * 62;
    slot.style.clipPath = "inset(0 " + ((1 - b) * 100) + "% " + ((1 - ground) * 100) + "% " + (a * 100) + "%)";
    tower.alt = ""; tower.src = img.src;
    slot.appendChild(tower); box.appendChild(slot);
    tower.animate([{ transform: "translateY(" + (ground * 92) + "%)" }, { transform: "none" }], { duration: 1000, delay: delay, easing: "cubic-bezier(.16,1,.3,1)", fill: "backwards" });
    if(dark) tower.animate([{ filter: "brightness(.42)" }, { filter: "brightness(.42)", offset: .55 }, { filter: "none" }], { duration: 1500, delay: delay, fill: "backwards" });
    last = delay + (dark ? 1500 : 1000);
  });
  // The lagoon has the whole view in it: it comes in as the first houses do.
  if(SCENES[place].water) img.animate([{ opacity: 0 }, { opacity: 1 }], { duration: last / 2, easing: "ease-out" });
  lands.insertBefore(box, rail.parentNode);
  setTimeout(function(){
    if(my !== opening) return;
    endRise();
    opening = 0;
    train(false);
  }, last + 60);
}
// Once, as the app opens. The words are there almost at once and the button
// can be pressed throughout; only the scenery takes its time. A picture that
// is slow to come is not waited for: it fades in when it arrives.
var runs = 0;
export function openSky(){
  if(!visible() || still() || document.hidden || !panel.animate) return;
  opening = ++runs;
  var my = opening, began = performance.now();
  share = 0; sun = null;
  layout();   // the page has only just been shown, and nothing has measured it
  [[".head-titles", 0], [".qc-label", 30], [".qc-time", 50], [".quick-clock-actions", 60], [".qc-date", 80]].forEach(function(p){
    var n = panel.querySelector(p[0]);
    if(n) n.animate([{ opacity: 0, transform: "translateY(10px)", filter: "blur(5px)" }, { opacity: 1, transform: "none", filter: "none" }], { duration: 420, delay: p[1], easing: SOFT, fill: "backwards" });
  });
  var img = show();
  function skip(){ if(my === opening) opening = 0; }
  if(!img) return skip();
  img.__ready.then(function(){
    if(my !== opening) return;
    // The record can come in meanwhile and turn the light to sunset: these are
    // then no longer the towers to raise, and the right ones show themselves.
    if(img !== wanted || performance.now() - began > 2500 || !visible()) return skip();
    rise(img);
  }, skip);
}
// The metro: out of the station when the app opens and when you clock out,
// into it when you clock in. In Jeddah a boat sails out and home the same way,
// slower, rocking a little, and turned to face where it is going.
export function train(home){
  if(!visible() || still() || document.hidden || !rail.animate) return;
  var w = lands.offsetWidth, boat = !!SCENES[place].water, a = SCENES[place].line[shape()] * w, b = w * 1.02, steps = boat ? 28 : 1, way = [];
  for(var i = 0; i <= steps; i++){
    var t = i / steps, x = home ? b + (a - b) * t : a + (b - a) * t;
    way.push({ transform: "translateX(" + x.toFixed(1) + "px)" + (boat ? " scaleX(" + (home ? -1 : 1) + ") rotate(" + (1.4 * Math.sin(t * 7 * Math.PI)).toFixed(2) + "deg)" : ""), opacity: 1 });
  }
  rail.getAnimations().forEach(function(m){ m.cancel(); });
  rail.animate(way, { duration: (shape() === "tall" ? 5200 : 6400) * (boat ? 1.9 : 1), easing: boat ? "cubic-bezier(.4,.1,.6,.9)" : home ? "cubic-bezier(.2,.6,.4,1)" : "cubic-bezier(.6,0,.8,.4)" });
}

// The rest of the day's pictures, fetched one at a time once the app is idle,
// so sunset is on the device before you clock out, and the sky is whole
// without a connection. Not on a connection set to save data.
export function warmSky(){
  if(!lastShape || (navigator.connection && navigator.connection.saveData)) return;
  var names = PARTS.map(function(p){ return pictureName(place, lastShape, p); }).concat(PARTS.slice(0, 3).map(function(p){ return "cloud-" + p; }));
  names = names.filter(function(n){ return !made[n]; });
  // As pictures, not with fetch(): Safari logs a fetch cut off by leaving the
  // page as a fault, and then the next one, and the next. One that does not
  // come ends it.
  (function next(){
    if(!names.length) return;
    var img = new Image();
    img.fetchPriority = "low"; img.onload = next; img.src = url(names.shift());
  })();
}
