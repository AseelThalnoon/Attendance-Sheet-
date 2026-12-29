// The glass sidebar (2026-12-29, owner: "I really like the glass sidebar").
//
// Three small things the stylesheet cannot do for itself: which part of the
// day it is, which the light behind the rail follows; whether this device
// keeps the rail folded to its icons; and how much of today's hours are done,
// which the ring round the phone's clock button draws.
//
// theme-boot.js sets the first two before the first paint, from the same key
// and the same hours, so the rail does not change width or colour as the app
// opens. tests/regression/sidebar.js holds the two files to one answer.
import { safeSet } from "./storage.js";

export var FOLD_KEY = "attendance.rail";
var root = typeof document === "undefined" ? null : document.documentElement;

// The part of the day an hour (0-23) falls in.
export function partOfDay(hour){
  if(hour < 5 || hour >= 19) return "night";
  if(hour < 8) return "dawn";
  return hour < 16 ? "day" : "sunset";
}

// Asked every second by the live clock; written only when it changes. Once the
// day's work is done the light turns to sunset, whatever hour that came at: the
// sky over the Overview (src/sky.js) reads the same mark.
export function keepHour(date, done){
  var part = partOfDay(date.getHours());
  if(done && part !== "night") part = "sunset";
  if(root.getAttribute("data-hour") !== part) root.setAttribute("data-hour", part);
}

export function isFolded(){ return root.getAttribute("data-rail") === "folded"; }

// The round button on the rail's edge. Its name says what pressing it does.
//
// What is on the glass blurs away, the glass stretches, and it all sharpens
// back in its new shape (data-hush in index.html), so nothing is ever seen
// being squeezed: about half a second in all. The choice itself is made and
// kept at the press, whatever the drawing is doing.
export function foldControl(btn, onChange){
  if(!btn) return;
  var fold = isFolded(), timer = 0;
  document.querySelectorAll(".rail-viewer, .rail-item, .rail-night, .rail-user").forEach(function(el, i){ el.style.setProperty("--i", i); });
  function name(){ btn.setAttribute("aria-label", fold ? "Expand Menu" : "Collapse Menu"); }
  function draw(){
    if(fold) root.setAttribute("data-rail", "folded");
    else root.removeAttribute("data-rail");
    if(onChange) onChange();
  }
  name();
  btn.addEventListener("click", function(){
    fold = !fold;
    // A device that will not store it still folds for this visit.
    safeSet(FOLD_KEY, fold ? "folded" : "open");
    name();
    clearTimeout(timer);
    if(window.matchMedia && matchMedia("(prefers-reduced-motion: reduce)").matches){ draw(); return; }
    root.setAttribute("data-hush", "");
    timer = setTimeout(function(){
      draw();
      timer = setTimeout(function(){ root.removeAttribute("data-hush"); }, 110);
    }, 100);
  });
}

// How much of the day's hours are done, 0 to 1. Not a figure of its own: the
// Overview says "Leave at"; this is the same fact at a glance.
export function drawRing(ring, share){
  if(!ring) return;
  var left = String(100 - Math.round(Math.max(0, Math.min(1, share)) * 100));
  if(ring.getAttribute("data-left") === left) return;
  ring.setAttribute("data-left", left);
  ring.style.strokeDashoffset = left;
}
