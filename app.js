// Attendance Ledger — application module.
//
// Extracted from index.html so the page can ship a real Content-Security-Policy:
// an inline module would require script-src 'unsafe-inline', which defeats most
// of the point of having a policy at all. This file runs as written -- there is
// nothing to compile -- and the copy that is published is this file minified by
// tools/build.mjs, at the same path, with the names left as they are.
// The one runtime dependency is vendored (vendor/supabase-js.min.js, pinned to
// 2.118.0) rather than fetched from a third-party CDN on every load. Previously
// a CDN outage, a blocking proxy, or simply opening the installed PWA with no
// connection left a pixel-perfect sign-in screen with no listeners attached and
// no error of any kind — the app looked fine and silently ignored you. Vendoring
// also removes an unpinned, unhashed third-party script that ran with full
// access to the session tokens in localStorage.
//
// Loaded dynamically so that failing to load is a state we can actually report,
// rather than a module that never executes.
function showBootFailure(){
  document.documentElement.removeAttribute("data-opening");
  var warn = document.getElementById("authConfigWarning");
  if(!warn) return;
  warn.textContent = "Couldn't load the application. Check your connection and " +
    "reload the page. If you're offline, this app needs a connection to sign in.";
  warn.style.display = "block";
  var btn = document.getElementById("signInBtn");
  if(btn){ btn.disabled = true; btn.textContent = "Unavailable"; }
  var reg = document.getElementById("registerBtn");
  if(reg){ reg.disabled = true; }
}

// theme-boot.js marks the page when it has been loaded inside another site's
// frame (see that file: the host cannot send the header that would forbid it).
// Nothing is drawn in that case, and nothing should run either -- no session
// restored, no listener attached, no request made on a visitor's behalf from a
// page they cannot see. A throw here ends the module before any of that.
if(document.documentElement.hasAttribute("data-framed")){
  throw new Error("Attendance Ledger does not run inside another page's frame.");
}

// The URL fragment as the page arrived with it, read before the client is
// created: supabase-js strips a sign-up or recovery result from the fragment
// during its own start-up, and reading it first means no library change in
// that timing can take it away from the code further down (see __authHash).
var __arrivalHash = (window.location.hash || "").replace(/^#/, "");
// The query too, for the same reason and one more: whether this page was
// opened by a link that DOES something (a password reset, a confirmation, a
// Clock In shortcut) decides whether it may ever reload itself at launch --
// see appUpdate.launchIsPlain below.
var __arrivalSearch = window.location.search || "";

// ---------- New releases ----------
// The service worker opens the app from its saved copy and keeps a new release
// waiting beside it until a page asks for it (see the head of sw.js). This is
// the asking. A reload is how a page moves onto a new release, so the whole
// question is WHEN: never underneath someone in the middle of something, and
// otherwise as soon as it costs them nothing --
//   * at launch, if the new release was already waiting and nothing has been
//     touched yet;
//   * on coming back to the app after a few minutes away, when nothing is
//     open (the app's own code decides that -- see "appIsIdle");
//   * when they press Refresh, or pull the page down, which is them asking;
//   * on the way out of an account, where the page reloads regardless.
// Until one of those happens the old release carries on working, and a toast
// says a new one is ready.
//
// Declared up here, outside the app's one big function, because the wiring at
// the foot of this file is too: registering a service worker has nothing to do
// with who is signed in. The app reaches in through the two hooks. And above
// the library's import, because the first of those moments is taken before
// anything else starts (see takeWaitingReleaseAtLaunch below).
var UPDATE_RELOAD_KEY = "attendance.updateReloadAt";
var appUpdate = {
  ready: false,          // a newer release is saved and waiting, or already in charge of this older page
  applying: false,
  registration: null,
  touched: false,        // has anyone pressed or typed anything since this page loaded
  lastCheck: 0,
  onReady: null,         // the app's hook: say that an update is ready
  beforeReload: null,    // the app's hook: note where the person was

  // Ask the browser to look for a new sw.js. It does that by itself on every
  // launch; this is for a page that has been open since before the last one.
  check: function(){
    var reg = this.registration;
    if(!reg || typeof reg.update !== "function") return;
    if(Date.now() - this.lastCheck < 30 * 60 * 1000) return;
    this.lastCheck = Date.now();
    try{ reg.update().then(null, function(){}); }catch(e){}
  },

  // Whether this page reloaded itself for an update moments ago. One reload
  // has to be enough: a worker that will not take over must leave an app that
  // still works on the old release, not one that reloads for ever.
  reloadedJustNow: function(){
    try{ return Date.now() - (+(sessionStorage.getItem(UPDATE_RELOAD_KEY) || 0)) < 60000; }
    catch(e){ return true; }   // nowhere to keep the mark, so no automatic reloads at all
  },

  // Whether this launch is an ordinary one, safe to restart before anyone has
  // touched it. Not when the address carried something to act on: supabase-js
  // has already taken a reset or confirmation link's token out of the address
  // by now, so a reload would come back as a plain signed-in session and skip
  // the "choose a new password" step entirely; and a shortcut's punch may be
  // on its way to the server at this very moment.
  launchIsPlain: function(){
    return __arrivalHash === "" && !/[?&]action=/.test(__arrivalSearch);
  },

  // Move this page onto the new release. Ends in a reload.
  apply: function(){
    if(this.applying) return;
    this.applying = true;
    try{ sessionStorage.setItem(UPDATE_RELOAD_KEY, String(Date.now())); }catch(e){}
    if(this.beforeReload){ try{ this.beforeReload(); }catch(e){} }
    var waiting = this.registration && this.registration.waiting;
    if(!waiting){
      // The new worker is already in charge (another tab asked first); the
      // page only has to be loaded again to be served by it.
      window.location.reload();
      return;
    }
    // The reload happens on "controllerchange", once the new worker has
    // actually taken over -- reloading before then would be answered by the
    // old one, from the old copy. The timer is for a browser that never says.
    try{ waiting.postMessage({type: "SKIP_WAITING"}); }catch(e){}
    setTimeout(function(){ window.location.reload(); }, 4000);
  }
};
function markUpdateReady(){
  if(appUpdate.ready) return;
  appUpdate.ready = true;
  if(appUpdate.onReady){ try{ appUpdate.onReady(); }catch(e){} }
}
["pointerdown", "keydown"].forEach(function(type){
  window.addEventListener(type, function(){ appUpdate.touched = true; }, {capture: true, once: true, passive: true});
});

// A release already waiting when the app is opened is taken HERE, before the
// library loads, the session is restored or anything is drawn. It used to be
// taken once the page had loaded: by then the app had drawn, renewed the
// sign-in and sent its first two dozen requests, and then reloaded and did it
// all again -- the live logs show an iPhone booting twice in under a second
// (2026-11-18 19:33 UTC). Now that open costs a blank moment and one reload.
//
// Waits a moment for the new worker to take over, and reloads only once it
// has: a reload before then is answered by the old worker, from the old copy.
// A worker that does not take over in that moment is left to it, and the app
// starts on the release it has; the mark set here stops the check at the foot
// of this file from asking again, so the toast offers the new one instead.
async function takeWaitingReleaseAtLaunch(){
  try{
    var sw = navigator.serviceWorker;
    if(!sw || !sw.controller || !appUpdate.launchIsPlain() || appUpdate.reloadedJustNow()) return false;
    var reg = await Promise.race([sw.getRegistration(),
      new Promise(function(resolve){ setTimeout(resolve, 300); })]);
    var waiting = reg && reg.waiting;
    if(!waiting) return false;
    sessionStorage.setItem(UPDATE_RELOAD_KEY, String(Date.now()));
    var tookOver = new Promise(function(resolve){
      sw.addEventListener("controllerchange", function(){ resolve(true); });
      setTimeout(function(){ resolve(false); }, 1500);
    });
    waiting.postMessage({type: "SKIP_WAITING"});
    if(!(await tookOver)) return false;
    window.location.reload();
    return true;
  }catch(e){ return false; }
}
if(await takeWaitingReleaseAtLaunch()){
  // Nothing more runs on this page: the reload replaces it.
  await new Promise(function(){});
}

let createClient;
try {
  ({ createClient } = await import("./vendor/supabase-js.min.js"));
} catch (err) {
  showBootFailure();
  throw err;
}

// ============================================================================
// SUPABASE CONFIG — fill these in from your project's Settings > API page,
// then run supabase-schema.sql in the SQL Editor before first use.
// ============================================================================
const SUPABASE_URL = "https://lxnfiszrlgddpcbwavfw.supabase.co";
const SUPABASE_ANON_KEY = "sb_publishable_lYQoZGV53IT-ExJ7xd8ZPw_GILZCWBq";

const supabaseConfigured =
  SUPABASE_URL.indexOf("YOUR_SUPABASE") === -1 &&
  SUPABASE_ANON_KEY.indexOf("YOUR_SUPABASE") === -1;

// A request that never answers — a stalled proxy, a dead connection that
// never sends a TCP reset, a backend that accepted the socket and hung — is
// not the same failure as one that answers with an error. Neither the browser
// nor supabase-js times one out on its own: without this, loadDataForViewedUser
// awaited the fetch forever, the loading skeleton stayed up forever, and
// nothing on screen ever told the person to do anything. 20 seconds is long
// enough for a genuinely slow mobile connection to still succeed and short
// enough that "hung" turns into "failed, with a Try Again" instead of an
// indefinite spinner.
const REQUEST_TIMEOUT_MS = 20000;
function fetchWithTimeout(input, init){
  var controller = new AbortController();
  var timer = setTimeout(function(){ controller.abort(); }, REQUEST_TIMEOUT_MS);
  var signal = controller.signal;
  // A caller-supplied signal (there isn't one today, but the option exists on
  // the fetch surface supabase-js calls through) still has to be able to abort
  // this request — just not the reverse.
  if(init && init.signal){
    init.signal.addEventListener("abort", function(){ controller.abort(); });
  }
  return fetch(input, Object.assign({}, init, { signal: signal }))
    .catch(function(err){
      if(controller.signal.aborted){
        var e = new Error("The server took too long to respond.");
        e.code = "TIMEOUT";
        throw e;
      }
      throw err;
    })
    .finally(function(){ clearTimeout(timer); });
}

const supabase = supabaseConfigured
  ? createClient(SUPABASE_URL, SUPABASE_ANON_KEY, {
      global: { fetch: fetchWithTimeout },
      // supabase-js 2.11x retries a failed read up to three times by itself
      // (waiting 1, 2 and 4 seconds) before the app hears of it. The app has
      // its own answer to a failed or hung request -- the 20s timeout above,
      // the "couldn't load" notice with Try Again, the offline punch queue --
      // and the retries only delayed it: offline, the first screen took
      // seconds longer to say anything. Off, so a failure arrives as one.
      db: { retry: false },
      // Passkey sign-in is still marked experimental in supabase-js and has
      // to be opted into here (see "Passkeys" further down).
      auth: { experimental: { passkey: true } }
    })
  : null;

// ============================================================================
// CRASH REPORTING
//
// Everything below this line runs inside one long IIFE, and an exception
// thrown anywhere in it used to be silent: rendering stopped where it threw,
// whatever had already been painted stayed on screen looking finished, and
// the only person who found out was whoever happened to be holding the phone.
// friendlyError() further down covers the failures this app EXPECTS — a
// Postgres code, a dead connection, an expired token. This covers the ones it
// does not.
//
// Two rules shape the whole block. It must not depend on the app working:
// the notice is assembled from bare createElement calls rather than
// showToast(), because the condition it reports is "the app is broken" and a
// helper 1000 lines into the IIFE may be exactly what is broken. And it must
// never throw: an exception raised inside an error handler is the one kind
// nothing else here can catch, so every path is wrapped.
// ============================================================================

// The script tag carries a cache-busting query (index.html: app.js?v=...).
// Reading it back off import.meta.url means a report names the build that
// produced it. The label is the service worker's shell-cache version (sw.js
// CACHE_NAME, "attendance-ledger-shell-<label>") and tests/regression/
// crash-handler.js fails when the two differ, so the bump that ships a release
// also renames the script. It went 67 commits unchanged as "primary-invert-1"
// before that: every report said the same build, and a fresh page could be
// handed a cached script from weeks earlier under an unchanged URL.
const CLIENT_BUILD = (function(){
  try{ return new URL(import.meta.url).searchParams.get("v") || "unversioned"; }
  catch(e){ return "unknown"; }
})();

// A render loop that throws on every frame would otherwise write a row per
// frame. Identical failures are recorded once, and the session is capped.
const CRASH_REPORT_LIMIT = 8;
var crashSeen = Object.create(null);
var crashCount = 0;
var crashNoticeShown = false;

// Browsers raise ResizeObserver's loop notice as a real ErrorEvent. It is
// harmless, it arrives in bursts, and left in it would bury genuine reports
// under itself and put a "something went wrong" banner over a working screen.
function isBenignCrash(msg){
  return /ResizeObserver loop (limit exceeded|completed with undelivered notifications)/i.test(msg);
}

function showCrashNotice(){
  if(crashNoticeShown) return;
  crashNoticeShown = true;
  try{
    var bar = document.createElement("div");
    bar.className = "crash-notice";
    // alert, not status: this interrupts, and a screen reader user staring at
    // a half-rendered tab is exactly who most needs telling.
    bar.setAttribute("role", "alert");

    var msg = document.createElement("p");
    msg.className = "crash-notice-msg";
    msg.textContent = "Something in the app stopped working. What's on screen " +
      "may be incomplete or out of date — reloading usually fixes it.";

    var reload = document.createElement("button");
    reload.type = "button";
    // Borrowing .btn is safe in a way that borrowing showToast() is not: the
    // stylesheet is in index.html and has already loaded, so it cannot be the
    // thing that broke. It also keeps the button on the palette and on the
    // One Module touch floor for free.
    reload.className = "btn small crash-notice-btn";
    reload.textContent = "Reload";
    reload.addEventListener("click", function(){ window.location.reload(); });

    var close = document.createElement("button");
    close.type = "button";
    close.className = "crash-notice-close";
    close.setAttribute("aria-label", "Dismiss");
    close.textContent = "×";
    close.addEventListener("click", function(){ bar.remove(); });

    var actions = document.createElement("div");
    actions.className = "crash-notice-actions";
    actions.appendChild(reload);
    actions.appendChild(close);

    bar.appendChild(msg);
    bar.appendChild(actions);
    (document.body || document.documentElement).appendChild(bar);
  }catch(e){ /* if even this fails there is nothing left to try */ }
}

// Fire-and-forget. A failure to record a failure is not worth a second error:
// no await, no retry, nothing surfaced. user_id is filled in by the database
// (auth.uid()), so a signed-out crash arrives with none. Those were refused
// until 2026-11-08, which left the sign-in and sign-up screens — the first
// thing every new person meets — as the one place a crash went unrecorded.
// supabase/migrations/*_crash_reports_from_signed_out_screens.sql opens a
// narrower door for them: the anon key is public, so signed-out rows are
// capped per hour, stamped with the server's clock, and automated browsers
// are dropped. Until that migration is applied they are still refused, which
// costs nothing here: the insert fails quietly, as it always has.
function persistCrash(kind, message, info){
  if(!supabase) return;
  try{
    supabase.from("client_errors").insert({
      kind: kind,
      message: message,
      stack: info.stack ? String(info.stack).slice(0, 4000) : null,
      source: info.source ? String(info.source).slice(0, 500) : null,
      line: info.line || null,
      col: info.col || null,
      build: CLIENT_BUILD,
      // Pathname and search only. The fragment is where Supabase puts access
      // and recovery tokens on an auth round-trip, and a crash table is not
      // the place to copy one.
      url: String(window.location.pathname + window.location.search).slice(0, 500),
      user_agent: String(navigator.userAgent || "").slice(0, 500)
    }).then(null, function(){});
  }catch(e){ /* offline, signed out, or no such table yet — all survivable */ }
}

function reportCrash(kind, info){
  try{
    var message = String(info.message || "Unknown error").slice(0, 500);
    if(isBenignCrash(message)) return;

    // Unconditional, and first: whoever has devtools open sees every one of
    // these whatever the network or the table is doing.
    if(window.console && console.error) console.error("[crash]", kind, info);

    var sig = kind + "|" + message + "|" + (info.source || "") + ":" + (info.line || 0);
    if(crashSeen[sig]) return;
    crashSeen[sig] = true;
    if(crashCount >= CRASH_REPORT_LIMIT) return;
    crashCount++;

    // Being offline is not a crash, and this app already says so in its own
    // words — the outbox queues the punch and the notice panel explains it.
    // A banner claiming the app broke would be both wrong and a second
    // message about the same thing.
    if(info.notify !== false && navigator.onLine !== false) showCrashNotice();

    persistCrash(kind, message, info);
  }catch(e){ /* an error handler that throws is worse than one that misses */ }
}

// Capture phase, because the two events sharing this name behave differently:
// a failed <img>/<script>/<link> fires "error" on the element itself and does
// not bubble, so a listener on window only ever sees it going down.
window.addEventListener("error", function(ev){
  var el = ev.target;
  if(el && el !== window && el.tagName){
    // A missing asset is not a broken app. Recorded, but no banner.
    reportCrash("resource", {
      message: "Failed to load " + String(el.tagName).toLowerCase() + ": " +
        String(el.currentSrc || el.src || el.href || "").slice(0, 300),
      notify: false
    });
    return;
  }
  reportCrash("error", {
    message: ev.message || (ev.error && ev.error.message),
    stack: ev.error && ev.error.stack,
    source: ev.filename,
    line: ev.lineno,
    col: ev.colno
  });
}, true);

window.addEventListener("unhandledrejection", function(ev){
  var reason = ev.reason;
  reportCrash("unhandledrejection", {
    message: (reason && reason.message) || String(reason),
    stack: reason && reason.stack
  });
});

// Opening a password-reset email link makes supabase-js detect the session in
// the URL and fire a ONE-SHOT "PASSWORD_RECOVERY" event during its own async
// init — which starts the instant createClient() above runs, before this
// module's ~7800-line IIFE has executed far enough to reach the real
// onAuthStateChange registration near the bottom of it. A listener added that
// late does not miss the session itself (supabase-js resends the current
// session to any newly-subscribed listener as "INITIAL_SESSION"), but it does
// miss which KIND of session it was: INITIAL_SESSION carries no signal that
// this came from a recovery link rather than an ordinary restored sign-in,
// and the real handler's own "restore a session on load" branch would boot
// straight into the dashboard on the visitor's OLD password, without ever
// showing the "choose a new password" form — clicking the emailed link would
// just silently sign them in and never reset anything.
// This second, minimal listener exists solely to catch that one-shot event
// early and remember it for the real handler to check.
// ---------- Startup wiring that survives a missing element ----------
// Almost every control is wired once, at startup. Wired the old way, with
// getElementById("x").addEventListener(...), a missing "x" on the
// page throws, and since it throws at the top level of the app's one big
// function, nothing after it runs: no auth listener, no render, a dead app.
// That happened eleven times on 2026-11-03, when a browser paired a freshly
// loaded index.html with a cached app.js from before #backupNowBtn was removed
// (client_errors: "document.getElementById(...) is null", app.js:4423).
//
// onId() does the same wiring and skips an element that is not there. The
// rest of the app still starts; the missing ids are reported once, together,
// with the banner that offers a reload. A reload is the actual fix: it fetches
// a fresh index.html, which names the current script by its ?v= label.
var missingElementIds = [];
function onId(id, type, handler, options){
  var el = document.getElementById(id);
  if(el){
    el.addEventListener(type, handler, options);
    return el;
  }
  if(missingElementIds.indexOf(id) === -1) missingElementIds.push(id);
  if(missingElementIds.length === 1){
    // Deferred, so the one report lists every id startup found missing rather
    // than only the first.
    setTimeout(function(){
      reportCrash("error", {
        message: "Page and script out of step (a stale cached copy?): no #" +
          missingElementIds.join(", #")
      });
    }, 0);
  }
  return null;
}

var __earlyRecoverySession = null;
if(supabase){
  supabase.auth.onAuthStateChange(function(event, session){
    if(event === "PASSWORD_RECOVERY") __earlyRecoverySession = session;
  });
}

// ...and even catching the event early is not enough, because the event is
// not the first thing to arrive. supabase-js broadcasts PASSWORD_RECOVERY
// from inside a setTimeout(..., 0) while resolving initializePromise
// straight away, and onAuthStateChange replays the current session to each
// new subscriber as INITIAL_SESSION the moment that promise settles. A
// microtask beats a macrotask, so BOTH listeners are handed INITIAL_SESSION
// for the recovery session first, carrying no hint of what it is; the app
// boots the dashboard on the old password, and the PASSWORD_RECOVERY that
// lands a tick later cannot take back a sign-in that is already underway.
// That is what the visitor saw: the emailed link signed them in and never
// asked for a new password.
//
// The fragment itself is the one signal that does not race. Supabase puts
// "type=recovery" in it and strips it during that same async init, so read
// it synchronously now, while it is still there, and let it — not the event
// ordering — decide whether this page load is a password reset.
var __authHash = __arrivalHash;
var __recoveryArrival = /(^|&)type=recovery(&|$)/.test(__authHash);
// The sign-up confirmation link comes back the same way with type=signup, and
// for the same reason it has to be read now: by the time the app has signed
// the visitor in, supabase-js has stripped the fragment and the session looks
// like any restored one. Its only use is the welcome — without it, confirming
// an email dropped a brand-new person into the dashboard with no word that
// anything had happened.
var __signupArrival = /(^|&)type=signup(&|$)/.test(__authHash);
// A link that has already been used or has expired comes back the same way,
// as an error in the fragment rather than a session. Nothing read this
// before, so a spent link dropped the visitor on a blank sign-in screen with
// no idea why.
var __authLinkError = (function(){
  if(!/(^|&)error(_code|_description)?=/.test(__authHash)) return null;
  function field(name){
    var m = new RegExp("(^|&)" + name + "=([^&]*)").exec(__authHash);
    if(!m) return "";
    try{ return decodeURIComponent(m[2].replace(/\+/g, " ")); }catch(e){ return m[2]; }
  }
  // The fragment does not say which kind of link this was, and the same
  // error comes back for a spent sign-up confirmation as for a spent reset.
  // The old wording sent everyone to "Forgot password?", which for a person
  // who has never had a working password is the wrong door. A confirmation
  // link opened twice is the commonest case of all \u2014 and that person is
  // already confirmed, so signing in is the whole answer.
  var code = field("error_code");
  var next = " If it was your sign-up confirmation, your email may already be confirmed \u2014 just sign in." +
    " Otherwise enter your email below and tap \u201cResend confirmation email\u201d or \u201cForgot password?\u201d for a fresh link.";
  if(code === "otp_expired" || field("error") === "access_denied")
    return "That link has already been used or has expired." + next;
  return (field("error_description") || "That link could not be opened.") + next;
})();

// The first two pieces to come out of the IIFE below. Static imports are
// hoisted, so these run before anything above them regardless of where the
// lines sit; they are here rather than at the top of the file so they read
// next to the code that closes over them. Both modules are leaves — they call
// nothing outside themselves and read no app state — which is what made them
// movable at all. See src/constants.js for why the declarations inside them
// kept their original `var` wording.
import {
  DAY_NAMES, DAY_FULL, TYPE_LABELS, typeLabel,
  EXCUSED_TYPES, HALF_TYPES, WORKED_TYPES, countsAsWorked, NO_TARGET_TYPES,
  DISMISS_KEY,
  DEFAULT_SETTINGS, VAPID_PUBLIC_KEY, REMINDER_GRACE_MIN, LEAVE_CARRY_MAX
} from "./src/constants.js";
import {
  uid, pad2, timeToMinutes, formatTime12, minutesToHoursStr, minutesOnlyStr,
  signed, dateFromStr, dateToStr, todayStr, dayBefore,
  fmtDate, fmtDateLong, fmtDateShort, fmtDateNoYear
} from "./src/time.js";
import { safeGet, safeSet, normalizeSettings } from "./src/storage.js";
import { rowToEntry, entryToRow } from "./src/entries.js";
import { explainedError, friendlyError } from "./src/errors.js";
import { makeSchedule } from "./src/schedule.js";
import { makeRecap } from "./src/recap.js";
import { leaveYear } from "./src/leave.js";
import { comingUp, RAMADAN_NAME } from "./src/upcoming.js";
import { companyDays, COMPANY_TYPES } from "./src/company-days.js";
import { getLang, isArabic, setLang, locale as appLocale, t, count, translateTree, retranslate, watch as watchTranslations,
  entries as labelDefaults, setOverrides as setLabelOverrides, getOverrides as getLabelOverrides } from "./src/i18n.js";
// The Arabic, by area. Each registers its entries with src/i18n.js as it loads.
import "./src/i18n-ar-1.js";
import "./src/i18n-ar-2.js";
import "./src/i18n-ar-3.js";
import "./src/i18n-ar-4.js";
import "./src/i18n-ar-5.js";
import { monthPage, yearPage } from "./src/recap-view.js";
import { stepIn, positions, slideFrom, leave, flash, enter, pill, crossfade, arrive } from "./src/motion.js";
import { keepHour, foldControl, drawRing } from "./src/sidebar.js";
import { mountSky, setScene, SCENE_IDS, isTight, paintSky, openSky, warmSky, train, words as skyWords } from "./src/sky.js";

(function(){
  "use strict";

  // Arabic (2026-11-22). The page's fixed text is swapped now, before anything
  // is drawn, and everything app.js draws later is swapped as it lands; see
  // src/i18n.js. In English both are no-ops. APP_LOCALE is what every date
  // format below asks for: Saudi Arabic on the Gregorian calendar with Western
  // digits, or -- in English -- whatever this browser is set to, as before.
  var APP_LOCALE = appLocale();
  // The team's own wording (Admin › Labels), from the copy kept on this
  // device, so the first paint already says it; loadAppSettings() brings the
  // current one and redraws if it has moved (syncLabels).
  var LABELS_KEY = "attendance.labels.v1";
  try{ setLabelOverrides(JSON.parse(safeGet(LABELS_KEY) || "{}")); }catch(err){}
  translateTree(document.documentElement);
  watchTranslations(document.documentElement);

  // ---------- Auth / multi-user state ----------
  var currentUser = null;      // {id, email} — the signed-in Supabase auth user
  var bootingUserId = null;    // a sign-in handed to handleSignedIn but not yet started
  var currentProfile = null;   // {id, email, full_name, role}
  var viewedUserId = null;     // whose data is currently loaded (self, unless admin switched)
  var viewedProfile = null;
  var allProfiles = [];        // admin only: every registered user, for the switcher + Team tab
  var isAdmin = false;
  var isOwnData = true;
  // The app's own name, as index.html's <title> gives it; each screen's title
  // is built on it (see activateTab) and sign-out returns to it.
  var APP_TITLE = document.title || "Attendance Ledger";

  var entries = [];
  var settings = Object.assign({}, DEFAULT_SETTINGS);

  // The schedule rules live in src/schedule.js and read settings through this
  // getter, so the roster's `settings = personSettings; ... finally { settings
  // = saved; }` swap keeps working exactly as it did -- the module reads
  // whatever is current when it is called rather than a copy taken earlier.
  //
  // Bound here, next to the state it reads, rather than where the functions
  // used to sit: these were hoisted function declarations and are const
  // bindings now, so anything calling them above this line would hit the
  // temporal dead zone. Directly under the declaration is the earliest point
  // that cannot happen.
  const {
    isScheduled, targetMinPerDay, scheduleFor, workDaysLabel, scheduleSummary,
    computeEntry, clockMarks, typicalTimes, weekStartDow, weekStartDate
  } = makeSchedule(function(){ return settings; });
  // Recap's arithmetic, judged by the same schedule functions as every other
  // screen (and so through the same settings getter, swaps included).
  const recapCalc = makeRecap({ isScheduled: isScheduled, scheduleFor: scheduleFor, computeEntry: computeEntry });

  // Persisted across reloads. These were plain in-memory values, so "Dismiss" on
  // an open-shift reminder reset on every refresh — which on an installed PWA
  // meant the banner was effectively
  // undismissable. Entries older than 30 days are pruned on load so the key
  // cannot grow without bound.
  var dismissedReminders = (function(){
    try{
      var raw = JSON.parse(safeGet(DISMISS_KEY) || "{}");
      var cutoff = dateToStr(new Date(Date.now() - 30*24*60*60*1000));
      var out = {};
      Object.keys(raw).forEach(function(d){ if(d >= cutoff) out[d] = true; });
      return out;
    }catch(err){ return {}; }
  })();
  function persistDismissals(){
    safeSet(DISMISS_KEY, JSON.stringify(dismissedReminders));
  }

  // ---------- Supabase data access ----------
  // Every sign-in and every viewer switch pulls this person's entire history,
  // with no date bound and no limit — the same hazard renderTeam's own comment
  // names precisely: an unbounded select trusts PostgREST's default row cap to
  // never truncate, which would under-report someone's hours with no error at
  // all. The Team tab dodges it by scoping to one month; the personal path
  // can't do the same, since "All Years" in the Log and the Trends charts both
  // need this person's complete history in memory. So instead of trusting one
  // request's cap, this pages through in bounded chunks until a page comes
  // back short of a full page — guaranteeing everything is actually retrieved
  // no matter how large the table grows, rather than silently stopping at
  // whatever the server's default happened to be. (user_id, date) is unique,
  // so ordering by date alone gives every page a stable, gap-free position.
  var ENTRIES_PAGE_SIZE = 1000;
  async function sbFetchEntries(userId){
    var all = [];
    var from = 0;
    for(;;){
      var res = await supabase.from("entries").select("*")
        .eq("user_id", userId).order("date").range(from, from + ENTRIES_PAGE_SIZE - 1);
      if(res.error) throw res.error;
      var page = res.data || [];
      all = all.concat(page);
      if(page.length < ENTRIES_PAGE_SIZE) break;
      from += ENTRIES_PAGE_SIZE;
    }
    return all.map(rowToEntry);
  }

  async function sbFetchSettings(userId){
    var res = await supabase.from("user_settings").select("settings").eq("user_id", userId).maybeSingle();
    if(res.error) throw res.error;
    return normalizeSettings(res.data ? res.data.settings : null);
  }

  async function sbSaveSettings(userId, settingsObj){
    var res = await supabase.from("user_settings")
      .upsert({user_id: userId, settings: settingsObj}, {onConflict:"user_id"});
    if(res.error) throw res.error;
  }

  // Saves one entry: updates by primary key if existingDbId is given,
  // otherwise inserts a new row. Returns the app-shaped saved entry.
  async function sbUpsertEntry(userId, entry, existingDbId){
    var row = entryToRow(entry, userId);
    var res;
    if(existingDbId){
      res = await supabase.from("entries").update(row).eq("id", existingDbId).select().single();
    } else {
      res = await supabase.from("entries").insert(row).select().single();
    }
    if(res.error){
      // Two refusals mean the screen and the server have drifted apart rather
      // than that the save itself was wrong, and they are marked `stale` so the
      // caller can reload instead of leaving the person to retry into the same
      // wall (see recoverFromStaleRecord):
      //   * an INSERT that collides on (user_id, date) -- the server already
      //     holds a day this screen has no row for, because it was added on
      //     another device or by an administrator since the last load. An
      //     UPDATE that collides is different: that is someone moving an entry
      //     onto a date they can already see is taken, and stays a plain error.
      //   * an UPDATE that matches no row -- .single() reports PGRST116 -- which
      //     is the entry having been deleted somewhere else. It used to reach
      //     the person as "JSON object requested, multiple (or no) rows
      //     returned".
      if(res.error.code === "23505"){
        var dup = new Error("Another entry already exists for that date.");
        dup.stale = !existingDbId;
        throw dup;
      }
      if(existingDbId && res.error.code === "PGRST116"){
        var gone = new Error("That entry no longer exists.");
        gone.stale = true;
        throw gone;
      }
      throw res.error;
    }
    return rowToEntry(res.data);
  }

  // Writes many entries in a single request instead of one round trip per row.
  // Import, range-apply and apply-to-everyone previously looped with `await` on
  // a single-row call: 250 rows meant 250 sequential round trips, 30–50 seconds
  // during which closing the tab or losing the connection left a half-written
  // timesheet that looked complete. Chunked so one request never gets unwieldy.
  // Answers with the rows as saved.
  async function sbBulkUpsertEntries(rows){
    var CHUNK = 200, saved = [];
    for(var i=0;i<rows.length;i+=CHUNK){
      var res = await supabase.from("entries")
        .upsert(rows.slice(i, i+CHUNK), {onConflict:"user_id,date"})
        .select("id,user_id,date");
      if(res.error) throw res.error;
      saved = saved.concat(res.data || []);
    }
    return saved;
  }

  async function sbDeleteEntry(dbId){
    var res = await supabase.from("entries").delete().eq("id", dbId);
    if(res.error) throw res.error;
  }

  async function sbDeleteAllEntries(userId){
    var res = await supabase.from("entries").delete().eq("user_id", userId);
    if(res.error) throw res.error;
  }

  // Loads entries + settings for whoever is currently being viewed (self,
  // or — for an admin — the person selected in the viewer switcher).
  // Shows shimmer placeholders in the hero card, the 4 compact stat cards,
  // and the log table while data is in flight, instead of letting the old
  // (possibly stale, possibly zeroed) values sit there or pop in abruptly
  // once the fetch resolves.
  // ---------- Offline outbox ----------
  // A punch is the one write this app cannot ask someone to repeat later: the
  // whole value of a clock-in is the minute it happened, so "try again when
  // you have signal" records the wrong time by definition. Everything else the
  // app writes — a hand-entered day, a settings change, an admin action — can
  // wait for a connection and be retyped unchanged. That asymmetry is why only
  // punches are queued here, and why this is not the general sync layer the
  // README rules out.
  //
  // The queue holds INTENTIONS ("clock out at 06:12 on this date"), not rows.
  // Storing a whole row would freeze the rest of that day — its type, its note,
  // the other half of the shift — at the moment the connection dropped, and
  // uploading it an hour later would silently revert anything else that had
  // changed meanwhile. On flush the current row is read and only the punched
  // field is written over it.
  var OUTBOX_KEY = "attendance.outbox";
  var PENDING_PREFIX = "pending:";
  // Thrown to take the offline path without spending a request first.
  var OFFLINE = {offline:true};

  var outbox = (function(){
    try{
      var raw = JSON.parse(safeGet(OUTBOX_KEY) || "[]");
      return Array.isArray(raw) ? raw : [];
    }catch(err){ return []; }
  })();

  function persistOutbox(){ safeSet(OUTBOX_KEY, JSON.stringify(outbox)); }

  // supabase-js surfaces a dropped connection as a TypeError out of fetch.
  // These are the same signatures friendlyError() matches on, deliberately: a
  // connection failure must be classified identically whether it is being
  // explained to someone or being queued for retry.
  function isNetworkError(err){
    if(err === OFFLINE) return true;
    var msg = (err && err.message) || String(err || "");
    return /Failed to fetch|NetworkError|network|ERR_INTERNET|Load failed/i.test(msg);
  }

  function queuePunch(userId, date, field, time){
    // One queued punch per day per field. Someone tapping clock-in three times
    // with no signal meant to clock in once, and the server would have
    // collapsed those to a single value anyway — last one wins here for the
    // same reason it wins there.
    outbox = outbox.filter(function(q){
      return !(q.userId === userId && q.date === date && q.field === field);
    });
    outbox.push({userId:userId, date:date, field:field, time:time, queuedAt:Date.now()});
    persistOutbox();
  }

  function pendingFor(userId){
    return outbox.filter(function(q){ return q.userId === userId; });
  }

  // Lays the queue over whatever came back from the server. A punch that is
  // recorded but not yet uploaded is still a punch that happened, and hiding it
  // until it syncs would show "not clocked in" to someone who just clocked in —
  // which invites them to do it again. The banner, not a missing row, is where
  // "not uploaded yet" gets said.
  function applyOutbox(list, userId){
    var pending = pendingFor(userId);
    if(!pending.length) return list;
    var out = list.slice();
    pending.forEach(function(q){
      var i = out.findIndex(function(e){ return e.date === q.date; });
      if(i === -1){
        out.push({
          id: PENDING_PREFIX + q.date, user_id: userId, date: q.date,
          clockIn: "", clockOut: "", type: "regular", note: "", pending: true
        });
        i = out.length - 1;
      } else {
        out[i] = Object.assign({}, out[i], {pending: true});
      }
      out[i][q.field] = q.time;
    });
    return out;
  }

  var flushing = false;
  async function flushOutbox(){
    if(flushing || !currentUser || !supabaseConfigured) return;
    if(navigator.onLine === false) return;
    // The sign-in behind the device copy flushes once it has finished.
    if(deviceCopyShowing && !authSettled) return;
    var mine = pendingFor(currentUser.id);
    if(!mine.length) return;

    flushing = true;
    var uploaded = 0, stalled = false;
    try{
      // One read for the whole queue rather than one per punch: the queue is
      // small and almost always spans a single day.
      var current = await sbFetchEntries(currentUser.id);
      for(var i = 0; i < mine.length; i++){
        var q = mine[i];
        var existing = current.find(function(e){ return e.date === q.date; });
        var payload = existing
          ? {date: q.date, clockIn: existing.clockIn, clockOut: existing.clockOut, type: existing.type, note: existing.note}
          : {date: q.date, clockIn: "", clockOut: "", type: "regular", note: ""};
        payload[q.field] = q.time;
        try{
          var saved = await sbUpsertEntry(currentUser.id, payload, existing ? existing.id : null);
          // Keep the local copy in step, so a clock-in and clock-out queued for
          // the same day update the row the first one just created instead of
          // inserting a second and colliding on the date constraint.
          if(existing) current[current.indexOf(existing)] = saved;
          else current.push(saved);
          outbox = outbox.filter(function(x){ return x !== q; });
          uploaded++;
        }catch(err){
          if(isNetworkError(err)){
            // The connection went again. Keep this and everything after it
            // queued and stop — retrying the rest would just fail too.
            stalled = true;
            break;
          }
          // Anything else is a punch the server will never accept. Retrying it
          // forever would wedge the queue and block every punch behind it, so
          // it is dropped — loudly, because a dropped punch is a lost record
          // and silence is how that becomes a payroll argument later.
          outbox = outbox.filter(function(x){ return x !== q; });
          showToast("A punch saved offline for " + fmtDate(q.date) +
                    " couldn't be uploaded and was discarded: " + friendlyError(err), "error");
        }
      }
      persistOutbox();
    }catch(err){
      // The read itself failed; nothing was dequeued, so there is nothing to
      // repair. The banner stays up and the next trigger tries again.
      stalled = true;
    }finally{
      flushing = false;
    }

    if(uploaded){
      await loadDataForViewedUser();
      showToast(uploaded === 1
        ? "Uploaded the punch you made offline."
        : "Uploaded " + uploaded + " punches you made offline.", "success");
    } else {
      renderOutbox();
      if(stalled) showToast("Still no connection — your punch is safe on this device.", "error");
    }
  }

  function renderOutbox(){
    var banner = document.getElementById("outboxBanner");
    if(!banner) return;
    var mine = currentUser ? pendingFor(currentUser.id) : [];
    if(!mine.length){ banner.classList.remove("show"); return; }

    var oldest = mine.reduce(function(m, q){ return q.queuedAt < m.queuedAt ? q : m; }, mine[0]);
    document.getElementById("outboxTitle").textContent = mine.length === 1
      ? "A punch is waiting to upload"
      : mine.length + " punches are waiting to upload";
    // Written to fit the two lines the phone clamps this to (index.html's
    // .reminder-text). The old copy ran to three, and the line the clamp cut
    // was "you don't need to punch again" — the single sentence that answers
    // the question this banner exists for. "Uploads by itself once you're back
    // online" went instead: the title already says the punch is waiting to
    // upload, and saying it twice is what cost the reassurance its place.
    document.getElementById("outboxText").textContent =
      (mine.length === 1
        ? "Clock-" + (oldest.field === "clockIn" ? "in" : "out") + " " +
          formatTime12(oldest.time) + ", " + fmtDate(oldest.date)
        : "Oldest: " + fmtDate(oldest.date)) +
      ". Saved on this device — don't punch again.";
    banner.classList.add("show");
  }

  function setLoadingSkeletons(on){
    var targets = [document.getElementById("formatCard"), document.getElementById("logTableWrap")]
      .concat(Array.prototype.slice.call(document.querySelectorAll("#statsRow .stat-card")));
    targets.forEach(function(el){
      if(!el) return;
      el.classList.toggle("is-loading", on);
      // Screen readers got no loading feedback at all: silence, then values.
      el.setAttribute("aria-busy", on ? "true" : "false");
    });
    var live = document.getElementById("loadingLive");
    if(live) live.textContent = on ? "Loading attendance data" : "Attendance data loaded";
  }

  // Which load is still allowed to write to `entries`. An admin clicking down
  // the viewer switcher fires one of these per click and they do not come back
  // in order: a slow load for person A landing after a fast one for person B
  // replaced B's data with A's, while the switcher, the viewing banner and
  // every heading on the screen still said B. An admin was then reading one
  // person's attendance under another person's name, with nothing to see. Only
  // the load that started last may finish.
  var loadGeneration = 0;

  // The error from the most recent failed load, or null. Before this existed a
  // failure assigned `entries = []` and reset `settings` to DEFAULT_SETTINGS,
  // which renders as a brand-new account — 0h, "No attendance logged yet" —
  // behind a toast that clears itself after seven seconds. Someone with four
  // hundred days of history was left looking at a screen saying they had never
  // logged a day, with nothing on it to say otherwise and nothing to press.
  // Worse, the defaults it wrote into `settings` were live: the Settings form
  // picked them up and offered them to its Save button, so one 500 and one
  // ordinary click replaced a real Mon–Fri/6h30 schedule with Sun–Thu/8h.
  var dataLoadError = null;
  // Truthiness, not `!== null`: this is read from renderers that are declared
  // above the `var` above and would see `undefined` if one ever ran before the
  // module body reached it — and `undefined !== null` would report a failure
  // that had not happened.
  function dataLoadFailed(){ return !!dataLoadError; }

  // When what is on screen was last read from the server, and a count that
  // moves every time `entries` is replaced or patched. An installed app is not
  // reopened each morning, it is resumed: the page that was loaded yesterday
  // is still the page, holding yesterday's copy of the record. refreshOnResume()
  // below uses the first to decide the copy is old enough to read again, and
  // the second to notice that something newer than its own request reached the
  // screen while that request was in the air.
  var dataLoadedAt = 0;
  var dataEpoch = 0;

  // Requests that need nothing but the signed-in person's id, started the
  // moment the session is known (handleSignedIn) instead of one after another
  // behind the profile fetch. On a phone talking to the database in Singapore,
  // each of those waits was a round trip before anything appeared: measured
  // with 200ms per request, the records drew at ~4.0s and the announcement at
  // ~4.6s. Each is handed out once, to the first load that asks for it, then
  // forgotten, so a refresh or a viewer switch always asks the server afresh.
  var signInPrefetch = null;
  function takePrefetch(key, userId){
    var p = signInPrefetch;
    if(!p || p.userId !== userId || !p[key]) return null;
    var promise = p[key];
    p[key] = null;
    return promise;
  }

  // ---------- Your record, kept on this device ----------
  // Every open started on the sign-in form: supabase-js restores a session
  // asynchronously, and the app drew nothing of the record until the profile,
  // the entries and the schedule had come back from Singapore -- 0.8s on
  // office Wi-Fi, 1.7s on mobile data, measured. With no signal in the morning
  // it stayed there, so the person looked signed out and could not clock in.
  //
  // So the signed-in person's own record -- their profile, entries and
  // schedule, never anyone else's -- is kept on this device after each load,
  // and the next open draws straight from it while the real load runs behind
  // it. The owner approved storing it on 2026-11-17. It is removed on sign-out
  // (handleSignedOut), and never used for a session that is not its owner's.
  //
  // While the screen holds only this copy (deviceCopyShowing), a punch is
  // queued rather than sent -- the session may still be being restored, and a
  // request made then waits on it -- and Settings refuses to save over a
  // schedule it has not read from the server. If the real load fails, the copy
  // stays on screen with a notice saying so, instead of the empty record a
  // failed load used to leave.
  var DEVICE_COPY_KEY = "attendance.record.v1";
  var deviceCopyShowing = false;   // the screen holds the device copy, not a server read
  var deviceCopyFailure = null;    // why the load behind the copy failed, if it did
  var authSettled = false;         // supabase-js has said who is signed in
  var deviceCopyTimer = null, deviceCopyLast = "";
  function authStorageKey(){
    try{ return "sb-" + new URL(SUPABASE_URL).hostname.split(".")[0] + "-auth-token"; }
    catch(e){ return ""; }
  }
  // Who the stored session belongs to, read synchronously: supabase-js keeps
  // it in localStorage and takes its time handing it back.
  function storedSessionUser(){
    try{
      var s = JSON.parse(localStorage.getItem(authStorageKey()) || "null");
      return s && s.user && s.user.id ? {id: s.user.id, email: s.user.email || ""} : null;
    }catch(e){ return null; }
  }
  function readDeviceCopy(){
    try{
      var c = JSON.parse(localStorage.getItem(DEVICE_COPY_KEY) || "null");
      if(!c || typeof c.userId !== "string" || !Array.isArray(c.entries) || !c.profile) return null;
      return c;
    }catch(e){ return null; }
  }
  function forgetDeviceCopy(){
    clearTimeout(deviceCopyTimer);
    deviceCopyLast = "";
    try{ localStorage.removeItem(DEVICE_COPY_KEY); }catch(e){}
  }
  // Called from renderAll(), which every change to the record ends in; the
  // write waits a moment and is skipped when nothing has changed.
  function scheduleDeviceCopySave(){
    clearTimeout(deviceCopyTimer);
    deviceCopyTimer = setTimeout(saveDeviceCopy, 400);
  }
  function saveDeviceCopy(){
    if(!currentUser || !currentProfile || !isOwnData || viewedUserId !== currentUser.id) return;
    if(dataLoadFailed()) return;
    var copy = {
      userId: currentUser.id,
      profile: {
        id: currentProfile.id, email: currentProfile.email, full_name: currentProfile.full_name,
        role: currentProfile.role, avatar_updated_at: currentProfile.avatar_updated_at || null
      },
      settings: settings,
      // Not the queued punches laid over the top: those live in the outbox,
      // which is laid over again on the next open.
      entries: entries.filter(function(e){ return String(e.id).indexOf(PENDING_PREFIX) !== 0; })
        .map(function(e){ var o = Object.assign({}, e); delete o.pending; return o; })
    };
    var text = JSON.stringify(copy);
    if(text === deviceCopyLast) return;
    try{
      localStorage.setItem(DEVICE_COPY_KEY, JSON.stringify(Object.assign({savedAt: Date.now()}, copy)));
      deviceCopyLast = text;
    }catch(e){ /* full or blocked: the next open simply waits for the network */ }
  }
  // At boot, before supabase-js has said anything: if the stored session and
  // the device copy belong to the same person, draw the app from the copy.
  function openFromDeviceCopy(){
    if(!supabaseConfigured || __recoveryArrival || __authLinkError) return false;
    var who = storedSessionUser();
    var copy = readDeviceCopy();
    if(!who || !copy) return false;
    if(copy.userId !== who.id){ forgetDeviceCopy(); return false; }
    try{
      currentUser = {id: who.id, email: who.email || copy.profile.email || ""};
      currentProfile = copy.profile;
      viewedUserId = currentUser.id;
      viewedProfile = currentProfile;
      isOwnData = true;
      // Administrator chrome waits for the real sign-in: its screens need the
      // people list, which only the server has.
      isAdmin = false;
      settings = normalizeSettings(copy.settings);
      entries = applyOutbox(copy.entries.slice(), currentUser.id);
      dataLoadError = null;
      dataLoadedAt = 0;
      dataEpoch++;
      deviceCopyShowing = true;
      deviceCopyLast = "";
      refreshAvatars();
      showApp();
      // The phone's tab bar is the same four for everyone, so it is laid out
      // now rather than by handleSignedIn: left to that, the bar held only the
      // clock button until the server had answered -- 2.5s on the live logs'
      // timings, 7s on a slow sign-in renewal -- with the record on screen and
      // no way to move off it.
      layoutBottomNav();
      positionRailIndicator();
      buildDayPicker();
      buildDefaultsDayPicker();
      document.getElementById("fDate").value = todayStr();
      document.getElementById("fToDate").value = todayStr();
      updateLiveClock();
      syncTimers();
      updateViewingBanner();
      renderLoadFailure();
      renderAll();
      playOpening();
      fillSettingsForm();
      return true;
    }catch(err){
      // A copy this build cannot draw is worth nothing: start the ordinary way.
      deviceCopyShowing = false;
      currentUser = null; currentProfile = null; viewedUserId = null; viewedProfile = null;
      entries = []; settings = Object.assign({}, DEFAULT_SETTINGS);
      forgetDeviceCopy();
      showAuthScreen();
      return false;
    }
  }

  async function loadDataForViewedUser(){
    var gen = ++loadGeneration;
    var forUserId = viewedUserId;
    // Over the device copy, quietly: the copy is the right thing to look at
    // until the real record replaces it, and skeletons would blank it.
    // Leaving it for somebody else's record ends it for good: coming back is
    // an ordinary load, and a failure then must not keep that other person's
    // days on screen under the copy's name.
    if(forUserId !== currentUser.id) deviceCopyShowing = false;
    var overCopy = deviceCopyShowing && isOwnData && forUserId === currentUser.id;
    if(!overCopy) setLoadingSkeletons(true);
    try{
      var results = await (takePrefetch("data", forUserId) || Promise.all([
        sbFetchEntries(forUserId),
        sbFetchSettings(forUserId)
      ]));
      if(gen !== loadGeneration) return;   // a later switch already owns the screen
      entries = results[0];
      settings = results[1];
      dataLoadError = null;
      dataLoadedAt = Date.now();
      dataEpoch++;
      deviceCopyFailure = null;
      if(forUserId === currentUser.id) deviceCopyShowing = false;
      // Before any render sees it: a punch waiting to upload belongs in the
      // day it was made, not in a holding pen the rest of the app can't see.
      if(forUserId === currentUser.id) entries = applyOutbox(entries, currentUser.id);
    }catch(err){
      if(gen !== loadGeneration) return;
      console.error(err);
      if(overCopy){
        // The copy stays: it is this person's real record as of the last
        // load, which is a better answer than an empty one. The notice says
        // which it is (renderLoadFailure).
        deviceCopyFailure = err;
      } else {
        // No toast: the notice at the top of the screen says it, with Try
        // Again, for as long as it is true. The toast was a second message
        // saying the same thing, over the bottom bar, and it expired.
        // The renderers all read `settings`, so it still has to be an object —
        // but nothing may treat it as this person's schedule. dataLoadError is
        // what every screen that would otherwise present it as fact checks.
        entries = [];
        settings = Object.assign({}, DEFAULT_SETTINGS);
        dataLoadError = err;
        dataEpoch++;
      }
    }
    isOwnData = forUserId === currentUser.id;
    updateViewingBanner();
    renderLoadFailure();
    renderAll();
    setLoadingSkeletons(false);
  }

  // A single punch, edit or delete already tells us exactly what changed —
  // sbUpsertEntry returns the saved row, and a delete knows its own id. Every
  // one of those writes used to close by re-fetching this person's entire
  // history and re-deriving everything from scratch, which is the same
  // amplification the Team tab and sbFetchEntries were already fixed for
  // elsewhere, just on the write side instead of the read side. Patching the
  // one row locally and re-rendering gets the same end state without the
  // round trip, so a punch feels instant instead of waiting on a full reload.
  // Only correct for a write against the data already in memory — viewer
  // switch, sign-in and bulk imports still go through loadDataForViewedUser()
  // above, since those genuinely change whose (or how much) data is loaded.
  // forUserId is whoever the write actually targeted, captured before the
  // await that reached the server — if an admin switches the viewer while
  // that save is still in flight, `entries` by the time it resolves belongs
  // to a different person, and splicing into it would silently attach one
  // person's row to another's screen. Skipping the patch in that case is
  // safe: the row is already saved server-side and the next load picks it up.
  function applyLocalUpsert(saved, forUserId){
    if(forUserId !== viewedUserId) return;
    var idx = entries.findIndex(function(e){ return e.id === saved.id; });
    if(idx === -1) idx = entries.findIndex(function(e){ return e.date === saved.date; });
    if(idx !== -1) entries[idx] = saved; else entries.push(saved);
    dataEpoch++;
    renderAll();
  }
  function applyLocalDelete(id, forUserId){
    if(forUserId !== viewedUserId) return;
    entries = entries.filter(function(e){ return e.id !== id; });
    dataEpoch++;
    renderAll();
  }

  // ---------- Keeping a resumed app in step ----------
  // Nothing re-read the record unless someone pressed Refresh, pulled the page
  // down or signed in again. On a laptop that is a tab left open; on a phone it
  // is the normal case, because an installed app is brought back to the front
  // rather than started. So a day clocked in from the desktop at 08:00 was not
  // on the phone at 16:00: the phone still offered "Clock In", and pressing it
  // tried to insert a second row for a day that already had one.
  //
  // Two halves. Coming back after RESUME_REFRESH_AFTER_MS reads the record
  // again, quietly. And a save the server refuses BECAUSE the screen was out of
  // step (see sbUpsertEntry's `stale` errors) reloads and says so, instead of
  // showing a database refusal that pressing the button again only repeats.
  var RESUME_REFRESH_AFTER_MS = 5 * 60 * 1000;
  var resumeRefreshing = false;

  // Quiet on purpose, in both directions. No skeletons and no toast when it
  // works: the person came back to do something, and a screen that blanks and
  // redraws itself on every return is worse than one that is briefly behind.
  // And nothing at all when it fails -- loadDataForViewedUser() answers a
  // failure by emptying the screen and raising a notice, which is right for a
  // load somebody asked for and wrong here, where the copy already on screen
  // is still the best one there is.
  //
  // It stands down rather than queue behind anything the person is in the
  // middle of. A redraw refills the Settings form from the saved schedule, so
  // it never runs over an open Settings tab or an open dialog; a punch, a save
  // or an upload already in flight will repaint from fresher data than this
  // would fetch; and a punch still waiting in the outbox is flushOutbox()'s to
  // settle, which reloads by itself once it has.
  async function refreshOnResume(){
    if(resumeRefreshing || !currentUser || !supabaseConfigured) return;
    if(navigator.onLine === false) return;
    if(!dataLoadedAt || Date.now() - dataLoadedAt < RESUME_REFRESH_AFTER_MS) return;
    if(dataLoadFailed()) return;   // the failed-load notice owns that state
    if(pendingFor(currentUser.id).length) return;
    if(!appIsIdle()) return;

    var forUserId = viewedUserId, gen = loadGeneration, epoch = dataEpoch;
    resumeRefreshing = true;
    try{
      var results = await Promise.all([sbFetchEntries(forUserId), sbFetchSettings(forUserId)]);
      // Anything that reached the screen while this was in the air is newer
      // than what this fetched: a viewer switch, a punch, a save, a sign-out.
      if(!currentUser || gen !== loadGeneration || epoch !== dataEpoch || forUserId !== viewedUserId) return;
      entries = results[0];
      settings = results[1];
      dataLoadedAt = Date.now();
      dataEpoch++;
      renderAll();
      // The bell too, now that the connection is known to be there: a message
      // an administrator sent while the app was in the background should be
      // counted on it without anyone having to pull the page down first.
      loadPushNotifications();
    }catch(err){
      // Still behind, and no worse off. The next return tries again.
    }finally{
      resumeRefreshing = false;
    }
  }

  // Whether anything is in progress that a redraw could trample. A redraw
  // refills the Settings form from the saved schedule, so an open Settings tab
  // counts, as does any open dialog; and a punch, a save or an upload that is
  // mid-flight will repaint from fresher data than a refresh would fetch.
  //
  // `forReload` is the stricter question, asked before the page reloads onto a
  // new release (see appUpdate, near the top of this file). A reload loses
  // everything a redraw keeps, so the Admin screen counts too -- a half-written
  // announcement or notification lives there -- and so does the open bell.
  function appIsIdle(forReload){
    if(punchInFlight || entrySubmitInFlight || flushing || bulkOpsInFlight > 0) return false;
    if(tabIsOpen("settings") || document.querySelector(".modal-overlay")) return false;
    var entryModal = document.getElementById("entryModal");
    if(entryModal && !entryModal.hidden) return false;
    if(forReload && (tabIsOpen("admin") || notifPanelClose)) return false;
    return true;
  }

  // What the app tells the update machinery, and what it asks of it.
  //
  // Ready: said once, as a toast, and only to someone who is signed in -- the
  // sign-in screen has no Refresh to point at, and gets the new release the
  // moment it is next opened anyway.
  appUpdate.onReady = function(){
    if(!currentUser) return;
    showToast("A new version of Attendance is ready. It loads the next time you open the app, " +
      "or refresh now to switch to it.", "info");
  };
  // Where the person was, so the reload puts them back there instead of on
  // Overview. sessionStorage: it has to outlive the reload and nothing else.
  var RESUME_TAB_KEY = "attendance.resumeTab";
  appUpdate.beforeReload = function(){
    var panel = document.querySelector(".tab-panel.active");
    var tab = panel ? panel.id.replace(/^tab-/, "") : "";
    try{
      if(currentUser && tab && tab !== "overview") sessionStorage.setItem(RESUME_TAB_KEY, tab);
      else sessionStorage.removeItem(RESUME_TAB_KEY);
    }catch(e){}
  };
  // Called once the first load after a sign-in has drawn. Admin and Team are
  // only reopened for someone who is still an administrator.
  function reopenTabAfterUpdate(){
    var tab = "";
    try{ tab = sessionStorage.getItem(RESUME_TAB_KEY) || ""; sessionStorage.removeItem(RESUME_TAB_KEY); }catch(e){}
    if(!tab || !document.getElementById("tab-" + tab)) return;
    if((tab === "admin" || tab === "team") && !isAdmin) return;
    activateTab(tab);
  }

  // The answer to a save refused as `stale`: read the record again, then say
  // what happened in terms of the day rather than the database. Not retried
  // automatically -- after the reload the right action may be a different one
  // (the clock now offers Clock Out, or the day already holds what they were
  // about to type), and that is the person's call to make with the facts on
  // screen. loadDataForViewedUser() raises its own notice if the reload fails.
  async function recoverFromStaleRecord(){
    await loadDataForViewedUser();
    if(!dataLoadFailed()){
      showToast("That day was changed somewhere else, on another device or by an administrator. " +
        "This screen is up to date now — check the day and try again.", "error");
    }
  }

  // The failure said out loud, and kept said. This is the same shape as the
  // outbox banner — a persistent notice that names the problem and carries the
  // one button that resolves it — rather than a toast, because a toast that
  // expires leaves a screen that is quietly wrong.
  //
  // On screen, at the top of every tab, rather than inside Alerts where it
  // used to be: the one notice that says the figures cannot be trusted has to
  // be where the figures are. And it is the only message about it -- the load
  // no longer raises a toast as well.
  function renderLoadFailure(){
    var banner = document.getElementById("loadFailBanner");
    if(!banner) return;
    var onCopy = deviceCopyShowing && !!deviceCopyFailure && isOwnData;
    if(!dataLoadFailed() && !onCopy){ banner.classList.remove("show"); return; }
    banner.classList.toggle("is-copy", onCopy);
    if(onCopy){
      document.getElementById("loadFailTitle").textContent = "Showing the copy saved on this device";
      document.getElementById("loadFailText").textContent =
        friendlyError(deviceCopyFailure) + " Clocking in and out still works — punches are kept here and upload once you're back.";
    } else {
      document.getElementById("loadFailTitle").textContent =
        isOwnData || !viewedProfile
          ? "Couldn't load your attendance"
          : "Couldn't load " + (viewedProfile.full_name || viewedProfile.email) + "'s attendance";
      document.getElementById("loadFailText").textContent =
        friendlyError(dataLoadError) + " The figures stay blank until it loads.";
    }
    banner.classList.add("show");
  }

  // ---------- Helpers ----------
  // Dates here are always "YYYY-MM-DD" (the database's date column, and
  // dateToStr()), so the month and the year are the string's first 7 and 4
  // characters. Building a Date to read them back cost thousands of
  // allocations per redraw on a long history: every filter, group and month
  // total asks.
  function monthKey(dateStr){ return dateStr.slice(0, 7); }
  function yearKey(dateStr){ return dateStr.slice(0, 4); }
  function monthLabel(key){
    var p = key.split("-");
    return fmtWith(new Date(+p[0], +p[1]-1, 1), {month:"long", year:"numeric"});
  }
  function monthShortLabel(key){
    var p = key.split("-");
    // One year on the chart, the selector above it already says which.
    // Arabic has no short month names and no '26 for a year: "نوفمبر '26"
    // reads as the 26th of November. Across all years, the year in full.
    if(isArabic()){
      return fmtWith(new Date(+p[0], +p[1]-1, 1), {month:"long"}) +
        (currentPeriod().year === "all" ? " " + p[0] : "");
    }
    return fmtWith(new Date(+p[0], +p[1]-1, 1), {month:"short"}) +
      (currentPeriod().year === "all" ? " '" + String(+p[0]).slice(-2) : "");
  }
  // One Intl.DateTimeFormat per set of options, built on first use.
  // toLocaleDateString(APP_LOCALE, opts) builds a fresh formatter on every call
  // (see src/time.js), and a long table asks for one or more per row on
  // every redraw.
  var dtfCache = {};
  function fmtWith(date, opts){
    var key = JSON.stringify(opts);
    var f = dtfCache[key] || (dtfCache[key] = new Intl.DateTimeFormat(APP_LOCALE, opts));
    return f.format(date);
  }
  // Strips the bidirectional-override control characters. Left in place they
  // visually reverse the rest of a line in the log table AND in the printed,
  // signed report — a spoofing vector on a document someone puts their name to,
  // not merely a rendering quirk.
  // Two halves, and they are not the same job. This strips bidi OVERRIDE
  // characters, which is the spoofing vector -- an RLO in a name visually
  // reverses the rest of the line in a signed report. It does not set
  // direction, so a name in Arabic or Hebrew still resolves its neutral
  // characters -- separators, parentheses, a trailing dot, any Latin run
  // inside it -- against whatever direction the containing element has. In an
  // LTR page that puts the punctuation on the wrong end of the name. The
  // answer to that is dir="auto" on the element the name is written into, and
  // every site in this file that renders a person's own text now carries it.
  var BIDI_CONTROLS = /[‪-‮⁦-⁩‎‏؜]/g;
  function stripBidi(s){ return s == null ? "" : String(s).replace(BIDI_CONTROLS, ""); }

  function escapeHtml(s){
    var d = document.createElement("div");
    d.textContent = stripBidi(s);
    return d.innerHTML;
  }
  // textContent -> innerHTML escapes &, < and > but NOT quotes, so escapeHtml()
  // alone is unsafe for a value interpolated into an HTML attribute: a seasonal
  // period named  x" onfocus="…  broke straight out of value="…". Use this for
  // anything landing inside quotes.
  function escapeAttr(s){
    return escapeHtml(s).replace(/"/g, "&quot;").replace(/'/g, "&#39;");
  }
  // Every theme colour is set by <html>'s data-palette and data-theme (see the
  // html[data-palette=...] blocks in index.html), so the values are cached
  // against those two and re-read when either changes. Each read is a
  // getComputedStyle, and the monthly and yearly tables asked once per row,
  // straight after appending the row before it: a full style recalculation
  // per row of history.
  var cssVarCache = {}, cssVarCacheKey = null;
  function cssVar(name){
    var root = document.documentElement;
    var key = root.getAttribute("data-palette") + "|" + root.getAttribute("data-theme") +
      "|" + !!(systemDark && systemDark.matches);
    if(key !== cssVarCacheKey){ cssVarCache = {}; cssVarCacheKey = key; }
    if(!Object.prototype.hasOwnProperty.call(cssVarCache, name)){
      cssVarCache[name] = getComputedStyle(document.body).getPropertyValue(name).trim() || "#888";
    }
    return cssVarCache[name];
  }

  // ---------- Bulk-operation guard ----------
  // Multi-row writes used to be abandonable without a word: closing the tab or
  // navigating away mid-import left part of the data written and no record of
  // where it stopped. The browser now asks first.
  var bulkOpsInFlight = 0;
  function onBeforeUnload(ev){
    if(bulkOpsInFlight <= 0) return;
    ev.preventDefault();
    ev.returnValue = "";
    return "";
  }
  function beginBulkOperation(){
    if(bulkOpsInFlight === 0) window.addEventListener("beforeunload", onBeforeUnload);
    bulkOpsInFlight++;
  }
  function endBulkOperation(){
    bulkOpsInFlight = Math.max(0, bulkOpsInFlight - 1);
    if(bulkOpsInFlight === 0) window.removeEventListener("beforeunload", onBeforeUnload);
  }

  // ---------- In-app dialogs (replace native alert()/confirm()) ----------
  function dialogRoot(){
    var root = document.getElementById("dialogRoot");
    if(!root){
      root = document.createElement("div");
      root.id = "dialogRoot";
      document.body.appendChild(root);
    }
    return root;
  }

  // Marks a field invalid alongside its showToast() announcement — the toast
  // is heard, but a sighted mouse user still needs to see which field to fix,
  // and a screen-reader user tabbing back in needs aria-invalid on it.
  function markFieldInvalid(id, focus){
    var el = typeof id === "string" ? document.getElementById(id) : id;
    if(!el) return;
    el.classList.add("field-invalid");
    el.setAttribute("aria-invalid", "true");
    if(focus !== false) el.focus();
  }
  function clearFieldInvalid(id){
    var el = typeof id === "string" ? document.getElementById(id) : id;
    if(!el) return;
    el.classList.remove("field-invalid");
    el.removeAttribute("aria-invalid");
  }
  document.addEventListener("input", function(ev){
    if(ev.target.classList && ev.target.classList.contains("field-invalid")) clearFieldInvalid(ev.target);
  });

  var TOAST_ICONS = {
    error:'<svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.3" stroke-linecap="round"><circle cx="12" cy="12" r="9"/><path d="M12 8v5M12 16h.01"/></svg>',
    success:'<svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.3" stroke-linecap="round" stroke-linejoin="round"><path d="M5 12l5 5L20 7"/></svg>',
    info:'<svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.3" stroke-linecap="round"><circle cx="12" cy="12" r="9"/><path d="M12 16v-5M12 8h.01"/></svg>'
  };

  // Non-blocking notification. Replaces informational/error alert() calls.
  // opts.actionText / opts.onAction: one button inside the toast (Undo). A
  // toast that offers something stays up for eight seconds, not four -- it is
  // the only chance to take the offer.
  function showToast(message, type, opts){
    opts = opts || {};
    type = (type === "error" || type === "success") ? type : "info";
    var stack = document.getElementById("toastStack");
    if(!stack){
      stack = document.createElement("div");
      stack.id = "toastStack";
      stack.className = "toast-stack";
      dialogRoot().appendChild(stack);
    }
    var el = document.createElement("div");
    el.className = "toast toast-" + type;
    el.setAttribute("role", type === "error" ? "alert" : "status");
    el.innerHTML =
      '<span class="toast-icon">'+TOAST_ICONS[type]+'</span>' +
      '<span class="toast-msg"></span>' +
      (opts.actionText ? '<button type="button" class="toast-action"></button>' : '') +
      '<button type="button" class="toast-close" aria-label="Dismiss">' +
        '<svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.4" stroke-linecap="round"><path d="M5 5l14 14M19 5L5 19"/></svg>' +
      '</button>';
    el.querySelector(".toast-msg").textContent = message;
    stack.appendChild(el);
    requestAnimationFrame(function(){ el.classList.add("show"); });

    var actionBtn = el.querySelector(".toast-action");
    if(actionBtn){
      actionBtn.textContent = opts.actionText;
      actionBtn.addEventListener("click", function(){
        dismiss();
        if(typeof opts.onAction === "function") opts.onAction();
      });
    }
    var timer = setTimeout(dismiss, opts.actionText ? 8000 : (type === "error" ? 7000 : 4200));
    function dismiss(){
      clearTimeout(timer);
      el.classList.add("hiding");
      el.classList.remove("show");
      setTimeout(function(){ el.remove(); }, 200);
    }
    el.querySelector(".toast-close").addEventListener("click", dismiss);
  }

  // Promise-based modal. Resolves true/false. Replaces confirm().
  function showConfirm(message, opts){
    opts = opts || {};
    return new Promise(function(resolve){
      var overlay = document.createElement("div");
      overlay.className = "modal-overlay";
      // Without aria-labelledby/aria-describedby the dialog had no accessible
      // name at all whenever opts.title was omitted — which is most of them
      // ("Delete this entry?", "Replace it?").
      var mid = "mdl" + Math.random().toString(36).slice(2,8);
      overlay.innerHTML =
        '<div class="modal-card" role="alertdialog" aria-modal="true" ' +
             (opts.title ? 'aria-labelledby="'+mid+'-t" ' : '') + 'aria-describedby="'+mid+'-m">' +
          (opts.title ? '<h3 class="modal-title" id="'+mid+'-t">'+escapeHtml(opts.title)+'</h3>' : '') +
          '<p class="modal-msg" id="'+mid+'-m"></p>' +
          '<div class="modal-actions">' +
            '<button type="button" class="btn ghost modal-cancel">'+escapeHtml(opts.cancelText || "Cancel")+'</button>' +
            '<button type="button" class="btn '+(opts.danger ? 'danger-solid' : '')+' modal-confirm">'+escapeHtml(opts.confirmText || "Confirm")+'</button>' +
          '</div>' +
        '</div>';
      overlay.querySelector(".modal-msg").textContent = message;
      dialogRoot().appendChild(overlay);
      requestAnimationFrame(function(){ overlay.classList.add("show"); });

      var bgRoot = document.getElementById("appShell").style.display !== "none"
        ? document.getElementById("appShell") : document.getElementById("authScreen");
      bgRoot.setAttribute("aria-hidden", "true");

      // Focus trap: Tab/Shift+Tab cycle only among elements inside the modal,
      // and focus returns to whatever triggered it once the modal closes —
      // without this, Tab can walk focus out into the page behind the overlay.
      var previouslyFocused = document.activeElement;
      var card = overlay.querySelector(".modal-card");
      function focusable(){
        return Array.from(card.querySelectorAll('button, [href], input, select, textarea, [tabindex]:not([tabindex="-1"])'))
          .filter(function(el){ return !el.disabled && el.offsetParent !== null; });
      }

      // A back-gesture/hardware back button had no handler here at all, so it
      // backgrounded the whole app instead of closing the dialog in front of
      // it — unlike Escape, which already closes it correctly. Pushing one
      // history entry on open lets popstate reuse that same Escape close path.
      var closed = false;
      history.pushState({ledgerModal:true}, "");
      function onPopState(){ close(false, true); }
      window.addEventListener("popstate", onPopState);

      function close(result, fromPopState){
        if(closed) return;
        closed = true;
        window.removeEventListener("popstate", onPopState);
        document.removeEventListener("keydown", onKey);
        bgRoot.removeAttribute("aria-hidden");
        overlay.classList.remove("show");
        setTimeout(function(){
          overlay.remove();
          if(previouslyFocused && typeof previouslyFocused.focus === "function"){
            previouslyFocused.focus();
          }
        }, 180);
        // The back button already consumed the pushed entry itself; closing
        // any other way (Escape, Cancel, Confirm, overlay click) still has to
        // consume it so a second back press doesn't just reopen this dialog.
        if(fromPopState){
          resolve(result);
        } else {
          // history.back() is asynchronous — its popstate fires on a later
          // task, not immediately. If we resolved right away, an awaiting
          // caller could open a second showConfirm (as CSV import does:
          // date-order prompt then an import-confirm prompt) and push a new
          // history entry before this back() actually lands. That leaves the
          // stray popstate to land on the NEW dialog instead of this one,
          // silently closing it as "cancelled" before the user ever sees it.
          // Waiting for our own popstate before resolving keeps the two in
          // sync. The fallback timer guards against back() never firing.
          var settled = false;
          function settle(){
            if(settled) return;
            settled = true;
            window.removeEventListener("popstate", onOwnBack);
            clearTimeout(fallback);
            resolve(result);
          }
          function onOwnBack(){ settle(); }
          window.addEventListener("popstate", onOwnBack);
          var fallback = setTimeout(settle, 1000);
          history.back();
        }
      }
      function onKey(ev){
        if(ev.key === "Escape"){ close(false); return; }
        if(ev.key === "Enter"){
          // Respect whichever button actually has focus — a danger dialog
          // deliberately starts focus on Cancel, and Enter must not silently
          // override that safety default by always confirming.
          close(document.activeElement !== overlay.querySelector(".modal-cancel"));
          return;
        }
        if(ev.key === "Tab"){
          var els = focusable();
          if(!els.length) return;
          var first = els[0], last = els[els.length - 1];
          if(ev.shiftKey && document.activeElement === first){
            ev.preventDefault(); last.focus();
          } else if(!ev.shiftKey && document.activeElement === last){
            ev.preventDefault(); first.focus();
          } else if(!card.contains(document.activeElement)){
            // Focus somehow ended up outside the modal (e.g. programmatic
            // focus elsewhere) — pull it back in rather than let Tab escape.
            ev.preventDefault(); first.focus();
          }
        }
      }
      overlay.querySelector(".modal-cancel").addEventListener("click", function(){ close(false); });
      overlay.querySelector(".modal-confirm").addEventListener("click", function(){ close(true); });
      overlay.addEventListener("click", function(ev){ if(ev.target === overlay) close(false); });
      document.addEventListener("keydown", onKey);
      setTimeout(function(){
        overlay.querySelector(opts.danger ? ".modal-cancel" : ".modal-confirm").focus();
      }, 40);
    });
  }

  // Rolls a list of entries into one summary object.
  function summarize(list){
    var workedSum=0, loggedDays=0, dayWeight=0, targetSum=0, diffSum=0, openDays=0;
    var incompleteDays=0, pendingDays=0;
    var shortDays=0, shortSum=0, metDays=0, missedDays=0, ratedDays=0;
    var unclosedDays=0, ratedWorkedSum=0, ratedTargetSum=0;
    list.forEach(function(e){
      var c = computeEntry(e);
      // Every day type that represents actual work rolls up here (see
      // WORKED_TYPES). Leave, sick days and public holidays are excused and
      // contribute nothing, which is correct — they aren't shortfalls.
      //
      // The three figures below are printed side by side on the same card, so
      // they must reconcile: workedSum - targetSum === diffSum, always.
      //
      // Incomplete data — a clock-in with no clock-out (whether it's still
      // running today or was left open on a past day), or a row with no clock
      // times at all — carries no real information about what was worked, so
      // it must not move the bank either way: it's surfaced via
      // incompleteDays so it stays visible, but contributes nothing to
      // workedSum, targetSum or diffSum, the same as a day with no entry at
      // all (which never even reaches this function).
      var runningToday = c.open && e.date === todayStr();
      // An off-day (weekend, or any day outside the configured work days)
      // must not move the average, the bank or the target-accomplished rate
      // either way — logging 20 hours on a Saturday or nothing must have the
      // same effect on these totals: none.
      if(countsAsWorked(e.type) && isScheduled(e.date)){
        if(c.workedMin !== null){
          workedSum += c.workedMin;
          loggedDays++;
          // What the average divides by: a half-day leave is half a day,
          // because its target is half a day's. Divided by whole days, a
          // month with one half day read 7h 49m against an 8h target while
          // the bank beside it said +1h 52m -- both true, and contradictory
          // to anyone reading them (owner, 2026-11-19). Over these weights
          // the target per day stays the day's own (8h), and
          // (avgMin - target) x dayWeight is exactly diffSum.
          dayWeight += c.half ? 0.5 : 1;
          targetSum += c.targetMin;
          diffSum   += (c.diffMin !== null ? c.diffMin : 0);
        } else if(!runningToday){
          incompleteDays++;
        }
      }
      if(c.open) openDays++;

      // The Shortfall tab cares about one thing: did the day reach its target
      // hours — not when the person clocked in or out. shortfallState() below
      // decides how each day is treated, and the tab's flagged-days table asks
      // it too, so the cards and the list cannot disagree about a day.
      //
      // ratedWorkedSum/ratedTargetSum are that tab's "% accomplished", over
      // exactly the days it rates. workedSum/targetSum above can't serve: they
      // leave out blank rows and unlogged days, which the tab counts as short,
      // so the percentage could read 100% beside a list of short days.
      var sf = shortfallState(e, c);
      if(sf === "pending"){
        pendingDays++;
      } else if(sf === "unclosed"){
        unclosedDays++;
      } else if(sf === "rated"){
        ratedDays++;
        var worked = c.workedMin !== null ? c.workedMin : 0;
        ratedWorkedSum += worked;
        ratedTargetSum += c.targetMin;
        var short = c.targetMin - worked;
        if(short > 0){
          shortDays++; shortSum += short;
          if(worked === 0) missedDays++; // nothing logged at all, not just short
        } else metDays++;
      }
    });
    return {
      workedSum:workedSum, loggedDays:loggedDays, dayWeight:dayWeight, targetSum:targetSum,
      diffSum:diffSum, openDays:openDays, incompleteDays:incompleteDays,
      avgMin: dayWeight ? workedSum/dayWeight : 0,
      shortDays:shortDays, shortSum:shortSum, metDays:metDays, missedDays:missedDays,
      ratedDays:ratedDays, pendingDays:pendingDays, unclosedDays:unclosedDays,
      ratedWorkedSum:ratedWorkedSum, ratedTargetSum:ratedTargetSum,
      metRate: ratedDays ? (metDays/ratedDays)*100 : null,
      avgShortMin: shortDays ? shortSum/shortDays : 0
    };
  }

  // Where one day stands on the Shortfall tab:
  //   none     -- nothing owed that day (leave, WFH, a day off)
  //   pending  -- today or later with no hours yet: the day isn't over
  //   unclosed -- clocked in on an earlier day and never clocked out. The
  //               hours are unknown, not zero, so the day is neither met nor
  //               short until the clock-out is added (the reminder banner asks
  //               for it). This tab used to count it as "nothing logged at
  //               all" while its own % figure left it out, so the two
  //               contradicted each other.
  //   rated    -- judged: it met its target or fell short. A blank row and an
  //               unlogged workday (see unloggedWorkdays) are rated as a full
  //               day short.
  function shortfallState(e, c){
    if(!(c.targetMin > 0)) return "none";
    if(c.workedMin !== null) return "rated";
    if(e.date >= todayStr()) return "pending";
    if(e.clockIn && !e.clockOut) return "unclosed";
    return "rated";
  }

  // Scheduled workdays in [from, to] with no entry at all, as blank Regular
  // rows marked `unlogged` -- for the Shortfall tab and nowhere else. The
  // overtime figure and the averages count logged days only, by decision.
  // Before this, the tab only ever saw days that had a row, so a day nobody
  // logged at all was invisible, and the tab could say every day met its
  // target across a month of gaps.
  //
  // Starts no earlier than the person's first entry, so the weeks before they
  // began using the app don't read as missed, and stops at yesterday, since
  // today isn't over. An empty from/to means "as far as those bounds allow".
  function unloggedWorkdays(from, to){
    if(!entries.length) return [];
    var have = {}, first = entries[0].date;
    entries.forEach(function(e){ have[e.date] = true; if(e.date < first) first = e.date; });
    var last = dayBefore(todayStr());
    if(!from || from < first) from = first;
    if(!to || to > last) to = last;
    var out = [];
    for(var d = dateFromStr(from), n = 0; dateToStr(d) <= to && n < 4000; d.setDate(d.getDate() + 1), n++){
      var ds = dateToStr(d);
      if(!have[ds] && isScheduled(ds)){
        out.push({date:ds, clockIn:"", clockOut:"", type:"regular", note:"", unlogged:true});
      }
    }
    return out;
  }
  function groupBy(list, keyFn){
    var out = {};
    list.forEach(function(e){
      var k = keyFn(e.date);
      if(!out[k]) out[k] = [];
      out[k].push(e);
    });
    return out;
  }

  // ---------- Header Admin button ----------
  // Not a tab: the tab strip is views of attendance, and this manages the
  // organisation. Employees never see the button, and renderAdmin() refuses to
  // paint for a non-admin regardless of how the panel was opened.
  onId("adminBtn", "click", function(){
    if(!isAdmin) return;
    activateTab("admin");
    var card = document.getElementById("tabContentCard");
    if(card) card.scrollIntoView({behavior:"smooth", block:"start"});
  });

  // The phone header's Team button. Through the real tab button, like every
  // other nav surface, so the admin guard and the render live in one place.
  onId("teamBtn", "click", function(){
    if(!isAdmin) return;
    var realTab = document.querySelector('.tab-btn[data-tab="team"]');
    if(realTab) realTab.click();
  });

  // ---------- Settings UI ----------
  function buildDayPicker(){
    var wrap = document.getElementById("dayPicker");
    wrap.innerHTML = DAY_NAMES.map(function(name, i){
      // "Sun" on screen so the week fits one row on a phone; the full name
      // for screen readers and as the tooltip.
      return '<input type="checkbox" id="wd'+i+'" value="'+i+'"><label for="wd'+i+'" title="'+DAY_FULL[i]+'">' +
        '<span aria-hidden="true">'+name+'</span><span class="visually-hidden">'+DAY_FULL[i]+'</span></label>';
    }).join("");
  }
  // ---------- Push notifications ----------
  // Subscribing is a property of this browser and the signed-in user, not of
  // whoever an admin might currently be viewing — refreshPushToggle() below
  // hides the whole row unless isOwnData, the same restriction the profile
  // name form uses.
  function urlBase64ToUint8Array(base64String){
    var padding = "=".repeat((4 - base64String.length % 4) % 4);
    var base64 = (base64String + padding).replace(/-/g, "+").replace(/_/g, "/");
    var raw = atob(base64);
    var arr = new Uint8Array(raw.length);
    for(var i=0;i<raw.length;i++) arr[i] = raw.charCodeAt(i);
    return arr;
  }
  function pushSupported(){
    return "serviceWorker" in navigator && "PushManager" in window && "Notification" in window;
  }
  // Excludes Chrome, Firefox, Edge, and their iOS builds (crios/fxios/edgios),
  // all of which include the literal word "Safari" in their user agent too —
  // a bare /safari/i test would misclassify most non-Safari traffic as Safari.
  function isSafariBrowser(){
    return /^((?!chrome|android|crios|fxios|edgios|opios).)*safari/i.test(navigator.userAgent || "");
  }
  // True once launched from an installed icon rather than a plain browser tab
  // — the Home Screen (iOS/iPadOS "Add to Home Screen") or Dock (macOS
  // "Add to Dock") equivalent of installing a PWA. Apple requires this before
  // window.PushManager exists in Safari at all; navigator.standalone is the
  // older iOS-only signal, display-mode: standalone the modern cross-browser
  // one that also covers macOS Dock apps — checked together for both eras.
  function isStandaloneDisplay(){
    return (window.matchMedia && window.matchMedia("(display-mode: standalone)").matches) ||
      navigator.standalone === true;
  }
  async function currentPushSubscription(){
    if(!pushSupported()) return null;
    try{
      // navigator.serviceWorker.ready does not reject when there is no worker
      // to become ready -- it never settles at all. Every caller here is a
      // read ("is this browser subscribed?") whose answer is "no" if the
      // worker is not up, so waiting forever for it is strictly worse than
      // answering. Callers that need a registration to act on (subscribing)
      // still await it directly and are allowed to wait.
      var reg = await Promise.race([
        navigator.serviceWorker.ready,
        new Promise(function(resolve){ setTimeout(function(){ resolve(null); }, 3000); })
      ]);
      if(!reg) return null;
      return await reg.pushManager.getSubscription();
    }catch(e){ return null; }
  }
  // Whether a subscription the browser is already holding belongs to the key
  // this app signs with now. options.applicationServerKey is the raw 65-byte
  // P-256 point the subscription was created with; VAPID_PUBLIC_KEY is the
  // same value base64url-encoded, so the comparison is byte-for-byte after
  // decoding. Browsers that do not expose PushSubscription.options (older
  // Safari) return true rather than throwing away a subscription that is
  // probably fine -- an unnecessary re-subscribe there costs a permission-free
  // round trip, while a wrong "false" would loop.
  function subscriptionMatchesKey(sub){
    try{
      var raw = sub.options && sub.options.applicationServerKey;
      if(!raw) return true;
      var a = new Uint8Array(raw);
      var b = urlBase64ToUint8Array(VAPID_PUBLIC_KEY);
      if(a.length !== b.length) return false;
      for(var i = 0; i < a.length; i++){ if(a[i] !== b[i]) return false; }
      return true;
    }catch(e){ return true; }
  }

  // pushManager.subscribe() reports the interesting failures as one opaque
  // sentence -- Chrome's is "Registration failed - push service error" -- and
  // that string was being shown to the person as-is. It names no cause and no
  // next step, and the most common cause is not the app at all: each browser
  // registers with its own vendor's push service (Chrome and Edge with
  // Google's, Firefox with Mozilla's, Safari with Apple's), and a network that
  // cannot reach that particular service fails exactly here while every other
  // part of the app keeps working.
  function describeSubscribeFailure(err){
    var msg = String((err && (err.message || err.name)) || "");
    var vendor = /edg\//i.test(navigator.userAgent) ? "Microsoft and Google's"
      : /chrome|chromium|crios/i.test(navigator.userAgent) ? "Google's"
      : /firefox|fxios/i.test(navigator.userAgent) ? "Mozilla's"
      : isSafariBrowser() ? "Apple's"
      : "your browser vendor's";
    if(/push service error|Registration failed|AbortError/i.test(msg)){
      return "This browser couldn't register with its push service (" + vendor +
        "). That is usually the network rather than this app — a firewall, VPN, " +
        "or corporate Wi-Fi blocking it. Try another network, or a different " +
        "browser: each one uses a different push service, so one often works " +
        "where another doesn't.";
    }
    if(/NotAllowedError|permission/i.test(msg)){
      return "Your browser blocked the notification permission for this site. " +
        "Allow it in the site settings next to the address bar, then try again.";
    }
    if(/NotSupportedError/i.test(msg)){
      return "This browser can't do push notifications here. On iPhone or iPad " +
        "the app has to be added to the Home Screen first.";
    }
    return msg || "The browser couldn't set up notifications on this device.";
  }

  async function subscribeToPush(){
    if(!pushSupported()) throw explainedError("Push notifications aren't supported in this browser.");
    var perm = await Notification.requestPermission();
    if(perm !== "granted"){
      throw explainedError(perm === "denied"
        ? "Notifications are blocked for this site in your browser."
        : "Permission wasn't granted.");
    }
    var reg = await navigator.serviceWorker.ready;
    var sub = await reg.pushManager.getSubscription();
    // An existing subscription is only reusable if it was created with the
    // key this app is still using. Reusing one made with a different one --
    // a rotated VAPID pair, a project the browser was pointed at before --
    // produces a subscription send-push can never deliver to, because the
    // signature it makes with the current private key will not verify against
    // the key the push service recorded. Worse, it fails silently: the
    // toggle switches on, a row is written, and nothing ever arrives.
    if(sub && !subscriptionMatchesKey(sub)){
      try{ await supabase.from("push_subscriptions").delete().eq("endpoint", sub.endpoint); }catch(e){}
      try{ await sub.unsubscribe(); }catch(e){}
      sub = null;
    }
    if(!sub){
      try{
        sub = await reg.pushManager.subscribe({
          userVisibleOnly: true,
          applicationServerKey: urlBase64ToUint8Array(VAPID_PUBLIC_KEY)
        });
      }catch(err){
        throw explainedError(describeSubscribeFailure(err));
      }
    }
    var json = sub.toJSON();
    var res = await supabase.from("push_subscriptions").upsert({
      user_id: currentUser.id,
      endpoint: json.endpoint,
      p256dh: json.keys.p256dh,
      auth: json.keys.auth,
      user_agent: navigator.userAgent
    }, {onConflict:"endpoint"});
    if(res.error) throw res.error;
  }
  async function unsubscribeFromPush(){
    var sub = await currentPushSubscription();
    if(!sub) return;
    // Delete the row before unsubscribing the browser API, not after — if the
    // delete fails (offline), the leftover row still names a subscription
    // that still exists, rather than one nothing could ever find again to
    // clean up.
    try{ await supabase.from("push_subscriptions").delete().eq("endpoint", sub.endpoint); }catch(e){}
    await sub.unsubscribe();
  }
  // The same thing on the way out of the account (see the sign-out handler).
  // Its own function because sign-out cannot wait the way a settings toggle
  // can: currentPushSubscription() gives a service worker three seconds to
  // start, and getRegistration() answers at once with whatever is there. A
  // worker that is not up by the time someone signs out has no subscription
  // to remove. Signing back in puts the registration back without asking, for
  // as long as the browser's own permission still stands (pushStateHere).
  async function dropPushForThisDevice(){
    if(!pushSupported()) return;
    var reg = await navigator.serviceWorker.getRegistration();
    if(!reg || !reg.pushManager) return;
    var sub = await reg.pushManager.getSubscription();
    if(!sub) return;
    try{ await supabase.from("push_subscriptions").delete().eq("endpoint", sub.endpoint); }catch(e){}
    try{ await sub.unsubscribe(); }catch(e){}
  }
  // Async DOM refresh, called fire-and-forget from refreshSettingsPanel() the
  // same way refreshSettingsPanel() is from renderAll() — checking subscription
  // state is inherently async and the rest of that panel's repaint is not.
  // Same shape of label send-push writes into push_deliveries, computed here
  // for the person's own device list. Order matters: every Chromium browser
  // also says "Safari", and Edge and Opera both also say "Chrome".
  function deviceLabelFor(ua){
    if(!ua) return "Unrecognised device";
    var browser = /Edg\//.test(ua) ? "Edge"
      : /OPR\/|Opera/.test(ua) ? "Opera"
      : /Firefox\//.test(ua) ? "Firefox"
      : /Chrome\//.test(ua) ? "Chrome"
      : /Safari\//.test(ua) ? "Safari"
      : null;
    var os = /iPhone/.test(ua) ? "iPhone"
      : /iPad/.test(ua) ? "iPad"
      : /Android/.test(ua) ? "Android"
      : /Mac OS X|Macintosh/.test(ua) ? "Mac"
      : /Windows/.test(ua) ? "Windows"
      : /Linux/.test(ua) ? "Linux"
      : null;
    if(browser && os) return browser + " on " + os;
    return browser || os || "Unrecognised device";
  }
  function isIOS(){ return /iPhone|iPad|iPod/.test(navigator.userAgent || ""); }
  function isAndroid(){ return /Android/.test(navigator.userAgent || ""); }
  // iPadOS Safari calls itself a Mac. A Mac has no touch screen; an iPad does.
  function isIPadAsMac(){
    return /Macintosh/.test(navigator.userAgent || "") && (navigator.maxTouchPoints || 0) > 1;
  }

  // How to get notifications working on the device the person is holding.
  // Every platform's answer is different and none of them is guessable, which
  // is why the generic "enable notifications in your settings" that most apps
  // print here is worth nothing on the two platforms most people read it on.
  function enableInstructionsFor(){
    if(isIOS() || isIPadAsMac()){
      return "On iPhone and iPad, notifications only work once this app is on your Home Screen: " +
        "open it in Safari, tap the Share icon, choose \"Add to Home Screen\", then open it from " +
        "that icon and turn this on. Notifications must also be allowed for it in iOS Settings → Notifications.";
    }
    if(isAndroid()){
      return "On Android, turn this on and accept the permission your browser asks for. If no prompt " +
        "appears, check Android Settings → Apps → your browser → Notifications, and make sure " +
        "notifications are allowed for this site. Installing the app (your browser's menu → " +
        "\"Install app\" or \"Add to Home screen\") makes them more reliable.";
    }
    if(isSafariBrowser() && !isStandaloneDisplay()){
      return "Safari only supports notifications for an installed app: on a Mac, Safari's File menu → " +
        "Add to Dock. Then open it from there and check back here.";
    }
    return "Turn this on and accept the permission your browser asks for. If nothing appears, check " +
      "this site's notification permission next to the address bar.";
  }

  // Own data goes straight at push_subscriptions, which RLS already scopes to
  // its owner. Viewing someone else's Settings goes through
  // admin_list_user_push_devices() instead — same fields, admin-gated in the
  // database (see 20260909210000_admin_view_user_push_devices.sql) — so an
  // admin troubleshooting "I'm not getting notified" can actually see whether
  // that person has a device registered at all, not just their own.
  var myPushDeviceCount = 0;
  async function refreshPushDevices(){
    var wrap = document.getElementById("pushDevicesWrap");
    var list = document.getElementById("pushDevicesList");
    var hint = document.getElementById("pushDevicesHint");
    if(!wrap || !list) return;
    var who = viewedProfile ? (viewedProfile.full_name || viewedProfile.email) : "this person";
    var possessive = isOwnData ? "your" : who + "'s";
    var pronounObj = isOwnData ? "you" : "them";

    var rows;
    try{
      if(isOwnData){
        var res = await supabase.from("push_subscriptions")
          .select("endpoint,user_agent,created_at")
          .eq("user_id", currentUser.id)
          .order("created_at", {ascending:false});
        if(res.error) throw res.error;
        rows = res.data || [];
      } else {
        var res2 = await supabase.rpc("admin_list_user_push_devices", {target_id: viewedUserId});
        if(res2.error) throw res2.error;
        rows = res2.data || [];
      }
    }catch(err){ wrap.hidden = true; return; }

    // Shown as soon as the rows are in hand, before asking the browser which
    // of them is the current device. That question goes through
    // navigator.serviceWorker.ready, which simply never resolves when no
    // worker is registered -- and with the reveal sequenced after it, the
    // whole panel stayed hidden on exactly the devices most likely to have a
    // registration problem. Which device you are on is a refinement of this
    // list; the list itself does not depend on it, and it is only ever asked
    // for your own -- there is no "your browser" to check against someone
    // else's list.
    wrap.hidden = false;
    document.getElementById("pushDevicesSubhead").textContent =
      isOwnData ? "Your devices" : who + "'s devices";

    // Published for the Notifications nav row, which answers "where will these
    // actually arrive" without opening the section. Set here rather than
    // re-queried there: this function has already paid for the round trip.
    if(isOwnData) myPushDeviceCount = rows.length;
    if(!rows.length){
      list.innerHTML = '<p class="settings-hint" style="margin:0;">No devices yet — notifications ' +
        'would not reach ' + escapeHtml(pronounObj) + ' anywhere.</p>';
      // No how-to here. It repeated, word for word, what the line under the
      // switch already says where that matters (an iPhone not yet on the Home
      // Screen), and told a person whose switch is blocked to "turn this on".
      hint.textContent = "";
      return;
    }

    // Drawn from the rows alone. Which one is the device in your hand comes
    // from the browser and is marked on afterwards, because that lookup can
    // take seconds (or, with no service worker registered, never answer) and
    // the list is worth more immediately than it is complete.
    list.innerHTML = rows.map(function(r){
      return '<div class="push-device" data-endpoint="'+escapeAttr(r.endpoint)+'">'+
        '<div class="push-device-main">'+
          '<span class="push-device-name">'+escapeHtml(deviceLabelFor(r.user_agent))+'</span>'+
          '<div class="push-device-since">Added '+escapeHtml(fmtRelative(r.created_at))+'</div>'+
        '</div>'+
        '<button type="button" class="btn ghost small" data-forget-device="'+
          escapeAttr(r.endpoint)+'">Remove</button>'+
      '</div>';
    }).join("");

    // The sentence this whole block exists for, and it does not depend on
    // which device is which either -- so it is written before the wait, not
    // after it.
    hint.textContent = rows.length === 1
      ? "This is the only device that will receive them. Notifications are per device — " +
        (isOwnData ? "open this app on your phone and turn them on there too."
          : "another device of " + possessive + " needs its own.")
      : "Notifications go to these " + rows.length + " devices. Any device not listed here — " +
        "another phone, another browser — will not receive them until " +
        (isOwnData ? "you turn them on there too." : "they turn them on there too.");

    // Which one is the device in your own hand only means anything for your
    // own list -- there is no browser here to compare an admin's endpoint
    // against when the list is someone else's.
    if(!isOwnData) return;
    var here = await currentPushSubscription();
    if(here){
      var mine = list.querySelector('.push-device[data-endpoint="'+CSS.escape(here.endpoint)+'"]');
      if(mine){
        var name = mine.querySelector(".push-device-name");
        if(name) name.insertAdjacentHTML("afterend", '<span class="push-device-here">This device</span>');
        // Removing the device you are reading this on would leave the toggle
        // above saying "on" for a subscription that no longer exists. Turning
        // it off is what that toggle is for.
        var rm = mine.querySelector("[data-forget-device]");
        if(rm) rm.remove();
      }
    }

  }
  onId("pushDevicesList", "click", async function(ev){
    var btn = ev.target.closest("[data-forget-device]");
    if(!btn) return;
    var who = viewedProfile ? (viewedProfile.full_name || viewedProfile.email) : "this person";
    if(!(await showConfirm(isOwnData
      ? "Stop sending notifications to that device?"
      : "Stop sending notifications to that device of " + who + "'s?",
      {title:"Remove device?", confirmText:"Remove"}))) return;
    btn.disabled = true;
    try{
      var endpoint = btn.getAttribute("data-forget-device");
      if(isOwnData){
        var res = await supabase.from("push_subscriptions").delete().eq("endpoint", endpoint);
        if(res.error) throw res.error;
      } else {
        var res3 = await supabase.rpc("admin_delete_user_push_device",
          {target_id: viewedUserId, target_endpoint: endpoint});
        if(res3.error) throw res3.error;
      }
      await refreshPushDevices();
    }catch(err){
      showToast("Couldn't remove that device: " + friendlyError(err), "error");
      btn.disabled = false;
    }
  });

  async function refreshPushToggle(){
    var row = document.getElementById("pushToggleRow");
    if(!row) return;
    // The toggle itself only ever makes sense for your own browser — there is
    // no such thing as switching on push for a device you are not holding —
    // but the device list below it is a separate question ("does this person
    // have one registered at all") that refreshPushDevices() now answers for
    // an admin too, so it still has to run on this path rather than bailing
    // out with it.
    row.hidden = !isOwnData;
    var hint = document.getElementById("pushStatusHint");
    // The status line sits under the switch list rather than inside the row,
    // so it has to be hidden with the row.
    if(!isOwnData){ hint.hidden = true; await refreshPushDevices(); return; }

    var box = document.getElementById("sPushEnabled");
    if(!pushSupported()){
      box.checked = false; box.disabled = true;
      hint.hidden = false;
      // The generic message is true but useless for the single largest cause
      // of it: Safari on an Apple device that hasn't been installed yet.
      // window.PushManager genuinely does not exist there until it is — no
      // permission prompt, no error, just absent — so naming the exact fix
      // (Dock on Mac, Home Screen on iPhone/iPad) turns a dead end into
      // something they can actually act on.
      // iPhone reaches this branch too, not just Mac Safari: window.PushManager
      // genuinely does not exist there until the app is on the Home Screen, so
      // the answer is the install step, not "unsupported".
      hint.textContent = (isIOS() || isAndroid() || isSafariBrowser())
        ? enableInstructionsFor()
        : "Push notifications aren't supported in this browser.";
      refreshPushDevices();
      return;
    }
    if(Notification.permission === "denied"){
      box.checked = false; box.disabled = true;
      hint.hidden = false;
      hint.textContent = "Blocked in your browser's settings. Allow notifications for this site there." +
        (isIOS() || isAndroid() ? " On a phone, check the phone's own notification settings too." : "");
      setNavDesc("cnavDescNotificationsSelf", "Notifications blocked", true);
      refreshPushDevices();
      return;
    }
    box.disabled = false;
    hint.hidden = true;
    box.checked = !!(await currentPushSubscription());
    // The toggle answers "is this browser subscribed". The list answers "where
    // will notifications actually arrive", which is the question people think
    // the toggle is answering.
    await refreshPushDevices();
    setNavDesc("cnavDescNotificationsSelf", box.checked
      ? (myPushDeviceCount === 1 ? "On · 1 device" : "On · " + myPushDeviceCount + " devices")
      : "Notifications off on this device");
  }
  onId("sPushEnabled", "change", async function(){
    var box = this;
    box.disabled = true;
    try{
      if(box.checked) await subscribeToPush();
      else await unsubscribeFromPush();
    }catch(err){
      showToast("Couldn't update push notifications: " + friendlyError(err), "error");
    }
    await refreshPushToggle();
  });

  // The two reminder switches save the moment they move. They used to wait
  // for Save Settings beside a notifications switch that did not, which is
  // the mix NN/g's toggle guidance warns against: nobody can tell which
  // switch has taken effect. Only this one field is written, so half-typed
  // Schedule edits are neither saved by this nor wiped by it.
  //
  // Your own goes through set_my_reminder(), the one write an employee has
  // into their settings row now that schedules are set by admins: it changes
  // exactly this key and nothing else. An admin looking at someone else
  // writes their row directly, over the schedule as last saved.
  async function saveReminderChoice(box, key, name){
    var on = box.checked;
    function undo(msg){ box.checked = !on; showToast(msg, "error"); }
    if(!isAdmin && !isOwnData) return undo("You can only change your own reminders.");
    if(dataLoadFailed()) return undo("These settings didn't load, so this can't be saved yet. Use Try Again at the top of the screen first.");
    if(deviceCopyShowing && isOwnData) return undo("This is the copy saved on this device. Wait for the app to reconnect, then try again.");
    var patch = {}; patch[key] = on;
    var updated = normalizeSettings(Object.assign({}, settings, patch));
    var forUser = viewedUserId;
    var own = isOwnData;
    box.disabled = true;
    try{
      if(own){
        var res = await supabase.rpc("set_my_reminder", {p_key: key, p_on: on});
        if(res.error) throw res.error;
      } else {
        await sbSaveSettings(forUser, updated);
      }
      // Still looking at the same person: keep the in-memory copy in step.
      if(viewedUserId === forUser) settings = updated;
      if(teamSettingsCache) teamSettingsCache[forUser] = updated;
      showToast(name + (on ? " on." : " off."), "success");
    }catch(err){
      undo("Couldn't save the " + name.toLowerCase() + ": " + friendlyError(err));
    }finally{
      box.disabled = false;
    }
  }
  onId("sRemindIn", "change", function(){ saveReminderChoice(this, "remindClockIn", "Clock-in reminder"); });
  onId("sRemindOut", "change", function(){ saveReminderChoice(this, "remindClockOut", "Clock-out reminder"); });

  // ---------- Passkeys ----------
  // Supabase Auth's own passkeys (WebAuthn, opted into at createClient): sign
  // in with Face ID, Touch ID, a fingerprint or the device PIN instead of a
  // password. The password keeps working; a passkey is an extra way in, added
  // from Settings -> Sign-in & Security once signed in. Sign-in needs no email first:
  // the device finds the account from the passkey it holds.
  var passkeysFor = null;       // user id the list below was loaded for
  var passkeyRows = null;       // the signed-in person's passkeys, once loaded
  var passkeyLoadError = null;

  function passkeysSupported(){
    return !!(window.PublicKeyCredential && navigator.credentials &&
      typeof navigator.credentials.create === "function" &&
      typeof navigator.credentials.get === "function");
  }
  // What this device calls unlocking with a passkey, and the glyph for it.
  // A guess from the platform, since a page cannot ask which sensor exists:
  // Face ID covers every iPhone sold for years, and the label is only the
  // name on the button -- the device's own prompt says what it really uses.
  // label: the name on the sign-in button. setting: the Settings section and
  // its buttons, so nobody has to know the word "passkey". signin: the thing
  // as a noun in a sentence ("Face ID sign-in isn't switched on yet").
  function biometricKind(){
    var ua = navigator.userAgent || "";
    if(isIOS() || isIPadAsMac()) return {label:"Face ID", icon:"face", setting:"Face ID", signin:"Face ID sign-in"};
    if(/Macintosh/.test(ua)) return {label:"Touch ID", icon:"fingerprint", setting:"Touch ID", signin:"Touch ID sign-in"};
    if(isAndroid()) return {label:"Fingerprint", icon:"fingerprint", setting:"Fingerprint Sign-In", signin:"Fingerprint sign-in"};
    if(/Windows/.test(ua)) return {label:"Windows Hello", icon:"face", setting:"Windows Hello", signin:"Windows Hello sign-in"};
    return {label:"Passkey", icon:"key", setting:"Passkeys", signin:"Passkey sign-in"};
  }
  // Names the Settings section, its menu row and its buttons after this
  // device's sensor. Run once at start-up; the markup holds the generic text.
  function nameBiometricSettings(){
    var bio = biometricKind();
    // A group inside Settings > Sign-in & Security.
    var head = document.getElementById("passkeyTitle");
    if(head) head.textContent = bio.setting;
    var intro = document.getElementById("passkeyIntro");
    if(intro) intro.textContent = (bio.icon === "key"
      ? "Sign in with your device's fingerprint, face or PIN"
      : "Sign in with " + biometricPhrase()) + " instead of typing your password.";
    var add = document.getElementById("passkeyAddBtn");
    if(add) add.textContent = passkeyAddLabel();
    var others = document.getElementById("passkeyOthers");
    if(others) others.textContent = "Only the person themselves can set up " + bio.signin + ".";
  }
  function passkeyAddLabel(){
    var bio = biometricKind();
    return bio.icon === "key" ? "Set Up a Passkey" : "Set Up " + bio.label;
  }
  function passkeyErrCode(err){
    return (err && (err.code || err.error_code)) || "";
  }
  // Closing the device's own prompt is someone changing their mind, not a
  // failure, and says nothing.
  function passkeyCancelled(err){
    var code = passkeyErrCode(err), name = (err && err.name) || "";
    var cause = (err && err.cause && err.cause.name) || "";
    return code === "ERROR_CEREMONY_ABORTED" || name === "NotAllowedError" || name === "AbortError" ||
      cause === "NotAllowedError" || cause === "AbortError";
  }
  function passkeyErrorText(err){
    var code = passkeyErrCode(err);
    var bio = biometricKind();
    if(code === "passkey_disabled") return bio.signin + " isn't switched on for this app yet.";
    if(code === "webauthn_credential_not_found")
      return "That " + bio.signin + " was removed from your account. Sign in with your password, " +
        "then set it up again under Settings \u2192 Sign-in & Security.";
    if(code === "webauthn_challenge_expired" || code === "webauthn_challenge_not_found")
      return "That took too long. Please try again.";
    if(code === "webauthn_credential_exists" || code === "ERROR_AUTHENTICATOR_PREVIOUSLY_REGISTERED")
      return bio.label === "Passkey" ? "This device is already set up for your account."
        : bio.label + " is already set up on this device.";
    if(code === "too_many_passkeys")
      return "Your account has the most saved sign-ins it can hold. Remove one you no longer use first.";
    return friendlyError(err);
  }

  // Loaded once per signed-in person; force after adding or removing one.
  async function loadPasskeys(force){
    if(!currentUser || !supabaseConfigured) return;
    if(force || passkeysFor !== currentUser.id){
      var who = currentUser.id;
      passkeysFor = who;
      try{
        var res = await supabase.auth.passkey.list();
        if(res.error) throw res.error;
        if(!currentUser || currentUser.id !== who) return;
        passkeyRows = res.data || []; passkeyLoadError = null;
      }catch(err){
        if(!currentUser || currentUser.id !== who) return;
        passkeyRows = null; passkeyLoadError = err;
      }
    }
    renderPasskeys();
  }
  function renderPasskeys(){
    var own = document.getElementById("passkeyOwn");
    if(!own) return;
    document.getElementById("passkeyOthers").hidden = isOwnData;
    own.hidden = !isOwnData;
    if(!isOwnData) return;
    var bio = biometricKind();

    var add = document.getElementById("passkeyAddBtn");
    var hint = document.getElementById("passkeyHint");
    var wrap = document.getElementById("passkeyListWrap");
    var list = document.getElementById("passkeyList");
    var blocked = "";
    if(!passkeysSupported()) blocked = "This browser can't use Face ID or fingerprint sign-in. Open the app on your phone, or in Safari, Chrome or Edge.";
    else if(passkeyErrCode(passkeyLoadError) === "passkey_disabled") blocked = passkeyErrorText(passkeyLoadError);
    add.hidden = !!blocked;
    hint.hidden = !blocked && !passkeyLoadError;
    hint.textContent = blocked || (passkeyLoadError ? "Couldn't check whether " + bio.signin + " is set up. " + friendlyError(passkeyLoadError) : "");

    var rows = passkeyRows || [];
    wrap.hidden = !rows.length;
    // The Sign-in & Security row says whether it is set up, in this
    // device's own word for it (never "passkey" on an iPhone).
    setNavDesc("cnavDescSecurity", blocked || passkeyLoadError
      ? "Password"
      : "Password \u00b7 " + bio.setting + (rows.length ? " on" : " off"));
    list.innerHTML = rows.map(function(r){
      var used = r.last_used_at ? "Last used " + fmtRelative(r.last_used_at) : "Not used yet";
      return '<div class="push-device">' +
        '<div class="push-device-main">' +
          '<span class="push-device-name" dir="auto">' + escapeHtml(r.friendly_name || "This device") + '</span>' +
          '<div class="push-device-since">Added ' + escapeHtml(fmtRelative(r.created_at)) + ' · ' + escapeHtml(used) + '</div>' +
        '</div>' +
        '<button type="button" class="btn ghost small" data-passkey-remove="' + escapeAttr(r.id) + '">Remove</button>' +
      '</div>';
    }).join("");
  }

  onId("passkeyAddBtn", "click", async function(){
    var btn = this;
    btn.disabled = true;
    btn.textContent = "Waiting for your device…";
    try{
      var res = await supabase.auth.registerPasskey();
      if(res.error) throw res.error;
      showToast(biometricKind().signin + " is set up. Next time, tap " + biometricKind().label + " on the sign-in screen.", "success");
      await loadPasskeys(true);
    }catch(err){
      if(!passkeyCancelled(err)) showToast("Couldn't set up " + biometricKind().label + ": " + passkeyErrorText(err), "error");
    }finally{
      btn.textContent = passkeyAddLabel();
      btn.disabled = false;
    }
  });
  onId("passkeyList", "click", async function(ev){
    var btn = ev.target.closest("[data-passkey-remove]");
    if(!btn) return;
    var where = btn.closest(".push-device").querySelector(".push-device-name").textContent;
    if(!(await showConfirm("Devices that use " + where + " won't be able to sign in this way any more. " +
        "Your password still works. Your device may still list it in its saved passwords until you delete it there.",
        {title:"Remove " + biometricKind().signin + "?", confirmText:"Remove"}))) return;
    btn.disabled = true;
    try{
      var res = await supabase.auth.passkey.delete({passkeyId: btn.getAttribute("data-passkey-remove")});
      if(res.error) throw res.error;
      await loadPasskeys(true);
    }catch(err){
      showToast("Couldn't remove it: " + passkeyErrorText(err), "error");
      btn.disabled = false;
    }
  });

  // ---------- Settings > Sign-in & Security ----------
  // How you get into your account, in one place: the address you sign in
  // with, your password, Face ID / fingerprint sign-in (above), and signing
  // out the other devices. All of it belongs to the signed-in person; an
  // admin looking at someone else is told who can change it and how to send
  // them a reset link instead.
  function refreshSecurityPanel(){
    var own = isOwnData;
    var who = viewedProfile ? (viewedProfile.full_name || viewedProfile.email) : "This person";
    var email = own ? (currentUser && currentUser.email) : (viewedProfile && viewedProfile.email);
    var label = document.getElementById("securityEmailLabel");
    if(label) label.textContent = own ? "You sign in as" : who + " signs in as";
    var emailEl = document.getElementById("securityEmail");
    if(emailEl) emailEl.textContent = email || "—";
    var mine = document.getElementById("securityOwn");
    if(mine) mine.hidden = !own;
    var others = document.getElementById("securityOthers");
    if(others){
      others.hidden = own;
      others.textContent = own ? "" : "Only " + who + " can change their password. To send them a reset link, use Admin › People › Reset Password.";
    }
    var sessions = document.getElementById("securitySessions");
    if(sessions) sessions.hidden = !own;
    var user = document.getElementById("changePasswordUser");
    if(user) user.value = (currentUser && currentUser.email) || "";
    if(!own) closeChangePassword();
  }

  function openChangePassword(){
    var form = document.getElementById("changePasswordForm");
    var open = document.getElementById("changePasswordOpenBtn");
    if(!form) return;
    form.hidden = false;
    if(open){ open.hidden = true; open.setAttribute("aria-expanded", "true"); }
    document.getElementById("currentPassword").focus();
  }
  function closeChangePassword(){
    var form = document.getElementById("changePasswordForm");
    var open = document.getElementById("changePasswordOpenBtn");
    if(!form) return;
    form.reset();
    document.getElementById("changePasswordUser").value = (currentUser && currentUser.email) || "";
    setAuthMsg("changePasswordError", "");
    form.hidden = true;
    if(open){ open.hidden = false; open.setAttribute("aria-expanded", "false"); }
  }
  onId("changePasswordOpenBtn", "click", openChangePassword);
  onId("changePasswordCancelBtn", "click", closeChangePassword);

  // A change needs the current password (OWASP ASVS 2.1.6), checked here by
  // signing in with it: that works whatever the project's settings are, and
  // leaves a freshly signed-in session, which is what Supabase's "secure
  // password change" asks for. A SIGNED_IN for the person already signed in
  // is ignored by the auth handler, so nothing reloads. current_password also
  // rides along to updateUser, so a project that checks it server-side does.
  onId("changePasswordForm", "submit", async function(ev){
    ev.preventDefault();
    setAuthMsg("changePasswordError", "");
    if(!currentUser || !isOwnData) return;
    var current = document.getElementById("currentPassword").value;
    var pw = document.getElementById("changeNewPassword").value;
    var pw2 = document.getElementById("changeNewPassword2").value;
    if(!current){ setAuthMsg("changePasswordError", "Enter your current password."); return; }
    if(pw.length < 10){ setAuthMsg("changePasswordError", "Your new password needs at least 10 characters."); return; }
    if(pw !== pw2){ setAuthMsg("changePasswordError", "The two new passwords don't match."); return; }
    if(pw === current){ setAuthMsg("changePasswordError", "That's the password you have now. Choose a new one."); return; }

    var btn = document.getElementById("changePasswordBtn");
    btn.disabled = true; btn.textContent = "Updating…";
    try{
      var check = await supabase.auth.signInWithPassword({email: currentUser.email, password: current});
      if(check.error){
        var code = check.error.code || "";
        if(code === "invalid_credentials" || /invalid login credentials/i.test(check.error.message || "")){
          setAuthMsg("changePasswordError", "That isn't your current password.");
          return;
        }
        throw check.error;
      }
      var res = await supabase.auth.updateUser({password: pw, current_password: current});
      if(res.error) throw res.error;
      closeChangePassword();
      showToast("Password changed. Use the new one next time you sign in.", "success");
    }catch(err){
      var c = (err && err.code) || "";
      setAuthMsg("changePasswordError", c === "same_password"
        ? "That's the password you have now. Choose a new one."
        : c === "weak_password"
          ? "That password is too easy to guess. Try a longer one, or add numbers and symbols."
          : "Couldn't change your password: " + friendlyError(err));
    }finally{
      btn.disabled = false; btn.textContent = "Update Password";
    }
  });

  // Forgot the current one: the same emailed link as the sign-in screen's
  // "Forgot password?", to the address this account signs in with.
  onId("securityResetLinkBtn", "click", async function(){
    if(!currentUser || !currentUser.email) return;
    var btn = this;
    btn.disabled = true;
    try{
      var res = await supabase.auth.resetPasswordForEmail(currentUser.email, {redirectTo: resetRedirectTarget()});
      if(res.error) throw res.error;
      showToast("A reset link is on its way to " + currentUser.email + ".", "success");
    }catch(err){
      showToast("Couldn't send the reset link: " + friendlyError(err), "error");
    }finally{
      // A short pause before another can be asked for: two taps should not
      // be two emails.
      setTimeout(function(){ btn.disabled = false; }, 5000);
    }
  });

  // Every session but this one. supabase-js keeps the local session for
  // scope "others", so nothing here signs out.
  onId("signOutOthersBtn", "click", async function(){
    if(!currentUser || !isOwnData) return;
    if(!(await showConfirm("Every other phone, tablet or computer signed in to your account will be signed out. " +
        "This one stays signed in.", {title:"Sign out other devices?", confirmText:"Sign Out Others"}))) return;
    var btn = this;
    btn.disabled = true;
    try{
      var res = await supabase.auth.signOut({scope:"others"});
      if(res && res.error) throw res.error;
      showToast("Signed out everywhere else.", "success");
    }catch(err){
      showToast("Couldn't sign out the other devices: " + friendlyError(err), "error");
    }finally{
      btn.disabled = false;
    }
  });

  // ---------- Offering Face ID after a password sign-in ----------
  // Settings -> Sign-in & Security is where a passkey is added, but almost nobody goes
  // looking. So the moment someone has just typed their password is when the
  // app offers it, once per person per device: "Sign in faster with Face
  // ID?". Only where it can work and is new: the device has a built-in
  // Face ID / Touch ID / fingerprint / Windows Hello sensor (not a phone-
  // and-QR-code flow), passkeys are switched on, and this person has none.
  var PASSKEY_OFFER_KEY = "attendance_ledger_passkey_offered_v1:";
  var passwordSignInPending = false;  // set by the password form, read once by handleSignedIn
  var passkeyOfferTimer = null;

  // "Face ID", "Touch ID", "your fingerprint", "Windows Hello", "a passkey".
  function biometricPhrase(){
    var label = biometricKind().label;
    return label === "Fingerprint" ? "your fingerprint" : label === "Passkey" ? "a passkey" : label;
  }
  async function offerPasskeyAfterSignIn(){
    if(!currentUser || !isOwnData || !supabaseConfigured || !passkeysSupported()) return;
    var key = PASSKEY_OFFER_KEY + currentUser.id;
    if(safeGet(key)) return;
    try{
      var check = window.PublicKeyCredential.isUserVerifyingPlatformAuthenticatorAvailable;
      if(typeof check !== "function" || !(await check.call(window.PublicKeyCredential))) return;
    }catch(e){ return; }
    await loadPasskeys(true);
    if(passkeyLoadError || !passkeyRows || passkeyRows.length) return;
    showPasskeyOffer(key, 0);
  }
  function showPasskeyOffer(key, tries){
    clearTimeout(passkeyOfferTimer);
    if(!currentUser || !isOwnData || safeGet(key)) return;
    // Never on top of another dialog (the notifications question is the
    // likely one at sign-in): wait for it to close, for up to two minutes.
    var entryModal = document.getElementById("entryModal");
    if(document.querySelector(".modal-overlay") || (entryModal && !entryModal.hidden)){
      if(tries < 80) passkeyOfferTimer = setTimeout(function(){ showPasskeyOffer(key, tries + 1); }, 1500);
      return;
    }
    safeSet(key, String(Date.now()));  // once, whatever the answer

    var phrase = biometricPhrase();
    var overlay = document.createElement("div");
    overlay.className = "modal-overlay";
    var mid = "pkoffer" + Math.random().toString(36).slice(2,8);
    overlay.innerHTML =
      '<div class="modal-card" role="alertdialog" aria-modal="true" aria-labelledby="'+mid+'-t" aria-describedby="'+mid+'-m">' +
        '<h3 class="modal-title" id="'+mid+'-t"></h3>' +
        '<p class="modal-msg" id="'+mid+'-m"></p>' +
        '<p class="modal-msg passkey-offer-error" hidden></p>' +
        '<div class="modal-actions">' +
          '<button type="button" class="btn ghost modal-cancel">Not Now</button>' +
          '<button type="button" class="btn modal-confirm"></button>' +
        '</div>' +
      '</div>';
    overlay.querySelector(".modal-title").textContent = "Sign in faster with " + phrase + "?";
    overlay.querySelector(".modal-msg").textContent = "Next time, use " + phrase +
      " instead of typing your password. Your password keeps working, and you can remove this " +
      "any time in Settings \u2192 " + biometricKind().setting + ".";
    overlay.querySelector(".modal-confirm").textContent = "Use " + biometricKind().label;
    dialogRoot().appendChild(overlay);
    requestAnimationFrame(function(){ overlay.classList.add("show"); });

    var bgRoot = document.getElementById("appShell");
    bgRoot.setAttribute("aria-hidden", "true");
    var previouslyFocused = document.activeElement;
    function close(){
      document.removeEventListener("keydown", onKey);
      bgRoot.removeAttribute("aria-hidden");
      overlay.classList.remove("show");
      setTimeout(function(){
        overlay.remove();
        if(previouslyFocused && typeof previouslyFocused.focus === "function") previouslyFocused.focus();
      }, 180);
    }
    function onKey(ev){ if(ev.key === "Escape") close(); }
    document.addEventListener("keydown", onKey);
    overlay.querySelector(".modal-cancel").addEventListener("click", close);
    overlay.addEventListener("click", function(ev){ if(ev.target === overlay) close(); });
    var confirmBtn = overlay.querySelector(".modal-confirm");
    // Straight into registerPasskey(), nothing awaited before it: Safari
    // opens Face ID only from inside the tap that asked for it.
    confirmBtn.addEventListener("click", async function(){
      confirmBtn.disabled = true;
      var errEl = overlay.querySelector(".passkey-offer-error");
      errEl.hidden = true;
      try{
        var res = await supabase.auth.registerPasskey();
        if(res.error) throw res.error;
        close();
        showToast("Done. Next time, tap " + biometricKind().label + " on the sign-in screen.", "success");
        loadPasskeys(true).catch(function(){});
      }catch(err){
        // Closing the Face ID sheet is changing one's mind: say nothing, and
        // leave both buttons there to choose again.
        if(!passkeyCancelled(err)){
          errEl.textContent = passkeyErrorText(err);
          errEl.hidden = false;
        }
        confirmBtn.disabled = false;
      }
    });
    setTimeout(function(){ confirmBtn.focus(); }, 40);
  }

  // ---------- Asking for notifications, once per device ----------
  // Everyone should have notifications on, on every device they use: the
  // reminders and an admin's messages only reach a device that has them.
  //
  // Until 2026-11-17 the app asked with a dialog every time it was opened, on
  // each device, until the answer was yes. Four people of sixteen had said yes,
  // and everyone else met a dialog -- on an iPhone in Safari, a paragraph of
  // install instructions -- before anything else, every morning. The owner
  // chose the change:
  //   * the dialog comes once per person per device, straight after their first
  //     clock-in there, when the punch has just shown what the app is for and a
  //     reminder to clock out is the obvious next thing to want (askPushOnce);
  //   * after that, a quiet line under the Overview's sky says
  //     notifications are off here and carries the button (renderPushLine).
  //     Its × hides it for PUSH_LINE_SNOOZE_DAYS.
  //
  // It always asks with its own dialog or button, never by calling the
  // browser's permission prompt on its own. Safari (iPhone, iPad and Mac,
  // installed or not) and Firefox only show that prompt from a real tap, and
  // Chrome may hide an unprompted one behind a small icon. The Turn On button
  // is the tap every browser accepts.
  //
  // Notifications already on somewhere else is no reason to skip this
  // device: it is this one that would miss them.
  var PUSH_ASKED_KEY = "attendance.pushAsked:";        // + user id: the dialog has been shown here
  var PUSH_LINE_HIDDEN_KEY = "attendance.pushLineHidden:"; // + user id: when the line was hidden
  var PUSH_LINE_SNOOZE_DAYS = 30;
  var pushReminderOpen = false;
  var lastPushReminderKind = null;  // what this session last showed, if anything
  var pushAwaySince = null;         // when the app last went to the background
  var pushWorkerWaiting = false;    // already waiting for the service worker to start
  var pushDialogWaitTimer = null;   // waiting for another dialog to close first

  // navigator.serviceWorker.ready never settles when no worker registers (see
  // currentPushSubscription), so it is raced against the same three seconds.
  async function pushWorkerHere(){
    try{
      return await Promise.race([
        navigator.serviceWorker.ready,
        new Promise(function(resolve){ setTimeout(function(){ resolve(null); }, 3000); })
      ]);
    }catch(e){ return null; }
  }
  // Notifications are impossible in this tab, but installing the app fixes it:
  // iPhone and iPad (only an app on the Home Screen gets them), and Android.
  function pushNeedsInstall(){
    return !pushSupported() && !isStandaloneDisplay() &&
      (isIOS() || isIPadAsMac() || isAndroid());
  }
  // Is this device's subscription still on the server? Someone may have
  // removed the device from their list. Unknown (offline) counts as yes:
  // being offline is no reason to interrupt anyone.
  async function pushRowExists(endpoint){
    try{
      var res = await supabase.from("push_subscriptions")
        .select("endpoint", {count: "exact", head: true})
        .eq("endpoint", endpoint);
      if(res.error || typeof res.count !== "number") return true;
      return res.count > 0;
    }catch(e){ return true; }
  }

  // Where this device stands, as the line and the dialog need it: "on", or the
  // kind of question to put -- "ask" (a Turn On button), "install" (only an
  // app on the Home Screen can have them) or "blocked" (refused, and only the
  // device's settings can undo that) -- or null when there is nothing to say
  // (a browser without notifications, or no answer yet). Silent on the way:
  // permission already given but no registration (a subscribe that failed, a
  // device someone removed) is finished here without asking anything.
  async function pushStateHere(){
    if(!currentUser || !isOwnData) return null;
    var who = currentUser.id;
    var stillHere = function(){ return currentUser && currentUser.id === who && isOwnData; };
    if(!pushSupported()) return pushNeedsInstall() ? "install" : null;
    // Nothing can arrive without the service worker. On the very first open
    // of a newly installed app it may still be starting, so wait for it and
    // look again then.
    if(!(await pushWorkerHere())){
      if(!pushWorkerWaiting){
        pushWorkerWaiting = true;
        navigator.serviceWorker.ready.then(function(){
          pushWorkerWaiting = false;
          if(stillHere()) syncPushHere();
        }).catch(function(){ pushWorkerWaiting = false; });
      }
      return null;
    }
    if(!stillHere()) return null;
    if(Notification.permission === "granted"){
      var sub = await currentPushSubscription();
      if(sub && (await pushRowExists(sub.endpoint))) return "on";
      try{
        await subscribeToPush();
        // Said only when the line or the dialog had been asking for it --
        // otherwise this is housekeeping nobody needs to hear about.
        if(lastPushReminderKind) showToast("Notifications are on for this device.", "success");
        refreshPushToggle();
        return "on";
      }catch(e){ /* not finished after all: ask */ }
    }
    if(!stillHere()) return null;
    return Notification.permission === "denied" ? "blocked" : "ask";
  }

  // At sign-in and on coming back to the app: no dialog, only the line.
  var pushLineKind = null;
  async function syncPushHere(){
    var kind = await pushStateHere();
    renderPushLine(kind === "on" ? null : kind);
    if(kind === "on") lastPushReminderKind = null;
  }

  // The once-only question, straight after a clock-in on this device. Run
  // from the punch's after-flood hook, so it opens once the flood has cleared.
  async function askPushOnce(){
    if(!currentUser || !isOwnData) return;
    var key = PUSH_ASKED_KEY + currentUser.id;
    if(safeGet(key)) return;
    var kind = await pushStateHere();
    if(!kind || kind === "on"){ renderPushLine(null); return; }
    safeSet(key, String(Date.now()));   // once, whatever the answer
    showPushPromptModal(kind);
  }

  // The quiet line under the Overview's sky. kind is pushStateHere()'s
  // question, or null to hide it.
  function renderPushLine(kind){
    var line = document.getElementById("pushLine");
    if(!line) return;
    if(kind && currentUser){
      var hiddenAt = +(safeGet(PUSH_LINE_HIDDEN_KEY + currentUser.id) || 0);
      if(hiddenAt && Date.now() - hiddenAt < PUSH_LINE_SNOOZE_DAYS * 86400000) kind = null;
    }
    pushLineKind = kind || null;
    line.hidden = !kind;
    if(!kind) return;
    lastPushReminderKind = kind;
    document.getElementById("pushLineText").textContent =
      kind === "install" ? "Add the app to your Home Screen to get reminders."
      : kind === "blocked" ? "Notifications are blocked on this device."
      : "Notifications are off on this device.";
    document.getElementById("pushLineBtn").textContent =
      kind === "install" ? "How" : kind === "blocked" ? "How to Allow" : "Turn On";
  }
  onId("pushLineBtn", "click", async function(){
    var kind = pushLineKind;
    if(kind !== "ask"){ if(kind) showPushPromptModal(kind); return; }
    // Straight into subscribeToPush, nothing awaited first: this click is
    // the gesture the browser's own permission prompt needs.
    var btn = this;
    btn.disabled = true;
    try{
      await subscribeToPush();
      showToast("Notifications are on for this device.", "success");
      renderPushLine(null);
      lastPushReminderKind = null;
      refreshPushToggle();
    }catch(err){
      showToast(friendlyError(err), "error");
      syncPushHere();
    }finally{
      btn.disabled = false;
    }
  });
  onId("pushLineHideBtn", "click", function(){
    if(currentUser) safeSet(PUSH_LINE_HIDDEN_KEY + currentUser.id, String(Date.now()));
    renderPushLine(null);
  });
  // The other half of enableInstructionsFor(): permission was refused, and a
  // browser never shows its own dialog again after that, so the only way back
  // is the device's or the browser's settings -- and where they are differs
  // on every platform.
  function unblockInstructionsFor(){
    if(isIOS()){
      return "Notifications for this app are switched off on this device. Open iOS Settings → " +
        "Notifications, find this app in the list, and turn on Allow Notifications.";
    }
    if(isAndroid()){
      return isStandaloneDisplay()
        ? "Notifications for this app are switched off on this phone. Open Android Settings → " +
          "Apps → this app → Notifications, and allow them."
        : "Notifications are blocked for this site. In your browser, open the menu → Settings → " +
          "Site settings → Notifications and allow this site. If your browser's own notifications " +
          "are off, also check Android Settings → Apps → your browser → Notifications.";
    }
    if(isSafariBrowser()){
      return "Notifications are blocked for this site. In Safari, open Settings → Websites → " +
        "Notifications, set this site to Allow, then reload the page.";
    }
    return "Notifications are blocked for this site. Click the icon at the left end of the " +
      "address bar, set Notifications to Allow, then reload the page.";
  }

  // ---------- Push prompt popup ----------
  // A real click on this dialog's Turn On button is the user gesture every
  // browser requires before it shows its own permission dialog. The click
  // handler below calls subscribeToPush() directly, with nothing awaited
  // first, so the permission request rides that same tap.
  //
  // kind: "ask" (a Turn On button that requests permission), "install" (the
  // app has to be on the Home Screen first) or "blocked" (permission was
  // refused, and only the device's own settings can undo that). Each says
  // where to find it again: the line under the sky (see renderPushLine).
  function showPushPromptModal(kind){
    var instructional = kind !== "ask";
    if(pushReminderOpen) return;
    // Never on top of another dialog -- a confirm waiting for an answer, or
    // an entry being edited. Wait for it to close and ask then: this is the
    // one time it is asked on this device.
    var entryModal = document.getElementById("entryModal");
    if(document.querySelector(".modal-overlay") || (entryModal && !entryModal.hidden)){
      if(!pushDialogWaitTimer){
        pushDialogWaitTimer = setTimeout(function(){
          pushDialogWaitTimer = null;
          if(currentUser && isOwnData) showPushPromptModal(kind);
        }, 1500);
      }
      return;
    }
    var overlay = document.createElement("div");
    overlay.className = "modal-overlay";
    var mid = "pushp" + Math.random().toString(36).slice(2,8);
    overlay.innerHTML =
      '<div class="modal-card" role="alertdialog" aria-modal="true" aria-labelledby="'+mid+'-t" aria-describedby="'+mid+'-m">' +
        '<h3 class="modal-title" id="'+mid+'-t">' +
          (kind === "blocked" ? "Notifications are blocked" : "Turn on notifications?") + '</h3>' +
        '<p class="modal-msg" id="'+mid+'-m"></p>' +
        '<p class="modal-msg push-prompt-every"></p>' +
        '<p class="modal-msg push-prompt-error" hidden></p>' +
        '<div class="modal-actions">' +
          (instructional
            ? '<button type="button" class="btn modal-confirm">Got It</button>'
            : '<button type="button" class="btn ghost modal-cancel">Not Now</button>' +
              '<button type="button" class="btn modal-confirm">Turn On</button>') +
        '</div>' +
      '</div>';
    overlay.querySelector(".modal-msg").textContent = kind === "blocked"
      ? unblockInstructionsFor()
      : kind === "install"
        ? enableInstructionsFor()
        : "Get notified here when it matters — a forgotten clock-out, or a message from an admin.";
    overlay.querySelector(".push-prompt-every").textContent =
      "This won't pop up again. The Overview will show a line about it until " +
      (kind === "blocked" ? "notifications are allowed here." : "they're on for this device.");
    pushReminderOpen = true;
    lastPushReminderKind = kind;
    dialogRoot().appendChild(overlay);
    requestAnimationFrame(function(){ overlay.classList.add("show"); });

    var bgRoot = document.getElementById("appShell").style.display !== "none"
      ? document.getElementById("appShell") : document.getElementById("authScreen");
    bgRoot.setAttribute("aria-hidden", "true");
    var previouslyFocused = document.activeElement;

    var turnedOn = false;
    function close(){
      document.removeEventListener("keydown", onKey);
      bgRoot.removeAttribute("aria-hidden");
      overlay.classList.remove("show");
      pushReminderOpen = false;
      // From here on the line says it, quietly -- read afresh, since the
      // answer given in the dialog may have changed it (Don't Allow makes
      // "off" into "blocked").
      if(turnedOn) renderPushLine(null); else syncPushHere();
      setTimeout(function(){
        overlay.remove();
        if(previouslyFocused && typeof previouslyFocused.focus === "function") previouslyFocused.focus();
      }, 180);
    }
    function onKey(ev){ if(ev.key === "Escape") close(); }
    document.addEventListener("keydown", onKey);
    var cancelBtn = overlay.querySelector(".modal-cancel");
    if(cancelBtn){
      cancelBtn.addEventListener("click", close);
    }
    var confirmBtn = overlay.querySelector(".modal-confirm");
    if(instructional){
      confirmBtn.addEventListener("click", close);
    } else {
      // The click itself — nothing awaited before this line — is what makes
      // requestPermission() (inside subscribeToPush) eligible to actually
      // open the browser's own dialog. If it still doesn't, the error below
      // is the real reason (blocked, unsupported, or a failed subscribe),
      // not silence.
      confirmBtn.addEventListener("click", async function(){
        confirmBtn.disabled = true;
        var errEl = overlay.querySelector(".push-prompt-error");
        try{
          await subscribeToPush();
          showToast("Notifications are on for this device.", "success");
          await refreshPushToggle();
          turnedOn = true;
          lastPushReminderKind = null;
          close();
        }catch(err){
          errEl.textContent = friendlyError(err);
          errEl.hidden = false;
          confirmBtn.disabled = false;
        }
      });
    }
    overlay.addEventListener("click", function(ev){ if(ev.target === overlay) close(); });
    setTimeout(function(){ confirmBtn.focus(); }, 40);
  }

  function fillSettingsForm(){
    DAY_NAMES.forEach(function(_, i){
      var box = document.getElementById("wd"+i);
      if(box) box.checked = settings.workDays.indexOf(i) !== -1;
    });
    document.getElementById("sIn").value = settings.standardIn;
    document.getElementById("sOut").value = settings.standardOut;
    syncHoursNote();
    var remindOut = document.getElementById("sRemindOut");
    if(remindOut) remindOut.checked = settings.remindClockOut !== false;
    var remindIn = document.getElementById("sRemindIn");
    if(remindIn) remindIn.checked = settings.remindClockIn !== false;
    document.getElementById("sLeaveDays").value = settings.annualLeaveDays;
    renderPeriodRows(settings.periods);
    // The form now says exactly what is saved.
    setScheduleDirty(false);
    paintScheduleSource();

    setNavDesc("cnavDescHours",
      settings.workDays.length + " days · " + minutesToHoursStr(settings.targetMin) + " · from " + settings.standardIn);
    // Your name is what the rest of the team sees on the roster and in the
    // activity log, so "not set" is worth flagging rather than describing.
    var hasName = !!(currentProfile && currentProfile.full_name);
    var hasPhoto = !!(currentProfile && currentProfile.avatar_updated_at);
    setNavDesc("cnavDescProfile",
      !hasName ? "No name set — the team sees your email"
               : hasPhoto ? "Name and photo set" : "Name set · no photo",
      !hasName);
    setNavDesc("cnavDescData", entries.length
      ? entries.length + (entries.length === 1 ? " day recorded" : " days recorded")
      : "Nothing recorded yet");
  }

  // Once per sign-in, when the opening is over: what Settings shows from the
  // network, so its first visit does not wait for it. (Sign out reads the
  // saved sign-ins too, for what it says about getting back in.)
  var SETTINGS_WARM_MS = 2000;
  function warmSettings(){
    var who = currentUser && currentUser.id;
    setTimeout(function(){
      if(!currentUser || currentUser.id !== who || tabIsOpen("settings")) return;
      refreshPushToggle().catch(function(){});
      loadPasskeys().catch(function(){});
    }, SETTINGS_WARM_MS);
  }

  // Keeps the Settings tab in step with WHO it's showing — the label, the
  // admin-only "Apply to everyone" row, and the fields themselves. Called
  // both when the tab is entered (activateTab) and, unconditionally, from
  // renderAll() — the tab can be the one already on screen when the viewed
  // person or role changes underneath it (the admin "Viewing" switcher, a
  // role change), and it has to pick that up without being re-entered.
  // Cheap (DOM field writes only, no network), so running it even while the
  // tab isn't visible costs nothing — same reasoning as renderAll()'s other
  // unconditional repaints.
  //
  // The notification devices and saved sign-ins DO go to the network, so a
  // redraw (`redraw`: called from renderAll) asks for them only when Settings
  // is the tab on screen. They used to be asked for by every redraw of any
  // tab: twice while the app opened, and again after every punch. Opening the
  // tab always asks, and warmSettings() has them ready before that.
  function refreshSettingsPanel(redraw){
    if(!redraw || tabIsOpen("settings")){
      refreshPushToggle().catch(function(){});
      loadPasskeys().catch(function(){});
    }
    loadTeamSchedule().catch(function(){});
    refreshSecurityPanel();
    var who = viewedProfile ? (viewedProfile.full_name || viewedProfile.email) : "this user";
    // The line above the form says what the form is. When the schedule never
    // loaded, what the form is holding is DEFAULT_SETTINGS — so it says that,
    // rather than presenting the defaults under "Editing your own schedule."
    // and letting them read as the saved answer.
    // Said only when it is news: whose settings an admin has open, or that
    // the form is holding defaults. "Editing your own schedule" on every visit
    // was a line of noise above everything else.
    var forLabel = document.getElementById("settingsForLabel");
    forLabel.textContent = dataLoadFailed()
      ? "This schedule didn't load. The values below are the app's defaults, not "
        + (isOwnData ? "yours" : who + "'s") + " — saving is blocked until it loads."
      : (isOwnData ? "" : "Editing the settings for " + who + ".");
    forLabel.hidden = !forLabel.textContent;
    var profileName = document.getElementById("settingsProfileName");
    profileName.textContent = isOwnData ? "" : who;
    profileName.hidden = isOwnData;
    // Own profile only. The RLS policy would let an admin rename anyone, but
    // renaming a teammate is a different feature from setting your own name and
    // this screen does not offer it.
    var nameForm = document.getElementById("displayNameForm");
    if(nameForm){
      nameForm.hidden = !isOwnData;
      var nameInput = document.getElementById("displayNameInput");
      // Not while they are mid-edit: refreshSettingsPanel() runs on every
      // repaint, and overwriting a half-typed name would be the panel fighting
      // the person using it.
      if(nameInput && document.activeElement !== nameInput){
        nameInput.value = (currentProfile && currentProfile.full_name) || "";
      }
    }
    paintScheduleAccess();
    fillSettingsForm();
  }

  // Admins change all of a schedule. Anyone else may change their own Start,
  // End and leave days while the admin's switch is on (allow_schedule_edit),
  // and nothing otherwise. A database without the column yet reads as off:
  // set_my_schedule() arrives with it.
  function canEditOwnTimes(){
    return !isAdmin && isOwnData && !!appSettingsRow && appSettingsRow.allow_schedule_edit === true;
  }
  // The form is a fieldset, so one `disabled` locks every field in it; the
  // workdays and the Ramadan cards (drawn later included) sit in fieldsets of
  // their own inside it. The console classes hide the controls that go with
  // what is locked.
  function paintScheduleAccess(){
    var own = canEditOwnTimes(), locked = !isAdmin && !own;
    var form = document.getElementById("scheduleForm");
    if(!form) return;
    form.disabled = locked;
    form.querySelectorAll("[data-admin-only]").forEach(function(f){ f.disabled = !isAdmin; });
    document.getElementById("scheduleLockNote").hidden = isAdmin;
    document.getElementById("scheduleLockText").textContent = own
      ? "You can change your Start, End and leave days. Your admin sets the rest."
      : "Set by your admin. Ask them if something needs changing.";
    var consoleEl = document.getElementById("settingsConsole");
    consoleEl.classList.toggle("schedule-locked", locked);
    consoleEl.classList.toggle("schedule-own-times", own);
  }

  // Collapsible sections. The open/closed state was conveyed by a rotated
  // chevron alone, so a screen reader had no way to know whether a heading's
  // content was showing.
  document.querySelectorAll(".accordion-head").forEach(function(head, i){
    var section = head.closest(".accordion-section");
    var body = section.querySelector(".accordion-body");
    if(body){
      if(!body.id) body.id = "acc-body-" + (section.getAttribute("data-section") || i);
      head.setAttribute("aria-controls", body.id);
    }
    head.setAttribute("aria-expanded", section.classList.contains("open") ? "true" : "false");
    head.addEventListener("click", function(){
      var open = section.classList.toggle("open");
      head.setAttribute("aria-expanded", open ? "true" : "false");
      // A section opening below the fold is the click reading as "nothing
      // happened", so bring it into view — but only if it is actually out of
      // sight, or every open jerks the panel.
      if(open) section.scrollIntoView({block:"nearest", behavior:"smooth"});
    });
  });

  // ---------- Settings / Admin console ----------
  // Settings and Admin were stacks of accordions: seven headings to scroll past
  // to reach Storage, and every section you opened pushed the rest further
  // down. They are a directory now — a nav column on the left, one section
  // showing on the right — so reaching any section is one click from anywhere,
  // and the panel's height stops depending on what you have open.
  //
  // It is a real tablist (arrow keys move between sections, Home/End jump to
  // the ends), because that is what a vertical list of mutually exclusive
  // panels is, and it costs nothing to say so.
  // One writer for every console nav row. Half these rows used to report live
  // state ("9 accounts - 1 admin") and half explained what the section was for
  // ("Mark a holiday for the whole team at once"), which made one directory
  // read as two lists merged: some rows answered "what is true now", the rest
  // answered "what is this". They all answer the first question now, and this
  // is the only thing that writes them, so a row reporting a figure and a row
  // reporting a problem cannot drift apart.
  //
  // needsAttention is what makes a real problem look like one. Organisation
  // Defaults sitting unset is the single actionable state in the admin console
  // -- every figure a new account sees is measured against a schedule nobody
  // chose -- and it was styled exactly like a description.
  function setNavDesc(id, text, needsAttention){
    var el = document.getElementById(id);
    if(!el) return;
    el.textContent = text;
    // The row clips to one line; the full value stays reachable on hover.
    el.title = text;
    var item = el.closest(".console-nav-item");
    if(item) item.classList.toggle("needs-attention", !!needsAttention);
  }

  function initConsole(root){
    var items = Array.prototype.slice.call(root.querySelectorAll(".console-nav-item"));
    var sections = Array.prototype.slice.call(root.querySelectorAll(".console-section"));
    var commits = Array.prototype.slice.call(root.querySelectorAll("[data-for-sections]"));
    if(!items.length) return null;

    function show(name, focusNav, silent){
      var matched = false;
      items.forEach(function(item){
        var on = item.getAttribute("data-console-target") === name;
        if(on) matched = true;
        item.setAttribute("aria-selected", on ? "true" : "false");
        // Only the selected row is in the tab order; arrow keys reach the rest.
        item.tabIndex = on ? 0 : -1;
        if(on && focusNav) item.focus();
      });
      if(!matched) return false;
      sections.forEach(function(sec){
        sec.classList.toggle("active", sec.getAttribute("data-section") === name);
      });
      // Controls that live outside the sections but only belong to some of
      // them — the Save/Apply-to-everyone pair, which commits the three
      // schedule sections and nothing else. Declared in the markup so the
      // console does not need to know which console it is.
      commits.forEach(function(el){
        var forSections = el.getAttribute("data-for-sections").split(/\s+/);
        el.hidden = forSections.indexOf(name) === -1;
      });
      // Where "the section you picked" is depends on the layout. Side by side,
      // it is already beside the nav and the panel just needs to be back at the
      // top. Stacked — a phone — the nav and the section cannot both be the
      // screen: seven 62px rows above the thing you picked meant every visit
      // to a setting started with a scroll past the list you had just used,
      // and every change of section started with a scroll back up to it. So on
      // a phone the list IS the screen until you choose, and then the section
      // is, with a way back — which is how a settings list on a phone has
      // worked since before this app existed. The initial call is silent (see
      // below), so a phone opens on the list rather than on a section nobody
      // picked.
      var panel = root.closest(".tab-panel");
      if(!panel || silent) return true;
      if(window.matchMedia("(min-width:900px)").matches){
        panel.scrollTop = 0;
      }else{
        root.classList.add("is-detail");
        panel.scrollTop = 0;
      }
      return true;
    }

    // Back to the list. Only reachable on a phone — above 900px the nav is
    // never hidden, so nothing ever needs restoring.
    Array.prototype.forEach.call(root.querySelectorAll("[data-console-back]"), function(btn){
      btn.addEventListener("click", function(){
        root.classList.remove("is-detail");
        var sel = root.querySelector('.console-nav-item[aria-selected="true"]');
        if(sel) sel.focus();
        var panel = root.closest(".tab-panel");
        if(panel) panel.scrollTop = 0;
      });
    });

    items.forEach(function(item, i){
      item.addEventListener("click", function(){
        show(item.getAttribute("data-console-target"));
      });
      item.addEventListener("keydown", function(e){
        var next = null;
        var rtl = document.documentElement.dir === "rtl";
        var fwd = rtl ? "ArrowLeft" : "ArrowRight", bwd = rtl ? "ArrowRight" : "ArrowLeft";
        if(e.key === "ArrowDown" || e.key === fwd) next = items[(i + 1) % items.length];
        else if(e.key === "ArrowUp" || e.key === bwd) next = items[(i - 1 + items.length) % items.length];
        else if(e.key === "Home") next = items[0];
        else if(e.key === "End") next = items[items.length - 1];
        if(!next) return;
        e.preventDefault();
        show(next.getAttribute("data-console-target"), true);
      });
    });

    // Silent: the panel is not on screen yet at boot, and scrolling anything
    // to reach a section nobody asked for is how a page loads halfway down.
    show(items[0].getAttribute("data-console-target"), false, true);
    return show;
  }
  initConsole(document.getElementById("settingsConsole"));
  initConsole(document.getElementById("adminConsole"));

  // ---------- Appearance ----------
  // Six palettes and a light/dark/system switch. The values live entirely in
  // CSS (see the palette blocks in index.html); this only decides which two
  // attributes sit on <html>, which is why adding a seventh palette is a
  // stylesheet change plus one more tile in the markup, not a change here.
  // Beside them, the view at the top of the Overview (2026-12-30): Riyadh or
  // Jeddah, drawn by src/sky.js.
  //
  // The preference is DEVICE-local, deliberately, and the copy in the panel
  // says so. It is not the same call the avatar made when it moved from
  // localStorage to Storage: a photo is for other people to see, so keeping it
  // in one browser made it useless, while a theme has no audience but the
  // person looking at it. Dark at night on a phone and light at a desk is the
  // common case, not a sync failure. It also keeps this off the settings blob
  // and away from the Save button that owns it, so choosing a palette can be
  // instant and cannot race a half-finished edit of the working-hours form.
  var APPEARANCE_KEY = "attendance.appearance";
  var PALETTE_IDS = ["atrium", "slate", "terracotta", "studio", "moss", "plum", "ledger"];
  var MODE_IDS = ["light", "dark", "system"];
  var systemDark = null;
  try{ systemDark = window.matchMedia("(prefers-color-scheme: dark)"); }catch(e){}

  function readAppearance(){
    var out = {palette:"atrium", mode:"system", sky:"jeddah"};
    // theme-boot.js already resolved and applied this before first paint; read
    // its answer back off the DOM rather than re-parsing storage, so there is
    // one place that decides and this one cannot disagree with what is on
    // screen.
    var root = document.documentElement;
    var p = root.getAttribute("data-palette");
    var m = root.getAttribute("data-theme-mode");
    if(PALETTE_IDS.indexOf(p) !== -1) out.palette = p;
    if(MODE_IDS.indexOf(m) !== -1) out.mode = m;
    var v = root.getAttribute("data-sky");
    if(SCENE_IDS.indexOf(v) !== -1) out.sky = v;
    return out;
  }

  var appearance = readAppearance();
  setScene(appearance.sky);
  // The same choices with one of them changed.
  function withLook(change){ return Object.assign({}, appearance, change); }

  function resolveMode(mode){
    if(mode === "light" || mode === "dark") return mode;
    return (systemDark && systemDark.matches) ? "dark" : "light";
  }

  function applyAppearance(next, persist){
    appearance = next;
    var root = document.documentElement;
    var resolved = resolveMode(next.mode);
    root.setAttribute("data-palette", next.palette);
    root.setAttribute("data-theme", resolved);
    root.setAttribute("data-theme-mode", next.mode);
    root.setAttribute("data-sky", next.sky);
    setScene(next.sky);
    if(window.__applyThemeColor) window.__applyThemeColor();

    if(persist){
      // safeSet swallows a storage failure; a theme that will not persist is
      // still worth applying for this session.
      safeSet(APPEARANCE_KEY, JSON.stringify(next));
    }
    refreshAppearancePanel();

    // The charts read their colours out of the cascade at draw time
    // (see cssVar), so nothing already on screen repaints itself when the
    // tokens change — an SVG stroke is an attribute, not a live var(). One
    // repaint puts every chart back in the new palette.
    renderCharts();
  }

  function refreshAppearancePanel(){
    var resolved = resolveMode(appearance.mode);
    // The palette's own button carries its proper name; reading it back beats
    // a second hand-maintained map of the same seven words.
    var nameEl = document.querySelector('#paletteGrid .palette-swatch[data-palette="' +
      appearance.palette + '"] .palette-swatch-name');
    var paletteName = nameEl ? (nameEl.textContent || "").trim() : appearance.palette;
    setNavDesc("cnavDescAppearance", paletteName + " · " +
      (appearance.mode === "system" ? "follows this device" : resolved));
    var seg = document.getElementById("modeSeg");
    if(seg){
      Array.prototype.forEach.call(seg.querySelectorAll("[data-mode]"), function(btn){
        var on = btn.getAttribute("data-mode") === appearance.mode;
        btn.setAttribute("aria-checked", on ? "true" : "false");
        btn.tabIndex = on ? 0 : -1;
      });
    }
    var night = document.getElementById("railNight");
    if(night) night.setAttribute("aria-checked", resolved === "dark" ? "true" : "false");
    var hint = document.getElementById("modeHint");
    if(hint){
      hint.textContent = appearance.mode === "system"
        ? "Following this device, which is currently " + resolved + "."
        : "Always " + appearance.mode + ", whatever this device is set to.";
    }
    document.querySelectorAll("#viewGrid [data-view]").forEach(function(btn){
      var on = btn.getAttribute("data-view") === appearance.sky;
      btn.setAttribute("aria-checked", on ? "true" : "false");
      btn.tabIndex = on ? 0 : -1;
    });
    var grid = document.getElementById("paletteGrid");
    if(grid){
      Array.prototype.forEach.call(grid.querySelectorAll("[data-palette]"), function(btn){
        if(!btn.classList.contains("palette-swatch")) return;
        var on = btn.getAttribute("data-palette") === appearance.palette;
        btn.setAttribute("aria-checked", on ? "true" : "false");
        btn.tabIndex = on ? 0 : -1;
      });
      // Each tile previews its palette in the mode you are actually in, so
      // picking a palette while in dark shows you the dark composition rather
      // than a light one you will never see.
      Array.prototype.forEach.call(grid.querySelectorAll(".palette-mini"), function(mini){
        mini.setAttribute("data-theme", resolved);
      });
    }
  }

  // A radiogroup, so arrow keys move the selection the way a radiogroup does.
  function initRadioGroup(root, attr, onPick){
    if(!root) return;
    var items = Array.prototype.slice.call(root.querySelectorAll("[role='radio']"));
    items.forEach(function(item, i){
      item.addEventListener("click", function(){ onPick(item.getAttribute(attr)); });
      item.addEventListener("keydown", function(e){
        var next = null;
        var rtl = document.documentElement.dir === "rtl";
        var fwd = rtl ? "ArrowLeft" : "ArrowRight", bwd = rtl ? "ArrowRight" : "ArrowLeft";
        if(e.key === "ArrowDown" || e.key === fwd) next = items[(i + 1) % items.length];
        else if(e.key === "ArrowUp" || e.key === bwd) next = items[(i - 1 + items.length) % items.length];
        else if(e.key === "Home") next = items[0];
        else if(e.key === "End") next = items[items.length - 1];
        if(!next) return;
        e.preventDefault();
        onPick(next.getAttribute(attr));
        next.focus();
      });
    });
  }

  // Language: saved on this device, then the page starts again in it -- the
  // one way every screen is redrawn, rather than each tab re-rendering its own.
  (function(){
    var seg = document.getElementById("langSeg");
    if(!seg) return;
    Array.prototype.forEach.call(seg.querySelectorAll("[data-lang]"), function(btn){
      var on = btn.getAttribute("data-lang") === getLang();
      btn.setAttribute("aria-checked", on ? "true" : "false");
      btn.tabIndex = on ? 0 : -1;
    });
    initRadioGroup(seg, "data-lang", function(v){
      if((v !== "en" && v !== "ar") || v === getLang()) return;
      setLang(v);
      location.reload();
    });
  })();
  // A palette or a mode picked here crossfades from the old look to the new
  // (2026-11-23); the system's own switch, below, is not the person's action
  // and stays a plain change.
  initRadioGroup(document.getElementById("modeSeg"), "data-mode", function(mode){
    if(MODE_IDS.indexOf(mode) === -1) return;
    crossfade(function(){ applyAppearance(withLook({mode: mode}), true); });
  });
  // The sidebar's own switch. It answers for what is on screen, so a device
  // that is dark by its own setting goes light, and stays as chosen.
  onId("railNight", "click", function(){
    var mode = resolveMode(appearance.mode) === "dark" ? "light" : "dark";
    crossfade(function(){ applyAppearance(withLook({mode: mode}), true); });
  });
  foldControl(document.getElementById("railFold"), function(){ positionRailIndicator(); });
  initRadioGroup(document.getElementById("paletteGrid"), "data-palette", function(palette){
    if(PALETTE_IDS.indexOf(palette) === -1) return;
    crossfade(function(){ applyAppearance(withLook({palette: palette}), true); });
  });
  // The rest of that place's day is fetched a little later, as on opening.
  initRadioGroup(document.getElementById("viewGrid"), "data-view", function(view){
    if(SCENE_IDS.indexOf(view) === -1 || view === appearance.sky) return;
    applyAppearance(withLook({sky: view}), true);
    setTimeout(warmSky, 3000);
  });

  // Only while following the system: an explicit Light or Dark is a decision
  // this app made on the user's behalf to stop honouring the OS, and quietly
  // overriding it the next time the OS flips would undo the choice.
  if(systemDark){
    var onSystemChange = function(){
      if(appearance.mode === "system") applyAppearance(appearance, false);
    };
    if(systemDark.addEventListener) systemDark.addEventListener("change", onSystemChange);
    else if(systemDark.addListener) systemDark.addListener(onSystemChange);
  }

  refreshAppearancePanel();

  // The period editor works on the DOM rows directly; nothing is committed to
  // settings until Save is pressed, so Close always discards edits.
  // "From/To" for the date range and "Start/End" for the daily clock times
  // read as the same pair of words twice — easy to tell apart once you know
  // one is a date input and the other a time input, not before. Starts/Ends
  // vs Clock In/Clock Out don't share that ambiguity.
  //
  // No "Daily Target" field here either: like the main schedule, a period's
  // hours are its Clock In to its Clock Out, and the target strip under them
  // states the result (paintTarget).
  function periodRowHtml(p){
    return '<div class="season-card" data-period>' +
      '<div class="season-card-head">' +
        '<div class="season-name-field"><label>Name</label>' +
          '<input type="text" class="season-name" data-p="name" value="'+escapeAttr(p.name)+'" maxlength="60" dir="auto" placeholder="e.g. Ramadan"></div>' +
        '<button type="button" class="period-del" data-remove-period>Remove</button>' +
      '</div>' +
      '<div class="form-grid">' +
        '<div><label>Starts</label><input type="date" data-p="start" value="'+escapeAttr(p.start)+'"></div>' +
        '<div><label>Ends</label><input type="date" data-p="end" value="'+escapeAttr(p.end)+'"></div>' +
        '<div><label>Clock In</label><input type="time" data-p="in" value="'+escapeAttr(p.standardIn)+'"></div>' +
        '<div><label>Clock Out</label><input type="time" data-p="out" value="'+escapeAttr(p.standardOut)+'"></div>' +
      '</div>' +
      '<div class="target-card compact" data-target>' +
        '<span class="target-card-text"><span class="target-card-label">Daily target</span>' +
        '<span class="target-card-hint" data-target-hint></span></span>' +
        '<strong class="target-card-value" data-target-value data-p-hours></strong>' +
      '</div>' +
    '</div>';
  }

  // A day's hours are its Start to its End. Worked time is clock-out minus
  // clock-in with nothing taken off for a break, so the target is measured
  // the same way and can't disagree with the times it sits beside. An End
  // earlier than the Start runs past midnight.
  function spanMin(startStr, endStr){
    if(!startStr || !endStr) return 0;
    var d = timeToMinutes(endStr) - timeToMinutes(startStr);
    return d < 0 ? d + 24*60 : d;
  }
  // Fills a target card ([data-target]): the hours in large type, or, when
  // End doesn't come after Start, a dash and the reason in its hint. The
  // hint's usual words are kept on first use so they come back once the
  // times are right again.
  function paintTarget(card, startStr, endStr){
    if(!card) return;
    var m = spanMin(startStr, endStr);
    var value = card.querySelector("[data-target-value]");
    var hint = card.querySelector("[data-target-hint]");
    if(hint && !hint.hasAttribute("data-usual")) hint.setAttribute("data-usual", hint.textContent);
    card.classList.toggle("is-invalid", m <= 0);
    if(value) value.textContent = m > 0 ? minutesToHoursStr(m) : "—";
    if(hint) hint.textContent = m > 0 ? hint.getAttribute("data-usual") : "End has to be after Start.";
  }
  function syncHoursNote(){
    paintTarget(document.getElementById("sTargetCard"),
                document.getElementById("sIn").value, document.getElementById("sOut").value);
  }
  // ---------- On the Team Schedule, or their own ----------
  // A schedule is the week, the times (and so the target) and the Ramadan /
  // shorter days. Leave days and the reminder switches are the person's own
  // and are not part of it, so two people with different leave allowances
  // can both be on the team schedule.
  function scheduleOf(s){
    s = normalizeSettings(s || {});
    return {
      workDays: s.workDays.slice(), standardIn: s.standardIn, standardOut: s.standardOut,
      targetMin: s.targetMin, periods: (s.periods || []).map(function(p){ return Object.assign({}, p); })
    };
  }
  // One comparable string per schedule. Period ids are left out: they are
  // made up locally for a period that arrives without one, and would make
  // two identical schedules look different.
  function scheduleKey(s){
    var o = scheduleOf(s);
    return JSON.stringify([o.workDays, o.standardIn, o.standardOut, o.targetMin,
      o.periods.map(function(p){ return [p.name, p.start, p.end, p.standardIn, p.standardOut, p.targetMin]; })]);
  }

  // The Team Schedule, readable by anyone signed in (app_settings). null
  // when it has never been set.
  var teamSchedule = null;
  var teamScheduleLoaded = false;
  async function loadTeamSchedule(){
    if(teamScheduleLoaded || !supabaseConfigured || !currentUser) return paintScheduleSource();
    // Drawn from the device copy, before the sign-in is confirmed: the row
    // comes with the first round a moment later (below), not on its own now.
    if(deviceCopyShowing && !authSettled) return paintScheduleSource();
    try{
      // The whole app_settings row is already on its way with the sign-in's
      // first round (default_settings is one of its columns): share it, and
      // leave it for loadAppSettings to take. Otherwise ask for the column.
      var pre = signInPrefetch && signInPrefetch.userId === currentUser.id ? signInPrefetch.appSettings : null;
      var res = await (pre || supabase.from("app_settings").select("default_settings").eq("id", 1).maybeSingle());
      if(res.error) throw res.error;
      var raw = res.data && res.data.default_settings;
      teamSchedule = (raw && typeof raw === "object" && Object.keys(raw).length) ? normalizeSettings(raw) : null;
      teamScheduleLoaded = true;
    }catch(err){ /* no line rather than a wrong one */ }
    paintScheduleSource();
  }

  // "Team schedule" or "Own schedule" at the top of Settings > Schedule.
  function paintScheduleSource(){
    var box = document.getElementById("scheduleSource");
    if(!box) return;
    var useBtn = document.getElementById("useTeamScheduleBtn");
    if(!teamSchedule || dataLoadFailed()){
      box.hidden = true;
      if(useBtn) useBtn.hidden = true;
      return;
    }
    var onTeam = scheduleKey(settings) === scheduleKey(teamSchedule);
    var who = isOwnData ? "you" : (viewedProfile ? (viewedProfile.full_name || viewedProfile.email) : "them");
    box.hidden = false;
    box.classList.toggle("is-own", !onTeam);
    document.getElementById("scheduleSourcePill").textContent = onTeam ? "Team schedule" : "Own schedule";
    document.getElementById("scheduleSourceHint").textContent = onTeam
      ? (isAdmin ? "Change it here to give " + who + " a schedule of " + (isOwnData ? "your" : "their") + " own."
                 : "The same hours as the rest of the team.")
      : (isAdmin || canEditOwnTimes() ? "Different from the Team Schedule." : "Set just for you by your admin.");
    if(useBtn) useBtn.hidden = !(isAdmin && !onTeam);
  }

  // Puts the Team Schedule into the form; Save makes it so. Leave days stay.
  onId("useTeamScheduleBtn", "click", function(){
    if(!teamSchedule || !isAdmin) return;
    var t = scheduleOf(teamSchedule);
    DAY_NAMES.forEach(function(_, i){
      var box = document.getElementById("wd"+i);
      if(box) box.checked = t.workDays.indexOf(i) !== -1;
    });
    document.getElementById("sIn").value = t.standardIn;
    document.getElementById("sOut").value = t.standardOut;
    syncHoursNote();
    renderPeriodRows(t.periods);
    setScheduleDirty(true);
    showToast("The Team Schedule is filled in. Save to use it.", "info");
  });

  // Admin > Team Schedule states its daily target the same way.
  function paintDefaultsTarget(){
    paintTarget(document.getElementById("dTargetCard"),
                document.getElementById("dIn").value, document.getElementById("dOut").value);
  }
  function paintPeriodTargets(wrap){
    if(!wrap) return;
    wrap.querySelectorAll("[data-period]").forEach(function(card){
      paintTarget(card.querySelector("[data-target]"),
                  card.querySelector('[data-p="in"]').value, card.querySelector('[data-p="out"]').value);
    });
  }
  ["input", "change"].forEach(function(type){
    onId("sIn", type, syncHoursNote);
    onId("sOut", type, syncHoursNote);
    onId("dIn", type, paintDefaultsTarget);
    onId("dOut", type, paintDefaultsTarget);
  });

  // Schedule is the one form in Settings that waits for Save. Once anything
  // in it changes, the Save bar sticks to the bottom of the screen, says
  // "Unsaved changes" and offers Discard: a Save button at the end of a long
  // form is one that a person who edited the first field never scrolls to.
  // fillSettingsForm() clears it, so a save, a discard or a fresh load all
  // leave the form clean. "Apply to everyone" is not an edit to the form.
  function setScheduleDirty(on){
    var group = document.querySelector('#settingsConsole .console-commit-group');
    if(group) group.classList.toggle("is-dirty", !!on);
    var discard = document.getElementById("discardSettingsBtn");
    if(discard) discard.hidden = !on;
  }
  ["input", "change"].forEach(function(type){
    onId("csec-hours", type, function(ev){
      if(ev.target) setScheduleDirty(true);
    });
  });
  onId("discardSettingsBtn", "click", function(){
    fillSettingsForm();
    showToast("Changes discarded.", "info");
  });
  // Admin > Team Schedule, the same way. While it is dirty a refresh of the
  // console does not write over what is being typed (fillDefaultsForm).
  var defaultsDirty = false;
  function setDefaultsDirty(on){
    defaultsDirty = !!on;
    var group = document.getElementById("defaultsCommit");
    if(group) group.classList.toggle("is-dirty", defaultsDirty);
    var discard = document.getElementById("discardDefaultsBtn");
    if(discard) discard.hidden = !defaultsDirty;
  }
  ["input", "change"].forEach(function(type){
    onId("csec-admin-defaults", type, function(ev){
      // The editing switch above the form saves itself; it is not an edit to it.
      if(ev.target && ev.target.id !== "setScheduleEdit") setDefaultsDirty(true);
    });
  });
  onId("discardDefaultsBtn", "click", function(){
    fillDefaultsForm(defaultsRaw, true);
    showToast("Changes discarded.", "info");
  });
  // The same target on each seasonal card, for both editors (yours and the
  // organisation defaults).
  ["periodsList", "defaultsPeriodsList"].forEach(function(id){
    ["input", "change"].forEach(function(type){
      onId(id, type, function(){ paintPeriodTargets(document.getElementById(id)); });
    });
  });

  function renderPeriodRows(list, containerId){
    var wrap = document.getElementById(containerId || "periodsList");
    if(!list.length){
      wrap.innerHTML = '<p class="periods-empty">None set. Your usual hours apply all year.</p>';
      return;
    }
    wrap.innerHTML = list.map(periodRowHtml).join("");
    paintPeriodTargets(wrap);
  }

  function readPeriodRows(containerId){
    var out = [];
    document.querySelectorAll("#"+(containerId || "periodsList")+" [data-period]").forEach(function(row){
      function val(k){
        var el = row.querySelector('[data-p="'+k+'"]');
        return el ? el.value : "";
      }
      out.push({
        name: val("name"),
        start: val("start"),
        end: val("end"),
        targetMin: spanMin(val("in"), val("out")),
        standardIn: val("in"),
        standardOut: val("out")
      });
    });
    return out;
  }

  // Shared between personal Schedule Settings and Admin > Organisation
  // Defaults — both edit a list of seasonal periods and must reject the same
  // mistakes before saving rather than let normalizeSettings() silently drop
  // a bad row later. Returns an error string, or null when everything's valid.
  function validatePeriods(rawPeriods){
    for(var i=0;i<rawPeriods.length;i++){
      var p = rawPeriods[i], where = "Seasonal period " + (i+1) + (p.name ? ' ("'+p.name+'")' : "");
      if(!p.start || !p.end) return where + " needs both a start and end date.";
      if(p.start > p.end) return where + " ends before it starts.";
      if(!p.standardIn || !p.standardOut) return where + " needs a clock-in and a clock-out time.";
      if(p.targetMin <= 0) return where + " needs a clock-out time after its clock-in time.";
      for(var j=0;j<i;j++){
        var q = rawPeriods[j];
        if(p.start <= q.end && q.start <= p.end) return where + " overlaps another period. Date ranges can't overlap.";
      }
    }
    return null;
  }

  // Expected Ramadan windows (Umm al-Qura). The actual start depends on the
  // moon sighting and can shift a day, so these are a starting point to edit.
  var RAMADAN_DATES = [
    {year:2027, start:"2027-02-08", end:"2027-03-08"},
    {year:2028, start:"2028-01-28", end:"2028-02-25"},
    {year:2029, start:"2029-01-16", end:"2029-02-13"},
    {year:2030, start:"2030-01-05", end:"2030-02-03"},
    {year:2031, start:"2030-12-26", end:"2031-01-23"}
  ];
  // The next Ramadan the list doesn't cover yet, as a period to edit, or null.
  // Matched by overlap: one whose start was moved a day for the moon sighting
  // used to be offered a second time. Its hours are the last Ramadan's on the
  // list, or six from the usual start (Saudi labour law's cap for Muslim
  // employees).
  function nextRamadan(current, base){
    var today = todayStr();
    var next = RAMADAN_DATES.find(function(r){
      return r.end >= today && !current.some(function(p){ return p.start && p.end && p.start <= r.end && p.end >= r.start; });
    });
    if(!next) return null;
    var last = current.filter(function(p){ return RAMADAN_NAME.test(p.name || "") && p.standardIn && p.standardOut; })
      .sort(function(a, b){ return a.start < b.start ? -1 : 1; }).pop();
    var endMin = (timeToMinutes(base.standardIn) + 360) % (24*60);
    var sin = last ? last.standardIn : base.standardIn;
    var sout = last ? last.standardOut : pad2(Math.floor(endMin/60)) + ":" + pad2(endMin%60);
    return { name: "Ramadan " + next.year, start: next.start, end: next.end,
      targetMin: spanMin(sin, sout), standardIn: sin, standardOut: sout };
  }

  onId("addRamadanBtn", "click", function(){
    var current = readPeriodRows();
    var next = nextRamadan(current, settings);
    if(!next){
      showToast("Ramadan is already set up for the years available. Use \"+ Other Dates\" to add another range.", "info");
      return;
    }
    current.push(next);
    renderPeriodRows(current);
    setScheduleDirty(true);

    var rows = document.querySelectorAll("#periodsList [data-period]");
    if(rows.length) rows[rows.length-1].scrollIntoView({behavior:"smooth", block:"nearest"});
  });

  onId("addPeriodBtn", "click", function(){
    var wrap = document.getElementById("periodsList");
    var current = readPeriodRows();
    current.push(shorterPeriod(settings));
    renderPeriodRows(current);
    setScheduleDirty(true);
    var rows = wrap.querySelectorAll("[data-period]");
    if(rows.length) rows[rows.length-1].querySelector('[data-p="name"]').focus();
  });

  onId("periodsList", "click", function(ev){
    var btn = ev.target.closest("[data-remove-period]");
    if(!btn) return;
    var row = btn.closest("[data-period]");
    var rows = Array.prototype.slice.call(document.querySelectorAll("#periodsList [data-period]"));
    var idx = rows.indexOf(row);
    var current = readPeriodRows();
    if(idx !== -1) current.splice(idx, 1);
    renderPeriodRows(current);
    setScheduleDirty(true);
  });

  // Admin > Organisation Defaults' own seasonal-periods editor — same
  // component, same validation, wired to the defaults form's own fields
  // instead of the viewer's personal `settings` (this edits what a brand new
  // account starts with, not anyone's live schedule).
  function currentDefaultsSchedule(){
    var sin = document.getElementById("dIn").value || DEFAULT_SETTINGS.standardIn;
    var sout = document.getElementById("dOut").value || DEFAULT_SETTINGS.standardOut;
    return { targetMin: spanMin(sin, sout) || DEFAULT_SETTINGS.targetMin, standardIn: sin, standardOut: sout };
  }

  // "+ Other Dates": a month of shorter days to edit, three quarters of the
  // usual hours from the usual start. The hours are the times, so the
  // shorter day is a shorter Clock Out rather than a separate number.
  function shorterPeriod(base){
    var now = new Date(), year = now.getFullYear() + (now.getMonth() ? 1 : 0); // the next January to end
    var mins = Math.round((spanMin(base.standardIn, base.standardOut) || base.targetMin) * 0.75);
    var endMin = (timeToMinutes(base.standardIn) + mins) % (24*60);
    return {
      name:"", start:year+"-01-01", end:year+"-01-31", targetMin: mins,
      standardIn: base.standardIn,
      standardOut: pad2(Math.floor(endMin/60)) + ":" + pad2(endMin%60)
    };
  }

  onId("addDefaultsRamadanBtn", "click", function(){
    var current = readPeriodRows("defaultsPeriodsList");
    var next = nextRamadan(current, currentDefaultsSchedule());
    if(!next){
      showToast("Ramadan is already set up for the years available. Use \"+ Other Dates\" to add another range.", "info");
      return;
    }
    current.push(next);
    renderPeriodRows(current, "defaultsPeriodsList");
    setDefaultsDirty(true);
    var rows = document.querySelectorAll("#defaultsPeriodsList [data-period]");
    if(rows.length) rows[rows.length-1].scrollIntoView({behavior:"smooth", block:"nearest"});
  });

  onId("addDefaultsPeriodBtn", "click", function(){
    var wrap = document.getElementById("defaultsPeriodsList");
    var current = readPeriodRows("defaultsPeriodsList");
    current.push(shorterPeriod(currentDefaultsSchedule()));
    renderPeriodRows(current, "defaultsPeriodsList");
    setDefaultsDirty(true);
    var rows = wrap.querySelectorAll("[data-period]");
    if(rows.length) rows[rows.length-1].querySelector('[data-p="name"]').focus();
  });

  onId("defaultsPeriodsList", "click", function(ev){
    var btn = ev.target.closest("[data-remove-period]");
    if(!btn) return;
    var row = btn.closest("[data-period]");
    var rows = Array.prototype.slice.call(document.querySelectorAll("#defaultsPeriodsList [data-period]"));
    var idx = rows.indexOf(row);
    var current = readPeriodRows("defaultsPeriodsList");
    if(idx !== -1) current.splice(idx, 1);
    renderPeriodRows(current, "defaultsPeriodsList");
    setDefaultsDirty(true);
  });
  // Mobile fallback only — the rail's own Settings item reaches the tab
  // directly. Same pattern as the header Admin button: click the real tab
  // control, then bring #tabContentCard on screen, since this button lives
  // up in the header rather than beside the content it's opening.
  onId("settingsBtn", "click", function(){
    document.querySelector('.tab-btn[data-tab="settings"]').click();
    var card = document.getElementById("tabContentCard");
    if(card) card.scrollIntoView({behavior:"smooth", block:"start"});
  });
  // Day one's one escape hatch. A brand-new account runs on the org default
  // schedule until someone changes it, and every figure the app will show is
  // measured against that — so the first run offers the schedule before it
  // offers anything else. Same hop as the header button above: click the real
  // tab control, then bring the card it opens into view.
  onId("firstRunSettingsBtn", "click", function(){
    document.querySelector('.tab-btn[data-tab="settings"]').click();
    // ...and then onto Working Hours, which is what the label promises. The
    // console opens on Profile — it is the first section, deliberately — so
    // "Set your working week first" used to land on a name and a photo and
    // leave the working week one more click away, unnamed. Clicking the real
    // nav item rather than reaching into initConsole keeps this on the same
    // rule the tab hop above follows: drive the control, not the state behind
    // it, so every aria-selected, section toggle and Save-visibility rule the
    // console owns happens exactly once and in one place.
    var hours = document.getElementById("cnav-hours");
    if(hours) hours.click();
    var card = document.getElementById("tabContentCard");
    if(card) card.scrollIntoView({behavior:"smooth", block:"start"});
  });
  // Every dashed ring that means "add a day", wherever it is drawn. Delegated
  // rather than bound per element because the Log's copy of it is rebuilt by
  // renderLog() on each pass — binding would mean re-binding, and re-binding on
  // a renderer that runs this often is how listeners accumulate. One rule, and
  // a ring that appears in a third empty state later is already wired.
  //
  // Same entry point as the Log's Add Entry button, so a day recorded from a
  // ring goes through the identical validation, overlap guard and save path.
  onId("appShell", "click", function(ev){
    if(ev.target.closest(".first-run-add")) openNewEntryForm();
  });
  onId("saveSettingsBtn", "click", async function(){
    // Admins save the whole schedule. Anyone else saves their own Start, End
    // and leave days, through set_my_schedule(), while that is allowed. The
    // database refuses the rest; this says so in words, and the button is
    // hidden then anyway.
    var ownTimes = canEditOwnTimes();
    if(!isAdmin && !ownTimes){
      showToast("Only an admin can change a schedule.", "error");
      return;
    }
    var days = [];
    DAY_NAMES.forEach(function(_, i){
      var box = document.getElementById("wd"+i);
      if(box && box.checked) days.push(i);
    });
    if(!days.length){ showToast("Pick at least one working day.", "error"); return; }

    var standardIn = document.getElementById("sIn").value;
    var standardOut = document.getElementById("sOut").value;
    if(!standardIn || !standardOut){
      showToast("Set both a Start and an End time.", "error");
      markFieldInvalid(!standardIn ? "sIn" : "sOut");
      return;
    }
    var targetMin = spanMin(standardIn, standardOut);
    if(targetMin <= 0){
      showToast("End has to be after Start.", "error");
      markFieldInvalid("sOut");
      return;
    }

    var leaveDays = parseFloat(document.getElementById("sLeaveDays").value);
    if(isNaN(leaveDays) || leaveDays < 0 || leaveDays > 365){
      showToast("Annual leave days must be between 0 and 365.", "error");
      markFieldInvalid("sLeaveDays");
      return;
    }

    // Nothing may be written on top of a schedule this app never managed to
    // read. A failed load leaves the form holding DEFAULT_SETTINGS, which look
    // exactly like a deliberate answer — one 500 and one ordinary Save replaced
    // a real Mon–Fri/6h30 week with Sun–Thu/8h, silently, with the true values
    // gone. The load has to succeed before the form is allowed to overwrite it.
    if(dataLoadFailed()){
      showToast("This schedule never loaded, so the form isn't showing the saved one. " +
                "Use Try Again at the top of the screen first.", "error");
      return;
    }
    // The same for the copy kept on this device: it may be older than the
    // schedule on the server, and saving it would put the old one back.
    if(deviceCopyShowing && isOwnData){
      showToast("This is the copy saved on this device, and it may be out of date. " +
                "Wait for the app to reconnect, then save.", "error");
      return;
    }

    // Validate the seasonal rows before saving so mistakes surface immediately.
    var rawPeriods = readPeriodRows();
    var periodsErr = validatePeriods(rawPeriods);
    if(periodsErr){ showToast(periodsErr, "error"); return; }

    var updated = Object.assign({}, settings, {
      workDays: days,
      targetMin: targetMin,
      standardIn: standardIn,
      standardOut: standardOut,
      annualLeaveDays: leaveDays,
      periods: rawPeriods
    });
    updated = normalizeSettings(updated);

    var btn = this;

    btn.disabled = true; btn.textContent = "Saving…";
    try{
      if(ownTimes){
        var res = await supabase.rpc("set_my_schedule",
          {p_start: standardIn, p_end: standardOut, p_leave_days: leaveDays});
        if(res.error) throw res.error;
        // The row as saved: the rest of it may have moved since it was read.
        updated = normalizeSettings(res.data);
      } else {
        await sbSaveSettings(viewedUserId, updated);
      }
      settings = updated;
      renderAll();
      showToast("Settings saved.", "success");
    }catch(err){
      showToast("Couldn't save settings: " + friendlyError(err), "error");
      // Switched off while this screen was open: read the switch again, which
      // locks the form and puts the saved schedule back in it.
      if(ownTimes && /turned off schedule editing/.test((err && err.message) || "")){
        await loadAppSettings();
        refreshSettingsPanel();
      }
    }finally{
      btn.disabled = false; btn.textContent = "Save Settings";
    }
  });

  // ---------- Filters ----------
  function currentPeriod(){ return sharedPeriod || {year:"all", month:"all"}; }
  function getMonthFilter(){ return currentPeriod().month; }
  function getLogYearFilter(){ return currentPeriod().year; }
  function getMonthlyYearFilter(){ return document.getElementById("monthlyYearSelect").value; }

  // One period, year + month, shared by the Log, Trends > Monthly and
  // Shortfall. Each used to keep its own pair, so looking at March in the Log
  // and switching to Shortfall landed back on this month. `sharedPeriod` is the
  // one source; the tabs' selects are views of it, redrawn by
  // syncPeriodSelects(). null until the first draw picks the defaults (this
  // year, this month). A chosen month always carries its own year, so the
  // states are: all time {all,all}, a whole year {2026,all}, or a month
  // {2026,2026-11}.
  var sharedPeriod = null;

  // Every month from the first entry through this one, plus any month with a
  // row (so a future-dated entry stays reachable). Not just months with a
  // row: Shortfall counts the empty workdays in between, so a month nobody
  // logged still has something to show and must be pickable. Ascending.
  function periodMonthKeys(){
    var todayMonthKey = monthKey(todayStr());
    var set = groupBy(entries, monthKey);
    set[todayMonthKey] = true;
    if(entries.length){
      var first = entries[0].date;
      entries.forEach(function(e){ if(e.date < first) first = e.date; });
      var p = first.split("-"), cy = +p[0], cm = +p[1];
      for(var n = 0; n < 1200; n++){
        var mk = cy + "-" + (cm < 10 ? "0" : "") + cm;
        if(mk > todayMonthKey) break;
        set[mk] = true;
        if(++cm > 12){ cm = 1; cy++; }
      }
    }
    return Object.keys(set).sort();
  }
  function periodMonthsIn(year, months){
    return year === "all" ? months.slice()
      : months.filter(function(k){ return k.indexOf(year + "-") === 0; });
  }
  // This month when it's inside the chosen year, otherwise the whole year.
  function periodDefaultMonth(year, months){
    var todayMonthKey = monthKey(todayStr());
    return periodMonthsIn(year, months).indexOf(todayMonthKey) !== -1 ? todayMonthKey : "all";
  }

  // Draws one tab's Period select -- All time, then each year as a group led
  // by the whole year and followed by its months, newest first -- from
  // sharedPeriod. Values: "all", "2026" or "2026-11".
  function fillPeriodSelect(sel, years, months){
    if(!sel) return;
    sel.innerHTML = '<option value="all">All time</option>' +
      years.map(function(y){
        return '<optgroup label="'+y+'"><option value="'+y+'">All of '+y+'</option>' +
          periodMonthsIn(y, months).reverse().map(function(k){
            return '<option value="'+k+'">'+monthLabel(k)+'</option>';
          }).join("") + '</optgroup>';
      }).join("");
    sel.value = sharedPeriod.month !== "all" ? sharedPeriod.month : sharedPeriod.year;
  }
  function periodFromValue(v){
    if(v === "all") return {year:"all", month:"all"};
    return v.length === 4 ? {year:v, month:"all"} : {year:v.slice(0, 4), month:v};
  }

  // The day the screen was last drawn for. A phone keeps the app open for
  // days, so the Log, Shortfall, Recap and Team stayed on December after the
  // new year began (2026-12-27): a view left on "this month" moves on with
  // the calendar, and one the person chose stays where they put it.
  // updateLiveClock() redraws when the day turns with the app on screen.
  var drawnDay = todayStr();
  function followCalendar(){
    var today = todayStr(), was = monthKey(drawnDay), now = monthKey(today);
    drawnDay = today;
    if(was === now) return;
    if(sharedPeriod && sharedPeriod.month === was) sharedPeriod = null;
    recapMonth = null; recapYear = null;
    if(teamMonth === was){
      teamMonth = null;
      if(tabIsOpen("team")) renderTeam();
    }
  }

  // Keeps sharedPeriod valid against the data as it is now (a sync, an import, a
  // delete, a switch to someone else's record), then redraws every tab's
  // selects and the month step buttons from it.
  function syncPeriodSelects(){
    var todayYear = String(new Date().getFullYear());
    var months = periodMonthKeys();
    var years = [];
    months.forEach(function(k){
      var y = k.slice(0, 4);
      if(years.indexOf(y) === -1) years.push(y);
    });
    years.sort().reverse();

    var year = sharedPeriod ? sharedPeriod.year : todayYear;
    var month = sharedPeriod ? sharedPeriod.month : monthKey(todayStr());
    if(year !== "all" && years.indexOf(year) === -1) year = todayYear;
    // A month outside the chosen year falls back to that year's default --
    // picking 2025 while on November 2026 shows 2025, not an empty month.
    if(month !== "all" && periodMonthsIn(year, months).indexOf(month) === -1){
      month = periodDefaultMonth(year, months);
    }
    if(month !== "all") year = month.slice(0, 4);
    sharedPeriod = {year:year, month:month};

    fillPeriodSelect(document.getElementById("logPeriodSelect"), years, months);
    fillPeriodSelect(document.getElementById("punctPeriodSelect"), years, months);
    // Monthly is a Year filter only: the tab is the trend across months.
    var mySel = document.getElementById("monthlyYearSelect");
    mySel.innerHTML = '<option value="all">All Years</option>' +
      years.map(function(k){ return '<option value="'+k+'">'+k+'</option>'; }).join("");
    mySel.value = year;

    var target = {"-1": stepTarget(-1, months), "1": stepTarget(1, months)};
    document.querySelectorAll(".period-step").forEach(function(btn){
      btn.disabled = !target[btn.getAttribute("data-step")];
    });
  }

  // The month a ‹ or › press lands on, or null at either end. From "All
  // Months" it lands on the default month if there is one, else the near end
  // of the chosen year.
  function stepTarget(dir, months){
    if(sharedPeriod.month === "all"){
      var inYear = periodMonthsIn(sharedPeriod.year, months);
      if(!inYear.length) return null;
      var def = periodDefaultMonth(sharedPeriod.year, months);
      if(def !== "all") return def;
      return dir < 0 ? inYear[inYear.length - 1] : inYear[0];
    }
    var i = months.indexOf(sharedPeriod.month) + dir;
    return (i >= 0 && i < months.length) ? months[i] : null;
  }

  // Changes the shared period and redraws whatever shows it. The hidden tabs
  // draw themselves from it when opened.
  function setPeriod(year, month){
    sharedPeriod = {year:year, month:month};
    syncPeriodSelects();
    renderLogWhenSeen();
    renderCharts();   // Trends (Monthly/Yearly) and Shortfall, if open
  }
  function stepPeriod(dir){
    var target = stepTarget(dir, periodMonthKeys());
    if(!target) return;
    setPeriod(target.slice(0, 4), target);
  }

  function populateFilters(){
    syncPeriodSelects();

    // Every day type is always offered, even ones not used yet — otherwise
    // there's no way to filter for a type until at least one exists.
    var tSel = document.getElementById("typeFilterSelect");
    var tPrev = tSel.value;
    var tKeys = Object.keys(TYPE_LABELS);
    tSel.innerHTML = '<option value="all">All Types</option>' +
      tKeys.map(function(k){ return '<option value="'+k+'">'+TYPE_LABELS[k]+'</option>'; }).join("");
    tSel.value = (tPrev === "all" || tKeys.indexOf(tPrev) !== -1) ? tPrev : "all";
  }

  function punctEntries(){
    var sp = currentPeriod(), year = sp.year, month = sp.month;
    return entries.filter(function(e){
      if(month !== "all") return monthKey(e.date) === month;
      if(year !== "all") return yearKey(e.date) === year;
      return true;
    });
  }
  // The date span the Shortfall filters cover, for unloggedWorkdays(). "All"
  // has no span of its own; unloggedWorkdays() then runs from the first entry.
  function punctRange(){
    var sp = currentPeriod(), year = sp.year, month = sp.month;
    if(month !== "all"){
      var p = month.split("-");
      return {from: month + "-01", to: dateToStr(new Date(+p[0], +p[1], 0))};
    }
    if(year !== "all") return {from: year + "-01-01", to: year + "-12-31"};
    return {from: "", to: ""};
  }
  function punctScopeLabel(){
    var sp = currentPeriod(), year = sp.year, month = sp.month;
    if(month !== "all") return monthLabel(month);
    if(year !== "all") return year;
    return "all time";
  }

  // Year + Month filter — used by the log table.
  // Month wins when set; otherwise Year narrows the range on its own.
  function filteredEntries(){
    var yf = getLogYearFilter();
    var mf = getMonthFilter();
    if(mf !== "all") return entries.filter(function(e){ return monthKey(e.date) === mf; });
    if(yf !== "all") return entries.filter(function(e){ return yearKey(e.date) === yf; });
    return entries.slice();
  }

  function getSearchFilters(){
    return {
      text: (document.getElementById("searchInput").value || "").trim().toLowerCase(),
      type: document.getElementById("typeFilterSelect").value,
      from: document.getElementById("fromDate").value,
      to: document.getElementById("toDate").value
    };
  }
  // Compares against the DEFAULT selection, not against "all". The year filter
  // defaults to the current year, so the old test was true on a completely
  // untouched view and the log permanently read "Showing 18 of 340" — implying
  // the user had narrowed something they had never touched.
  function anyFilterActive(){
    var f = getSearchFilters();
    var todayYear = String(new Date().getFullYear());
    var yearNarrowed  = getLogYearFilter() !== "all" && getLogYearFilter() !== todayYear;
    var monthNarrowed = getMonthFilter() !== "all" && getMonthFilter() !== monthKey(todayStr());
    return !!(f.text || f.from || f.to || f.type !== "all" || yearNarrowed || monthNarrowed);
  }

  // Month filter plus the search bar — used by the log table.
  function searchedEntries(){
    var f = getSearchFilters();
    return filteredEntries().filter(function(e){
      if(f.type !== "all" && (e.type || "regular") !== f.type) return false;
      if(f.from && e.date < f.from) return false;
      if(f.to && e.date > f.to) return false;
      if(f.text){
        var hay = ((e.note || "") + " " + typeLabel(e.type)).toLowerCase();
        if(hay.indexOf(f.text) === -1) return false;
      }
      return true;
    });
  }

  // The bar chart that lived here drew one categorical comparison — the
  // Year over Year card on Trends — and went with it. Trends draws
  // trajectories (renderTrendChart below); the Day Types donut
  // builds its own SVG.

  // A gently-smoothed line through a series of points: each segment is a cubic
  // Bezier whose control points sit at the segment's horizontal midpoint, at
  // the same height as their own endpoint. That keeps the curve monotonic
  // between points (no vertical overshoot) without the complexity of a real
  // spline — plenty smooth for a handful of monthly/yearly values.
  function smoothPathD(pts){
    if(!pts.length) return "";
    var d = "M" + pts[0].x.toFixed(1) + "," + pts[0].y.toFixed(1);
    for(var i=0;i<pts.length-1;i++){
      var p0 = pts[i], p1 = pts[i+1];
      var dx = (p1.x - p0.x) / 2;
      d += " C" + (p0.x+dx).toFixed(1) + "," + p0.y.toFixed(1) + " " +
                   (p1.x-dx).toFixed(1) + "," + p1.y.toFixed(1) + " " +
                   p1.x.toFixed(1) + "," + p1.y.toFixed(1);
    }
    return d;
  }

  // ---------- Trend chart ----------
  // A line/area chart for anything read as a trajectory over many points
  // (hours per day, by week/month) rather than a handful of categories to
  // compare — a bar repeated 12-30 times reads as noise, where a line reads
  // as a shape. data: [{label, value (minutes), targetMin,
  // hasEntry, met}]. `met` (value >= that point's target) colors the point's
  // dot; set hasEntry:false for a gap the line breaks around instead of
  // drawing through, so a future or unlogged period never looks like a real
  // zero. opts.accent overrides the line/area color (default --ink-600) —
  // the Shortfall tab's chart passes --negative, since every point there is
  // already a bad-news number and green dots would say the opposite.
  function renderTrendChart(container, data, opts){
    if(!container) return;
    opts = opts || {};
    var h = opts.height || 150;
    if(!data.length){ container.innerHTML = '<div class="empty-state">Nothing to chart yet.</div>'; return; }

    var w = Math.max(container.clientWidth || 0, 260);
    // 44 on the left, not 12: the chart now carries a labelled y-axis, and
    // the labels need a gutter to sit in. "8h 30m" at 9px is ~30px wide, plus
    // 8px of air before the plot starts.
    var padL = 44, padR = 12, padTop = 22;
    var slot = (w - padL - padR) / Math.max(data.length - 1, 1);

    var axisFont  = slot >= 42 ? 10 : (slot >= 32 ? 9.5 : (slot >= 24 ? 8.5 : (slot >= 18 ? 7.5 : 6.5)));
    var valueFont = slot >= 46 ? 10.5 : (slot >= 36 ? 9.5 : (slot >= 28 ? 8.5 : (slot >= 20 ? 7 : 6)));
    // A single point has no slot to derive spacing from, so the line/dot
    // still needs somewhere to sit — center it.
    if(data.length === 1) slot = w - padL - padR;

    var longest = data.reduce(function(m, d){ return Math.max(m, String(d.label).length); }, 0);
    var estWidth = longest * axisFont * 0.55;
    var rotate = data.length > 1 && estWidth > slot - 2;
    var padBottom = rotate ? Math.min(estWidth * 0.72, 46) + 8 : 22;

    // Fallback only — for a point without its own d.targetMin. Each point's
    // real reference is drawn as its own segment below, not this one flat
    // number for the whole chart.
    var targetMin = opts.targetMin != null ? opts.targetMin : targetMinPerDay();

    // ---- Vertical domain ----
    // This used to be hard-anchored at zero: yOf() mapped 0 to the baseline
    // and 1.15x the largest value to the top. That is right for a series that
    // starts near zero — the Shortfall chart runs 1h to 4h and genuinely
    // wants zero in frame — and useless for one that does not. The average
    // hours chart sits at 8h against an 8h target, so every point landed at
    // 87% of the height with the whole bottom of the card an empty gradient,
    // and the period-to-period differences that are the entire point of a trend
    // (8h 1m vs 8h) were a 0.2% wobble: a dead flat line, with the target
    // line hidden underneath it.
    //
    // So: keep zero when the data reaches down toward it, and window the
    // domain when the data lives in a band far above it. The lo >= 35% of hi
    // test is what separates the two cases, and it keeps every existing
    // zero-based chart exactly as it was.
    var hi = Math.max(targetMin, 1), lo = Infinity, plotted = false;
    data.forEach(function(d){
      if(d.hasEntry !== false && d.value != null){
        hi = Math.max(hi, d.value); lo = Math.min(lo, d.value); plotted = true;
      }
      if(d.targetMin){ hi = Math.max(hi, d.targetMin); lo = Math.min(lo, d.targetMin); }
    });
    if(targetMin > 0) lo = Math.min(lo, targetMin);
    if(!plotted || !isFinite(lo)) lo = 0;

    var domLo = 0, domHi = hi * 1.15;
    if(lo > 0 && lo >= hi * 0.35){
      var span = hi - lo;
      // A floor on the span, so windowing cannot turn noise into a mountain.
      // Four weeks that differ by one minute are four weeks that are the
      // same; blown up to fill the card they would read as a real swing, and
      // a chart that lies in the flattering direction is worse than one that
      // wastes space. 12% of the scale is enough that a genuine half-hour
      // move is clearly visible while a one-minute move stays flat.
      var minSpan = Math.max(hi * 0.12, 30);
      if(span < minSpan){
        var mid = (hi + lo) / 2;
        lo = mid - minSpan / 2; hi = mid + minSpan / 2; span = minSpan;
      }
      domLo = Math.max(0, lo - span * 0.18);
      domHi = hi + span * 0.18;
    }
    if(domHi - domLo < 1) domHi = domLo + 1;
    // An area fill reads as "how much", and it can only mean that when the
    // bottom of the plot is zero. On a windowed domain the fill would shade
    // from the line down to 7h 33m and invite exactly the wrong reading, so
    // the windowed case is a plain line and the zero-based case keeps its
    // area. This is why the Shortfall chart still has one and the average
    // hours chart no longer does.
    var zeroBased = domLo === 0;

    var plotH = h - padTop - padBottom;
    function yOf(val){
      var t = (Math.max(val, domLo) - domLo) / (domHi - domLo);
      return h - padBottom - Math.min(Math.max(t, 0), 1) * plotH;
    }
    function xOf(i){ return data.length === 1 ? padL + slot/2 : padL + slot*i; }

    // ---- Gridline steps ----
    // Minutes, so the "nice" numbers are the ones a clock actually has:
    // quarter/half/whole hours, then multiples of an hour. A generic
    // 1/2/5 x 10^n ladder would happily label a chart of hours at 250-minute
    // intervals, which nobody reads as anything.
    function niceStepMin(range, want){
      var raw = range / Math.max(want, 1);
      var steps = [5, 10, 15, 20, 30, 60, 90, 120, 180, 240, 360, 480, 720, 1440];
      for(var s = 0; s < steps.length; s++){ if(steps[s] >= raw) return steps[s]; }
      return steps[steps.length - 1];
    }

    var cPos = cssVar("--positive"), cUnder = cssVar("--negative"),
        cLine = cssVar("--line"),
        cGold = cssVar("--gold-deep"), // see the .swatch.target note in index.html
        cAccent = opts.accent || cssVar("--ink-600");

    function valueText(mins){ return (opts.formatter || minutesToHoursStr)(mins); }

    // A figure on every point only where each has room for one. Twelve months
    // on a phone printed them at 7px, over each other; there it is the latest
    // alone, at a size that reads, and a tap on any point says its own.
    var lastDrawn = -1, widestValue = 0;
    data.forEach(function(d, i){
      if(d.hasEntry === false) return;
      lastDrawn = i; widestValue = Math.max(widestValue, valueText(d.value || 0).length);
    });
    var labelAll = widestValue * 9.5 * 0.55 <= slot;
    if(!labelAll) valueFont = 10.5;

    var chartName = opts.name || "Trend chart";
    var described = data.map(function(d){ return d.label + " " + (d.hasEntry === false ? "no data" : valueText(d.value || 0)); }).join(", ");
    var titleId = "cht" + Math.random().toString(36).slice(2,8);
    var gradId  = "chg" + Math.random().toString(36).slice(2,8);

    var svg = '<svg class="chart-wrap trend-chart" viewBox="0 0 '+w+' '+h+'" width="100%" height="'+h+'" ' +
      'role="img" aria-labelledby="'+titleId+'">' +
      '<title id="'+titleId+'">'+escapeHtml(chartName)+'</title>' +
      '<desc>'+escapeHtml(described)+'</desc>' +
      '<defs><linearGradient id="'+gradId+'" x1="0" y1="0" x2="0" y2="1">' +
        '<stop offset="0%" stop-color="'+cAccent+'" stop-opacity=".22"/>' +
        '<stop offset="100%" stop-color="'+cAccent+'" stop-opacity="0"/>' +
      '</linearGradient></defs>';

    // ---- Gridlines and the y-axis ----
    // There was no vertical reference of any kind: a line floating in a
    // gradient, with the only numbers in the chart printed on the points
    // themselves. That reads as a shape but cannot be read as a quantity —
    // you could see the line was flat, but not what it was flat AT, and the
    // gold dashed target line had nothing to be measured against either.
    // Drawn first so the area, the line and the dots all sit over them.
    var gridStep = niceStepMin(domHi - domLo, h >= 150 ? 4 : 3);
    var gridFont = Math.max(8, Math.min(9.5, axisFont));
    for(var gv = Math.ceil(domLo / gridStep) * gridStep; gv <= domHi + 0.5; gv += gridStep){
      var gy = yOf(gv);
      if(gy < padTop - 2 || gy > h - padBottom + 0.5) continue;
      svg += '<line x1="'+padL+'" y1="'+gy.toFixed(1)+'" x2="'+(w-padR)+'" y2="'+gy.toFixed(1)+'" ' +
             'stroke="'+cLine+'" stroke-width="1" opacity=".6"/>';
      svg += '<text x="'+(padL-8)+'" y="'+(gy + gridFont*0.35).toFixed(1)+'" text-anchor="end" ' +
             'class="bar-label" style="font-size:'+gridFont+'px;">'+escapeHtml(valueText(gv))+'</text>';
    }

    // A step, not one flat line: each point's own target (a seasonal period
    // can put a 5h week/month right next to an 8h one) gets its own dashed
    // segment, spanning the midpoints to its neighbors, instead of implying a
    // single constant target across the whole chart.
    data.forEach(function(d, i){
      var t = d.targetMin != null ? d.targetMin : targetMin;
      if(t > 0){
        var segL = i === 0 ? padL : (xOf(i-1) + xOf(i)) / 2;
        var segR = i === data.length-1 ? (w - padR) : (xOf(i) + xOf(i+1)) / 2;
        var ty = yOf(t);
        svg += '<line x1="'+segL.toFixed(1)+'" y1="'+ty.toFixed(1)+'" x2="'+segR.toFixed(1)+'" y2="'+ty.toFixed(1)+'" stroke="'+cGold+'" stroke-width="1.2" stroke-dasharray="4 3"/>';
      }
    });

    // Break the line/area into runs of consecutive hasEntry points, so a gap
    // (a future month, a week nobody logged) opens the line rather than
    // dipping to a misleading zero.
    var runs = [], current = [];
    data.forEach(function(d, i){
      if(d.hasEntry === false){ if(current.length){ runs.push(current); current = []; } return; }
      current.push({x: xOf(i), y: yOf(d.value || 0)});
    });
    if(current.length) runs.push(current);

    runs.forEach(function(pts){
      if(pts.length > 1){
        if(zeroBased){
          var areaD = smoothPathD(pts) +
            " L" + pts[pts.length-1].x.toFixed(1) + "," + (h-padBottom).toFixed(1) +
            " L" + pts[0].x.toFixed(1) + "," + (h-padBottom).toFixed(1) + " Z";
          svg += '<path d="'+areaD+'" fill="url(#'+gradId+')" class="trend-area"/>';
        }
        // A soft glow in the line's own accent colour — hex+alpha, not a
        // separate token, since the accent itself is already dynamic
        // (opts.accent). Restrained on purpose: a blurred, low-alpha shadow
        // the same hue as the stroke, not a neon halo.
        svg += '<path d="'+smoothPathD(pts)+'" fill="none" stroke="'+cAccent+'" stroke-width="2.25" ' +
               'pathLength="1" stroke-linecap="round" stroke-linejoin="round" class="trend-line" ' +
               'style="filter:drop-shadow(0 0 4px '+cAccent+'80)"/>';
      } else if(pts.length === 1 && data.length === 1){
        // One point, nothing to connect: still show the accent as a short
        // baseline tick so the chart doesn't read as broken.
        svg += '<line x1="'+padL+'" y1="'+pts[0].y.toFixed(1)+'" x2="'+(w-padR)+'" y2="'+pts[0].y.toFixed(1)+'" ' +
               'stroke="'+cAccent+'" stroke-width="1.5" stroke-dasharray="1 5" stroke-linecap="round" opacity=".5"/>';
      }
    });

    data.forEach(function(d, i){
      var cx = xOf(i), val = d.value || 0;
      var delay = Math.min(i, 10) * 32;
      var delayStyle = "animation-delay:" + delay + "ms;";
      var hasEntry = d.hasEntry !== false;
      var met = d.met != null ? d.met : (val >= (d.targetMin != null ? d.targetMin : targetMin));
      // A label centered on the first or last point overhangs the SVG's own
      // edge by half its width and gets clipped. Anchoring it to grow inward
      // instead — start at the first point, end at the last — keeps every
      // label fully inside the viewBox without needing extra side padding.
      var edgeAnchor = i === 0 ? "start" : (i === data.length-1 ? "end" : "middle");

      if(hasEntry){
        var cy = yOf(val);
        var dotColor = met ? cPos : cUnder;
        svg += '<circle cx="'+cx.toFixed(1)+'" cy="'+cy.toFixed(1)+'" r="4" fill="'+dotColor+'" stroke="var(--card)" stroke-width="1.5" class="trend-dot" style="'+delayStyle+'">'+
               '<title>'+escapeHtml(d.label)+': '+valueText(val)+'</title></circle>';
        var above = cy - 8 >= padTop;
        var ty2 = above ? cy - 8 : cy + valueFont + 8;
        if(labelAll || i === lastDrawn) svg += '<text x="'+cx.toFixed(1)+'" y="'+ty2.toFixed(1)+'" text-anchor="'+edgeAnchor+'" class="bar-value" '+
               'style="font-size:'+valueFont+'px;'+delayStyle+'">'+valueText(val)+'</text>';
        // A generous invisible hit target, not the 4px dot itself — the dot
        // is sized to look right on the line, not to be pointed at, and is
        // especially too small to tap reliably.
        svg += '<circle cx="'+cx.toFixed(1)+'" cy="'+cy.toFixed(1)+'" r="11" class="trend-hit" data-idx="'+i+'"/>';
      } else {
        svg += '<circle cx="'+cx.toFixed(1)+'" cy="'+(h-padBottom).toFixed(1)+'" r="3" fill="none" stroke="'+cLine+'" stroke-width="1.5" class="trend-dot" style="'+delayStyle+'">'+
               '<title>'+escapeHtml(d.label)+': no data</title></circle>';
      }

      if(rotate){
        var lx = cx.toFixed(1), ly = (h - padBottom + 12).toFixed(1);
        svg += '<text x="'+lx+'" y="'+ly+'" text-anchor="end" class="bar-label" '+
               'transform="rotate(-45 '+lx+' '+ly+')" style="font-size:'+axisFont+'px;'+delayStyle+'">'+escapeHtml(d.label)+'</text>';
      } else {
        svg += '<text x="'+cx.toFixed(1)+'" y="'+(h-7)+'" text-anchor="'+edgeAnchor+'" class="bar-label" '+
               'style="font-size:'+axisFont+'px;'+delayStyle+'">'+escapeHtml(d.label)+'</text>';
      }
    });

    // The floating value callout: hidden until a point is hovered (mouse) or
    // tapped (touch), positioned in the same viewBox coordinate space as
    // everything else so no separate HTML-overlay positioning math is
    // needed. One shared <g>, moved and re-labelled per point rather than
    // one per point, since only ever one is visible at a time.
    var calloutW = 78, calloutH = 36;
    svg += '<g class="trend-callout" aria-hidden="true">'+
      '<rect class="trend-callout-bg" width="'+calloutW+'" height="'+calloutH+'" rx="8"/>'+
      '<text class="trend-callout-date" x="'+(calloutW/2)+'" y="14" text-anchor="middle"></text>'+
      '<text class="trend-callout-value" x="'+(calloutW/2)+'" y="27" text-anchor="middle"></text>'+
    '</g>';

    svg += '</svg>';
    container.innerHTML = svg;
    syncChartLegend(container);

    var callout = container.querySelector(".trend-callout");
    var calloutDate = callout.querySelector(".trend-callout-date");
    var calloutValue = callout.querySelector(".trend-callout-value");
    var activeHitIdx = null;

    function positionCallout(i){
      var d = data[i];
      var cx = xOf(i), cy = yOf(d.value || 0);
      var x = Math.min(Math.max(cx - calloutW/2, padL), w - padR - calloutW);
      // Flips below the point instead of clipping past the chart's own top
      // edge — only reachable for a point sitting right under the target
      // line near the very top of the plot.
      var above = cy - 14 - calloutH >= 0;
      var y = above ? cy - 14 - calloutH : cy + 14;
      callout.setAttribute("transform", "translate("+x.toFixed(1)+","+y.toFixed(1)+")");
      calloutDate.textContent = d.label;
      calloutValue.textContent = valueText(d.value || 0);
    }
    function showCallout(i){ positionCallout(i); callout.classList.add("show"); activeHitIdx = i; }
    function hideCallout(){ callout.classList.remove("show"); activeHitIdx = null; }

    container.querySelectorAll(".trend-hit").forEach(function(hit){
      var i = +hit.getAttribute("data-idx");
      // pointerenter/leave for a mouse, which can rest on a point without
      // committing to a tap; click as the touch path, since touch has no
      // hover to rest into. Both funnel into the same show/hideCallout.
      hit.addEventListener("pointerenter", function(ev){ if(ev.pointerType !== "touch") showCallout(i); });
      hit.addEventListener("pointerleave", function(ev){ if(ev.pointerType !== "touch") hideCallout(); });
      hit.addEventListener("click", function(){
        activeHitIdx === i ? hideCallout() : showCallout(i);
      });
    });
  }

  // ---------- Stats ----------
  // A count of days with a half-day leave as half a day: "11.5", "3". The
  // same weights every average divides by (dayWeight in summarize()), so
  // wherever a count stands beside a total and an average, Days x Avg / Day
  // is the Total. Counted whole, a month read 12 days, 93h 52m, 8h 10m a
  // day -- and 93h 52m over 12 is 7h 49m.
  function fmtDayCount(n){ return n % 1 === 0 ? String(n) : n.toFixed(1); }
  function dayCountLabel(n, noun){
    noun = noun || "day";
    return fmtDayCount(n) + " " + noun + (n === 1 ? "" : "s");
  }

  // A .stat-segs run under one of the four figures: one pill per state
  // ("on", "over", "under", or "" for an empty one). Nothing to show is one
  // empty track, so the card keeps its bar rather than losing its bottom edge.
  function paintSegs(id, states){
    var el = document.getElementById(id);
    if(!el) return;
    el.innerHTML = (states.length ? states : [""]).map(function(st){
      return st ? '<i class="is-' + st + '"></i>' : '<i></i>';
    }).join("");
  }

  // Which streak count has already played its milestone-clause landing
  // animation this session — renderStats() runs on every tab visit, punch
  // and data reload, and without this the clause would replay every single
  // time rather than once at the moment it's actually earned. null, not 0,
  // so a genuine (if impossible) 0-length "milestone" isn't mistaken for
  // "nothing announced yet".
  var lastAnnouncedMilestoneStreak = null;

  // ---------- Overview, day one ----------
  // The stat cards, the portrait and the Day Types dial are all lagging
  // measures. On an account with no entries they render as five zeros and
  // three empty states stacked above the clock, which on a phone puts the one
  // action this screen exists for below roughly 4000px of nothing. Swap them
  // for a single card until the first day lands.
  //
  // Gated on !dataLoadFailed() deliberately: an empty `entries` means "nothing
  // logged" only when the load actually succeeded. After a failure it means
  // "we don't know", and telling someone with four hundred days of history
  // that their first day starts here is precisely the defect the load-failure
  // banner and renderLog()'s own dataLoadFailed() branch exist to prevent.
  //
  // isOwnData keeps it off an admin's screen while they are viewing someone
  // else: "your first day" is the wrong sentence about another person's
  // record, and an admin cannot punch that clock anyway (see punchClock).
  // Your own record, nothing logged, and the load actually succeeded. The last
  // clause is the one that matters: telling somebody with four hundred days
  // that their weeks take shape here, because a fetch failed, is exactly what
  // dataLoadFailed() exists to prevent.
  //
  // And it lasts through the first shift. It used to end at the first clock-in,
  // which swapped this card for a row of zeros -- "0h", "+0h", "0d" -- at the
  // moment someone had just started: four figures about a day that was not over
  // yet. The card stays until that first day has a clock-out (or anything else
  // has been logged), and says the day is underway meanwhile.
  function firstRunActive(){
    if(!isOwnData || dataLoadFailed()) return false;
    return entries.length === 0 || !!firstDayOpen();
  }
  // The one entry of a record whose only entry is today's open shift.
  function firstDayOpen(){
    if(entries.length !== 1) return null;
    var e = entries[0];
    return e.date === todayStr() && e.clockIn && !e.clockOut && countsAsWorked(e.type) ? e : null;
  }

  function renderOverviewFirstRun(){
    // Trends and Shortfall answer the same question as the Overview on an
    // account with nothing in it, so they take the same condition rather than
    // inventing one each: your own record, nothing logged, and the load
    // actually succeeded. That last clause is the one that matters — telling
    // someone with four hundred days that their weeks take shape here, because
    // a fetch failed, is exactly what dataLoadFailed() exists to prevent.
    var firstRun = firstRunActive();
    var open = firstRun && firstDayOpen();
    var title = document.getElementById("firstRunTitle");
    var sub = document.getElementById("firstRunSub");
    if(title) title.textContent = open ? "Your first day is underway" : "Your first day starts here";
    if(sub) sub.textContent = open
      ? "Clocked in at " + formatTime12(open.clockIn) + ". Clock out when you finish, and your hours, punctuality and leave start from there."
      : "Clock in when you start and out when you finish. Hours, punctuality and leave all build themselves from there.";
    // An admin sets schedules, so only an admin is offered to set one; anyone
    // else is offered to look at the one they were given.
    var weekLink = document.getElementById("firstRunSettingsBtn");
    if(weekLink) weekLink.textContent = isAdmin ? "Set your working week first" : "Check your working week";
    [["tab-overview", "overviewFirstRun"],
     ["tab-trends", "trendsFirstRun"],
     ["tab-punctuality", "punctFirstRun"]].forEach(function(pair){
      var panel = document.getElementById(pair[0]);
      var card = document.getElementById(pair[1]);
      if(!panel || !card) return;
      panel.classList.toggle("is-first-run", firstRun);
      card.hidden = !firstRun;
    });
    // The card has the clock button on day one, so the sky leaves its own out.
    document.body.classList.toggle("first-run", firstRun);
    // The shared chrome is set on tab activation, which has already happened by
    // the time the first entry lands. Without this the sub-tabs and selects
    // stay hidden on the tab you are standing on until you navigate away.
    var active = document.querySelector(".tab-panel.active");
    if(active) applyFilterBarVisibility(active.id.replace(/^tab-/, ""), activeSubtab());
  }

  // Whether a day keeps the streak going: hours were worked on it -- or it
  // is a remote, trip or training day, a working day whether or not clock
  // times were kept. Logged without times those compute as 0h worked, and
  // read as a day not worked: one remote day with no punches reset the
  // streak (owner, 2026-11-19). Leave, sick days and holidays still break it,
  // and so does a day left without a clock-out.
  function countsForStreak(rec){
    if(!rec) return false;
    if(!rec.clockIn && NO_TARGET_TYPES.indexOf(rec.type) !== -1) return true;
    var c = computeEntry(rec);
    return !!(c.workedMin && c.workedMin > 0);
  }

  function renderStats(){
    var today = todayStr();
    var mk = monthKey(today);

    var monthEntries = entries.filter(function(e){ return monthKey(e.date) === mk; });
    var ms = summarize(monthEntries);

    document.getElementById("monthAvg").textContent = ms.loggedDays ? minutesToHoursStr(ms.avgMin) : "0h";

    document.getElementById("heroMonthLabel").textContent = new Date().toLocaleDateString(APP_LOCALE, {month:"long", year:"numeric"});
    // A flat single-day target would misrepresent a month that mixes, say,
    // Ramadan's 5h days with regular 8h ones — averaging the logged days'
    // own targets (ms.targetSum) keeps this in step with the Diff/bank figure,
    // which is summed the same way.
    var targetPerDay = ms.dayWeight ? (ms.targetSum / ms.dayWeight) : (targetMinPerDay() || 1);
    // Floored, not rounded — see the note by pMetRate: 99.6% rounding up to
    // "100%" would claim the target was fully met when it's still short.
    var progressPct = ms.loggedDays ? Math.max(0, Math.min(100, Math.floor((ms.avgMin / targetPerDay) * 100))) : 0;
    // Workdays this month with no entry at all, through yesterday and not
    // before the first day ever logged: the days Shortfall counts as a full
    // day short and the Calendar marks "Not logged". The average and the
    // bank count logged days only (a decision, see unloggedWorkdays), so the
    // line says how many there are instead of letting them vanish -- with 12
    // of them, Overview read on target while Shortfall read ~96h short
    // (owner, 2026-11-19).
    var notLogged = unloggedWorkdays(mk + "-01", "").length;
    // The target leads the line because it is what the bar under it is
    // measured against; the day count says how much the average rests on.
    document.getElementById("monthAvgDetail").textContent = (ms.loggedDays
      ? "Target " + minutesToHoursStr(targetPerDay) + " · " + dayCountLabel(ms.dayWeight, "workday")
      : "No workdays logged yet this month") +
      (notLogged ? " · " + notLogged + " not logged" : "") +
      (ms.incompleteDays ? " · " + ms.incompleteDays + " incomplete" : "");
    var progressFill = document.getElementById("heroProgressFill");
    progressFill.style.transform = "scaleX(" + (progressPct / 100) + ")";
    var avgMeter = progressFill.closest(".stat-meter");
    // Green once the month is actually at target, lime while it is still
    // climbing — the same reading the Team bar and the Calendar dots give.
    avgMeter.classList.toggle("is-met", ms.loggedDays > 0 && progressPct >= 100);
    // The share the bar draws, said for a screen reader; floored as above.
    avgMeter.setAttribute("aria-label", ms.loggedDays
      ? progressPct + "% of the " + minutesToHoursStr(targetPerDay) + " daily target"
      : "No workdays logged yet this month");

    var otEl = document.getElementById("otBank");
    otEl.textContent = signed(ms.diffSum);
    otEl.className = "stat-value " + (ms.diffSum > 0 ? "positive" : (ms.diffSum < 0 ? "negative" : ""));
    document.getElementById("otBankDetail").textContent =
      new Date().toLocaleDateString(APP_LOCALE, {month:"long"}) + " vs. target";
    // Where the figure came from: one pill per day that moved it, in date
    // order, green for a day at or over its target and red for one under.
    // The same days summarize() adds into diffSum — a day with no target
    // (remote, trip, training), an off-day or one still open moves nothing,
    // so it draws nothing.
    var overDays = 0, underDays = 0;
    var otDays = monthEntries.slice().sort(function(a, b){
      return a.date < b.date ? -1 : (a.date > b.date ? 1 : 0);
    }).map(function(e){
      if(!countsAsWorked(e.type) || !isScheduled(e.date)) return "";
      var c = computeEntry(e);
      if(c.workedMin === null || !c.targetMin) return "";
      if(c.diffMin >= 0){ overDays++; return "over"; }
      underDays++;
      return "under";
    }).filter(Boolean);
    paintSegs("otMeterSegs", otDays);
    document.getElementById("otMeter").setAttribute("aria-label", otDays.length
      ? overDays + " day" + (overDays===1?"":"s") + " at or over target this month, " + underDays + " under"
      : "No days counted against the target yet this month");

    // Streak: consecutive scheduled workdays with worked time logged.
    //
    // Any scheduled day without worked minutes breaks the streak, including
    // leave, sick and holiday days — this counts actual days worked in a row,
    // not "days not disqualified." A vacation is a real break in the streak.
    //
    // Today is deliberately skipped while it is still in progress. Starting the
    // scan at today meant that every working morning — before the first punch,
    // and all day while clocked in but not yet out — the scan hit a day with no
    // usable hours and broke immediately, so a 40-day streak displayed as 0
    // precisely when the user opened the app to start work.
    var streak = 0, cursor = new Date(), scanned = 0;
    var todayRec = entries.find(function(e){ return e.date === todayStr(); });
    var todayComplete = countsForStreak(todayRec);
    if(!todayComplete) cursor.setDate(cursor.getDate()-1);
    while(scanned < 400){
      scanned++;
      var dStr = dateToStr(cursor);
      if(settings.workDays.indexOf(cursor.getDay()) !== -1){
        var rec = entries.find(function(e){ return e.date === dStr; });
        if(countsForStreak(rec)) streak++;
        else break;
      }
      cursor.setDate(cursor.getDate()-1);
    }
    // "3d", not a bare "3". Three of the four figures in this row carry their
    // unit inline — 9h 13m, +11h 16m, 17d — and this one was the only number
    // on the row that needed its own caption read before it meant anything.
    // Days is also the same unit the Leave Balance beside it uses, so the row
    // now reads consistently across all four.
    document.getElementById("streak").textContent = streak + "d";
    // The last ten workdays under the figure, oldest first, filled for each
    // one worked: the run the streak counts and what came before it. Same
    // starting day, same workdays and the same test as the scan above.
    var recent = [], workedRecent = 0, day = new Date();
    if(!todayComplete) day.setDate(day.getDate()-1);
    for(var back = 0; recent.length < 10 && back < 70; back++){
      if(settings.workDays.indexOf(day.getDay()) !== -1){
        var dayStr = dateToStr(day);
        var dayRec = entries.find(function(e){ return e.date === dayStr; });
        var dayWorked = countsForStreak(dayRec);
        if(dayWorked) workedRecent++;
        recent.unshift(dayWorked ? "on" : "");
      }
      day.setDate(day.getDate()-1);
    }
    paintSegs("streakMeterSegs", recent);
    document.getElementById("streakMeter").setAttribute("aria-label", recent.length
      ? "Worked " + workedRecent + " of your last " + recent.length + " workdays"
      : "No workdays in your schedule");
    // Marks a genuine milestone the day the streak reaches it — never
    // permanent, since tomorrow it's just one more day and the exact match
    // stops firing on its own. Kept to the ledger's own quiet register: no
    // exclamation marks, no badge, nothing that reads as a second ornament
    // alongside the seal (see DESIGN.md's one-ornament rule).
    var STREAK_MILESTONES = {
      7: "a full week unbroken", 14: "two weeks unbroken", 30: "a month unbroken",
      50: "fifty days unbroken", 100: "a hundred days unbroken",
      200: "two hundred days unbroken", 365: "a full year unbroken"
    };
    var streakDetailEl = document.querySelector("#streak + .stat-detail");
    var streakBase = "Workdays in a row";
    var milestone = STREAK_MILESTONES[streak];
    if(milestone){
      // Landing only fires the first time THIS streak count renders as a
      // milestone — a revisit later the same day (or the same streak
      // surviving a tab switch) shows the clause already settled, not
      // replaying the beat.
      var isNewLanding = lastAnnouncedMilestoneStreak !== streak;
      lastAnnouncedMilestoneStreak = streak;
      streakDetailEl.innerHTML = escapeHtml(streakBase) + ' <span class="milestone-clause' +
        (isNewLanding ? " landing" : "") + '">— ' + escapeHtml(milestone) + '</span>';
    } else {
      streakDetailEl.textContent = streakBase;
    }
    streakDetailEl.classList.toggle("milestone", !!milestone);

    var todayEntry = entries.find(function(e){ return e.date === today; });
    var seal = document.getElementById("todaySeal");
    var sealValue = document.getElementById("sealValue");
    seal.className = "seal";
    var sealText;
    if(todayEntry){
      var tc = computeEntry(todayEntry);
      // A remote, trip or training day logged without clock times has no
      // hours to state: it computed as "0h" here, which reads as a day not
      // worked. Named, as an excused day is.
      if(tc.excused || (!todayEntry.clockIn && NO_TARGET_TYPES.indexOf(todayEntry.type) !== -1)){
        sealText = typeLabel(todayEntry.type);
      }
      // Open first. A running remote/trip/training shift owes no target, so
      // computeEntry reports it as zero hours worked -- and with the figure
      // tested first, the seal said "0h" all day to someone who was clocked in.
      else if(tc.open){ sealText = "Clocked in"; }
      else if(tc.workedMin !== null){
        sealText = minutesToHoursStr(tc.workedMin);
        seal.classList.add(tc.diffMin >= 0 ? "status-over" : "status-under");
      }
      else { sealText = "Not logged"; }
    } else {
      sealText = isScheduled(today) ? "Not logged" : "Day off";
    }
    sealValue.textContent = sealText;
    // Short figures like "8h" get the big number treatment; longer status
    // words shrink so they never wrap inside the small circle.
    sealValue.classList.toggle("long", sealText.length > 6);

    // The sky says the same day in its own words, on every width.
    todayStatus = sealText;
    // An open shift replaces "Clocked in" with the shift itself.
    liveShiftKey = null;
    paintLiveShift();

    renderClockControls();

    renderLeaveBalance();
    if(dataLoadFailed()) blankStatsForFailedLoad();
  }

  // A failed load has no figures, and zeros are figures: "0h", "+0h", "0d"
  // and a full leave balance read as an account that had never logged a day,
  // to people with hundreds. The four tiles and today's status say "—" until
  // the record loads; the notice at the top says why.
  function blankStatsForFailedLoad(){
    ["monthAvg", "otBank", "streak", "leaveBalance"].forEach(function(id){
      var el = document.getElementById(id);
      if(el){ el.textContent = "—"; el.className = "stat-value"; }
    });
    ["monthAvgDetail", "otBankDetail", "leaveBalanceDetail"].forEach(function(id){
      var el = document.getElementById(id);
      if(el) el.textContent = "Not loaded";
    });
    var streakDetail = document.querySelector("#streak + .stat-detail");
    if(streakDetail){ streakDetail.textContent = "Not loaded"; streakDetail.classList.remove("milestone"); }
    ["heroProgressFill", "leaveMeterFill"].forEach(function(id){
      var el = document.getElementById(id);
      if(el) el.style.transform = "scaleX(0)";
    });
    paintSegs("otMeterSegs", []);
    paintSegs("streakMeterSegs", []);
    ["avgMeter", "otMeter", "streakMeter", "leaveMeter"].forEach(function(id){
      var el = document.getElementById(id);
      if(el){ el.classList.remove("is-met", "is-warn", "is-over"); el.setAttribute("aria-label", "Not loaded"); }
    });
    var sealValue = document.getElementById("sealValue");
    if(sealValue){ sealValue.textContent = "—"; sealValue.classList.remove("long"); }
    var seal = document.getElementById("todaySeal");
    if(seal) seal.className = "seal";
    paintDay();
  }

  // ---------- The open shift, live ----------
  // While a shift is open, the surfaces that report today (the rail's status
  // card, the sky over the Overview and the sticky bar) say when you can
  // leave: your clock-in plus the day's target, the moment your hours are
  // made. Not the schedule's End: lateness is judged on the hours, so someone
  // who started at 09:00 on an 8-hour day leaves at 17:00 whatever the
  // schedule's End says. This replaced hours-so-far and time-to-go (owner,
  // 2026-11-18): one time to look at, rather than two figures to add up.
  // Minutes, not seconds; the record is kept to the minute.
  var liveShiftKey = null;
  function liveShift(){
    var e = entries.find(function(x){ return x.date === todayStr(); });
    if(!e || !e.clockIn || e.clockOut) return null;
    var c;
    try{ c = computeEntry(e); }catch(err){ return null; }
    if(c.excused) return null;
    var inMin = timeToMinutes(e.clockIn);
    var target = c.targetMin || 0;
    var d = new Date();
    // A clock-in later than now (a hand-entered time, or a device clock that
    // moved) is nothing worked yet, never a negative shift.
    var worked = Math.max(0, d.getHours()*60 + d.getMinutes() - inMin);
    var leaveMin = (inMin + target) % (24*60);
    return {
      since: formatTime12(e.clockIn),
      // No target (a WFH, trip or training day, or a day off): nothing to
      // make, so no time to leave by.
      leave: target ? formatTime12(pad2(Math.floor(leaveMin/60)) + ":" + pad2(leaveMin % 60)) : "",
      done: !!target && worked >= target,
      share: target ? worked / target : 0,
      toGo: target && worked < target ? minutesToHoursStr(target - worked) : ""
    };
  }

  // "Tuesday, December 29": today as a person says it.
  function dayLine(iso){
    return dateFromStr(iso).toLocaleDateString(appLocale(), {weekday:"long", month:"long", day:"numeric"});
  }

  // ---------- The sky ----------
  // The Overview's own words for today: the clock, how long is left, and where
  // the sun is (src/sky.js, which chooses the words and draws the rest).
  // Asked once a second; each line is written only when it changes.
  var todayStatus = "", skyHeldUntil = 0;
  var phoneWidth = window.matchMedia ? window.matchMedia("(max-width:760px)") : {matches:false};
  function skyDay(){
    var e = entries.find(function(x){ return x.date === todayStr(); });
    var s = liveShift(), done = !s && !!e && !!e.clockIn && !!e.clockOut, c = null;
    if(done){ try{ c = computeEntry(e); }catch(err){ /* a malformed row still has its two times */ } }
    return {
      own: isOwnData, phone: phoneWidth.matches, tight: isTight(), loaded: !dataLoadFailed() && (!!dataLoadedAt || deviceCopyShowing),
      state: s ? "open" : done ? "done" : "none",
      now: clockWithSeconds(new Date()),
      since: s ? s.since : done ? formatTime12(e.clockIn) : "",
      out: done ? formatTime12(e.clockOut) : "",
      leave: s ? s.leave : "", toGo: s ? s.toGo : "", hoursDone: !!s && s.done, share: s ? s.share : 0,
      worked: c && c.workedMin !== null ? minutesToHoursStr(c.workedMin) : todayStatus,
      status: t(todayStatus === "Not logged" && isOwnData ? "Not clocked in yet" : todayStatus)
    };
  }
  // "1:20:45 PM". The running clock alone has seconds; what is recorded, and
  // every other time in the app, is to the minute.
  function clockWithSeconds(d){
    return formatTime12(pad2(d.getHours()) + ":" + pad2(d.getMinutes())).replace(" ", ":" + pad2(d.getSeconds()) + " ");
  }
  function setText(id, text){
    var el = document.getElementById(id);
    if(el && el.textContent !== text) el.textContent = text;
  }
  function paintDay(){
    var day = skyDay(), w = skyWords(day);
    setText("skyLabel", w.label);
    setText("liveClock", w.value);
    setText("skySub", w.sub);
    setText("skyNow", w.now);
    document.getElementById("qcNow").hidden = !w.now;
    setText("skyStart", w.start);
    setText("skyEnd", w.end);
    greet();
    // A punch is being shown over the sky: it changes when that has cleared,
    // where it can be seen.
    if(performance.now() < skyHeldUntil) return;
    keepHour(new Date(), day.state === "done");
    paintSky(day);
  }
  function holdSky(on){
    skyHeldUntil = on ? performance.now() + 3000 : 0;
    if(!on) paintDay();
  }
  // Once, the first time there is a day to show: the towers rise, the sun
  // finds its place and the cards come up under it. Every button works
  // throughout, and with motion reduced the page is simply there.
  var skyOpened = false;
  function playOpening(){
    if(skyOpened) return;
    skyOpened = true;
    paintDay();
    openSky();
    arrive(document.getElementById("tab-overview"), 140);
    var idle = window.requestIdleCallback || function(fn){ setTimeout(fn, 3000); };
    setTimeout(function(){ idle(warmSky); }, 4000);
  }
  // "Good morning, Sara". The name is written by the person, so it is kept out
  // of the words that are translated around it. Over somebody else's record
  // the sky tells their day, so it is headed with their name and greets nobody.
  function greet(){
    var h = new Date().getHours(), el = document.getElementById("headGreeting");
    if(!el || !currentProfile) return;
    var theirs = !isOwnData && viewedProfile;
    var hello = theirs ? "" : t(h < 12 ? "Good morning" : h < 17 ? "Good afternoon" : "Good evening");
    var name = theirs ? (viewedProfile.full_name || viewedProfile.email || "") : currentProfile.notLoaded ? "" : firstNameOf(currentProfile);
    var key = hello + "|" + name;
    if(el.getAttribute("data-says") === key) return;
    el.setAttribute("data-says", key);
    el.textContent = "";
    var a = document.createElement("span"), b = document.createElement("span");
    a.className = "hello"; a.textContent = hello + (name ? (isArabic() ? "، " : ", ") : "");
    b.className = "hello-name"; b.dir = "auto"; b.textContent = name;
    if(hello) el.appendChild(a);
    if(name) el.appendChild(b);
  }
  if(phoneWidth.addEventListener) phoneWidth.addEventListener("change", function(){ paintDay(); });
  // Called on every render and once a second by the live clock; repaints only
  // when the clock-in, the time to leave or whether it has passed changes.
  function paintLiveShift(){
    var s = liveShift();
    // The ring round the phone's clock button: what is done of today's hours.
    // Full on a finished day, whatever its hours came to; nothing for somebody
    // else's record, whose clock is not this button's.
    drawRing(document.getElementById("bnRing"), !isOwnData ? 0 : s ? s.share : clockSurfaceState() === "done" ? 1 : 0);
    paintDay();
    var key = s ? s.since + "|" + s.leave + "|" + s.done : "";
    if(key === liveShiftKey) return;
    var wasLive = !!liveShiftKey;
    liveShiftKey = key;

    var sealLabel = document.getElementById("sealLabel");
    var sealSub = document.getElementById("sealSub");
    var sticky = document.getElementById("stickyClockShift");
    if(!s){
      if(sealLabel) sealLabel.textContent = "Today";
      if(sealSub) sealSub.hidden = true;
      if(sticky) sticky.textContent = "";
      // The shift stopped being live without a render (midnight passed with
      // the app open): the figure it left behind is yesterday's.
      if(wasLive) renderTodayStatusSoon();
      return;
    }
    // With a time to leave: "Leave at 4:10 PM", and under it when the shift
    // began (and, once the time has come, that the hours are done).
    // Without one: when the shift began is the whole story.
    var label = s.leave ? "Leave at" : "In since";
    var value = s.leave || s.since;
    var sub = s.leave ? (s.done ? "Hours done · in since " : "In since ") + s.since : "";

    var seal = document.getElementById("todaySeal");
    var sealValue = document.getElementById("sealValue");
    if(seal) seal.classList.toggle("status-over", s.done);
    if(sealLabel) sealLabel.textContent = label;
    if(sealValue){
      sealValue.textContent = value;
      sealValue.classList.remove("long");
    }
    if(sealSub){ sealSub.textContent = sub; sealSub.hidden = !sub; }

    if(sticky) sticky.textContent = "In since " + s.since +
      (s.leave ? " · " + (s.done ? "Hours done at " : "Leave at ") + s.leave : "");
  }
  var todayStatusQueued = false;
  function renderTodayStatusSoon(){
    if(todayStatusQueued) return;
    todayStatusQueued = true;
    setTimeout(function(){ todayStatusQueued = false; renderAll(); }, 0);
  }

  // Annual Leave Days is a per-year entitlement, plus whatever an admin let
  // this person carry over from last year. "Used" counts Annual Leave entries
  // as a full day and Half Day Leave as half a day, within the current
  // calendar year for whoever's data is currently loaded (src/leave.js).
  function renderLeaveBalance(){
    var year = new Date().getFullYear();
    var y = leaveYear(entries, settings, year, isScheduled);
    var used = y.used, entitlement = y.total, remaining = y.left;

    function fmtDays(n){
      var rounded = Math.round(n * 2) / 2; // nearest half-day
      return (rounded % 1 === 0) ? String(rounded) : rounded.toFixed(1);
    }

    var el = document.getElementById("leaveBalance");
    if(remaining < 0){
      el.textContent = "Over by " + fmtDays(Math.abs(remaining)) + "d";
      el.className = "stat-value negative";
    } else {
      el.textContent = fmtDays(remaining) + "d";
      // 2 days is arbitrary but reasonable: close enough to zero that
      // running out without noticing is a real risk, on any entitlement
      // this app is likely to see. remaining === 0 counts as low, not as
      // "over" — that's what the negative branch above is for.
      el.className = "stat-value" + (remaining <= 2 ? " warn" : "");
    }
    document.getElementById("leaveBalanceDetail").textContent =
      fmtDays(used) + " of " + fmtDays(entitlement) + (y.carried
        ? " used · " + fmtDays(y.carried) + " from " + (year - 1) : " used this year");
    // The bar fills with what is used, the way a storage bar does, and takes
    // the figure's colour when the balance is low or gone.
    var share = entitlement > 0 ? Math.min(1, Math.max(0, used / entitlement)) : (used > 0 ? 1 : 0);
    document.getElementById("leaveMeterFill").style.transform = "scaleX(" + share + ")";
    var leaveMeter = document.getElementById("leaveMeter");
    leaveMeter.classList.toggle("is-over", remaining < 0);
    leaveMeter.classList.toggle("is-warn", remaining >= 0 && remaining <= 2);
    leaveMeter.setAttribute("aria-label",
      fmtDays(used) + " of " + fmtDays(entitlement) + " days of leave used this year");
  }

  // ---------- Reminder ----------
  // The banner can only ever reach someone who has already opened the app,
  // and syncTimers() stops the reminder interval the moment the tab hides —
  // correctly, since a 60-second timer has no business running in a
  // backgrounded PWA. That leaves the home-screen icon as the only surface
  // that can carry an open shift to someone who is NOT looking at the app.
  //
  // The badge is set on the way out (see the visibilitychange handler) and it
  // persists on the installed icon after the app is closed, so a forgotten
  // clock-out is visible without a push subscription, a service worker
  // wake-up, or a notification permission. It is not a substitute for a real
  // scheduled reminder — that needs a server, and is tracked separately — but
  // it is the whole of what the client can honestly do on its own.
  // Same "actually overdue" test renderReminder uses for its target day: a
  // still-open shift from a past day always counts, but today's only counts
  // once it has run past the reminder threshold. Without that second half,
  // the badge lit up the instant anyone clocked in — which isn't a forgotten
  // clock-out, just a normal shift in progress.
  // Minutes after clock-in at which an open shift counts as a forgotten
  // clock-out: the day's hours, plus the same 30 minutes the clock-in
  // reminder waits after the start time. Same moment the server's push uses.
  // The day's own hours: half of them on a half-day leave, the way
  // computeEntry() and Overview's "Leave at" count them. This used the full
  // day's, so a half day's reminder and badge came at 8h 30m after clock-in,
  // four hours after "Leave at" (2026-11-19). check-clockout-reminders does
  // the same for the push.
  function clockOutDueAfterMin(e){
    var t = scheduleFor(e.date).targetMin;
    return (HALF_TYPES.indexOf(e.type) !== -1 ? Math.round(t / 2) : t) + REMINDER_GRACE_MIN;
  }
  // What a one-tap Clock Out writes, and the time its button names: the
  // day's standard end -- or on a half-day leave the moment its half day's
  // hours were done (clock-in + half the target, Overview's "Leave at"). The
  // standard end on a half day recorded a full day: about four hours of
  // overtime that never happened. Mirrored in check-clockout-reminders.
  function quickClockOutTime(e){
    var sched = scheduleFor(e.date);
    if(HALF_TYPES.indexOf(e.type) === -1 || !e.clockIn) return sched.standardOut;
    var m = (timeToMinutes(e.clockIn) + Math.round(sched.targetMin / 2)) % (24*60);
    return pad2(Math.floor(m / 60)) + ":" + pad2(m % 60);
  }
  function openShiftCount(){
    var today = todayStr();
    var nowMin = new Date().getHours()*60 + new Date().getMinutes();
    return entries.filter(function(e){
      if(!e.clockIn || e.clockOut || EXCUSED_TYPES.indexOf(e.type) !== -1) return false;
      if(e.date < today) return true;
      if(e.date === today) return (nowMin - timeToMinutes(e.clockIn)) >= clockOutDueAfterMin(e);
      return false;
    }).length;
  }

  function updateAppBadge(){
    // Unsupported nearly everywhere that isn't an installed PWA, and it
    // rejects rather than returning false when it is unavailable. A badge is
    // never worth an unhandled rejection in the console.
    try{
      var n = openShiftCount();
      if(n > 0 && navigator.setAppBadge) navigator.setAppBadge(n).catch(function(){});
      else if(navigator.clearAppBadge) navigator.clearAppBadge().catch(function(){});
    }catch(e){ /* no badge on this platform */ }
  }

  function renderReminder(){
    var banner = document.getElementById("reminderBanner");
    var today = todayStr();
    var now = new Date();
    var nowMin = now.getHours()*60 + now.getMinutes();

    // Oldest unclosed day first, so nothing gets buried.
    var open = entries
      .filter(function(e){ return e.clockIn && !e.clockOut && EXCUSED_TYPES.indexOf(e.type) === -1; })
      .sort(function(a,b){ return a.date.localeCompare(b.date); });

    var target = null, isPast = false;
    for(var i=0;i<open.length;i++){
      var e = open[i];
      if(e.date < today){ target = e; isPast = true; break; }
      if(e.date === today){
        var elapsed = nowMin - timeToMinutes(e.clockIn);
        if(elapsed >= clockOutDueAfterMin(e)){ target = e; isPast = false; break; }
      }
    }

    // Before the dismissal check, deliberately: dismissing the banner silences
    // this screen, not the fact that a shift is still open. The badge tracks
    // the record, not the reading of it.
    updateAppBadge();

    if(!target || dismissedReminders[target.date]){
      banner.classList.remove("show");
      return;
    }

    var elapsedMin = isPast ? null : (nowMin - timeToMinutes(target.clockIn));
    document.getElementById("reminderTitle").textContent =
      isPast ? "You never clocked out on " + fmtDate(target.date) : "Still clocked in";
    document.getElementById("reminderText").textContent =
      isPast
        ? "Clocked in at " + formatTime12(target.clockIn) + " with no clock-out. That day won't count toward your averages until you add one."
        : "You clocked in at " + formatTime12(target.clockIn) + " — that's " + minutesToHoursStr(elapsedMin) + " ago.";

    var actions = document.getElementById("reminderActions");
    actions.innerHTML = "";

    if(!isPast){
      var outBtn = document.createElement("button");
      outBtn.className = "btn small";
      outBtn.textContent = "Clock Out Now";
      outBtn.addEventListener("click", function(){ punchPressFeedback(outBtn); punchClock("out"); });
      actions.appendChild(outBtn);
    } else {
      // A one-tap fix beats a form: the person's own standard end time is
      // right often enough that making them open the entry form and retype
      // it just to confirm what the app already knows costs a real clock-out
      // and gets a dismiss instead. Manual editing is still one tap away, for
      // the days the standard time is wrong.
      var quickOutBtn = document.createElement("button");
      quickOutBtn.className = "btn small";
      quickOutBtn.textContent = "Clock Out at " + formatTime12(quickClockOutTime(target));
      quickOutBtn.addEventListener("click", function(){ quickClockOut(target, quickOutBtn); });
      actions.appendChild(quickOutBtn);
    }

    var fixBtn = document.createElement("button");
    fixBtn.className = "btn ghost small";
    fixBtn.textContent = isPast ? "Edit Manually" : "Edit Entry";
    fixBtn.addEventListener("click", function(){ loadEntryIntoForm(target.id); });
    actions.appendChild(fixBtn);

    var dismissBtn = document.createElement("button");
    dismissBtn.className = "btn ghost small";
    dismissBtn.textContent = "Dismiss";
    dismissBtn.addEventListener("click", function(){
      dismissedReminders[target.date] = true;
      persistDismissals();
      renderReminder();
    });
    actions.appendChild(dismissBtn);

    banner.classList.add("show");
  }

  // One tap for the common case: close the day at this person's own standard
  // end time, no form to open or retype. Still just an upsert of clockOut —
  // if the standard time is wrong for that particular day, "Edit Manually"
  // next to it is the escape hatch. btn is optional: the in-app banner
  // passes its own button to disable/relabel while the save is in flight,
  // but a push notification's "Clock Out" action (see consumeShortcutAction)
  // has no button of its own to hand it.
  async function quickClockOut(entry, btn){
    var prevText = btn ? btn.textContent : null;
    if(btn){ btn.disabled = true; btn.textContent = "Clocking out…"; }
    try{
      var payload = {
        date: entry.date,
        clockIn: entry.clockIn,
        clockOut: quickClockOutTime(entry),
        type: entry.type || "regular",
        note: entry.note || ""
      };
      var targetUserId = viewedUserId;
      var saved = await sbUpsertEntry(targetUserId, payload, entry.id);
      delete dismissedReminders[entry.date];
      persistDismissals();
      applyLocalUpsert(saved, targetUserId);
      showToast("Clocked out " + fmtDate(entry.date) + " at " + formatTime12(payload.clockOut) + ".", "success");
    }catch(err){
      // The reminder was drawn from a row that has since been deleted or
      // closed elsewhere; the reload redraws the reminders from what is true.
      if(err && err.stale) await recoverFromStaleRecord();
      else showToast("Couldn't clock that out: " + friendlyError(err), "error");
      if(btn){ btn.disabled = false; btn.textContent = prevText; }
    }
  }

  // A notification's Clock Out: its own button (see consumeShortcutAction) or
  // the one beside the message in the bell. A shift the clock can still close
  // -- today's, or last night's inside the long-shift ceiling -- ends now,
  // like the banner's Clock Out Now and every other clock button. Until
  // 2026-12-29 it was closed at the standard end whatever the time: in at
  // 10:00, reminded at 18:30, one tap, and the day read 10:00 to 16:00. The
  // standard end is for a day that is over, when nobody knows the real time.
  function closeShiftFromNotice(entry){
    if(openShiftTarget(todayStr(), nowTimeStr()) === entry.date) punchClock("out");
    else quickClockOut(entry, null);
  }

  // ---------- Log ----------
  // A pill is an exception marker. "On target" is the default outcome of an
  // ordinary day, and pilling it put fourteen identical chips down a column
  // whose whole job is to surface the three days that are not ordinary — the
  // exceptions were outvoted by the rule. On target is now a quiet mark with
  // the status still on it for anyone not reading colour or shape.
  function pillFor(c){
    if(c.open) return '<span class="pill open">Open</span>';
    if(c.excused) return '<span class="pill excused">Excused</span>';
    if(c.diffMin === null) return "—";
    // Hours on a remote, trip or training day, or on a day off: they owe
    // nothing and count toward nothing, so "On target" (0 over a 0 target)
    // said the opposite of what happens to them. Same quiet weight as On
    // target; the Calendar marks the same days the same way.
    if(!c.targetMin) return '<span class="on-target not-counted">Not counted</span>';
    if(Math.abs(c.diffMin) < 1) return '<span class="on-target" title="On target">On target</span>';
    return c.diffMin > 0
      ? '<span class="pill over">'+signed(c.diffMin)+'</span>'
      : '<span class="pill under">'+minutesToHoursStr(c.diffMin)+'</span>';
  }

  // ---------- The long lists ----------
  // Every tab is one screen (see "One screen per tab" in index.html): the page
  // frame never scrolls. A tab whose content outgrows the frame scrolls inside
  // its own panel rather than being split across numbered pages — the rows are
  // dense enough that most months land in one screenful, and a scrollbar on the
  // few that don't beats hiding two thirds of the month behind "2 of 3".
  //
  // The Log is the one list with no ceiling: "All Years" on a long history is
  // thousands of entries, and building every row at once is a synchronous loop
  // that freezes the tab. So it renders a chunk at a time with a button for the
  // next chunk, on every width.
  var LOG_SCROLL_CHUNK = 200;
  var logScrollLimit = LOG_SCROLL_CHUNK;

  // The Log's rows, for the motions that follow a save or a delete. Only
  // while the Log is the tab on screen: a day saved from the Overview or
  // Recap has no row in view to point at.
  function logList(){ return document.getElementById("logBody"); }
  function logOnScreen(){ var p = document.getElementById("tab-log"); return !!p && p.classList.contains("active"); }
  function logRow(id){
    var list = logList();
    if(!list || id == null) return null;
    return list.querySelector('tr[data-entry-id="' + (window.CSS && CSS.escape ? CSS.escape(String(id)) : String(id)) + '"]');
  }

  // Every redraw used to build the Log's rows whether or not anyone was
  // looking: a quarter of the work of opening the app, and of every punch.
  // Off screen it now waits until the frame is out, or until the tab is
  // opened (activateTab), whichever comes first.
  var logStale = false;
  var whenIdle = window.requestIdleCallback
    ? function(fn){ window.requestIdleCallback(fn, {timeout: 1000}); }
    : function(fn){ setTimeout(fn, 200); };   // Safari
  function renderLogIfStale(){ if(logStale) renderLog(); }
  function renderLogWhenSeen(){
    if(logOnScreen()) return renderLog();
    if(!logStale) whenIdle(renderLogIfStale);
    logStale = true;
  }

  function renderLog(){
    logStale = false;
    var body = document.getElementById("logBody");
    var allRows = searchedEntries().sort(function(a,b){ return b.date.localeCompare(a.date); });
    var rows = allRows.slice(0, logScrollLimit);
    body.innerHTML = "";

    var empty = document.getElementById("logEmpty");
    if(dataLoadFailed()){
      // Not "no attendance logged yet". That sentence, and the Clock In it
      // invites, are what a failed load used to say to someone with four
      // hundred days of history. The shape matches the roster's error state:
      // same block, naming the problem and the way back.
      empty.innerHTML =
        '<div class="first-run-empty">' +
          '<svg width="52" height="52" viewBox="0 0 48 48" fill="none" aria-hidden="true">' +
            '<circle cx="24" cy="24" r="18" stroke="var(--line)" stroke-width="2.5" stroke-dasharray="3 5.5" stroke-linecap="round"/>' +
            '<path d="M24 15v11M24 31.5h.01" stroke="var(--negative)" stroke-width="2.6" stroke-linecap="round"/>' +
          '</svg>' +
          '<p class="first-run-title">Couldn\'t load this record</p>' +
          '<p class="first-run-sub">' + escapeHtml(friendlyError(dataLoadError)) +
            ' This is not an empty month — use Try Again at the top of the screen.</p>' +
        '</div>';
    } else if(entries.length === 0){
      // The dashed ring echoes the Day Types donut on Overview — an "empty"
      // version of that same ring, rather than a generic clock borrowed from
      // nowhere in particular. The plus sits in --gold-deep, not --gold: a
      // lime-family element carrying real meaning (invites the first tap)
      // needs the accent that actually clears contrast (see DESIGN.md's
      // Fill-Only Rule) — --gold alone measures 1.35:1 on white.
      empty.innerHTML =
        '<div class="first-run-empty">' +
          // The same ring the Overview's first-run card shows, and therefore
          // the same control. It was the identical glyph sitting inert one tab
          // over: press it on the Overview and a day opens, press it here and
          // nothing happens, which unteaches what the other screen just taught.
          // No id — .first-run-add is delegated, so one rule covers both and
          // whatever shows this empty state next. The error state above keeps
          // its own ring and stays a picture: that one draws an exclamation,
          // it means "this did not load", and there is nothing to add.
          '<button type="button" class="first-run-add" title="Log a day by hand" aria-label="Log a day by hand">' +
            '<svg width="52" height="52" viewBox="0 0 48 48" fill="none" aria-hidden="true">' +
              '<circle cx="24" cy="24" r="18" stroke="currentColor" stroke-width="2.5" stroke-dasharray="3 5.5" stroke-linecap="round"/>' +
              '<path d="M24 16v16M16 24h16" stroke="var(--gold-deep)" stroke-width="2.6" stroke-linecap="round"/>' +
            '</svg>' +
          '</button>' +
          '<p class="first-run-title">No attendance logged yet</p>' +
          '<p class="first-run-sub">Use <strong>Add Entry</strong> above to record a day by hand, or clock in from the <strong>Overview</strong> tab.</p>' +
        '</div>';
    } else {
      // The first days of a month: nothing was filtered, there is just nothing yet.
      empty.textContent = anyFilterActive() || getMonthFilter() === "all" ? "No days match these filters."
        : "Nothing logged in " + monthLabel(getMonthFilter()) + " yet.";
    }
    empty.style.display = allRows.length ? "none" : "block";

    var countEl = document.getElementById("filterCount");
    countEl.textContent = anyFilterActive()
      ? "Showing " + allRows.length + " of " + entries.length
      : (entries.length ? entries.length + " day" + (entries.length===1?"":"s") + " logged" : "");

    rows.forEach(function(e){
      var c = computeEntry(e);
      // Red: in after the schedule's Start, out before its End (clockMarks).
      var marks = clockMarks(e);
      var inCell = e.clockIn
        ? (marks.afterStart > 0
            ? "<span class='late-cell' title='"+minutesToHoursStr(marks.afterStart)+" after start'>"+formatTime12(e.clockIn)+"</span>"
            : formatTime12(e.clockIn))
        : "—";
      var outCell = e.clockOut
        ? (marks.beforeEnd > 0
            ? "<span class='late-cell' title='"+minutesToHoursStr(marks.beforeEnd)+" before end'>"+formatTime12(e.clockOut)+"</span>"
            : formatTime12(e.clockOut))
        : "—";
      var tr = document.createElement("tr");
      var rowStatus = c.open ? "open" : c.excused ? "excused"
        : (c.diffMin === null ? "" : (Math.abs(c.diffMin) < 1 ? "onit" : (c.diffMin > 0 ? "over" : "under")));
      if(rowStatus) tr.className = "row-" + rowStatus;
      tr.setAttribute("data-entry-id", e.id);
      var selectCell = selectModeActive
        ? "<td class='select-col' data-label=''><input type='checkbox' class='row-select' data-id='"+e.id+"'"+(selectedEntryIds.has(e.id)?" checked":"")+"></td>"
        : "";
      // The phone layout folds this table into one compact row per day (see
      // .mobile-rows in index.html). It needs to know which cells actually
      // carry information for a given day, because the ones that don't are
      // dropped there rather than printed as a label with an em dash after
      // it: a column that is blank, or identical on all 39 rows, is a column
      // worth a header on a desk and worth nothing on a phone. The classes
      // below are those hooks — the desktop table renders exactly as before.
      var isRegular = (e.type || "regular") === "regular";
      // A leave, sick or holiday day, or a trip/training/WFH day, logged
      // without clock times has no hours to report. "0h" there read as a
      // missed day, and "0h On target" on an untimed Training day as
      // nonsense. The type already says what the day was; Excused says how
      // it counts, and a no-target day has nothing more to say.
      var noTargetType = NO_TARGET_TYPES.indexOf(e.type || "regular") !== -1;
      var untimed = !e.clockIn && !e.clockOut && (c.excused || noTargetType);
      var workedCell = untimed ? "—" : minutesToHoursStr(c.workedMin);
      var statusCell = (untimed && !c.excused) ? "—" : pillFor(c);
      tr.innerHTML =
        selectCell +
        // The weekday rides along inside Date for the phone, where the
        // separate Day column is dropped: "Tue 8 Sep" is one glance,
        // "Sep 8, 2026" over "Tue" on its own labelled line is two.
        "<td class='c-primary' data-label='Date'><span class=\"cell-label\">Date</span>"+
          "<span class='cell-weekday'>"+DAY_NAMES[dateFromStr(e.date).getDay()]+"</span>"+
          "<span class='cell-date-full'>"+fmtDate(e.date)+"</span>"+
          "<span class='cell-date-compact'>"+fmtDateNoYear(e.date)+"</span></td>"+
        "<td class='c-off' data-label='Day'><span class=\"cell-label\">Day</span>"+DAY_NAMES[dateFromStr(e.date).getDay()]+"</td>"+
        "<td class='c-meta c-bare c-in"+(e.clockIn ? " has-time" : " c-off")+"' data-label='In'><span class=\"cell-label\">In</span>"+inCell+"</td>"+
        "<td class='c-meta c-bare c-out"+(e.clockOut ? " has-time" : " c-off")+"' data-label='Out'><span class=\"cell-label\">Out</span>"+outCell+"</td>"+
        "<td class='num col-worked c-figure"+(untimed ? " c-off" : "")+"' data-label='Worked'><span class=\"cell-label\">Worked</span>"+workedCell+"</td>"+
        "<td class='num c-off' data-label='Target'><span class=\"cell-label\">Target</span>"+(c.targetMin ? minutesToHoursStr(c.targetMin) : "—")+"</td>"+
        "<td class='num c-status"+(statusCell === "—" ? " c-off" : "")+"' data-label='Status'><span class=\"cell-label\">Status</span>"+statusCell+"</td>"+
        "<td class='c-meta c-bare c-daytype"+(isRegular ? " c-off" : "")+"' data-label='Type'><span class=\"cell-label\">Type</span>"+escapeHtml(typeLabel(e.type))+"</td>"+
        "<td class='note-cell c-note"+(e.note ? "" : " c-off")+"' dir='auto' data-label='Note'><span class=\"cell-label\">Note</span>"+escapeHtml(e.note)+"</td>"+
        // Each row repeats "Edit"/"Delete"; without the date in the accessible
        // name a screen-reader user hears the same two words over and over with
        // no way to tell which day they are about to delete.
        "<td class='row-actions'>"+
          // Edit only. Delete was a crimson link beside it on every row --
          // thirty-odd chances a month to hit the wrong one of two adjacent
          // words -- and is in the form Edit opens now (#deleteEntryBtn).
          "<button type='button' data-edit='"+e.id+"' aria-label='Edit entry for "+escapeAttr(fmtDate(e.date))+"'>Edit</button>"+
        "</td>";
      body.appendChild(tr);
    });

    // Uses a real table row so it sits inside the table and survives the
    // mobile card layout.
    var remaining = allRows.length - rows.length;
    if(remaining > 0){
      var moreRow = document.createElement("tr");
      moreRow.className = "log-more-row";
      var cell = document.createElement("td");
      cell.colSpan = 12;
      var moreBtn = document.createElement("button");
      moreBtn.type = "button";
      moreBtn.className = "btn ghost small";
      moreBtn.textContent = "Show " + Math.min(remaining, LOG_SCROLL_CHUNK) + " more (" + remaining + " remaining)";
      moreBtn.addEventListener("click", function(){
        logScrollLimit += LOG_SCROLL_CHUNK;
        renderLog();
      });
      cell.appendChild(moreBtn);
      moreRow.appendChild(cell);
      body.appendChild(moreRow);
    }
  }

  // ---------- Chart legends ----------
  // The chart legends are static markup, so they advertised every series the
  // chart CAN draw rather than the ones it just did: a month where nobody fell
  // short still printed "Below target" with a crimson swatch, and Shortfall's
  // "No shortfall that month" grey appeared beside a plot containing no grey.
  // A legend that names absent series teaches the reader to look for something
  // that is not there. Entries marked data-legend are conditional; the plain
  // ones (the line itself, the target rule) always apply.
  // An element's tag and every attribute that can change its colour. Position
  // and size never do, and the per-dot animation-delay in the style attribute
  // doesn't either; leaving those in would make every dot unique. No CSS rule
  // picks chart elements by position or by those attributes, so two elements
  // with one signature under one parent always paint alike.
  var PAINT_IRRELEVANT = {x:1, y:1, x1:1, y1:1, x2:1, y2:1, cx:1, cy:1, r:1, rx:1, ry:1,
    d:1, points:1, width:1, height:1, transform:1, "data-idx":1};
  function paintSignature(el){
    var sig = el.tagName;
    for(var i = 0; i < el.attributes.length; i++){
      var a = el.attributes[i];
      if(PAINT_IRRELEVANT[a.name]) continue;
      sig += " " + a.name + "=" + (a.name === "style" ? a.value.replace(/animation-delay:[^;]*;?/g, "") : a.value);
    }
    return sig;
  }
  function syncChartLegend(holder){
    if(!holder) return;
    var legend = holder.parentElement && holder.parentElement.querySelector(".chart-legend");
    var svg = holder.querySelector("svg");
    if(!legend) return;
    // No plot at all is the strongest version of the case this function exists
    // for. The conditional entries carry data-legend and the rest were treated
    // as "always applies", which was reasoned about a chart that drew
    // SOMETHING: with nothing drawn, an empty panel still published a key to
    // four series — Avg / day, Met target, Below target, Daily target — none of
    // which were on screen. Nothing painted, nothing to key.
    if(!svg){ legend.hidden = true; return; }
    legend.hidden = false;
    // What the plot actually painted, as resolved colours. getComputedStyle is
    // the expensive part -- it ran once per dot, line and label, a few hundred
    // times a redraw, mostly on charts in hidden tabs, and was the largest
    // single cost in a profiled phone redraw. Elements under the same parent
    // with the same paint signature (see paintSignature) resolve to the same
    // colours, so one lookup answers for all of them.
    var painted = {}, looked = new Map();
    svg.querySelectorAll("*").forEach(function(el){
      var sigs = looked.get(el.parentNode);
      if(!sigs) looked.set(el.parentNode, sigs = {});
      var sig = paintSignature(el);
      if(sigs[sig]) return;
      sigs[sig] = true;
      var cs = getComputedStyle(el);
      [cs.fill, cs.stroke, el.getAttribute("fill"), el.getAttribute("stroke")]
        .forEach(function(v){ if(v && v !== "none") painted[v] = true; });
    });
    legend.querySelectorAll("[data-legend]").forEach(function(entry){
      var sw = entry.querySelector(".swatch");
      if(!sw) return;
      var want = getComputedStyle(sw).backgroundColor;
      entry.hidden = !painted[want];
    });
  }

  // ---------- Yearly ----------
  // One point and one row per year on the record, the same shape and the same
  // figures as Monthly, so a year reads against the others at a glance.
  //
  // "Include Ramadan" (owner, 2026-12-27) leaves Ramadan's shorter days in or
  // out of every figure here. The schedule's Ramadan dates, which an admin
  // sets, are the only thing that says which days those are; a year without
  // any is named under the box rather than guessed at.
  var YEARLY_RAMADAN_KEY = "attendance-yearly-ramadan";
  function ramadanPeriods(){
    return (settings.periods || []).filter(function(p){ return p.start && p.end && RAMADAN_NAME.test(p.name || ""); });
  }
  document.getElementById("yearlyRamadan").checked = safeGet(YEARLY_RAMADAN_KEY) !== "off";
  onId("yearlyRamadan", "change", function(){
    safeSet(YEARLY_RAMADAN_KEY, this.checked ? "on" : "off");
    renderYearly();
  });

  // When this person usually comes and goes, over whatever the view shows:
  // once above the chart, and for each month or year in the table.
  function clockAt(min){ return min === null ? "—" : formatTime12(pad2(Math.floor(min / 60)) + ":" + pad2(min % 60)); }
  function renderTypicalTimes(id, list){
    var el = document.getElementById(id), usual = typicalTimes(list);
    el.hidden = usual.inMin === null;
    el.innerHTML = [["Typical In", usual.inMin], ["Typical Out", usual.outMin]].map(function(x){
      return '<span><span>'+x[0]+'</span> <b>'+clockAt(x[1])+'</b></span>';
    }).join("");
  }
  function typicalCell(list){
    var usual = typicalTimes(list);
    return "<td class='num c-meta c-bare' data-label='Typical In – Out'><span class=\"cell-label\">Typical In – Out</span>"+
      (usual.inMin === null ? "—" : clockAt(usual.inMin) + " – " + clockAt(usual.outMin))+"</td>";
  }

  function renderYearly(){
    var list = entries;
    var hint = document.getElementById("yearlyRamadanHint");
    hint.hidden = true;
    if(!document.getElementById("yearlyRamadan").checked){
      var ramadans = ramadanPeriods();
      list = entries.filter(function(e){
        return !ramadans.some(function(p){ return e.date >= p.start && e.date <= p.end; });
      });
      var unset = Object.keys(groupBy(entries, yearKey)).sort().filter(function(y){
        return !ramadans.some(function(p){ return yearKey(p.start) <= y && yearKey(p.end) >= y; });
      });
      hint.hidden = !unset.length;
      hint.textContent = "No Ramadan dates in the schedule for " + unset.join(", ") + ".";
    }
    renderTypicalTimes("yearlyTimes", list);
    var groups = groupBy(list, yearKey);
    var stats = Object.keys(groups).sort()
      .map(function(k){ var s = summarize(groups[k]); s.key = k; return s; })
      .filter(function(s){ return s.loggedDays > 0; });

    var emptyEl = document.getElementById("yearlyEmpty");
    emptyEl.textContent = entries.length ? "No regular workdays logged yet." : "No entries yet.";
    emptyEl.style.display = stats.length ? "none" : "block";

    renderTrendChart(document.getElementById("yearlyChart"), stats.map(function(y){
      return {
        label:y.key, value:y.avgMin, hasEntry:y.loggedDays > 0,
        targetMin: y.dayWeight ? (y.targetSum / y.dayWeight) : null
      };
    }), {name:"Average hours per day, by year"});

    var body = document.getElementById("yearlyBody");
    body.innerHTML = "";
    stats.slice().reverse().forEach(function(y){
      var tr = document.createElement("tr");
      tr.innerHTML =
        "<td class='c-primary' data-label='Year'><span class=\"cell-label\">Year</span>"+y.key+"</td>"+
        "<td class='num c-figure' data-label='Avg / Day'><span class=\"cell-label\">Avg / Day</span>"+(y.loggedDays?minutesToHoursStr(y.avgMin):"—")+"</td>"+
        typicalCell(groups[y.key])+
        "<td class='num c-status' data-label='Overtime' style='color:"+(y.diffSum>0?cssVar("--positive"):y.diffSum<0?cssVar("--negative"):"inherit")+"'><span class=\"cell-label\">Overtime</span>"+signed(y.diffSum)+"</td>";
      body.appendChild(tr);
    });
  }

  // ---------- Monthly ----------
  function monthStats(list){
    var groups = groupBy(list, monthKey);
    // Only months with at least one Regular-type day are included — a month
    // that's entirely non-regular has no average to show.
    return Object.keys(groups).sort()
      .map(function(k){
        var s = summarize(groups[k]);
        s.key = k; s.label = monthLabel(k); s.shortLabel = monthShortLabel(k);
        return s;
      })
      .filter(function(s){ return s.loggedDays > 0; });
  }

  function renderMonthly(){
    var yf = getMonthlyYearFilter();
    var scope = yf === "all" ? entries : entries.filter(function(e){ return yearKey(e.date) === yf; });
    var stats = monthStats(scope);
    var months = groupBy(scope, monthKey);
    renderTypicalTimes("monthlyTimes", scope);

    var monthlyEmptyEl = document.getElementById("monthlyEmpty");
    monthlyEmptyEl.textContent = scope.length
      ? "No regular workdays logged for this period."
      : entries.length ? "Nothing logged in " + yf + " yet." : "No entries yet.";
    monthlyEmptyEl.style.display = stats.length ? "none" : "block";

    renderTrendChart(document.getElementById("monthlyChart"), stats.map(function(m){
      return {
        label:m.shortLabel, value:m.avgMin, hasEntry:m.loggedDays > 0,
        targetMin: m.dayWeight ? (m.targetSum / m.dayWeight) : null
      };
    }), {name:"Average hours per day, by month"});

    var body = document.getElementById("monthlyBody");
    body.innerHTML = "";
    stats.slice().reverse().forEach(function(m){
      var tr = document.createElement("tr");
      tr.innerHTML =
        "<td class='c-primary' data-label='Month'><span class=\"cell-label\">Month</span>"+m.label+"</td>"+
        "<td class='num c-figure' data-label='Avg / Day'><span class=\"cell-label\">Avg / Day</span>"+(m.loggedDays?minutesToHoursStr(m.avgMin):"—")+"</td>"+
        typicalCell(months[m.key])+
        "<td class='num c-status' data-label='Overtime' style='color:"+(m.diffSum>0?cssVar("--positive"):m.diffSum<0?cssVar("--negative"):"inherit")+"'><span class=\"cell-label\">Overtime</span>"+signed(m.diffSum)+"</td>";
      body.appendChild(tr);
    });
  }

  // ---------- Recap ----------
  // The tab that replaced the Calendar (2026-11-22). src/recap.js works out
  // how a month or a year went against the person's own usual, and
  // src/recap-view.js writes the page; this puts it on screen and keeps the
  // period controls honest. Since 2026-11-23 it is one page, not a carousel:
  // the headline and all four areas are in view at once on a desktop, and a
  // phone scrolls down them.
  var recapMode = "month";   // "month" | "year"
  var recapMonth = null;     // "YYYY-MM" in view; null until first drawn
  var recapYear = null;      // "YYYY" in view
  var recapForUser = null;   // whose record the period was chosen for

  function recapMonthLabel(mk, withYear){
    var d = dateFromStr(mk + "-01");
    return d.toLocaleDateString(APP_LOCALE, withYear ? {month:"long", year:"numeric"} : {month:"long"});
  }
  function recapShortMonth(dateStr){ return dateFromStr(dateStr.slice(0, 7) + "-01").toLocaleDateString(APP_LOCALE, {month:"short"}); }

  // animate: true when the person opened Recap or changed what it shows --
  // the charts draw in and the cards rise (src/motion.js's rules). A repaint
  // after a sync passes nothing and nothing moves.
  var recapEnterTimer = 0;
  function renderRecap(animate){
    var body = document.getElementById("recapBody");
    if(!body) return;
    var today = todayStr();
    // An admin switching to someone else's record starts from that record's
    // own default period, not wherever the last one was left.
    if(recapForUser !== viewedUserId){
      recapForUser = viewedUserId; recapMonth = null; recapYear = null;
    }
    if(!recapMonth) recapMonth = recapCalc.defaultMonth(entries, today);
    var bounds = recapCalc.range(entries, today);
    // Like the month: in the first days of January, the year that just ended.
    if(!recapYear){
      recapYear = recapCalc.defaultMonth(entries, today).slice(0, 4);
      if(!bounds || recapYear < bounds.firstMonth.slice(0, 4)) recapYear = today.slice(0, 4);
    }
    var html, title, atStart, atEnd;
    if(recapMode === "year"){
      var y = recapCalc.yearRecap(entries, recapYear, today, settings.workDays, weekStartDate);
      html = yearPage(y);
      title = recapYear + (y.isCurrent ? " so far" : "");
      atStart = !bounds || recapYear <= bounds.firstMonth.slice(0, 4);
      atEnd = recapYear >= today.slice(0, 4);
    } else {
      var m = recapCalc.monthRecap(entries, recapMonth, today);
      // An admin looking at someone else's record reads their name where
      // the page would otherwise say "your" (2026-11-23).
      var who = isOwnData ? null : { name: firstNameOf(viewedProfile) };
      var basis;
      if(m.base){
        // Says what "usual" is the first time anyone reads it: the average of
        // the months before, named.
        var a = recapShortMonth(m.base.from), b = recapShortMonth(m.base.to), span = a === b ? a : a + " – " + b;
        basis = who ? "Compared with " + who.name + "'s average for " + span : "Compared with your average for " + span;
      } else {
        basis = "Comparisons start after a few weeks of logging.";
      }
      html = monthPage(m, basis, who);
      var sameYear = recapMonth.slice(0, 4) === today.slice(0, 4);
      title = recapMonthLabel(recapMonth, !sameYear) + (m.isCurrent ? " so far" : "");
      atStart = !bounds || recapMonth <= bounds.firstMonth;
      atEnd = recapMonth >= today.slice(0, 7);
    }
    document.getElementById("recapTitle").textContent = title;
    var unit = recapMode === "year" ? "year" : "month";
    var prev = document.getElementById("recapPrevBtn"), next = document.getElementById("recapNextBtn");
    prev.disabled = atStart; next.disabled = atEnd;
    prev.setAttribute("aria-label", "Previous " + unit);
    next.setAttribute("aria-label", "Next " + unit);
    document.querySelectorAll("[data-recap-mode]").forEach(function(b){
      var on = b.getAttribute("data-recap-mode") === recapMode;
      b.classList.toggle("active", on);
      b.setAttribute("aria-pressed", on ? "true" : "false");
    });
    var still = window.matchMedia && window.matchMedia("(prefers-reduced-motion: reduce)").matches;
    body.classList.toggle("is-entering", !!animate && !still);
    clearTimeout(recapEnterTimer);
    if(animate && !still) recapEnterTimer = setTimeout(function(){ body.classList.remove("is-entering"); }, 1100);
    body.innerHTML = html;
  }

  // A day on the page opens that day: a short day's entry to look at, or for
  // a day nobody logged, the entry form on that date. "See all" opens
  // Shortfall on the month in view, and on a phone the row of verdicts
  // under the headline takes you down to each card.
  onId("recapBody", "click", function(ev){
    var day = ev.target.closest("[data-recap-day]");
    if(day){ entryModalOrigin = day; openFixForDate(day.getAttribute("data-recap-day")); return; }
    var all = ev.target.closest("[data-recap-shortfall]");
    if(all){
      var mk = all.getAttribute("data-recap-shortfall");
      setPeriod(mk.slice(0, 4), mk);
      activateTab("punctuality");
      return;
    }
    var to = ev.target.closest("[data-recap-jump]");
    var card = to && document.getElementById(to.getAttribute("data-recap-jump"));
    card = card && card.closest(".recap-area");
    if(card){
      var calm = window.matchMedia && window.matchMedia("(prefers-reduced-motion: reduce)").matches;
      card.scrollIntoView({ behavior: calm ? "auto" : "smooth", block: "start" });
      card.focus({ preventScroll: true });
    }
  });
  document.querySelectorAll("[data-recap-mode]").forEach(function(btn){
    btn.addEventListener("click", function(){
      var mode = btn.getAttribute("data-recap-mode");
      if(mode === recapMode) return;
      recapMode = mode;
      renderRecap(true);
      stepIn(document.getElementById("recapBody"), 0);
    });
  });
  // Every segmented control -- Recap's Month / Year, Trends' views, Settings'
  // language and mode -- gets one highlight that slides to the choice
  // (2026-11-23; src/motion.js).
  document.querySelectorAll(".recap-mode, .sub-tabs, .appearance-seg").forEach(pill);

  function recapShift(dir){
    var btn = document.getElementById(dir < 0 ? "recapPrevBtn" : "recapNextBtn");
    if(btn && btn.disabled) return;
    if(recapMode === "year") recapYear = String(+recapYear + dir);
    else recapMonth = recapCalc.shiftMonth(recapMonth, dir);
    renderRecap(true);
    stepIn(document.getElementById("recapBody"), dir);
  }
  onId("recapPrevBtn", "click", function(){ recapShift(-1); });
  onId("recapNextBtn", "click", function(){ recapShift(1); });

  // The dot on the Recap item: from the 1st of a month until last month's
  // finished recap has been opened, on your own record only. Kept per person
  // on this device, so a shared tablet does not tell one person the other has
  // already looked.
  var RECAP_SEEN_KEY = "attendance.recapSeen.v1";
  function recapSeenMap(){
    try{ return JSON.parse(safeGet(RECAP_SEEN_KEY) || "{}") || {}; }catch(err){ return {}; }
  }
  function recapLastMonth(){ return recapCalc.shiftMonth(todayStr().slice(0, 7), -1); }
  function updateRecapDot(){
    var show = false;
    if(currentUser && isOwnData){
      var lm = recapLastMonth(), seen = recapSeenMap()[currentUser.id];
      show = (!seen || seen < lm) && entries.some(function(e){ return e.date.slice(0, 7) === lm; });
    }
    document.querySelectorAll('.bn-item[data-bn-tab="recap"], .rail-item[data-rail-tab="recap"]').forEach(function(el){
      el.classList.toggle("has-new", show);
      if(show) el.setAttribute("aria-label", "Recap, new: " + recapMonthLabel(recapLastMonth(), false) + "'s recap is ready");
      else el.removeAttribute("aria-label");
    });
  }
  function markRecapSeen(){
    if(!currentUser || !isOwnData) return;
    var map = recapSeenMap();
    map[currentUser.id] = recapLastMonth();
    // Not safeSet: a full storage would put its "export a backup" warning on
    // screen over a dot.
    try{ localStorage.setItem(RECAP_SEEN_KEY, JSON.stringify(map)); }catch(err){}
    updateRecapDot();
  }

  function openNewEntryForm(dateStr){
    // resetForm() closes the dialog, so it has to run before the open — not
    // after, or the dialog opens and immediately shuts again.
    resetForm();
    if(dateStr){
      document.getElementById("fDate").value = dateStr;
      document.getElementById("fToDate").value = dateStr;
    }
    openEntryModal();
  }

  // Keyboard accelerators. Before this, only modals trapped Tab/Escape/Enter —
  // the two most repeated actions (paging through a month, opening the manual-
  // entry form) had no accelerator at all.
  function isEditableTarget(t){
    var tag = t && t.tagName;
    return tag === "INPUT" || tag === "TEXTAREA" || tag === "SELECT" || (t && t.isContentEditable);
  }
  // Left and right step the Recap's month (or year), the way they step the
  // Team tab's month.
  onId("tab-recap", "keydown", function(ev){
    if(ev.key !== "ArrowLeft" && ev.key !== "ArrowRight") return;
    if(isEditableTarget(ev.target)) return;
    ev.preventDefault();
    // The arrow that points back in time goes back: left in English, right
    // in Arabic, where the row runs the other way.
    var back = ev.key === (document.documentElement.dir === "rtl" ? "ArrowRight" : "ArrowLeft");
    recapShift(back ? -1 : 1);
  });
  onId("tab-team", "keydown", function(ev){
    if(ev.key !== "ArrowLeft" && ev.key !== "ArrowRight") return;
    if(isEditableTarget(ev.target)) return;
    ev.preventDefault();
    var back = ev.key === (document.documentElement.dir === "rtl" ? "ArrowRight" : "ArrowLeft");
    var btn = document.getElementById(back ? "teamPrevMonth" : "teamNextMonth");
    if(btn && !btn.disabled) btn.click();
  });
  // "n" jumps straight to the manual-entry form from anywhere in the app —
  // the same destination a fresh calendar-day tap opens, just without
  // needing to first navigate to Calendar and find an empty day.
  document.addEventListener("keydown", function(ev){
    if(ev.key !== "n" && ev.key !== "N") return;
    if(ev.ctrlKey || ev.metaKey || ev.altKey) return;
    if(isEditableTarget(ev.target)) return;
    if(document.querySelector(".modal-overlay")) return;
    ev.preventDefault();
    document.querySelector('.tab-btn[data-tab="overview"]').click();
    openNewEntryForm();
    document.getElementById("fDate").focus();
  });

  // ---------- Punctuality ----------
  function renderPunctuality(){
    var range = punctRange();
    var scope = punctEntries().concat(unloggedWorkdays(range.from, range.to));
    var s = summarize(scope);

    var countParts = [];
    if(s.ratedDays) countParts.push(s.ratedDays + " day" + (s.ratedDays===1?"":"s") + " assessed");
    if(s.pendingDays) countParts.push(s.pendingDays + " still in progress");
    // Neither met nor short until the clock-out is added; named here so a
    // forgotten punch doesn't silently drop out of the count.
    if(s.unclosedDays) countParts.push(s.unclosedDays + " missing a clock-out");
    document.getElementById("punctCount").textContent = countParts.join(" · ");

    // What share of the period's target hours actually got worked — a
    // continuous read on accomplishment (89%, not just "4 of 5 days"), and
    // it can run past 100% the same way the overtime bank can. Floored, not
    // rounded: 84h58m of a 85h15m target is 99.67%, seventeen minutes short
    // — rounding that to "100%" would claim the target was fully met when
    // it wasn't.
    var rateEl = document.getElementById("pMetRate");
    if(s.ratedTargetSum){
      var accomplishedPct = Math.floor((s.ratedWorkedSum / s.ratedTargetSum) * 100);
      rateEl.textContent = accomplishedPct + "%";
      rateEl.className = "stat-value " + (accomplishedPct >= 100 ? "positive" : (accomplishedPct < 70 ? "negative" : ""));
      document.getElementById("pMetRateDetail").textContent =
        minutesToHoursStr(s.ratedWorkedSum) + " of " + minutesToHoursStr(s.ratedTargetSum) + " target";
    } else {
      rateEl.textContent = "—";
      rateEl.className = "stat-value";
      document.getElementById("pMetRateDetail").textContent = "No scheduled days yet";
    }

    // These three cards ARE the bad news pMetRate above only implies — so,
    // like it, they carry --negative when there's something to flag rather
    // than sitting in plain ink regardless of whether shortDays is 0 or 20.
    var shortCls = "stat-value" + (s.shortDays ? " negative" : "");

    // With nothing to flag, all three of them say so — an em dash over
    // "Nothing flagged", "Nothing owed this period", "Nothing flagged" — and
    // the chart and the flagged-days list below say it twice more. Five
    // statements of the same fact, and on a phone the three cards alone were
    // most of a screen between the one figure that does vary and the chart.
    // A clean period is one sentence; the cards come back the moment there is
    // something in them worth a card.
    var clear = !s.shortDays;
    ["pShortDaysCard","pShortTotalCard","pAvgShortCard"].forEach(function(id){
      document.getElementById(id).hidden = clear;
    });
    var allClearEl = document.getElementById("punctAllClear");
    allClearEl.hidden = !clear;

    if(clear){
      // Two different facts wearing one colour. "Every scheduled day met its
      // target" is good news and earns the positive green; "no scheduled days
      // assessed yet" is the absence of news, and green there tells somebody
      // who has not taken the test that they passed it.
      allClearEl.textContent = s.ratedDays
        ? "No shortfalls. Every scheduled day in " + punctScopeLabel() + " met its target."
        : "No scheduled days assessed yet in " + punctScopeLabel() + ".";
      allClearEl.classList.toggle("is-neutral", !s.ratedDays);
    }

    var shortDaysEl = document.getElementById("pShortDays");
    shortDaysEl.textContent = s.shortDays;
    shortDaysEl.className = shortCls;
    document.getElementById("pShortDaysDetail").textContent = s.shortDays
      ? (s.missedDays
          ? s.missedDays + " with nothing logged at all"
          : "All partial — some hours were logged")
      : "Nothing flagged";

    var shortTotalEl = document.getElementById("pShortTotal");
    shortTotalEl.textContent = s.shortDays ? minutesToHoursStr(s.shortSum) : "—";
    shortTotalEl.className = shortCls;
    document.getElementById("pShortTotalDetail").textContent = s.shortDays
      ? "Across " + s.shortDays + " day" + (s.shortDays===1?"":"s")
      : "Nothing owed this period";

    // At one short day the average IS the total, so showing both puts the same
    // number on screen twice in crimson and makes one missed day look like
    // three findings. The card still holds its place in the row — it just
    // stops restating its neighbour.
    var avgShortEl = document.getElementById("pAvgShort");
    var avgIsTotal = s.shortDays === 1;
    avgShortEl.textContent = (s.shortDays && !avgIsTotal) ? minutesToHoursStr(s.avgShortMin) : "—";
    avgShortEl.className = avgIsTotal ? "stat-value" : shortCls;
    // "Holds its place in the row" is a grid argument, and below 700px there
    // is no row to hold a place in — the cards stack, so this one becomes a
    // full-width card containing an em dash and a sentence explaining why it
    // is empty. Marked here, dropped by CSS only at the widths where the
    // reasoning above stops applying.
    document.getElementById("pAvgShortCard").classList.toggle("is-vacant", avgIsTotal);
    document.getElementById("pAvgShortDetail").textContent = s.shortDays
      ? (avgIsTotal ? "Only one short day this period" : "Per day that fell short")
      : "Nothing flagged";

    // Average shortfall per short day, by month. Follows the year filter but
    // ignores the month one, so the chart still gives context around the
    // month being inspected.
    var chartYear = currentPeriod().year;
    var chartSource = (chartYear === "all"
      ? entries
      : entries.filter(function(e){ return yearKey(e.date) === chartYear; })
    ).concat(chartYear === "all"
      ? unloggedWorkdays("", "")
      : unloggedWorkdays(chartYear + "-01-01", chartYear + "-12-31"));
    var byMonth = groupBy(chartSource, monthKey);
    var mKeys = Object.keys(byMonth).sort();
    renderTrendChart(document.getElementById("punctChart"), mKeys.map(function(k){
      var ms = summarize(byMonth[k]);
      return {
        label: chartYear === "all"
          ? monthShortLabel(k)
          : fmtWith(new Date(+k.split("-")[0], +k.split("-")[1]-1, 1), {month:"short"}),
        value: ms.avgShortMin,
        // Every plotted point here is already a bad number — there's no
        // "met target" reading of a shortfall, so force the red dot rather
        // than let the default value>=0 comparison paint it green.
        met: false,
        hasEntry: ms.shortDays > 0
      };
    }), {height:140, targetMin:0, formatter:minutesOnlyStr, accent:cssVar("--negative"), name:"Average shortfall per short day, by month"});

    // Table of every day that fell short, most recent first. Rated days only,
    // by the same shortfallState() the cards above use: a day still running,
    // or one missing its clock-out, isn't listed as short.
    var flagged = scope.filter(function(e){
      var c = computeEntry(e);
      if(shortfallState(e, c) !== "rated") return false;
      var worked = c.workedMin !== null ? c.workedMin : 0;
      return (c.targetMin - worked) > 0;
    }).sort(function(a,b){ return b.date.localeCompare(a.date); });

    var body = document.getElementById("punctBody");
    body.innerHTML = "";
    var empty = document.getElementById("punctEmpty");
    // Not "No shortfalls in this period. Every scheduled day met its target."
    // -- that is the sentence already on screen above the chart, in nearly the
    // same words, and saying it twice is what an earlier pass's own comment
    // counted as five statements of one fact. An empty list is better spent
    // saying what would appear in it.
    empty.textContent = s.ratedDays
      ? "Days that came up short would be listed here."
      : "No attendance recorded for this period yet.";
    empty.style.display = flagged.length ? "none" : "block";

    flagged.forEach(function(e){
      var c = computeEntry(e);
      var worked = c.workedMin !== null ? c.workedMin : 0;
      var shortMin = c.targetMin - worked;
      var tr = document.createElement("tr");
      // Every flagged row opens its fix (see the #punctBody click handler):
      // the day's record if it has one, a new entry on that date if not.
      tr.setAttribute("data-fix-date", e.date);
      var fixLabel = e.unlogged ? "Add Day" : "Edit";
      tr.innerHTML =
        // Short By is the headline here, not Worked: this table exists to
        // answer "how much did this day owe", and the row's other two figures
        // are how that number was arrived at.
        "<td class='c-primary' data-label='Date'><span class=\"cell-label\">Date</span>"+
          "<span class='cell-weekday'>"+DAY_NAMES[dateFromStr(e.date).getDay()]+"</span>"+
          "<span class='cell-date-full'>"+fmtDate(e.date)+"</span>"+
          "<span class='cell-date-compact'>"+fmtDateNoYear(e.date)+"</span></td>"+
        "<td class='c-off' data-label='Day'><span class=\"cell-label\">Day</span>"+DAY_NAMES[dateFromStr(e.date).getDay()]+"</td>"+
        "<td class='num c-meta' data-label='Worked'><span class=\"cell-label\">Worked</span>"+minutesToHoursStr(c.workedMin)+"</td>"+
        "<td class='num c-figure' data-label='Short By'><span class=\"cell-label\">Short By</span><span class='late-cell'>"+minutesToHoursStr(shortMin)+"</span></td>"+
        // An unlogged day has no row to carry a note, so the note cell says
        // that; otherwise the line reads as a logged day with a blank figure.
        (e.unlogged
          ? "<td class='note-cell c-note' data-label='Note'><span class=\"cell-label\">Note</span><span class='muted-inline'>No entry</span></td>"
          : "<td class='note-cell c-note"+(e.note ? "" : " c-off")+"' dir='auto' data-label='Note'><span class=\"cell-label\">Note</span>"+escapeHtml(e.note)+"</td>") +
        "<td class='row-actions'>"+
          "<button type='button' data-fix='"+e.date+"' aria-label='"+escapeAttr(fixLabel+" for "+fmtDate(e.date))+"'>"+fixLabel+"</button>"+
        "</td>";
      body.appendChild(tr);
    });
  }

  // A flagged day's fix: the existing record if there is one, otherwise the
  // entry form opened on that date — the same split the Calendar's day click
  // makes. Looked up at click time, so a row drawn before a sync still opens
  // what is there now.
  function openFixForDate(dateStr){
    var entry = entries.find(function(x){ return x.date === dateStr; });
    if(entry) loadEntryIntoForm(entry.id);
    else openNewEntryForm(dateStr);
  }
  onId("punctBody", "click", function(ev){
    var btn = ev.target.closest("button[data-fix]");
    if(btn){ openFixForDate(btn.getAttribute("data-fix")); return; }
    // On a phone the row itself is the target, as in the Log; at pointer
    // widths the button is there and a stray click on a row does nothing.
    if(!window.matchMedia("(max-width:700px)").matches) return;
    var row = ev.target.closest("tr[data-fix-date]");
    if(row) openFixForDate(row.getAttribute("data-fix-date"));
  });

  // Trends and Shortfall are drawn only while they're open. Opening either one
  // already draws it from scratch (activateTab -> renderSubtab /
  // renderPunctuality), so drawing them here while hidden was work thrown
  // away -- and their charts were the largest piece of every redraw, at
  // sign-in and again after every save or punch.
  function tabIsOpen(tab){
    var panel = document.getElementById("tab-" + tab);
    return !!(panel && panel.classList.contains("active"));
  }
  function renderCharts(){
    if(tabIsOpen("trends")) renderSubtab(activeSubtab());
    if(tabIsOpen("punctuality")) renderPunctuality();
  }

  function renderAll(){
    followCalendar();
    populateFilters();
    renderStats();
    renderOverviewFirstRun();
    renderReminder();
    renderOutbox();
    renderLogWhenSeen();
    renderCharts();
    renderPersonCard();
    renderWorkingFormat();
    renderComingUp();
    // Unconditional, like renderPersonCard()/renderWorkingFormat() above —
    // cheap field writes, not a network call — so the Settings tab stays
    // correct even when it's the one already on screen and the viewed
    // person or role just changed underneath it (see refreshSettingsPanel).
    refreshSettingsPanel(true);
    // Repaint Recap only when it is the visible tab: it is not part of
    // the default view, and rendering a hidden panel on every data change is
    // work nobody sees.
    if(document.querySelector('.tab-btn[data-tab="recap"].active')) renderRecap();
    // The dot on the Recap item can appear or go with any change to the record
    // (the first entry of a new month, a switch to someone else's record).
    updateRecapDot();
    // Every change to the record ends here, so this is where the copy kept
    // on this device is brought up to date (see openFromDeviceCopy).
    scheduleDeviceCopySave();
  }

  // ---------- Print report ----------
  // suppressDialog is set when we're building in response to the browser's own
  // beforeprint — the print dialog is already opening, so calling window.print()
  // again would loop.
  // One scope now the Yearly view is gone: whatever the Log's own filters are
  // showing, which is also what the reader sees on screen when they press it.
  // Whose record the sheet is for. Same resolution renderPersonCard() uses, so
  // the printed name and the name on screen can never disagree.
  function printSubjectName(){
    var who = (!isOwnData && viewedProfile) ? viewedProfile : currentProfile;
    if(!who) who = currentUser || null;
    return (who && (who.full_name || who.email)) || "";
  }

  function buildPrintReport(suppressDialog){
    var mf = getMonthFilter(), yf = getLogYearFilter();
    var rows = filteredEntries();
    var scopeLabel = mf !== "all" ? monthLabel(mf) : (yf !== "all" ? yf : "");
    var title = "Attendance Report" + (scopeLabel ? " — " + scopeLabel : "");
    var subtitle = scopeLabel ? scopeLabel : "All recorded days";
    rows = rows.slice().sort(function(a,b){ return a.date.localeCompare(b.date); });
    var s = summarize(rows);

    var html =
      '<p class="p-eyebrow">Personal Time Record</p>' +
      '<h1>'+escapeHtml(title)+'</h1>' +
      // Whose record this is. Without it an admin printing a teammate's month
      // produced a sheet identical to their own — two signature lines and no
      // name above them.
      (printSubjectName() ? '<p class="p-meta">'+escapeHtml(printSubjectName())+'</p>' : '') +
      '<p class="p-meta">'+escapeHtml(subtitle)+'</p>' +
      '<p class="p-meta">Schedule: '+escapeHtml(scheduleSummary())+'</p>' +
      '<p class="p-meta">Generated '+escapeHtml(fmtDateLong(todayStr()))+'</p>' +
      '<hr class="p-rule">' +
      '<h2>Summary</h2>' +
      '<div class="p-summary">' +
        '<div><span class="k">Days Logged</span><span class="v">'+fmtDayCount(s.dayWeight)+'</span></div>' +
        '<div><span class="k">Total Hours</span><span class="v">'+minutesToHoursStr(s.workedSum)+'</span></div>' +
        '<div><span class="k">Avg / Day</span><span class="v">'+(s.loggedDays?minutesToHoursStr(s.avgMin):"—")+'</span></div>' +
        '<div><span class="k">Target Hours</span><span class="v">'+minutesToHoursStr(s.targetSum)+'</span></div>' +
        '<div><span class="k">Overtime / Under</span><span class="v">'+signed(s.diffSum)+'</span></div>' +
      '</div>';

    html += '<h2>Daily Record</h2>';
    if(!rows.length){
      html += '<p class="p-meta">No entries in this period.</p>';
    } else {
      html += '<table><thead><tr>' +
        '<th>Date</th><th>Day</th><th>In</th><th>Out</th>' +
        '<th class="num">Worked</th><th class="num">Target</th><th class="num">Diff</th><th>Type</th><th class="p-note">Note</th>' +
        '</tr></thead><tbody>';
      rows.forEach(function(e){
        var c = computeEntry(e);
        html += '<tr>' +
          '<td>'+escapeHtml(fmtDate(e.date))+'</td>' +
          '<td>'+DAY_NAMES[dateFromStr(e.date).getDay()]+'</td>' +
          '<td>'+(e.clockIn?escapeHtml(formatTime12(e.clockIn)):"—")+'</td>' +
          '<td>'+(e.clockOut?escapeHtml(formatTime12(e.clockOut)):"—")+'</td>' +
          '<td class="num">'+minutesToHoursStr(c.workedMin)+'</td>' +
          '<td class="num">'+(c.targetMin?minutesToHoursStr(c.targetMin):"—")+'</td>' +
          '<td class="num">'+(c.diffMin===null?"—":signed(c.diffMin))+'</td>' +
          '<td>'+escapeHtml(typeLabel(e.type))+'</td>' +
          '<td class="p-note" dir="auto">'+escapeHtml(e.note)+'</td></tr>';
      });
      html += '</tbody></table>';
    }

    html += '<div class="p-sign"><div>Employee signature &amp; date</div><div>Manager signature &amp; date</div></div>';
    document.getElementById("printArea").innerHTML = html;
    if(!suppressDialog) window.print();
  }

  // Wrapped, because the last time this threw it did so silently: a free
  // variable left behind when the Yearly view was removed made every path here
  // a ReferenceError, #printArea stayed empty, and the print stylesheet — which
  // hides header, main and footer unconditionally — printed one blank sheet.
  // No toast, no console line anyone saw, on the only artefact this app makes
  // for somebody else. A failure says so now.
  onId("printBtn", "click", function(){
    try{ buildPrintReport(); }
    catch(err){
      console.error(err);
      showToast("Couldn't build the report: " + friendlyError(err), "error");
    }
  });

  // The print stylesheet hides the header, main and footer unconditionally and
  // shows only #printArea, which was populated only by the buttons above. So
  // Ctrl+P — the obvious thing to try — printed a blank page, and after using
  // Print Report once it printed a stale report for a period the user was no
  // longer looking at. Build on demand, and clear afterwards so nothing goes
  // out of date.
  var printAreaBuilt = false;
  window.addEventListener("beforeprint", function(){
    var area = document.getElementById("printArea");
    if(area && !area.innerHTML.trim()){
      buildPrintReport(true);
      printAreaBuilt = true;
    }
  });
  window.addEventListener("afterprint", function(){
    var area = document.getElementById("printArea");
    if(area) area.innerHTML = "";
    printAreaBuilt = false;
  });

  // ---------- Form ----------
  var editingId = null;
  var selectModeActive = false;
  var selectedEntryIds = new Set();
  var form = document.getElementById("entryForm");

  onId("fillStandardBtn", "click", function(){
    // Resolve against the date being edited, not the base schedule — a seasonal
    // period (Ramadan, summer hours) overrides the standard start/end for the
    // dates it covers.
    var sched = scheduleFor(document.getElementById("fDate").value || todayStr());
    document.getElementById("fIn").value = sched.standardIn;
    document.getElementById("fOut").value = sched.standardOut;
  });
  // The link names the hours it fills, for the date on the form -- the same
  // seasonal lookup as the click above.
  function updateStandardHoursLabel(){
    var btn = document.getElementById("fillStandardBtn");
    if(!btn) return;
    var sched = scheduleFor(document.getElementById("fDate").value || todayStr());
    btn.textContent = (sched.standardIn && sched.standardOut)
      ? "Use standard hours (" + formatTime12(sched.standardIn) + " – " + formatTime12(sched.standardOut) + ")"
      : "Use standard hours";
  }

  // One date, or a From–To range behind "Several days…". Turning the range
  // off collapses To back onto the date, so a hidden To can never widen a
  // single-day entry into a range.
  function setEntryRange(on){
    var toWrap = document.getElementById("fToDateWrap");
    var toggle = document.getElementById("fRangeToggle");
    toWrap.style.display = on ? "" : "none";
    document.getElementById("fRangeHint").style.display = on ? "" : "none";
    document.getElementById("fDateLabel").textContent = on ? "From" : "Date";
    toggle.textContent = on ? "Just one day" : "Several days…";
    toggle.setAttribute("aria-expanded", on ? "true" : "false");
    if(!on) document.getElementById("fToDate").value = document.getElementById("fDate").value;
  }
  onId("fRangeToggle", "click", function(){
    var on = document.getElementById("fToDateWrap").style.display === "none";
    setEntryRange(on);
    if(on) document.getElementById("fToDate").focus();
  });

  // ---------- Entry dialog ----------
  // The add/edit form used to sit open on the Overview.
  // It is a dialog now, opened from the + in the Log toolbar, from an Edit
  // action in the log, and from an empty day in the calendar.
  var entryModalReturn = null;
  // The [hidden] flip is deferred until the fade-out finishes. Reopening
  // inside that window — which every "reset then open" caller does — has to
  // cancel the pending flip, or the dialog opens and then vanishes 180ms later
  // when the stale timer lands.
  var entryModalHideTimer = null;
  // The control the form is being opened from, when there is one worth
  // pointing back at (a Log row). Set by the caller just before it opens the
  // form and consumed here; see .entry-modal-card.
  var entryModalOrigin = null;
  function placeEntryModalOrigin(modal){
    var card = modal.querySelector(".entry-modal-card");
    var from = entryModalOrigin;
    entryModalOrigin = null;
    if(!card) return;
    var r = from && from.getBoundingClientRect ? from.getBoundingClientRect() : null;
    if(!r || !r.width || !r.height){
      card.style.removeProperty("--from-x");
      card.style.removeProperty("--from-y");
      card.style.removeProperty("--from-scale");
      return;
    }
    // A third of the way toward the origin: enough to say where the form came
    // from, not so far that a 560px card is seen crossing the screen.
    var dx = (r.left + r.width / 2 - window.innerWidth / 2) / 3;
    var dy = (r.top + r.height / 2 - window.innerHeight / 2) / 3;
    card.style.setProperty("--from-x", Math.round(dx) + "px");
    card.style.setProperty("--from-y", Math.round(dy) + "px");
    card.style.setProperty("--from-scale", ".94");
  }

  function openEntryModal(focusId){
    var modal = document.getElementById("entryModal");
    if(!modal) return;
    var wasOpen = !modal.hidden && modal.classList.contains("show");
    if(!wasOpen) placeEntryModalOrigin(modal);
    clearTimeout(entryModalHideTimer);
    entryModalHideTimer = null;
    if(!wasOpen) entryModalReturn = document.activeElement;
    updateStandardHoursLabel();
    modal.hidden = false;
    requestAnimationFrame(function(){ modal.classList.add("show"); });
    document.removeEventListener("keydown", onEntryModalKey);
    document.addEventListener("keydown", onEntryModalKey);
    // The two things showConfirm() and the notification panel both do, and
    // this one -- the dialog people actually use every week -- did neither.
    //
    // A history entry, so the phone's back gesture closes the form instead of
    // backgrounding the whole app mid-edit. Closing by any other route pops it
    // again, exactly as showConfirm does.
    //
    // aria-hidden on the page behind, or a screen reader's virtual cursor
    // walks straight out of the open form into the screen it is covering. The
    // Tab trap below never stopped that: it constrains Tab, not browsing.
    if(!wasOpen){
      entryModalBg = document.getElementById("appShell").style.display !== "none"
        ? document.getElementById("appShell") : document.getElementById("authScreen");
      if(entryModalBg) entryModalBg.setAttribute("aria-hidden", "true");
      history.pushState({ledgerEntryModal:true}, "");
      window.addEventListener("popstate", onEntryModalPop);
    }
    // After the open transition, so focus doesn't land mid-flight and scroll
    // the card while it is still being transformed.
    setTimeout(function(){
      var target = modal.querySelector("#" + (focusId || "fDate"));
      if(target) target.focus();
    }, 60);
  }

  var entryModalBg = null;
  function onEntryModalPop(){ closeEntryModal(true); }
  function closeEntryModal(fromPop){
    var modal = document.getElementById("entryModal");
    if(!modal || modal.hidden) return;
    modal.classList.remove("show");
    document.removeEventListener("keydown", onEntryModalKey);
    window.removeEventListener("popstate", onEntryModalPop);
    if(entryModalBg){ entryModalBg.removeAttribute("aria-hidden"); entryModalBg = null; }
    clearTimeout(entryModalHideTimer);
    entryModalHideTimer = setTimeout(function(){ modal.hidden = true; }, 180);
    if(entryModalReturn && typeof entryModalReturn.focus === "function") entryModalReturn.focus();
    entryModalReturn = null;
    // The back gesture already consumed the pushed entry; closing any other
    // way (Escape, Cancel, Save, the overlay) still has to.
    if(!fromPop && history.state && history.state.ledgerEntryModal) history.back();
  }

  function onEntryModalKey(ev){
    // A confirm dialog opens ON TOP of this one ("replace it?", "is that shift
    // right?") and installs its own document-level Escape handler. Both would
    // fire, and this one first, closing the form out from under a confirmation
    // the user was still answering.
    if(document.querySelector(".modal-overlay")) return;
    var modal = document.getElementById("entryModal");
    if(!modal || modal.hidden) return;
    if(ev.key === "Escape"){ closeEntryModal(); return; }
    if(ev.key !== "Tab") return;
    var els = Array.prototype.slice.call(modal.querySelectorAll(
      'button, [href], input, select, textarea, [tabindex]:not([tabindex="-1"])'
    )).filter(function(el){ return !el.disabled && el.offsetParent !== null; });
    if(!els.length) return;
    var first = els[0], last = els[els.length - 1];
    if(ev.shiftKey && document.activeElement === first){ ev.preventDefault(); last.focus(); }
    else if(!ev.shiftKey && document.activeElement === last){ ev.preventDefault(); first.focus(); }
    else if(!modal.contains(document.activeElement)){ ev.preventDefault(); first.focus(); }
  }

  onId("entryModal", "click", function(ev){
    if(ev.target === this) closeEntryModal();
  });
  onId("entryModalClose", "click", closeEntryModal);
  onId("addEntryBtn", "click", function(){ openNewEntryForm(); });

  function resetForm(){
    form.reset();
    editingId = null;
    // Every caller of resetForm() is a "this form is finished or no longer
    // valid" moment — a successful save, Cancel Edit, or the entry being
    // deleted underneath it — so all of them should dismiss the dialog.
    closeEntryModal();
    document.getElementById("entryModalTitle").textContent = "Add Entry";
    var today = todayStr();
    document.getElementById("fDate").value = today;
    document.getElementById("fToDate").value = today;
    document.getElementById("fToDate").min = today;
    document.getElementById("fType").value = "regular";
    document.getElementById("submitBtn").textContent = "Add Entry";
    document.getElementById("cancelEditBtn").style.display = "none";
    document.getElementById("deleteEntryBtn").style.display = "none";
    setEntryRange(false);
    document.getElementById("fRangeToggle").hidden = false;
  }

  function loadEntryIntoForm(id){
    var e = entries.find(function(x){ return x.id === id; });
    if(!e) return;
    // A queued punch has no server row to edit yet, and a day that has one is
    // about to be written to by the flush — an edit made now would be
    // overwritten by it without warning. Refuse rather than race.
    if(e.pending){
      showToast("That day has a punch that hasn't uploaded yet. It'll be editable once it syncs.", "error");
      return;
    }
    resetForm();
    document.getElementById("fDate").value = e.date;
    document.getElementById("fIn").value = e.clockIn || "";
    document.getElementById("fOut").value = e.clockOut || "";
    document.getElementById("fType").value = e.type || "regular";
    document.getElementById("fNote").value = e.note || "";
    editingId = e.id;
    document.getElementById("submitBtn").textContent = "Save Changes";
    document.getElementById("cancelEditBtn").style.display = "inline-flex";
    document.getElementById("deleteEntryBtn").style.display = "inline-flex";
    // Editing modifies exactly one existing entry, so the range picker
    // doesn't apply here — just the single date being edited.
    setEntryRange(false);
    document.getElementById("fRangeToggle").hidden = true;
    document.getElementById("entryModalTitle").textContent = "Edit Entry";
    // Editing almost always means filling in the clock-out that was never
    // recorded, so start there rather than on the date that is already right.
    openEntryModal("fOut");
  }

  onId("fDate", "change", function(){
    updateStandardHoursLabel();
    var toDate = document.getElementById("fToDate");
    toDate.min = this.value;
    // Changing From always collapses To to match it. This keeps a single-day
    // edit a single day by default — widening into a range is then a
    // deliberate, separate action of changing To afterward.
    toDate.value = this.value;
  });

  onId("bulkApplyFromDate", "change", function(){
    var toDate = document.getElementById("bulkApplyToDate");
    toDate.min = this.value;
    if(toDate.value && toDate.value < this.value) toDate.value = this.value;
  });

  // Every other write control in this app (punchClock, Save Settings) disables
  // its button before its first `await`, in the same synchronous tick as the
  // click — this handler didn't, and both `confirmLongShift()` and
  // `showConfirm()` are themselves async even on their fast, no-dialog path,
  // which still yields to the microtask queue. A rapid flurry of clicks on
  // Submit each ran the whole validation chain before the first one reached
  // its own `btn.disabled = true`, so ten clicks fired ten overlapping inserts
  // for the same date instead of one — the unique constraint on the table
  // stops the database from ending up with duplicate rows, but the person
  // watching the screen saw the button flicker and a stack of "There's
  // already an entry for that date" errors for what was, from where they were
  // sitting, one double-tap.
  var entrySubmitInFlight = false;
  if(form) form.addEventListener("submit", async function(ev){
    ev.preventDefault();
    if(entrySubmitInFlight) return;
    entrySubmitInFlight = true;
    try{ await handleEntrySubmit(); }
    finally{ entrySubmitInFlight = false; }
  });

  // A worked day (Regular, Half Day Leave) needs the time it started. Add Entry
  // pressed twice with nothing typed saved an empty Regular day, without a
  // word -- a row that counts no hours, marks the day "incomplete" and then has
  // to be found and deleted. A clock-out with no clock-in is the same row with
  // one field filled. Leave, holidays, remote days and trips are whole without
  // times, so they pass.
  function blankDayProblem(p){
    if(!countsAsWorked(p.type) || p.clockIn) return null;
    return p.clockOut
      ? "Add the clock-in time too. A day with only a clock-out counts no hours."
      : "Add the time you clocked in, or choose a day type such as Annual Leave for a day you didn't work.";
  }
  // "Regular · in 8:02 AM, still open", "Regular · 8:00 AM – 4:00 PM",
  // "Annual Leave": what a Replace is about to write over, and with what.
  function describeDay(e){
    var label = typeLabel(e.type);
    if(e.clockIn && e.clockOut) return label + " · " + formatTime12(e.clockIn) + " – " + formatTime12(e.clockOut);
    if(e.clockIn) return label + " · in " + formatTime12(e.clockIn) + ", still open";
    if(e.clockOut) return label + " · out " + formatTime12(e.clockOut) + " with no clock-in";
    return countsAsWorked(e.type) ? label + " with no times" : label;
  }
  // Undo for a Replace: the old day is written back over the new one, while
  // the new one is still what the day holds.
  function offerReplaceUndo(saved, replaced, userId){
    showToast("Replaced " + fmtDate(saved.date) + ".", "success", {
      actionText: "Undo",
      onAction: async function(){
        var cur = viewedUserId === userId && entries.find(function(e){ return e.id === saved.id; });
        if(!cur || cur.clockIn !== saved.clockIn || cur.clockOut !== saved.clockOut ||
           cur.type !== saved.type || (cur.note || "") !== (saved.note || "")){
          showToast("That day has changed since, so there's nothing to undo. Edit the day instead.", "error");
          return;
        }
        try{
          var restored = await sbUpsertEntry(userId, {
            date: replaced.date, clockIn: replaced.clockIn || "", clockOut: replaced.clockOut || "",
            type: replaced.type, note: replaced.note || ""
          }, cur.id);
          applyLocalUpsert(restored, userId);
          if(logOnScreen()) flash(logRow(restored.id));
          showToast("Put " + fmtDate(replaced.date) + " back as it was.", "success");
        }catch(err){
          if(err && err.stale) await recoverFromStaleRecord();
          else showToast("Couldn't undo that: " + friendlyError(err), "error");
        }
      }
    });
  }

  async function handleEntrySubmit(){
    var date = document.getElementById("fDate").value;
    if(!date){ showToast("Pick a date first.", "error"); markFieldInvalid("fDate"); return; }

    var toDateVal = document.getElementById("fToDate").value;
    // A range only actually applies when adding new entries with a genuinely
    // different end date — editing always targets the single date being edited.
    var isRange = !editingId && toDateVal && toDateVal !== date;

    var basePayload = {
      clockIn: document.getElementById("fIn").value || "",
      clockOut: document.getElementById("fOut").value || "",
      type: document.getElementById("fType").value,
      note: document.getElementById("fNote").value.trim()
    };

    var blank = blankDayProblem(basePayload);
    if(blank){ showToast(blank, "error"); markFieldInvalid("fIn"); return; }

    if(isRange){
      await submitRecurringRange(date, basePayload);
      return;
    }

    // A clock-out earlier than the clock-in is treated as an overnight shift,
    // which is right for a real night shift and wrong for the far more common
    // case of the two fields being transposed — 16:00/08:00 silently recorded a
    // 16-hour day and eight hours of overtime. The two are indistinguishable to
    // the code, so ask rather than guess.
    if(!(await confirmLongShift(basePayload))) return;

    var payload = Object.assign({date: date}, basePayload);
    var existingDbId = null;
    var replaced = null;   // the day as it was, when this save writes over one
    if(editingId){
      existingDbId = editingId;
    } else {
      var existing = entries.find(function(e){ return e.date === date; });
      if(existing){
        // A day with a punch still waiting to upload has no server row to
        // replace yet, and the upload would land on top of whatever this saved.
        if(existing.pending){
          showToast("That day has a punch that hasn't uploaded yet. Add this once it syncs.", "error");
          return;
        }
        // Said in full. "An entry for 17 Nov already exists. Replace it?" did
        // not say that the entry was this morning's clock-in, and one tap on
        // Replace wiped it.
        if(!(await showConfirm(
          fmtDate(date) + " already has " + describeDay(existing) + ". Replace it with " +
          describeDay(payload) + "?",
          {title:"Replace this day?", confirmText:"Replace"}))) return;
        existingDbId = existing.id;
        replaced = Object.assign({}, existing);
      }
    }

    var btn = document.getElementById("submitBtn");
    var prevText = btn.textContent;
    btn.disabled = true; btn.textContent = "Saving…";
    try{
      var targetUserId = viewedUserId;
      var saved = await sbUpsertEntry(targetUserId, payload, existingDbId);
      delete dismissedReminders[date];
      persistDismissals();
      resetForm();
      var logBefore = logOnScreen() ? positions(logList(), "data-entry-id") : null;
      applyLocalUpsert(saved, targetUserId);
      // The saved day is brought into view and lit for a moment, the rows
      // it pushed aside sliding to their new places (2026-11-23).
      if(logBefore){ slideFrom(logList(), "data-entry-id", logBefore); flash(logRow(saved.id)); }
      if(replaced) offerReplaceUndo(saved, replaced, targetUserId);
    }catch(err){
      // The form is left as typed: after the reload the person can see what
      // the day holds now and decide whether their version still belongs.
      if(err && err.stale) await recoverFromStaleRecord();
      else showToast("Couldn't save that entry: " + friendlyError(err), "error");
    }finally{
      btn.disabled = false; btn.textContent = prevText;
    }
  }

  // Applies one entry template across every scheduled workday in a date
  // range — the "week of planned leave in one go" case. Non-workdays in
  // the range are skipped since there's nothing to log on a day off.
  async function submitRecurringRange(fromDate, basePayload){
    var toDate = document.getElementById("fToDate").value;
    if(!toDate){ showToast("Pick an end date for the range.", "error"); return; }
    if(toDate < fromDate){ showToast("The end date can't be before the start date.", "error"); return; }

    var dates = [];
    var cursor = dateFromStr(fromDate);
    var end = dateFromStr(toDate);
    var guard = 0;
    while(dateToStr(cursor) <= dateToStr(end) && guard < 400){
      if(isScheduled(dateToStr(cursor))) dates.push(dateToStr(cursor));
      cursor.setDate(cursor.getDate() + 1);
      guard++;
    }
    // If the scan stopped because it hit the safety cap rather than because
    // it reached the end date, the range genuinely wasn't fully covered —
    // say so rather than silently applying to fewer days than requested.
    if(dateToStr(cursor) <= dateToStr(end)){
      showToast("That date range is too large to scan in one go — narrow it and try again.", "error");
      return;
    }
    if(!dates.length){
      showToast("No scheduled workdays fall inside that date range.", "error");
      return;
    }
    if(dates.length > 62){
      showToast("That range covers " + dates.length + " workdays — narrow it to 62 or fewer at a time.", "error");
      return;
    }

    var replacing = dates.filter(function(d){ return entries.some(function(e){ return e.date === d; }); }).length;
    var msg = "This will add " + typeLabel(basePayload.type).toLowerCase() + " entries for " +
      dates.length + " workday" + (dates.length===1?"":"s") + " (" + fmtDate(dates[0]) + " – " + fmtDate(dates[dates.length-1]) + ").";
    if(replacing) msg += " " + replacing + " already have an entry and will be replaced.";
    if(!(await showConfirm(msg, {title:"Apply to date range?", confirmText:"Apply"}))) return;

    var btn = document.getElementById("submitBtn");
    btn.disabled = true;
    btn.textContent = "Adding " + dates.length + " entries…";
    beginBulkOperation();

    var rows = dates.map(function(d){
      return entryToRow(Object.assign({date:d}, basePayload), viewedUserId);
    });
    var applied = 0, bulkErr = null;
    try{
      applied = (await sbBulkUpsertEntries(rows)).length;
      dates.forEach(function(d){ delete dismissedReminders[d]; });
      persistDismissals();
    }catch(err){ bulkErr = err; }

    endBulkOperation();
    btn.disabled = false;
    resetForm();
    await loadDataForViewedUser();
    if(bulkErr) showToast("Couldn't add those entries: " + friendlyError(bulkErr), "error");
    else showToast("Added " + applied + " entries.", "success");
  }

  // Guards against the transposed-times typo. Returns false only if the user
  // says the entry is wrong; a genuine overnight shift confirms through.
  var LONG_SHIFT_MIN = 12 * 60;
  async function confirmLongShift(payload){
    if(!payload.clockIn || !payload.clockOut) return true;
    var inMin = timeToMinutes(payload.clockIn), outMin = timeToMinutes(payload.clockOut);
    var gross = outMin - inMin;
    var wrapped = gross < 0;
    if(wrapped) gross += 24*60;
    if(gross < LONG_SHIFT_MIN) return true;
    return showConfirm(
      "That records " + minutesToHoursStr(gross) + " worked" +
      (wrapped ? ", finishing the next morning." : ".") +
      "\n\nClock in " + formatTime12(payload.clockIn) +
      ", clock out " + formatTime12(payload.clockOut) + "." +
      (wrapped ? "\n\nIf the two times got swapped, choose Go Back and switch them." : ""),
      {title:"Is that shift right?", confirmText:"Yes, That's Right", cancelText:"Go Back"}
    );
  }

  onId("cancelEditBtn", "click", resetForm);

  onId("logBody", "click", async function(ev){
    var btn = ev.target.closest("button");
    if(!btn){
      // The visible checkbox is 16px, well under a comfortable tap target —
      // let a click anywhere in the cell toggle it instead of just the box.
      var cell = ev.target.closest("td.select-col");
      var box = cell && cell.querySelector(".row-select");
      // A direct click on the checkbox already toggled it and fired its own
      // native "change" — redoing that here would flip it right back.
      if(box && ev.target !== box){ box.checked = !box.checked; box.dispatchEvent(new Event("change", {bubbles:true})); }
      if(box) return;
      // On a phone the per-row Edit/Delete pair is dropped — two buttons on
      // every one of 39 rows is 78 targets for an action you take on maybe
      // one of them — and the row itself opens the entry instead, which is
      // what the chevron at its end announces. Delete keeps its existing
      // home in Select mode's toolbar rather than gaining a second one.
      // Pointer widths are untouched: there the buttons are still there and
      // a stray click on a row should not open a form.
      // Asked at click time, not cached at load: the row-per-record layout is
      // a media query, so this has to answer for the width the app is at now,
      // not the one it booted at.
      if(!selectModeActive && window.matchMedia("(max-width:700px)").matches){
        var openRow = ev.target.closest("#logBody tr[data-entry-id]");
        if(openRow){
          entryModalOrigin = openRow;
          loadEntryIntoForm(openRow.getAttribute("data-entry-id"));
        }
      }
      return;
    }
    var editId = btn.getAttribute("data-edit");
    if(editId){
      entryModalOrigin = btn.closest("tr") || btn;
      loadEntryIntoForm(editId);
    }
  });

  // Deleting one entry. No dialog: it is deleted at once and the toast that
  // says so offers Undo, which writes the same day back. "This can't be
  // undone" was true only because nothing had been built to undo it, and a
  // question asked before every delete is answered without being read -- the
  // offer afterwards is the one that arrives when a mistake has actually been
  // made. (Deleting several days at once, from Select mode, still asks.)
  // The restored day is a new row with the same contents; the Activity Log
  // records the delete and the restore as the two things that happened.
  async function deleteEntryWithUndo(delId){
    var victim = entries.find(function(e){ return e.id === delId; });
    // There may be no server row to delete, and deleting one the flush is
    // about to write to would resurrect it.
    if(victim && victim.pending){
      showToast("That day has a punch that hasn't uploaded yet. It'll be deletable once it syncs.", "error");
      return;
    }
    var what = "that entry";
    if(victim){
      var detail = "";
      try{
        var vc = computeEntry(victim);
        detail = vc.workedMin !== null ? minutesToHoursStr(vc.workedMin) : typeLabel(victim.type);
      }catch(err){ /* the sentence can do without it */ }
      what = fmtDate(victim.date) + (detail ? " (" + detail + ")" : "");
    }
    if(editingId === delId) resetForm();
    var targetUserId = viewedUserId;
    try{
      await sbDeleteEntry(delId);
    }catch(err){
      showToast("Couldn't delete that entry: " + friendlyError(err), "error");
      return;
    }
    // Once the server has it: the row fades out, then the rows under it
    // close over the gap rather than jumping (2026-11-23).
    var goneRow = logOnScreen() ? logRow(delId) : null;
    var before = goneRow ? positions(logList(), "data-entry-id") : null;
    if(goneRow) await leave([goneRow]);
    applyLocalDelete(delId, targetUserId);
    if(before) slideFrom(logList(), "data-entry-id", before);
    if(!victim){ showToast("Deleted " + what + ".", "success"); return; }
    showToast("Deleted " + what + ".", "success", {
      actionText: "Undo",
      onAction: async function(){
        try{
          var restored = await sbUpsertEntry(targetUserId, victim, null);
          var undoBefore = logOnScreen() ? positions(logList(), "data-entry-id") : null;
          applyLocalUpsert(restored, targetUserId);
          if(undoBefore){
            slideFrom(logList(), "data-entry-id", undoBefore);
            var back = logRow(restored.id);
            enter(back); flash(back);
          }
          showToast("Restored " + fmtDate(victim.date) + ".", "success");
        }catch(err){
          showToast("Couldn't restore that entry: " + friendlyError(err), "error");
        }
      }
    });
  }
  onId("deleteEntryBtn", "click", function(){
    if(editingId) deleteEntryWithUndo(editingId);
  });

  // ---------- Bulk select ----------
  function updateBulkToolbar(){
    document.getElementById("bulkCount").textContent =
      selectedEntryIds.size + " selected";
    document.getElementById("bulkDeleteBtn").disabled = selectedEntryIds.size === 0;
    var allBoxes = document.querySelectorAll("#logBody .row-select");
    var allChecked = allBoxes.length > 0 && Array.from(allBoxes).every(function(b){ return b.checked; });
    document.getElementById("bulkSelectAll").checked = allChecked;
  }

  function setSelectMode(on){
    selectModeActive = on;
    selectedEntryIds.clear();
    var selBtn = document.getElementById("selectModeToggle");
    selBtn.classList.toggle("active", on);
    selBtn.textContent = on ? "Stop Selecting" : "Select Days";
    document.getElementById("bulkToolbar").style.display = on ? "flex" : "none";
    document.getElementById("selectColHead").style.display = on ? "" : "none";
    document.getElementById("bulkSelectAll").checked = false;
    renderLog();
    if(on) updateBulkToolbar();
  }

  onId("selectModeToggle", "click", function(){
    setSelectMode(!selectModeActive);
  });

  // The Log's ⋯ menu (Print Report, Select Days). Moved to the body on first
  // open for the reason .row-menu is: #tabContentCard is overflow:hidden and
  // clips anything positioned inside it.
  var logMoreMenu = document.getElementById("logMoreMenu");
  var logMoreBtn = document.getElementById("logMoreBtn");
  function closeLogMore(returnFocus){
    if(!logMoreMenu || logMoreMenu.hidden) return;
    logMoreMenu.hidden = true;
    logMoreBtn.setAttribute("aria-expanded", "false");
    if(returnFocus) logMoreBtn.focus();
  }
  function openLogMore(){
    if(logMoreMenu.parentNode !== document.body) document.body.appendChild(logMoreMenu);
    logMoreMenu.style.left = "-9999px";
    logMoreMenu.style.top = "0px";
    logMoreMenu.hidden = false;
    positionRowMenu(logMoreMenu, logMoreBtn);
    logMoreBtn.setAttribute("aria-expanded", "true");
    var first = logMoreMenu.querySelector(".row-menu-item:not([hidden])");
    if(first) first.focus();
  }
  if(logMoreMenu && logMoreBtn){
    logMoreBtn.addEventListener("click", function(){
      if(logMoreMenu.hidden) openLogMore(); else closeLogMore(true);
    });
    // Bubbles after the item's own handler, so Print and Select run first.
    logMoreMenu.addEventListener("click", function(ev){
      if(ev.target.closest(".row-menu-item")) closeLogMore();
    });
    document.addEventListener("click", function(ev){
      if(ev.target && ev.target.closest && ev.target.closest("#logMoreMenu, #logMoreBtn")) return;
      closeLogMore();
    });
    document.addEventListener("keydown", function(ev){ if(ev.key === "Escape") closeLogMore(true); });
    window.addEventListener("resize", function(){ closeLogMore(); });
    window.addEventListener("scroll", function(){ closeLogMore(); }, true);
  }
  onId("bulkCancelBtn", "click", function(){
    setSelectMode(false);
  });

  onId("logBody", "change", function(ev){
    var box = ev.target.closest(".row-select");
    if(!box) return;
    var id = box.getAttribute("data-id");
    if(box.checked) selectedEntryIds.add(id); else selectedEntryIds.delete(id);
    updateBulkToolbar();
  });

  onId("bulkSelectAll", "change", function(){
    var checked = this.checked;
    document.querySelectorAll("#logBody .row-select").forEach(function(box){
      box.checked = checked;
      if(checked) selectedEntryIds.add(box.getAttribute("data-id"));
      else selectedEntryIds.delete(box.getAttribute("data-id"));
    });
    updateBulkToolbar();
  });

  onId("bulkDeleteBtn", "click", async function(){
    var ids = Array.from(selectedEntryIds);
    if(!ids.length) return;
    var confirmed = await showConfirm(
      "Delete " + ids.length + " selected entr" + (ids.length===1?"y":"ies") + "? This can't be undone.",
      {title:"Delete selected entries?", danger:true, confirmText:"Delete " + ids.length}
    );
    if(!confirmed) return;

    var btn = this;
    btn.disabled = true;
    btn.textContent = "Deleting " + ids.length + "…";
    beginBulkOperation();
    // One request instead of one per row.
    var delErr = null;
    try{
      var res = await supabase.from("entries").delete().in("id", ids);
      if(res.error) throw res.error;
    }catch(err){ delErr = err; }
    endBulkOperation();
    if(!delErr && logOnScreen()) await leave(ids.map(logRow));
    btn.disabled = false;
    btn.textContent = "Delete Selected";
    if(editingId && ids.indexOf(editingId) !== -1) resetForm();
    setSelectMode(false);
    await loadDataForViewedUser();
    if(delErr) showToast("Couldn't delete those entries: " + friendlyError(delErr), "error");
    else showToast("Deleted " + ids.length + " entr" + (ids.length===1?"y":"ies") + ".", "success");
  });

  // ---------- Quick clock ----------
  function nowTimeStr(){
    var d = new Date();
    return pad2(d.getHours())+":"+pad2(d.getMinutes());
  }
  function updateLiveClock(){
    var d = new Date();
    var h = d.getHours();
    var period = h >= 12 ? t("PM") : t("AM");
    var h12 = h % 12; if(h12 === 0) h12 = 12;
    // Written when it changes, not every second.
    var dateEl = document.getElementById("liveDate"), today = todayStr();
    if(dateEl.getAttribute("data-day") !== today){
      dateEl.setAttribute("data-day", today);
      dateEl.textContent = dayLine(today);
    }
    var stickyTime = document.getElementById("stickyClockTime");
    if(stickyTime) stickyTime.textContent = h12 + ":" + pad2(d.getMinutes()) + " " + period;
    paintLiveShift();
    // Midnight with the app open: today, this month and this year have moved.
    // Asked again each second while somebody is in the middle of something.
    if(drawnDay !== todayStr() && currentUser && dataLoadedAt && appIsIdle()) renderAll();
  }
  // quiet: the caller says it in a toast of its own (the clock-out's, which
  // carries Undo), so this must not raise a second one beside it.
  function showQcNote(msg, success, quiet){
    var el = document.getElementById("qcStatusNote");
    el.textContent = msg;
    el.className = "qc-note" + (success ? " success" : "");
    void el.offsetWidth; // force reflow so back-to-back punches re-trigger the fade
    el.classList.add("pulse");
    // This note lives in the sky, which is only drawn over the Overview, so it
    // is not there on any other tab — while the bottom-nav button and the sticky bar
    // can punch from ALL of them. A punch made from the Log tab wrote the
    // recorded minute into a hidden node and showed nothing at all: no time,
    // no toast, only "Not logged" flipping to "Clocked in" up on the seal. The
    // one fact this app exists to capture, confirmed nowhere — and the surest
    // way to get someone to punch a second time.
    //
    // Measured rather than inferred from the active tab: getClientRects()
    // catches every reason the note is not on screen, including the panel
    // being scrolled, hidden or replaced. The toast is the channel every other
    // outcome in the app already uses, and it carries its own live region, so
    // this also gives the punch a spoken confirmation it never had.
    if(!quiet && !el.getClientRects().length) showToast(msg, success ? "success" : "error");
  }

  // The one-shot "confirmed" beat on the seal, separate from its ambient
  // idle glow — removing the class after the animation ends lets a repeat
  // punch (e.g. clock out shortly after clock in) retrigger it cleanly.
  function pulseSeal(){
    var seal = document.getElementById("todaySeal");
    if(!seal) return;
    seal.classList.remove("punched");
    void seal.offsetWidth;
    seal.classList.add("punched");
  }

  // ---------- The punch, shown ----------
  // The moment a punch is saved, drawn from the control that made it: see
  // ".punch-flood" in the stylesheet for what it is and why. This measures the
  // three numbers the stylesheet cannot -- where the control is, and how far
  // the farthest corner of the stage is from it -- builds the sheet, and takes
  // it away again.
  //
  // Decoration only, and written so it can never be more than that: it runs
  // inside punchClock's try block, after the save, where a throw would land in
  // the catch and tell someone their recorded punch had failed. Hence the
  // try/catch around all of it. It announces nothing either -- the note and the
  // toast are still the spoken confirmation -- so it is aria-hidden.
  var PUNCH_FLOOD_HOLD_MS = 1500;   // out and held; then it starts back
  var PUNCH_FLOOD_MS = 2000;        // the whole of it
  var punchFloodTimers = [];
  function punchControlShown(el){ return !!(el && el.getClientRects().length); }

  // Where a punch was made from, taken as it is pressed and answerable again
  // later. "Later" is the point: the page does not hold still under the flood.
  // The save repaints the Overview, a finished day hides the panel's button
  // altogether, and a card above it can come back a different height -- 41px
  // shorter on a phone, measured, which moved the button 30px while the flood
  // was up and left it draining into empty card.
  // So the origin is kept as the control itself, plus the same spot in the
  // panel or bar that holds it for when the control is gone.
  function punchOrigin(el){
    if(!punchControlShown(el)) return {el: el || null, holder: null, dx: 0, dy: 0, at: null};
    var r = el.getBoundingClientRect();
    var cx = r.left + r.width / 2, cy = r.top + r.height / 2;
    var holder = el.closest(".head-sky, .sticky-clock");
    var hb = holder ? holder.getBoundingClientRect() : null;
    return {el: el, holder: holder, dx: hb ? cx - hb.left : 0, dy: hb ? cy - hb.top : 0, at: [cx, cy]};
  }
  function punchOriginPoint(o){
    if(punchControlShown(o.el)){
      var r = o.el.getBoundingClientRect();
      return [r.left + r.width / 2, r.top + r.height / 2];
    }
    if(punchControlShown(o.holder)){
      var hb = o.holder.getBoundingClientRect();
      return [hb.left + o.dx, hb.top + o.dy];
    }
    return o.at;
  }

  // What waits for the flood to clear (p.after: the Undo after a clock-out). A
  // full-screen flood sits above the messages, so anything said while it is up
  // would spend two of its seconds hidden. It runs when the flood ends, at once
  // when there is no flood or the flood is only inside a panel, and before the
  // next flood replaces this one -- it is never dropped.
  var punchFloodAfter = null;
  function runPunchFloodAfter(){
    var f = punchFloodAfter;
    punchFloodAfter = null;
    if(f){ try{ f(); }catch(e){ /* its own business */ } }
  }

  function playPunchFlood(p){
    runPunchFloodAfter();
    punchFloodAfter = typeof p.after === "function" ? p.after : null;
    try{
      punchFloodTimers.forEach(clearTimeout);
      punchFloodTimers = [];
      var old = document.querySelectorAll(".punch-flood");
      for(var i = 0; i < old.length; i++) old[i].remove();
      if(document.hidden){ holdSky(false); runPunchFloodAfter(); return; }
      if(window.matchMedia && window.matchMedia("(prefers-reduced-motion: reduce)").matches){ holdSky(false); runPunchFloodAfter(); return; }

      var o = p.origin || punchOrigin(null);
      if(!o.at){
        // No control was pressed -- a home-screen shortcut, the reminder's own
        // button. It comes from whichever clock control is on screen.
        var ids = ["bnClockBtn", "qcClockBtn", "qcEditBtn", "stickyClockBtn"];
        for(var j = 0; j < ids.length && !o.at; j++) o = punchOrigin(document.getElementById(ids[j]));
      }
      // On a phone the stage is the screen. Above that it is the panel or bar
      // the control belongs to.
      var phone = !!(window.matchMedia && window.matchMedia("(max-width:760px)").matches);
      var host = (!phone && punchControlShown(o.holder)) ? o.holder : null;
      if(host) runPunchFloodAfter();

      function part(tag, cls, text){
        var n = document.createElement(tag);
        if(cls) n.className = cls;
        if(text) n.textContent = text;
        return n;
      }
      var isOut = p.kind === "out";
      var flood = part("div", "punch-flood " + (isOut ? "is-out" : "is-in") +
                       (host ? (host.classList.contains("sticky-clock") ? " is-bar" : "") : " is-screen"));
      flood.setAttribute("aria-hidden", "true");

      // The centre of the control and the distance from it to the farthest
      // corner of the stage, in the stage's own coordinates. Asked twice: as
      // the flood goes out, and again as it turns back.
      function place(){
        var pt = punchOriginPoint(o);
        var box = host ? host.getBoundingClientRect()
                       : {left:0, top:0, width:window.innerWidth, height:window.innerHeight};
        var x = pt ? pt[0] - box.left : box.width / 2;
        var y = pt ? pt[1] - box.top : box.height / 2;
        var dx = Math.max(x, box.width - x), dy = Math.max(y, box.height - y);
        flood.style.setProperty("--px", x.toFixed(1) + "px");
        flood.style.setProperty("--py", y.toFixed(1) + "px");
        flood.style.setProperty("--pr", (Math.ceil(Math.sqrt(dx * dx + dy * dy)) + 2) + "px");
      }
      place();

      // The three lines carry the panel's own classes as well as the flood's:
      // that is what sets them in the panel's sizes at every breakpoint.
      var fill = part("div", "punch-flood-fill");
      var text = part("div", "punch-flood-text");
      text.appendChild(part("span", "punch-flood-label qc-label", isOut ? "Clocked out" : "Clocked in"));

      // "4:27 PM": the figures rise one after another, the period last.
      var shown = String(formatTime12(p.time)), cut = shown.indexOf(" ");
      var figures = cut === -1 ? shown : shown.slice(0, cut);
      var time = part("span", "punch-flood-time qc-time");
      for(var k = 0; k < figures.length; k++){
        var ch = part("span", "", figures.charAt(k));
        ch.style.setProperty("--i", String(k));
        time.appendChild(ch);
      }
      if(cut !== -1){
        var period = part("span", "punch-flood-period", shown.slice(cut + 1));
        period.style.setProperty("--i", String(figures.length));
        time.appendChild(period);
      }
      text.appendChild(time);

      // One more fact under the time: what the day came to, or the day it is.
      var sub = p.queued ? "Saved on this device"
              : (typeof p.workedMin === "number" ? minutesToHoursStr(p.workedMin) + " worked"
              : dayLine(p.date));
      text.appendChild(part("span", "punch-flood-sub qc-date", sub));

      // In the sky, the three lines stand exactly on the three they replace.
      var lines = host && host.classList.contains("head-sky") ? host.querySelector(".quick-clock-time") : null;
      if(lines){
        var hb = host.getBoundingClientRect(), lb = lines.getBoundingClientRect();
        text.style.position = "absolute";
        text.style.top = (lb.top - hb.top) + "px";
        if(document.documentElement.dir === "rtl") text.style.right = (hb.right - lb.right) + "px";
        else text.style.left = (lb.left - hb.left) + "px";
      }

      var mark = part("span", "punch-flood-mark");
      mark.innerHTML = '<svg viewBox="0 0 24 24" aria-hidden="true"><path pathLength="1" d="' + CLOCK_DONE_PATH + '"/></svg>';
      fill.appendChild(text);
      fill.appendChild(mark);
      flood.appendChild(fill);

      var over = false;
      function finish(){
        if(over) return;
        over = true;
        punchFloodTimers.forEach(clearTimeout);
        punchFloodTimers = [];
        flood.remove();
        // Now the sky can answer: the sun goes on or goes down, and the metro
        // comes in with you or leaves with you.
        holdSky(false);
        train(!isOut);
        // The control it drained back into takes the landing, if it is there.
        if(punchControlShown(o.el)){
          o.el.classList.remove("punch-landed");
          void o.el.offsetWidth;
          o.el.classList.add("punch-landed");
        }
        runPunchFloodAfter();
      }
      flood.addEventListener("animationend", function(e){
        if(e.target === flood && e.animationName === "punchBack") finish();
      });
      flood.addEventListener("click", function(){
        flood.classList.add("is-dismissed");
        punchFloodTimers.push(setTimeout(finish, 220));
      });
      // Back to wherever the control is NOW, which is the reason the way out
      // and the way back are two animations rather than one: the second is
      // started here, after measuring again, so no engine has to re-read a
      // custom property halfway through a keyframe to get it right.
      punchFloodTimers.push(setTimeout(function(){
        if(over) return;
        place();
        flood.classList.add("is-leaving");
      }, PUNCH_FLOOD_HOLD_MS));
      // The guarantee: a sheet over the whole screen must never depend on an
      // animation event to leave.
      punchFloodTimers.push(setTimeout(finish, PUNCH_FLOOD_MS + 200));
      (host || document.body).appendChild(flood);
    }catch(err){ holdSky(false); runPunchFloodAfter(); /* the flourish must never fail the punch */ }
  }

  // ---------- The punch, heard and felt ----------
  // A chime when a punch is saved, and on a phone that allows it a tap under
  // the thumb as the button is pressed and a second one as the punch lands.
  // With the flood above, that is the confirmation in all three senses a
  // screen has -- and the two here still work for someone who asked for less
  // motion and so never sees the flood.
  //
  // Two switches, per device like the palette and for the same reason: a
  // phone in a pocket and a desk in a quiet office are different answers.
  // Both start on. Saved in this browser; the settings blob and its Save
  // button are not involved, so flipping one is instant.
  var PUNCH_FEEDBACK_KEY = "attendance.punchFeedback";
  function readPunchFeedback(){
    var out = {sound: true, haptics: true};
    try{
      var raw = JSON.parse(safeGet(PUNCH_FEEDBACK_KEY) || "null");
      if(raw && raw.sound === false) out.sound = false;
      if(raw && raw.haptics === false) out.haptics = false;
    }catch(e){ /* defaults stand */ }
    return out;
  }
  var punchFeedback = readPunchFeedback();
  // Can this device vibrate for a web page at all? Android can. An iPhone
  // cannot: Safari has never implemented it, and the one workaround -- a
  // hidden native switch toggled for its haptic -- was closed in iOS 26.5.
  function punchHapticsAvailable(){ return typeof navigator.vibrate === "function"; }

  // Browsers only let a page start sound from inside a real press, and only
  // let it vibrate once there has been one. Asking first, where the browser
  // can be asked, keeps a refusal out of the console.
  function inUserGesture(){
    var ua = navigator.userActivation;
    return ua ? !!ua.isActive : true;
  }
  function hadUserGesture(){
    var ua = navigator.userActivation;
    return ua ? !!ua.hasBeenActive : true;
  }

  // ---- Sound ----
  // Synthesised, two notes, under a second: nothing to download, nothing to
  // cache, and it works with no connection. Web Audio rather than an <audio>
  // element on purpose -- on an iPhone the first obeys the silent switch and
  // the second plays straight through it, and a clock-in chime in a meeting
  // is the wrong answer.
  //
  // The context is MADE in the press (primePunchSound) and PLAYED when the
  // save comes back (playPunchSound), because those are different moments and
  // only the first is a user gesture. One context per punch, closed after: a
  // context kept across a trip to the background comes back "interrupted" on
  // iOS and stays silent, where a new one made in a new press does not.
  var punchAudio = null, punchAudioTimer = 0;
  function closePunchAudio(){
    clearTimeout(punchAudioTimer);
    var ctx = punchAudio;
    punchAudio = null;
    try{
      if(ctx && ctx.state !== "closed"){
        var closing = ctx.close();
        if(closing && closing.catch) closing.catch(function(){});
      }
    }catch(e){ /* already gone */ }
  }
  function primePunchSound(){
    try{
      if(!punchFeedback.sound || !inUserGesture()) return;
      var AC = window.AudioContext || window.webkitAudioContext;
      if(!AC) return;
      closePunchAudio();
      var ctx = punchAudio = new AC();
      if(ctx.state === "suspended" && ctx.resume){
        var waking = ctx.resume();
        if(waking && waking.catch) waking.catch(function(){});
      }
      // One silent sample, started inside the gesture: what iOS needs to have
      // heard before it lets this context make a sound later.
      var blip = ctx.createBufferSource();
      blip.buffer = ctx.createBuffer(1, 1, 22050);
      blip.connect(ctx.destination);
      blip.start(0);
      // A press that never becomes a punch -- refused, or a "replace it?"
      // dialog left open -- must not leave the audio device held.
      punchAudioTimer = setTimeout(closePunchAudio, 30000);
    }catch(e){ punchAudio = null; }
  }
  // One partial of one note: a sine with a 12ms attack and a long decay.
  function punchTone(ctx, freq, when, length, peak){
    var osc = ctx.createOscillator(), gain = ctx.createGain();
    osc.type = "sine";
    osc.frequency.setValueAtTime(freq, when);
    gain.gain.setValueAtTime(0.0001, when);
    gain.gain.exponentialRampToValueAtTime(peak, when + 0.012);
    gain.gain.exponentialRampToValueAtTime(0.0001, when + length);
    osc.connect(gain);
    gain.connect(ctx.destination);
    osc.start(when);
    osc.stop(when + length + 0.03);
  }
  // Both end on the same note, C6. Clocking in climbs to it (G5, a fourth
  // below); clocking out comes down to it (E6, a third above) -- arriving and
  // settling. Each note is its fundamental and a quiet octave over it, which
  // is what makes it a chime rather than a beep, and the whole thing peaks
  // near 0.19 of full scale: heard, not announced.
  var PUNCH_NOTES = {"in": [783.99, 1046.50], "out": [1318.51, 1046.50]};
  function playPunchSound(kind){
    try{
      var ctx = punchAudio;
      if(!ctx || ctx.state === "closed" || !punchFeedback.sound) return;
      var notes = PUNCH_NOTES[kind === "out" ? "out" : "in"];
      var start = ctx.currentTime + 0.03;
      notes.forEach(function(freq, i){
        var when = start + i * 0.115, last = i === notes.length - 1;
        punchTone(ctx, freq, when, last ? 0.62 : 0.34, last ? 0.15 : 0.12);
        punchTone(ctx, freq * 2, when, last ? 0.30 : 0.20, last ? 0.035 : 0.028);
      });
      clearTimeout(punchAudioTimer);
      punchAudioTimer = setTimeout(closePunchAudio, 1500);
    }catch(e){ /* a punch is not worth less for being quiet */ }
  }

  // ---- Touch ----
  // A 12ms tick as the button goes down; two beats as the punch lands.
  var PUNCH_BUZZ_PRESS = 12, PUNCH_BUZZ_SAVED = [16, 70, 28];
  function punchBuzz(pattern){
    try{
      if(!punchFeedback.haptics || !punchHapticsAvailable() || !hadUserGesture()) return;
      navigator.vibrate(pattern);
    }catch(e){ /* nothing to feel, nothing lost */ }
  }

  // The press itself, before anything is saved: the sound is made ready, the
  // phone ticks, and the control springs back with a ring going out from it
  // (.punch-pressed in the stylesheet). This is the answer to "did it take my
  // tap?", which the flood cannot give -- it waits for the server.
  function punchPressFeedback(el){
    primePunchSound();
    punchBuzz(PUNCH_BUZZ_PRESS);
    try{
      if(el && el.classList){
        el.classList.remove("punch-pressed");
        void el.offsetWidth;
        el.classList.add("punch-pressed");
      }
    }catch(e){ /* decoration */ }
  }

  // The one call punchClock makes for a punch that was recorded: heard, felt,
  // seen. Each part looks after its own failures; none of them can throw into
  // punchClock's try block and turn a saved punch into a reported error.
  function confirmPunch(p){
    playPunchSound(p.kind);
    punchBuzz(PUNCH_BUZZ_SAVED);
    playPunchFlood(p);
  }

  // The two switches in Settings > Sound & Haptics.
  function refreshPunchFeedbackPanel(){
    var sound = document.getElementById("punchSoundSwitch");
    if(sound) sound.checked = !!punchFeedback.sound;
    var haptics = document.getElementById("punchHapticsSwitch");
    if(haptics) haptics.checked = !!punchFeedback.haptics;
    // No switch for something this device cannot do.
    var canBuzz = punchHapticsAvailable();
    var hapticsGroup = document.getElementById("punchHapticsGroup");
    if(hapticsGroup) hapticsGroup.hidden = !canBuzz;
    // The nav row says what the section holds without opening it.
    setNavDesc("cnavDescFeedback", "Sound " + (punchFeedback.sound ? "on" : "off") +
      (canBuzz ? " · vibration " + (punchFeedback.haptics ? "on" : "off") : ""));
  }
  function setPunchFeedback(key, on){
    punchFeedback[key] = !!on;
    // safeSet swallows a storage failure; the choice still holds for this visit.
    safeSet(PUNCH_FEEDBACK_KEY, JSON.stringify(punchFeedback));
    refreshPunchFeedbackPanel();
  }
  // Wired here rather than beside the palette's controls, which run a few
  // thousand lines earlier: everything these touch is declared in this
  // section, and a `var` is not yet a value above the line that assigns it.
  // Switching on plays what was chosen -- the choice is a press, so the
  // browser allows it, and nobody should have to clock in to find out what
  // they just switched on. That is also the switch's feedback that it took.
  onId("punchSoundSwitch", "change", function(){
    setPunchFeedback("sound", this.checked);
    if(this.checked){ primePunchSound(); playPunchSound("in"); }
  });
  onId("punchHapticsSwitch", "change", function(){
    setPunchFeedback("haptics", this.checked);
    if(this.checked) punchBuzz(PUNCH_BUZZ_SAVED);
  });
  refreshPunchFeedbackPanel();

  // Disabled buttons only stop taps, and punchClock is also reachable
  // programmatically (see the quick-clock dispatch further up). The buttons
  // are the visual affordance; this flag is the actual lock that serialises
  // punches — it also survives loadDataForViewedUser() calling
  // updateViewingBanner(), which re-enables every clock control before the
  // finally block runs.
  var punchInFlight = false;

  // A shift that crosses midnight puts its clock-out on the calendar day AFTER
  // its clock-in. punchClock writes to today, which for a night shift left
  // yesterday open forever and stamped today with a clock-out and no clock-in —
  // a shape computeEntry cannot score and the Log renders as a broken row.
  //
  // The model always supported the shift: computeEntry wraps a negative gross
  // by 24h, and confirmLongShift talks about a shift "finishing the next
  // morning". Manual entry could produce one; this entry point could not. That
  // was the whole defect.
  //
  // Returns the date the clock-out belongs to, or null to abort the punch.
  // The day a clock-out would land on right now, or null when there is nothing
  // open to close. Pure — no confirm, no toast, no write — so the clock
  // controls can ask exactly the question the punch is about to ask, and never
  // offer an action punchClock() would then refuse. resolveOvernightTarget()
  // below is this plus the confirmation; if the two ever disagree, the button
  // is lying about what pressing it will do.
  function openShiftTarget(today, timeNow){
    var todayEntry = entries.find(function(x){ return x.date === today; });
    // A shift that started today is open until it has a clock-out.
    if(todayEntry && todayEntry.clockIn) return todayEntry.clockOut ? null : today;

    var yest = dayBefore(today);
    var prev = entries.find(function(x){
      return x.date === yest && x.clockIn && !x.clockOut &&
             EXCUSED_TYPES.indexOf(x.type) === -1;
    });
    if(!prev) return null;
    // Past the ceiling this is a forgotten punch rather than a night shift, and
    // the reminder banner owns that case — see resolveOvernightTarget's note.
    var elapsed = (24*60 - timeToMinutes(prev.clockIn)) + timeToMinutes(timeNow);
    return elapsed >= LONG_SHIFT_MIN ? null : yest;
  }

  async function resolveOvernightTarget(today, timeNow){
    var todayEntry = entries.find(function(x){ return x.date === today; });
    // Today has a shift of its own open: nothing ambiguous to resolve.
    if(todayEntry && todayEntry.clockIn) return today;

    // Nothing open to close, or yesterday's shift is past the long-shift
    // ceiling: hand back today and let punchClock's own guard decide what to
    // say. Backdating a 20-hour day would turn one missed punch into a wrong
    // record, which is worse than the row it is trying to avoid.
    var yest = openShiftTarget(today, timeNow);
    if(yest === null) return today;
    var prev = entries.find(function(x){ return x.date === yest; });
    var elapsed = (24*60 - timeToMinutes(prev.clockIn)) + timeToMinutes(timeNow);

    var ok = await showConfirm(
      "You clocked in on " + fmtDate(yest) + " at " + formatTime12(prev.clockIn) +
      " and never clocked out. Recording it there makes a " +
      minutesToHoursStr(elapsed) + " shift ending this morning.",
      {title:"Close yesterday's shift?", confirmText:"Yes, Close It", cancelText:"Go Back"}
    );
    if(ok) return yest;
    // Deliberately nothing rather than falling back to today: a clock-out on a
    // day with no clock-in is the exact row this function exists to prevent.
    showToast("Nothing recorded. Open Alerts and use the reminder there to fix " +
              fmtDate(yest) + ", or edit the day directly.", "error");
    return null;
  }

  // ---------- Taking a clock-out back ----------
  // One tap on Clock Out ended the day, and the only way back was the entry
  // form: find the day, empty the clock-out, save. In a test a stray tap at
  // 3h 14m closed the day and moved the month's overtime from +0h 10m to
  // -4h 36m. So the clock-out's message offers Undo, the way a delete does.
  // A clock-in has no Undo: a stray one is fixed by clocking out or by editing
  // the day, and nothing about the month moves until then.
  function offerPunchUndo(msg, undo){
    showToast(msg, "success", {actionText: "Undo", onAction: undo});
  }
  // The day is put back to what it held before the punch -- open, or the
  // clock-out it had before a Replace -- but only while it still holds what
  // the punch wrote. A day changed since (edited, punched again, deleted) is
  // left alone: undoing over that would throw away the newer change.
  async function undoClockOut(saved, previousOut, userId){
    if(!currentUser || currentUser.id !== userId) return;
    if(!isOwnData){
      showToast("Switch back to \"Viewing: Me\" to undo your clock-out.", "error");
      return;
    }
    var cur = entries.find(function(e){ return e.id === saved.id; });
    if(!cur || cur.clockOut !== saved.clockOut){
      showToast("That day has changed since, so there's nothing to undo. Edit the day instead.", "error");
      return;
    }
    if(punchInFlight) return;
    punchInFlight = true;
    try{
      var restored = await sbUpsertEntry(userId,
        {date: cur.date, clockIn: cur.clockIn, clockOut: previousOut, type: cur.type, note: cur.note}, cur.id);
      applyLocalUpsert(restored, userId);
      showToast(previousOut
        ? "Clock-out put back to " + formatTime12(previousOut) + "."
        : "Clock-out undone. You're clocked in since " + formatTime12(cur.clockIn) + ".", "success");
    }catch(err){
      if(err && err.stale) await recoverFromStaleRecord();
      else showToast("Couldn't undo the clock-out: " + friendlyError(err), "error");
    }finally{
      punchInFlight = false;
    }
  }
  // The same for a clock-out still waiting on the device: it leaves the queue
  // (and a clock-out it had replaced there goes back in), and the day on
  // screen returns to what it showed before.
  function undoQueuedClockOut(userId, date, time, priorQueued, previousOut){
    if(!currentUser || currentUser.id !== userId) return;
    var mine = outbox.find(function(q){
      return q.userId === userId && q.date === date && q.field === "clockOut" && q.time === time;
    });
    if(!mine){
      showToast("That clock-out has already uploaded. Edit the day to change it.", "error");
      return;
    }
    outbox = outbox.filter(function(q){ return q !== mine; });
    if(priorQueued) outbox.push(priorQueued);
    persistOutbox();
    if(isOwnData){
      var row = entries.find(function(e){ return e.date === date; });
      if(row){
        row.clockOut = previousOut;
        if(!pendingFor(userId).some(function(q){ return q.date === date; })) delete row.pending;
      }
      dataEpoch++;
      renderAll();
    }
    renderOutbox();
    var row2 = entries.find(function(e){ return e.date === date; });
    showToast(previousOut
      ? "Clock-out put back to " + formatTime12(previousOut) + "."
      : "Clock-out undone." + (row2 && row2.clockIn ? " You're clocked in since " + formatTime12(row2.clockIn) + "." : ""),
      "success");
  }

  async function punchClock(kind, originEl){
    if(punchInFlight) return;
    // Where the punch was made from, taken now: by the time it is saved the
    // control may have been repainted or hidden (a finished day has no button).
    var origin = punchOrigin(originEl);
    if(!isOwnData){
      showToast("Switch back to \"Viewing: Me\" to clock in or out — you can only punch your own clock.", "error");
      return;
    }
    var today = todayStr();
    var timeNow = nowTimeStr();
    var field = kind === "in" ? "clockIn" : "clockOut";

    // Which calendar day this punch belongs to. A clock-in always starts today;
    // a clock-out may be closing a shift that began before midnight.
    var targetDate = today;
    if(kind === "out"){
      targetDate = await resolveOvernightTarget(today, timeNow);
      if(targetDate === null) return;
      // resolveOvernightTarget() returns `today` whenever yesterday has no open
      // shift to close — and that includes the case where nothing is open
      // anywhere, which is the exact row its own comment says it exists to
      // prevent. Its guard only fires when yesterday HAS an open shift; with
      // nothing open at all it falls straight through, and the payload built
      // below is {clockIn:"", clockOut:"17:03"}. That row is permanent, scores
      // workedMin null, reads as "missing" on the calendar, and can only be
      // removed by finding and deleting it by hand.
      //
      // Guarded here rather than by disabling a button, because the buttons are
      // not the only caller: the installed icon's ?action=out shortcut
      // (consumeShortcutAction) and the push notification's "Clock Out" action
      // both reach punchClock directly, with no button in between. A control
      // that cannot offer the action is the right UI; it is not the fix.
      var closing = entries.find(function(x){ return x.date === targetDate; });
      if(!closing || !closing.clockIn){
        // Two different refusals. A shift that is open but past the long-shift
        // ceiling is not "nothing to close" — it is a forgotten punch, it is
        // still sitting there, and the reminder banner is the thing that can
        // actually fix it. Saying "no open shift" about a day that plainly has
        // one sends the reader looking for a bug instead of a button.
        var stale = entries.find(function(x){
          return x.date === dayBefore(today) && x.clockIn && !x.clockOut &&
                 EXCUSED_TYPES.indexOf(x.type) === -1;
        });
        showToast(stale
          ? "Yesterday's shift is still open, and too old to close from here. Open Alerts to fix " + fmtDate(dayBefore(today)) + "."
          : "There's no open shift to close. Clock in first, or add the day by hand from the Log.", "error");
        return;
      }
    }
    var isYesterday = targetDate !== today;
    var existing = entries.find(function(x){ return x.date === targetDate; });

    if(existing && existing[field]){
      if(!(await showConfirm("You already clocked "+kind+" "+(isYesterday ? "on "+fmtDate(targetDate) : "today")+" at "+formatTime12(existing[field])+". Replace it with "+formatTime12(timeNow)+"?", {confirmText:"Replace"}))) return;
    }

    var payload = existing
      ? {date: targetDate, clockIn: existing.clockIn, clockOut: existing.clockOut, type: existing.type, note: existing.note}
      : {date: targetDate, clockIn: "", clockOut: "", type: "regular", note: ""};
    payload[field] = timeNow;

    // Every clock control calls this same function — desktop quick-clock,
    // the sticky mobile bar, and the bottom nav's smart button — so all of
    // them need to be guarded against a double-tap firing overlapping calls,
    // not just the desktop pair.
    var clockBtns = [
      document.getElementById("qcClockBtn"),
      document.getElementById("stickyClockBtn"),
      document.getElementById("bnClockBtn"),
      document.getElementById("firstRunClockBtn")
    ].filter(Boolean);
    // Set only now, after the "replace it?" confirmation has resolved — an
    // open modal must never leave the flag wedged on.
    punchInFlight = true;
    clockBtns.forEach(function(b){ b.disabled = true; });
    var bnClockBtnEl = document.getElementById("bnClockBtn");
    if(bnClockBtnEl) bnClockBtnEl.classList.add("disabled");
    try{
      // navigator.onLine is only trustworthy in the negative: false means there
      // is certainly no route out, true means only that an interface is up (a
      // captive portal reports true). So it is used to skip a request that is
      // guaranteed to fail — a punch should not wait out a fetch timeout — and
      // never to conclude that one will succeed. That case is handled by
      // catching the failure below.
      if(navigator.onLine === false) throw OFFLINE;
      // Drawn from the device copy, with the session still being restored: a
      // request now would wait on that, for as long as it takes. Queued, it
      // is recorded this minute and uploads as soon as the sign-in completes.
      if(deviceCopyShowing && !authSettled) throw OFFLINE;
      var targetUserId = currentUser.id;
      var saved = await sbUpsertEntry(targetUserId, payload, existing ? existing.id : null);
      // Clearing on the way out as well as the way in: a day that has just been
      // closed should not stay on the dismissed list, or re-opening it later
      // (an edit that blanks the clock-out) would come back un-remindable.
      delete dismissedReminders[targetDate];
      persistDismissals();

      if(editingId === (existing && existing.id)){
        document.getElementById(kind === "in" ? "fIn" : "fOut").value = timeNow;
      } else if(!editingId && document.getElementById("fDate").value === targetDate){
        document.getElementById(kind === "in" ? "fIn" : "fOut").value = timeNow;
      }

      holdSky(true);
      applyLocalUpsert(saved, targetUserId);
      pulseSeal();

      var msg = "Clocked " + kind + " at " + formatTime12(timeNow) + " · " + fmtDate(targetDate);
      if(kind === "out"){
        var c = computeEntry(saved);
        if(c.workedMin !== null) msg += " · " + minutesToHoursStr(c.workedMin) + " worked";
      }
      showQcNote(msg, true, kind === "out");
      confirmPunch({kind:kind, origin:origin, time:timeNow, date:targetDate,
                    workedMin: kind === "out" ? c.workedMin : null,
                    after: kind === "out" ? function(){
                      offerPunchUndo(msg, function(){ undoClockOut(saved, existing.clockOut || "", targetUserId); });
                    } : askPushOnce});
    }catch(err){
      if(isNetworkError(err)){
        var priorQueued = outbox.find(function(q){
          return q.userId === currentUser.id && q.date === targetDate && q.field === field;
        }) || null;
        queuePunch(currentUser.id, targetDate, field, timeNow);
        // Shown exactly the way a saved punch is shown, because from the
        // record's point of view it IS one — the time is captured and it is
        // the upload that is outstanding. The banner carries that distinction;
        // making the punch look like it failed would only get it repeated.
        holdSky(true);
        entries = applyOutbox(entries, currentUser.id);
        dataEpoch++;
        renderAll();
        pulseSeal();
        var queuedMsg = "Clocked " + kind + " at " + formatTime12(timeNow) + " · " +
                   fmtDate(targetDate) + " · saved on this device, uploads when you're back online";
        showQcNote(queuedMsg, true, kind === "out");
        var queuedUserId = currentUser.id, previousOut = existing ? existing.clockOut || "" : "";
        confirmPunch({kind:kind, origin:origin, time:timeNow, date:targetDate, queued:true,
                      after: kind === "out" ? function(){
                        offerPunchUndo(queuedMsg, function(){
                          undoQueuedClockOut(queuedUserId, targetDate, timeNow, priorQueued, previousOut);
                        });
                      } : null});
      } else if(err && err.stale){
        // The day already has a row this screen did not know about (a punch
        // from another device, usually). Awaited inside the try, so the clock
        // stays locked until the reload has put the real state on it.
        await recoverFromStaleRecord();
      } else {
        showToast("Couldn't record that: " + friendlyError(err), "error");
      }
    }finally{
      punchInFlight = false;
      clockBtns.forEach(function(b){ b.disabled = false; });
      if(bnClockBtnEl) bnClockBtnEl.classList.remove("disabled");
    }
  }

  // manifest.json's shortcuts array points here (?action=in|out). Stripped
  // from the URL immediately, before punchClock's own confirms can even open
  // — a refresh, or the browser re-delivering the same launch URL, must not
  // replay the punch a second time.
  function consumeShortcutAction(){
    var params = new URLSearchParams(location.search);
    var action = params.get("action");
    // Also reached from a push notification's "Clock Out" action button
    // (see sw.js's notificationclick): the day the reminder was about, which
    // may be today's or an earlier one by the time it is tapped --
    // closeShiftFromNotice() knows the difference.
    if(action === "out-date"){
      var date = params.get("date");
      history.replaceState(null, "", location.pathname + location.hash);
      var entry = date && entries.find(function(e){ return e.date === date; });
      if(entry && entry.clockIn && !entry.clockOut) closeShiftFromNotice(entry);
      return;
    }
    if(action !== "in" && action !== "out") return;
    history.replaceState(null, "", location.pathname + location.hash);
    punchClock(action);
  }


  // The bottom nav has one smart button instead of separate In/Out buttons —
  // it shows whichever action makes sense given today's entry, and simply
  // calls the same punchClock() used everywhere else (including its
  // existing "already clocked in, replace?" confirmation).
  // Signing in and signing out: an arrow going in through a door, then out of
  // it. These were a bare right and left arrow, the same shape mirrored, which
  // says "forward" and "back" -- and a left arrow is how every other app draws
  // Back. Play and stop were tried next and read as a media player. The door
  // is what makes these two different shapes rather than one shape flipped,
  // and it is the mark everyone already knows for "in" and "out".
  var CLOCK_IN_PATH   = 'M15 3h4a2 2 0 0 1 2 2v14a2 2 0 0 1-2 2h-4M10 17l5-5-5-5M15 12H3';
  var CLOCK_OUT_PATH  = 'M9 21H5a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2h4M16 17l5-5-5-5M21 12H9';
  var CLOCK_DONE_PATH = 'M5 13l4 4L19 7';

  // Which of the three states every clock surface is in.
  //
  //   "in"    nothing open; a clock-in starts today
  //   "out"   a shift is open — today's, or last night's still inside the
  //           long-shift ceiling — and a clock-out closes it
  //   "done"  today has both punches; there is no punch left to offer
  //
  // Derived from openShiftTarget(), which is the same function the punch uses
  // to decide where a clock-out lands, so a control can never present an action
  // that punchClock() will turn around and refuse.
  function clockSurfaceState(){
    var today = todayStr();
    var e = entries.find(function(x){ return x.date === today; });
    if(e && e.clockIn && e.clockOut) return "done";
    return openShiftTarget(today, nowTimeStr()) === null ? "in" : "out";
  }

  // What a finished day says instead of offering a button.
  function doneSummary(){
    var e = entries.find(function(x){ return x.date === todayStr(); });
    if(!e || !e.clockOut) return "";
    var worked = "";
    try{
      var c = computeEntry(e);
      if(c.workedMin !== null) worked = " · " + minutesToHoursStr(c.workedMin) + " worked";
    }catch(err){ /* a malformed row must not blank the whole panel */ }
    return "Clocked out " + formatTime12(e.clockOut) + worked;
  }

  // One renderer for all three clock surfaces — the Overview panel, the sticky
  // bar and the bottom-nav button. They previously ran two different models:
  // the nav button knew which action was available, while the other two offered
  // a fixed In/Out pair on every day in every state. Every defect in this area
  // lived in that gap — a "Clock Out Now" that wrote an orphan row, and a
  // finished day still offering to overwrite its own start time.
  function renderClockControls(){
    var state = isOwnData ? clockSurfaceState() : "in";
    var isDone = state === "done", isOut = state === "out";
    var path = isDone ? CLOCK_DONE_PATH : (isOut ? CLOCK_OUT_PATH : CLOCK_IN_PATH);
    var action = isOut ? "out" : "in";
    var unavailable = "Clocking in and out is unavailable while you are viewing someone else's record";

    function paint(btnId, iconId, labelId, label, aria){
      var btn = document.getElementById(btnId);
      if(!btn) return;
      btn.disabled = !isOwnData;
      btn.setAttribute("data-clock-action", isDone ? "edit" : action);
      btn.setAttribute("aria-label", !isOwnData ? unavailable : aria);
      var icon = document.getElementById(iconId);
      if(icon) icon.innerHTML = '<path d="'+path+'"/>';
      var el = document.getElementById(labelId);
      if(el) el.textContent = label;
    }

    // --- Overview panel: the button steps aside entirely on a finished day,
    //     and the report plus an explicit Edit takes its place. ---
    var qcBtn = document.getElementById("qcClockBtn");
    if(qcBtn) qcBtn.hidden = isDone;
    paint("qcClockBtn", "qcClockIcon", "qcClockLabel",
          isOut ? "Clock Out Now" : "Clock In Now", isOut ? "Clock out" : "Clock in");
    var qcEdit = document.getElementById("qcEditBtn");
    if(qcEdit){
      qcEdit.hidden = !(isDone && isOwnData);
      qcEdit.setAttribute("aria-label", "Edit today's entry");
    }
    var qcDone = document.getElementById("qcDoneText");
    if(qcDone){
      qcDone.hidden = !isDone;
      qcDone.textContent = isDone ? doneSummary() : "";
    }

    // --- Sticky bar: no room for a report, so the one button becomes the edit.
    paint("stickyClockBtn", "stickyClockIcon", "stickyClockLabel",
          isDone ? "Done" : (isOut ? "Out" : "In"),
          isDone ? "Today's shift is complete — edit today's entry"
                 : (isOut ? "Clock out" : "Clock in"));

    // --- Bottom nav. ---
    var bn = document.getElementById("bnClockBtn");
    if(bn){
      bn.classList.toggle("clocked-in", isOut);
      bn.classList.toggle("is-done", isDone);
      // The class is what the stylesheet dims and makes pointer-inert; the
      // attribute is what a keyboard and a screen reader obey. With the class
      // alone this stayed focusable, announced as enabled, and ran a handler
      // that returned silently.
      bn.classList.toggle("disabled", !isOwnData);
    }
    paint("bnClockBtn", "bnClockIcon", "bnClockLabel",
          isDone ? "Done" : (isOut ? "Clock Out" : "Clock In"),
          isDone ? "Today's shift is complete — edit today's entry"
                 : (isOut ? "Clock out" : "Clock in"));

    // --- The day-one card's clock (only on screen while that card is). ---
    var fr = document.getElementById("firstRunClockBtn");
    if(fr) fr.classList.toggle("is-out", isOut);
    paint("firstRunClockBtn", "firstRunClockIcon", "firstRunClockLabel",
          isDone ? "Done" : (isOut ? "Clock Out" : "Clock In"),
          isDone ? "Today's shift is complete — edit today's entry"
                 : (isOut ? "Clock out" : "Clock in"));
  }

  // Today's row in the edit dialog — the "done" state's action on every
  // surface. Falls back to a pre-filled new entry if the row has no id yet
  // (a punch still sitting in the outbox).
  function editToday(){
    var e = entries.find(function(x){ return x.date === todayStr(); });
    if(e && e.id) loadEntryIntoForm(e.id);
    else openNewEntryForm(todayStr());
  }

  function clockControlClick(el){
    if(el.disabled || el.classList.contains("disabled")) return;
    var action = el.getAttribute("data-clock-action") || "in";
    if(action === "edit"){ editToday(); return; }
    punchPressFeedback(el);
    punchClock(action, el);
  }

  onId("qcClockBtn", "click", function(){ clockControlClick(this); });
  onId("qcEditBtn", "click", function(){ if(!this.disabled) editToday(); });
  onId("stickyClockBtn", "click", function(){ clockControlClick(this); });
  onId("bnClockBtn", "click", function(){ clockControlClick(this); });
  onId("firstRunClockBtn", "click", function(){ clockControlClick(this); });
  onId("firstRunHandBtn", "click", function(){ entryModalOrigin = this; openNewEntryForm(); });

  // The sticky bar only appears on the Overview, once its main punch card has
  // scrolled out of view.
  var stickyClockEl = document.getElementById("stickyClock");
  var mainQuickClockEl = document.querySelector(".quick-clock");
  mountSky(document.getElementById("headSky"));
  var mainClockCurrentlyVisible = true;
  // Driven purely by whether the clock in the Overview's sky is on
  // screen — the same IntersectionObserver-based mechanism that already
  // covers switching to Log, Trends, or any other tab. Settings used to be
  // an inline card rather than a tab and needed an explicit exception here;
  // now that it's a tab like the others, activating it hides Overview (and
  // the observed panel with it) exactly the same way, so no special case is
  // needed.
  function updateStickyClockVisibility(){
    // The Overview only (owner, 2026-11-23: "No need for the black dock on
    // other than the overview on desktop"). It used to ride along on every
    // tab but Settings and Admin -- a second full-width dark mass beside the
    // rail on Log, Trends, Recap, Shortfall and Team, for an action none of
    // them is about. Now it appears only when the Overview's own clock
    // has scrolled out of view on a short screen, which is what it was first
    // made for. Phones never show it: their bottom bar carries the clock.
    var panel = document.querySelector(".tab-panel.active");
    var onOverview = !!panel && panel.id === "tab-overview";
    var show = !mainClockCurrentlyVisible && isOwnData && onOverview;
    stickyClockEl.classList.toggle("show", show);
    // The bar floats over the bottom of the viewport, and above 1100px the
    // frame no longer scrolls out from under it — so the panel underneath has
    // to leave room at the end of its scroll. Carried on <body> because the
    // bar is a sibling of the shell, not of the panel that has to react.
    document.body.classList.toggle("sticky-clock-up", show);
  }
  if(stickyClockEl && mainQuickClockEl && "IntersectionObserver" in window){
    var stickyObserver = new IntersectionObserver(function(entriesList){
      mainClockCurrentlyVisible = entriesList[0].isIntersecting;
      updateStickyClockVisibility();
    }, {threshold: 0});
    stickyObserver.observe(mainQuickClockEl);
  }

  // ---------- Tabs & filters ----------
  // Fades the tab bar's edges when there's more to scroll to, so a
  // horizontally-scrolling tab list doesn't look like it just... stops.
  function updateTabsScrollHint(){
    var bar = document.getElementById("tabsBar");
    var wrap = bar && bar.closest(".tabs-wrap");
    if(!bar || !wrap) return;
    wrap.classList.toggle("can-scroll-left", bar.scrollLeft > 4);
    wrap.classList.toggle("can-scroll-right", bar.scrollLeft < bar.scrollWidth - bar.clientWidth - 4);
  }
  var tabsBarEl = document.getElementById("tabsBar");
  if(tabsBarEl){
    tabsBarEl.addEventListener("scroll", updateTabsScrollHint);
    window.addEventListener("resize", updateTabsScrollHint);
  }

  // Shows the right filter bar(s) for whichever tab — and, for Trends,
  // whichever period sub-view — is currently active.
  //
  // Except on a first run, where Trends and Shortfall are a single first-run
  // card and this chrome is furniture around it: two sub-tabs that switch
  // between the same nothing, a year and a month select when no month has
  // anything in it, and a Print Report button that would produce a timesheet
  // with no rows on it. The panels themselves hide their own children in CSS;
  // these live in #tabContentCard as siblings, so they are hidden here.
  // Deliberately NOT applied to Log: its filter bar carries the search and the
  // Add Entry button, which is the action its empty state points at.
  function applyFilterBarVisibility(tab, subtab){
    var bare = firstRunActive() && (tab === "trends" || tab === "punctuality");
    document.getElementById("monthFilterWrap").style.display =
      (!bare && tab === "log") ? "flex" : "none";
    document.getElementById("searchFilterWrap").style.display = (tab === "log") ? "flex" : "none";
    // Selecting days only means anything on the Log's own rows.
    document.getElementById("selectModeToggle").hidden = (tab !== "log");
    if(tab !== "log"){
      document.getElementById("advancedFiltersPanel").style.display = "none";
      document.getElementById("advancedFiltersToggle").classList.remove("active");
    }
    document.getElementById("monthlyFilterWrap").style.display =
      (!bare && tab === "trends" && subtab === "monthly") ? "flex" : "none";
    document.getElementById("punctFilterWrap").style.display = (!bare && tab === "punctuality") ? "flex" : "none";
    // Shortfall is the third view of Trends, so the switch stays up on it.
    document.getElementById("trendsSubTabs").style.display =
      (!bare && (tab === "trends" || tab === "punctuality")) ? "flex" : "none";
  }

  function renderSubtab(subtab){
    if(subtab === "yearly") renderYearly();
    if(subtab === "monthly") renderMonthly();
  }

  // Monthly and Yearly are two panels inside the Trends tab. Shortfall is the
  // third button on the same switch but opens its own tab panel
  // (#tab-punctuality), which is what it was before it moved in here -- so
  // everything that already knew how to draw, filter and deep-link Shortfall
  // still does, and only the way in changed.
  document.querySelectorAll(".sub-tab-btn").forEach(function(btn){
    btn.addEventListener("click", function(){
      var subtab = btn.getAttribute("data-subtab");
      if(subtab === "shortfall"){ activateTab("punctuality"); return; }
      document.querySelectorAll(".sub-tab-panel").forEach(function(p){ p.classList.remove("active"); });
      document.getElementById("subtab-"+subtab).classList.add("active");
      // Coming back from Shortfall: activateTab draws the sub-view itself.
      if(!tabIsOpen("trends")){ activateTab("trends"); return; }
      syncSubTabButtons("trends");
      applyFilterBarVisibility("trends", subtab);
      renderSubtab(subtab);
    });
  });

  // Read off the panel, not the button: on Shortfall the lit button is
  // "Shortfall", and the Trends view to come back to is still whichever of the
  // two panels was last open.
  function activeSubtab(){
    var el = document.querySelector(".sub-tab-panel.active");
    return el ? el.id.replace(/^subtab-/, "") : "monthly";
  }
  function syncSubTabButtons(tab){
    var current = tab === "punctuality" ? "shortfall" : activeSubtab();
    document.querySelectorAll(".sub-tab-btn").forEach(function(b){
      var on = b.getAttribute("data-subtab") === current;
      b.classList.toggle("active", on);
      b.setAttribute("aria-pressed", on ? "true" : "false");
    });
  }

  // Distributes the bottom-nav items into left/right zones so spacing stays
  // genuinely even regardless of admin status: an even visible count splits
  // equally; an odd count gives each side ceil(n/2) equal-width slots,
  // padding the shorter side with an invisible spacer of the same width
  // rather than letting its one real item float alone in extra space.
  function layoutBottomNav(){
    var leftEl = document.getElementById("bnSideLeft");
    var rightEl = document.getElementById("bnSideRight");
    if(!leftEl || !rightEl) return;

    document.querySelectorAll("#bottomNav .bn-spacer").forEach(function(s){ s.remove(); });

    // Admin is deliberately absent: it moved to the header, which is on screen
    // on phones too, and leaving it here would push the nav past six slots and
    // knock the centred clock button off balance.
    //
    // Every tab is listed, including Overview, which now leads. That is six
    // slots for an admin and the labels get tight at 320px — but the rail is
    // hidden below 760px and the tab strip with it, so anything dropped here
    // would be unreachable on a phone entirely rather than merely crowded.
    // The same four for everyone. Team used to be appended here for an admin,
    // which made the bar five places with a spacer beside the clock; it is a
    // header button now (#teamBtn), next to Admin and Settings.
    var order = ["overview", "log", "trends", "recap"];

    // Return anything no longer in scope to the hidden pool FIRST. Without this,
    // an admin who demoted themselves kept Team and Admin sitting in the visible
    // nav — the desktop tab bar hid them correctly, but this only ever appended
    // the in-scope items and never removed the others. Tapping one then clicked
    // a hidden tab button and produced an "Only admins can…" error toast, and the
    // stray slots broke the left/right split that keeps the clock centred.
    var pool = document.getElementById("bnItemPool");
    if(pool){
      document.querySelectorAll("#bottomNav .bn-item").forEach(function(el){
        if(order.indexOf(el.getAttribute("data-bn-tab")) === -1) pool.appendChild(el);
      });
    }

    var items = order.map(function(tab){
      return document.querySelector('.bn-item[data-bn-tab="'+tab+'"]');
    }).filter(Boolean);

    var n = items.length;
    var leftCount = Math.ceil(n / 2);

    items.forEach(function(el, i){
      (i < leftCount ? leftEl : rightEl).appendChild(el); // moves the node; listeners survive
    });

    if(n % 2 !== 0){
      var spacer = document.createElement("div");
      spacer.className = "bn-spacer";
      spacer.setAttribute("aria-hidden", "true");
      rightEl.appendChild(spacer);
    }
  }

  // Slides the rail's one accent bar to whichever .rail-item is active,
  // instead of a bar popping in on the new item while the old one just
  // vanishes. Re-run on every tab change, on the role-based show/hide of the
  // Team and Admin items (those shift every row below them), and on resize —
  // the rail collapses to the bottom nav under 760px, so a stale transform
  // computed at a wider width would land the bar in the wrong place if the
  // window is later grown back past that breakpoint without a tab change.
  // The rail only exists above 760px (see .rail's own display:none rule), and
  // this runs on every tab change, every role-visibility change and every
  // resize. Below that width it used to run anyway: read active.offsetParent,
  // which forces a full synchronous layout because the tab switch has just
  // rewritten the DOM, discover the rail is not displayed, and return having
  // done nothing. A phone paid for a whole document reflow, on every tab
  // press, for a control that is not on the screen -- and a phone is what this
  // app is mostly used on. A CPU profile of four tab switches put 42.7% of all
  // samples in `get offsetParent`.
  //
  // matchMedia answers the same question from the CSSOM without touching
  // layout. The list is made once rather than per call, because constructing
  // one repeatedly has its own cost.
  var railMQ = window.matchMedia ? window.matchMedia("(min-width:761px)") : null;
  function positionRailIndicator(){
    if(railMQ && !railMQ.matches) return;
    var bar = document.getElementById("railNavIndicator");
    var nav = document.getElementById("railNav");
    if(!bar || !nav) return;
    var active = nav.querySelector(".rail-item.active");
    // offsetParent is null while the rail itself is display:none (mobile) or
    // before the active item has ever been laid out — bail rather than
    // transform to a meaningless 0,0.
    if(!active || !active.offsetParent){ bar.classList.remove("on"); return; }
    var navTop = nav.getBoundingClientRect().top;
    var itemRect = active.getBoundingClientRect();
    bar.style.height = itemRect.height + "px";
    bar.style.transform = "translateY(" + (itemRect.top - navTop) + "px)";
    bar.classList.add("on");
  }
  window.addEventListener("resize", positionRailIndicator);

  // Tabs whose content is sized to its container rather than to itself. The
  // Calendar's month grid was the one, and went with it (2026-11-22); Recap
  // sits on the page like the Overview and never uses the card at all. The
  // list stays so the rule below has somewhere to say it.
  //
  // Not the two chart tabs, despite the temptation. Their chart-holder is
  // deliberately flex:0 1 auto — a four-point line stretched to fill a tall
  // panel reads as a chart with something missing (see the note on
  // #tab-trends .chart-holder in index.html) — so filling the frame there
  // only moves the empty space from under the card to inside it. Hugging puts
  // the card's edge right below the content, and the canvas takes the rest.
  var CARD_FILLS_FRAME = [];

  // One activation path for every control that can open a panel: the tab strip,
  // the mobile bottom nav, and the header's Admin button — which is not a tab at
  // all, since managing the organisation is not a view of your own attendance.
  // `quiet` switches the panel and every marker of which one is open, and
  // draws nothing: forgetLastPerson() uses it on the way out of an account.
  var TAB_MOTION_ORDER = ["overview", "log", "trends", "punctuality", "recap", "team", "admin", "settings"];
  var TAB_MOTION_SLOT = {punctuality: 2};
  var lastActiveTab = "overview";
  function activateTab(tab, quiet){
    var panel = document.getElementById("tab-" + tab);
    if(!panel) return;

    document.querySelectorAll(".tab-btn").forEach(function(b){
      var on = b.getAttribute("data-tab") === tab;
      b.classList.toggle("active", on);
      // The active tab was previously conveyed by a CSS class alone, so
      // assistive tech could not tell which of the tabs was selected.
      b.setAttribute("aria-selected", on ? "true" : "false");
    });
    // Which way the new panel comes in on a phone (see tabInFwd/tabInBack in
    // index.html): its place in the bottom bar against the one being left.
    // Shortfall shares Trends' place, so switching between those two is not a
    // move along the bar and keeps the plain fade.
    var fromIdx = TAB_MOTION_ORDER.indexOf(lastActiveTab), toIdx = TAB_MOTION_ORDER.indexOf(tab);
    var fromSlot = TAB_MOTION_SLOT[lastActiveTab] || fromIdx, toSlot = TAB_MOTION_SLOT[tab] || toIdx;
    if(lastActiveTab && fromIdx !== -1 && toIdx !== -1 && fromSlot !== toSlot){
      panel.setAttribute("data-enter", toSlot > fromSlot ? "fwd" : "back");
    } else {
      panel.removeAttribute("data-enter");
    }
    lastActiveTab = tab;
    document.querySelectorAll(".tab-panel").forEach(function(p){ p.classList.remove("active"); });
    panel.classList.add("active");

    // The phone header shrinks to the tab's name off Overview (see
    // body.head-compact in index.html). Admin has no tab button to name it.
    //
    // Found by its data-tab, not by an id built from the name: the Team tab's
    // button is #teamTabBtn, not #tabbtn-team, so the id lookup came back
    // empty for that one tab and a phone showed the Team screen under a blank
    // heading -- an <h1> with nothing in it, to a screen reader as well.
    var tabBtn = document.querySelector('.tab-btn[data-tab="' + tab + '"]');
    var tabLabel = tabBtn ? tabBtn.textContent.trim() : (tab === "admin" ? "Admin" : "");
    var tabName = document.getElementById("headTabName");
    if(tabName) tabName.textContent = tabLabel;
    document.body.classList.toggle("head-compact", tab !== "overview");
    // The title is what a browser tab, a history entry and a screen reader's
    // first words on arrival all read. It said "Attendance Ledger" on every
    // screen, so seven places in the app were one indistinguishable entry.
    document.title = (tab !== "overview" && tabLabel ? tabLabel + " · " : "") + APP_TITLE;


    // Admin lives outside the tablist, so its own trigger carries the state.
    var adminBtn = document.getElementById("adminBtn");
    if(adminBtn) adminBtn.setAttribute("aria-current", tab === "admin" ? "page" : "false");
    var teamBtn = document.getElementById("teamBtn");
    if(teamBtn) teamBtn.setAttribute("aria-current", tab === "team" ? "page" : "false");
    // Settings on the phone header is the same kind of destination: on its
    // own tab it shows as the current page rather than as a way to get there.
    var settingsBtn = document.getElementById("settingsBtn");
    if(settingsBtn) settingsBtn.setAttribute("aria-current", tab === "settings" ? "page" : "false");

    // Overview lives outside #tabContentCard so its own cards sit on the
    // canvas rather than nesting inside one big card. That means the card
    // wrapper has to be hidden when Overview is the active tab, or an empty
    // white panel is left standing under it.
    var tabCard = document.getElementById("tabContentCard");
    if(tabCard) tabCard.hidden = (tab === "overview" || tab === "recap");

    // Which panel is active now decides whether the sticky clock belongs on
    // screen, and the IntersectionObserver that normally drives it only fires
    // on scroll.
    updateStickyClockVisibility();

    // Above 1100px the card hugs its content, so a short tab no longer leaves a
    // tall empty rectangle under it. These three are the exception: a chart and
    // a month grid are drawn to whatever height they are given, so their card
    // still takes the whole frame. See #tabContentCard.fill in index.html.
    if(tabCard) tabCard.classList.toggle("fill", CARD_FILLS_FRAME.indexOf(tab) !== -1);

    if(tab === "log") renderLogIfStale();
    syncSubTabButtons(tab);
    applyFilterBarVisibility(tab, activeSubtab());

    if(!quiet){
      if(tab === "overview"){
        renderStats();
        renderPersonCard();
        renderWorkingFormat(true);
        renderComingUp();
      }
      if(tab === "trends") renderSubtab(activeSubtab());
      if(tab === "recap"){ renderRecap(true); markRecapSeen(); }
      if(tab === "punctuality") renderPunctuality();
      if(tab === "team") renderTeam();
      if(tab === "admin") renderAdmin();
      if(tab === "settings") refreshSettingsPanel();
    }

    // Shortfall has no item of its own in either nav: it is inside Trends.
    var navTab = tab === "punctuality" ? "trends" : tab;
    document.querySelectorAll(".bn-item").forEach(function(b){
      b.classList.toggle("active", b.getAttribute("data-bn-tab") === navTab);
    });
    // The rail mirrors the same active state. Admin is not a tab, so it is
    // matched on its action attribute rather than data-rail-tab. aria-current
    // carries the state to assistive tech: the rail is a plain <nav>, not a
    // tablist, and the real tab strip it delegates to is display:none, so the
    // active class alone would be invisible to a screen reader.
    document.querySelectorAll(".rail-item").forEach(function(b){
      var isTab = b.getAttribute("data-rail-tab") === navTab;
      var isAdmin = b.getAttribute("data-rail-action") === "admin" && tab === "admin";
      var on = isTab || isAdmin;
      b.classList.toggle("active", on);
      if(on) b.setAttribute("aria-current", "page");
      else b.removeAttribute("aria-current");
    });
    positionRailIndicator();

    // A tab you come back to opens at the top of its list, not wherever you
    // had scrolled it to on the last visit.
    if(panel) panel.scrollTop = 0;
    if(!quiet) arrive(panel);
  }

  document.querySelectorAll(".tab-btn").forEach(function(btn){
    btn.addEventListener("click", function(){
      activateTab(btn.getAttribute("data-tab"));
    });
  });

  // The rail is the same thin layer over the real controls that the bottom nav
  // is: a tab item clicks its .tab-btn, and Admin — the one destination that
  // isn't a tab — clicks its own existing header button, so its admin guard
  // and scroll behaviour aren't duplicated here.
  document.querySelectorAll(".rail-item").forEach(function(btn){
    btn.addEventListener("click", function(){
      var action = btn.getAttribute("data-rail-action");
      if(action === "admin"){
        document.getElementById("adminBtn").click();
        return;
      }
      if(action === "notifications"){
        document.getElementById("notifBtn").click();
        return;
      }
      var realTab = document.querySelector('.tab-btn[data-tab="'+btn.getAttribute("data-rail-tab")+'"]');
      if(realTab) realTab.click();
      // Beside the rail a tablet's page scrolls as one, heading and all: a new
      // tab starts at its heading, not as far down as the last one was left.
      window.scrollTo(0, 0);
    });
  });

  // Bottom nav items are a thin visual layer over the existing tab-btns —
  // clicking one just clicks the real tab button, so every render/filter/
  // admin rule above applies identically regardless of which control was used.
  document.querySelectorAll(".bn-item").forEach(function(btn){
    btn.addEventListener("click", function(){
      var tab = btn.getAttribute("data-bn-tab");
      var realTab = document.querySelector('.tab-btn[data-tab="'+tab+'"]');
      if(realTab) realTab.click();
      // Scroll to where the tab content actually lives, not the page's
      // absolute top — jumping to the very top just shows the header/hero
      // again, forcing a second manual scroll to see what was tapped for.
      // Instant, not smooth: an animated scroll takes time to settle, and
      // during that time whatever content is scrolling past visibly slides
      // behind the fixed nav. A tab switch should feel immediate.
      // The Overview is the exception: its heading is the sky, and today is
      // written on it. Recap stands on the page rather than in the card.
      // Where the status bar lies over the page, the tab starts below it.
      var target = document.getElementById("tabContentCard");
      if(target && target.hidden) target = document.querySelector(".tab-panel.active");
      if(target && tab !== "overview"){
        var bar = document.querySelector(".status-bar-scrim").offsetHeight;
        var top = target.getBoundingClientRect().top + window.scrollY - 12 - bar;
        window.scrollTo(0, Math.max(0, top));
      } else {
        window.scrollTo(0, 0);
      }
    });
  });

  // Any tab's Period select moves the one sharedPeriod.
  ["logPeriodSelect","punctPeriodSelect"].forEach(function(id){
    onId(id, "change", function(){
      var p = periodFromValue(this.value), dir = periodDir(sharedPeriod, p);
      setPeriod(p.year, p.month);
      stepIn(document.querySelector(".tab-panel.active"), dir);
    });
  });
  // Trends > Monthly picks a year only. All Years clears the month too: a
  // month always carries its own year, so keeping one would snap back to it.
  onId("monthlyYearSelect", "change", function(){
    var dir = periodDir(sharedPeriod, { year: this.value, month: "all" });
    setPeriod(this.value, this.value === "all" ? "all" : sharedPeriod.month);
    stepIn(document.querySelector(".tab-panel.active"), dir);
  });
  // A month stepped to comes in from the side of the arrow pressed
  // (2026-11-23); src/motion.js keeps it to the person's own steps.
  document.querySelectorAll(".period-step").forEach(function(btn){
    btn.addEventListener("click", function(){
      var dir = +btn.getAttribute("data-step");
      stepPeriod(dir);
      stepIn(document.querySelector(".tab-panel.active"), dir);
    });
  });
  // Which way a period change goes: later is forward, earlier back, and a
  // change to or from "all" has no side to it.
  function periodDir(from, to){
    var a = from.month !== "all" ? from.month : from.year, b = to.month !== "all" ? to.month : to.year;
    if(a === "all" || b === "all" || a === b) return 0;
    return b > a ? 1 : -1;
  }

  // Search bar: re-filter the log as the person types or narrows the range.
  ["searchInput","typeFilterSelect","fromDate","toDate"].forEach(function(id){
    var el = document.getElementById(id);
    el.addEventListener(id === "searchInput" ? "input" : "change", function(){
      // Back to the first chunk: this is a different list now.
      logScrollLimit = LOG_SCROLL_CHUNK;
      renderLog();
      updateAdvancedFilterBadge();
    });
  });

  function updateAdvancedFilterBadge(){
    var count = 0;
    if(document.getElementById("typeFilterSelect").value !== "all") count++;
    if(document.getElementById("fromDate").value) count++;
    if(document.getElementById("toDate").value) count++;
    var badge = document.getElementById("advancedFilterBadge");
    badge.textContent = count;
    badge.style.display = count ? "inline-flex" : "none";
  }

  onId("advancedFiltersToggle", "click", function(){
    var panel = document.getElementById("advancedFiltersPanel");
    var opening = panel.style.display === "none";
    panel.style.display = opening ? "flex" : "none";
    this.classList.toggle("active", opening);
  });

  onId("clearFiltersBtn", "click", function(){
    document.getElementById("searchInput").value = "";
    document.getElementById("typeFilterSelect").value = "all";
    document.getElementById("fromDate").value = "";
    document.getElementById("toDate").value = "";
    updateAdvancedFilterBadge();
    setPeriod("all", "all");
  });

  // ---------- Export / import ----------
  function download(filename, content, mime){
    var blob = new Blob([content], {type:mime});
    var url = URL.createObjectURL(blob);
    var a = document.createElement("a");
    a.href = url; a.download = filename;
    document.body.appendChild(a); a.click();
    document.body.removeChild(a);
    URL.revokeObjectURL(url);
  }

  function exportJson(){
    download("attendance-backup-"+todayStr()+".json",
      JSON.stringify({version:3, settings:settings, entries:entries}, null, 2), "application/json");
  }
  onId("exportJsonBtn", "click", exportJson);

  onId("exportCsvBtn", "click", function(){
    var rows = [["Date","Day","Clock In","Clock Out","Worked (h)","Target (h)","Diff (h)","Late (min)","Early (min)","Type","Note"]];
    entries.slice().sort(function(a,b){ return a.date.localeCompare(b.date); }).forEach(function(e){
      var c = computeEntry(e);
      rows.push([
        e.date, DAY_NAMES[dateFromStr(e.date).getDay()],
        formatTime12(e.clockIn), formatTime12(e.clockOut),
        c.workedMin !== null ? (c.workedMin/60).toFixed(2) : "",
        (c.targetMin/60).toFixed(2),
        c.diffMin !== null ? (c.diffMin/60).toFixed(2) : "",
        c.lateMin || "", c.earlyMin || "",
        typeLabel(e.type), e.note || ""
      ]);
    });
    // Type and Note are the two columns of words, and Note is whatever someone
    // typed. A spreadsheet runs a cell that starts with = + - or @ as a
    // formula, and this file is opened by more people than wrote it: an
    // administrator exporting a teammate's record opens that teammate's notes.
    // csvCell() defuses those, as the activity-log export already did. The
    // figures stay bare on purpose -- "-0.45" has to remain a number, and
    // quoting it into text would break every sum drawn over the column.
    var TEXT_COLS = [rows[0].indexOf("Type"), rows[0].indexOf("Note")];
    var csv = rows.map(function(r, ri){
      return r.map(function(v, ci){
        if(ri > 0 && TEXT_COLS.indexOf(ci) !== -1) return csvCell(v);
        v = String(v == null ? "" : v);
        return /[",\r\n]/.test(v) ? '"'+v.replace(/"/g,'""')+'"' : v;
      }).join(",");
    }).join("\r\n");
    download("attendance-export-"+todayStr()+".csv", CSV_BOM + csv, "text/csv;charset=utf-8");
  });

  // A blank starter file with only the columns importCsvText() actually
  // reads (Date, Clock In, Clock Out, Type, Note) — Export CSV's own file
  // carries several read-only computed columns (Worked, Target, Diff…) that
  // would just confuse someone building a file to import. The example rows
  // double as documentation for the Type column's short codes, since a
  // spreadsheet opens straight into them.
  onId("csvTemplateBtn", "click", function(){
    var base = dateFromStr(todayStr());
    function day(offset){ var d = new Date(base); d.setDate(d.getDate()+offset); return dateToStr(d); }
    var rows = [
      ["Date","Clock In","Clock Out","Type","Note"],
      [day(1), "08:00", "16:00", "Regular", ""],
      [day(2), "", "", "s", "Type code 's' = Sick Leave"],
      [day(3), "", "", "h", "Type code 'h' = Public Holiday"],
      [day(4), "08:00", "12:00", "hd", "Type code 'hd' = Half Day Leave"],
      [day(5), "", "", "l", "Type code 'l' = Annual Leave"],
      [day(8), "08:00", "16:00", "Remotely", "Full words work too, e.g. Remotely"]
    ];
    var csv = rows.map(function(r){ return r.map(csvCell).join(","); }).join("\r\n");
    download("attendance-import-template.csv", CSV_BOM + csv, "text/csv;charset=utf-8");
    showToast("Template downloaded. Type accepts a full word or short code: s/h/hd/l.", "success");
  });

  // ---------- CSV import ----------
  // Splits CSV text into rows of cells, honouring quoted fields, escaped
  // double-quotes, embedded newlines, and CRLF line endings.
  function parseCsv(text){
    var rows = [], row = [], cell = "", inQuotes = false;
    text = text.replace(/^\uFEFF/, ""); // strip BOM Excel likes to add
    for(var i=0;i<text.length;i++){
      var ch = text[i];
      if(inQuotes){
        if(ch === '"'){
          if(text[i+1] === '"'){ cell += '"'; i++; }
          else inQuotes = false;
        } else cell += ch;
      } else if(ch === '"'){
        inQuotes = true;
      } else if(ch === ","){
        row.push(cell); cell = "";
      } else if(ch === "\n" || ch === "\r"){
        if(ch === "\r" && text[i+1] === "\n") i++;
        row.push(cell); cell = "";
        rows.push(row); row = [];
      } else cell += ch;
    }
    if(cell.length || row.length){ row.push(cell); rows.push(row); }
    // Drop rows that are entirely blank
    return rows.filter(function(r){ return r.some(function(v){ return String(v).trim() !== ""; }); });
  }

  // Real days in a given month, leap years included — new Date(y,mo,0) rolls
  // back to the last day of the *previous* month index, i.e. month mo (1-12).
  function daysInMonth(y, mo){ return new Date(y, mo, 0).getDate(); }

  // Accepts "2026-08-09", "9/8/2026", "Aug 9, 2026" etc. Returns "YYYY-MM-DD" or "".
  // dayFirst decides D/M vs M/D when both numbers could be a month.
  function parseDateCell(v, dayFirst){
    v = String(v || "").trim();
    if(!v) return "";
    var iso = v.match(/^(\d{4})-(\d{1,2})-(\d{1,2})$/);
    if(iso){
      var y=+iso[1], mo=+iso[2], da=+iso[3];
      if(mo<1||mo>12||da<1||da>daysInMonth(y,mo)) return "";
      return y+"-"+pad2(mo)+"-"+pad2(da);
    }
    var slash = v.match(/^(\d{1,2})[\/.](\d{1,2})[\/.](\d{4})$/);
    if(slash){
      var a=+slash[1], b=+slash[2], yr=+slash[3], month, day;
      if(a > 12){ day=a; month=b; }        // first can't be a month
      else if(b > 12){ month=a; day=b; }   // second can't be a month
      else if(dayFirst){ day=a; month=b; } // genuinely ambiguous
      else { month=a; day=b; }
      if(month<1||month>12||day<1||day>daysInMonth(yr,month)) return "";
      return yr+"-"+pad2(month)+"-"+pad2(day);
    }
    var d = new Date(v);
    if(!isNaN(d.getTime())) return dateToStr(d);
    return "";
  }

  // True when a slash/dotted date could read either as D/M or M/D.
  function isAmbiguousDate(v){
    var m = String(v || "").trim().match(/^(\d{1,2})[\/.](\d{1,2})[\/.]\d{4}$/);
    return !!m && +m[1] <= 12 && +m[2] <= 12 && +m[1] !== +m[2];
  }

  // Accepts "8:00 AM", "08:00", "8:00am", "16:00", "4 PM", "3:00:00 PM",
  // "8.00 AM" (period separator), "0800"/"800" (compact, no separator),
  // "16" (bare hour), and Excel's raw day-fraction decimals if a time cell
  // wasn't formatted before export. Returns "HH:MM" or "".
  function parseTimeCell(v){
    v = String(v || "").trim();
    if(!v || v === "—" || v === "-") return "";

    if(/^0?\.\d+$/.test(v)){
      var totalMin = Math.round(parseFloat(v) * 24 * 60);
      if(totalMin >= 0 && totalMin < 24*60) return pad2(Math.floor(totalMin/60))+":"+pad2(totalMin%60);
      return "";
    }

    // 12-hour with AM/PM. Colon or period as the minute separator; seconds
    // (colon- or period-separated) are optional and ignored.
    var m = v.match(/^(\d{1,2})(?:[:.](\d{2}))?(?:[:.]\d{2})?\s*([AaPp])\.?[Mm]\.?$/);
    if(m){
      var rawH = +m[1], mins = m[2] || "00";
      if(rawH < 1 || rawH > 12 || +mins > 59) return "";
      var h = rawH % 12;
      if(m[3].toLowerCase() === "p") h += 12;
      return pad2(h)+":"+mins;
    }

    // 24-hour, colon or period as separator, seconds optional and ignored.
    m = v.match(/^(\d{1,2})[:.](\d{2})(?:[:.]\d{2})?$/);
    if(m){
      var hh = +m[1];
      if(hh > 23 || +m[2] > 59) return "";
      return pad2(hh)+":"+m[2];
    }

    // Compact 24-hour with no separator at all: "800", "0800", "1630".
    m = v.match(/^(\d{3,4})$/);
    if(m){
      var digits = m[1];
      var hh2 = digits.length === 3 ? +digits.slice(0,1) : +digits.slice(0,2);
      var mm2 = digits.length === 3 ? digits.slice(1) : digits.slice(2);
      if(hh2 > 23 || +mm2 > 59) return "";
      return pad2(hh2)+":"+mm2;
    }

    // Bare hour only, 24-hour, no separator or AM/PM suffix: "8", "16".
    m = v.match(/^(\d{1,2})$/);
    if(m){
      var hh3 = +m[1];
      if(hh3 > 23) return "";
      return pad2(hh3)+":00";
    }

    return "";
  }

  // Maps a label like "Annual Leave", "Remotely", "sick" back to its internal
  // key. The old names for the remote type ("Work From Home", "WFH") still
  // map, so a file exported before the rename imports the same way.
  // Single/two-letter shorthand a spreadsheet or another system's export
  // might use instead of a full word. Checked as an exact match only — "s"
  // and "h" are too short to safely guess from a substring the way "sick" or
  // "holiday" can below.
  var TYPE_SHORTHAND = {s:"sick", h:"holiday", hd:"halfleave", l:"leave"};
  function parseTypeCell(v){
    v = String(v || "").trim().toLowerCase();
    if(!v) return "regular";
    if(TYPE_LABELS[v]) return v;
    var found = Object.keys(TYPE_LABELS).find(function(k){
      return TYPE_LABELS[k].toLowerCase() === v;
    });
    if(found) return found;
    if(TYPE_SHORTHAND[v]) return TYPE_SHORTHAND[v];
    if(v.indexOf("remote") !== -1 || v.indexOf("home") !== -1 || v === "wfh") return "wfh";
    if(v.indexOf("half") !== -1) return "halfleave";
    if(v.indexOf("annual") !== -1 || v === "leave" || v.indexOf("vacation") !== -1) return "leave";
    if(v.indexOf("sick") !== -1) return "sick";
    if(v.indexOf("trip") !== -1 || v.indexOf("business") !== -1) return "trip";
    if(v.indexOf("training") !== -1 || v.indexOf("course") !== -1) return "training";
    if(v.indexOf("holiday") !== -1) return "holiday";
    return "regular";
  }

  // Finds a column index by trying each candidate name against the header row.
  function findCol(headers, candidates){
    for(var i=0;i<candidates.length;i++){
      var idx = headers.indexOf(candidates[i]);
      if(idx !== -1) return idx;
    }
    return -1;
  }

  async function importCsvText(text){
    if(!isOwnData){
      showToast("Switch back to \"Viewing: Me\" before importing — you can only import into your own attendance.", "error");
      return;
    }
    var rows = parseCsv(text);
    if(rows.length < 2){
      showToast("That file has no data rows. Expected a header row plus at least one day.", "error");
      return;
    }

    var headers = rows[0].map(function(h){ return String(h).trim().toLowerCase(); });
    var cDate  = findCol(headers, ["date","day date","work date"]);
    var cIn    = findCol(headers, ["clock in","in","start","time in","start time"]);
    var cOut   = findCol(headers, ["clock out","out","end","time out","end time"]);
    var cType  = findCol(headers, ["type","day type","category"]);
    var cNote  = findCol(headers, ["note","notes","comment","comments","remarks"]);

    if(cDate === -1){
      showToast("Couldn't find a Date column. The header row needs a column named \"Date\" — the easiest fix is to export a CSV from this page first and match its columns.", "error");
      return;
    }

    // Resolve D/M vs M/D once, up front, instead of guessing per row.
    var dayFirst = false;
    var sample = null;
    for(var s=1;s<rows.length;s++){
      var raw = cDate < rows[s].length ? rows[s][cDate] : "";
      if(isAmbiguousDate(raw)){ sample = String(raw).trim(); break; }
    }
    if(sample){
      var parts = sample.split(/[\/.]/);
      dayFirst = await showConfirm(
        "This file has dates like \"" + sample + "\" that could be read two ways. Pick the order it's actually in.",
        {
          title: "Which date order is this?",
          confirmText: (+parts[0]) + "/" + (+parts[1]) + " = Day/Month",
          cancelText: (+parts[0]) + "/" + (+parts[1]) + " = Month/Day"
        }
      );
    }

    // A count alone ("3 rows skipped") leaves a 200-row spreadsheet as a hunt
    // for which three. Naming the sheet row number and the raw value that
    // wouldn't parse turns that into something the person can go fix
    // directly, at the cost of remembering only the first few.
    var SKIP_SAMPLE_LIMIT = 5;
    var parsed = [], skipped = 0, skipSamples = [];
    var seen = {};
    for(var r=1;r<rows.length;r++){
      var row = rows[r];
      var cell = function(i){ return i !== -1 && i < row.length ? row[i] : ""; };
      var rawDate = cell(cDate);
      var date = parseDateCell(rawDate, dayFirst);
      if(!date){
        skipped++;
        if(skipSamples.length < SKIP_SAMPLE_LIMIT){
          var shownVal = String(rawDate || "").trim();
          skipSamples.push("row " + (r+1) + (shownVal ? " (\"" + shownVal + "\")" : " (blank)"));
        }
        continue;
      }

      var rec = {
        date: date,
        clockIn: parseTimeCell(cell(cIn)),
        clockOut: parseTimeCell(cell(cOut)),
        type: parseTypeCell(cell(cType)),
        // The apostrophe csvCell() puts in front of a note that would otherwise
        // run as a formula comes off again here, so exporting a record and
        // importing the file back does not leave the mark in the note.
        note: String(cell(cNote) || "").trim().replace(/^'(?=[=+\-@\t\r])/, "")
      };
      // A later row for the same date wins, matching the "last write" rule elsewhere.
      if(seen[date] !== undefined) parsed[seen[date]] = rec;
      else { seen[date] = parsed.length; parsed.push(rec); }
    }

    if(!parsed.length){
      showToast("No rows had a readable date, so nothing was imported. Dates should look like 2026-08-09 or 09/08/2026.", "error");
      return;
    }

    var replacing = parsed.filter(function(p){
      return entries.some(function(e){ return e.date === p.date; });
    }).length;

    // Shared by the pre-import confirm and the post-import toast so the two
    // never drift into naming a different set of rows.
    function skipSummary(){
      if(!skipped) return "";
      var extra = skipped - skipSamples.length;
      return skipped + " row" + (skipped===1?"":"s") + " skipped (no readable date): " +
        skipSamples.join(", ") + (extra > 0 ? ", +" + extra + " more" : "") + ".";
    }

    var msg = "Found " + parsed.length + " day" + (parsed.length===1?"":"s") + " to import.";
    if(replacing) msg += "\n" + replacing + " will replace a day you've already logged.";
    if(skipped) msg += "\n" + skipSummary();
    msg += "\n\nImport now?";
    if(!(await showConfirm(msg, {confirmText:"Import"}))) return;

    // Progress is shown in a toast, not in #qcStatusNote — that note lives in the
    // New Entry card at the top of the page while the Import buttons are in the
    // footer, so importing from the footer produced no visible feedback at all
    // for the entire run.
    showToast("Importing " + parsed.length + " day" + (parsed.length===1?"":"s") + "…", "info");
    beginBulkOperation();
    var imported = 0, bulkErr = null;
    try{
      imported = (await sbBulkUpsertEntries(parsed.map(function(rec2){
        return entryToRow(rec2, currentUser.id);
      }))).length;
      parsed.forEach(function(rec2){ delete dismissedReminders[rec2.date]; });
      persistDismissals();
    }catch(err){ bulkErr = err; }
    endBulkOperation();

    await loadDataForViewedUser();
    if(bulkErr){
      showToast("Import failed: " + friendlyError(bulkErr) + " No days were changed.", "error");
    } else {
      showToast("Imported " + imported + " day" + (imported===1?"":"s") + " from CSV." +
        (skipped ? " " + skipSummary() : ""), "success");
    }
  }

  onId("importCsvBtn", "click", function(){
    document.getElementById("importCsvFile").click();
  });
  // Ten years of weekdays is about 150KB as a CSV and 400KB as a backup. A
  // file far past that is the wrong file, and reading it would freeze the tab
  // on the way to finding that out.
  var IMPORT_MAX_BYTES = 5 * 1024 * 1024;
  function importTooLarge(file, input){
    if(file.size <= IMPORT_MAX_BYTES) return false;
    showToast("That file is too large to be an attendance export (the limit is 5 MB). Check you picked the right one.", "error");
    input.value = "";
    return true;
  }

  onId("importCsvFile", "change", function(ev){
    var file = ev.target.files[0];
    if(!file) return;
    if(importTooLarge(file, ev.target)) return;
    var reader = new FileReader();
    reader.onload = function(){
      try{ importCsvText(String(reader.result)); }
      catch(err){ showToast("Couldn't read that file. Make sure it's a plain .csv file.", "error"); }
      ev.target.value = "";
    };
    reader.onerror = function(){
      showToast("Couldn't open that file.", "error");
      ev.target.value = "";
    };
    reader.readAsText(file);
  });

  onId("importBtn", "click", function(){
    document.getElementById("importFile").click();
  });
  onId("importFile", "change", function(ev){
    var file = ev.target.files[0];
    if(!file) return;
    if(!isOwnData){
      showToast("Switch back to \"Viewing: Me\" before importing — you can only import into your own attendance.", "error");
      ev.target.value = "";
      return;
    }
    if(importTooLarge(file, ev.target)) return;
    var reader = new FileReader();
    reader.onload = async function(){
      try{
        var data = JSON.parse(reader.result);
        // v1/v2 backups were a bare array or {entries}; v3 also carries settings.
        var incoming = Array.isArray(data) ? data : data.entries;
        if(!Array.isArray(incoming)) throw new Error("bad format");

        var proceed = await showConfirm(
          "Import "+incoming.length+" entries? Days already logged will be replaced by the imported version.",
          {confirmText:"Import"}
        );
        if(!proceed){
          document.getElementById("importFile").value = "";
          return;
        }

        var applySettings = false;
        if(isAdmin && !Array.isArray(data) && data.settings){
          applySettings = await showConfirm("This backup includes schedule settings. Use them too?", {confirmText:"Use Them"});
        }

        // Every incoming record goes through the same parsers the CSV path uses.
        // Previously the JSON path wrote raw objects straight to the database
        // with no date, time, type or length validation, so a hand-edited or
        // third-party backup could permanently corrupt those days — an unknown
        // `type` renders as the literal text "undefined" everywhere it appears.
        var REJECT_SAMPLE_LIMIT = 5;
        var clean = [], rejected = 0, rejectSamples = [];
        var seenDates = {};
        incoming.forEach(function(imp, idx){
          if(!imp || typeof imp !== "object"){
            rejected++;
            if(rejectSamples.length < REJECT_SAMPLE_LIMIT) rejectSamples.push("entry " + (idx+1) + " (not an object)");
            return;
          }
          var d = parseDateCell(imp.date, false);
          if(!d){
            rejected++;
            if(rejectSamples.length < REJECT_SAMPLE_LIMIT){
              var shownDate = imp.date == null ? "no date field" : "\"" + String(imp.date) + "\"";
              rejectSamples.push("entry " + (idx+1) + " (" + shownDate + ")");
            }
            return;
          }
          var rec = {
            date: d,
            clockIn: parseTimeCell(imp.clockIn || imp.clock_in),
            clockOut: parseTimeCell(imp.clockOut || imp.clock_out),
            type: parseTypeCell(imp.type),
            note: String(imp.note == null ? "" : imp.note).slice(0, 500)
          };
          if(seenDates[d] !== undefined) clean[seenDates[d]] = rec;
          else { seenDates[d] = clean.length; clean.push(rec); }
        });

        if(!clean.length){
          showToast("None of those entries had a readable date, so nothing was imported.", "error");
          document.getElementById("importFile").value = "";
          return;
        }

        showToast("Importing " + clean.length + " entr" + (clean.length===1?"y":"ies") + "…", "info");
        beginBulkOperation();
        var done = 0, jsonErr = null;
        try{
          done = (await sbBulkUpsertEntries(clean.map(function(r){ return entryToRow(r, currentUser.id); }))).length;
          clean.forEach(function(r){ delete dismissedReminders[r.date]; });
          persistDismissals();
          if(applySettings){
            await sbSaveSettings(viewedUserId, normalizeSettings(data.settings));
          }
        }catch(err){ jsonErr = err; }
        endBulkOperation();

        await loadDataForViewedUser();
        if(jsonErr){
          showToast("Import failed: " + friendlyError(jsonErr), "error");
        } else {
          var rejectExtra = rejected - rejectSamples.length;
          showToast("Imported " + done + " entr" + (done===1?"y":"ies") + "." +
            (rejected ? " " + rejected + " skipped (unreadable): " + rejectSamples.join(", ") +
              (rejectExtra > 0 ? ", +" + rejectExtra + " more" : "") + "." : ""), "success");
        }
      }catch(err){
        showToast("Couldn't read that file. Choose a JSON backup exported from this page.", "error");
      }
      document.getElementById("importFile").value = "";
    };
    reader.readAsText(file);
  });

  onId("clearAllBtn", "click", async function(){
    if(!isOwnData){
      showToast("You can only clear your own attendance data from here.", "error");
      return;
    }
    var step1 = await showConfirm(
      "This permanently deletes every attendance entry in your account. Export a backup first if you want to keep them.",
      {title:"Clear all attendance data?", danger:true, confirmText:"Continue"}
    );
    if(!step1) return;
    var step2 = await showConfirm(
      "Delete all "+entries.length+" entries? This can't be undone.",
      {title:"Last check", danger:true, confirmText:"Delete Everything"}
    );
    if(!step2) return;
    try{
      await sbDeleteAllEntries(currentUser.id);
      dismissedReminders = {};
      persistDismissals();
      resetForm();
      await loadDataForViewedUser();
      showToast("All attendance entries have been deleted.", "success");
    }catch(err){
      showToast("Couldn't clear your entries: " + friendlyError(err), "error");
    }
  });

  // ---------- Password reveal ----------
  // Every password field in the app, wired once. The alternative is the same
  // markup five times and a sixth field arriving without it.
  //
  // Toggling .type is what actually reveals the text; it is done on the live
  // element rather than by swapping inputs so the value, the autocomplete
  // hint and any password manager attached to the field all survive it.
  (function initPasswordReveal(){
    var EYE = '<svg width="17" height="17" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round" stroke-linejoin="round"><path d="M2 12s3.6-6.5 10-6.5S22 12 22 12s-3.6 6.5-10 6.5S2 12 2 12z"/><circle cx="12" cy="12" r="2.6"/></svg>';
    var EYE_OFF = '<svg width="17" height="17" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round" stroke-linejoin="round"><path d="M4 4l16 16"/><path d="M9.9 5.7A9.6 9.6 0 0 1 12 5.5c6.4 0 10 6.5 10 6.5a17 17 0 0 1-3.3 4M6.5 7.8A16.6 16.6 0 0 0 2 12s3.6 6.5 10 6.5a9.8 9.8 0 0 0 3.7-.7"/><path d="M9.8 9.9a2.6 2.6 0 0 0 3.5 3.6"/></svg>';
    Array.prototype.forEach.call(document.querySelectorAll('input[type="password"]'), function(input){
      if(!input.parentElement || input.parentElement.classList.contains("pw-wrap")) return;
      var wrap = document.createElement("span");
      wrap.className = "pw-wrap";
      input.parentElement.insertBefore(wrap, input);
      wrap.appendChild(input);

      var btn = document.createElement("button");
      btn.type = "button";                 // never submits the form it sits in
      btn.className = "pw-reveal";
      btn.innerHTML = EYE;
      btn.setAttribute("aria-label", "Show password");
      btn.setAttribute("aria-pressed", "false");
      wrap.appendChild(btn);

      btn.addEventListener("click", function(){
        var shown = input.type === "text";
        input.type = shown ? "password" : "text";
        btn.innerHTML = shown ? EYE : EYE_OFF;
        btn.setAttribute("aria-label", shown ? "Show password" : "Hide password");
        btn.setAttribute("aria-pressed", shown ? "false" : "true");
        // Keep the caret where it was: switching type moves it to the end,
        // which mid-word is the kind of small wrongness that gets blamed on
        // the keyboard.
        var pos = input.value.length;
        try{ input.setSelectionRange(pos, pos); }catch(e){}
        input.focus();
      });
    });
  })();

  // ---------- Auth screen ----------
  // Whether "Create an account" belongs on the sign-in screen is a fact the
  // signed-out visitor has to be able to read, and applyAppSettings() cannot
  // tell them: it runs off loadAppSettings(), which needs a session, by which
  // point this screen is gone. So the Admin section titled "Announcement &
  // Sign-Up -- the banner everyone sees, and who may register" had no effect
  // on the screen it names. A stranger filled in the whole form and was
  // refused by the database trigger at the end of it.
  //
  // public_app_flags() is a SECURITY DEFINER read granted to anon, added in
  // 20260813205003 for exactly this, returning nothing but allow_registration.
  // It had never been called. Failure leaves the button as it is: the trigger
  // is still the thing that actually enforces this, and hiding the button on a
  // network error would be guessing in the more confusing direction.
  var registrationOpen = null;   // null = not yet known
  async function refreshRegistrationVisibility(){
    var btn = document.getElementById("showRegisterBtn");
    if(!btn || !supabaseConfigured) return;
    try{
      var res = await supabase.rpc("public_app_flags");
      if(res.error) throw res.error;
      registrationOpen = !(res.data && res.data.allow_registration === false);
    }catch(err){
      return;
    }
    btn.style.display = registrationOpen ? "" : "none";
    // Back out of the register form only if that is actually what is open.
    //
    // This called showSignInForm() unconditionally, which also hides the
    // reset-password form -- and this function is async and runs at boot, so
    // it raced the PASSWORD_RECOVERY event. Arriving from a reset email with
    // sign-ups closed, whichever resolved last won: the RPC landing second
    // wiped the "choose a new password" form and left the visitor on the
    // sign-in screen with no way to finish, and no error to explain it.
    var reg = document.getElementById("registerForm");
    if(!registrationOpen && reg && reg.style.display !== "none") showSignInForm();
  }

  function showAuthScreen(){
    // "" and not "flex". This element's layout belongs to the stylesheet, and
    // the stylesheet changed it to a grid when the sign-in screen became two
    // columns -- an inline "flex" here beat the grid and collapsed the form
    // column to its content width, so signing out landed you on a sign-in
    // screen with the fields shoved against the left edge. A fresh page load
    // never set the inline style, which is why it only appeared after a
    // sign-in/sign-out round trip. Clearing the property lets the CSS answer,
    // whatever the CSS decides to be next.
    document.getElementById("authScreen").style.display = "";
    document.getElementById("appShell").style.display = "none";
    setSignedInChrome(false);
    refreshRegistrationVisibility();
  }
  function showApp(){
    document.getElementById("authScreen").style.display = "none";
    document.getElementById("appShell").style.display = "block";
    // The clock is at the top of the page now being shown. The observer that
    // says so has been watching a hidden page, and answers a frame late: the
    // clock bar for when it is out of sight flashed up as the app opened.
    mainClockCurrentlyVisible = true;
    updateStickyClockVisibility();
    setSignedInChrome(true);
  }
  // The two things outside both screens that depend on which one is showing.
  // "Skip to main content" points into the shell, so on the sign-in screen it
  // was the first thing a keyboard reached and it went nowhere. And the title
  // goes back to the app's name on the way out, rather than staying on
  // whichever tab was open when someone signed out.
  function setSignedInChrome(signedIn){
    // Whichever screen this is, it has been decided: the sign-in form no
    // longer waits hidden (theme-boot.js's data-opening).
    document.documentElement.removeAttribute("data-opening");
    var skip = document.getElementById("skipLink");
    if(skip) skip.hidden = !signedIn;
    if(!signedIn) document.title = APP_TITLE;
    // Read by the stylesheet: on a phone the bottom bar exists only inside the
    // app, and messages rise above it there (see .toast-stack).
    document.body.classList.toggle("signed-in", !!signedIn);
  }
  function setAuthMsg(id, msg){
    var el = document.getElementById(id);
    if(el) el.textContent = msg || "";
  }

  // Where an emailed reset link should land. Deliberately not
  // window.location.href: that carries whatever fragment is on the page, and
  // the fragment is exactly where a spent link leaves its
  // "#error=access_denied&error_code=otp_expired". Send that back as the
  // redirect target and Supabase appends the new session to a URL that
  // already has a "#" -- the browser keeps the first fragment, so the fresh
  // link arrives carrying the OLD error and no token at all. One expired
  // link then breaks every reset email after it, for as long as the tab
  // stays open. The bare page is the only stable target.
  function resetRedirectTarget(){
    return window.location.origin + window.location.pathname;
  }

  // The email link Supabase sends signs the browser into a short-lived
  // "recovery" session and fires PASSWORD_RECOVERY (see the auth listener
  // below) rather than a normal SIGNED_IN. That session's user is stashed
  // here so the reset form can hand it straight to handleSignedIn() once the
  // new password is set, instead of making them log in a second time.
  var recoverySessionUser = null;
  // Releases the sticky recovery hold set from the URL fragment at module
  // load. Until this runs, the auth handler refuses to boot the app, so
  // every path that legitimately leaves the reset form has to call it or the
  // visitor is stuck staring at it.
  function endPasswordRecovery(){
    __recoveryArrival = false;
    recoverySessionUser = null;
  }
  function showResetPasswordScreen(){
    // Same as showAuthScreen: the stylesheet owns this element's display.
    document.getElementById("authScreen").style.display = "";
    document.getElementById("appShell").style.display = "none";
    setSignedInChrome(false);
    document.getElementById("signInForm").style.display = "none";
    document.getElementById("registerForm").style.display = "none";
    document.getElementById("checkEmailPanel").style.display = "none";
    document.getElementById("resetPasswordForm").style.display = "flex";
    setAuthMsg("resetPasswordError", "");
  }

  if(!supabaseConfigured){
    document.getElementById("authConfigWarning").style.display = "block";
  }
  // At boot, not only from showAuthScreen(). #authScreen carries no inline
  // display and is simply what the page IS until a session turns up, so
  // showAuthScreen() never runs on the path that matters -- arriving signed
  // out. It still runs on sign-out, where this is also correct.
  refreshRegistrationVisibility();

  onId("showRegisterBtn", "click", function(){
    document.getElementById("signInForm").style.display = "none";
    document.getElementById("checkEmailPanel").style.display = "none";
    document.getElementById("registerForm").style.display = "flex";
    setAuthMsg("signInError", "");
    showSignInResend(false);
  });
  // Back to sign-in from wherever the auth screen currently is. Was inline in
  // the one button that needed it; the registration guard and the reset
  // screen's way back both need the same thing.
  function showSignInForm(){
    var reg = document.getElementById("registerForm");
    var reset = document.getElementById("resetPasswordForm");
    if(reg) reg.style.display = "none";
    if(reset) reset.style.display = "none";
    document.getElementById("checkEmailPanel").style.display = "none";
    document.getElementById("signInForm").style.display = "flex";
    setAuthMsg("registerError", "");
    setAuthMsg("registerSuccess", "");
    setAuthMsg("resetPasswordError", "");
  }
  onId("showSignInBtn", "click", showSignInForm);
  onId("resetBackBtn", "click", function(){
    // Drop the recovery session too: leaving it set would let the next
    // password submit land on an account the person has just backed away from.
    endPasswordRecovery();
    showSignInForm();
  });

  onId("signInForm", "submit", async function(ev){
    ev.preventDefault();
    setAuthMsg("signInError", "");
    if(!supabaseConfigured){ setAuthMsg("signInError", "Backend isn't configured yet — see the notice above."); return; }
    var email = document.getElementById("siEmail").value.trim();
    var password = document.getElementById("siPassword").value;
    var btn = document.getElementById("signInBtn");
    btn.disabled = true; btn.textContent = "Signing in…";
    try{
      // Read by handleSignedIn, which the sign-in below sets off.
      passwordSignInPending = true;
      var res = await supabase.auth.signInWithPassword({email:email, password:password});
      if(res.error) throw res.error;
      // onAuthStateChange fires from here and finishes loading the app.
    }catch(err){
      passwordSignInPending = false;
      setAuthMsg("signInError", err ? friendlyError(err) : "Couldn't sign in.");
      showSignInResend(!!err && (err.code === "email_not_confirmed" || /email not confirmed/i.test(err.message || "")));
    }finally{
      btn.disabled = false; btn.textContent = "Sign In";
    }
  });

  // The passkey way in, beside the password form. Only where the browser
  // can do WebAuthn at all; whether this account has a passkey is the
  // device's to answer, in its own prompt.
  nameBiometricSettings();
  if(supabaseConfigured && passkeysSupported()){
    var bio = biometricKind();
    var bioBtn = document.getElementById("passkeySignInBtn");
    // setAttribute, not .hidden: an SVG <g> has no hidden property, so
    // assigning one changes nothing on screen.
    Array.prototype.forEach.call(bioBtn.querySelectorAll("[data-bio]"), function(g){
      if(g.getAttribute("data-bio") === bio.icon) g.removeAttribute("hidden");
      else g.setAttribute("hidden", "");
    });
    document.getElementById("passkeySignInLabel").textContent = bio.label;
    // The subtitle above the form said "email and password" with Face ID
    // offered right under it.
    var sub = document.querySelector("#signInForm .auth-sub");
    if(sub) sub.textContent = "Enter your email and password, or use " + bio.label + ".";
    bioBtn.setAttribute("aria-label", "Sign in with " + bio.label);
    document.getElementById("passkeyOr").hidden = false;
    bioBtn.hidden = false;
  }
  onId("passkeySignInBtn", "click", async function(){
    setAuthMsg("signInError", "");
    showSignInResend(false);
    var btn = this;
    btn.disabled = true;
    try{
      var res = await supabase.auth.signInWithPasskey();
      if(res.error) throw res.error;
      // onAuthStateChange fires SIGNED_IN from here and loads the app.
    }catch(err){
      if(!passkeyCancelled(err)) setAuthMsg("signInError", passkeyErrorText(err));
    }finally{
      btn.disabled = false;
    }
  });

  onId("forgotPasswordBtn", "click", async function(){
    var email = document.getElementById("siEmail").value.trim();
    if(!email){ setAuthMsg("signInError", "Enter your email above, then tap this again."); return; }
    if(!supabaseConfigured){ setAuthMsg("signInError", "Backend isn't configured yet."); return; }
    try{
      // Without an explicit redirectTo, Supabase falls back to the project's
      // configured Site URL, which may point somewhere other than this exact
      // page — the emailed link then lands the user off the app entirely,
      // with no way back to the reset form.
      var res = await supabase.auth.resetPasswordForEmail(email, {redirectTo: resetRedirectTarget()});
      if(res.error) throw res.error;
      setAuthMsg("signInError", "");
      showToast("If an account exists for " + email + ", a reset link has been sent.", "success");
    }catch(err){
      setAuthMsg("signInError", err ? friendlyError(err) : "Couldn't send reset email.");
    }
  });

  onId("resetPasswordForm", "submit", async function(ev){
    ev.preventDefault();
    setAuthMsg("resetPasswordError", "");
    var pw = document.getElementById("newPassword").value;
    var pw2 = document.getElementById("newPassword2").value;
    if(pw !== pw2){ setAuthMsg("resetPasswordError", "Passwords don't match."); return; }
    if(pw.length < 10){ setAuthMsg("resetPasswordError", "Password must be at least 10 characters."); return; }

    var btn = document.getElementById("resetPasswordBtn");
    btn.disabled = true; btn.textContent = "Updating…";
    try{
      var res = await supabase.auth.updateUser({password: pw});
      if(res.error) throw res.error;
      showToast("Password updated.", "success");
      var u = recoverySessionUser || (res.data && res.data.user);
      // Before handleSignedIn, not after: the hold is what stops the auth
      // handler booting the app, and updateUser() fires USER_UPDATED on its
      // way out of here.
      endPasswordRecovery();
      if(u) handleSignedIn(u); else showAuthScreen();
    }catch(err){
      setAuthMsg("resetPasswordError", err ? friendlyError(err) : "Couldn't update password.");
    }finally{
      btn.disabled = false; btn.textContent = "Set New Password";
    }
  });

  // ---------- Sign-up confirmation ----------
  // Which address this browser last registered and has not yet seen
  // confirmed. Lets the screens that follow a sign-up — a spent link, a
  // sign-in refused for an unconfirmed address — offer the email again
  // without asking for the address a second time. Plain localStorage rather
  // than safeSet: losing this costs a retyped email, and safeSet's failure
  // notice talks about auto-saving entries, which is not what happened.
  var PENDING_CONFIRM_KEY = "attendance_ledger_pending_confirm_v1";
  function rememberPendingConfirm(email){
    try{ localStorage.setItem(PENDING_CONFIRM_KEY, JSON.stringify({email:email, at:Date.now()})); }catch(e){}
  }
  function pendingConfirmEmail(){
    try{
      var p = JSON.parse(localStorage.getItem(PENDING_CONFIRM_KEY) || "null");
      if(p && typeof p.email === "string" && Date.now() - p.at < 7 * 86400000) return p.email;
    }catch(e){}
    return "";
  }
  function clearPendingConfirm(){
    try{ localStorage.removeItem(PENDING_CONFIRM_KEY); }catch(e){}
  }

  // A spent or expired link, arriving signed out: since supabase-js 2.11x
  // that arrival raises no SIGNED_OUT at all (only an INITIAL_SESSION with no
  // session, which the auth listener ignores), so handleSignedOut() never
  // gets to say it, and it is said here at boot instead. Here, below
  // PENDING_CONFIRM_KEY, not beside refreshRegistrationVisibility() above:
  // up there the key is not assigned yet and the address never filled in.
  if(__authLinkError){
    setAuthMsg("signInError", __authLinkError);
    showSignInResend(true);
    if(pendingConfirmEmail()) document.getElementById("siEmail").value = pendingConfirmEmail();
  }

  // Supabase refuses a second confirmation email to the same address inside
  // a minute ("you can only request this after 60 seconds"). Counting that
  // down on the button says the same thing before the person is refused.
  var RESEND_COOLDOWN_S = 60;
  var resendReadyAt = 0, resendTimer = null;
  var RESEND_LABELS = { resendConfirmBtn: "Resend Email", signInResendBtn: "Resend Confirmation Email" };
  function paintResendButtons(){
    var left = Math.ceil((resendReadyAt - Date.now()) / 1000);
    Object.keys(RESEND_LABELS).forEach(function(id){
      var b = document.getElementById(id);
      if(!b || b.dataset.busy) return;
      b.disabled = left > 0;
      b.textContent = left > 0 ? RESEND_LABELS[id] + " in " + left + "s" : RESEND_LABELS[id];
    });
    if(left <= 0 && resendTimer){ clearInterval(resendTimer); resendTimer = null; }
  }
  function startResendCooldown(){
    resendReadyAt = Date.now() + RESEND_COOLDOWN_S * 1000;
    if(!resendTimer) resendTimer = setInterval(paintResendButtons, 1000);
    paintResendButtons();
  }
  function showSignInResend(show){
    document.getElementById("signInResendBtn").style.display = show ? "" : "none";
  }

  function showCheckEmailPanel(email){
    document.getElementById("signInForm").style.display = "none";
    document.getElementById("registerForm").style.display = "none";
    document.getElementById("resetPasswordForm").style.display = "none";
    document.getElementById("checkEmailAddress").textContent = email;
    setAuthMsg("checkEmailError", "");
    setAuthMsg("checkEmailSuccess", "");
    document.getElementById("checkEmailPanel").style.display = "flex";
    // Focus moves with the screen, so a screen reader announces the new
    // heading instead of staying on a Create Account button that is gone.
    document.getElementById("checkEmailTitle").focus();
  }

  async function resendConfirmation(email){
    var res = await supabase.auth.resend({
      type: "signup", email: email,
      options: { emailRedirectTo: resetRedirectTarget() }
    });
    if(res.error) throw res.error;
    rememberPendingConfirm(email);
    startResendCooldown();
  }

  onId("resendConfirmBtn", "click", async function(){
    var btn = this;
    var email = document.getElementById("checkEmailAddress").textContent;
    setAuthMsg("checkEmailError", ""); setAuthMsg("checkEmailSuccess", "");
    btn.dataset.busy = "1"; btn.disabled = true; btn.textContent = "Sending…";
    try{
      await resendConfirmation(email);
      setAuthMsg("checkEmailSuccess", "Sent again. The newest email is the one to open — earlier links stop working.");
    }catch(err){
      setAuthMsg("checkEmailError", friendlyError(err));
    }finally{
      delete btn.dataset.busy; paintResendButtons();
    }
  });

  onId("signInResendBtn", "click", async function(){
    var btn = this;
    var email = document.getElementById("siEmail").value.trim();
    if(!email){ setAuthMsg("signInError", "Enter your email above, then tap this again."); return; }
    btn.dataset.busy = "1"; btn.disabled = true; btn.textContent = "Sending…";
    try{
      await resendConfirmation(email);
      setAuthMsg("signInError", "");
      showSignInResend(false);
      showCheckEmailPanel(email);
      setAuthMsg("checkEmailSuccess", "A fresh confirmation link is on its way.");
    }catch(err){
      setAuthMsg("signInError", friendlyError(err));
    }finally{
      delete btn.dataset.busy; paintResendButtons();
    }
  });

  onId("checkEmailBackBtn", "click", function(){
    document.getElementById("siEmail").value = document.getElementById("checkEmailAddress").textContent;
    showSignInForm();
  });
  // Back to the form with the name kept and the address ready to correct —
  // a typo in the email is the commonest reason the message never arrives.
  onId("checkEmailChangeBtn", "click", function(){
    document.getElementById("checkEmailPanel").style.display = "none";
    document.getElementById("registerForm").style.display = "flex";
    document.getElementById("regPassword").value = "";
    document.getElementById("regPassword2").value = "";
    var em = document.getElementById("regEmail");
    em.focus(); em.select();
  });

  onId("registerForm", "submit", async function(ev){
    ev.preventDefault();
    setAuthMsg("registerError", "");
    setAuthMsg("registerSuccess", "");
    if(!supabaseConfigured){ setAuthMsg("registerError", "Backend isn't configured yet — see the notice above."); return; }

    var name = document.getElementById("regName").value.trim();
    var email = document.getElementById("regEmail").value.trim();
    var pw = document.getElementById("regPassword").value;
    var pw2 = document.getElementById("regPassword2").value;
    if(!name){ setAuthMsg("registerError", "Enter your name — it is how your team will see you."); return; }
    if(pw !== pw2){ setAuthMsg("registerError", "Passwords don't match."); return; }
    if(pw.length < 10){ setAuthMsg("registerError", "Password must be at least 10 characters."); return; }

    var btn = document.getElementById("registerBtn");
    btn.disabled = true; btn.textContent = "Creating account…";
    try{
      var res = await supabase.auth.signUp({
        email: email, password: pw,
        options: {
          data: { full_name: name },
          // Where the confirmation link lands. Without it Supabase falls back
          // to the project's Site URL — which is how a person who had just
          // confirmed their address ended up somewhere other than this app.
          // Same target, and same reasoning, as the reset link's.
          emailRedirectTo: resetRedirectTarget()
        }
      });
      if(res.error) throw res.error;
      var user = res.data && res.data.user;
      if(res.data && res.data.session){
        // Email confirmation is off for this project — signed in immediately.
      } else if(user && Array.isArray(user.identities) && user.identities.length === 0){
        // Supabase's answer for an address that already has a confirmed
        // account: a success with no identities, and no email sent. Treating
        // it as a new sign-up told the person to wait for a message that was
        // never coming.
        setAuthMsg("registerError", "There's already an account with that email. Sign in instead, or use “Forgot password?” on the sign-in screen.");
      } else {
        rememberPendingConfirm(email);
        document.getElementById("siEmail").value = email;
        document.getElementById("regPassword").value = "";
        document.getElementById("regPassword2").value = "";
        showCheckEmailPanel(email);
        startResendCooldown();
      }
    }catch(err){
      setAuthMsg("registerError", err ? friendlyError(err) : "Couldn't create account.");
    }finally{
      btn.disabled = false; btn.textContent = "Create Account";
    }
  });

  // Below 760px the first visible notice stays open and the rest fold behind a
  // counted button. Nothing is dismissed for the person: the count names how
  // many are waiting and one tap opens them all. Above 760px the fold does not
  // apply and this only has to keep the button hidden.
  // Below 760px the first visible notice stays open and the rest fold behind a
  // counted button. Nothing is dismissed for the person: the count names how
  // many are waiting and one tap opens them all. Above 760px the fold does not
  // apply and this only has to keep the button hidden.
  //
  // The observer is disconnected across our own writes. Watching class on this
  // subtree while also writing .is-folded onto it re-queued the callback on
  // every pass — classList still emits an attribute record when the class is
  // already in the state you asked for — and the resulting microtask loop
  // starved the main thread badly enough that the load event never fired.
  var noticeObserver = null;
  // ---------- Notification centre ----------
  // The five notices used to stack at the top of every screen and collapse to
  // one with a "2 more notices" fold. They are list rows inside the bell's
  // panel now. Nothing about how they are rendered changed: the same five
  // functions still write to the same ids and toggle the same .show class --
  // only their container moved, which is why none of them had to learn that
  // this panel exists.
  var pushNotifs = [];            // sent messages, from list_my_notifications()
  var pushNotifsLoaded = false;
  var pushNotifsError = null;
  var notifPanelClose = null;     // set while the panel is open

  function liveNoticeCount(){
    var stack = document.getElementById("noticeStack");
    if(!stack) return 0;
    return Array.prototype.filter.call(
      stack.querySelectorAll(".reminder"),
      function(n){ return n.classList.contains("show"); }
    ).length;
  }

  function unreadPushCount(){
    return pushNotifs.reduce(function(n, x){ return n + (x.read ? 0 : 1); }, 0);
  }

  // Everything currently true plus everything unread. A live notice has no
  // read state on purpose: it is a condition, not a message, and it stops
  // counting when it stops being true rather than when it has been looked at.
  function notificationCount(){ return liveNoticeCount() + unreadPushCount(); }

  function syncNotificationBell(){
    var n = notificationCount();
    // One bell. The rail used to carry a second one as a nav row, which meant
    // this had two badges and two accessible names to keep in step.
    [["notifBadge","notifBtn"]].forEach(function(pair){
      var badge = document.getElementById(pair[0]);
      var btn = document.getElementById(pair[1]);
      if(badge){
        badge.hidden = n === 0;
        badge.textContent = n > 9 ? "9+" : String(n);
      }
      if(btn){
        // The count belongs in the accessible name, not only in a coloured
        // pill: "Notifications" alone tells a screen-reader user nothing about
        // whether opening it is worth the trip.
        btn.setAttribute("aria-label", n === 0
          ? "Notifications"
          : "Notifications, " + n + " needing attention");
      }
    });
    var empty = document.getElementById("notifEmpty");
    // "Nothing needs you right now" is a claim about the data. It must not be
    // made while the messages failed to load -- the list already says so, and
    // the two together tell the reader opposite things. Same distinction
    // renderLoadFailure() draws between "empty" and "we don't know".
    if(empty) empty.hidden = liveNoticeCount() > 0 || pushNotifs.length > 0 || !!pushNotifsError;
    var markAll = document.getElementById("notifMarkAllBtn");
    // Always on screen so you know where it is; greyed out with nothing unread.
    if(markAll) markAll.disabled = unreadPushCount() === 0;
    var clearAll = document.getElementById("notifClearAllBtn");
    if(clearAll) clearAll.disabled = pushNotifs.length === 0 && !(announcementExtras && announcementShowing());
  }

  function relativeWhen(iso){
    var t = Date.parse(iso);
    if(!isFinite(t)) return "";
    var mins = Math.floor((Date.now() - t) / 60000);
    if(mins < 1) return "just now";
    if(mins < 60) return mins + "m ago";
    var hrs = Math.floor(mins / 60);
    if(hrs < 24) return hrs + "h ago";
    var days = Math.floor(hrs / 24);
    if(days < 7) return days + "d ago";
    return fmtDate(String(iso).slice(0, 10));
  }

  async function loadPushNotifications(){
    if(!supabaseConfigured || !currentUser) return;
    try{
      var res = await supabase.rpc("list_my_notifications", {p_limit: 50});
      if(res.error) throw res.error;
      pushNotifs = Array.isArray(res.data) ? res.data : [];
      pushNotifsError = null;
    }catch(err){
      // Not a toast: this is background chrome, and a bell that cannot reach
      // the server is not worth interrupting anyone over. The panel says so
      // when it is opened, which is the only moment it matters.
      pushNotifsError = err;
      pushNotifs = [];
    }
    pushNotifsLoaded = true;
    renderPushNotifications();
    syncNotificationBell();
  }

  // Same envelope/clock glyphs and info/warn chip scale the system notices
  // above them wear, so a message renders on the same three-tier taxonomy
  // rather than looking like an unrelated feature bolted underneath.
  var NOTIF_MAIL_ICON = '<rect x="3.5" y="5.5" width="17" height="13" rx="2"/><path d="M4 7l8 6 8-6"/>';
  var NOTIF_CLOCK_ICON = '<circle cx="12" cy="12" r="9"/><path d="M12 7.5v5l3 2"/>';

  function renderPushNotifications(){
    var list = document.getElementById("notifList");
    if(!list) return;
    if(pushNotifsError){
      list.innerHTML = '<div class="notif-list-error">' +
        '<span class="notif-icon-chip notif-icon-chip--negative" aria-hidden="true">' +
          '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M12 3 2.5 20h19L12 3z"/><path d="M12 10v4M12 17.2h.01"/></svg>' +
        '</span>' +
        '<p class="notif-item-text">Couldn\'t load your messages. ' +
          escapeHtml(friendlyError(pushNotifsError)) + '</p>' +
      '</div>';
      return;
    }
    list.innerHTML = pushNotifs.map(function(n){
      // Only 'clock_out' carries an in-app action today. An unrecognised
      // action renders as a plain message rather than a dead button --
      // send-push can grow a new one before this client knows about it.
      var isClockOut = n.action === "clock_out" && n.action_payload && n.action_payload.date;
      var act = "";
      if(isClockOut){
        act = '<div class="notif-item-actions">' +
          '<button type="button" class="btn small" data-notif-clockout="' +
            escapeAttr(n.action_payload.date) + '">Clock Out</button>' +
        '</div>';
      }
      // A message that still needs something from you (close this shift)
      // reads warn, same as an open shift or an unsent punch above it; a
      // plain FYI reads info, same as the announcement banner.
      var chipClass = isClockOut ? "notif-icon-chip--warn" : "notif-icon-chip--info";
      var icon = isClockOut ? NOTIF_CLOCK_ICON : NOTIF_MAIL_ICON;
      return '<div class="notif-item' + (n.read ? ' is-read' : '') + '" data-notif-id="' + escapeAttr(n.id) + '">' +
        '<span class="notif-icon-chip ' + chipClass + (n.read ? '' : ' is-unread') + '" aria-hidden="true">' +
          '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round">' + icon + '</svg>' +
        '</span>' +
        '<div class="notif-item-body">' +
          '<p class="notif-item-title" dir="auto">' + escapeHtml(n.title) + '</p>' +
          '<p class="notif-item-text" dir="auto">' + escapeHtml(n.body) + '</p>' +
          '<p class="notif-item-meta">' + escapeHtml(relativeWhen(n.sent_at)) +
            (n.from_system ? " \u00b7 Automatic" : "") +
            (n.read ? "" : " \u00b7 Unread") + '</p>' +
          act +
        '</div>' +
        '<button type="button" class="notif-dismiss" data-notif-dismiss="' + escapeAttr(n.id) + '"' +
          ' aria-label="Clear \u201c' + escapeAttr(n.title) + '\u201d" title="Clear">' +
          '<svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round"><path d="M6 6l12 12M18 6L6 18"/></svg>' +
        '</button>' +
      '</div>';
    }).join("");
  }

  // Clears messages for good, on every device: the server records it per
  // person (dismiss_notifications), the same way it records "read". all=true
  // also clears anything older than the 50 the bell loads.
  async function dismissPush(ids, all){
    if(!all && !ids.length) return;
    pushNotifs = all ? [] : pushNotifs.filter(function(n){ return ids.indexOf(n.id) === -1; });
    renderPushNotifications();
    syncNotificationBell();
    try{
      var res = await supabase.rpc("dismiss_notifications", all ? {p_all: true} : {p_ids: ids});
      if(res.error) throw res.error;
    }catch(err){
      console.error(err);
      showToast("Couldn't clear that: " + friendlyError(err), "error");
      // Put back whatever the server still has, rather than leave the list
      // claiming something is gone when it will reappear next time.
      loadPushNotifications();
    }
  }

  async function markPushRead(ids){
    if(!ids.length) return;
    // Optimistic: the dot clearing is the whole feedback, and a failed mark
    // costs nothing worse than the message still looking unread next time.
    ids.forEach(function(id){
      var row = pushNotifs.find(function(x){ return x.id === id; });
      if(row) row.read = true;
    });
    renderPushNotifications();
    syncNotificationBell();
    try{
      var res = await supabase.rpc("mark_notifications_read", {p_ids: ids});
      if(res.error) throw res.error;
    }catch(err){
      console.error(err);
    }
  }

  onId("notifList", "click", function(ev){
    var dismissBtn = ev.target.closest("[data-notif-dismiss]");
    if(dismissBtn){
      // Focus would otherwise fall to <body> with the row gone; the panel's
      // close button is always there to land on.
      document.getElementById("notifCloseBtn").focus();
      dismissPush([dismissBtn.getAttribute("data-notif-dismiss")], false);
      return;
    }
    var btn = ev.target.closest("[data-notif-clockout]");
    if(!btn) return;
    // The bell holds your own messages whoever's record is on screen, and
    // `entries` is that person's: without this, an admin's Clock Out closed
    // the shift of the employee they were looking at.
    if(!isOwnData){
      showToast("Switch back to \"Viewing: Me\" to clock in or out — you can only punch your own clock.", "error");
      return;
    }
    var date = btn.getAttribute("data-notif-clockout");
    var entry = entries.find(function(e){ return e.date === date; });
    // Same path the push notification's own action button takes (see
    // consumeShortcutAction).
    if(entry && entry.clockIn && !entry.clockOut){
      if(notifPanelClose) notifPanelClose();
      closeShiftFromNotice(entry);
    } else {
      showToast("That shift is already closed.", "error");
    }
  });

  onId("notifMarkAllBtn", "click", function(){
    markPushRead(pushNotifs.filter(function(n){ return !n.read; }).map(function(n){ return n.id; }));
  });

  // Two taps, in place: the first turns the button into its own confirmation
  // for a few seconds. A modal would have to stack on top of this panel's own
  // focus trap, and clearing everything is not something to do by accident.
  var clearAllArmTimer = null;
  function disarmClearAll(){
    clearTimeout(clearAllArmTimer);
    clearAllArmTimer = null;
    var b = document.getElementById("notifClearAllBtn");
    b.classList.remove("is-armed");
    b.textContent = "Clear All";
  }
  onId("notifClearAllBtn", "click", function(){
    var b = this;
    if(!b.classList.contains("is-armed")){
      b.classList.add("is-armed");
      b.textContent = "Tap again to clear";
      clearAllArmTimer = setTimeout(disarmClearAll, 4000);
      return;
    }
    disarmClearAll();
    document.getElementById("notifCloseBtn").focus();
    // Everything in the list that can be cleared: the announcement is hidden
    // for this person, and the messages are cleared. Live notices (an open
    // shift, an unsent punch) stay, since they go away when they are dealt
    // with, not when they are read.
    if(announcementExtras && announcementShowing()) hideAnnouncement();
    if(pushNotifs.length) dismissPush([], true);
  });

  // The panel. Same contract showConfirm() established -- background hidden
  // from assistive tech, focus trapped and restored, Escape and the phone's
  // back gesture both closing it -- because a dialog that gets any one of
  // those wrong is a dialog a keyboard or screen-reader user gets stuck in.
  function openNotificationPanel(){
    if(notifPanelClose) return;
    var overlay = document.getElementById("notifOverlay");
    var panel = overlay.querySelector(".notif-panel");
    var opener = document.activeElement;

    overlay.hidden = false;
    requestAnimationFrame(function(){ overlay.classList.add("show"); });
    document.getElementById("notifBtn").setAttribute("aria-expanded", "true");

    var bgRoot = document.getElementById("appShell").style.display !== "none"
      ? document.getElementById("appShell") : document.getElementById("authScreen");
    bgRoot.setAttribute("aria-hidden", "true");

    function focusable(){
      return Array.prototype.slice.call(
        panel.querySelectorAll('button, [href], input, select, textarea, [tabindex]:not([tabindex="-1"])')
      ).filter(function(el){ return !el.disabled && el.offsetParent !== null; });
    }
    function onKey(ev){
      if(ev.key === "Escape"){ ev.preventDefault(); close(); return; }
      if(ev.key !== "Tab") return;
      var f = focusable();
      if(!f.length) return;
      var first = f[0], last = f[f.length - 1];
      if(ev.shiftKey && document.activeElement === first){ ev.preventDefault(); last.focus(); }
      else if(!ev.shiftKey && document.activeElement === last){ ev.preventDefault(); first.focus(); }
    }
    function onOverlayClick(ev){ if(ev.target === overlay) close(); }

    history.pushState({ledgerNotif:true}, "");
    function onPop(){ close(true); }

    var closed = false;
    function close(fromPop){
      if(closed) return;
      closed = true;
      notifPanelClose = null;
      disarmClearAll();
      window.removeEventListener("popstate", onPop);
      document.removeEventListener("keydown", onKey);
      overlay.removeEventListener("click", onOverlayClick);
      bgRoot.removeAttribute("aria-hidden");
      overlay.classList.remove("show");
      document.getElementById("notifBtn").setAttribute("aria-expanded", "false");
      setTimeout(function(){ overlay.hidden = true; }, 180);
      // Back to whatever opened it -- but only if that is still on screen. The
      // Focus goes back to whatever opened the panel. The fallback used to
      // pick between two bells that swapped at 760px; there is one now, at
      // every width, so the only thing worth checking is that it is actually
      // on screen -- restoring focus to a hidden control drops it on <body>
      // and the keyboard loses its place.
      var headerBell = document.getElementById("notifBtn");
      var back = (opener && typeof opener.focus === "function" && opener.offsetParent !== null)
        ? opener
        : (headerBell && headerBell.offsetParent !== null ? headerBell : null);
      if(back) back.focus();
      if(!fromPop && history.state && history.state.ledgerNotif) history.back();
    }
    notifPanelClose = close;
    window.addEventListener("popstate", onPop);
    document.addEventListener("keydown", onKey);
    overlay.addEventListener("click", onOverlayClick);
    document.getElementById("notifCloseBtn").focus();

    // Opening no longer marks anything read: "Mark all read" in the panel's
    // head does, so an unread message stays unread until you say otherwise.
    // Live notices are not touched: they clear when the condition clears.
    if(!pushNotifsLoaded) loadPushNotifications();
  }

  onId("notifBtn", "click", openNotificationPanel);

  // Pulls everything again without reloading the page: any punch still
  // waiting to upload goes first, so the fresh copy already includes it.
  // The header's refresh button and the phone's pull-to-refresh both land
  // here. The button's disabled state is the one "already refreshing" flag.
  async function refreshNow(){
    var btn = document.getElementById("refreshBtn");
    if(!btn || btn.disabled || !currentUser) return;
    // Asked to refresh with a new release waiting: that is the refresh. The
    // reload re-reads everything this function would have, on the new code.
    if(appUpdate.ready && !appUpdate.reloadedJustNow()){ appUpdate.apply(); return; }
    btn.disabled = true;
    btn.classList.add("is-busy");
    try{
      await flushOutbox();
      // Admin's figures, lists and checks come along when Admin is the open
      // page: it had a refresh button of its own beside this one.
      var adminOpen = isAdmin && document.getElementById("tab-admin").classList.contains("active");
      await Promise.all([loadDataForViewedUser(), loadPushNotifications(),
        adminOpen ? renderAdmin() : null]);
      // loadDataForViewedUser() already toasts its own failure.
      if(!dataLoadFailed()) showToast("Up to date.", "success");
    }catch(err){
      console.error(err);
      showToast("Couldn't refresh: " + friendlyError(err), "error");
    }finally{
      btn.disabled = false;
      btn.classList.remove("is-busy");
    }
  }
  onId("refreshBtn", "click", function(){ refreshNow(); });

  // ---------- Pull to refresh (phones) ----------
  // On a phone the refresh button gives way to the gesture every app uses:
  // pull down from the top of the page, and a disc with the refresh arrow
  // follows the finger, turning as it goes; let go past the mark and it
  // refreshes, short of it and nothing happens. The button stays in the page
  // for keyboards and screen readers (index.html shows it again on focus).
  // The browser's own pull-to-refresh, which reloads the whole page, is off
  // on phones (overscroll-behavior), so the two never both fire.
  (function pullToRefresh(){
    var ind = document.getElementById("pullRefresh");
    if(!ind || !("ontouchstart" in window)) return;
    var ARM = 64;          // indicator travel, in px, at which letting go refreshes
    var MAX = 96;
    var startY = null, startX = 0, pulling = false, dist = 0;
    var phone = window.matchMedia("(max-width:760px)");

    function blocked(target){
      if(!phone.matches || !currentUser) return true;
      if(document.getElementById("appShell").style.display === "none") return true;
      if(document.querySelector(".modal-overlay") || notifPanelClose) return true;
      var entry = document.getElementById("entryModal");
      if(entry && !entry.hidden) return true;
      var btn = document.getElementById("refreshBtn");
      if(btn && btn.disabled) return true;
      // A pull that starts in something with its own scroll or its own drag
      // belongs to that thing.
      return !!(target && target.closest && target.closest("input, textarea, select, [contenteditable], .format-legend, .coming-up-list, .tabs-wrap"));
    }
    function render(){
      ind.style.setProperty("--pull", dist + "px");
      ind.style.setProperty("--pull-turn", (dist / ARM * 270) + "deg");
      ind.style.opacity = String(Math.min(1, dist / (ARM * 0.6)));
      ind.classList.toggle("is-armed", dist >= ARM);
    }
    function reset(){
      pulling = false; startY = null; dist = 0;
      ind.classList.remove("is-pulling", "is-armed");
      ind.style.opacity = "";
      ind.style.removeProperty("--pull");
      ind.style.removeProperty("--pull-turn");
    }
    document.addEventListener("touchstart", function(e){
      startY = null;
      if(e.touches.length !== 1 || (document.scrollingElement || document.documentElement).scrollTop > 0) return;
      if(blocked(e.target)) return;
      startY = e.touches[0].clientY;
      startX = e.touches[0].clientX;
    }, {passive:true});
    document.addEventListener("touchmove", function(e){
      if(startY === null) return;
      var dy = e.touches[0].clientY - startY;
      var dx = e.touches[0].clientX - startX;
      if(!pulling){
        // Only a mostly-vertical drag downwards from the very top is a pull;
        // anything else is left to scroll or swipe as it would have.
        if(dy < 8) { if(dy < 0) startY = null; return; }
        if(Math.abs(dx) > dy){ startY = null; return; }
        pulling = true;
        ind.classList.add("is-pulling");
      }
      // Resistance: the disc moves half as far as the finger, and slows near
      // the end, the way a native pull does.
      dist = Math.max(0, Math.min(MAX, dy * 0.5));
      render();
      if(e.cancelable) e.preventDefault();
    }, {passive:false});
    function end(){
      if(!pulling){ startY = null; return; }
      var go = dist >= ARM;
      pulling = false; startY = null;
      if(!go){ reset(); return; }
      ind.classList.remove("is-pulling", "is-armed");
      ind.classList.add("is-busy");
      ind.style.setProperty("--pull", ARM + "px");
      Promise.resolve(refreshNow()).then(function(){
        ind.classList.remove("is-busy");
        reset();
      });
    }
    document.addEventListener("touchend", end, {passive:true});
    document.addEventListener("touchcancel", function(){ if(pulling) reset(); startY = null; }, {passive:true});
  })();
  onId("notifCloseBtn", "click", function(){
    if(notifPanelClose) notifPanelClose();
  });

  // The banners each toggle .show from their own render path, so rather than
  // teaching every one of them to call back here, watch the region.
  (function watchNotices(){
    var stack = document.getElementById("noticeStack");
    if(!stack || typeof MutationObserver === "undefined") return;
    noticeObserver = new MutationObserver(syncNotificationBell);
    // observe() used to live in syncNoticeStack's finally{}, because that
    // function toggled .is-folded on the very nodes it was watching and had to
    // disconnect around its own writes. The bell writes nothing inside the
    // stack -- the badges it updates are outside it -- so there is no loop to
    // break and the observation is simply started once, here.
    noticeObserver.observe(stack, {subtree: true, attributes: true, attributeFilter: ["class"]});
    syncNotificationBell();
  })();


  // Sign out used to fire straight off an unlabelled crimson circle sitting a
  // thumb's width from Settings, at the top of the phone screen someone opens
  // one-handed on the way in. Getting it wrong costs an email and a password
  // before you can clock in, so it asks first.
  onId("logoutBtn", "click", async function(){
    var ok = await showConfirm(
      passkeyRows && passkeyRows.length
        ? "You can get back in with " + biometricPhrase() + ", or your email and password."
        : "You'll need your email and password to get back in.",
      {title:"Sign out?", confirmText:"Sign Out", danger:true}
    );
    if(!ok) return;
    // signOut() defaults to a global scope, which is a network call to revoke
    // the refresh token everywhere. On an installed PWA -- offline, on a dead
    // connection, or holding a session the server has already forgotten --
    // that call rejects, nothing catches it, and the person stays signed in
    // having been asked to confirm and told nothing. "Sign out does not work"
    // is exactly what that looks like from the outside.
    //
    // The local fallback is the point: it clears the session on THIS device
    // without talking to anyone, so the one thing the button promises always
    // happens. The refresh token stays live server-side until it expires,
    // which is worth saying plainly -- but a sign-out that half works beats
    // one that silently does nothing, and the alternative was neither.
    //
    // First, while there is still a session to do it with: this device stops
    // receiving this person's notifications. Without it the browser stayed
    // registered under their name after they had signed out of it, so an
    // "Still clocked in" reminder went on arriving on a machine somebody else
    // may now be sitting at -- and the next account to switch notifications on
    // here was refused, because the device was still on file as the last one's.
    // Capped, so a hung connection cannot hold the sign-out itself.
    try{
      await Promise.race([
        dropPushForThisDevice(),
        new Promise(function(resolve){ setTimeout(resolve, 2000); })
      ]);
    }catch(err0){ /* signing out matters more than tidying up */ }
    try{
      await supabase.auth.signOut();
    }catch(err){
      try{
        await supabase.auth.signOut({scope:"local"});
        showToast("Signed out on this device. The server could not be reached.", "info");
      }catch(err2){
        showToast("Couldn't sign out: " + friendlyError(err), "error");
      }
    }
  });
  // The rail's sign-out control proxies to the real button above rather than
  // duplicating its logic — the same pattern .rail-item already uses for
  // Admin and Settings.
  onId("railLogoutBtn", "click", function(){
    document.getElementById("logoutBtn").click();
  });
  // Settings › Profile carries the phone's sign-out (the header row no longer
  // does below 760px); same proxy, same single implementation.
  onId("settingsLogoutBtn", "click", function(){
    document.getElementById("logoutBtn").click();
  });

  // ---------- Admin: viewer switcher + Team tab ----------
  // ---------- Person card ----------
  // Whose record is on screen. For your own data that is you; when an admin
  // switches to someone else it becomes them, which makes the target of every
  // edit concrete rather than leaving it to the banner alone.
  function renderPersonCard(){
    var media = document.getElementById("portraitMedia");
    if(!media) return;

    // The portrait is the one card that must never render as an empty box, so
    // this no longer bails when the profile is missing. It used to return early
    // on a falsy `who`, and every early return and every throw below it left
    // #portraitMedia with the empty innerHTML it ships with — which is exactly
    // how it was found in the wild: a 363x332 hole where a face belongs, with
    // no error to explain it. currentUser is enough to draw an initial, and
    // this function is called from the sign-in bootstrap where the profile may
    // legitimately not have landed yet.
    var who = (!isOwnData && viewedProfile) ? viewedProfile : currentProfile;
    if(!who) who = currentUser || null;

    var label = (who && (who.full_name || who.email)) || "";

    // The picture first, before anything that could throw. The status pill and
    // the name below it are separate facts; a failure computing either must not
    // be able to blank the photograph. Any teammate's photo can render here now
    // (Storage is shared, not device-local) — an admin viewing someone else
    // sees that person's real picture, not a placeholder.
    var key = who ? avatarCacheKey(who) : null;
    var cached = key ? avatarBlobCache[key] : null;
    if(who && who.avatar_updated_at){
      media.setAttribute("data-avatar-id", who.id);
      media.setAttribute("data-avatar-v", String(who.avatar_updated_at));
    } else {
      media.removeAttribute("data-avatar-id");
      media.removeAttribute("data-avatar-v");
    }
    media.innerHTML = cached
      ? '<img src="'+escapeAttr(cached)+'" alt="">'
      : '<span class="portrait-mono" aria-hidden="true">'+
          escapeHtml(label ? initialsOf(label) : "—")+'</span>';
    hydrateAvatars(media);
    // No photo to show: below the Overview grid the card shrinks to a small
    // monogram beside the name (.portrait-card.no-photo) instead of a third
    // of the phone screen holding two letters.
    var card = document.getElementById("portraitCard");
    var noPhoto = !cached && !(who && who.avatar_updated_at);
    if(card) card.classList.toggle("no-photo", noPhoto);
    // Your own record with no photo: on a phone the card steps aside for the
    // initials beside the greeting (see .head-avatar in index.html).
    document.body.classList.toggle("own-monogram", isOwnData && noPhoto);

    var nameEl = document.getElementById("personName");
    if(nameEl) nameEl.textContent = label || "—";
    var roleEl = document.getElementById("personRole");
    if(roleEl){
      roleEl.textContent = who && who.role
        ? (who.role === "admin" ? "Admin" : "Employee") + (isOwnData ? "" : " · viewing")
        : "";
    }

    var pill = document.getElementById("personStatus");
    if(pill){
      try{
        var st = teamStatus(entries, settings);
        pill.hidden = false;
        pill.className = "team-status " + st.cls;
        pill.textContent = st.label;
      }catch(err){
        // Today's status is the least important thing in this card; losing it
        // must not cost the photo above it.
        pill.hidden = true;
      }
    }
  }

  // ---------- Day types ----------
  // Every day type logged this month — Regular through Other, whatever
  // actually occurs — rather than the three worked-only buckets (Office/
  // Remote/Off-site) this replaced. A month of annual leave now shows as
  // 100% Annual Leave instead of reading as no data.
  //
  // One fixed colour per type, keyed off TYPE_LABELS so a legend entry is
  // never left unlabelled. Reuses existing tokens rather than inventing a
  // wider accent set: the three Fill-Only accents (mint/gold/blush) for the
  // types the old buckets already covered, then the status hues for the
  // rest, which read as loosely on-theme (sick=red, holiday=green) without
  // requiring the palette to grow.
  // Nine fills, and every one of them a fill-role token. Five of these used to
  // be text colours — --warn is a brown for words, --positive a dark green for
  // words, --ink-600, --muted-2, --negative-solid the same — and at slice size
  // they read as mud beside the pastels rather than as categories. DESIGN.md's
  // Fill-Only Rule is the other half of that: --gold-deep exists because it is
  // "the one lime dark enough to set text in", which is the same statement in
  // reverse. The ring is allowed to stay pastel because it is bounded, not
  // because the colours are strong — see .format-ring-edge, where the ink
  // hairline is what clears 3:1 for WCAG 1.4.11 and the legend carries the
  // label and percentage as text so colour is never the only channel.
  //
  // The order is not arbitrary either. It follows the app's own taxonomy, so
  // reading the ring tells you something before you read the legend:
  //   worked    (WORKED_TYPES)    greens
  //   no target (NO_TARGET_TYPES) limes and cream
  //   excused   (EXCUSED_TYPES)   pinks, sand and grey
  // Within a family the more common type takes the deeper value.
  // Five of these are the --dt-* chart tokens (index.html) rather than the
  // surface tokens they used to name directly: those surfaces turn dark in
  // dark mode, and so did their slices -- 1.1:1 against the card, there but
  // not visible. In light mode the tokens are exactly the old values.
  var DAY_TYPE_COLORS = {
    regular:"var(--mint)",            halfleave:"var(--dt-halfleave)",
    wfh:"var(--gold)",                trip:"var(--gold-light)",
    training:"var(--dt-training)",
    leave:"var(--blush)",             sick:"var(--dt-sick)",
    holiday:"var(--dt-holiday)",      other:"var(--dt-other)"
  };

  // Pointing at a legend row lights its slice of the ring and dims the rest,
  // and pointing at a slice does the same for its row. Wired once on the two
  // containers; the rows and slices inside are redrawn on every render.
  function focusDayType(type){
    var dial = document.getElementById("formatDial");
    var legend = document.getElementById("formatLegend");
    [dial, legend].forEach(function(host){
      if(!host) return;
      host.classList.toggle("is-focusing", !!type);
      host.querySelectorAll("[data-type]").forEach(function(el){
        el.classList.toggle("is-hot", el.getAttribute("data-type") === type);
      });
    });
  }
  ["formatDial", "formatLegend"].forEach(function(id){
    var host = document.getElementById(id);
    if(!host) return;
    host.addEventListener("mouseover", function(ev){
      var el = ev.target.closest && ev.target.closest("[data-type]");
      focusDayType(el ? el.getAttribute("data-type") : null);
    });
    host.addEventListener("mouseleave", function(){ focusDayType(null); });
  });

  // replay: draw the ring in again even if nothing has changed -- for arriving
  // on Overview, where the sweep is the chart's entrance.
  function renderWorkingFormat(replay){
    var dial = document.getElementById("formatDial");
    var legend = document.getElementById("formatLegend");
    var period = document.getElementById("heroMonthLabel");
    if(!dial || !legend) return;
    if(period){
      period.textContent = new Date().toLocaleDateString(APP_LOCALE, {month:"long", year:"numeric"});
    }

    var mk = monthKey(todayStr());
    var month = entries.filter(function(e){ return monthKey(e.date) === mk; });
    // Canonical TYPE_LABELS order, but only the types that actually occurred —
    // an entry-less type would just be a zero-percent legend row nobody needs.
    var active = Object.keys(TYPE_LABELS).map(function(type){
      return {type:type, label:TYPE_LABELS[type], color:DAY_TYPE_COLORS[type],
        count:month.filter(function(e){ return (e.type || "regular") === type; }).length};
    }).filter(function(b){ return b.count > 0; });
    // Biggest share first, in the ring and the legend alike, so the list
    // reads in the order the ring is drawn (clockwise from twelve). Ties
    // keep the taxonomy order above. Colour stays with the type, not the
    // rank, so a type keeps its colour whatever place it lands in.
    active.sort(function(a, b){ return b.count - a.count; });
    var total = active.reduce(function(sum, b){ return sum + b.count; }, 0);
    dial.closest(".format-card").classList.toggle("no-days", !total);

    // The same days as last time: leave the ring alone. Every redraw sweeps
    // it in from empty, and renderAll runs on every load and every punch, so
    // opening the app drew it from the copy on the phone and then, a second
    // later, emptied it and swept it in again for the same figures.
    var drawn = mk + "|" + active.map(function(b){ return b.type + ":" + b.count; }).join(",");
    if(!replay && dial.getAttribute("data-drawn") === drawn) return;
    dial.setAttribute("data-drawn", drawn);

    if(!total){
      dial.innerHTML = '<p class="format-empty">No days logged this month yet.</p>';
      legend.innerHTML = "";
      legendHintSoon();
      return;
    }

    function daysText(n){ return n + " day" + (n === 1 ? "" : "s"); }
    // One ring, segments stacked end to end rather than the old concentric
    // rings — those only read cleanly for a fixed 3-way split; day types can
    // run to 9. Each segment is its own circle at a shared radius, advanced by
    // the running total of arc-length already drawn. Rotated -90° on the group
    // so the stack starts at twelve o'clock, same as before.
    // R/SW sized to fill more of the 120-unit viewBox: outer edge at 110 of
    // 120 units (5-unit margin each side), vs. the previous 44/13's 101 —
    // the ring was reading as small inside a card with a lot of open space
    // around it, not because the card lacked room but because the ring
    // wasn't using it.
    var C = 60, R = 48, SW = 14, circ = 2 * Math.PI * R;
    // A divider between segments, so the boundary rather than the fill is what
    // has to clear WCAG 1.4.11's 3:1 — see .format-ring-edge in the sheet. Only
    // when there is more than one segment: a single type filling the ring has
    // no neighbour to be told apart from, and a gap there would read as a
    // missing slice. Held to a third of the smallest arc so a one-day sliver
    // survives being trimmed.
    var GAP = active.length > 1
      ? Math.min(1.6, circ * Math.min.apply(null, active.map(function(b){ return b.count / total; })) / 3)
      : 0;
    var cum = 0;
    var rings = '<circle class="format-ring-track" cx="'+C+'" cy="'+C+'" r="'+R+'" fill="none" stroke-width="'+SW+'"/>' +
      active.map(function(b, i){
        var shown = circ * (b.count / total);
        var drawn = Math.max(0.5, shown - GAP);
        var seg = '<circle class="format-ring" data-type="'+b.type+'" cx="'+C+'" cy="'+C+'" r="'+R+'" fill="none" stroke-width="'+SW+'" ' +
          'stroke="'+b.color+'" stroke-dasharray="'+drawn.toFixed(2)+' '+(circ - drawn).toFixed(2)+'" ' +
          'stroke-dashoffset="'+(-cum).toFixed(2)+'">'+
          '<title>'+escapeHtml(b.label + " · " + daysText(b.count))+'</title></circle>';
        cum += shown;
        return seg;
      }).join("") +
      // Inner and outer hairlines, drawn last so they sit over the fills.
      '<circle class="format-ring-edge" cx="'+C+'" cy="'+C+'" r="'+(R + SW / 2).toFixed(2)+'" fill="none" stroke-width=".8"/>' +
      '<circle class="format-ring-edge" cx="'+C+'" cy="'+C+'" r="'+(R - SW / 2).toFixed(2)+'" fill="none" stroke-width=".8"/>';

    // The centre readout is drawn inside the svg so it scales with the ring —
    // as an HTML overlay it kept a fixed size while the dial shrank with the
    // row, and spilled out of the hole on a short viewport.
    var summary = total + " days: " +
      active.map(function(b){ return b.label + " " + daysText(b.count); }).join(", ");
    dial.innerHTML =
      '<svg viewBox="0 0 120 120" role="img" aria-label="'+escapeAttr(summary)+'">'+
        '<g transform="rotate(-90 '+C+' '+C+')">'+rings+'</g>'+
        '<text class="format-count" x="'+C+'" y="'+(C + 1)+'" '+
          'text-anchor="middle" dominant-baseline="middle">'+total+'</text>'+
        '<text class="format-count-label" x="'+C+'" y="'+(C + 12)+'" '+
          'text-anchor="middle" dominant-baseline="middle">DAYS</text>'+
      '</svg>';

    // Every other chart in the app (bar, trend line) draws its
    // data in on render; this ring popped in fully formed because its
    // dasharray/dashoffset already encode real data rather than a 0-1 draw
    // fraction like .trend-line's pathLength trick, so it can't be a plain
    // CSS keyframe — each segment's start and length are per-render values.
    // Growing stroke-dasharray's first number from 0 up to its real length,
    // with stroke-dashoffset left untouched, sweeps each segment out from its
    // true starting angle to its true end angle: never a wrong intermediate
    // shape, just an incomplete one. Web Animations API, not CSS, because the
    // target value is dynamic per segment — and NOT covered by the sheet's
    // blanket prefers-reduced-motion override (that only intercepts CSS
    // transition/animation durations), so it's gated here explicitly.
    if(!(window.matchMedia && window.matchMedia("(prefers-reduced-motion: reduce)").matches)){
      dial.querySelectorAll(".format-ring").forEach(function(ring, i){
        var full = ring.getAttribute("stroke-dasharray");
        ring.animate(
          [{strokeDasharray: "0 " + circ.toFixed(2)}, {strokeDasharray: full}],
          {duration: 520, delay: i * 70, easing: "cubic-bezier(.22,1,.36,1)", fill: "backwards"}
        );
      });
    }

    // The name, then the days as "3d", right-aligned so every "d" sits on
    // one edge however many digits come before it. The slice tooltip and the
    // ring's accessible name keep the full word.
    legend.innerHTML = active.map(function(b){
      return '<div class="format-leg" data-type="'+b.type+'">'+
        '<i class="format-leg-dot" style="background:'+b.color+'"></i>'+
        '<span class="format-leg-label">'+escapeHtml(b.label)+'</span>'+
        '<span class="format-leg-num"><span aria-hidden="true">'+b.count+'d</span>'+
          '<span class="sr-only">'+daysText(b.count)+'</span></span>'+
      '</div>';
    }).join("");
    legendHintSoon();
  }

  // Measured with the next frame rather than in the middle of the redraw:
  // reading a height there made the browser lay the whole page out, then the
  // cards drawn after it made it do so again.
  var legendHintQueued = false;
  function legendHintSoon(){
    if(legendHintQueued) return;
    legendHintQueued = true;
    requestAnimationFrame(function(){ legendHintQueued = false; updateFormatLegendScrollHint(); });
  }

  // A legend cut short read identically to one that just... ended — nothing
  // told you the card's edge wasn't the last day type. Same fix as the tab
  // strip's edge fade (updateTabsScrollHint above): fade in only once there
  // is genuinely more to scroll to, so a legend that fits gets no fade.
  function updateFormatLegendScrollHint(){
    var legend = document.getElementById("formatLegend");
    var card = legend && legend.closest(".format-card");
    if(!legend || !card) return;
    card.classList.toggle("can-scroll-legend",
      legend.scrollHeight - legend.scrollTop - legend.clientHeight > 4);
  }

  // The Overview used to measure its own height here (fitOverview wrote an
  // --ov-chrome custom property on every resize) because the page was a
  // scrolling document and the chrome around the panel moved. The shell is a
  // fixed frame above 1100px now — see "One screen per tab" in index.html — so
  // the panel gets its height from the flex layout and no measurement is left
  // to keep in sync.
  window.addEventListener("resize", updateFormatLegendScrollHint);
  var formatLegendEl = document.getElementById("formatLegend");
  if(formatLegendEl) formatLegendEl.addEventListener("scroll", updateFormatLegendScrollHint);

  // ---------- Coming up ----------
  // The Overview's third card (2026-12-27; it was "In today"): the next days
  // off, leave and trips on the record, and Ramadan, for whoever's record is
  // on screen. src/upcoming.js works out the list; nothing is fetched, and
  // nobody else's day is in it.
  function comingUpWhen(n){
    if(n < 0) return "Now";
    if(n === 0) return "Today";
    if(n === 1) return "Tomorrow";
    // Past two months the exact count says less than the month does.
    if(n < 60) return "in " + n + " days";
    return "in " + Math.round(n / 30.4) + " months";
  }
  function renderComingUp(){
    var list = document.getElementById("comingUpList");
    if(!list) return;
    // A record that didn't load would list the fixed days and silently leave
    // out the leave somebody has booked.
    if(dataLoadFailed()){
      list.innerHTML = '<li class="cu-empty">Your dates didn’t load.</li>';
      return;
    }
    list.innerHTML = comingUp(entries, settings, todayStr(), 6).map(function(i){
      var d = dateFromStr(i.from);
      var title = i.name ? '<span class="cu-title" dir="auto">'+escapeHtml(i.name)+'</span>'
        : '<span class="cu-title">'+escapeHtml(i.title || typeLabel(i.type))+'</span>';
      // Each part in its own element, so each is translated on its own.
      var bits = [i.from === i.to ? d.toLocaleDateString(APP_LOCALE, {weekday:"long"})
                                  : fmtDateNoYear(i.from) + " – " + fmtDateNoYear(i.to)];
      if(i.kind === "period") bits.push(formatTime12(i.standardIn) + " – " + formatTime12(i.standardOut));
      else if(i.days > 1) bits.push(i.days + " days");
      if(i.kind === "eid") bits.push("Expected");
      return '<li class="cu-row">'+
        '<span class="cu-date" aria-hidden="true"><span class="cu-month">'+escapeHtml(d.toLocaleDateString(APP_LOCALE, {month:"short"}))+'</span>'+
          '<span class="cu-day">'+d.getDate()+'</span></span>'+
        '<span class="cu-text">'+title+
          '<span class="visually-hidden">'+escapeHtml(fmtDateNoYear(i.from))+'</span>'+
          '<span class="cu-sub">'+bits.map(function(b){ return '<span>'+escapeHtml(b)+'</span>'; }).join("")+'</span></span>'+
        '<span class="cu-when'+(i.inDays <= 0 ? " is-now" : "")+'">'+comingUpWhen(i.inDays)+'</span>'+
      '</li>';
    }).join("");
  }

  // No banner any more for an admin viewing someone else's record: the
  // viewer switcher in the rail and the portrait ("Employee · viewing") say
  // whose record is on screen. What this still does is put the page into
  // that mode -- the clock's button dims and stands down, and the sky says
  // that person's day.
  function updateViewingBanner(){
    document.body.classList.toggle("is-viewing", !isOwnData);
    paintDay();
    if(!isOwnData) document.getElementById("stickyClock").classList.remove("show");
    // Every clock control's enabled state, label and icon come from one place
    // now, and viewing someone else is one of the states it knows about.
    renderClockControls();
    // Everyone can reach their own schedule (to read it: only an admin edits
    // one, see refreshSettingsPanel). Hiding the entry point entirely from
    // employees meant a new
    // user silently inherited the Sun–Thu 08:00–16:00 defaults with no way to
    // change them and nothing in the UI even hinting the setting existed — so in
    // a Mon–Fri organisation every figure they saw was wrong, permanently.
    // "" rather than "flex". This line answers a PERMISSION question -- may
    // this person reach a schedule at all -- and writing a layout value into
    // it quietly answered a second one it has no business answering. Above
    // 761px the header shows the bell and nothing else, because the rail owns
    // the rest; an inline "flex" here beat that rule and left a Settings pill
    // stranded beside the bell on desktop. Hide it, or stop hiding it and let
    // the stylesheet decide what shape it takes.
    document.getElementById("settingsBtn").style.display = (isAdmin || isOwnData) ? "" : "none";
  }

  // A role as a word ("Admin" the role, not the tab): its "role: ..." entry
  // where there is one, else the English as it is.
  function roleWord(role){
    var key = "role: " + role, v = t(key);
    return v === key ? role : v;
  }
  function fetchSwitcherProfiles(){
    return supabase.from("profiles")
      .select("id,email,full_name,role,avatar_updated_at").order("email");
  }
  async function loadAllProfilesForSwitcher(){
    try{
      var res = await (takePrefetch("people", currentUser && currentUser.id) || fetchSwitcherProfiles());
      if(res.error) throw res.error;
      allProfiles = res.data || [];
    }catch(err){
      allProfiles = currentProfile ? [currentProfile] : [];
    }
    var sel = document.getElementById("viewerSelect");
    var prev = sel.value;
    sel.innerHTML = allProfiles.map(function(p){
      // The options are dir="auto" for the names in them, which keeps the
      // translator out, so the app's own words are put in here.
      var label = (p.id === currentUser.id ? t("Me") + " — " : "") + (p.full_name || p.email) +
        (p.role === "admin" ? " (" + roleWord("Admin") + ")" : "");
      return '<option dir="auto" value="'+p.id+'">'+escapeHtml(label)+'</option>';
    }).join("");
    sel.value = allProfiles.some(function(p){ return p.id === prev; }) ? prev : currentUser.id;
  }

  // Named so Admin > People > Edit Schedule can wait for it to finish.
  async function switchViewer(newId){
    if(newId === viewedUserId) return;
    viewedUserId = newId;
    viewedProfile = allProfiles.find(function(p){ return p.id === newId; }) || null;
    resetForm();
    // No explicit Settings refresh needed here: loadDataForViewedUser()
    // calls renderAll(), which refreshes the Settings tab unconditionally
    // (see refreshSettingsPanel) — including its "editing X's schedule"
    // label and admin-only row, in case it's the tab already on screen.
    await loadDataForViewedUser();
  }
  onId("viewerSelect", "change", function(){ return switchViewer(this.value); });

  // ---------- Roles: grant/revoke admin rights ----------
  // Named rather than inline because it is bound twice: once on the People
  // list (nothing there carries data-role today, but the binding is what
  // keeps the list authoritative) and once on the row menu, which is where
  // the control now lives. closest("[data-uid]") is what makes one function
  // serve both — the row carries the id, and so does the menu.
  async function adminRoleClick(ev){
    var btn = ev.target.closest("[data-role]");
    if(!btn || btn.disabled) return;
    var row = btn.closest("[data-uid]");
    if(!row) return;
    var uid = row.getAttribute("data-uid");
    var newRole = btn.getAttribute("data-role");
    var person = adminUsersCache.find(function(p){ return p.id === uid; });
    if(!person || person.role === newRole) return;

    var isSelf = uid === currentUser.id;
    // A courtesy check only — the authoritative "never remove the last admin"
    // rule now lives inside the admin_set_user_role RPC, so it cannot be
    // bypassed by calling the API directly the way this client-side guard could.
    if(isSelf && newRole !== "admin"){
      var adminCount = adminUsersCache.filter(function(p){ return p.role === "admin"; }).length;
      if(adminCount <= 1){
        showToast("You're the only admin. Promote someone else first — otherwise no one would be left with access to these controls.", "error");
        return;
      }
    }

    var label = person.full_name || person.email;
    var msg = newRole === "admin"
      ? "Make " + label + " an admin? They'll be able to view and edit everyone's attendance and schedule settings."
      : "Remove admin rights from " + label + "?" + (isSelf ? " You'll lose access to these controls immediately." : "");
    var confirmed = await showConfirm(msg, {
      title: newRole === "admin" ? "Grant admin rights?" : "Remove admin rights?",
      danger: newRole !== "admin",
      confirmText: newRole === "admin" ? "Make Admin" : "Remove Admin"
    });
    if(!confirmed) return;

    var buttons = row.querySelectorAll("[data-role]");
    buttons.forEach(function(b){ b.disabled = true; });
    try{
      // Role changes go through a SECURITY DEFINER RPC that re-checks admin
      // rights and enforces the last-admin rule server-side. A direct table
      // update is no longer permitted: `authenticated` holds a column grant on
      // profiles.full_name only, which is what closed the self-promotion hole.
      var res = await supabase.rpc("admin_set_user_role", {target_id: uid, new_role: newRole});
      if(res.error) throw res.error;
      person.role = newRole;
      renderAdminPeople();
      await loadAllProfilesForSwitcher();
      if(isSelf) await refreshCurrentProfile();
      await renderAuditLog();
      showToast(label + " is now " + (newRole === "admin" ? "an admin." : "an employee."), "success");
    }catch(err){
      showToast("Couldn't update that role: " + friendlyError(err), "error");
      buttons.forEach(function(b){ b.disabled = false; });
    }
  }
  onId("adminUsersList", "click", adminRoleClick);

  // One entry for each person across a run of days: a public holiday, a day's
  // training. Everyone means everyone with a working account.
  var BULK_APPLY_MAX_ENTRIES = 500; // safety cap: days x team members
  var companyDaysBusy = false;

  function teamPeople(){
    return (adminUsersCache.length ? adminUsersCache : allProfiles).filter(function(p){ return !p.deactivated; });
  }
  function peopleCount(n){ return n + (n === 1 ? " person" : " people"); }
  // One date, or a stretch with its length.
  function daysSaid(dates){
    return dates.length === 1 ? "on " + fmtDate(dates[0])
      : "from " + fmtDate(dates[0]) + " – " + fmtDate(dates[dates.length - 1]) + " (" + dates.length + " days)";
  }

  onId("bulkApplyBtn", "click", function(){
    var fromDate = document.getElementById("bulkApplyFromDate").value;
    var toDate = document.getElementById("bulkApplyToDate").value;

    if(!fromDate || !toDate){ showToast("Pick both a start and end date.", "error"); return; }
    if(toDate < fromDate){ showToast("The end date can't be before the start date.", "error"); return; }

    // Every calendar day in the range, inclusive — this covers the whole
    // team regardless of any one person's own working-day schedule, since
    // a company holiday applies to specific dates for everyone alike.
    var dates = [];
    var cursor = dateFromStr(fromDate);
    var end = dateFromStr(toDate);
    var guard = 0;
    while(dateToStr(cursor) <= dateToStr(end) && guard < 400){
      dates.push(dateToStr(cursor));
      cursor.setDate(cursor.getDate() + 1);
      guard++;
    }
    // If the scan stopped because it hit the safety cap rather than because
    // it reached the end date, the range genuinely wasn't fully covered —
    // proceeding would silently apply to fewer days than requested, and
    // could even let the entry-count cap below pass on an undercount.
    if(dateToStr(cursor) <= dateToStr(end)){
      showToast("That date range is too large to scan in one go — narrow it and try again.", "error");
      return;
    }
    markCompanyDays(dates, document.getElementById("bulkApplyType").value,
      document.getElementById("bulkApplyNote").value.trim(), teamPeople());
  });

  // The form, a holiday's own Mark button and Add (for people who joined
  // since) all come through here: the same checks, the same question.
  async function markCompanyDays(dates, type, note, people){
    if(companyDaysBusy) return;
    if(!people.length){ showToast("No team members to apply this to yet.", "error"); return; }
    var totalEntries = dates.length * people.length;
    if(totalEntries > BULK_APPLY_MAX_ENTRIES){
      showToast(
        "That's " + dates.length + " days × " + people.length + " team members = " + totalEntries +
        " entries, over the " + BULK_APPLY_MAX_ENTRIES + " limit for one action. Narrow the date range and try again.",
        "error"
      );
      return;
    }

    var btn = document.getElementById("bulkApplyBtn");
    companyDaysBusy = btn.disabled = true;
    try{
      // Every existing entry across the whole range, in one query. Days that
      // already hold real recorded hours have to be identified: this action
      // once blanked them with no warning, destroying payroll-relevant data
      // for the whole team in one click. The rest is kept for Undo.
      var existing = {}, occupied = [], other = 0;
      try{
        var res = await supabase.from("entries").select("*").in("date", dates);
        if(res.error) throw res.error;
        (res.data || []).forEach(function(row){ existing[row.user_id + "|" + row.date] = row; });
      }catch(err){
        showToast("Couldn't check existing entries for that range: " + friendlyError(err), "error");
        return;
      }
      people.forEach(function(p){
        dates.forEach(function(d){
          var row = existing[p.id + "|" + d];
          if(!row) return;
          if(row.clock_in || row.clock_out) occupied.push(row);
          else if(row.type !== type && row.type !== "regular") other++;
        });
      });

      var skipOccupied = true;
      if(occupied.length){
        var sample = occupied.slice(0, 3).map(function(r){ return fmtDate(r.date); });
        var overwrite = await showConfirm(
          occupied.length + " of these " + totalEntries + " entries already contain recorded hours" +
          " (" + sample.join(", ") + (occupied.length > 3 ? " and " + (occupied.length-3) + " more" : "") + ")." +
          "\n\nOverwriting them erases those clock-in and clock-out times permanently.",
          {title:"Some days already have hours", danger:true,
           confirmText:"Overwrite All " + totalEntries, cancelText:"Skip Those " + occupied.length}
        );
        skipOccupied = !overwrite;
      }

      var rows = [], before = [];
      dates.forEach(function(d){
        people.forEach(function(p){
          var had = existing[p.id + "|" + d];
          if(skipOccupied && had && (had.clock_in || had.clock_out)) return;
          if(had) before.push(had);
          rows.push(entryToRow({date: d, clockIn:"", clockOut:"", type: type, note: note}, p.id));
        });
      });
      if(!rows.length){
        showToast("Every day in that range already has recorded hours, so nothing was changed.", "info");
        return;
      }

      // Said in the button's words: it is "Mark for Everyone" on screen, and
      // the dialog used to ask to "Apply 14 entries".
      var some = people.length < teamPeople().length;
      var kept = skipOccupied ? occupied.length : 0;
      var confirmed = await showConfirm(
        (note ? note + " (" + typeLabel(type) + ")" : typeLabel(type)) + " for " + (some ? "" : "all ") + peopleCount(people.length) + ", " + daysSaid(dates) + "." +
        (other ? "\n\n" + (other === 1 ? "It replaces 1 other day already logged, such as leave."
                                      : "It replaces " + other + " other days already logged, such as leave.") : "") +
        (kept ? "\n\n" + (kept === 1 ? "1 day with recorded hours stays as it is."
                                     : kept + " days with recorded hours stay as they are.") : ""),
        some ? {title:"Add " + peopleCount(people.length) + "?", confirmText:"Add"}
             : {title:"Mark for everyone?", confirmText:"Mark for Everyone"}
      );
      if(!confirmed) return;

      btn.textContent = "Marking…";
      beginBulkOperation();
      var bulkErr = null, written = [];
      try{ written = await sbBulkUpsertEntries(rows); }
      catch(err){ bulkErr = err; }
      endBulkOperation();
      await companyDaysChanged();
      if(bulkErr){ showToast("Couldn't mark those days: " + friendlyError(bulkErr), "error"); return; }
      document.getElementById("bulkApplyNote").value = "";
      showToast("Marked for " + peopleCount(people.length) + ".", "success", {actionText: "Undo", onAction: function(){
        return changeCompanyDays(async function(){
          // What the days held goes back first, so a connection that drops
          // half way loses nobody's leave. Then the days that held nothing.
          await sbBulkUpsertEntries(before.map(entryAsRow));
          var had = {};
          before.forEach(function(r){ had[r.user_id + "|" + r.date] = true; });
          var fresh = written.filter(function(r){ return !had[r.user_id + "|" + r.date]; }).map(function(r){ return r.id; });
          for(var i = 0; i < fresh.length; i += 100) await takeOffCompanyDays(dates, type, fresh.slice(i, i + 100));
        }, "Undone.", "Couldn't undo that: ");
      }});
    }finally{
      companyDaysBusy = btn.disabled = false;
      btn.textContent = "Mark for Everyone";
    }
  }
  function entryAsRow(row){ return entryToRow(rowToEntry(row), row.user_id); }

  // Takes days off everyone who holds them, or only the entries in `ids`. A
  // day with hours on it is somebody's work and is never touched. Answers
  // with what was taken, which is what Undo puts back.
  async function takeOffCompanyDays(dates, type, ids){
    var q = supabase.from("entries").delete().in("date", dates).eq("type", type).is("clock_in", null).is("clock_out", null);
    if(ids) q = q.in("id", ids);
    var res = await q.select("*");
    if(res.error) throw res.error;
    return res.data || [];
  }
  // The record on screen, the Team tab, Who's Away and this page are all
  // about the days that just changed.
  async function companyDaysChanged(){
    await loadDataForViewedUser();
    if(document.querySelector('.tab-btn[data-tab="team"].active')) renderTeam();
    loadWhosAway();
    await loadCompanyDays();
  }
  async function changeCompanyDays(work, done, failed, undo){
    if(companyDaysBusy) return;
    companyDaysBusy = true;
    beginBulkOperation();
    var err = null;
    try{ await work(); }catch(e){ err = e; }
    endBulkOperation();
    await companyDaysChanged();
    companyDaysBusy = false;
    if(err) showToast(failed + friendlyError(err), "error");
    else showToast(done, "success", undo && {actionText: "Undo", onAction: undo});
  }

  // ---------- Profile photo (shared, Supabase Storage) ----------
  // One object per user at "<id>/avatar.jpg" in the private "avatars" bucket
  // (migration 20260830153507), overwritten on every re-upload rather than
  // versioned. Read is any signed-in user — that is the point, a teammate's
  // photo has to reach the roster and the rail, not just your own browser —
  // write is owner-only, enforced by RLS on the object's path prefix rather
  // than by anything the client promises. profiles.avatar_updated_at is the
  // only other moving part: NULL means no photo, and its value is also the
  // cache key below, so a replaced photo invalidates without any explicit
  // cache-clearing logic.
  var AVATAR_BUCKET = "avatars";
  var AVATAR_PX = 512;          // stored square edge
  var AVATAR_MAX_BYTES = 8 * 1024 * 1024; // reject before decoding

  function avatarPath(userId){ return userId + "/avatar.jpg"; }

  // userId:version -> object URL. Never explicitly evicted: a session holds at
  // most a few dozen teammates' photos, each capped at AVATAR_PX square, and
  // the tab closing reclaims it same as any other blob URL.
  var avatarBlobCache = {};

  // Photos kept between visits, in the browser's Cache Storage. That map is
  // memory only, so every app open downloaded each visible person's photo
  // again -- one authenticated request apiece. Each is stored under its
  // owner's id AND version (avatar_updated_at), so an entry can never go
  // stale: a new photo is a new version, a new key, and the old one is
  // dropped when it lands. Emptied on sign-out (a shared phone should not
  // keep colleagues' photos), and sw.js's clean-up leaves it alone on a new
  // release (its name is listed there). Every step is best-effort: without
  // Cache Storage (a private window, an old browser) the photo is simply
  // downloaded, as before.
  var AVATAR_CACHE = "attendance-avatars-v1";
  function storedAvatarKey(uid, version){
    return new URL("__avatars/" + encodeURIComponent(uid) + "/" + encodeURIComponent(version || ""),
      location.href).href;
  }
  async function readStoredAvatar(uid, version){
    try{
      if(typeof caches === "undefined") return null;
      var hit = await (await caches.open(AVATAR_CACHE)).match(storedAvatarKey(uid, version));
      return hit ? await hit.blob() : null;
    }catch(e){ return null; }
  }
  function storeAvatar(uid, version, blob){
    try{
      if(typeof caches === "undefined" || !blob) return;
      var everyVersion = storedAvatarKey(uid, "");
      caches.open(AVATAR_CACHE).then(function(c){
        return c.keys().then(function(keys){
          return Promise.all(keys.filter(function(k){ return k.url.indexOf(everyVersion) === 0; })
            .map(function(k){ return c.delete(k); }));
        }).then(function(){
          return c.put(storedAvatarKey(uid, version),
            new Response(blob, {headers: {"Content-Type": blob.type || "image/jpeg"}}));
        });
      }).catch(function(){});
    }catch(e){}
  }
  function forgetStoredAvatars(){
    try{ if(typeof caches !== "undefined") caches.delete(AVATAR_CACHE).catch(function(){}); }catch(e){}
  }

  function avatarCacheKey(profile){
    return profile && profile.id ? profile.id + ":" + (profile.avatar_updated_at || "") : null;
  }

  // A small photo-or-initials box, rendered synchronously so nothing waits on
  // the network. When the profile has a photo, the box carries the lookup
  // attributes hydrateAvatars() below scans for; when it does not, the
  // initials stand permanently and hydrateAvatars() has nothing to find here.
  function avatarSlotHtml(profile, extraClass){
    var name = (profile && (profile.full_name || profile.email)) || "?";
    var cls  = "avatar" + (extraClass ? " " + extraClass : "");
    var key  = avatarCacheKey(profile);
    var attrs = (profile && profile.avatar_updated_at)
      ? ' data-avatar-id="'+escapeAttr(profile.id)+'" data-avatar-v="'+escapeAttr(String(profile.avatar_updated_at))+'"'
      : "";
    var cached = key ? avatarBlobCache[key] : null;
    return '<div class="'+cls+'"'+attrs+'>'+
      (cached
        ? '<img src="'+escapeAttr(cached)+'" alt="">'
        : escapeHtml(initialsOf(name)))+
      '</div>';
  }

  // Downloads whatever avatarSlotHtml() above could not fill in synchronously.
  // Scoped to `root` so a repaint of one card doesn't re-scan the whole page;
  // defaults to the document for the identity-chrome call sites that repaint
  // in place. Downloaded rather than served from a public URL — the bucket is
  // private, matching every other authority boundary in this app being RLS
  // rather than an unguessable link — so this costs one authenticated request
  // per distinct id:version, deduplicated within a single pass.
  async function hydrateAvatars(root){
    var scope = root || document;
    // The slot IS the element carrying the attributes for the rail avatar and
    // the Overview portrait (a single div, not a list), so querySelectorAll
    // alone — descendants only — never matches the root itself. Every call
    // site that only ever hydrates via renderAll()'s cousins, not through
    // refreshAvatars()'s trailing document-wide pass, silently did nothing:
    // switching the viewed person showed their initials forever, because the
    // one hydrate call that could have fetched their photo was scoped to a
    // node with no matching descendants.
    var slots = Array.from(scope.querySelectorAll("[data-avatar-id]"));
    if(scope.nodeType === 1 && scope.matches("[data-avatar-id]")) slots.push(scope);
    if(!slots.length) return;
    var byKey = {};
    slots.forEach(function(el){
      var key = el.getAttribute("data-avatar-id") + ":" + el.getAttribute("data-avatar-v");
      (byKey[key] = byKey[key] || []).push(el);
    });
    await Promise.all(Object.keys(byKey).map(async function(key){
      var url = avatarBlobCache[key];
      if(!url){
        var uid = key.slice(0, key.indexOf(":"));
        var version = key.slice(key.indexOf(":") + 1);
        var blob = await readStoredAvatar(uid, version);
        if(!blob){
          try{
            var res = await supabase.storage.from(AVATAR_BUCKET).download(avatarPath(uid));
            if(res.error || !res.data) return;
            blob = res.data;
            storeAvatar(uid, version, blob);
          }catch(err){ return; }
        }
        url = URL.createObjectURL(blob);
        avatarBlobCache[key] = url;
      }
      byKey[key].forEach(function(el){
        // The slot may have been re-rendered out from under this await with a
        // different (or no) version; only swap it if it still wants this one.
        if(el.isConnected && el.getAttribute("data-avatar-id")+":"+el.getAttribute("data-avatar-v") === key){
          el.innerHTML = '<img src="'+escapeAttr(url)+'" alt="">';
        }
      });
    }));
  }

  // Type and size are checked before anything else touches the file — no
  // point opening the crop modal for a file that is about to be rejected.
  function validateAvatarFile(file){
    if(!/^image\/(jpeg|png|webp)$/.test(file.type)){
      throw new Error("Choose a JPEG, PNG or WebP image.");
    }
    if(file.size > AVATAR_MAX_BYTES){
      throw new Error("That image is larger than 8MB. Choose a smaller one.");
    }
  }

  function loadImageFromFile(file){
    return new Promise(function(resolve, reject){
      var reader = new FileReader();
      reader.onerror = function(){ reject(new Error("That file couldn't be read.")); };
      reader.onload = function(){
        var img = new Image();
        img.onload = function(){ resolve(img); };
        img.onerror = function(){ reject(new Error("That file isn't a readable image.")); };
        img.src = reader.result;
      };
      reader.readAsDataURL(file);
    });
  }

  // Interactive drag-to-reposition, slide-to-zoom crop, opened on every photo
  // choice. The previous version picked an automatic centred square and
  // uploaded it — the one part of the picture nobody chose, and a group shot
  // or an off-centre face had no way to fix what got cut. Resolves a Blob on
  // "Use Photo", or null on Cancel/Escape/back — the caller treats null as
  // "nothing changed", the same as if no file had been picked.
  //
  // The default framing on open is the OLD behaviour exactly (a centred
  // cover-fit square, zoom at its minimum): choosing a photo and immediately
  // confirming produces the same result this modal replaces, so nothing about
  // an unattended upload changes — only that a person who wants control now
  // has it.
  var STAGE_PX = 300;
  var MAX_ZOOM = 3;

  function showAvatarCropper(file){
    return new Promise(function(resolve){
      var settled = false;
      // finish() just enters the close sequence; close()'s own `closed`
      // guard (below) is what makes a second call a no-op. A guard here too
      // would race it: it would flip `settled` before close()'s async
      // back()/popstate dance ever calls resolve(), and that dance's own
      // settle() checks the very same flag — so the promise would never
      // actually resolve.
      function finish(result){ close(result, false); }

      var overlay = document.createElement("div");
      overlay.className = "modal-overlay";
      var mid = "crop" + Math.random().toString(36).slice(2, 8);
      overlay.innerHTML =
        '<div class="modal-card crop-modal-card" role="dialog" aria-modal="true" ' +
             'aria-labelledby="' + mid + '-t">' +
          '<h3 class="modal-title" id="' + mid + '-t">Adjust your photo</h3>' +
          '<div class="crop-stage" id="' + mid + '-stage">' +
            '<img id="' + mid + '-img" alt="" draggable="false">' +
            '<div class="crop-mask"></div>' +
          '</div>' +
          '<div class="crop-zoom-row">' +
            '<svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><circle cx="10" cy="10" r="6.5"/><path d="M20 20l-4.8-4.8"/></svg>' +
            '<input type="range" id="' + mid + '-zoom" min="1" max="' + MAX_ZOOM + '" step="0.01" value="1" aria-label="Zoom">' +
            '<svg width="19" height="19" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><circle cx="10" cy="10" r="6.5"/><path d="M20 20l-4.8-4.8"/><path d="M10 7.5v5M7.5 10h5"/></svg>' +
          '</div>' +
          '<p class="crop-hint">Drag to reposition, slide to zoom.</p>' +
          '<div class="modal-actions">' +
            '<button type="button" class="btn ghost crop-cancel">Cancel</button>' +
            '<button type="button" class="btn crop-confirm" disabled>Use Photo</button>' +
          '</div>' +
        '</div>';
      dialogRoot().appendChild(overlay);
      requestAnimationFrame(function(){ overlay.classList.add("show"); });

      var bgRoot = document.getElementById("appShell").style.display !== "none"
        ? document.getElementById("appShell") : document.getElementById("authScreen");
      bgRoot.setAttribute("aria-hidden", "true");

      var previouslyFocused = document.activeElement;
      var card = overlay.querySelector(".modal-card");
      var stage = overlay.querySelector(".crop-stage");
      var imgEl = overlay.querySelector(".crop-stage img");
      var zoomInput = overlay.querySelector('input[type="range"]');
      var confirmBtn = overlay.querySelector(".crop-confirm");
      var cancelBtn = overlay.querySelector(".crop-cancel");

      // Natural size, base (cover-fit) scale, and the pan/zoom state the
      // stage renders from. baseScale is the minimum scale at which the image
      // fully covers the square stage — zoomInput's own 1..MAX_ZOOM range is
      // a multiplier ON TOP of it, so the slider means the same thing
      // regardless of the source photo's resolution.
      var natW = 0, natH = 0, baseScale = 1, scale = 1, tx = 0, ty = 0;

      function clampPan(){
        var w = natW * scale, h = natH * scale;
        var minX = Math.min(0, STAGE_PX - w), maxX = 0;
        var minY = Math.min(0, STAGE_PX - h), maxY = 0;
        tx = Math.max(minX, Math.min(maxX, tx));
        ty = Math.max(minY, Math.min(maxY, ty));
      }
      function applyTransform(){
        imgEl.style.transform = "translate(" + tx + "px," + ty + "px) scale(" + scale + ")";
      }
      // Keeps the point currently at the stage's centre fixed in image space
      // while the zoom slider changes scale — without this, zooming in feels
      // like it drags the photo toward a corner instead of toward whatever
      // the person is actually looking at.
      function setScale(nextScale){
        var cx = (STAGE_PX / 2 - tx) / scale;
        var cy = (STAGE_PX / 2 - ty) / scale;
        scale = nextScale;
        tx = STAGE_PX / 2 - cx * scale;
        ty = STAGE_PX / 2 - cy * scale;
        clampPan();
        applyTransform();
      }

      loadImageFromFile(file).then(function(img){
        natW = img.naturalWidth; natH = img.naturalHeight;
        baseScale = STAGE_PX / Math.min(natW, natH);
        imgEl.src = img.src;
        imgEl.style.width = natW + "px";
        imgEl.style.height = natH + "px";
        scale = baseScale;
        tx = (STAGE_PX - natW * scale) / 2;
        ty = (STAGE_PX - natH * scale) / 2;
        applyTransform();
        confirmBtn.disabled = false;
      }).catch(function(err){
        showToast(err.message || "That image couldn't be used.", "error");
        finish(null);
      });

      // Pointer Events cover mouse, touch and pen with one listener set —
      // dragging to reposition on a phone is at least as likely as on desktop
      // for a photo picker.
      var dragging = false, startX = 0, startY = 0, startTx = 0, startTy = 0;
      function onPointerDown(ev){
        if(!confirmBtn || confirmBtn.disabled) return;
        dragging = true;
        stage.classList.add("dragging");
        stage.setPointerCapture(ev.pointerId);
        startX = ev.clientX; startY = ev.clientY; startTx = tx; startTy = ty;
      }
      function onPointerMove(ev){
        if(!dragging) return;
        tx = startTx + (ev.clientX - startX);
        ty = startTy + (ev.clientY - startY);
        clampPan();
        applyTransform();
      }
      function onPointerUp(ev){
        if(!dragging) return;
        dragging = false;
        stage.classList.remove("dragging");
        try{ stage.releasePointerCapture(ev.pointerId); }catch(e){}
      }
      stage.addEventListener("pointerdown", onPointerDown);
      stage.addEventListener("pointermove", onPointerMove);
      stage.addEventListener("pointerup", onPointerUp);
      stage.addEventListener("pointercancel", onPointerUp);

      zoomInput.addEventListener("input", function(){
        setScale(baseScale * parseFloat(zoomInput.value));
      });

      function focusable(){
        return Array.from(card.querySelectorAll('button, [href], input, select, textarea, [tabindex]:not([tabindex="-1"])'))
          .filter(function(el){ return !el.disabled && el.offsetParent !== null; });
      }

      var closed = false;
      history.pushState({ledgerModal:true}, "");
      function onPopState(){ close(null, true); }
      window.addEventListener("popstate", onPopState);

      function close(result, fromPopState){
        if(closed) return;
        closed = true;
        window.removeEventListener("popstate", onPopState);
        document.removeEventListener("keydown", onKey);
        bgRoot.removeAttribute("aria-hidden");
        overlay.classList.remove("show");
        setTimeout(function(){
          overlay.remove();
          if(previouslyFocused && typeof previouslyFocused.focus === "function"){
            previouslyFocused.focus();
          }
        }, 180);
        if(fromPopState){
          settled = true;
          resolve(result);
        } else {
          // history.back()'s popstate fires on a later task, not immediately.
          // A fallback timer guards the case it never fires at all (this
          // being the first entry in the tab's history is the real case;
          // see the identical guard in showConfirm above). Without it, an
          // awaited showAvatarCropper() call could simply hang forever.
          function settle(){
            if(settled) return;
            settled = true;
            window.removeEventListener("popstate", onOwnBack);
            clearTimeout(fallback);
            resolve(result);
          }
          function onOwnBack(){ settle(); }
          window.addEventListener("popstate", onOwnBack);
          var fallback = setTimeout(settle, 1000);
          history.back();
        }
      }

      function onKey(ev){
        if(ev.key === "Escape"){ ev.preventDefault(); finish(null); return; }
        if(ev.key === "Tab"){
          var items = focusable();
          if(!items.length) return;
          var first = items[0], last = items[items.length - 1];
          if(ev.shiftKey && document.activeElement === first){ ev.preventDefault(); last.focus(); }
          else if(!ev.shiftKey && document.activeElement === last){ ev.preventDefault(); first.focus(); }
        }
      }
      document.addEventListener("keydown", onKey);

      cancelBtn.addEventListener("click", function(){ finish(null); });
      overlay.addEventListener("click", function(ev){ if(ev.target === overlay) finish(null); });

      confirmBtn.addEventListener("click", function(){
        confirmBtn.disabled = true;
        try{
          // The exact inverse of the transform the stage is showing: the
          // source rectangle, in the original photo's own pixel coordinates,
          // that the visible circle currently frames.
          var sx = -tx / scale, sy = -ty / scale, sSide = STAGE_PX / scale;
          var canvas = document.createElement("canvas");
          canvas.width = canvas.height = AVATAR_PX;
          var ctx = canvas.getContext("2d");
          ctx.drawImage(imgEl, sx, sy, sSide, sSide, 0, 0, AVATAR_PX, AVATAR_PX);
          canvas.toBlob(function(blob){
            if(!blob){
              showToast("That image couldn't be processed.", "error");
              confirmBtn.disabled = false;
              return;
            }
            finish(blob);
          }, "image/jpeg", 0.82);
        }catch(err){
          showToast("That image couldn't be processed.", "error");
          confirmBtn.disabled = false;
        }
      });

      // confirmBtn starts disabled (nothing has loaded yet), so it is not a
      // valid initial focus target — Cancel is the first real one.
      requestAnimationFrame(function(){ cancelBtn.focus(); });
    });
  }

  // Existing localStorage photos predate this migration and cannot follow
  // their owner to Storage on their own — the server has no way to learn
  // about bytes that only ever lived in one browser. One-time, best-effort:
  // if this account has no shared photo yet but this browser is holding the
  // old local one, upload it once so the person who already set a photo
  // doesn't appear to have lost it. Never blocks sign-in; a failure here
  // just leaves the old local copy in place for next time.
  async function migrateLocalAvatarIfAny(){
    if(!currentProfile || currentProfile.avatar_updated_at) return;
    var legacyKey = "attendance_avatar_v1_" + currentProfile.id;
    var dataUrl = safeGet(legacyKey);
    if(!dataUrl) return;
    try{
      var blob = await (await fetch(dataUrl)).blob();
      var up = await supabase.storage.from(AVATAR_BUCKET)
        .upload(avatarPath(currentProfile.id), blob, {upsert:true, contentType:"image/jpeg", cacheControl:"3600"});
      if(up.error) return;
      var stamp = new Date().toISOString();
      var save = await supabase.from("profiles")
        .update({avatar_updated_at: stamp}).eq("id", currentProfile.id);
      if(save.error) return;
      currentProfile.avatar_updated_at = stamp;
      avatarBlobCache[currentProfile.id + ":" + stamp] = URL.createObjectURL(blob);
      storeAvatar(currentProfile.id, stamp, blob);
      localStorage.removeItem(legacyKey);
      refreshAvatars();
    }catch(err){ /* best-effort; the local copy just stays for next time */ }
  }

  // Repaints every surface that shows your face after the photo changes.
  function refreshAvatars(){
    renderIdentityChrome();
    var settingsAvatar = document.getElementById("settingsAvatar");
    if(settingsAvatar && currentProfile){
      var key = avatarCacheKey(currentProfile);
      var cached = key ? avatarBlobCache[key] : null;
      if(currentProfile.avatar_updated_at){
        settingsAvatar.setAttribute("data-avatar-id", currentProfile.id);
        settingsAvatar.setAttribute("data-avatar-v", String(currentProfile.avatar_updated_at));
        settingsAvatar.innerHTML = cached
          ? '<img src="'+escapeAttr(cached)+'" alt="">'
          : escapeHtml(initialsOf(currentProfile.full_name || currentProfile.email));
      } else {
        settingsAvatar.removeAttribute("data-avatar-id");
        settingsAvatar.removeAttribute("data-avatar-v");
        settingsAvatar.innerHTML = escapeHtml(initialsOf(currentProfile.full_name || currentProfile.email));
      }
      var removeBtn = document.getElementById("photoRemoveBtn");
      if(removeBtn) removeBtn.style.display = currentProfile.avatar_updated_at ? "" : "none";
    }
    // The Overview portrait is the largest place a photo appears, and it was the
    // one place this function did not reach: after saving, the header, the rail
    // and the Settings preview all showed the new picture while the portrait
    // kept the monogram until something else happened to repaint it.
    renderPersonCard();
    // The Team roster draws your own card from the same store.
    if(document.querySelector('.tab-btn[data-tab="team"].active')) renderTeamCards();
    hydrateAvatars();
  }

  // Saving a display name. profiles.full_name is the only column the API grants
  // an authenticated user on their own row (migration 20260815012052) — role,
  // id and email are revoked at the grant and blocked again by a trigger — so
  // this is a one-column write and nothing here needs to guard the rest.
  onId("displayNameForm", "submit", async function(ev){
    ev.preventDefault();
    if(!currentProfile || !currentUser) return;
    var input = document.getElementById("displayNameInput");
    var btn = document.getElementById("displayNameSave");
    var name = input.value.trim().replace(/\s+/g, " ");

    if(!name){
      showToast("Enter a name, or your email address stands in for one.", "error");
      input.focus();
      return;
    }
    if(name === (currentProfile.full_name || "")){
      showToast("That is already your name.", "info");
      return;
    }

    btn.disabled = true;
    var label = btn.textContent;
    btn.textContent = "Saving…";
    try{
      var res = await supabase.from("profiles")
        .update({full_name: name}).eq("id", currentUser.id);
      if(res.error) throw res.error;
      currentProfile.full_name = name;
      // Every surface that renders a name off currentProfile, in one place: the
      // greeting and rail block, the Overview portrait, the viewer switcher's
      // own entry, and the roster if it is on screen. Missing one is how the
      // photo ended up updating everywhere except the portrait.
      renderIdentityChrome();
      renderPersonCard();
      refreshSettingsPanel();
      // The switcher is built from allProfiles, which is a cache. Patch the one
      // entry and its option rather than re-querying every profile to learn a
      // name we just wrote ourselves.
      var mine = allProfiles.find(function(p){ return p.id === currentUser.id; });
      if(mine){
        mine.full_name = name;
        var opt = document.querySelector('#viewerSelect option[value="'+currentUser.id+'"]');
        if(opt) opt.textContent = "Me — " + name + (mine.role === "admin" ? " (Admin)" : "");
      }
      if(document.querySelector('.tab-btn[data-tab="team"].active')) renderTeamCards();
      showToast("Name updated.", "success");
    }catch(err){
      showToast(friendlyError(err) || "Couldn't save that name.", "error");
    }finally{
      btn.disabled = false;
      btn.textContent = label;
    }
  });

  onId("photoChooseBtn", "click", function(){
    document.getElementById("photoInput").click();
  });

  onId("photoInput", "change", async function(){
    var file = this.files && this.files[0];
    // Reset immediately so re-picking the same file still fires a change event.
    this.value = "";
    if(!file || !currentProfile || !currentUser) return;
    try{
      validateAvatarFile(file);
    }catch(err){
      showToast(err.message, "error");
      return;
    }
    // The crop modal, not an automatic centre crop — see showAvatarCropper()
    // for why. null means Cancel/Escape/back; nothing changed, so nothing
    // uploads and the button never even shows "Uploading…".
    var blob = await showAvatarCropper(file);
    if(!blob) return;
    var btn = document.getElementById("photoChooseBtn");
    btn.disabled = true;
    var label = btn.textContent;
    btn.textContent = "Uploading…";
    try{
      var up = await supabase.storage.from(AVATAR_BUCKET)
        .upload(avatarPath(currentUser.id), blob, {upsert:true, contentType:"image/jpeg", cacheControl:"3600"});
      if(up.error) throw up.error;
      var stamp = new Date().toISOString();
      var save = await supabase.from("profiles")
        .update({avatar_updated_at: stamp}).eq("id", currentUser.id);
      if(save.error) throw save.error;
      currentProfile.avatar_updated_at = stamp;
      // Seed the cache from the blob already in hand: the photo you just
      // uploaded is the one image on the page that would otherwise pay for a
      // download it does not need, since nothing else could have this bytes.
      avatarBlobCache[currentUser.id + ":" + stamp] = URL.createObjectURL(blob);
      storeAvatar(currentUser.id, stamp, blob);
      var mine = allProfiles.find(function(p){ return p.id === currentUser.id; });
      if(mine) mine.avatar_updated_at = stamp;
      refreshAvatars();
      showToast("Photo updated. Your team can see it.", "success");
    }catch(err){
      showToast(friendlyError(err) || err.message || "That image couldn't be used.", "error");
    }finally{
      btn.disabled = false;
      btn.textContent = label;
    }
  });

  onId("photoRemoveBtn", "click", async function(){
    if(!currentProfile || !currentUser) return;
    var ok = await showConfirm(
      "Remove your photo? Your team will see your initials instead.",
      {title:"Remove photo?", confirmText:"Remove", danger:true}
    );
    if(!ok) return;
    try{
      var rm = await supabase.storage.from(AVATAR_BUCKET).remove([avatarPath(currentUser.id)]);
      if(rm.error) throw rm.error;
      var save = await supabase.from("profiles")
        .update({avatar_updated_at: null}).eq("id", currentUser.id);
      if(save.error) throw save.error;
      currentProfile.avatar_updated_at = null;
      var mine = allProfiles.find(function(p){ return p.id === currentUser.id; });
      if(mine) mine.avatar_updated_at = null;
      refreshAvatars();
      showToast("Photo removed.", "success");
    }catch(err){
      showToast(friendlyError(err) || "Couldn't remove the photo.", "error");
    }
  });

  // ---------- Identity chrome ----------
  // Everything that shows who is signed in: the header greeting, the rail's
  // user block, and the two rail destinations only an admin may see. Called
  // from both the cold-start path and the role-refresh path so the two can
  // never drift apart.
  function firstNameOf(profile){
    var name = (profile && profile.full_name || "").trim();
    if(!name) return (profile && profile.email || "").split("@")[0];
    return name.split(/\s+/)[0];
  }


  // w[0] indexes by UTF-16 code unit, not character. Every emoji outside the
  // Basic Multilingual Plane is two code units (a surrogate pair) — a name
  // starting with one produced a lone, unpaired high surrogate as the
  // "initial", which renders as U+FFFD or nothing depending on the font,
  // wherever an avatar falls back to initials. Array.from splits on code
  // points instead, so the pair stays whole; the result may itself be an
  // emoji rather than a letter, which is what "the first character of the
  // name" actually is for a name that starts with one.
  function initialsOf(name){
    return String(name || "?").trim().split(/\s+/)
      .map(function(w){ return Array.from(w)[0] || ""; }).slice(0,2).join("").toUpperCase();
  }

  function renderIdentityChrome(){
    if(!currentProfile) return;
    greet();

    // The rail's avatar and the phone header's are the same picture.
    ["railUserAvatar", "headAvatar"].forEach(function(avatarId){
    var railAvatar = document.getElementById(avatarId);
    if(railAvatar){
      var key = avatarCacheKey(currentProfile);
      var cached = key ? avatarBlobCache[key] : null;
      if(currentProfile.avatar_updated_at){
        railAvatar.setAttribute("data-avatar-id", currentProfile.id);
        railAvatar.setAttribute("data-avatar-v", String(currentProfile.avatar_updated_at));
      } else {
        railAvatar.removeAttribute("data-avatar-id");
        railAvatar.removeAttribute("data-avatar-v");
      }
      railAvatar.innerHTML = cached
        ? '<img src="'+escapeAttr(cached)+'" alt="">'
        : escapeHtml(initialsOf(currentProfile.full_name || currentProfile.email));
      hydrateAvatars(railAvatar);
    }
    });
    var railName = document.getElementById("railUserName");
    if(railName) railName.textContent = currentProfile.full_name || currentProfile.email;
    var railRole = document.getElementById("railUserRole");
    if(railRole) railRole.textContent = isAdmin ? "Admin" : "Employee";

    var railTeam = document.getElementById("railTeamBtn");
    if(railTeam) railTeam.style.display = isAdmin ? "" : "none";
    var railAdmin = document.getElementById("railAdminBtn");
    if(railAdmin) railAdmin.style.display = isAdmin ? "" : "none";
    // Showing/hiding Team and Admin shifts every rail-item below them, so the
    // shared indicator bar needs to catch up even when no tab switch fired.
    positionRailIndicator();
  }

  // Re-syncs UI after the signed-in user's own role changes (e.g. self-demotion),
  // without requiring a full sign-out/sign-in.
  async function refreshCurrentProfile(){
    try{
      var res = await supabase.from("profiles").select("*").eq("id", currentUser.id).single();
      if(res.error) throw res.error;
      currentProfile = res.data;
    }catch(err){ return; }

    isAdmin = currentProfile.role === "admin";
    refreshAvatars();

    if(isAdmin){
      document.getElementById("viewerSwitchWrap").style.display = "flex";
      document.getElementById("teamTabBtn").style.display = "";
      document.getElementById("adminBtn").style.display = "";
      document.getElementById("teamBtn").style.display = "";
      layoutBottomNav();
    } else {
      document.getElementById("viewerSwitchWrap").style.display = "none";
      document.getElementById("teamTabBtn").style.display = "none";
      document.getElementById("adminBtn").style.display = "none";
      document.getElementById("teamBtn").style.display = "none";
      layoutBottomNav();
      if(viewedUserId !== currentUser.id){
        viewedUserId = currentUser.id;
        viewedProfile = currentProfile;
        await loadDataForViewedUser();
      } else {
        // loadDataForViewedUser() (and the renderAll() it calls) only run
        // above when the viewed person actually changes — but a
        // self-demotion while already viewing yourself still changes
        // isAdmin, which the Settings tab's "Apply to everyone" row depends
        // on, so it needs its own refresh here.
        refreshSettingsPanel();
      }
      // Leave any admin-only tab the demoted user is standing on. Hiding the
      // button alone would leave the panel — roles, the audit log, everyone's
      // accounts — on screen until they happened to click elsewhere.
      var activeTab = document.querySelector(".tab-btn.active");
      var activeName = activeTab && activeTab.getAttribute("data-tab");
      if(activeName === "team" || activeName === "admin"){
        document.querySelector('.tab-btn[data-tab="log"]').click();
      }
    }
    updateViewingBanner();
    setTimeout(updateTabsScrollHint, 0);
  }

  // ---------- Team roster ----------
  // Every figure here is computed against the person's OWN schedule. The old
  // version ran everyone's entries through whichever settings the viewer
  // happened to be holding, so a Sun–Thu admin looking at a Mon–Fri employee
  // saw a target, a shortfall and a punctuality record for a week that employee
  // does not work.
  var teamMonth = null;          // "YYYY-MM"; null until first render
  var teamSettingsCache = null;  // user_id -> normalised settings
  var teamRowsCache = [];        // [{profile, summary, today, settings}]
  // Same guard as loadDataForViewedUser's loadGeneration, for the same
  // reason: renderTeam() awaits a network fetch, and Prev/Next Month can be
  // clicked again before it lands. Without this, a slow response for a month
  // already navigated away from can resolve after a faster later one and
  // silently overwrite the screen — the header still naming the month you're
  // looking at while the cards and totals underneath it are someone else's.
  var teamLoadGeneration = 0;

  async function loadTeamSettings(){
    if(teamSettingsCache) return teamSettingsCache;
    var map = {};
    try{
      var res = await supabase.from("user_settings").select("user_id,settings");
      if(res.error) throw res.error;
      (res.data || []).forEach(function(r){ map[r.user_id] = normalizeSettings(r.settings); });
    }catch(err){
      // Fall through with what we have: everyone without a row is measured
      // against the defaults, which is exactly what the app does for them too.
    }
    teamSettingsCache = map;
    return map;
  }

  // summarize(), computeEntry() and scheduleFor() all read `settings` -- the
  // first from this file, the other two from src/schedule.js, which reaches it
  // through the getter it was built with. Rather than change the signature of
  // functions the regression suite extracts verbatim, swap the value for the
  // duration of one synchronous call. Nothing awaits in between, so nothing
  // else can observe the swap.
  //
  // The getter is what keeps that true across the module boundary: schedule.js
  // reads whatever is current when it is called, so it sees the swap without
  // knowing it happened. Hand that module a settings object instead, or let it
  // hold its own copy, and these three functions would go on looking correct
  // while reporting one person's hours against another's working week.
  // tests/regression/settings-swap.js exists to fail if that ever changes.
  function summarizeAs(personSettings, rows){
    var saved = settings;
    settings = personSettings;
    try { return summarize(rows); }
    finally { settings = saved; }
  }
  function scheduledFor(personSettings, dateStr){
    var saved = settings;
    settings = personSettings;
    try { return isScheduled(dateStr); }
    finally { settings = saved; }
  }
  function computeEntryAs(personSettings, entry){
    var saved = settings;
    settings = personSettings;
    try { return computeEntry(entry); }
    finally { settings = saved; }
  }

  // Reading order for the roster's default sort: still working, then finished,
  // then legitimately not working today, then nothing logged at all. "Off" and
  // an excused day sit above "not logged today" because they are answers --
  // that person is not expected in — while "not logged" is the absence of one,
  // and the only row on this list anybody needs to chase.
  var TEAM_STATUS_RANK = {in:0, done:1, away:1, excused:2, off:3, missing:4};

  // What that person is doing today — the question a roster is actually opened
  // to answer, and one the old three-number row could not answer at all.
  function teamStatus(rows, personSettings){
    var today = todayStr();
    var e = rows.find(function(r){ return r.date === today; });
    if(e && e.clockIn && !e.clockOut) return {cls:"in", label:"Clocked in"};
    if(e && EXCUSED_TYPES.indexOf(e.type) !== -1)
      return {cls:"excused", label:typeLabel(e.type)};
    if(e && e.clockIn && e.clockOut) return {cls:"done", label:"Done today"};
    // A remote, trip or training day logged without clock times: accounted
    // for and working elsewhere. It fell through to "Not logged today".
    if(e && !e.clockIn && NO_TARGET_TYPES.indexOf(e.type) !== -1)
      return {cls:"away", label:typeLabel(e.type)};
    if(!scheduledFor(personSettings, today)) return {cls:"off", label:"Day off"};
    // "Not logged" alone read as a verdict on the whole card — which sits
    // right above real monthly totals ("32h 5m worked · 133% of target"),
    // so a person with a strong month still carried a badge that looked
    // like it was denying that. Naming "today" makes it unambiguous this
    // pill answers a different, narrower question than the rest of the card.
    return {cls:"missing", label:"Not logged today"};
  }

  async function renderTeam(){
    if(!isAdmin) return;
    var gen = ++teamLoadGeneration;
    var list = document.getElementById("teamList");
    var empty = document.getElementById("teamEmpty");
    if(!teamMonth) teamMonth = monthKey(todayStr());
    document.getElementById("teamMonthLabel").textContent = monthLabel(teamMonth);
    // Nobody has attendance in the future; stop the arrow rather than let it
    // walk into empty months.
    document.getElementById("teamNextMonth").disabled = teamMonth >= monthKey(todayStr());

    list.innerHTML = '<p class="empty-state" style="padding:24px 0;">Loading team…</p>';
    empty.style.display = "none";
    document.getElementById("teamSummary").hidden = true;

    var byUser = {};
    try{
      // Scoped to the month being displayed, with an explicit column list.
      // This previously fetched every entry in the database — all users, all
      // history — on every visit to the tab, then discarded ~everything client
      // side. Besides the bandwidth, an unbounded select risks PostgREST's row
      // cap silently truncating the result, which would under-report someone's
      // hours with no error at all.
      var monthStart = teamMonth + "-01";
      var mp = teamMonth.split("-");
      var monthEnd = dateToStr(new Date(+mp[0], +mp[1], 0)); // last day of month
      // updated_at powers the activity sidebar below — added to this same
      // query rather than a second one, since it's already scoped to exactly
      // the entries that feed it.
      var res = await supabase.from("entries")
        .select("user_id,date,clock_in,clock_out,type,updated_at")
        .gte("date", monthStart).lte("date", monthEnd);
      if(gen !== teamLoadGeneration) return;   // a later navigation already owns the screen
      if(res.error) throw res.error;
      (res.data || []).forEach(function(row){
        if(!byUser[row.user_id]) byUser[row.user_id] = [];
        var entry = rowToEntry(row);
        entry.updatedAt = row.updated_at;
        byUser[row.user_id].push(entry);
      });
    }catch(err){
      if(gen !== teamLoadGeneration) return;
      list.innerHTML = "";
      empty.textContent = "Couldn't load team data: " + friendlyError(err);
      empty.style.display = "block";
      return;
    }

    var settingsByUser = await loadTeamSettings();
    if(gen !== teamLoadGeneration) return;

    teamRowsCache = allProfiles.map(function(p){
      var rows = byUser[p.id] || [];
      var own = settingsByUser[p.id] || normalizeSettings({});
      return {
        profile: p,
        rows: rows,
        settings: own,
        summary: summarizeAs(own, rows),
        status: teamStatus(rows, own),
        configured: !!settingsByUser[p.id]
      };
    });

    renderTeamCards(true);
    renderTeamActivity();
  }

  // Who did what most recently, across the whole team for the displayed
  // month — every logged/updated entry, flattened across teamRowsCache and
  // sorted by updated_at, newest first. Unaffected by the roster's own
  // search/sort (this answers a different question), so it lives in
  // renderTeam() rather than renderTeamCards().
  function renderTeamActivity(){
    var list = document.getElementById("teamActivityList");
    var empty = document.getElementById("teamActivityEmpty");
    if(!list || !empty) return;

    var events = [];
    teamRowsCache.forEach(function(t){
      t.rows.forEach(function(e){
        if(!e.updatedAt) return;
        events.push({profile: t.profile, entry: e, settings: t.settings});
      });
    });
    events.sort(function(a, b){ return new Date(b.entry.updatedAt) - new Date(a.entry.updatedAt); });
    events = events.slice(0, 8);

    empty.style.display = events.length ? "none" : "block";
    // With nothing to show, the rail was a 240px column standing empty beside
    // the full height of the roster. The roster takes the width back and the
    // card drops below it, where one line of "nothing yet" costs nothing.
    var layout = document.querySelector(".team-layout");
    if(layout) layout.classList.toggle("no-activity", !events.length);
    list.innerHTML = events.map(function(ev){
      var p = ev.profile, e = ev.entry;
      var name = p.full_name || p.email;
      var c = computeEntryAs(ev.settings, e);
      var desc;
      if((e.type || "regular") !== "regular"){
        desc = "Logged " + typeLabel(e.type);
      } else if(e.clockIn && e.clockOut){
        desc = "Clocked out at " + formatTime12(e.clockOut) +
          (c.workedMin !== null ? " · " + minutesToHoursStr(c.workedMin) + " worked" : "");
      } else if(e.clockIn){
        desc = "Clocked in at " + formatTime12(e.clockIn);
      } else {
        desc = "Logged " + fmtDateShort(e.date);
      }
      return '<div class="activity-row">'+
        avatarSlotHtml(p)+
        '<div class="activity-row-body">'+
          '<div class="activity-row-head">'+
            '<span class="activity-row-name" dir="auto">'+escapeHtml(name)+'</span>'+
            '<span class="activity-row-time">'+fmtRelative(e.updatedAt)+'</span>'+
          '</div>'+
          '<p class="activity-row-desc">'+escapeHtml(desc)+'</p>'+
        '</div>'+
      '</div>';
    }).join("");
    hydrateAvatars(list);
  }

  // entering: true only when this call is drawing a genuinely new set of
  // people to look at — a month change or a sort change — not the search
  // box, which calls this on every keystroke. Re-playing a stagger entrance
  // on every keystroke would turn typing into a flicker; a changed month or
  // sort order is infrequent enough, and different enough data, to earn one.
  function renderTeamCards(entering){
    var list = document.getElementById("teamList");
    var empty = document.getElementById("teamEmpty");
    var summaryEl = document.getElementById("teamSummary");
    var term = (document.getElementById("teamSearch").value || "").trim().toLowerCase();
    var sort = document.getElementById("teamSort").value;

    if(!teamRowsCache.length){
      list.innerHTML = "";
      empty.textContent = "No other users have registered yet.";
      empty.style.display = "block";
      summaryEl.hidden = true;
      return;
    }

    // The summary covers the whole team, not the filtered view — a search box
    // should not appear to change the month's totals.
    var totals = teamRowsCache.reduce(function(a, t){
      a.worked += t.summary.workedSum;
      a.target += t.summary.targetSum;
      // Days a half-day leave counts half in, the same as each person's own
      // average (see dayWeight in summarize()): both the Days Logged tile and
      // the average beside it read this.
      a.weight += t.summary.dayWeight;
      if(t.status.cls === "in") a.inNow++;
      return a;
    }, {worked:0, target:0, weight:0, inNow:0});

    // Same figures the flat summary bar showed, but as the stat-card Overview
    // itself leads with — icon + label, a tabular-nums headline, one detail
    // line. Two of the five reuse Overview's own icons (the calendar for a
    // day count, the ledger circle for a worked-vs-target total) on purpose:
    // it is the same kind of number, so it earns the same glyph.
    summaryEl.hidden = false;
    summaryEl.innerHTML = [
      {
        icon:'<circle cx="8.5" cy="8.5" r="3"/><path d="M3.5 20c0-3.5 2.2-6 5-6s5 2.5 5 6"/><circle cx="16" cy="9" r="2.3"/><path d="M14.7 14.2c2.2.5 3.8 2.5 3.8 5.8"/>',
        // Dropped on a phone (see .team-stats in index.html): the roster it
        // counts starts one swipe below it, and losing it is what turns an
        // orphaned five-tile grid into an even four.
        cls:"only-wide",
        label:"People", value:String(teamRowsCache.length), detail:"On the roster"
      },
      {
        icon:'<circle cx="12" cy="12" r="8.5"/><path d="M12 7.5v5l3.5 2"/>',
        label:"Clocked In Now", value:String(totals.inNow), detail:totals.inNow ? "Right now" : "Nobody right now"
      },
      {
        icon:'<rect x="3.5" y="4.5" width="17" height="16" rx="2"/><path d="M3.5 9.5h17M8 3v3M16 3v3"/>',
        label:"Days Logged", value:fmtDayCount(totals.weight), detail:"Across the team"
      },
      // Hours per logged day across the team, not the month's running total.
      // Same reasoning as the per-person figure on each row, and deliberately
      // the same measure, so the tile and the rows under it can be read
      // against each other: this is the line every name in the roster is
      // above or below. A total could not be — it grows with the size of the
      // team and with how far into the month it is, so it says nothing a
      // person's own row can be compared to. Named "Avg / Day" like the rows
      // under it and every other screen: it was "Avg Hours / Day", one of four
      // spellings of the one figure (with "Avg/Day" and "Average / Day").
      //
      // Keeps the ledger circle rather than taking Overview's calendar, which
      // is what Overview marks its own Avg / Day with: in THIS row the
      // calendar is already Days Logged, and two tiles under one glyph would
      // cost more than the cross-tab echo gains. Ledger is hours, calendar is
      // days, which is the distinction that matters here.
      {
        icon:'<circle cx="12" cy="12" r="8"/><path d="M9 12h6M9 9.5h6M9 14.5h4"/>',
        label:"Avg / Day",
        value: totals.weight ? minutesToHoursStr(Math.round(totals.worked / totals.weight)) : "—",
        detail: totals.weight
          ? "Of " + minutesToHoursStr(Math.round(totals.target / totals.weight)) + " target"
          : "Nobody logged time yet"
      },
      // Share of target HOURS worked over the days people logged, not a
      // day-count rate ("Target Met Rate" read as how often the target was
      // met, a different number entirely). Floored, not rounded — see the
      // note by pMetRate above for why. Shortfall's figure was also called
      // Target Hours Met, but it counts a workday with no entry as a full day
      // short, so for the same person and month the two could read 100% and
      // 85% under one name. It is "Workday Hours Met" there now (2026-11-19).
      {
        icon:'<circle cx="12" cy="12" r="8"/><circle cx="12" cy="12" r="4.3"/><circle cx="12" cy="12" r=".8" fill="currentColor"/>',
        // Not "Team-wide": targetSum only accumulates over people who logged
        // something, so anyone with no entries leaves the denominator entirely
        // and a roster of thirty where two logged reads "100% — Team-wide".
        // Say who the figure actually covers.
        label:"Target Hours Met", value:totals.target ? Math.floor((totals.worked/totals.target)*100)+"%" : "—",
        detail:(function(){
          var counted = teamRowsCache.filter(function(t){ return t.summary.targetSum > 0; }).length;
          if(!totals.target) return "Nobody logged time yet";
          return counted === teamRowsCache.length
            ? "Across everyone"
            : "Across the " + counted + " who logged time";
        })()
      }
    ].map(function(c){
      return '<div class="stat-card'+(c.cls ? " "+c.cls : "")+'">'+
        '<p class="stat-label"><svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round">'+c.icon+'</svg>'+c.label+'</p>'+
        '<p class="stat-value">'+c.value+'</p>'+
        '<p class="stat-detail">'+c.detail+'</p>'+
      '</div>';
    }).join("");

    var shown = teamRowsCache.filter(function(t){
      if(!term) return true;
      return ((t.profile.full_name || "") + " " + (t.profile.email || "")).toLowerCase().indexOf(term) !== -1;
    });

    shown.sort(function(a, b){
      if(sort === "active"){
        var r = TEAM_STATUS_RANK[a.status.cls] - TEAM_STATUS_RANK[b.status.cls];
        if(r) return r;
        // Inside a group, whoever has more of the month behind them first.
        // This is what separates the two readings of "hasn't logged": someone
        // with no entry today but twelve days this month is not the same as
        // someone who has never logged anything, and the second belongs at
        // the very bottom.
        if(a.summary.dayWeight !== b.summary.dayWeight){
          return b.summary.dayWeight - a.summary.dayWeight;
        }
        return (a.profile.full_name || a.profile.email || "")
          .localeCompare(b.profile.full_name || b.profile.email || "");
      }
      if(sort === "worked") return b.summary.workedSum - a.summary.workedSum;
      if(sort === "short")  return a.summary.diffSum - b.summary.diffSum;
      if(sort === "ontime"){
        var ar = a.summary.targetSum ? (a.summary.workedSum/a.summary.targetSum)*100 : null;
        var br = b.summary.targetSum ? (b.summary.workedSum/b.summary.targetSum)*100 : null;
        if(ar === null && br === null) return 0;
        if(ar === null) return 1;          // no target to measure against sorts last, not best
        if(br === null) return -1;
        return ar - br;
      }
      return (a.profile.full_name || a.profile.email || "")
        .localeCompare(b.profile.full_name || b.profile.email || "");
    });

    empty.style.display = shown.length ? "none" : "block";
    if(!shown.length) empty.textContent = "Nobody matches that search.";
    list.innerHTML = "";

    shown.forEach(function(t, i){
      var p = t.profile, s = t.summary;
      var name = p.full_name || p.email;
      // Floored, not rounded, so a bar/figure a few minutes short of target
      // never reads as a full "100%" — see the note by pMetRate for why.
      var pct = s.targetSum ? Math.min(100, Math.floor((s.workedSum / s.targetSum) * 100)) : 0;
      var barCls = !s.targetSum ? "" : (s.diffSum >= 0 ? " is-met" : (pct >= 90 ? "" : " is-short"));
      var diffCls = s.diffSum > 0 ? " over" : (s.diffSum < 0 ? " short" : "");
      var diffTxt = (s.diffSum > 0 ? "+" : "") + minutesToHoursStr(s.diffSum);

      var card = document.createElement("button");
      card.type = "button";
      card.className = "team-card";
      if(entering){
        // Capped at 8 steps so a long roster still finishes inside ~0.6s
        // rather than stacking indefinitely — see .team-card.entering below.
        card.classList.add("entering");
        card.style.animationDelay = (Math.min(i, 8) * 35) + "ms";
      }
      card.setAttribute("data-uid", p.id);
      card.setAttribute("aria-label", "Open " + name + "'s attendance for " + monthLabel(teamMonth));
      card.innerHTML =
        '<div class="team-card-head">'+
          avatarSlotHtml(p)+
          '<div class="team-info">'+
            // The badges used to sit inside this line. Being inline text they
            // wrapped with it, so at a card's width a two-word name broke
            // across lines with a pill wedged into the middle of it, and the
            // email lost most of its characters to whatever was left. Name and
            // address get the full width; the pills have their own row below.
            '<div class="team-name" dir="auto">'+escapeHtml(name)+'</div>'+
            // title, because .team-email truncates to one line: the full
            // address has to stay reachable on hover and to assistive tech.
            // Skipped entirely when there's no full_name to pair it with —
            // name already fell back to p.email above, and printing the same
            // address twice read as a rendering glitch, not an empty field.
            (p.full_name ? '<div class="team-email" dir="auto" title="'+escapeAttr(p.email)+'">'+escapeHtml(p.email)+'</div>' : '')+
          '</div>'+
        '</div>'+
        '<div class="team-tags">'+
          '<span class="team-status '+t.status.cls+'">'+escapeHtml(t.status.label)+'</span>'+
          (p.role === "admin" ? '<span class="admin-badge" data-i18n-ctx="role">Admin</span>' : '')+
          (t.configured ? '' : '<span class="admin-badge unconfigured">No schedule</span>')+
          // How many days the average beside it is an average OF. Only shown
          // on a phone, where the Days figure below is dropped; on a pointer
          // it is already in .team-card-figures and would be the same count
          // twice on one card.
          '<span class="team-daycount">'+dayCountLabel(s.dayWeight)+'</span>'+
        '</div>'+
        '<div class="team-card-numbers">'+
          '<div class="team-bar'+barCls+'"><span style="width:'+pct+'%"></span></div>'+
          '<div class="team-bar-note">'+
            (s.targetSum
              ? minutesToHoursStr(s.workedSum)+' of '+minutesToHoursStr(s.targetSum)+' target'+
                (s.incompleteDays ? ' · '+s.incompleteDays+' incomplete' : '')
              : 'No scheduled days')+
          '</div>'+
        '</div>'+
        // What the row leads with on a phone: hours per day worked, not the
        // month's running total. A total answers "how much time is on the
        // books", which is mostly a function of how many days someone has
        // logged so far — a person four days into the month always trails one
        // twelve days in, however they are actually doing. The average is the
        // comparable figure, and the day count beside it in .team-tags is the
        // weight to read it with. On a pointer both are already in
        // .team-card-figures, so this element is phone-only.
        '<div class="team-avg">'+
          (s.loggedDays
            ? minutesToHoursStr(s.avgMin)+'<span class="team-per">/day</span>'
            : '—')+
        '</div>'+
        // Named rather than positional: the phone keeps one of these four and
        // drops three, and picking them by nth-child would silently pick the
        // wrong ones the day a figure is added.
        '<div class="team-card-figures">'+
          '<div class="f-days"><div class="label">Days</div><div class="value">'+fmtDayCount(s.dayWeight)+'</div></div>'+
          '<div class="f-avg"><div class="label">Avg / Day</div><div class="value">'+(s.loggedDays ? minutesToHoursStr(s.avgMin) : "—")+'</div></div>'+
          '<div class="f-diff"><div class="label">Diff</div><div class="value'+diffCls+'">'+diffTxt+'</div></div>'+
          '<div class="f-pct"><div class="label">Target Hours Met</div><div class="value">'+
            (s.targetSum ? Math.floor((s.workedSum/s.targetSum)*100)+"%" : "—")+'</div></div>'+
        '</div>';
      list.appendChild(card);
    });
    hydrateAvatars(list);
  }

  onId("teamList", "click", function(ev){
    var card = ev.target.closest(".team-card");
    if(!card) return;
    var sel = document.getElementById("viewerSelect");
    sel.value = card.getAttribute("data-uid");
    sel.dispatchEvent(new Event("change"));
    activateTab("log");
  });
  // Wrapped, not passed directly: renderTeamCards's entering param would
  // otherwise receive the raw Event object from these listeners (always
  // truthy) and stagger-animate on every keystroke — the one case it's
  // meant to skip. Sort explicitly opts in; search explicitly does not.
  onId("teamSearch", "input", function(){ renderTeamCards(); });
  onId("teamSort", "change", function(){ renderTeamCards(true); });
  onId("teamPrevMonth", "click", function(){
    teamMonth = shiftMonth(teamMonth || monthKey(todayStr()), -1);
    renderTeam();
  });
  onId("teamNextMonth", "click", function(){
    var next = shiftMonth(teamMonth || monthKey(todayStr()), 1);
    if(next > monthKey(todayStr())) return;
    teamMonth = next;
    renderTeam();
  });
  function shiftMonth(key, delta){
    var p = key.split("-");
    var d = new Date(+p[0], +p[1] - 1 + delta, 1);
    return d.getFullYear() + "-" + pad2(d.getMonth() + 1);
  }

  // ---------- Admin panel ----------
  var adminUsersCache = [];

  function fmtBytes(n){
    if(!isFinite(n) || n <= 0) return "0 B";
    var units = ["B","KB","MB","GB","TB"], i = 0, v = n;
    while(v >= 1024 && i < units.length-1){ v /= 1024; i++; }
    return (v >= 10 || i === 0 ? Math.round(v) : v.toFixed(1)) + " " + units[i];
  }

  // Every caller but one asks about something that already happened, and for
  // those nothing here changed. The exception is a scheduled notification,
  // whose whole point is a time that has NOT arrived: a negative difference
  // fell through "less than a minute ago" and a send queued for next Tuesday
  // read "Just now", which is both wrong and the opposite of the truth.
  function fmtRelative(iso){
    if(!iso) return "Never";
    var then = new Date(iso), now = new Date();
    var diff = Math.round((now - then) / 60000);
    // Far enough either way and the date itself is easier to read than a span
    // of it, so that case answers before the direction is even considered.
    if(Math.abs(diff) >= 60 * 24 * 30){
      return fmtWith(then, {month:"short", day:"numeric", year:"numeric"});
    }
    if(diff < 0) return "in " + coarseDuration(-diff);
    if(diff < 1) return "Just now";
    return coarseDuration(diff) + " ago";
  }
  // The magnitude half of fmtRelative, shared by both directions so "3h" means
  // the same span whichever side of now it falls on.
  function coarseDuration(mins){
    if(mins < 60) return mins + "m";
    var hrs = Math.round(mins/60);
    if(hrs < 24) return hrs + "h";
    return Math.round(hrs/24) + "d";
  }

  // ---------- Export everything ----------
  // The project is on Supabase's free plan, which keeps no backups that can be
  // restored, and Settings > Backup & Data exports one person's own record. So
  // nothing held a copy of the team's records outside the live database: one
  // bad migration, one deleted account, one mistaken bulk delete, and the days
  // were gone. This is that copy, for an administrator to download.
  //
  // The tables a rebuild needs, as the database holds them: every account,
  // every entry, every schedule and the organisation settings. Not the
  // activity log, the crash reports or the notification history -- they record
  // what happened to the records rather than being them, and the activity log
  // alone would outweigh the rest.
  //
  // When it was last done is kept on this device, which is where the reminder
  // reads it: the Data & Backup row in the Admin menu says how long ago, and
  // turns to a warning once it has been a month.
  var BACKUP_AT_KEY = "attendance.orgBackupAt";
  var BACKUP_DUE_DAYS = 30;

  // The Data & Backup row says both halves of its section in one line: how
  // many records need fixing, then the backup. It asks for attention when
  // either does. Each half is painted when its own query answers.
  var healthToFix;              // undefined until the checks run; null if they couldn't
  var backupState = null;       // {said, due}
  function paintDataNav(){
    var parts = [];
    if(healthToFix === null) parts.push("Checks couldn't run");
    else if(healthToFix > 0) parts.push(healthToFix + " to fix");
    else if(healthToFix === 0) parts.push("All clear");
    if(backupState) parts.push(backupState.said);
    setNavDesc("cnavDescAdminData", parts.join(" · ") || "Records to fix, and a copy to keep",
      healthToFix > 0 || !!(backupState && backupState.due));
  }
  async function fetchAllRows(table, order){
    var all = [], from = 0;
    for(;;){
      var res = await supabase.from(table).select("*").order(order).range(from, from + ENTRIES_PAGE_SIZE - 1);
      if(res.error) throw res.error;
      var page = res.data || [];
      all = all.concat(page);
      if(page.length < ENTRIES_PAGE_SIZE) break;
      from += ENTRIES_PAGE_SIZE;
    }
    return all;
  }
  function refreshBackupStatus(){
    var at = +(safeGet(BACKUP_AT_KEY) || 0);
    var days = at ? Math.floor((Date.now() - at) / 86400000) : null;
    var due = days === null || days >= BACKUP_DUE_DAYS;
    // Short: it shares the nav row with the data checks' count.
    var said = days === null ? "No backup yet"
             : days === 0 ? "Backed up today"
             : "Backed up " + days + "d ago";
    backupState = {said: said, due: due};
    paintDataNav();
    var status = document.getElementById("exportAllStatus");
    if(status && !status.classList.contains("is-working")){
      status.textContent = days === null
        ? "No backup has been downloaded on this device."
        : "Last downloaded on this device " + fmtDate(dateToStr(new Date(at))) +
          (due ? " — over a month ago. Download a fresh copy." : ".");
      status.classList.toggle("is-due", due);
    }
  }
  async function exportEverything(){
    if(!isAdmin) return;
    var btn = document.getElementById("exportAllBtn");
    var status = document.getElementById("exportAllStatus");
    btn.disabled = true;
    status.classList.add("is-working");
    status.classList.remove("is-due");
    status.textContent = "Collecting every account's records…";
    try{
      var parts = await Promise.all([
        fetchAllRows("profiles", "id"),
        fetchAllRows("user_settings", "user_id"),
        fetchAllRows("entries", "id"),
        supabase.from("app_settings").select("*").eq("id", 1).maybeSingle()
      ]);
      if(parts[3].error) throw parts[3].error;
      var backup = {
        kind: "attendance-organisation-backup",
        version: 1,
        exportedAt: new Date().toISOString(),
        exportedBy: currentProfile && currentProfile.email || "",
        counts: {profiles: parts[0].length, user_settings: parts[1].length, entries: parts[2].length},
        app_settings: parts[3].data || null,
        profiles: parts[0],
        user_settings: parts[1],
        entries: parts[2]
      };
      download("attendance-organisation-backup-" + todayStr() + ".json",
        JSON.stringify(backup, null, 1), "application/json");
      safeSet(BACKUP_AT_KEY, String(Date.now()));
      status.classList.remove("is-working");
      refreshBackupStatus();
      showToast("Downloaded " + parts[2].length.toLocaleString(APP_LOCALE) + " entries from " +
        parts[0].length + (parts[0].length === 1 ? " account." : " accounts."), "success");
    }catch(err){
      status.classList.remove("is-working");
      refreshBackupStatus();
      showToast("Couldn't export everything: " + friendlyError(err), "error");
    }finally{
      btn.disabled = false;
    }
  }
  onId("exportAllBtn", "click", exportEverything);

  // Storage: the whole database, then table by table.
  async function renderAdminStats(){
    var res;
    refreshBackupStatus();   // said even when the figures below fail to load
    try{
      res = await supabase.rpc("admin_db_stats");
      if(res.error) throw res.error;
    }catch(err){
      showToast("Couldn't load the storage figures: " + friendlyError(err), "error");
      return;
    }
    var s = res.data || {};
    document.getElementById("adminStorageTotal").textContent = fmtBytes(s.db_size_bytes) + " in all.";
    var body = document.getElementById("adminTablesBody");
    body.innerHTML = "";
    (s.tables || []).forEach(function(t){
      var tr = document.createElement("tr");
      tr.innerHTML =
        "<td data-label='Table'><span class=\"cell-label\">Table</span>"+escapeHtml(t.name)+"</td>"+
        "<td class='num' data-label='Rows'><span class=\"cell-label\">Rows</span>"+Number(t.rows).toLocaleString(APP_LOCALE)+"</td>"+
        "<td class='num' data-label='Size'><span class=\"cell-label\">Size</span>"+fmtBytes(t.total_bytes)+"</td>";
      body.appendChild(tr);
    });
  }

  // Which users hold a user_settings row of their own. Anyone missing from this
  // set is running on the client-side fallback schedule — Sun–Thu 08:00–16:00 —
  // which means every figure the app shows them is measured against a week they
  // may not work. It is invisible from their side, so it is surfaced here.
  var adminSettingsOwners = null;   // null = not loaded yet, Set once fetched
  var adminScheduleKeys = {};       // user id -> scheduleKey of their own row
  var adminSettingsById = {};       // user id -> their settings, as saved

  async function loadAdminSettingsOwners(){
    try{
      var res = await supabase.from("user_settings").select("user_id,settings");
      if(res.error) throw res.error;
      adminSettingsOwners = new Set((res.data || []).map(function(r){ return r.user_id; }));
      adminScheduleKeys = {}; adminSettingsById = {};
      (res.data || []).forEach(function(r){
        adminSettingsById[r.user_id] = r.settings;
        try{ adminScheduleKeys[r.user_id] = scheduleKey(r.settings); }catch(e){ /* unreadable: no mark */ }
      });
    }catch(err){
      adminSettingsOwners = null;   // unknown, not "nobody" — don't flag everyone
      adminScheduleKeys = {};
    }
  }

  function isUnconfigured(u){
    return adminSettingsOwners ? !adminSettingsOwners.has(u.id) : false;
  }

  // Not on the Team Schedule: the same comparison Settings > Schedule makes
  // for its "Own schedule" pill. Unknown until both sides have loaded.
  function hasOwnSchedule(u){
    var key = adminScheduleKeys[u.id];
    return !!(teamSchedule && key && key !== scheduleKey(teamSchedule));
  }

  // drawAfter: a promise to wait for before drawing -- renderAdmin passes the
  // schedules' load, sent alongside this one, since the list marks who has no
  // schedule. Anyone else calls it bare and it draws as soon as it has the list.
  async function loadAdminPeople(drawAfter){
    var res;
    try{
      res = await supabase.rpc("admin_list_users");
      if(res.error) throw res.error;
    }catch(err){
      showToast("Couldn't load users: " + friendlyError(err), "error");
      return;
    }
    if(drawAfter) await drawAfter;
    adminUsersCache = res.data || [];
    fillAuditUserFilter();
    renderAdminPeople();
    renderNotifyPeopleList();
    // The notification history loads alongside this (renderAdmin) and takes
    // its names from this list. When it lands first -- a slow line -- every
    // recipient was drawn as "Unknown user" and stayed that way. Redraw it
    // from what it already fetched; no second request.
    if(notifyHistoryRows.length) paintNotifyHistory();
  }

  // Renders from the cache, so typing in the search box never re-queries.
  function renderAdminPeople(){
    var list = document.getElementById("adminUsersList");
    var empty = document.getElementById("adminUsersEmpty");
    var term = (document.getElementById("adminUserSearch").value || "").trim().toLowerCase();
    var filter = document.getElementById("adminUserFilter").value;

    var shown = adminUsersCache.filter(function(u){
      if(term){
        var hay = ((u.full_name || "") + " " + (u.email || "")).toLowerCase();
        if(hay.indexOf(term) === -1) return false;
      }
      if(filter === "admin") return u.role === "admin";
      if(filter === "user") return u.role !== "admin";
      if(filter === "deactivated") return !!u.deactivated;
      if(filter === "unconfigured") return isUnconfigured(u);
      if(filter === "own") return hasOwnSchedule(u);
      return true;
    });

    var admins = adminUsersCache.filter(function(u){ return u.role === "admin"; }).length;
    document.getElementById("adminUserCount").textContent =
      (shown.length === adminUsersCache.length
        ? adminUsersCache.length + " account" + (adminUsersCache.length === 1 ? "" : "s")
        : shown.length + " of " + adminUsersCache.length) +
      " · " + admins + " admin" + (admins === 1 ? "" : "s");

    empty.style.display = shown.length ? "none" : "block";
    list.innerHTML = "";

    shown.forEach(function(u){
      var isSelf = u.id === currentUser.id;
      var unconfigured = isUnconfigured(u);
      var name = u.full_name || u.email;
      var row = document.createElement("div");
      row.className = "admin-user-row" + (u.deactivated ? " is-deactivated" : "");
      row.setAttribute("data-uid", u.id);
      row.innerHTML =
        avatarSlotHtml(u)+
        '<div class="admin-user-main">'+
          // dir="auto" on the name and the address alone: the badges and the
          // counts beside them are the app's words, and get translated.
          '<div class="admin-user-name"><span dir="auto">'+escapeHtml(name)+'</span>'+
            (isSelf ? ' <span class="admin-badge role-you">You</span>' : '')+
            // Role used to be a two-button switch on every row. As a fact it
            // is binary and almost always the same value, so it reads better
            // as a mark on the minority that carries it than as a control
            // repeated once per person; changing it lives in the row menu.
            (u.role === "admin" ? ' <span class="admin-badge role-admin" data-i18n-ctx="role">Admin</span>' : '')+
            (u.deactivated ? ' <span class="admin-badge deactivated">Deactivated</span>' : '')+
            (unconfigured ? ' <span class="admin-badge unconfigured">No schedule</span>' : '')+
            // A mark on the few, like Admin: most people work to the Team
            // Schedule, and saying so on every row would be noise.
            (hasOwnSchedule(u) ? ' <span class="admin-badge own-schedule">Own schedule</span>' : '')+
          '</div>'+
          '<div class="admin-user-meta"'+
            // Both facts in the tooltip, because they genuinely differ and the
            // difference is worth being able to see: "signed in 27 days ago,
            // last used it today" describes a perfectly normal person on a
            // phone that never signs out.
            ' title="'+escapeAttr(
              "Last active " + fmtRelative(u.last_seen_at || u.last_sign_in_at) +
              " · Last signed in " + fmtRelative(u.last_sign_in_at))+'">'+
            '<span dir="auto">'+escapeHtml(u.email)+'</span> · '+
            // This once read "Last sign-in", and was named that honestly:
            // auth.users.last_sign_in_at moves only when someone
            // authenticates, so it could not answer "when did this person
            // last use the app" and the label was corrected to stop implying
            // it did. But the question an admin is actually asking — before
            // deactivating an account, say — was the one it stopped
            // answering, and a persistent session made the gap enormous: a
            // month of daily use produces no sign-in event at all. profiles
            // .last_seen_at is that fact (migration 20260909060549), and the
            // sign-in is still one hover away for when the distinction
            // matters.
            Number(u.entry_count).toLocaleString(APP_LOCALE)+' entries · Last active '+
            escapeHtml(fmtRelative(u.last_seen_at || u.last_sign_in_at))+
          '</div>'+
        '</div>'+
        '<button type="button" class="row-menu-btn" aria-haspopup="menu" aria-expanded="false"'+
          ' aria-label="Actions for '+escapeAttr(name)+'">'+KEBAB_ICON+'</button>';
      list.appendChild(row);
    });
    hydrateAvatars(list);
  }

  // ---------- The People row menu ----------
  // One menu, reused by every row, parented to the body. Six buttons per
  // person made the roster a wall of chrome and gave Delete — which destroys
  // the person and every entry they logged — the same pill, size and border
  // as Open Record. Body-parented because #tab-admin scrolls and
  // #tabContentCard is overflow:hidden: a popover inside the row is clipped
  // by both.
  var KEBAB_ICON = '<svg width="18" height="18" viewBox="0 0 24 24" fill="currentColor" aria-hidden="true">'+
    '<circle cx="12" cy="5" r="1.9"/><circle cx="12" cy="12" r="1.9"/><circle cx="12" cy="19" r="1.9"/></svg>';
  var rowMenuEl = null;      // the singleton, built on first use
  var rowMenuOwner = null;   // the .row-menu-btn it is currently open against

  function rowMenu(){
    if(rowMenuEl) return rowMenuEl;
    rowMenuEl = document.createElement("div");
    rowMenuEl.className = "row-menu";
    rowMenuEl.id = "adminRowMenu";
    rowMenuEl.setAttribute("role", "menu");
    rowMenuEl.hidden = true;
    document.body.appendChild(rowMenuEl);
    // Registered before the two action handlers so the menu is already shut
    // by the time a confirm dialog opens over it. The item stays in the DOM
    // — closing only hides — because both handlers reach the person through
    // closest("[data-uid]") and a detached item has no ancestors to find.
    rowMenuEl.addEventListener("click", function(ev){
      if(ev.target.closest(".row-menu-item")) closeRowMenu();
    });
    rowMenuEl.addEventListener("click", adminRoleClick);
    rowMenuEl.addEventListener("click", adminUserActionClick);
    return rowMenuEl;
  }

  function closeRowMenu(returnFocus){
    if(!rowMenuOwner) return;
    var btn = rowMenuOwner;
    rowMenuOwner = null;
    if(rowMenuEl) rowMenuEl.hidden = true;
    btn.setAttribute("aria-expanded", "false");
    // Only on Escape or a re-click of the same button. Returning focus after
    // a chosen action would fight the confirm dialog for it.
    if(returnFocus && btn.isConnected) btn.focus();
  }

  function positionRowMenu(menu, btn){
    var r = btn.getBoundingClientRect();
    var m = menu.getBoundingClientRect();
    var gap = 6, edge = 8;
    // Lined up with the button's far edge: its right in English, its left
    // in Arabic, so the menu opens over the row rather than off it.
    var anchor = document.documentElement.dir === "rtl" ? r.left : r.right - m.width;
    var left = Math.max(edge, Math.min(anchor, window.innerWidth - m.width - edge));
    var top = r.bottom + gap;
    // Flip above when it would run off the bottom. With a roster this long
    // the lower half of the list is where every menu opens.
    if(top + m.height > window.innerHeight - edge) top = Math.max(edge, r.top - m.height - gap);
    menu.style.left = Math.round(left) + "px";
    menu.style.top  = Math.round(top) + "px";
  }

  function openRowMenu(btn, u){
    closeRowMenu();
    var menu = rowMenu();
    var isSelf = u.id === currentUser.id;
    var name = u.full_name || u.email;
    menu.setAttribute("data-uid", u.id);
    menu.setAttribute("aria-label", "Actions for " + name);
    menu.innerHTML =
      '<p class="row-menu-name" dir="auto">'+escapeHtml(name)+'</p>'+
      '<button type="button" role="menuitem" class="row-menu-item" data-view-user="'+escapeAttr(u.id)+'">Open Record</button>'+
      // Schedules are set by admins, one person at a time when someone's
      // differs from the organisation default: this goes straight there.
      '<button type="button" role="menuitem" class="row-menu-item" data-edit-schedule="'+escapeAttr(u.id)+'">Edit Schedule</button>'+
      '<button type="button" role="menuitem" class="row-menu-item" data-reset="'+escapeAttr(u.id)+'">Reset Password</button>'+
      '<button type="button" role="menuitem" class="row-menu-item" data-role="'+(u.role === "admin" ? "user" : "admin")+'">'+
        (u.role === "admin" ? "Remove Admin Rights" : "Make Admin")+'</button>'+
      // Deactivating or deleting yourself is not offered, the same as before.
      (isSelf ? "" :
        '<button type="button" role="menuitem" class="row-menu-item" data-toggle-active="'+escapeAttr(u.id)+'">'+
          (u.deactivated ? "Reactivate" : "Deactivate")+'</button>'+
        '<div class="row-menu-sep" role="separator"></div>'+
        '<button type="button" role="menuitem" class="row-menu-item danger" data-delete-user="'+escapeAttr(u.id)+'">Delete\u2026</button>');
    // Parked offscreen for the measure, so the first open does not flash at
    // the body's top-left before positionRowMenu gets a size to work with.
    menu.style.left = "-9999px";
    menu.style.top = "0px";
    menu.hidden = false;
    positionRowMenu(menu, btn);
    btn.setAttribute("aria-expanded", "true");
    rowMenuOwner = btn;
    var first = menu.querySelector(".row-menu-item");
    if(first) first.focus();
  }

  onId("adminUsersList", "click", function(ev){
    var btn = ev.target.closest(".row-menu-btn");
    if(!btn) return;
    if(rowMenuOwner === btn){ closeRowMenu(true); return; }
    var holder = btn.closest("[data-uid]");
    var u = holder && adminUsersCache.find(function(p){ return p.id === holder.getAttribute("data-uid"); });
    if(u) openRowMenu(btn, u);
  });

  // A menu anchored to a row in a scroller cannot follow it, so it closes
  // rather than drifting away from the person it belongs to. Capture phase:
  // the scroll that matters is #tab-admin's, not the window's, and scroll
  // events do not bubble.
  window.addEventListener("scroll", function(){ closeRowMenu(); }, true);
  window.addEventListener("resize", function(){ closeRowMenu(); });
  document.addEventListener("click", function(ev){
    if(!rowMenuOwner) return;
    if(ev.target && ev.target.closest && ev.target.closest(".row-menu, .row-menu-btn")) return;
    closeRowMenu();
  });
  document.addEventListener("keydown", function(ev){
    if(ev.key === "Escape") closeRowMenu(true);
  });

  onId("adminUserSearch", "input", renderAdminPeople);
  onId("adminUserFilter", "change", renderAdminPeople);

  // Named and bound twice, for the same reason adminRoleClick is: the items
  // it serves moved into the row menu, which is not inside #adminUsersList.
  async function adminUserActionClick(ev){
    var btn = ev.target.closest("button");
    if(!btn) return;

    var resetId = btn.getAttribute("data-reset");
    var toggleId = btn.getAttribute("data-toggle-active");
    var deleteId = btn.getAttribute("data-delete-user");
    var viewId = btn.getAttribute("data-view-user");
    var scheduleId = btn.getAttribute("data-edit-schedule");
    var user = adminUsersCache.find(function(u){
      return u.id === (resetId || toggleId || deleteId || viewId || scheduleId);
    });
    if(!user) return;

    // Straight to this person's Schedule. Awaited, unlike Open Record: the
    // form must be holding THEIR schedule before it is on screen, or an admin
    // quick enough could start editing the previous person's values under
    // this person's name.
    if(scheduleId){
      var vs = document.getElementById("viewerSelect");
      if(vs) vs.value = scheduleId;
      await switchViewer(scheduleId);
      document.querySelector('.tab-btn[data-tab="settings"]').click();
      var hoursNav = document.getElementById("cnav-hours");
      if(hoursNav) hoursNav.click();
      document.getElementById("appShell").scrollIntoView({behavior:"smooth", block:"start"});
      return;
    }

    // Jump straight into someone's own view rather than making the admin hunt
    // for them in the header switcher. The viewing-other banner then explains
    // whose record any subsequent edit lands on.
    if(viewId){
      var sel = document.getElementById("viewerSelect");
      if(sel && sel.value !== viewId){
        sel.value = viewId;
        sel.dispatchEvent(new Event("change"));
      }
      document.querySelector('.tab-btn[data-tab="log"]').click();
      document.getElementById("appShell").scrollIntoView({behavior:"smooth", block:"start"});
      return;
    }

    // Password resets go through Supabase's own email flow — setting another
    // user's password directly would need the service-role key, which must
    // never live in browser code.
    if(resetId){
      var okReset = await showConfirm(
        "Send a password reset email to " + user.email + "? They'll get a link to choose a new password themselves.",
        {title:"Send reset email?", confirmText:"Send Email"}
      );
      if(!okReset) return;
      btn.disabled = true;
      try{
        var r = await supabase.auth.resetPasswordForEmail(user.email, {redirectTo: resetRedirectTarget()});
        if(r.error) throw r.error;
        showToast("Password reset email sent to " + user.email + ".", "success");
      }catch(err){
        showToast("Couldn't send reset email: " + friendlyError(err), "error");
      }
      btn.disabled = false;
      return;
    }

    if(toggleId){
      var makeActive = !!user.deactivated;
      var okToggle = await showConfirm(
        makeActive
          ? "Reactivate " + user.email + "? They'll be able to sign in again."
          : "Deactivate " + user.email + "? They won't be able to sign in, but all " +
            Number(user.entry_count).toLocaleString(APP_LOCALE) + " of their entries stay intact.",
        {title: makeActive ? "Reactivate account?" : "Deactivate account?",
         confirmText: makeActive ? "Reactivate" : "Deactivate", danger: !makeActive}
      );
      if(!okToggle) return;
      btn.disabled = true;
      try{
        var t = await supabase.rpc("admin_set_user_active", {target_id: user.id, make_active: makeActive});
        if(t.error) throw t.error;
        showToast(makeActive ? "Account reactivated." : "Account deactivated.", "success");
        await loadAdminPeople();
        await renderAuditLog();
      }catch(err){
        showToast(friendlyError(err), "error");
        btn.disabled = false;
      }
      return;
    }

    if(deleteId){
      // Two-step, same as Clear All: delete-user is the only other fully
      // irreversible action in the app, so it gets the same safety net —
      // including a nudge toward Deactivate, which keeps records intact and
      // can be undone, right before the point of no return.
      var deleteStep1 = await showConfirm(
        "Permanently delete " + user.email + " and all " + Number(user.entry_count).toLocaleString(APP_LOCALE) +
        " of their attendance entries? If you just need to remove their access, Deactivate keeps their records intact and can be undone — Delete cannot.",
        {title:"Delete this user?", confirmText:"Continue", danger:true}
      );
      if(!deleteStep1) return;
      var okDelete = await showConfirm(
        "Delete " + user.email + " and all " + Number(user.entry_count).toLocaleString(APP_LOCALE) +
        " entries? This can't be undone.",
        {title:"Last check", confirmText:"Delete Permanently", danger:true}
      );
      if(!okDelete) return;
      btn.disabled = true;
      try{
        var d = await supabase.rpc("admin_delete_user", {target_id: user.id});
        if(d.error) throw d.error;
        // The account's rows went with it by cascade; its photo is a file in
        // Storage, not a row, and stayed -- readable by every signed-in
        // account, belonging to nobody. Best effort and not awaited: it rests
        // on the admin delete policy from migration 20261115135254, and where
        // that is missing Storage simply declines and nothing here changes.
        supabase.storage.from(AVATAR_BUCKET).remove([avatarPath(user.id)]).then(null, function(){});
        showToast("User deleted.", "success");
        await loadAdminSettingsOwners();
        await loadAdminPeople();
        await renderAdminStats();
        await renderAdminHealth();
        await renderAuditLog();
        await loadAllProfilesForSwitcher();
      }catch(err){
        showToast(friendlyError(err), "error");
        btn.disabled = false;
      }
    }
  }
  onId("adminUsersList", "click", adminUserActionClick);

  var AUDIT_LABELS = {
    insert:"Added", update:"Edited", delete:"Deleted",
    role_change:"Role changed", user_created:"User created",
    user_deactivated:"Deactivated", user_reactivated:"Reactivated", user_deleted:"User deleted",
    app_settings_change:"Team settings changed", notification_sent:"Notification sent",
    schedule_change:"Schedule changed", push_device_removed:"Device removed"
  };
  function auditActionClass(action){
    if(action === "insert" || action === "notification_sent") return "a-insert";
    if(action === "update" || action === "app_settings_change" || action === "schedule_change") return "a-update";
    if(action === "delete" || action === "user_deleted" || action === "push_device_removed") return "a-delete";
    return "a-admin";
  }

  // A real before → after diff for an edited entry, not just its new state —
  // "Regular · 08:00–17:00" alone can't tell anyone it used to say 16:00.
  function fieldDiff(label, ov, nv, fmt){
    ov = ov == null || ov === "" ? null : ov;
    nv = nv == null || nv === "" ? null : nv;
    if(ov === nv) return null;
    var f = fmt || function(v){ return v == null ? "—" : String(v); };
    return label + ": " + f(ov) + " → " + f(nv);
  }
  function entryDiff(oldV, newV){
    oldV = oldV || {}; newV = newV || {};
    var bits = [
      fieldDiff("Type", oldV.type || "regular", newV.type || "regular", typeLabel),
      fieldDiff("In", oldV.clock_in, newV.clock_in, formatTime12),
      fieldDiff("Out", oldV.clock_out, newV.clock_out, formatTime12)
    ].filter(Boolean);
    // Free text, not a value with two states to arrow between — "changed"
    // says what happened without implying there's a meaningful "→" to show.
    if((oldV.note || "") !== (newV.note || "")) bits.push("Note changed");
    return bits.length ? bits.join(" · ") : "No visible change";
  }

  // `theme` is no longer a setting — the org-wide theme picker was retired with
  // the move to Atrium. The label stays because audit_log is append-only: rows
  // written while the picker existed still carry a theme diff, and without the
  // label those historical entries would render as a bare key or vanish.
  var APP_SETTINGS_LABELS = {
    announcement: "Announcement", announcement_active: "Announcement banner",
    announcement_until: "Announcement end date",
    allow_registration: "Allow registrations", allow_schedule_edit: "People edit their own times", theme: "Theme (retired)",
    default_settings: "Organisation defaults"
  };
  function appSettingsDiff(oldV, newV){
    oldV = oldV || {}; newV = newV || {};
    var bits = [];
    // Admin › Labels: the trigger records which texts moved (up to twenty) and
    // how many, rather than copying the whole wording into the log.
    if(Array.isArray(newV.labels_changed) && newV.labels_changed.length){
      var more = (newV.labels_changed_count || newV.labels_changed.length) - Math.min(3, newV.labels_changed.length);
      bits.push("Labels: " + newV.labels_changed.slice(0, 3).map(function(k){ return "“" + k + "”"; }).join(", ") +
        (more > 0 ? " and " + more + " more" : ""));
    }
    Object.keys(APP_SETTINGS_LABELS).forEach(function(key){
      var label = APP_SETTINGS_LABELS[key];
      if(key === "default_settings"){
        // A nested schedule object — a field-by-field diff here would be more
        // noise than signal, so just flag that the org's starting schedule moved.
        if(JSON.stringify(oldV[key] || {}) !== JSON.stringify(newV[key] || {})) bits.push(label + " updated");
        return;
      }
      var d = fieldDiff(label, oldV[key], newV[key], function(v){
        if(typeof v === "boolean") return v ? "on" : "off";
        if(typeof v === "string" && /^\d{4}-\d{2}-\d{2}$/.test(v)) return fmtDate(v);
        return v == null ? "—" : String(v);
      });
      if(d) bits.push(d);
    });
    return bits.length ? bits.join(" · ") : "Settings saved";
  }

  // old_values is NULL on the very first save (the row didn't exist yet), so
  // this doubles as "here's the schedule someone started on" for that case —
  // every field reads as new-in-place-of-nothing rather than a real diff.
  function scheduleDiff(oldV, newV){
    var isNew = !oldV;
    var rawOld = oldV || {}, rawNew = newV || {};
    oldV = normalizeSettings(rawOld);
    newV = normalizeSettings(rawNew);
    var bits = [];
    if(isNew || oldV.workDays.join(",") !== newV.workDays.join(",")){
      bits.push(isNew ? "Work days: " + workDaysLabel(newV.workDays)
                       : fieldDiff("Work days", workDaysLabel(oldV.workDays), workDaysLabel(newV.workDays)));
    }
    [
      ["Start", "standardIn", formatTime12],
      ["End", "standardOut", formatTime12],
      ["Target", "targetMin", minutesToHoursStr],
      ["Annual leave", "annualLeaveDays", function(v){ return v + "d"; }]
    ].forEach(function(f){
      var d = isNew ? f[0] + ": " + f[2](newV[f[1]]) : fieldDiff(f[0], oldV[f[1]], newV[f[1]], f[2]);
      if(d) bits.push(d);
    });
    var onOff = function(v){ return v ? "on" : "off"; };
    // Changes only: on a first save, "Clock-in reminder: on" is the default
    // talking, not anything anyone chose.
    if(!isNew){
      [["Clock-in reminder", "remindClockIn"], ["Clock-out reminder", "remindClockOut"]].forEach(function(f){
        var d = fieldDiff(f[0], onOff(oldV[f[1]] !== false), onOff(newV[f[1]] !== false));
        if(d) bits.push(d);
      });
    }
    // Settings that no longer exist, read from the row as it was stored, so a
    // change made back when they did still reads in the log. Never on a first
    // save, and only where both sides held a value: a first save used to
    // print "Remind after: 9h" for a setting nothing had read since the
    // reminders became one rule, and a save that simply drops an old key is
    // not a change to it.
    if(!isNew){
      [
        ["Grace", "graceMin", function(v){ return v + "m"; }],
        ["Remind after", "remindAfterHours", function(v){ return v + "h"; }],
        ["Late only if short", "lateOnlyIfShort", onOff]
      ].forEach(function(f){
        if(rawOld[f[1]] == null || rawNew[f[1]] == null) return;
        var d = fieldDiff(f[0], rawOld[f[1]], rawNew[f[1]], f[2]);
        if(d) bits.push(d);
      });
    }
    if(JSON.stringify(oldV.periods || []) !== JSON.stringify(newV.periods || [])){
      bits.push("Seasonal hours " + (isNew ? "set" : "updated"));
    }
    Object.keys(Object.assign({}, oldV.leaveCarry, newV.leaveCarry)).sort().forEach(function(y){
      var d = fieldDiff("Leave carried into " + y, ((oldV.leaveCarry || {})[y] || 0) + "d", ((newV.leaveCarry || {})[y] || 0) + "d");
      if(d) bits.push(d);
    });
    return bits.length ? bits.join(" · ") : "Schedule saved";
  }

  function auditDetail(row){
    if(row.action === "user_created"){
      var role = row.new_values && row.new_values.role;
      return "Joined as " + (role || "user");
    }
    if(row.action === "role_change"){
      var oldRole = row.old_values && row.old_values.role;
      var newRole = row.new_values && row.new_values.role;
      if(oldRole && newRole && oldRole !== newRole) return oldRole + " → " + newRole;
      return "Profile updated";
    }
    if(row.action === "user_deleted"){
      var n = row.old_values && row.old_values.entries_removed;
      return n != null ? n + " entries removed" : "Account removed";
    }
    if(row.action === "app_settings_change") return appSettingsDiff(row.old_values, row.new_values);
    if(row.action === "notification_sent"){
      var nv = row.new_values || {};
      var who = nv.target_type === "all" ? "everyone" : "specific people";
      return '"' + (nv.title || "") + '" to ' + who + ' · ' + (nv.recipient_count || 0) + ' delivered' +
        (nv.failure_count ? ', ' + nv.failure_count + ' failed' : '');
    }
    if(row.action === "schedule_change") return scheduleDiff(row.old_values, row.new_values);
    if(row.action === "push_device_removed"){
      var device = row.new_values && row.new_values.device;
      return device ? deviceLabelFor(device) : "Unrecognised device";
    }
    if(row.entry_date){
      if(row.action === "update") return entryDiff(row.old_values, row.new_values);
      var src = row.new_values || row.old_values || {};
      var bits = [];
      if(src.type) bits.push(typeLabel(src.type));
      if(src.clock_in) bits.push(formatTime12(src.clock_in) + (src.clock_out ? "–" + formatTime12(src.clock_out) : ""));
      return bits.join(" · ") || "—";
    }
    return "—";
  }

  // "Show more" raises the ceiling and re-fetches rather than paging: cheaper
  // than it sounds at this scale, and it keeps the newest rows correct when
  // activity is ongoing. The server sends at most AUDIT_MAX rows at a time;
  // past that, the dates are the way to older ones.
  var AUDIT_PAGE = 100, AUDIT_MAX = 1000;
  var auditLimit = AUDIT_PAGE;
  var auditRowsCache = [];

  function fillAuditUserFilter(){
    var sel = document.getElementById("auditFilterUser");
    var prev = sel.value;
    sel.innerHTML = '<option value="">Anyone</option>' +
      adminUsersCache.map(function(u){
        return '<option dir="auto" value="'+escapeAttr(u.id)+'">'+escapeHtml(u.full_name || u.email)+'</option>';
      }).join("");
    sel.value = adminUsersCache.some(function(u){ return u.id === prev; }) ? prev : "";
  }

  async function renderAuditLog(){
    var action = document.getElementById("auditFilterAction").value || null;
    var who = document.getElementById("auditFilterUser").value || null;
    var since = document.getElementById("auditFilterSince").value || "";
    var until = document.getElementById("auditFilterUntil").value || "";
    var search = (document.getElementById("auditFilterSearch").value || "").trim().toLowerCase();
    // The dates are asked of the server, as days on this clock. They used to be
    // picked out of the newest rows already fetched, by UTC day: a filter for
    // last month said "Nothing matches" once enough had happened since, and
    // midnight to 3am filed under the day before (2026-12-27). The words are
    // still looked for here, so a search fetches all it can.
    var want = search ? AUDIT_MAX : Math.min(auditLimit, AUDIT_MAX);
    var res;
    try{
      var q = supabase.from("audit_log")
        .select("id,actor_email,action,table_name,record_id,target_email,entry_date,old_values,new_values,created_at");
      if(action) q = q.eq("action", action);
      if(who) q = q.or("target_user_id.eq." + who + ",actor_id.eq." + who);
      if(since) q = q.gte("created_at", dateFromStr(since).toISOString());
      if(until){
        var next = dateFromStr(until);
        next.setDate(next.getDate() + 1);
        q = q.lt("created_at", next.toISOString());
      }
      res = await q.order("created_at", {ascending: false}).limit(want);
      if(res.error) throw res.error;
    }catch(err){
      showToast("Couldn't load the activity log: " + friendlyError(err), "error");
      return;
    }
    var fetched = res.data || [];
    // The count below reports what is actually on screen, not what was fetched.
    var rows = fetched.filter(function(r){
      if(search){
        var hay = ((r.actor_email||"") + " " + (r.target_email||"") + " " +
          (AUDIT_LABELS[r.action]||r.action||"") + " " + auditDetail(r)).toLowerCase();
        if(hay.indexOf(search) === -1) return false;
      }
      return true;
    });
    auditRowsCache = rows;

    var body = document.getElementById("auditBody");
    body.innerHTML = "";
    // An empty log gets a sentence, not five filters, a download and column
    // headings over nothing. Filtered to nothing, the filters stay so they
    // can be undone, and the sentence says it is the filters.
    var filtered = !!(action || who || since || until || search);
    document.getElementById("adminAuditFilters").hidden = !fetched.length && !filtered;
    document.getElementById("auditTools").hidden = !rows.length;
    body.closest(".table-wrap").hidden = !rows.length;
    var empty = document.getElementById("auditEmpty");
    empty.textContent = filtered ? "Nothing matches these filters." : "No activity recorded yet.";
    empty.style.display = rows.length ? "none" : "block";
    document.getElementById("auditCount").textContent =
      rows.length + (fetched.length >= want ? "+" : "") +
      " entr" + (rows.length === 1 ? "y" : "ies");
    // Only offer more when the fetch came back full — otherwise this is all of it.
    document.getElementById("auditMoreWrap").style.display =
      fetched.length >= want && want < AUDIT_MAX ? "" : "none";

    rows.forEach(function(r){
      var tr = document.createElement("tr");
      var affected = r.entry_date
        ? fmtDate(r.entry_date) + (r.target_email ? " · " + r.target_email : "")
        : (r.target_email || "—");
      var detail = auditDetail(r);
      // Who did it and when read as the row's own name and figure; what they
      // did and what it touched are the supporting line, in the same
      // thead-matching cell order every other mobile-rows table keeps for a
      // screen reader — c-figure/c-status/c-meta place them on screen without
      // moving them in the DOM.
      tr.innerHTML =
        "<td class='c-figure' data-label='When'><span class=\"cell-label\">When</span>"+escapeHtml(fmtRelative(r.created_at))+"</td>"+
        "<td class='c-primary' dir='auto' data-label='Who'><span class=\"cell-label\">Who</span>"+escapeHtml(r.actor_email || "System")+"</td>"+
        "<td class='c-status' data-label='Action'><span class=\"cell-label\">Action</span><span class='audit-action "+auditActionClass(r.action)+"'>"+
          escapeHtml(AUDIT_LABELS[r.action] || r.action)+"</span></td>"+
        "<td class='c-meta c-bare"+(affected === "—" ? " c-off" : "")+"' data-label='Affected'><span class=\"cell-label\">Affected</span>"+escapeHtml(affected)+"</td>"+
        "<td class='audit-detail c-note"+(detail === "—" ? " c-off" : "")+"' dir='auto' data-label='Details'><span class=\"cell-label\">Details</span>"+escapeHtml(detail)+"</td>";
      body.appendChild(tr);
    });
  }

  function resetAuditPaging(){
    auditLimit = AUDIT_PAGE;
    return renderAuditLog();
  }

  onId("auditMoreBtn", "click", async function(){
    this.disabled = true;
    auditLimit += AUDIT_PAGE;
    await renderAuditLog();
    this.disabled = false;
  });

  onId("auditExportBtn", "click", function(){
    if(!auditRowsCache.length){
      showToast("Nothing to export with the current filters.", "error");
      return;
    }
    var head = ["Timestamp","Actor","Action","Affected user","Entry date","Details"];
    var lines = [head.map(csvCell).join(",")];
    auditRowsCache.forEach(function(r){
      lines.push([
        r.created_at || "",
        r.actor_email || "System",
        AUDIT_LABELS[r.action] || r.action || "",
        r.target_email || "",
        r.entry_date || "",
        auditDetail(r)
      ].map(csvCell).join(","));
    });
    download("activity-log-" + todayStr() + ".csv", CSV_BOM + lines.join("\r\n"), "text/csv;charset=utf-8");
    showToast("Exported " + auditRowsCache.length + " log entries.", "success");
  });

  // ---------- Crash reports ----------
  // The reading half of the crash handler at the top of this file. That wrote
  // rows nobody could reach without opening the Supabase dashboard, which is
  // not a place this app asks anyone to go.
  var CRASH_KIND_LABELS = {
    error: "Uncaught error",
    unhandledrejection: "Unhandled rejection",
    // Named for what it means rather than what fired. A failed <img> or
    // <script> raises the same DOM event as a thrown exception and almost
    // never means the same thing: it is a stale installed copy or a bad
    // deploy, not a fault in the code.
    resource: "Missing file"
  };

  // Chrome's user-agent string is ~120 characters that answer "which browser"
  // in about four. The rest is noise in a five-column table, and the full
  // string is still in the row for anyone querying the table directly.
  function browserLabel(ua){
    ua = String(ua || "");
    if(!ua) return "—";
    var m = /(Firefox)\/([\d.]+)/.exec(ua)
         || /(Edg)\/([\d.]+)/.exec(ua)
         || /(Chrome)\/([\d.]+)/.exec(ua)
         || /Version\/([\d.]+).*(Safari)/.exec(ua);
    if(!m) return "Unknown browser";
    var name = m[2] && !/^\d/.test(m[2]) ? m[2] : m[1];
    var version = /^\d/.test(m[1]) ? m[1] : m[2];
    if(name === "Edg") name = "Edge";
    var os = /iPhone|iPad/.test(ua) ? "iOS"
           : /Android/.test(ua) ? "Android"
           : /Mac OS X/.test(ua) ? "macOS"
           : /Windows/.test(ua) ? "Windows"
           : /Linux/.test(ua) ? "Linux" : "";
    return name + " " + String(version).split(".")[0] + (os ? " on " + os : "");
  }

  // The line that says what actually happened. The message alone is often
  // "Script error." or a bare type name, so the file and line it came from
  // carry as much of the answer as the sentence does.
  function crashWhere(r){
    if(!r.source) return "";
    var file = String(r.source).split("/").pop().split("?")[0];
    return file + (r.line ? ":" + r.line + (r.col ? ":" + r.col : "") : "");
  }

  async function renderCrashLog(){
    var kind = document.getElementById("crashFilterKind").value || null;
    var body = document.getElementById("crashBody");
    var empty = document.getElementById("crashEmpty");
    var count = document.getElementById("crashCount");
    var res;
    try{
      res = await supabase.rpc("admin_client_errors", {limit_n: 200, filter_kind: kind});
      if(res.error) throw res.error;
    }catch(err){
      // The likely failure is the migration not having been applied yet, which
      // arrives as a missing function. Worth distinguishing from a real
      // outage, because "nothing is wrong, this view just is not finished" is
      // a different thing to read than "this is broken".
      //
      // The migration's filename belongs in the console, not on screen: an
      // administrator cannot act on it, the developer who can is the one with
      // devtools open, and a 70-character unbreakable path in a centred empty
      // state pushed the admin panel 227px past the edge of a 320px screen.
      var missing = /admin_client_errors|does not exist|schema cache/i.test(err.message || "");
      if(missing && window.console && console.error){
        console.error("[crash log] admin_client_errors is missing — apply " +
          "supabase/migrations/20260915120000_client_errors_admin_view_and_prune.sql");
      }
      body.innerHTML = "";
      body.closest(".table-wrap").hidden = true;
      empty.style.display = "block";
      empty.textContent = missing
        ? "Crashes are being recorded, but this view is not finished setting up yet."
        : "Couldn't load crash reports: " + friendlyError(err);
      count.textContent = "Unavailable";
      return;
    }

    var rows = res.data || [];
    body.innerHTML = "";
    // Nothing ever recorded: no Kind filter over an empty list and no column
    // headings over no rows, just the sentence.
    document.getElementById("adminCrashFilters").hidden = !rows.length && !kind;
    body.closest(".table-wrap").hidden = !rows.length;
    empty.textContent = kind ? "None of that kind." : "Nothing has crashed. That is the result you want here.";
    empty.style.display = rows.length ? "none" : "block";
    count.textContent = rows.length
      ? rows.length + (rows.length >= 200 ? "+" : "") + " report" + (rows.length === 1 ? "" : "s")
      : "Nothing recorded";

    rows.forEach(function(r){
      var tr = document.createElement("tr");
      var where = crashWhere(r);
      // A signed-out crash has no reporter, and saying so is more use than a
      // dash: it places the failure on the sign-in or sign-up screens.
      var who = r.signed_out ? "Signed out" : (r.reporter_name || r.reporter_email || "—");
      // Same cell order as every other mobile-rows table, so a screen reader
      // reads it in thead order while c-figure/c-status/c-meta place it.
      tr.innerHTML =
        "<td class='c-figure' data-label='When'><span class=\"cell-label\">When</span>"+escapeHtml(fmtRelative(r.occurred_at))+"</td>"+
        "<td class='c-status' data-label='Kind'><span class=\"cell-label\">Kind</span>"+
          escapeHtml(CRASH_KIND_LABELS[r.kind] || r.kind || "—")+"</td>"+
        "<td class='c-note' dir='auto' data-label='What happened'><span class=\"cell-label\">What happened</span>"+
          escapeHtml(r.message || "—")+(where ? " <span class='c-off'>("+escapeHtml(where)+")</span>" : "")+"</td>"+
        "<td class='c-primary' data-label='Whose screen'><span class=\"cell-label\">Whose screen</span>"+
          escapeHtml(who)+"<br><span class='c-off'>"+escapeHtml(browserLabel(r.user_agent))+"</span></td>"+
        "<td class='c-meta c-bare"+(r.build ? "" : " c-off")+"' data-label='Build'><span class=\"cell-label\">Build</span>"+
          escapeHtml(r.build || "—")+"</td>";
      body.appendChild(tr);
    });
  }

  onId("crashFilterKind", "change", renderCrashLog);

  // Quoted always: notes and names carry commas, quotes and newlines, and a
  // leading =, + or - would be executed as a formula by a spreadsheet. A tab
  // or a carriage return in front does the same job for an attacker -- the
  // spreadsheet skips it and runs what follows -- so those count too.
  function csvCell(v){
    var s = String(v == null ? "" : v);
    if(/^[=+\-@\t\r]/.test(s)) s = "'" + s;
    return '"' + s.replace(/"/g, '""') + '"';
  }
  // Excel reads a .csv as the machine's legacy code page unless the file opens
  // with a byte-order mark, and the MIME type on a download does not reach it.
  // Without one, a name or a note in Arabic arrived as a row of "Ø¹Ø¨Ø¯" in the
  // one program these files are opened in. parseCsv() already strips it on the
  // way back in, so an exported file still imports.
  var CSV_BOM = "﻿";

  async function loadAppSettings(){
    try{
      var res = await (takePrefetch("appSettings", currentUser && currentUser.id) ||
        supabase.from("app_settings").select("*").eq("id", 1).maybeSingle());
      if(res.error) throw res.error;
      var s = res.data || {};
      syncLabels(s.label_overrides);
      document.getElementById("setAllowRegistration").checked = s.allow_registration !== false;
      document.getElementById("setScheduleEdit").checked = s.allow_schedule_edit === true;
      document.getElementById("scheduleEditList").hidden = !Object.prototype.hasOwnProperty.call(s, "allow_schedule_edit");
      announcementExtras = Object.prototype.hasOwnProperty.call(s, "announcement_posted_at");
      document.getElementById("setAnnouncementUntilWrap").hidden = !announcementExtras;
      document.getElementById("announcementHideBtn").hidden = !announcementExtras;
      fillAnnouncementForm(s);
      fillDefaultsForm(s.default_settings);
      await loadAnnouncementHide();
      applyAppSettings(s);
    }catch(err){
      // Non-fatal: the app works without org settings. Surfaced rather than
      // swallowed so a misconfigured announcement isn't invisible -- except
      // when the record itself failed too, which is the connection, and the
      // notice at the top already says so. Two messages about one dropped
      // connection stacked over the clock button.
      if(!dataLoadFailed() && !deviceCopyFailure && !isNetworkError(err)){
        showToast("Couldn't load app settings — announcements may not be shown.", "error");
      }
    }
  }

  // ---------- Announcement: an end date, and a per-person hide ----------
  // The row last applied, so hiding can re-apply it without another fetch.
  var appSettingsRow = null;
  // When this person last hid the announcement, from announcement_hides. The
  // banner stays hidden while that is at or after the current announcement's
  // announcement_posted_at, which the database stamps whenever a banner goes
  // up or its wording changes -- so a new announcement shows again by itself.
  var announcementHiddenAt = null;
  // Whether the database has this yet (20261103130000_announcement_end_and_hide).
  // The client may ship first; until the columns exist, the end date field
  // and the hide button are simply not offered, and saving works as before.
  var announcementExtras = false;

  // Up, and not past its end date. announcement_until is inclusive: the banner
  // shows through the end of that day. Plain "YYYY-MM-DD" strings compare in
  // date order.
  function announcementLive(s){
    if(!(s && s.announcement_active && s.announcement)) return false;
    return !s.announcement_until || todayStr() <= s.announcement_until;
  }
  function announcementHiddenByMe(s){
    if(!announcementHiddenAt || !s) return false;
    // No posted time at all (a row saved before announcements carried one):
    // a hide covers it.
    if(!s.announcement_posted_at) return true;
    return Date.parse(announcementHiddenAt) >= Date.parse(s.announcement_posted_at);
  }
  function announcementShowing(){
    var banner = document.getElementById("announcementBanner");
    return !!(banner && banner.classList.contains("show"));
  }
  function announcementNavDesc(s){
    if(!(s.announcement_active && s.announcement)) return "Banner off";
    if(s.announcement_until && todayStr() > s.announcement_until) return "Banner ended";
    return s.announcement_until ? "Banner on until " + fmtDateNoYear(s.announcement_until) : "Banner on";
  }

  // A plain select rather than maybeSingle(): no row is the normal case
  // (never hidden anything), and it is not worth a 406 in the console. A
  // failure only means the banner shows, which is what it did before hiding
  // existed.
  // ---------- Labels (Admin) ----------
  // Admin › Labels (2026-11-22): the team's own wording for any text in the
  // app, in English and in Arabic. Every text is listed by the app's own
  // English (the keys of src/i18n-ar-*.js); an admin fills in a box to reword
  // it and empties the box to give it back. Saved in
  // app_settings.label_overrides, which everyone already loads at startup, and
  // kept on each device (LABELS_KEY) so the first paint already says it.

  // The team's wording as loadAppSettings() just read it: kept, applied, and
  // the screen redrawn when it has moved. Undefined is a database without the
  // column yet (its migration not applied), and changes nothing.
  function syncLabels(ov){
    if(ov === undefined) return;
    var json = JSON.stringify(ov || {});
    if(json === (safeGet(LABELS_KEY) || "{}")) return;
    try{ localStorage.setItem(LABELS_KEY, json); }catch(err){}
    setLabelOverrides(ov || {});
    retranslate(document.documentElement);
    updateLabelsNav();
  }

  var LABELS_PAGE = 40;
  var labelsState = { saved: {en: {}, ar: {}}, draft: null, query: "", changedOnly: false, shown: LABELS_PAGE, missing: false };
  var labelsDirty = false;
  function cloneLabels(o){
    return { en: Object.assign({}, (o && o.en) || {}), ar: Object.assign({}, (o && o.ar) || {}) };
  }
  // The {…} names a text carries, in order: what a reworded pattern has to
  // keep, or the app has nowhere to put the number, time or name.
  function labelSlots(s){
    return (String(s).match(/\{\w+(?:\|[^}]*)?\}/g) || []).map(function(x){ return x.slice(1).split(/[|}]/)[0]; }).sort().join(",");
  }
  function labelsChanged(d){
    var keys = {};
    Object.keys(d.en).forEach(function(k){ keys[k] = 1; });
    Object.keys(d.ar).forEach(function(k){ keys[k] = 1; });
    return Object.keys(keys).length;
  }
  function updateLabelsNav(){
    var n = labelsChanged(getLabelOverrides());
    setNavDesc("cnavDescLabels", n ? t("{n} changed", {n: n}) : t("Any text in the app, in English and Arabic"));
  }
  function setLabelsDirty(on){
    labelsDirty = !!on;
    var group = document.getElementById("labelsCommit");
    if(group) group.classList.toggle("is-dirty", labelsDirty);
    var discard = document.getElementById("discardLabelsBtn");
    if(discard) discard.hidden = !labelsDirty;
  }

  async function loadLabels(){
    var host = document.getElementById("labelsList");
    if(!host || !isAdmin) return;
    if(!labelsState.draft) host.innerHTML = '<p class="settings-hint">' + escapeHtml(t("Loading…")) + '</p>';
    try{
      var res = await supabase.from("app_settings").select("label_overrides").eq("id", 1).maybeSingle();
      if(res.error) throw res.error;
      labelsState.missing = false;
      labelsState.saved = cloneLabels(res.data && res.data.label_overrides);
    }catch(err){
      // The column comes with this release's migration. Until it is applied
      // the list still reads, and Save says why it cannot work.
      var msg = String((err && (err.message || err.details)) || "");
      labelsState.missing = /label_overrides/.test(msg) || (err && err.code === "42703");
      if(!labelsState.missing) showToast(t("Couldn't load the labels: {e}", {e: friendlyError(err)}), "error");
      labelsState.saved = cloneLabels(getLabelOverrides());
    }
    if(!labelsDirty) labelsState.draft = cloneLabels(labelsState.saved);
    document.getElementById("labelsMissing").hidden = !labelsState.missing;
    document.getElementById("saveLabelsBtn").disabled = labelsState.missing;
    renderLabels();
  }

  function renderLabels(){
    var host = document.getElementById("labelsList");
    if(!host) return;
    var defaults = labelDefaults();
    var d = labelsState.draft || cloneLabels(labelsState.saved);
    var q = labelsState.query.trim().toLowerCase();
    var keys = Object.keys(defaults).filter(function(k){
      var changed = d.en[k] != null || d.ar[k] != null;
      if(labelsState.changedOnly && !changed) return false;
      if(!q) return true;
      return [k, defaults[k], d.en[k] || "", d.ar[k] || ""].some(function(s){ return String(s).toLowerCase().indexOf(q) !== -1; });
    });
    var shown = keys.slice(0, labelsState.shown);
    labelsState.listed = { shown: shown.length, of: keys.length };
    document.getElementById("labelsMeta").textContent = t("Showing {n} of {n2} · {n3} changed",
      {n: shown.length, n2: keys.length, n3: labelsChanged(d)});
    if(!keys.length){
      host.innerHTML = '<p class="settings-hint">' + escapeHtml(t("No labels match.")) + '</p>';
      return;
    }
    host.innerHTML = shown.map(function(k){
      var changed = d.en[k] != null || d.ar[k] != null;
      var slots = labelSlots(k);
      return '<div class="label-row" data-label-key="' + escapeAttr(k) + '">' +
        '<div class="label-source">' +
          '<span class="label-default" dir="ltr" lang="en" data-no-i18n>' + escapeHtml(k) + '</span>' +
          (slots ? '<span class="label-pattern">' + escapeHtml(t("Keep {x} as written: the app fills them in.", {x: slots.split(",").map(function(s){ return "{" + s + "}"; }).join(" ")})) + '</span>' : '') +
          (changed ? '<span class="label-changed">' + escapeHtml(t("Changed")) + '</span>' : '') +
        '</div>' +
        '<label class="label-field"><span class="label-lang" lang="en" data-no-i18n>English</span>' +
          '<input type="text" maxlength="600" dir="ltr" data-label-lang="en" data-no-i18n value="' + escapeAttr(d.en[k] || "") + '" placeholder="' + escapeAttr(k) + '"></label>' +
        '<label class="label-field"><span class="label-lang" lang="ar" data-no-i18n>العربية</span>' +
          '<input type="text" maxlength="600" dir="rtl" data-label-lang="ar" data-no-i18n value="' + escapeAttr(d.ar[k] || "") + '" placeholder="' + escapeAttr(defaults[k]) + '"></label>' +
        '<button type="button" class="btn ghost small label-reset" data-label-reset' + (changed ? '' : ' hidden') + '>' + escapeHtml(t("Reset")) + '</button>' +
      '</div>';
    }).join("") + (keys.length > shown.length
      ? '<button type="button" class="btn ghost labels-more" id="labelsMoreBtn">' +
        escapeHtml(t("Show {n} more", {n: Math.min(LABELS_PAGE, keys.length - shown.length)})) + '</button>'
      : "");
  }

  function labelRowState(row){
    var d = labelsState.draft, k = row.getAttribute("data-label-key");
    var changed = d.en[k] != null || d.ar[k] != null;
    var reset = row.querySelector("[data-label-reset]");
    if(reset) reset.hidden = !changed;
    row.classList.remove("is-invalid");
    // The same list as before the edit: only the changed count moves.
    var listed = labelsState.listed || { shown: 0, of: 0 };
    document.getElementById("labelsMeta").textContent = t("Showing {n} of {n2} · {n3} changed",
      {n: listed.shown, n2: listed.of, n3: labelsChanged(d)});
  }
  onId("labelsList", "input", function(ev){
    var input = ev.target.closest("[data-label-lang]");
    if(!input || !labelsState.draft) return;
    var row = input.closest(".label-row"), k = row.getAttribute("data-label-key");
    var lang = input.getAttribute("data-label-lang");
    if(input.value.trim()) labelsState.draft[lang][k] = input.value;
    else delete labelsState.draft[lang][k];
    labelRowState(row);
    setLabelsDirty(true);
  });
  onId("labelsList", "click", function(ev){
    if(ev.target.closest("#labelsMoreBtn")){
      labelsState.shown += LABELS_PAGE;
      renderLabels();
      return;
    }
    var reset = ev.target.closest("[data-label-reset]");
    if(!reset || !labelsState.draft) return;
    var row = reset.closest(".label-row"), k = row.getAttribute("data-label-key");
    delete labelsState.draft.en[k];
    delete labelsState.draft.ar[k];
    row.querySelectorAll("[data-label-lang]").forEach(function(i){ i.value = ""; });
    labelRowState(row);
    setLabelsDirty(true);
  });
  var labelsSearchTimer = 0;
  onId("labelsSearch", "input", function(){
    var v = this.value;
    clearTimeout(labelsSearchTimer);
    labelsSearchTimer = setTimeout(function(){
      labelsState.query = v;
      labelsState.shown = LABELS_PAGE;
      renderLabels();
    }, 120);
  });
  onId("labelsChangedOnly", "change", function(){
    labelsState.changedOnly = this.checked;
    labelsState.shown = LABELS_PAGE;
    renderLabels();
  });
  onId("discardLabelsBtn", "click", function(){
    labelsState.draft = cloneLabels(labelsState.saved);
    setLabelsDirty(false);
    renderLabels();
    showToast(t("Changes discarded."), "info");
  });
  onId("saveLabelsBtn", "click", async function(){
    if(!isAdmin || !labelsState.draft || labelsState.missing) return;
    var d = labelsState.draft, defaults = labelDefaults();
    // A reworded pattern keeps its {…} parts, or the app has nowhere to put
    // the number, the time or the name it fills in.
    var bad = null;
    ["en", "ar"].forEach(function(lang){
      Object.keys(d[lang]).forEach(function(k){
        var want = lang === "en" ? labelSlots(k) : labelSlots(defaults[k] != null ? defaults[k] : k);
        if(!bad && labelSlots(d[lang][k]) !== want) bad = k;
      });
    });
    if(bad){
      document.querySelectorAll("#labelsList .label-row").forEach(function(row){
        row.classList.toggle("is-invalid", row.getAttribute("data-label-key") === bad);
      });
      showToast(t("“{x}” has to keep its {…} parts: the app fills them in.", {x: bad}), "error");
      return;
    }
    var payload = {};
    if(Object.keys(d.en).length) payload.en = d.en;
    if(Object.keys(d.ar).length) payload.ar = d.ar;
    var btn = this;
    btn.disabled = true;
    var res = await supabase.from("app_settings").update({label_overrides: payload}).eq("id", 1).select("label_overrides");
    btn.disabled = false;
    if(res.error){
      showToast(t("Couldn't save the labels: {e}", {e: friendlyError(res.error)}), "error");
      return;
    }
    labelsState.saved = cloneLabels(payload);
    labelsState.draft = cloneLabels(payload);
    setLabelsDirty(false);
    syncLabels(payload);
    renderLabels();
    showToast(t("Labels saved. Everyone sees them the next time they open the app."), "success");
  });
  onId("cnav-admin-labels", "click", function(){ loadLabels(); });

  async function loadAnnouncementHide(){
    announcementHiddenAt = null;
    // Before the migration there is no table to ask, and the request would
    // only be a 404 in the console.
    if(!currentUser || !announcementExtras) return;
    try{
      var res = await (takePrefetch("announcementHide", currentUser.id) ||
        supabase.from("announcement_hides").select("hidden_at").eq("user_id", currentUser.id).limit(1));
      var row = !res.error && Array.isArray(res.data) ? res.data[0] : null;
      if(row && row.hidden_at) announcementHiddenAt = row.hidden_at;
    }catch(e){}
  }

  // Optimistic, like clearing a message. The local mark copies the
  // announcement's own posted time rather than this device's clock: a phone
  // running a few minutes slow would otherwise "hide" it at a moment before
  // it went up, and it would come straight back. The server stamps its own
  // clock either way.
  async function hideAnnouncement(){
    var s = appSettingsRow;
    if(!announcementExtras || !s || !announcementShowing()) return;
    var before = announcementHiddenAt;
    announcementHiddenAt = s.announcement_posted_at || new Date().toISOString();
    applyAppSettings(s);
    try{
      var res = await supabase.rpc("hide_announcement");
      if(res.error) throw res.error;
    }catch(err){
      console.error(err);
      announcementHiddenAt = before;
      applyAppSettings(s);
      showToast("Couldn't hide the announcement: " + friendlyError(err), "error");
    }
  }
  onId("announcementHideBtn", "click", function(){
    // The row is about to disappear; the panel's close button is always there
    // for focus to land on, same as clearing a message.
    document.getElementById("notifCloseBtn").focus();
    hideAnnouncement();
  });

  // Applies org-wide settings that affect every user, not just admins.
  function applyAppSettings(s){
    appSettingsRow = s || null;
    paintScheduleAccess();
    paintScheduleSource();
    var banner = document.getElementById("announcementBanner");
    if(announcementLive(s) && !announcementHiddenByMe(s)){
      document.getElementById("announcementText").textContent = s.announcement;
      banner.classList.add("show");
    } else {
      banner.classList.remove("show");
    }
    var regBtn = document.getElementById("showRegisterBtn");
    if(regBtn) regBtn.style.display = (s && s.allow_registration === false) ? "none" : "";
  }

  // Registration and the schedule a new sign-up actually gets were two
  // separate acts of memory, in two different console sections — nothing
  // stopped an admin turning sign-ups on while defaultsAreSet stayed false,
  // so every new hire silently landed on the Sun–Thu/8h fallback. This
  // doesn't force the order, it just makes the gap visible where the "allow
  // registrations" decision is actually made.
  function updateRegistrationDefaultsHint(){
    var hint = document.getElementById("registrationDefaultsHint");
    if(!hint) return;
    hint.hidden = !(document.getElementById("setAllowRegistration").checked && !defaultsAreSet);
  }
  onId("registrationDefaultsHintBtn", "click", function(){
    var nav = document.getElementById("cnav-admin-defaults");
    if(nav) nav.click();
  });

  // ---------- Team Schedule (app_settings.default_settings) ----------
  // The one schedule the team works to. handle_new_user() copies it into a
  // new account's user_settings row; saving it here also moves everyone who
  // is on it to the new one (see saveDefaultsBtn). It used to be
  // "Organisation Defaults", a template copied once at sign-up and never
  // again, beside "Apply to everyone" and "Give these to people with no
  // schedule" in other places: three ways of saying what the team's hours
  // were. The column itself started life as {} and nothing wrote to it, so
  // every new employee silently started on DEFAULT_SETTINGS.
  var defaultsAreSet = false;
  var defaultsRaw = null;   // the Team Schedule as last loaded, for Discard

  function buildDefaultsDayPicker(){
    var wrap = document.getElementById("defaultsDayPicker");
    // The same row as Settings > Schedule's: "Sun" on screen, the full name
    // for screen readers and as the tooltip.
    wrap.innerHTML = DAY_NAMES.map(function(name, i){
      return '<input type="checkbox" id="dwd'+i+'" value="'+i+'"><label for="dwd'+i+'" title="'+DAY_FULL[i]+'">' +
        '<span aria-hidden="true">'+name+'</span><span class="visually-hidden">'+DAY_FULL[i]+'</span></label>';
    }).join("");
  }

  function fillDefaultsForm(raw, force){
    defaultsRaw = raw || null;
    defaultsAreSet = !!(raw && typeof raw === "object" && Object.keys(raw).length);
    updateRegistrationDefaultsHint();
    var d = normalizeSettings(raw || {});
    // The Team Schedule as saved: what "on the team schedule" is measured
    // against, here and on everyone's Schedule page.
    teamSchedule = defaultsAreSet ? d : null;
    teamScheduleLoaded = true;
    paintScheduleSource();
    // People marks who is on a schedule of their own, against this one.
    if(adminUsersCache && adminUsersCache.length) renderAdminPeople();
    setNavDesc("adminDefaultsState",
      defaultsAreSet ? "Everyone's week and hours"
                     : "Not set — using Sun–Thu, 8h",
      !defaultsAreSet);
    if(defaultsDirty && !force) return;
    DAY_NAMES.forEach(function(_, i){
      var box = document.getElementById("dwd"+i);
      if(box) box.checked = d.workDays.indexOf(i) !== -1;
    });
    document.getElementById("dIn").value = d.standardIn;
    document.getElementById("dOut").value = d.standardOut;
    paintDefaultsTarget();
    document.getElementById("dLeaveDays").value = d.annualLeaveDays;
    renderPeriodRows(d.periods, "defaultsPeriodsList");
    setDefaultsDirty(false);
  }

  function readDefaultsForm(){
    var days = [];
    DAY_NAMES.forEach(function(_, i){
      var box = document.getElementById("dwd"+i);
      if(box && box.checked) days.push(i);
    });
    if(!days.length){
      showToast("Pick at least one working day.", "error");
      return null;
    }
    var sin = document.getElementById("dIn").value;
    var sout = document.getElementById("dOut").value;
    if(!sin || !sout){
      showToast("Set both a Standard Start and a Standard End.", "error");
      return null;
    }
    if(spanMin(sin, sout) <= 0){
      showToast("Standard End has to be after Standard Start.", "error");
      return null;
    }
    var rawPeriods = readPeriodRows("defaultsPeriodsList");
    var periodsErr = validatePeriods(rawPeriods);
    if(periodsErr){ showToast(periodsErr, "error"); return null; }
    // Run it through the same normaliser every other schedule goes through, so
    // a value that would be rejected on a personal schedule can't enter the org
    // default by the back door.
    return normalizeSettings({
      workDays: days,
      targetMin: spanMin(sin, sout),
      standardIn: sin,
      standardOut: sout,
      annualLeaveDays: document.getElementById("dLeaveDays").value,
      periods: rawPeriods
    });
  }

  // Saving the Team Schedule moves everyone on it to the new one: anyone
  // whose week, times and Ramadan dates match the team schedule being
  // replaced, and anyone with no schedule row at all (who would otherwise be
  // measured against the built-in Sun–Thu fallback). Anyone an admin gave a
  // schedule of their own keeps it. Leave days and reminder switches are each
  // person's own and are never touched. Everyone's rows are read first; if
  // that read fails nothing is saved, because guessing who is on the team
  // schedule would move the wrong people.
  onId("saveDefaultsBtn", "click", async function(){
    var btn = this;
    var team = readDefaultsForm();
    if(!team) return;
    var before = teamSchedule;
    var rows;
    try{
      var cur = await supabase.from("user_settings").select("user_id,settings");
      if(cur.error) throw cur.error;
      rows = cur.data || [];
    }catch(err){
      showToast("Couldn't read everyone's schedules, so nothing was saved: " + friendlyError(err), "error");
      return;
    }
    var byId = {};
    rows.forEach(function(r){ byId[r.user_id] = r.settings; });
    var onTeam = [], ownCount = 0;
    allProfiles.forEach(function(p){
      var row = byId[p.id];
      if(!row || (before && scheduleKey(row) === scheduleKey(before))) onTeam.push(p);
      else ownCount++;
    });
    var moves = !before || scheduleKey(before) !== scheduleKey(team);
    var toWrite = onTeam.filter(function(p){ return moves || !byId[p.id]; });

    if(toWrite.length){
      var ok = await showConfirm(
        toWrite.length + " " + (toWrite.length === 1 ? "person is" : "people are") +
        " on the team schedule and will work to this one." +
        (ownCount ? " " + ownCount + " with a schedule of their own keep" + (ownCount === 1 ? "s it" : " theirs") + "." : "") +
        " Leave days aren't changed.",
        {title:"Save the Team Schedule?", confirmText:"Save for " + toWrite.length}
      );
      if(!ok) return;
    }

    btn.disabled = true;
    var failedNames = [];
    try{
      var res = await supabase.from("app_settings").update({
        default_settings: team,
        updated_at: new Date().toISOString(),
        updated_by: currentUser.id
      }).eq("id", 1);
      if(res.error) throw res.error;
    }catch(err){
      btn.disabled = false;
      showToast("Couldn't save the Team Schedule: " + friendlyError(err), "error");
      return;
    }
    var mine = scheduleOf(team);
    for(var i = 0; i < toWrite.length; i++){
      var p = toWrite[i];
      btn.textContent = "Saving " + (i + 1) + " of " + toWrite.length + "…";
      // Their row with the team's schedule laid over it: their own leave days
      // and reminder switches stay. No row yet: the whole team schedule,
      // leave days included, as a new account would get.
      var next = byId[p.id] ? Object.assign({}, normalizeSettings(byId[p.id]), mine) : Object.assign({}, team);
      try{
        await sbSaveSettings(p.id, normalizeSettings(next));
        if(p.id === viewedUserId) settings = normalizeSettings(next);
      }catch(err){
        failedNames.push(p.full_name || p.email);
      }
    }
    btn.disabled = false;
    btn.textContent = "Save Team Schedule";
    teamSettingsCache = null;
    fillDefaultsForm(team, true);
    renderAll();
    await loadAdminSettingsOwners();
    renderAdminPeople();
    showToast(failedNames.length
      ? "Team Schedule saved, but " + failedNames.length + " couldn't be moved to it: " +
        failedNames.slice(0, 3).join(", ") + (failedNames.length > 3 ? " and " + (failedNames.length - 3) + " more" : "") + ". Save again to retry."
      : toWrite.length
        ? "Team Schedule saved. " + toWrite.length + " " + (toWrite.length === 1 ? "person is" : "people are") + " on it."
        : "Team Schedule saved.",
      failedNames.length ? "error" : "success");
  });

  // ---------- Sign-up and the announcement: one row, saved in pieces ----------
  // Both live in app_settings. They shared a "Save App Settings" button, so
  // the sign-up checkbox waited for a Save in the announcement's section.
  // Each now writes only its own columns: the sign-up switch the moment it
  // moves (People), the banner when it is posted or taken down
  // (Announcement). Read back, because the database stamps
  // announcement_posted_at and a hide is measured against that.
  async function saveAppSettingsPatch(payload, btn){
    payload.updated_at = new Date().toISOString();
    payload.updated_by = currentUser.id;
    if(btn) btn.disabled = true;
    try{
      var res = await supabase.from("app_settings").update(payload).eq("id", 1).select();
      if(res.error) throw res.error;
      var saved = Array.isArray(res.data) && res.data[0] ? res.data[0]
        : Object.assign({}, appSettingsRow || {}, payload);
      applyAppSettings(saved);
      return saved;
    }catch(err){
      showToast("Couldn't save: " + friendlyError(err), "error");
      return null;
    }finally{
      if(btn) btn.disabled = false;
    }
  }

  onId("setAllowRegistration", "change", async function(){
    var box = this;
    var on = box.checked;
    // The warning under the switch says this passively; turning sign-up on
    // is the moment it takes effect, so it is confirmed here.
    if(on && !defaultsAreSet){
      var proceed = await showConfirm(
        "No team schedule is set. Anyone who signs up now starts on a Sun–Thu, 8h week " +
        "instead of your hours, until you change it.",
        {title:"Open sign-up with no team schedule?", confirmText:"Open Anyway"}
      );
      if(!proceed){ box.checked = false; updateRegistrationDefaultsHint(); return; }
    }
    box.disabled = true;
    var saved = await saveAppSettingsPatch({allow_registration: on});
    box.disabled = false;
    if(!saved) box.checked = !on;
    else showToast(on ? "Sign-up is open." : "Sign-up is closed.", "success");
    updateRegistrationDefaultsHint();
  });

  onId("setScheduleEdit", "change", async function(){
    var box = this;
    var on = box.checked;
    box.disabled = true;
    var saved = await saveAppSettingsPatch({allow_schedule_edit: on});
    box.disabled = false;
    if(!saved) box.checked = !on;
    else showToast(on ? "People can edit their own times." : "Only admins can edit schedules now.", "success");
  });

  // The message being typed survives a refresh of the console; posting, or
  // nothing having been typed, lets the saved one fill the field.
  var announceDirty = false;
  function fillAnnouncementForm(s, force){
    s = s || {};
    if(force || !announceDirty){
      document.getElementById("setAnnouncement").value = s.announcement || "";
      document.getElementById("setAnnouncementUntil").value = s.announcement_until || "";
      announceDirty = false;
    }
    paintAnnouncementState(s);
  }
  function paintAnnouncementState(s){
    s = s || {};
    var live = announcementLive(s);
    var ended = !live && !!(s.announcement_active && s.announcement);
    var box = document.getElementById("announceState");
    if(box){
      box.classList.toggle("is-live", live);
      document.getElementById("announceStateTitle").textContent =
        live ? "Showing to everyone" : ended ? "Ended" : "Not showing";
      document.getElementById("announceStateMeta").textContent =
        live ? (s.announcement_until ? "Until " + fmtDateNoYear(s.announcement_until) + "." : "Until you take it down.")
        : ended ? "Its end date has passed." : "Nothing is up right now.";
      document.getElementById("takeDownAnnouncementBtn").hidden = !live;
      document.getElementById("postAnnouncementBtn").textContent = live ? "Update Announcement" : "Post Announcement";
    }
    updateAnnouncementCount();
    setNavDesc("cnavDescApp", announcementNavDesc(s));
  }
  function updateAnnouncementCount(){
    var field = document.getElementById("setAnnouncement");
    var out = document.getElementById("setAnnouncementCount");
    if(!field || !out) return;
    var max = field.getAttribute("maxlength");
    out.textContent = field.value.length + "/" + max;
    out.classList.toggle("is-full", field.value.length >= +max);
  }
  ["setAnnouncement", "setAnnouncementUntil"].forEach(function(id){
    onId(id, "input", function(){ announceDirty = true; updateAnnouncementCount(); });
  });

  onId("postAnnouncementBtn", "click", async function(){
    var text = document.getElementById("setAnnouncement").value.trim();
    var until = document.getElementById("setAnnouncementUntil").value || null;
    if(!text){
      showToast("Write the message first.", "error");
      document.getElementById("setAnnouncement").focus();
      return;
    }
    // A banner that has already ended would look posted and show nothing.
    if(announcementExtras && until && until < todayStr()){
      showToast("That end date has already passed. Pick today or later, or leave it empty.", "error");
      return;
    }
    var wasLive = announcementLive(appSettingsRow);
    var payload = {announcement_active: true, announcement: text};
    if(announcementExtras) payload.announcement_until = until;
    var saved = await saveAppSettingsPatch(payload, this);
    if(!saved) return;
    fillAnnouncementForm(saved, true);
    showToast(wasLive ? "Announcement updated." : "Announcement posted. Everyone sees it now.", "success");
  });

  // Down, not deleted: the message stays in the field to post again.
  onId("takeDownAnnouncementBtn", "click", async function(){
    var saved = await saveAppSettingsPatch({announcement_active: false}, this);
    if(!saved) return;
    fillAnnouncementForm(saved, true);
    showToast("Announcement taken down.", "success");
  });

  // ---------- Notifications (admin composer) ----------
  // Composing here is nothing more than inserting a row into
  // push_notifications — send-push (a Supabase Edge Function, on its own
  // cron tick) is the only thing that ever actually talks to a push
  // service, whether the row came from here or from the automatic
  // clock-out reminder. "Send now" also invokes it directly so the common
  // case doesn't wait out the next tick to feel like it went anywhere; a
  // failed direct invoke isn't fatal, since the row is already queued and
  // the cron tick picks it up within a minute regardless.
  var notifyTarget = "all";
  var notifyWhen = "now";
  var notifySelectedIds = new Set();
  // What admin_push_reach last told us, or null when it has not told us
  // anything. null is NOT zero: the RPC is best-effort by design (see
  // renderNotifyReach), and a composer that cannot reach it must say nothing
  // about numbers rather than claim nobody is subscribed. "We don't know" is a
  // state this app already treats as first-class everywhere else.
  var notifyReachCache = null;
  // The ids from that same payload, as a Set, or null when the deployed
  // function predates 20260917140000_push_reach_per_person.sql. Null is not an
  // empty set: an older function means we do not know who is reachable, and a
  // picker that greys everybody out on that basis would be inventing an
  // answer. Every use below falls back to saying nothing.
  var notifyReachableIds = null;

  // Setters rather than inline handler bodies, because the composer is now
  // driven from two places: the toggles themselves, and "Reuse" loading an
  // earlier notification back into it.
  function setNotifyTarget(value){
    notifyTarget = value;
    document.querySelectorAll("#csec-admin-notifications [data-notify-target]").forEach(function(b){
      var on = b.getAttribute("data-notify-target") === value;
      b.classList.toggle("active", on);
      b.setAttribute("aria-pressed", on ? "true" : "false");
    });
    document.getElementById("notifyPeoplePicker").hidden = value !== "users";
    updateNotifyCounters();
  }
  function setNotifyWhen(value){
    notifyWhen = value;
    document.querySelectorAll("#csec-admin-notifications [data-notify-when]").forEach(function(b){
      var on = b.getAttribute("data-notify-when") === value;
      b.classList.toggle("active", on);
      b.setAttribute("aria-pressed", on ? "true" : "false");
    });
    document.getElementById("notifyScheduleWrap").hidden = value !== "later";
  }
  document.querySelectorAll("#csec-admin-notifications [data-notify-target]").forEach(function(btn){
    btn.addEventListener("click", function(){ setNotifyTarget(btn.getAttribute("data-notify-target")); });
  });
  document.querySelectorAll("#csec-admin-notifications [data-notify-when]").forEach(function(btn){
    btn.addEventListener("click", function(){ setNotifyWhen(btn.getAttribute("data-notify-when")); });
  });

  // Both fields have a maxlength the browser enforces silently, so the only
  // sign you had hit it was that typing stopped doing anything. A push
  // notification is also read in a place with far less room than the field
  // it was typed into, which is the real reason to see the count.
  // How many of the currently picked people can actually receive a push, or
  // null when the deployed reach function does not say.
  function notifyReachablePicked(){
    if(!notifyReachableIds) return null;
    var n = 0;
    notifySelectedIds.forEach(function(id){ if(notifyReachableIds.has(id)) n++; });
    return n;
  }

  function updateNotifyCounters(){
    [["notifyTitle","notifyTitleCount"], ["notifyBody","notifyBodyCount"]].forEach(function(pair){
      var field = document.getElementById(pair[0]);
      var out = document.getElementById(pair[1]);
      if(!field || !out) return;
      var max = field.getAttribute("maxlength");
      out.textContent = field.value.length + "/" + max;
      out.classList.toggle("is-full", field.value.length >= +max);
    });
    var picked = notifyTarget === "users" ? notifySelectedIds.size : null;
    var el = document.getElementById("notifyPickedCount");
    if(el){
      el.hidden = picked === null;
      var label = picked === 1 ? "1 person selected" : picked + " people selected";
      // "2 selected" was the whole sentence whether both could receive it or
      // neither could. The second clause only appears when it says something
      // the first does not.
      var reachable = notifyReachablePicked();
      if(reachable !== null && picked && reachable < picked){
        label += reachable ? " · " + reachable + " reachable" : " · none reachable";
      }
      el.textContent = label;
    }
  }
  ["notifyTitle","notifyBody"].forEach(function(id){
    var el = document.getElementById(id);
    if(el) el.addEventListener("input", updateNotifyCounters);
  });

  function renderNotifyPeopleList(){
    var wrap = document.getElementById("notifyPeopleList");
    if(!wrap) return;
    var term = (document.getElementById("notifyPeopleSearch").value || "").trim().toLowerCase();
    var shown = adminUsersCache.filter(function(u){
      if(!term) return true;
      return ((u.full_name || "") + " " + (u.email || "")).toLowerCase().indexOf(term) !== -1;
    });
    wrap.innerHTML = shown.length ? shown.map(function(u){
      var checked = notifySelectedIds.has(u.id);
      // Marked, not disabled. A scheduled send can legitimately name somebody
      // who has notifications off today and turns them on before it goes out,
      // so refusing the pick would be wrong; what was wrong was saying nothing
      // and counting them as reached. When notifyReachableIds is null we know
      // nothing about anybody and say nothing about anybody.
      var off = notifyReachableIds && !notifyReachableIds.has(u.id);
      return '<label class="check-row" style="margin-top:4px;">'+
        '<input type="checkbox" data-notify-person="'+escapeAttr(u.id)+'"'+(checked ? " checked" : "")+'>'+
        '<span dir="auto">'+escapeHtml(u.full_name || u.email)+
          (off ? ' <span class="notify-off">notifications off</span>' : '')+
        '</span>'+
      '</label>';
    }).join("") : '<p class="settings-hint" style="margin:0;">No one matches that search.</p>';
  }
  onId("notifyPeopleSearch", "input", renderNotifyPeopleList);
  onId("notifyPeopleList", "change", function(ev){
    var box = ev.target.closest("[data-notify-person]");
    if(!box) return;
    var id = box.getAttribute("data-notify-person");
    if(box.checked) notifySelectedIds.add(id); else notifySelectedIds.delete(id);
    updateNotifyCounters();
  });

  onId("sendNotificationBtn", "click", async function(){
    var btn = this;
    var title = document.getElementById("notifyTitle").value.trim();
    var body = document.getElementById("notifyBody").value.trim();
    if(!title || !body){
      showToast("Add a title and a message before sending.", "error");
      return;
    }
    var targetIds = Array.from(notifySelectedIds);
    if(notifyTarget === "users" && !targetIds.length){
      showToast("Pick at least one person, or switch to Everyone.", "error");
      return;
    }

    var scheduledFor = new Date();
    if(notifyWhen === "later"){
      var raw = document.getElementById("notifySchedule").value;
      if(!raw){ showToast("Pick a date and time to schedule for.", "error"); return; }
      scheduledFor = new Date(raw);
      if(isNaN(scheduledFor.getTime())){ showToast("That date and time isn't valid.", "error"); return; }
    }
    // A few seconds of slack rather than an exact >now check — "now" picked
    // in the datetime field is, by the time this runs, technically already
    // a moment in the past.
    var isImmediate = scheduledFor.getTime() <= Date.now() + 5000;
    var whenPhrase = isImmediate ? " now" : ", scheduled for " + scheduledFor.toLocaleString(APP_LOCALE);
    // The "specific people" branch has always named its real count — "Send this
    // to 2 selected people now?" — and the "everyone" branch never did, even
    // though the composer prints the exact figure three lines above the button.
    // So a send that reached nobody was word-for-word a send that reached the
    // whole team, at the moment of deciding and again at the moment of being
    // told. Push cannot be unsent.
    //
    // A scheduled send deliberately keeps the unnumbered phrasing: today's
    // figure is not a promise about a delivery next Tuesday. It still carries
    // the number as context, which is a different claim.
    var reachN = notifyReachCache ? notifyReachCache.subscribed : null;
    var confirmMsg;
    if(notifyTarget !== "all"){
      var pickedReach = notifyReachablePicked();
      confirmMsg = "Send this to " + targetIds.length + " selected " +
        (targetIds.length === 1 ? "person" : "people") + whenPhrase + "?";
      if(pickedReach !== null && pickedReach < targetIds.length){
        confirmMsg += pickedReach
          ? " Only " + pickedReach + " of them " + (pickedReach === 1 ? "has" : "have") +
            " notifications on, so the rest will not see it."
          : " None of them have notifications on, so it will reach no one.";
      }
    } else if(reachN === null){
      // Unknown, not zero. Say no more than we know.
      confirmMsg = "Send this to everyone who has notifications on" + whenPhrase + "?";
    } else if(!isImmediate){
      confirmMsg = "Send this to everyone who has notifications on" + whenPhrase + "? " +
        (reachN ? reachN + (reachN === 1 ? " person has" : " people have") + " them on right now."
                : "Nobody has them on right now.");
    } else if(reachN){
      confirmMsg = "Send this to the " + reachN + (reachN === 1 ? " person who has" : " people who have") +
        " notifications on now?";
    } else {
      confirmMsg = "Nobody has notifications on, so sending now would reach no one. Send anyway?";
    }
    if(!(await showConfirm(confirmMsg, {title:"Send notification?", confirmText:"Send"}))) return;

    btn.disabled = true; btn.textContent = "Sending…";
    try{
      var payload = {
        created_by: currentUser.id,
        title: title,
        body: body,
        target_type: notifyTarget,
        target_user_ids: notifyTarget === "users" ? targetIds : null,
        scheduled_for: scheduledFor.toISOString()
      };
      var res = await supabase.from("push_notifications").insert(payload).select().single();
      if(res.error) throw res.error;

      if(isImmediate){
        try{ await supabase.functions.invoke("send-push", {body:{id: res.data.id}}); }
        catch(e){ /* already queued — the cron tick still delivers it within a minute */ }
      }

      document.getElementById("notifyTitle").value = "";
      document.getElementById("notifyBody").value = "";
      document.getElementById("notifySchedule").value = "";
      notifySelectedIds.clear();
      renderNotifyPeopleList();
      updateNotifyCounters();
      // "Notification sent." was the same sentence whether it went to the whole
      // team or to nobody at all. It names the reach now, and a delivery to no
      // one is not reported as a success — the row is saved either way, which
      // is why the message says so rather than pretending nothing happened.
      if(!isImmediate){
        showToast("Notification scheduled for " + scheduledFor.toLocaleString(APP_LOCALE) + ".", "success");
      } else if(notifyTarget !== "all" || reachN === null){
        showToast("Notification sent.", "success");
      } else if(reachN){
        showToast("Sent to " + reachN + (reachN === 1 ? " person." : " people."), "success");
      } else {
        showToast("Saved, but it reached nobody — no one has notifications on yet.", "info");
      }
      await renderNotifyHistory();
    }catch(err){
      showToast("Couldn't send that: " + friendlyError(err), "error");
    }finally{
      btn.disabled = false; btn.textContent = "Send Notification";
    }
  });

  var NOTIFY_STATUS_BADGE = {
    pending: '<span class="audit-action a-update">Scheduled</span>',
    sending: '<span class="audit-action a-update">Sending</span>',
    sent: '<span class="audit-action a-insert">Sent</span>',
    failed: '<span class="audit-action a-delete">Failed</span>',
    canceled: '<span class="audit-action a-admin">Canceled</span>'
  };
  // Which of the two things in this table a row is. They are stored together
  // on purpose — one sender code path — but they are not the same object to an
  // administrator: one is a message a person wrote and is answerable for, the
  // other is the hourly clock-out reminder firing per person per open shift.
  // Left unseparated the second buries the first within a few days, which is
  // the whole reason the filter above the list exists.
  function isAutomaticNotification(n){ return !n.created_by; }

  // Who a notification actually went to, named. "2 people" told an admin the
  // size of something they had themselves chosen one by one, and never which
  // two — the one fact the history is for.
  function notifyAudience(n){
    if(n.target_type === "all") return {text:"Everyone", full:"Everyone"};
    var ids = n.target_user_ids || [];
    var names = ids.map(nameFor);
    var full = names.join(", ");
    if(names.length <= 3) return {text: full || "Nobody", full: full};
    return {text: names.slice(0, 2).join(", ") + " and " + (names.length - 2) + " more", full: full};
  }

  var notifyHistoryFilter = "all";
  var notifyHistoryRows = [];

  var DELIVERY_LABEL = {
    delivered: '<span class="audit-action a-insert">Delivered</span>',
    failed:    '<span class="audit-action a-delete">Failed</span>',
    expired:   '<span class="audit-action a-admin">Expired</span>'
  };
  // One line per device: whose it is, which device, what happened, and — when
  // something went wrong — why, in a sentence rather than a status code.
  // Grouped per person, because someone with a phone and a laptop is one
  // person to follow up with, not two rows to reconcile.
  function notifyDeliveriesHtml(rows){
    if(!rows.length){
      return '<p class="settings-hint" style="margin:0;">' +
        'No devices were recorded for this send. Sends made before per-device ' +
        'recording was added report totals only.</p>';
    }
    var byUser = {};
    rows.forEach(function(d){
      (byUser[d.user_id] = byUser[d.user_id] || []).push(d);
    });
    // Anyone who had a problem first: this list is opened to find them.
    var ids = Object.keys(byUser).sort(function(a, b){
      var bad = function(id){ return byUser[id].some(function(d){ return d.status !== "delivered"; }) ? 0 : 1; };
      return bad(a) - bad(b) || nameFor(a).localeCompare(nameFor(b));
    });
    return '<ul class="notify-people-list">' + ids.map(function(id){
      return '<li>'+
        '<div class="notify-person" dir="auto">'+escapeHtml(nameFor(id))+'</div>'+
        byUser[id].map(function(d){
          return '<div class="notify-device">'+
            (DELIVERY_LABEL[d.status] || escapeHtml(d.status))+
            ' <span class="notify-device-name">'+escapeHtml(d.device || "Unrecognised device")+'</span>'+
            (d.status !== "delivered" && d.error_detail
              ? '<div class="notify-device-why">'+escapeHtml(d.error_detail)+'</div>'
              : '')+
          '</div>';
        }).join("")+
      '</li>';
    }).join("") + '</ul>';
  }

  // Counts only, and admin-gated in the database (see the migration
  // 20260909055532_admin_push_reach.sql for why this cannot be a client-side
  // query). Best-effort on purpose: if the function isn't deployed to a given
  // project yet, the composer loses a sentence and keeps working, rather than
  // the panel failing to render over a line of context.
  async function renderNotifyReach(){
    var el = document.getElementById("notifyReach");
    if(!el) return;
    var reach;
    try{
      var res = await supabase.rpc("admin_push_reach");
      if(res.error) throw res.error;
      reach = res.data;
    }catch(err){ notifyReachCache = null; notifyReachableIds = null; el.hidden = true; return; }
    if(!reach){ notifyReachCache = null; notifyReachableIds = null; el.hidden = true; return; }
    notifyReachCache = reach;
    notifyReachableIds = Array.isArray(reach.subscribed_ids)
      ? new Set(reach.subscribed_ids) : null;
    renderNotifyPeopleList();

    el.hidden = false;
    el.classList.toggle("is-empty", !reach.subscribed);
    if(!reach.subscribed){
      setNavDesc("cnavDescNotifications", "Nobody reachable yet");
      el.textContent = "Nobody has notifications on yet, so this would reach no one. " +
        "Each person turns them on in Settings › Reminders.";
      return;
    }
    // The one fact that decides whether sending anything is worth doing.
    setNavDesc("cnavDescNotifications",
      reach.subscribed + " of " + reach.people + " reachable");
    el.textContent = reach.subscribed + " of " + reach.people +
      (reach.people === 1 ? " person has" : " people have") + " notifications on, across " +
      reach.devices + (reach.devices === 1 ? " device" : " devices") + ". Only they get it.";
  }

  async function renderNotifyHistory(){
    var wrap = document.getElementById("notifyHistoryList");
    if(!wrap) return;
    var res;
    try{
      res = await supabase.from("push_notifications").select("*").order("created_at", {ascending:false}).limit(60);
      if(res.error) throw res.error;
    }catch(err){
      wrap.innerHTML = '<p class="settings-hint" style="margin:0;">Couldn\'t load notification history: ' +
        escapeHtml(friendlyError(err)) + '</p>';
      return;
    }
    notifyHistoryRows = res.data || [];
    paintNotifyHistory();
  }

  // Split from the fetch so the filter re-renders without a round trip.
  function paintNotifyHistory(){
    var wrap = document.getElementById("notifyHistoryList");
    if(!wrap) return;
    var all = notifyHistoryRows;
    var counts = {
      all: all.length,
      admin: all.filter(function(n){ return !isAutomaticNotification(n); }).length,
      auto: all.filter(isAutomaticNotification).length
    };
    // Only when there is something to tell apart: with nothing sent, or
    // every row of one kind, each button would show the same list.
    var filterBar = document.querySelector("#csec-admin-notifications .notify-filter");
    var splits = counts.admin > 0 && counts.auto > 0;
    if(filterBar) filterBar.hidden = !splits;
    if(!splits) notifyHistoryFilter = "all";
    Array.prototype.forEach.call(document.querySelectorAll("[data-notify-filter]"), function(btn){
      var k = btn.getAttribute("data-notify-filter");
      var on = k === notifyHistoryFilter;
      btn.classList.toggle("active", on);
      btn.setAttribute("aria-pressed", on ? "true" : "false");
      var c = btn.querySelector(".choice-count");
      if(c) c.textContent = counts[k];
    });

    var rows = all.filter(function(n){
      if(notifyHistoryFilter === "admin") return !isAutomaticNotification(n);
      if(notifyHistoryFilter === "auto") return isAutomaticNotification(n);
      return true;
    });

    if(!rows.length){
      wrap.innerHTML = '<p class="settings-hint" style="margin:0;">'+
        (all.length ? "Nothing here under this filter." : "Nothing sent yet.")+'</p>';
      return;
    }

    // Anything still waiting comes first, soonest first: a queued send is the
    // only row in this list you can still do something about, and by
    // created_at it sorted in among sends that are already history.
    var waiting = rows.filter(function(n){ return n.status === "pending" || n.status === "sending"; })
      .sort(function(a, b){ return new Date(a.scheduled_for) - new Date(b.scheduled_for); });
    var done = rows.filter(function(n){ return n.status !== "pending" && n.status !== "sending"; });

    wrap.innerHTML = waiting.concat(done).map(function(n){
      var who = notifyAudience(n);
      var auto = isAutomaticNotification(n);
      var hasRun = n.status === "sent" || n.status === "failed";
      var whenStamp = n.status === "sent" ? n.sent_at : n.scheduled_for;
      var whenAbs = whenStamp ? new Date(whenStamp).toLocaleString(APP_LOCALE) : "";
      var canCancel = n.status === "pending" && new Date(n.scheduled_for).getTime() > Date.now();
      var canRetry = n.status === "failed";

      var meta = [
        (n.status === "sent" ? "Sent " : n.status === "pending" ? "Scheduled " : "") + fmtRelative(whenStamp),
        "To " + who.text
      ];
      // Delivery is only a fact once a send has run. Before that a count of
      // zero is not "nobody got it", it is "this has not happened yet".
      if(n.status === "sent" || n.status === "failed"){
        // "3 devices · 1 failed" counted things without identifying any of
        // them, and a count you cannot act on is not much better than no
        // count. The summary still leads with numbers, because that is what a
        // scan wants — but "Who got it" opens the list behind them.
        var got = n.recipient_count || 0;
        var lost = n.failure_count || 0;
        meta.push(got === 0 && lost === 0
          ? "Reached nobody"
          : "Delivered to " + got + (got === 1 ? " device" : " devices") +
            (lost ? " · " + lost + " failed" : ""));
      }
      meta.push(auto ? "Automatic" : "From " + escapeHtml(nameFor(n.created_by)));

      return '<div class="notify-item" role="listitem">'+
        '<div class="notify-item-main">'+
          '<div class="attention-title">'+(NOTIFY_STATUS_BADGE[n.status] || escapeHtml(n.status))+
            ' <span dir="auto">'+escapeHtml(n.title)+'</span>'+
            (auto ? ' <span class="notify-auto-tag">Reminder</span>' : '')+'</div>'+
          // The message itself. Its absence was the single strangest gap in
          // this panel: a log of things you sent that never showed what you
          // sent, so "did that go out with the right wording" was
          // unanswerable from the one screen built to answer it.
          '<p class="notify-item-body" dir="auto">'+escapeHtml(n.body)+'</p>'+
          '<div class="attention-note"'+(whenAbs ? ' title="'+escapeAttr(whenAbs)+'"' : '')+'>'+
            meta.join(" · ")+'</div>'+
          (who.text !== who.full
            ? '<div class="attention-note notify-item-who" title="'+escapeAttr(who.full)+'">'+escapeHtml(who.full)+'</div>'
            : '')+
          // A failure that names no reason leaves an admin with nothing to do
          // but send it again and hope. error_detail has been recorded since
          // this table existed; it was simply never read back out.
          // Now shown for any send that had failures, not only one whose
          // every device failed: a broadcast that mostly worked is exactly
          // the case where the reason was previously invisible.
          ((n.status === "failed" || n.failure_count) && n.error_detail
            ? '<p class="notify-item-error">'+escapeHtml(n.error_detail)+'</p>'
            : '')+
          (hasRun
            ? '<div class="notify-people" data-people-for="'+escapeAttr(n.id)+'" hidden></div>'
            : '')+
        '</div>'+
        '<div class="notify-item-actions">'+
          (canCancel ? '<button type="button" class="btn ghost small" data-cancel-notify="'+escapeAttr(n.id)+'">Cancel</button>' : '')+
          (canRetry ? '<button type="button" class="btn ghost small" data-retry-notify="'+escapeAttr(n.id)+'">Retry</button>' : '')+
          (hasRun ? '<button type="button" class="btn ghost small" data-who-notify="'+escapeAttr(n.id)+'" aria-expanded="false">Who got it</button>' : '')+
          '<button type="button" class="btn ghost small" data-reuse-notify="'+escapeAttr(n.id)+'">Reuse</button>'+
        '</div>'+
      '</div>';
    }).join("");
  }
  Array.prototype.forEach.call(document.querySelectorAll("[data-notify-filter]"), function(btn){
    btn.addEventListener("click", function(){
      notifyHistoryFilter = btn.getAttribute("data-notify-filter");
      paintNotifyHistory();
    });
  });

  onId("notifyHistoryList", "click", async function(ev){
    var cancelBtn = ev.target.closest("[data-cancel-notify]");
    var retryBtn = ev.target.closest("[data-retry-notify]");
    var reuseBtn = ev.target.closest("[data-reuse-notify]");
    var whoBtn = ev.target.closest("[data-who-notify]");

    // Per-device outcomes, fetched only when asked for: a broadcast to a large
    // team is one row per device, and every notification in the list carrying
    // its own set of them would be the bulk of the panel's traffic for
    // something most rows never get expanded.
    if(whoBtn){
      var wid = whoBtn.getAttribute("data-who-notify");
      var panel = document.querySelector('[data-people-for="'+CSS.escape(wid)+'"]');
      if(!panel) return;
      if(!panel.hidden){
        panel.hidden = true;
        whoBtn.setAttribute("aria-expanded", "false");
        return;
      }
      panel.hidden = false;
      whoBtn.setAttribute("aria-expanded", "true");
      if(panel.getAttribute("data-loaded") !== "1"){
        panel.innerHTML = '<p class="settings-hint" style="margin:0;">Loading…</p>';
        try{
          var dres = await supabase.from("push_deliveries")
            .select("user_id,device,status,status_code,error_detail")
            .eq("notification_id", wid);
          if(dres.error) throw dres.error;
          panel.innerHTML = notifyDeliveriesHtml(dres.data || []);
          panel.setAttribute("data-loaded", "1");
        }catch(err){
          panel.innerHTML = '<p class="settings-hint" style="margin:0;">Couldn\'t load the delivery list: '+
            escapeHtml(friendlyError(err))+'</p>';
        }
      }
      return;
    }

    if(cancelBtn){
      var id = cancelBtn.getAttribute("data-cancel-notify");
      cancelBtn.disabled = true;
      try{
        // Only a still-pending row can be canceled -- one send-push has
        // already claimed (status='sending' or later) must run to completion.
        var res = await supabase.from("push_notifications").update({status:"canceled"}).eq("id", id).eq("status", "pending");
        if(res.error) throw res.error;
        await renderNotifyHistory();
      }catch(err){
        showToast("Couldn't cancel that: " + friendlyError(err), "error");
        cancelBtn.disabled = false;
      }
      return;
    }

    // Send the same row again rather than composing a copy of it: the
    // failure is on the record, and a second row would report the same
    // message twice with no sign the first attempt was the same send.
    if(retryBtn){
      var rid = retryBtn.getAttribute("data-retry-notify");
      if(!(await showConfirm("Try sending this notification again?",
        {title:"Retry send?", confirmText:"Retry"}))) return;
      retryBtn.disabled = true;
      try{
        var r = await supabase.from("push_notifications")
          .update({status:"pending", scheduled_for:new Date().toISOString(), error_detail:null})
          .eq("id", rid).eq("status", "failed");
        if(r.error) throw r.error;
        try{ await supabase.functions.invoke("send-push", {body:{id: rid}}); }
        catch(e){ /* queued -- the cron tick picks it up within a minute */ }
        showToast("Retrying that notification.", "success");
        await renderNotifyHistory();
      }catch(err){
        showToast("Couldn't retry that: " + friendlyError(err), "error");
        retryBtn.disabled = false;
      }
      return;
    }

    // Load an old message back into the composer. Sending the same notice
    // again -- a weekly reminder, a repeated closure -- meant retyping it
    // from whatever the history happened to still show of it.
    if(reuseBtn){
      var uid = reuseBtn.getAttribute("data-reuse-notify");
      var src = notifyHistoryRows.find(function(x){ return x.id === uid; });
      if(!src) return;
      document.getElementById("notifyTitle").value = src.title;
      document.getElementById("notifyBody").value = src.body;
      setNotifyTarget(src.target_type === "all" ? "all" : "users");
      notifySelectedIds.clear();
      (src.target_user_ids || []).forEach(function(id){ notifySelectedIds.add(id); });
      renderNotifyPeopleList();
      setNotifyWhen("now");
      updateNotifyCounters();
      document.getElementById("notifyTitle").scrollIntoView({block:"center", behavior:"smooth"});
      document.getElementById("notifyTitle").focus();
      showToast("Loaded into the composer. Nothing has been sent.", "success");
    }
  });

  // ---------- Data health ----------
  // Each check used to be a counted query (head:true, no rows travel) so it
  // stayed honest as the table grows. That told the admin a number and
  // stopped — the only way to act on "3 open shifts from past days" was to
  // walk the viewer switcher person by person hunting for them. Fetching a
  // bounded page of the real rows alongside the exact count keeps the same
  // cost (still one indexed query, still capped, never the whole table) but
  // turns the number into a worklist: name, day, and a link straight to it.
  var HEALTH_ROW_LIMIT = 8;
  async function findEntries(build, limit){
    var q = supabase.from("entries").select("id,user_id,date", {count:"exact"});
    var res = await build(q).order("date").limit(limit);
    if(res.error) throw res.error;
    return {rows: (res.data || []).slice(0, limit), count: res.count || 0};
  }
  function nameFor(userId){
    var u = adminUsersCache.find(function(x){ return x.id === userId; });
    return u ? (u.full_name || u.email) : "Unknown user";
  }
  // Renders the worklist under a finding: one deep-linking row per person/day,
  // capped at what was fetched, with a plain-text tail for the rest rather
  // than pretending the list is complete.
  function attentionRowsHtml(rows, totalCount){
    var extra = totalCount - rows.length;
    return '<ul class="attention-rows">' +
      rows.map(function(r){
        return '<li><button type="button" class="link-btn" data-goto-user="'+escapeAttr(r.userId)+'"'+
          (r.date ? ' data-goto-date="'+escapeAttr(r.date)+'"' : '')+
          ' data-goto-tab="'+escapeAttr(r.tab || "log")+'">'+escapeHtml(r.label)+'</button></li>';
      }).join("") +
      // There were once dates to narrow here; the rest show as these are fixed.
      (extra > 0 ? '<li class="attention-more">+ ' + extra + ' more. They show here as these are fixed.</li>' : '') +
    '</ul>';
  }
  // Same jump the People list's "Open Record" makes (switch the viewer, land
  // on their data), generalised with an optional exact day so a health
  // finding can drop the admin straight onto the offending row instead of
  // just the person's whole history.
  function gotoUserRecord(userId, opts){
    opts = opts || {};
    if(opts.date){
      document.getElementById("searchInput").value = "";
      document.getElementById("typeFilterSelect").value = "all";
      sharedPeriod = {year:"all", month:"all"};
      document.getElementById("fromDate").value = opts.date;
      document.getElementById("toDate").value = opts.date;
      logScrollLimit = LOG_SCROLL_CHUNK;
      updateAdvancedFilterBadge();
    }
    var sel = document.getElementById("viewerSelect");
    if(sel && sel.value !== userId){
      sel.value = userId;
      sel.dispatchEvent(new Event("change"));
    } else if(opts.date){
      populateFilters();
      renderLog();
    }
    document.querySelector('.tab-btn[data-tab="'+(opts.tab || "log")+'"]').click();
    document.getElementById("appShell").scrollIntoView({behavior:"smooth", block:"start"});
  }
  onId("adminAttentionList", "click", function(ev){
    var btn = ev.target.closest("[data-goto-user]");
    if(!btn) return;
    gotoUserRecord(btn.getAttribute("data-goto-user"), {
      date: btn.getAttribute("data-goto-date") || null,
      tab: btn.getAttribute("data-goto-tab") || "log"
    });
  });

  // How many records need fixing, or null when the checks could not run at
  // all — said as such rather than as "all clear", the one wrong answer here.
  // It rides on the Data & Backup nav row, the row you would open to see the
  // checks themselves, as every row says what its section holds.
  function setHealthSummary(toFix){
    healthToFix = toFix;
    paintDataNav();
  }

  // drawAfter: renderAdmin's schedules and people-list loads, sent alongside
  // this. The three checks ask now; who has no schedule is worked out from
  // those two, so that waits for them.
  async function renderAdminHealth(drawAfter){
    var wrap = document.getElementById("adminAttentionList");
    var today = todayStr();
    var horizon = dateToStr(new Date(Date.now() + 400*24*60*60*1000));
    var findings = [];

    try{
      var checks = Promise.all([
        // Clocked in, never clocked out, on a day that has already ended. These
        // days are left out of every average and total (shortfallState).
        findEntries(function(q){
          return q.not("clock_in","is",null).is("clock_out",null).lt("date", today);
        }, HEALTH_ROW_LIMIT),
        // Regular days carrying no hours at all — usually an import or a bulk
        // apply that landed on a working day and blanked it.
        findEntries(function(q){
          return q.eq("type","regular").is("clock_in",null).is("clock_out",null).lt("date", today);
        }, HEALTH_ROW_LIMIT),
        // Dated beyond any plausible roster. The CHECK constraint stops the
        // year-9999 case now, but older rows predate it.
        findEntries(function(q){ return q.gt("date", horizon); }, HEALTH_ROW_LIMIT)
      ]);
      // Handled where it is awaited, below; this only keeps a failure that
      // lands while drawAfter is still pending from counting as unhandled.
      checks.catch(function(){});
      if(drawAfter){
        try{ await drawAfter; }catch(e){ /* worked out from what loaded */ }
      }
      var noScheduleUsers = adminSettingsOwners
        ? adminUsersCache.filter(function(u){ return !adminSettingsOwners.has(u.id); })
        : null;
      var noSchedule = noScheduleUsers ? noScheduleUsers.length : null;

      var results = await checks;

      if(noSchedule !== null){
        findings.push({
          count: noSchedule,
          // Not "of their own": an Own schedule is one that differs from
          // the Team Schedule, which these people do not have either.
          title: noSchedule === 1 ? "1 person has no schedule"
                                  : noSchedule + " people have no schedule",
          note: "Their hours, lateness and leave are all measured against the fallback " +
                "Sunday–Thursday 08:00–16:00 week. Saving the Team Schedule puts them on it.",
          clear: "Everyone has a schedule.",
          rowsTotal: noSchedule,
          rows: noScheduleUsers.slice(0, HEALTH_ROW_LIMIT).map(function(u){
            return {userId: u.id, tab: "settings", label: u.full_name || u.email};
          })
        });
      }
      findings.push({
        count: results[0].count,
        title: results[0].count === 1 ? "1 open shift from a past day" : results[0].count + " open shifts from past days",
        note: "Someone clocked in and never clocked out. The day counts for nothing until the clock-out is added.",
        clear: "No unfinished shifts.",
        rowsTotal: results[0].count,
        rows: results[0].rows.map(function(r){
          return {userId: r.user_id, date: r.date, tab: "log", label: nameFor(r.user_id) + " — " + fmtDate(r.date)};
        })
      });
      findings.push({
        count: results[1].count,
        title: results[1].count === 1 ? "1 blank working day" : results[1].count + " blank working days",
        note: "Regular days holding no clock times at all, usually from an import or a company-wide apply.",
        clear: "No blank working days.",
        rowsTotal: results[1].count,
        rows: results[1].rows.map(function(r){
          return {userId: r.user_id, date: r.date, tab: "log", label: nameFor(r.user_id) + " — " + fmtDate(r.date)};
        })
      });
      findings.push({
        count: results[2].count,
        title: results[2].count === 1 ? "1 entry dated far in the future" : results[2].count + " entries dated far in the future",
        note: "More than 400 days ahead. These distort the Log's year filter and every monthly total.",
        clear: "No implausible dates.",
        rowsTotal: results[2].count,
        rows: results[2].rows.map(function(r){
          return {userId: r.user_id, date: r.date, tab: "log", label: nameFor(r.user_id) + " — " + fmtDate(r.date)};
        })
      });
    }catch(err){
      wrap.innerHTML = '<p class="settings-hint" style="margin:0;">Couldn\'t run the data checks: ' +
        escapeHtml(friendlyError(err)) + '</p>';
      setHealthSummary(null);
      return;
    }

    // Worst first, but clean checks are still listed — an admin needs to see
    // that a check ran and passed, not be left guessing whether it ran at all.
    findings.sort(function(a, b){ return b.count - a.count; });
    // The nav row says the same thing in one line, so the state of the data
    // is readable from every section rather than only from this one.
    setHealthSummary(findings.reduce(function(n, f){ return n + f.count; }, 0));
    wrap.innerHTML = findings.map(function(f){
      return '<div class="attention-item" role="listitem">'+
        '<span class="attention-count'+(f.count ? '' : ' is-clear')+'">'+(f.count ? f.count : '✓')+'</span>'+
        '<div class="attention-body">'+
          '<div class="attention-title">'+escapeHtml(f.count ? f.title : f.clear)+'</div>'+
          (f.count ? '<div class="attention-note">'+escapeHtml(f.note)+'</div>' : '')+
          (f.count && f.rows && f.rows.length ? attentionRowsHtml(f.rows, f.rowsTotal) : '')+
        '</div>'+
      '</div>';
    }).join("");
  }

  onId("auditFilterAction", "change", resetAuditPaging);
  onId("auditFilterUser", "change", resetAuditPaging);
  onId("auditFilterSince", "change", resetAuditPaging);
  onId("auditFilterUntil", "change", resetAuditPaging);
  onId("auditFilterSearch", "input", resetAuditPaging);

  // ---------- Company-Wide Days (Admin) ----------
  // What is marked for the whole team, and which Saudi holidays nobody has
  // marked yet, each with the button that deals with it (src/company-days.js
  // works it out). It was a line of bare dates (2026-12-29): no names, no way
  // to take a day back, and two people's own days listed as everyone's.
  //
  // The menu row counts the year's public holidays, as dates, not entries. In
  // December it is about the coming year, the one to set up. A fixed holiday
  // under a month away that nobody has marked takes the row over.
  var companyList = null, companySeq = 0;
  async function loadCompanyDays(drawAfter){
    var seq = ++companySeq;
    var now = new Date(), y = now.getFullYear() + (now.getMonth() === 11 ? 1 : 0), rows = [];
    var ahead = document.getElementById("companyDaysList"), past = document.getElementById("companyDaysPast");
    try{
      for(var at = 0;; at += ENTRIES_PAGE_SIZE){
        var res = await supabase.from("entries").select("user_id,date,type,note")
          .in("type", COMPANY_TYPES).gte("date", now.getFullYear() + "-01-01")
          .order("date").order("user_id").range(at, at + ENTRIES_PAGE_SIZE - 1);
        if(res.error) throw res.error;
        rows = rows.concat(res.data || []);
        if((res.data || []).length < ENTRIES_PAGE_SIZE) break;
      }
      if(drawAfter) await drawAfter;
    }catch(err){
      if(seq !== companySeq) return;
      // A figure that could not be read must not read as zero.
      setNavDesc("cnavDescBulk", "Mark a holiday for the whole team at once");
      companyList = null;
      past.hidden = true;
      ahead.innerHTML = '<li class="day-row"><span class="away-empty">Couldn’t load these days. ' + escapeHtml(friendlyError(err)) + '</span></li>';
      return;
    }
    if(seq !== companySeq) return;
    var days = companyDays(rows, teamPeople().map(function(p){ return p.id; }), teamSchedule || settings, todayStr());
    companyList = days.ahead.concat(days.earlier);
    ahead.innerHTML = days.ahead.map(companyDayRow).join("");
    past.hidden = !days.earlier.length;
    document.getElementById("companyDaysPastHead").textContent = "Earlier in " + now.getFullYear();
    document.getElementById("companyDaysPastList").innerHTML = days.earlier.map(companyDayRow).join("");

    var n = days.holidays.filter(function(d){ return yearKey(d) === String(y); }).length;
    var due = days.ahead.find(function(i){ return i.kind === "day" && i.inDays <= 30; });
    setNavDesc("cnavDescBulk", due ? due.title + " not marked yet"
      : n ? n + (n === 1 ? " public holiday in " : " public holidays in ") + y
      : "No public holidays in " + y + " yet", !!due);
  }
  function companyDayName(i){ return i.title || i.name || typeLabel(i.type); }
  function companyDayRow(i){
    var d = dateFromStr(i.from), all = teamPeople().length, marked = i.kind === "entry";
    var at = companyList.indexOf(i), name = companyDayName(i), short = i.missing.length;
    var btn = function(act, cls, text, label){
      return '<button type="button" class="' + cls + '" data-day="' + at + '" data-act="' + act + '" aria-label="' + escapeHtml(label) + '">' + text + '</button>';
    };
    var bits = [i.from === i.to ? d.toLocaleDateString(APP_LOCALE, {weekday:"long"}) : fmtDateNoYear(i.from) + " – " + fmtDateNoYear(i.to)];
    if(i.dates.length > 1) bits.push(i.dates.length + " days");
    if(i.name && i.type !== "holiday") bits.push(typeLabel(i.type));
    bits.push(!marked ? (i.kind === "eid" ? "Expected" : "Not marked yet") : short ? (all - short) + " of " + all + " people" : "Everyone");
    return '<li class="day-row' + (marked ? "" : " is-open") + '">' +
      '<span class="cu-date" aria-hidden="true"><span class="cu-month">' + escapeHtml(d.toLocaleDateString(APP_LOCALE, {month:"short"})) + '</span>' +
        '<span class="cu-day">' + d.getDate() + '</span></span>' +
      '<span class="cu-text"><span class="cu-title"' + (i.name ? ' dir="auto"' : "") + '>' + escapeHtml(name) + '</span>' +
        '<span class="visually-hidden">' + escapeHtml(fmtDateNoYear(i.from)) + '</span>' +
        '<span class="cu-sub">' + bits.map(function(b){ return '<span>' + escapeHtml(b) + '</span>'; }).join("") + '</span></span>' +
      (i.kind === "day" ? btn("mark", "btn ghost small", "Mark", "Mark " + name) : "") +
      (i.kind === "eid" ? btn("dates", "btn ghost small", "Set Dates", "Set Dates for " + name) : "") +
      (marked && short && i.to >= todayStr() ? btn("add", "btn ghost small", "Add " + short + (short === 1 ? " Person" : " People"), "Add " + short + (short === 1 ? " Person" : " People") + " to " + name) : "") +
      (marked ? btn("remove", "day-remove", '<svg width="17" height="17" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M4 7h16M9.5 7V4.8h5V7M6.5 7l.8 12.2h9.4L17.5 7M10.2 10.8v5M13.8 10.8v5"/></svg>', "Remove " + name) : "") +
    '</li>';
  }
  onId("csec-admin-bulk", "click", function(ev){
    var btn = ev.target.closest("[data-act]"), i = btn && companyList && companyList[btn.getAttribute("data-day")];
    if(!i) return;
    var act = btn.getAttribute("data-act");
    if(act === "mark") markCompanyDays(i.dates, i.type, t(i.title), teamPeople());
    else if(act === "add") markCompanyDays(i.dates, i.type, i.note, teamPeople().filter(function(p){ return i.missing.indexOf(p.id) !== -1; }));
    else if(act === "remove") removeCompanyDay(i);
    else {
      // The moon sets an Eid's days, so the form opens on the expected one
      // for the admin to say which they are.
      document.getElementById("bulkApplyType").value = "holiday";
      document.getElementById("bulkApplyNote").value = t(i.title);
      var from = document.getElementById("bulkApplyFromDate"), to = document.getElementById("bulkApplyToDate");
      from.value = to.value = to.min = i.from;
      document.getElementById("companyDaysForm").scrollIntoView({behavior: window.matchMedia("(prefers-reduced-motion: reduce)").matches ? "auto" : "smooth", block: "nearest"});
      from.focus({preventScroll: true});
    }
  });
  async function removeCompanyDay(i){
    if(companyDaysBusy) return;
    var held = teamPeople().length - i.missing.length;
    if(!await showConfirm(
      "For " + (i.missing.length ? "" : "all ") + peopleCount(held) + ", " + daysSaid(i.dates) + ".",
      {title: "Remove " + companyDayName(i) + "?", confirmText: "Remove", danger: true})) return;
    var taken = [];
    await changeCompanyDays(async function(){ taken = await takeOffCompanyDays(i.dates, i.type); },
      "Removed " + companyDayName(i) + ".", "Couldn't remove that: ", function(){
        return changeCompanyDays(function(){ return sbBulkUpsertEntries(taken.map(entryAsRow)); },
          "Put back " + companyDayName(i) + ".", "Couldn't undo that: ");
      });
  }

  // ---------- Who's Away (Admin) ----------
  // Everyone not in the office on a given week: every entry whose type is
  // not "regular" (leave, sick, holiday, remote, trip, training...), one row
  // per person with each stretch of days collapsed to "type · first – last".
  // A day off the whole team shares (a public holiday marked for everyone)
  // is said once, as "Everyone", instead of on every person's row.
  var awayWeekOffset = 0;
  var awayLoadSeq = 0;

  function awayWeekStart(offset){
    var d = weekStartDate(todayStr());
    d.setDate(d.getDate() + offset * 7);
    return d;
  }
  function addDaysStr(s, n){
    var d = dateFromStr(s);
    d.setDate(d.getDate() + n);
    return dateToStr(d);
  }
  // Two dates belong to one stretch when nothing but non-working days lies
  // between them: leave Thursday and Sunday is one stretch in a Sun-Thu week.
  function awayContiguous(a, b){
    var work = (settings.workDays || []);
    var d = addDaysStr(a, 1);
    while(d < b){
      if(work.indexOf(dateFromStr(d).getDay()) !== -1) return false;
      d = addDaysStr(d, 1);
    }
    return d === b;
  }
  function awaySpans(rows){
    var byType = {};
    rows.forEach(function(r){ (byType[r.type] = byType[r.type] || []).push(r.date); });
    var spans = [];
    Object.keys(byType).forEach(function(type){
      var dates = byType[type].slice().sort();
      var cur = null;
      dates.forEach(function(d){
        if(cur && awayContiguous(cur.to, d)) cur.to = d;
        else { cur = {type:type, from:d, to:d}; spans.push(cur); }
      });
    });
    return spans.sort(function(a, b){ return a.from < b.from ? -1 : a.from > b.from ? 1 : 0; });
  }
  function awaySpanHtml(s){
    var dates = s.from === s.to ? fmtDateShort(s.from) : fmtDateShort(s.from) + " – " + fmtDateShort(s.to);
    return '<div class="away-span">' +
      '<i class="away-dot" style="background:' + (DAY_TYPE_COLORS[s.type] || "var(--ink-100)") + '"></i>' +
      '<span class="away-type">' + escapeHtml(typeLabel(s.type)) + '</span>' +
      '<span class="away-dates">' + escapeHtml(dates) + '</span>' +
    '</div>';
  }

  // drawAfter: renderAdmin's people-list load, sent alongside this; the list
  // is what says who is deactivated, so this waits for it before drawing.
  async function loadWhosAway(drawAfter){
    if(!isAdmin) return;
    var seq = ++awayLoadSeq;
    var startD = awayWeekStart(awayWeekOffset);
    var from = dateToStr(startD), to = addDaysStr(from, 6);
    document.getElementById("awayWeekTitle").textContent =
      awayWeekOffset === 0 ? "This week" : awayWeekOffset === 1 ? "Next week" :
      awayWeekOffset === -1 ? "Last week" : "Week of " + fmtDateNoYear(from);
    document.getElementById("awayWeekRange").textContent = fmtDateNoYear(from) + " – " + fmtDateNoYear(to);
    document.getElementById("awayTodayBtn").hidden = awayWeekOffset === 0;
    var list = document.getElementById("awayList");

    var rows;
    try{
      var res = await supabase.from("entries").select("user_id,date,type")
        .gte("date", from).lte("date", to).neq("type", "regular");
      if(res.error) throw res.error;
      rows = res.data || [];
    }catch(err){
      if(seq !== awayLoadSeq) return;
      list.innerHTML = '<p class="away-empty">Couldn’t load who’s away. ' + escapeHtml(friendlyError(err)) + '</p>';
      return;
    }
    if(seq !== awayLoadSeq) return;
    if(drawAfter){
      try{ await drawAfter; }catch(e){ /* the fallback below still draws */ }
      if(seq !== awayLoadSeq) return;
    }

    // The admin people list knows who is deactivated; the switcher's list
    // does not, so it is only the fallback.
    var people = (adminUsersCache.length ? adminUsersCache : allProfiles)
      .filter(function(p){ return !p.deactivated; });
    var active = {};
    people.forEach(function(p){ active[p.id] = p; });
    rows = rows.filter(function(r){ return active[r.user_id]; });

    // A (date, type) every active person shares is the whole team's day.
    var shared = {};
    if(people.length > 1){
      var count = {};
      rows.forEach(function(r){ var k = r.date + "|" + r.type; count[k] = (count[k] || 0) + 1; });
      Object.keys(count).forEach(function(k){ if(count[k] === people.length) shared[k] = true; });
    }
    var everyone = [], byPerson = {};
    rows.forEach(function(r){
      var k = r.date + "|" + r.type;
      if(shared[k]){
        if(!everyone.some(function(e){ return e.date === r.date && e.type === r.type; })) everyone.push(r);
        return;
      }
      (byPerson[r.user_id] = byPerson[r.user_id] || []).push(r);
    });

    var groups = Object.keys(byPerson).map(function(id){
      var p = active[id];
      return { name: p.full_name || p.email || "Someone", spans: awaySpans(byPerson[id]) };
    }).sort(function(a, b){
      return a.spans[0].from < b.spans[0].from ? -1 : a.spans[0].from > b.spans[0].from ? 1 :
        a.name.localeCompare(b.name);
    });
    if(everyone.length) groups.unshift({ name: "Everyone", everyone: true, spans: awaySpans(everyone) });

    list.innerHTML = groups.length ? groups.map(function(g){
      return '<div class="away-row' + (g.everyone ? ' is-everyone' : '') + '">' +
        '<span class="away-name" dir="auto">' + escapeHtml(g.name) + '</span>' +
        '<div class="away-spans">' + g.spans.map(awaySpanHtml).join("") + '</div>' +
      '</div>';
    }).join("") : '<p class="away-empty">' +
      (awayWeekOffset < 0 ? "Everyone was in that week." : awayWeekOffset === 0 ? "Everyone’s in this week." : "Nobody is away that week so far.") + '</p>';

    if(awayWeekOffset === 0){
      var n = groups.filter(function(g){ return !g.everyone; }).length;
      // Not "a day off": the day everyone shares can be remote or training.
      var teamDays = {};
      everyone.forEach(function(e){ teamDays[e.date] = 1; });
      var td = Object.keys(teamDays).length;
      setNavDesc("cnavDescAway", n ? (n === 1 ? "1 person away this week" : n + " people away this week")
        : td ? "Everyone away " + (td === 1 ? "1 day" : td + " days") + " this week" : "Everyone’s in this week");
    }
  }
  onId("awayPrevBtn", "click", function(){ awayWeekOffset--; loadWhosAway(); });
  onId("awayNextBtn", "click", function(){ awayWeekOffset++; loadWhosAway(); });
  onId("awayTodayBtn", "click", function(){ awayWeekOffset = 0; loadWhosAway(); });
  onId("cnav-admin-away", "click", function(){ loadWhosAway(); });

  // ---------- Leave Carry-Over (Admin) ----------
  // Unused leave moves to the next year when an admin says so, up to the
  // policy's limit (owner, 2026-12-27; src/leave.js). The list arrives filled
  // in from each person's own record. Somebody with no leave logged all year
  // is listed apart and starts at 0: that is more often leave nobody typed in
  // than a year without a day off.
  var carryRows = null, carryDirty = false, carrySeq = 0;

  // December sets the coming year up; from January on it is this year's.
  function carryInto(){
    var now = new Date();
    return now.getFullYear() + (now.getMonth() === 11 ? 1 : 0);
  }
  function carryDays(n){ return n + " " + (n === 1 ? "day" : "days"); }
  // What a Save would write: a changed figure, or one never saved that isn't
  // simply nothing.
  function carryPending(r){
    return r.saved === undefined ? r.value !== 0 || r.suggested !== 0 : r.value !== r.saved;
  }
  async function loadLeaveCarry(drawAfter){
    if(!isAdmin) return;
    var seq = ++carrySeq, to = carryInto(), from = to - 1;
    document.getElementById("carryIntro").textContent =
      "Unused leave from " + from + ", to use by the end of " + to + ". Up to " + LEAVE_CARRY_MAX + " days each.";
    var list = document.getElementById("carryList");
    var byUser = {};
    try{
      for(var at = 0;; at += ENTRIES_PAGE_SIZE){
        var res = await supabase.from("entries").select("user_id,date,type")
          .gte("date", from + "-01-01").lte("date", from + "-12-31").in("type", ["leave", "halfleave"])
          .order("date").order("user_id").range(at, at + ENTRIES_PAGE_SIZE - 1);
        if(res.error) throw res.error;
        (res.data || []).forEach(function(e){ (byUser[e.user_id] = byUser[e.user_id] || []).push(e); });
        if((res.data || []).length < ENTRIES_PAGE_SIZE) break;
      }
      if(drawAfter) await drawAfter;
      if(!adminSettingsOwners || !adminUsersCache.length) throw new Error("The people list didn't load.");
    }catch(err){
      if(seq !== carrySeq || carryDirty) return;
      carryRows = null;
      list.innerHTML = '<p class="away-empty">Couldn’t load everyone’s leave. ' + escapeHtml(friendlyError(err)) + '</p>';
      paintCarryState();
      return;
    }
    // A refresh never takes back what is being typed.
    if(seq !== carrySeq || carryDirty) return;
    carryRows = adminUsersCache.filter(function(u){ return !u.deactivated; }).map(function(u){
      var s = normalizeSettings(adminSettingsById[u.id] || teamSchedule);
      var y = leaveYear(byUser[u.id] || [], s, from, function(d){ return scheduledFor(s, d); });
      var saved = s.leaveCarry && s.leaveCarry[to];
      var suggested = y.used > 0 ? y.canCarry : 0;
      return { id: u.id, name: u.full_name || u.email || "Someone", year: y, saved: saved, suggested: suggested,
        value: saved === undefined ? suggested : saved };
    }).sort(function(a, b){ return a.name.localeCompare(b.name); });
    drawLeaveCarry(from);
  }
  function drawLeaveCarry(from){
    var rowHtml = function(r){
      var i = carryRows.indexOf(r), left = r.year.left;
      // Leave logged after the figure was saved can leave fewer days than it.
      var over = r.saved > r.year.canCarry;
      return '<div class="setting-row carry-row">' +
        '<span class="setting-row-text"><strong id="carryName' + i + '"><bdi>' + escapeHtml(r.name) + '</bdi></strong>' +
          '<em id="carryLeft' + i + '"' + (over ? ' class="is-over"' : "") + '>' + (left > 0 ? (over ? "Only " : "") + left + " of " + r.year.total + " days left" : "No days left") + '</em></span>' +
        '<input type="number" min="0" max="' + r.year.canCarry + '" step="0.5" inputmode="decimal" data-carry="' + i + '" value="' + r.value + '"' +
          ' aria-labelledby="carryName' + i + '" aria-describedby="carryLeft' + i + '"' + (r.year.canCarry || r.value ? "" : " disabled") + '>' +
      '</div>';
    };
    var some = carryRows.filter(function(r){ return r.year.used > 0; });
    var none = carryRows.filter(function(r){ return !r.year.used; });
    document.getElementById("carryList").innerHTML =
      (some.length ? '<div class="setting-list">' + some.map(rowHtml).join("") + '</div>' : "") +
      (none.length ? '<p class="console-subhead settings-group-gap">No leave logged in ' + from + '</p>' +
        '<p class="settings-hint">Ask them first. They may have taken leave without logging it.</p>' +
        '<div class="setting-list">' + none.map(rowHtml).join("") + '</div>' : "");
    paintCarryState();
  }
  function paintCarryState(){
    var to = carryInto(), rows = carryRows || [];
    var pending = rows.filter(carryPending).length, anySaved = rows.some(function(r){ return r.saved !== undefined; });
    var btn = document.getElementById("saveCarryBtn");
    btn.disabled = !pending;
    btn.textContent = "Save for " + to;
    var commit = document.getElementById("carryCommit");
    commit.hidden = !carryRows;
    commit.classList.toggle("is-dirty", !!pending);
    document.getElementById("carryNote").textContent = !pending ? "" : anySaved || carryDirty ? "Unsaved changes" : "Filled in for you. Not saved yet.";
    var given = rows.filter(function(r){ return r.saved > 0; });
    var days = given.reduce(function(n, r){ return n + r.saved; }, 0);
    setNavDesc("cnavDescCarry", given.length ? carryDays(days) + " carried into " + to : "Unused leave from " + (to - 1));
  }
  onId("carryList", "input", function(ev){
    var r = carryRows && carryRows[ev.target.getAttribute("data-carry")];
    if(!r) return;
    r.value = Number(ev.target.value);
    carryDirty = true;
    paintCarryState();
  });
  onId("saveCarryBtn", "click", async function(){
    var btn = this, to = carryInto();
    var wrong = carryRows.find(function(r){
      return carryPending(r) && !(r.value >= 0 && r.value <= r.year.canCarry && r.value * 2 === Math.round(r.value * 2));
    });
    if(wrong){
      showToast(wrong.name + " can carry over " + (wrong.year.canCarry ? "up to " + carryDays(wrong.year.canCarry) + ", in whole or half days." : "nothing: no days are left."), "error");
      return;
    }
    var pending = carryRows.filter(carryPending);
    var given = carryRows.filter(function(r){ return r.value > 0; });
    var days = given.reduce(function(n, r){ return n + r.value; }, 0);
    if(!await showConfirm(
      given.length ? carryDays(days) + " in all, for " + given.length + " " + (given.length === 1 ? "person" : "people") + "." : "Nobody will carry any leave over.",
      {title: "Carry leave into " + to + "?", confirmText: "Save"})) return;
    btn.disabled = true; btn.textContent = "Saving…";
    var failed = [];
    try{
      // Read again: people can change their own times, and writing back the
      // copy this screen opened with would undo that.
      var cur = await supabase.from("user_settings").select("user_id,settings");
      if(cur.error) throw cur.error;
      var byId = {};
      (cur.data || []).forEach(function(x){ byId[x.user_id] = x.settings; });
      for(var i = 0; i < pending.length; i++){
        var r = pending[i];
        var next = normalizeSettings(byId[r.id] || teamSchedule);
        next.leaveCarry = Object.assign({}, next.leaveCarry);
        next.leaveCarry[to] = r.value;
        try{
          await sbSaveSettings(r.id, next);
          r.saved = r.value;
          adminSettingsById[r.id] = next;
          if(r.id === viewedUserId){ settings = next; renderLeaveBalance(); }
        }catch(err){ failed.push(r.name); }
      }
      carryDirty = failed.length > 0;
      showToast(failed.length ? "Couldn't save for " + failed.join(", ") + ". Save again to retry." : "Carry-over saved.",
        failed.length ? "error" : "success");
    }catch(err){
      showToast("Couldn't save: " + friendlyError(err), "error");
    }
    paintCarryState();
  });

  async function renderAdmin(){
    // Belt and braces. The tab button is hidden for employees and every RPC and
    // policy behind this screen re-checks is_admin() server-side, but a stale
    // tab left open across a demotion should not keep painting the console.
    if(!isAdmin){
      document.getElementById("adminUsersList").innerHTML = "";
      document.getElementById("auditBody").innerHTML = "";
      return;
    }

    // Every request this screen makes leaves at once. They used to go in four
    // rounds, each waiting for the one before: the schedules, then eight
    // together, then Who's Away (behind the people list), then the data
    // checks (behind everything) -- four round trips to Singapore, ~1.3s at
    // 300ms each, before the screen was whole (2026-11-19). The schedules and
    // the people list are what other sections need to DRAW, not to ask: the
    // People list and the data checks mark who has no schedule, and Who's
    // Away needs to know who is deactivated. So each section sends its own
    // request now and waits for those two only before it draws.
    var ownersReady = loadAdminSettingsOwners();
    var peopleReady = loadAdminPeople(ownersReady);
    var teamReady = loadAppSettings();

    var bulkFrom = document.getElementById("bulkApplyFromDate");
    var bulkTo = document.getElementById("bulkApplyToDate");
    if(!bulkFrom.value) bulkFrom.value = todayStr();
    if(!bulkTo.value) bulkTo.value = bulkFrom.value;

    await Promise.all([
      peopleReady,
      renderAdminStats(),
      loadWhosAway(peopleReady).catch(function(){}),
      loadLeaveCarry(Promise.all([ownersReady, peopleReady])).catch(function(){}),
      resetAuditPaging(),
      renderCrashLog(),
      teamReady,
      renderNotifyHistory(),
      renderNotifyReach(),
      loadCompanyDays(Promise.all([peopleReady, teamReady])).catch(function(){}),
      renderAdminHealth(Promise.all([ownersReady, peopleReady]))
    ]);
  }

  onId("outboxRetryBtn", "click", function(){
    flushOutbox();
  });
  onId("loadFailRetryBtn", "click", async function(){
    var btn = this;
    btn.disabled = true; btn.textContent = "Trying…";
    try{ await loadDataForViewedUser(); }
    finally{ btn.disabled = false; btn.textContent = "Try Again"; }
  });
  onId("outboxDiscardBtn", "click", async function(){
    var mine = currentUser ? pendingFor(currentUser.id) : [];
    if(!mine.length) return;
    if(!await showConfirm(
      mine.length === 1
        ? "That punch will be lost. You'd have to add the time by hand."
        : "Those " + mine.length + " punches will be lost. You'd have to add the times by hand.",
      {title:"Discard the waiting punches?", danger:true, confirmText:"Discard"}
    )) return;
    outbox = outbox.filter(function(q){ return q.userId !== currentUser.id; });
    persistOutbox();
    await loadDataForViewedUser();
  });

  // ---------- Sign-in / sign-out transitions ----------
  // Records that this person used the app, which is the question the admin
  // People list was asking and auth.users.last_sign_in_at was not answering:
  // that column only moves on a real authentication event, and a persistent
  // session with silently refreshing tokens means someone can use this every
  // day for a month without producing one. The list read "27d ago" for people
  // who had logged a day that morning.
  //
  // Throttled per device rather than sent on every boot: the value is only
  // ever read as a coarse "when were they last around", so an hour's
  // granularity is all it needs, and a shared machine that signs in and out
  // repeatedly should not turn that into a write per page load. Server-set
  // (see touch_last_seen) and entirely best-effort — this never blocks
  // sign-in and a failure costs a slightly stale timestamp, nothing more.
  var LAST_SEEN_KEY = "attendance.lastSeenPing";
  var LAST_SEEN_EVERY_MS = 60 * 60 * 1000;
  function touchLastSeen(){
    try{
      var last = +(localStorage.getItem(LAST_SEEN_KEY) || 0);
      if(Date.now() - last < LAST_SEEN_EVERY_MS) return;
    }catch(e){ /* private mode: ping anyway rather than never */ }
    supabase.rpc("touch_last_seen").then(function(res){
      if(res && res.error) return;
      try{ localStorage.setItem(LAST_SEEN_KEY, String(Date.now())); }catch(e){}
    }, function(){});
  }

  async function handleSignedIn(user){
    // The device copy on screen is this person's (openFromDeviceCopy checked
    // the stored session); anyone else's sign-in replaces it outright.
    var overCopy = deviceCopyShowing && !!currentUser && currentUser.id === user.id;
    var copiedProfile = overCopy ? currentProfile : null;
    if(deviceCopyShowing && !overCopy) deviceCopyShowing = false;
    authSettled = true;
    currentUser = {id:user.id, email:user.email};
    bootingUserId = null;
    __authLinkError = null;   // shown on the sign-in screen until now; see handleSignedOut
    // See takePrefetch(). Promise.resolve() is what sends the two app tables'
    // requests now: a supabase query does nothing until something calls its
    // then(). The catch() only stops a failure that lands before anything
    // awaits it from being reported as unhandled; the awaiting code still
    // sees the error and handles it as it always did.
    signInPrefetch = {
      userId: user.id,
      data: Promise.all([sbFetchEntries(user.id), sbFetchSettings(user.id)]),
      appSettings: Promise.resolve(supabase.from("app_settings").select("*").eq("id", 1).maybeSingle()),
      announcementHide: Promise.resolve(supabase.from("announcement_hides").select("hidden_at")
        .eq("user_id", user.id).limit(1)),
      // An administrator's last visit here says they are one: the people list
      // goes now rather than after the profile confirms it. Only a guess about
      // when to ask -- what comes back is the database's decision (RLS), and
      // it is used only once the profile has said admin.
      people: copiedProfile && copiedProfile.role === "admin" ? Promise.resolve(fetchSwitcherProfiles()) : null
    };
    signInPrefetch.data.catch(function(){});
    signInPrefetch.appSettings.catch(function(){});
    signInPrefetch.announcementHide.catch(function(){});
    if(signInPrefetch.people) signInPrefetch.people.catch(function(){});
    // The bell's history, with the first round rather than two rounds later
    // behind the record and the app settings: it needs only who this is, and
    // it paints the bell itself when it lands. Fire-and-forget -- it is
    // chrome, and must not hold sign-in behind a network call.
    loadPushNotifications().catch(function(){});

    try{
      var res = await supabase.from("profiles").select("*").eq("id", user.id).single();
      if(res.error) throw res.error;
      currentProfile = res.data;
    }catch(err){
      // The profile-creation trigger can lag by a beat right after signup — retry once.
      await new Promise(function(r){ setTimeout(r, 700); });
      try{
        var res2 = await supabase.from("profiles").select("*").eq("id", user.id).single();
        // The retry has to check res2.error the way the first attempt checks
        // res.error. supabase-js RESOLVES on a query error rather than
        // rejecting — {data: null, error: {...}} — so a failed retry never
        // reached this catch. It assigned null to currentProfile, and the next
        // line threw "Cannot read properties of null (reading 'role')" out of
        // handleSignedIn, before showApp() and before anything drew the person
        // card. What the user saw was a signed-in app with a 363x332 empty box
        // where their photo belongs and "—" for their name, with no error
        // anywhere that named a cause.
        if(res2.error) throw res2.error;
        if(!res2.data) throw new Error("no profile row for " + user.id);
        currentProfile = res2.data;
      }catch(err2){
        // The copy kept on this device knows who this is; failing that, the
        // greeting is "Good morning" alone rather than greeting the email
        // address as though it were a name (see greet).
        currentProfile = copiedProfile ||
          {id:user.id, email:user.email, full_name:null, role:"user", notLoaded:true};
      }
    }
    // Belt and braces: nothing below may assume a profile object exists.
    if(!currentProfile) currentProfile = {id:user.id, email:user.email, full_name:null, role:"user"};

    isAdmin = currentProfile.role === "admin";
    viewedUserId = currentUser.id;
    viewedProfile = currentProfile;
    refreshAvatars();
    // Fire-and-forget: a one-time upload of whatever this browser was holding
    // in localStorage before this migration, so a person who already set a
    // photo does not appear to have lost it. Must not hold up sign-in.
    migrateLocalAvatarIfAny().catch(function(){});
    touchLastSeen();

    if(isAdmin){
      await loadAllProfilesForSwitcher();
      document.getElementById("viewerSwitchWrap").style.display = "flex";
      document.getElementById("teamTabBtn").style.display = "";
      document.getElementById("adminBtn").style.display = "";
      document.getElementById("teamBtn").style.display = "";
      layoutBottomNav();
    } else {
      document.getElementById("viewerSwitchWrap").style.display = "none";
      document.getElementById("teamTabBtn").style.display = "none";
      document.getElementById("adminBtn").style.display = "none";
      document.getElementById("teamBtn").style.display = "none";
      layoutBottomNav();
    }

    showApp();
    // Signed in, so whatever confirmation this browser was waiting on is done.
    clearPendingConfirm();
    if(__signupArrival){
      __signupArrival = false;
      var firstName = String(currentProfile.full_name || "").trim().split(/\s+/)[0];
      showToast("Email confirmed. Welcome to Attendance" + (firstName ? ", " + firstName : "") + "!", "success");
    }
    // Overview is already .active in the markup, so no activateTab() call
    // runs on a fresh sign-in to trigger the indicator's own reposition —
    // and it could not have measured anything correctly before this anyway,
    // with the rail still display:none.
    positionRailIndicator();
    buildDayPicker();
    // Built before loadAppSettings() below, which fills it from
    // app_settings.default_settings.
    buildDefaultsDayPicker();
    // Not under an entry someone began typing while the device copy was up.
    var entryModalNow = document.getElementById("entryModal");
    if(!(overCopy && entryModalNow && !entryModalNow.hidden)){
      document.getElementById("fDate").value = todayStr();
      document.getElementById("fToDate").value = todayStr();
    }
    updateLiveClock();
    syncTimers();
    playOpening();
    await loadDataForViewedUser();
    // If this load is the one an update's reload led to, back to the tab they
    // were on rather than Overview.
    reopenTabAfterUpdate();
    // A long-press on the installed icon's "Clock In"/"Clock Out" shortcut
    // (see manifest.json) lands here as ?action=in|out — this is the earliest
    // point punchClock has what it needs (today's entry, if any, to decide
    // between a fresh punch and a "replace this?" confirm).
    consumeShortcutAction();
    fillSettingsForm();
    // Org-wide settings (announcement banner, registration toggle) apply to
    // everyone, so this runs regardless of admin status.
    await loadAppSettings();
    setTimeout(updateTabsScrollHint, 0);
    // Fire-and-forget: the Overview's line about notifications on this
    // device. No dialog at sign-in any more -- see askPushOnce.
    syncPushHere();
    // Just typed a password: the moment to offer Face ID instead (once).
    if(passwordSignInPending){
      passwordSignInPending = false;
      offerPasskeyAfterSignIn().catch(function(){});
    }
    warmSettings();
    // Last, and deliberately not awaited: a punch queued on this device in an
    // earlier session should upload itself now, but sign-in must not sit
    // waiting on it.
    flushOutbox();
  }

  function handleSignedOut(){
    // Read before the resets below. This function also runs at every boot
    // that finds no session, and only a real sign-out has anyone to forget.
    var wasSignedIn = !!currentUser;
    bootingUserId = null;
    stopTimers();
    signInPrefetch = null;
    forgetStoredAvatars();
    currentUser = null; currentProfile = null;
    viewedUserId = null; viewedProfile = null;
    allProfiles = []; isAdmin = false; isOwnData = true;
    teamSchedule = null; teamScheduleLoaded = false;
    lastPushReminderKind = null; pushAwaySince = null;
    renderPushLine(null);
    clearTimeout(pushDialogWaitTimer); pushDialogWaitTimer = null;
    passkeysFor = null; passkeyRows = null; passkeyLoadError = null;
    passwordSignInPending = false; clearTimeout(passkeyOfferTimer);
    entries = []; settings = Object.assign({}, DEFAULT_SETTINGS);
    dismissedReminders = {};
    // The record kept on this device goes with the session: the next person
    // to sign in on it must not open into this one's days. Also at a boot
    // that finds no session at all, where a copy left behind is an orphan.
    forgetDeviceCopy();
    deviceCopyShowing = false; deviceCopyFailure = null; authSettled = true;
    // entries is empty now, so this clears the icon. Leaving a badge behind
    // after sign-out would advertise one person's open shift to whoever signs
    // in next on a shared device.
    updateAppBadge();
    // The queue itself is deliberately NOT cleared: it is keyed by user id and
    // an unsent punch is that person's record, not this session's state. It
    // uploads when they sign back in.
    renderOutbox();
    document.getElementById("signInForm").reset();
    document.getElementById("registerForm").reset();
    // A reset link that has expired or already been used comes back here with
    // the reason in the fragment and no session, so nothing else on this
    // screen has anything to say about it — the visitor just finds the
    // sign-in form again and concludes the link did nothing. This is where it
    // gets said, and it has to be here rather than at boot: a page load with
    // no session always ends in an INITIAL_SESSION carrying null, which lands
    // in this function and blanks the field. Since supabase-js 2.11x a spent
    // link brings this function round twice (a SIGNED_OUT as well), so the
    // message is kept until someone actually signs in -- handleSignedIn
    // clears it -- so a later genuine sign-out is not greeted with a stale
    // complaint about a link from an hour ago.
    setAuthMsg("signInError", __authLinkError || "");
    // A spent link is most often a confirmation opened twice or too late, and
    // the way out of that is a fresh confirmation email — offered here with
    // the address this browser registered, when it remembers one.
    showSignInResend(!!__authLinkError);
    if(__authLinkError && pendingConfirmEmail())
      document.getElementById("siEmail").value = pendingConfirmEmail();
    setAuthMsg("registerError", ""); setAuthMsg("registerSuccess", "");
    document.getElementById("signInForm").style.display = "flex";
    document.getElementById("registerForm").style.display = "none";
    document.getElementById("checkEmailPanel").style.display = "none";
    showAuthScreen();
    if(wasSignedIn) startCleanAfterSignOut();
  }

  // ---------- Leaving nothing of the last person behind ----------
  // Signing out hid the app; it did not empty it. Everything the last person
  // had drawn was still in the page under the sign-in screen, and everything
  // they had loaded was still in memory: the Admin screen's list of every
  // account, the activity log, the roster, the messages behind the bell. The
  // next sign-in in the same window repainted what its own renderers own and
  // nothing else -- so an employee who signed in after an administrator, on a
  // shared machine, opened the app on whatever tab the administrator had left
  // open, still showing what the administrator had been looking at. The
  // database refused them every one of those rows. The page had kept a copy.
  //
  // The complete answer is a fresh page, because "everything" is a list that
  // grows with the app: about thirty module-level caches today, and every new
  // screen adds one. So the page is reloaded, and what loads is the sign-in
  // screen with nothing behind it.
  //
  // forgetLastPerson() runs first for the cases where it cannot be: no
  // connection and no service worker to serve the shell (a reload would land
  // on the browser's own error page), or no sessionStorage to hold the mark
  // that stops this from ever becoming a loop. It names the places that hold
  // other people's data; it is the fallback, not the guarantee.
  var SIGNOUT_RELOAD_KEY = "attendance.signedOutAt";
  function startCleanAfterSignOut(){
    forgetLastPerson();
    var canReload = navigator.onLine !== false ||
      !!(navigator.serviceWorker && navigator.serviceWorker.controller);
    if(!canReload) return;
    try{
      var last = +(sessionStorage.getItem(SIGNOUT_RELOAD_KEY) || 0);
      if(Date.now() - last < 10000) return;
      sessionStorage.setItem(SIGNOUT_RELOAD_KEY, String(Date.now()));
    }catch(e){ return; }
    // The page is about to start over regardless, so if a new release is
    // waiting this is the reload that should land on it.
    if(appUpdate.ready && !appUpdate.reloadedJustNow()) appUpdate.apply();
    else window.location.reload();
  }
  // Whether the signed-out screen can be reloaded without costing anybody
  // anything: the plain sign-in or sign-up form, with nothing typed into it.
  //
  // Never part-way through a password reset. That screen is reached by a link
  // whose token is already spent, holding a session that exists only to set a
  // new password; reload it and the app comes back signed in on the OLD one,
  // which is the failure tests/regression/password-recovery.js was written
  // for. Nor on "check your inbox", which is somebody waiting on an email.
  function signedOutScreenIsIdle(){
    if(__recoveryArrival || recoverySessionUser) return false;
    var busy = ["resetPasswordForm", "checkEmailPanel"].some(function(id){
      var el = document.getElementById(id);
      return !!el && el.style.display !== "none";
    });
    if(busy) return false;
    return !Array.prototype.some.call(document.querySelectorAll("#authScreen input"), function(input){
      return input.value !== "" || input === document.activeElement;
    });
  }
  function forgetLastPerson(){
    try{
      if(notifPanelClose) notifPanelClose();
      resetForm();
      // Back to Overview without drawing it: there is nobody to draw it for.
      activateTab("overview", true);

      pushNotifs = []; pushNotifsLoaded = false; pushNotifsError = null;
      teamSettingsCache = null; teamRowsCache = []; teamMonth = null;
      adminUsersCache = []; adminSettingsOwners = null; adminSettingsById = {}; carryRows = null; carryDirty = false;
      auditRowsCache = []; auditLimit = AUDIT_PAGE;
      notifySelectedIds = new Set(); notifyReachCache = null; notifyHistoryRows = [];
      announcementHiddenAt = null;
      selectedEntryIds = new Set();

      // Only containers that are nothing but what a renderer last wrote. The
      // ones with markup of their own inside (the Admin overview's stat cards,
      // say) hold figures rather than people, and are left alone.
      ["adminUsersList", "auditBody", "crashBody", "notifyPeopleList", "awayList",
       "teamList", "teamActivityList", "teamSummary", "comingUpList", "carryList", "notifList",
       "viewerSelect", "logBody", "pushDevicesList", "passkeyList"].forEach(function(id){
        var el = document.getElementById(id);
        if(el) el.innerHTML = "";
      });
      var sent = document.getElementById("notifyHistoryList");
      if(sent) sent.innerHTML = '<p class="settings-hint" style="margin:0;">Nothing sent yet.</p>';
    }catch(e){ /* a tidy-up that throws must not stop the sign-out */ }
  }

  // ---------- Init ----------
  // "All rights reserved" is a licence notice aimed at the public. This is an
  // internal tool for one small team, and the line was occupying the last row
  // of the one-screen budget on every tab to assert a claim against nobody.
  // The sign-in screen keeps an attribution, where a person who does not yet
  // have an account is the one audience that might wonder whose app this is.
  var copyrightText = "© " + new Date().getFullYear() + " Aseel Thalnoon";
  var copyrightLineEl = document.getElementById("copyrightLine");
  var copyrightLineAuthEl = document.getElementById("copyrightLineAuth");
  if(copyrightLineEl) copyrightLineEl.textContent = "";
  if(copyrightLineAuthEl) copyrightLineAuthEl.textContent = copyrightText;

  // The clock and reminder timers used to run unconditionally from load — on the
  // sign-in screen, and in background tabs — so the page never idled and phones
  // paid for a 1 Hz repaint they could not see. Both now pause when the document
  // is hidden or nobody is signed in, and resync immediately on return.
  var clockTimer = null, reminderTimer = null;
  function timersRunning(){ return clockTimer !== null; }
  function startTimers(){
    if(timersRunning()) return;
    updateLiveClock();
    clockTimer = setInterval(updateLiveClock, 1000);
    reminderTimer = setInterval(renderReminder, 60000);
  }
  function stopTimers(){
    if(clockTimer !== null){ clearInterval(clockTimer); clockTimer = null; }
    if(reminderTimer !== null){ clearInterval(reminderTimer); reminderTimer = null; }
  }
  function syncTimers(){
    if(document.visibilityState === "visible" && currentUser) startTimers();
    else stopTimers();
  }
  // The browser saw the connection return. Not the only trigger — see the
  // visibilitychange handler — because this event does not fire on a device
  // that was asleep when the network came back.
  window.addEventListener("online", function(){ flushOutbox(); retryLoadBehindCopy(); });
  // The device copy is on screen because the server could not be reached:
  // when the connection is back, read the real record without being asked.
  function retryLoadBehindCopy(){
    if(currentUser && authSettled && deviceCopyShowing && deviceCopyFailure && isOwnData &&
       !pendingFor(currentUser.id).length){
      loadDataForViewedUser();
    }
  }

  document.addEventListener("visibilitychange", function(){
    syncTimers();
    // Last thing before the timers stop: whatever the badge says now is what
    // the icon will carry for as long as the app stays closed.
    if(document.visibilityState === "hidden" && currentUser) updateAppBadge();
    // Coming back after a long pause: the clock and any open-shift reminder
    // would otherwise show whatever they showed when the tab was hidden.
    if(document.visibilityState === "hidden") pushAwaySince = Date.now();
    // Read before anything below resets it: how long the app was out of sight.
    var away = pushAwaySince ? Date.now() - pushAwaySince : 0;
    if(document.visibilityState === "visible"){
      // A page left open since before the last release would otherwise never
      // hear of it: the browser looks for a new worker at launch, and this
      // page was not launched, it was returned to.
      appUpdate.check();
      // And if one is already waiting, a return after a real absence, with
      // nothing open, is the moment to take it: the screen was about to be
      // re-read anyway. Signed out, there is nothing to interrupt at all.
      if(appUpdate.ready && !appUpdate.reloadedJustNow() &&
         (currentUser ? (away >= RESUME_REFRESH_AFTER_MS && appIsIdle(true)) : signedOutScreenIsIdle())){
        appUpdate.apply();
        return;
      }
    }
    if(document.visibilityState === "visible" && currentUser){
      updateLiveClock();
      renderReminder();
      // Coming back to the app is the most common moment for a connection to
      // have returned without an "online" event ever firing — a phone that
      // slept through the reconnection reports no transition.
      flushOutbox();
      retryLoadBehindCopy();
      // And the most common moment for the record to have moved on without
      // this page: a punch from another device, an edit by an administrator.
      // It checks for itself whether the copy on screen is old enough to
      // bother, and stands down while a punch is still waiting to upload.
      refreshOnResume();
      // The line about notifications, read again: returning from the phone's
      // Settings is how "blocked" gets fixed, and adding the app to the Home
      // Screen is how "install" does, so it is picked up the moment they are
      // back. Never a dialog (see askPushOnce).
      if(lastPushReminderKind) syncPushHere();
    }
    if(document.visibilityState === "visible") pushAwaySince = null;
  });

  updateLiveClock();

  var resizeTimer;
  window.addEventListener("resize", function(){
    clearTimeout(resizeTimer);
    resizeTimer = setTimeout(renderCharts, 150);
  });

  if(!supabaseConfigured){
    showAuthScreen();
  } else {
    // Before the listener: draw the app from the copy kept on this device, if
    // it belongs to the session supabase-js is about to restore.
    openFromDeviceCopy();
    supabase.auth.onAuthStateChange(function(event, session){
      // The reset-password email link lands here as PASSWORD_RECOVERY, not a
      // normal SIGNED_IN — it must show the "choose a new password" form
      // instead of falling through to handleSignedIn() below, which would
      // otherwise silently drop the visitor straight into the dashboard on
      // their old password without ever prompting them to set a new one.
      //
      // That one-shot event can already have fired and gone to nobody by the
      // time this listener registers (see __earlyRecoverySession's own
      // comment, above createClient()) — in which case it arrives here
      // relabelled INITIAL_SESSION, indistinguishable from an ordinary
      // restored session, unless the early listener already caught it.
      // __recoveryArrival is the sticky one, and it is what actually holds the
      // line: PASSWORD_RECOVERY arrives a tick BEHIND the INITIAL_SESSION for
      // the very same session (see its comment above createClient), so a
      // branch that only watches the events lets the dashboard boot first and
      // wins nothing by showing the form afterwards. Read off the fragment
      // before supabase-js touches it, this is true from the first event on.
      // It is deliberately not cleared here — only endPasswordRecovery() does
      // that, once the new password is set or the visitor backs out.
      if(event !== "SIGNED_OUT" &&
         (__recoveryArrival || event === "PASSWORD_RECOVERY" ||
          (event === "INITIAL_SESSION" && __earlyRecoverySession))){
        var recoveredUser = (session && session.user) ||
                            (__earlyRecoverySession && __earlyRecoverySession.user);
        if(recoveredUser) recoverySessionUser = recoveredUser;
        __earlyRecoverySession = null;
        // A fragment that says "recovery" but carries no usable session is not
        // a reset — a truncated link, a hand-typed one. Offering a password
        // form there would take a new password and have nothing to set it on,
        // so release the hold and let this be the ordinary signed-out boot it
        // actually is.
        if(recoverySessionUser){ showResetPasswordScreen(); return; }
        endPasswordRecovery();
      }
      // handleSignedIn() is a full cold start: it re-fetches the profile, resets
      // the theme, resets the entry form to today, and — most damagingly — resets
      // viewedUserId back to the signed-in user. Firing it for every event meant a
      // routine hourly token refresh silently yanked an admin out of the employee
      // record they were editing and wiped any half-filled form. Only genuine
      // sign-in / sign-out transitions should re-boot the app.
      // The device copy drew the app before any of this arrived (see
      // openFromDeviceCopy, called just below), so currentUser is already set
      // on that path: it still needs the real sign-in, once.
      var onCopy = deviceCopyShowing && !authSettled;
      if(event === "TOKEN_REFRESHED" || event === "USER_UPDATED" || event === "INITIAL_SESSION"){
        if(session && session.user && (event === "INITIAL_SESSION" || onCopy) && (!currentUser || onCopy)){
          // The one case where INITIAL_SESSION must boot: a restored session on
          // load. (Or the first word of any kind while the copy is up.)
        } else {
          return;
        }
      }
      if(session && session.user){
        // Already signed in as this user — nothing to re-initialise.
        if(currentUser && currentUser.id === session.user.id && !onCopy) return;
        // Or about to be: supabase-js 2.11x announces a remembered session
        // twice on load (SIGNED_IN, then INITIAL_SESSION), both before the
        // deferred handleSignedIn below has set currentUser. Booting twice
        // ran two loads side by side, and the second wiped what the first
        // had to say (a failed load's notice, for one).
        if(bootingUserId === session.user.id) return;
        bootingUserId = session.user.id;
        // Deferred out of the callback: Supabase holds an internal auth lock
        // while it runs, and calling back into supabase.* from inside it is a
        // documented deadlock hazard. handleSignedIn awaits a profiles query
        // immediately, so it must not run inline here.
        var u = session.user;
        setTimeout(function(){ handleSignedIn(u); }, 0);
      } else {
        handleSignedOut();
      }
    });
  }
})();

// Registered at module scope (not inside the app's IIFE) since it's
// independent of sign-in state. Service workers require HTTPS (or
// localhost) — this silently no-ops on file:// or plain HTTP, which is
// expected when just opening the file directly to test.
if("serviceWorker" in navigator){
  // Whether a worker was already serving this page when it loaded. The first
  // worker a browser ever installs also "takes control", and that is not an
  // update: there was nothing older for it to replace.
  var hadServiceWorker = !!navigator.serviceWorker.controller;
  navigator.serviceWorker.addEventListener("controllerchange", function(){
    if(appUpdate.applying){ window.location.reload(); return; }
    // A new worker took over without this page asking: another tab did. This
    // page is the old release under the new worker now, and is brought across
    // at its own next quiet moment like any other.
    if(hadServiceWorker) markUpdateReady();
    hadServiceWorker = true;
  });

  // After the page has finished loading, so the worker's own downloads do not
  // compete with the page's -- but NOT by listening for "load" alone. This
  // module pauses at the top on `await import(...)`, and the browser does not
  // hold the load event for that: by the time execution reaches this line,
  // "load" has very often already fired, a listener added now is never called,
  // and the worker was simply not registered on that visit. It went unnoticed
  // because a registration made on any earlier visit persists; a first visit
  // that lost the race had no worker, so no offline copy and no notifications,
  // until some later visit happened to win it.
  var registerWorker = function(){
    navigator.serviceWorker.register("sw.js").then(function(reg){
      appUpdate.registration = reg;
      // "installed", with a worker already in charge, is a new release saved
      // and waiting behind the one that is running.
      function watch(worker){
        if(!worker) return;
        worker.addEventListener("statechange", function(){
          if(worker.state === "installed" && navigator.serviceWorker.controller) markUpdateReady();
        });
      }
      watch(reg.installing);
      reg.addEventListener("updatefound", function(){ watch(reg.installing); });

      if(reg.waiting && navigator.serviceWorker.controller){
        // It was waiting before this page even loaded. Normally that was
        // taken at the top of this file, before anything started; this is
        // for when it could not be (the worker had not answered in time).
        // The page is seconds old, so if nobody has touched it a reload is
        // still cheaper than a whole session on the old release.
        appUpdate.ready = true;
        if(!appUpdate.touched && appUpdate.launchIsPlain() && !appUpdate.reloadedJustNow()) appUpdate.apply();
        else if(appUpdate.onReady){ try{ appUpdate.onReady(); }catch(e){} }
      }
    }).catch(function(){
      // Not fatal — the app still works, it just won't be installable
      // as a PWA until served over HTTPS (e.g. GitHub Pages).
    });
  };
  if(document.readyState === "complete") registerWorker();
  else window.addEventListener("load", registerWorker, {once: true});
}

