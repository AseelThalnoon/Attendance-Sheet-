// Tests for the rebuilt Admin console.
//
// The console is the only place in the product where one person's action lands
// on everyone else's data — roles, deletions, company-wide days, the schedule
// every new account inherits. So these drive the real page in a real browser
// against a stubbed backend, rather than asserting that a function was called.
//
// The stub takes ?role= from the page URL so the same build can be booted as an
// employee and as an admin, which is what makes the "employees see none of it"
// assertions meaningful.
// Before playwright is used: keeps this suite's browsers off the live project
// and without a service worker, however it is started (see ../no-network.js).
require("../no-network");
const { chromium } = require("playwright");
const http = require("http");
const fs = require("fs");
const path = require("path");

const ROOT = path.join(__dirname, "..", "..");
const PORT = 8952;
const MIME = {".html":"text/html", ".js":"text/javascript", ".json":"application/json", ".png":"image/png",
  ".css":"text/css", ".woff2":"font/woff2"};

const STUB = `
const ROLE = new URLSearchParams(location.search).get("role") || "admin";
const DEFAULTS = new URLSearchParams(location.search).get("defaults");
const UID = "u-self";
const PROFILE = {id:UID, email:"boss@example.com", full_name:"Ada Boss", role:ROLE};
const PROFILES = [
  PROFILE,
  {id:"u-2", email:"kim@example.com",  full_name:"Kim Rivera", role:"user"},
  {id:"u-3", email:"sam@example.com",  full_name:"Sam Osei",   role:"user"},
];
// Only two of the three have a schedule of their own — Sam is the unconfigured
// case the People filter and the health panel both have to notice.
// Kim works Mon–Fri on a 7h day; the signed-in admin works Sun–Thu on 8h. The
// Team roster has to measure each of them against their own week, which is the
// thing the old roster got wrong for everybody.
const SETTINGS_ROWS = [
  {user_id:UID,   settings:{workDays:[0,1,2,3,4], targetMin:480, standardIn:"08:00", standardOut:"16:00"}},
  {user_id:"u-2", settings:{workDays:[1,2,3,4,5], targetMin:420, standardIn:"09:00", standardOut:"17:00"}},
];
// One Friday and one Sunday in the current month: a working day for exactly one
// of those two schedules each, so a card computed with the wrong settings shows
// a different target.
const MONTH = (() => { const d = new Date(); return d.getFullYear()+"-"+String(d.getMonth()+1).padStart(2,"0"); })();
function nthDow(dow){
  const d = new Date(); d.setDate(1);
  while(d.getDay() !== dow) d.setDate(d.getDate()+1);
  return MONTH + "-" + String(d.getDate()).padStart(2,"0");
}
const FRIDAY = nthDow(5), SUNDAY = nthDow(0);
const TEAM_ENTRIES = [
  {user_id:"u-2", date:FRIDAY, clock_in:"09:00", clock_out:"17:00", type:"regular"},
  {user_id:"u-2", date:SUNDAY, clock_in:"09:00", clock_out:"13:00", type:"regular"},
];
const APP_SETTINGS = {
  allow_registration:true, announcement_active:false, announcement:"",
  default_settings: DEFAULTS === "none" ? {} : {workDays:[1,2,3,4,5], targetMin:450, graceMin:5,
    standardIn:"09:00", standardOut:"17:00", remindAfterHours:9, annualLeaveDays:25}
};
const AUDIT = [
  {created_at:new Date().toISOString(), actor_email:"boss@example.com", action:"role_change",
   target_email:"kim@example.com", entry_date:null, old_values:{role:"user"}, new_values:{role:"admin"}},
  {created_at:new Date().toISOString(), actor_email:"kim@example.com", action:"insert",
   target_email:"kim@example.com", entry_date:"2026-08-10", new_values:{type:"regular", clock_in:"08:00", clock_out:"16:00"}},
  {created_at:new Date().toISOString(), actor_email:"boss@example.com", action:"delete",
   target_email:"sam@example.com", entry_date:"2026-08-11", old_values:{type:"regular"}},
];
// Answered in call order to the three health queries: open shifts, blank
// working days, implausible dates. Each now selects real rows (with an exact
// count alongside) instead of a head:true count-only query, so the health
// panel can turn a number into a worklist — the two open-shift rows below
// exercise that: named people, real dates, and adminUsersCache has both ids
// so the panel can resolve them to "Kim Rivera" / "Sam Osei" rather than
// falling back to a bare id. Cycles rather than draining, so a second render
// of the console reports the same picture as the first.
const HEALTH_FINDINGS = [
  {count:3, rows:[
    {id:"h-1", user_id:"u-2", date:"2026-08-01"},
    {id:"h-2", user_id:"u-3", date:"2026-08-02"},
    {id:"h-3", user_id:"u-2", date:"2026-08-15"}
  ]},
  {count:0, rows:[]},
  {count:0, rows:[]}
];
let healthIdx = 0;
const RPC = {
  admin_db_stats: {db_size_bytes: 12582912, counts:{profiles:3, admins:1, entries:345},
    active_connections:4, max_connections:60, postgres_version:"17.6", generated_at:new Date().toISOString(),
    tables:[{name:"entries", rows:345, total_bytes:229376},{name:"profiles", rows:3, total_bytes:32768}]},
  admin_list_users: PROFILES.map((p,i) => Object.assign({}, p, {
    entry_count: 100 + i, last_sign_in_at: new Date().toISOString(), deactivated: i === 2
  })),
};

function builder(table, rpcName){
  let kind = "list", head = false, countExact = false;
  const settle = () => {
    if(rpcName) return {data: RPC[rpcName] !== undefined ? RPC[rpcName] : [], error:null};
    if(table === "entries"){
      // The three health checks ask for an exact count alongside real rows;
      // the Team tab's month-scoped fetch asks for neither.
      if(countExact){
        const h = HEALTH_FINDINGS[healthIdx++ % HEALTH_FINDINGS.length];
        return {data: h.rows, count: h.count, error:null};
      }
      return {data: TEAM_ENTRIES, error:null};
    }
    if(table === "profiles") return kind === "single" ? {data:PROFILE, error:null} : {data:PROFILES, error:null};
    if(table === "user_settings") return kind === "single"
      ? {data:{settings:{}}, error:null} : {data:SETTINGS_ROWS, error:null};
    if(table === "app_settings") return {data:APP_SETTINGS, error:null};
    if(table === "audit_log") return {data:AUDIT, error:null};
    return {data:[], error:null};
  };
  const proxy = new Proxy(function(){}, {get(_, p){
    if(p === "then")    return (r,j) => Promise.resolve(settle()).then(r,j);
    if(p === "catch")   return f => Promise.resolve(settle()).catch(f);
    if(p === "finally") return f => Promise.resolve(settle()).finally(f);
    if(p === "single" || p === "maybeSingle") return () => { kind = "single"; return proxy; };
    if(p === "select")  return (_c, opts) => {
      if(opts && opts.head) head = true;
      if(opts && opts.count === "exact") countExact = true;
      return proxy;
    };
    return () => proxy;
  }});
  return proxy;
}
export function createClient(){
  return {
    from: t => builder(t, null),
    rpc: name => builder(null, name),
    auth: {
      onAuthStateChange: cb => { setTimeout(() => cb("SIGNED_IN", {user:{id:UID, email:PROFILE.email}}), 0);
        return {data:{subscription:{unsubscribe(){}}}}; },
      signInWithPassword: async () => ({data:{}, error:null}),
      signUp: async () => ({data:{}, error:null}),
      signOut: async () => ({error:null}),
      resetPasswordForEmail: async () => ({data:{}, error:null}),
      getSession: async () => ({data:{session:null}, error:null})
    }
  };
}`;

let pass = 0, fail = 0;
const failures = [];
function ok(cond, name, detail){
  if(cond) pass++; else { fail++; failures.push(`${name}${detail ? "\n      " + detail : ""}`); }
}

async function boot(browser, server, query){
  const ctx = await browser.newContext({viewport:{width:1280, height:900}});
  const page = await ctx.newPage();
  const errors = [];
  page.on("pageerror", e => errors.push(String(e).split("\n")[0]));
  await page.route("**/vendor/supabase-js.min.js",
    r => r.fulfill({status:200, contentType:"text/javascript", body:STUB}));
  await page.goto(`http://localhost:${PORT}/index.html${query}`, {waitUntil:"load"});
  await page.waitForTimeout(900);
  return {ctx, page, errors};
}

// The height of the page's heading on a tab other than the Overview, whose
// heading is the sky (sky.js).
const headerOnLog = page => page.evaluate(() => {
  document.querySelector('.tab-btn[data-tab="log"]').click();
  const h = Math.round(document.querySelector("header.ledger-head").getBoundingClientRect().height);
  document.querySelector('.tab-btn[data-tab="overview"]').click();
  return h;
});

(async () => {
  const server = http.createServer((req, res) => {
    let u = req.url.split("?")[0];
    if(u === "/") u = "/index.html";
    const f = path.join(ROOT, u);
    if(!f.startsWith(ROOT) || !fs.existsSync(f) || fs.statSync(f).isDirectory()){ res.writeHead(404); res.end(); return; }
    res.writeHead(200, {"content-type": MIME[path.extname(f)] || "text/plain"});
    res.end(fs.readFileSync(f));
  });
  await new Promise(r => server.listen(PORT, r));
  const browser = await chromium.launch();

  // ------------------------------------------------------------ admin-only
  {
    const {ctx, page} = await boot(browser, server, "?role=user");
    const s = await page.evaluate(() => ({
      adminBtn: getComputedStyle(document.getElementById("adminBtn")).display,
      teamBtn: getComputedStyle(document.getElementById("teamTabBtn")).display,
      panelVisible: document.getElementById("tab-admin").classList.contains("active"),
      people: document.querySelectorAll("#adminUsersList .admin-user-row").length,
      audit: document.querySelectorAll("#auditBody tr").length,
    }));
    ok(s.adminBtn === "none", "an employee cannot see the header Admin button", JSON.stringify(s));
    ok(s.teamBtn === "none", "an employee cannot see the Team tab button", JSON.stringify(s));
    ok(!s.panelVisible, "the Admin panel is not the active tab for an employee", JSON.stringify(s));
    ok(s.people === 0 && s.audit === 0,
      "no accounts or audit rows are rendered for an employee", JSON.stringify(s));

    // Forcing the panel open must still not populate it: renderAdmin() bails on
    // !isAdmin, so a stale tab across a demotion cannot keep painting the console.
    const after = await page.evaluate(async () => {
      document.getElementById("tab-admin").classList.add("active");
      const btn = document.getElementById("adminBtn");
      btn.style.display = "";
      btn.click();
      await new Promise(r => setTimeout(r, 400));
      return {
        people: document.querySelectorAll("#adminUsersList .admin-user-row").length,
        audit: document.querySelectorAll("#auditBody tr").length,
      };
    });
    ok(after.people === 0 && after.audit === 0,
      "forcing the Admin panel open as an employee renders nothing", JSON.stringify(after));
    await ctx.close();
  }

  // ------------------------------------------------------------ admin console
  const {ctx, page, errors} = await boot(browser, server, "?role=admin");
  await page.evaluate(() => document.getElementById("adminBtn").click());
  await page.waitForTimeout(700);

  ok(errors.length === 0, "the Admin tab renders with no uncaught errors", errors.join(" | "));

  // The Team & Access card was absorbed; its controls must exist exactly once,
  // inside the Admin panel. A leftover duplicate would mean two sources of truth.
  {
    const s = await page.evaluate(() => ({
      oldCard: !!document.getElementById("accessCard"),
      oldList: !!document.getElementById("usersList"),
      bulkInAdmin: !!document.getElementById("tab-admin").querySelector("#bulkApplyBtn"),
      bulkCount: document.querySelectorAll("#bulkApplyBtn").length,
      rowMenus: document.querySelectorAll("#tab-admin .row-menu-btn").length,
    }));
    ok(!s.oldCard && !s.oldList, "the old Team & Access card is gone", JSON.stringify(s));
    ok(s.bulkInAdmin && s.bulkCount === 1, "Apply to Everyone lives in the Admin tab, once", JSON.stringify(s));
    ok(s.rowMenus === 3, "every account has an actions menu in the People list", JSON.stringify(s));
  }

  // ------------------------------------------------------------ header
  // Settings, sign-out and Admin now live in the rail on desktop (≥761px,
  // this test's 1280px context) — #settingsBtn/#logoutBtn/#adminBtn stay in
  // the DOM only as the mobile fallback below 760px, where the rail is gone,
  // so they must not be the visible copy here. The rail-item click handler
  // proxies to these same buttons rather than duplicating their logic, so
  // none of the old menu machinery may survive either.
  //
  // This used to assert that #headRight itself was display:none, which was a
  // fair shorthand while the row held nothing but those three. It holds the
  // notification bell now -- Alerts stopped being a rail destination, because
  // it never was one: it opens a panel over whatever you are looking at
  // rather than taking you somewhere. So the row is visible and the check is
  // on the three buttons themselves, which is what the sentence claimed all
  // along and is stricter than asking whether their container is hidden.
  {
    const s = await page.evaluate(() => {
      const visibleNamed = el => {
        if(!el) return false;
        const r = el.getBoundingClientRect();
        const named = (el.getAttribute("aria-label") || el.textContent || "").trim();
        return r.width > 0 && r.height > 0 && !!named;
      };
      return {
        menu: !!document.getElementById("headMenu"),
        menuBtn: !!document.getElementById("headMenuBtn"),
        userChipGone: !document.getElementById("userChip"),
        // Each one individually, not the row around them.
        fallbackHidden: ["settingsBtn","logoutBtn","adminBtn"].every(id => {
          const el = document.getElementById(id);
          return el && getComputedStyle(el).display === "none";
        }),
        // ...and the bell is the one thing that IS visible up here.
        bellVisible: (() => {
          const b = document.getElementById("notifBtn");
          if(!b || getComputedStyle(b).display === "none") return false;
          const r = b.getBoundingClientRect();
          return r.width > 0 && r.height > 0;
        })(),
        railAlertsGone: !document.getElementById("railNotifBtn"),
        // Still real elements in the DOM — just not the visible copy at this
        // width. They only need to exist here; a mobile-width check covers
        // their fallback role.
        fallbackButtons: ["settingsBtn","logoutBtn","adminBtn"].every(id => !!document.getElementById(id)),
        viewerInRail: !!document.querySelector(".rail #viewerSwitchWrap"),
        railAdmin: visibleNamed(document.querySelector('.rail-item[data-rail-action="admin"]')),
        railSettings: visibleNamed(document.querySelector('.rail-item[data-rail-tab="settings"]')),
        railLogout: visibleNamed(document.getElementById("railLogoutBtn")),
        adminInStrip: !!document.querySelector('.tab-btn[data-tab="admin"]'),
        adminInBottomNav: !!document.querySelector('.bn-item[data-bn-tab="admin"]'),
        strip: [...document.querySelectorAll(".tabs .tab-btn")].map(b => b.getAttribute("data-tab")),
      };
    });
    ok(!s.menu && !s.menuBtn, "the header overflow menu is gone", JSON.stringify(s));
    const deskHeader = await headerOnLog(page);
    ok(deskHeader <= 130, "the header stays under 130px on a laptop", `${deskHeader}px`);
    ok(s.userChipGone, "the header name chip is gone — the rail already shows it", JSON.stringify(s));
    ok(s.fallbackHidden && s.fallbackButtons,
      "settings, sign out and admin sit in the DOM as a mobile fallback, not visible on the desktop bar",
      JSON.stringify(s));
    ok(s.bellVisible,
      "the notification bell is in the header at desktop width, where the rail no longer carries it",
      JSON.stringify(s));
    ok(s.railAlertsGone,
      "Alerts is not a rail destination — it opens a panel, it does not go anywhere",
      JSON.stringify(s));
    ok(s.viewerInRail, "the viewer switcher moved into the rail", JSON.stringify(s));
    ok(s.railAdmin && s.railSettings && s.railLogout,
      "admin, settings and sign out are visible, named controls in the rail", JSON.stringify(s));
    ok(!s.adminInStrip, "Admin is no longer a tab", JSON.stringify(s.strip));
    ok(!s.adminInBottomNav, "Admin is no longer in the mobile bottom nav", JSON.stringify(s));
    // Overview leads and Settings closes the strip: both moved into tabs of
    // their own so switching views replaces the screen instead of scrolling
    // past the same cards, or expanding a panel that pushes them down.
    ok(s.strip.join(",") === "overview,log,trends,recap,punctuality,team,settings",
      "the tab strip keeps the attendance views", JSON.stringify(s.strip));
  }
  {
    // The header button drives the same activation path as a tab, and carries
    // the "you are here" state itself since it sits outside the tablist.
    const s = await page.evaluate(() => {
      document.querySelector('.tab-btn[data-tab="log"]').click();
      const before = document.getElementById("adminBtn").getAttribute("aria-current");
      document.getElementById("adminBtn").click();
      return {
        before,
        after: document.getElementById("adminBtn").getAttribute("aria-current"),
        panel: document.getElementById("tab-admin").classList.contains("active"),
        logPanel: document.getElementById("tab-log").classList.contains("active"),
        stripSelected: [...document.querySelectorAll(".tabs .tab-btn")]
          .filter(b => b.getAttribute("aria-selected") === "true").length,
      };
    });
    ok(s.panel && !s.logPanel, "the header Admin button opens the Admin panel", JSON.stringify(s));
    ok(s.before === "false" && s.after === "page",
      "the Admin button shows when it is the open screen", JSON.stringify(s));
    ok(s.stripSelected === 0, "no tab claims selection while Admin is open", JSON.stringify(s));
  }
  {
    // The per-user light/dark toggle and the org-wide theme picker were both
    // retired with the move to the Atrium design system: one committed look,
    // no switch to keep in sync. Assert they stay gone rather than dropping
    // the coverage — a reintroduced toggle is a regression, not a feature.
    const s = await page.evaluate(() => ({
      themeBtn: !!document.getElementById("themeBtn"),
      themePicker: !!document.getElementById("setTheme"),
      darkClass: document.body.classList.contains("dark"),
      uiThemeAttr: document.body.getAttribute("data-ui-theme"),
    }));
    ok(!s.themeBtn && !s.themePicker, "the theme toggle and org theme picker are gone", JSON.stringify(s));
    ok(!s.darkClass && s.uiThemeAttr === null, "no dark-mode class or theme attribute remains", JSON.stringify(s));
  }
  {
    // At phone width this row is the only way to reach Admin, Settings and
    // Sign out — the rail is gone below 760px. The labels used to be hidden
    // here to save the bar, which left three unlabelled discs with a crimson
    // sign-out among them; they stay visible now. Either way the button has to
    // carry a name, so that is what is asserted.
    await page.setViewportSize({width: 390, height: 850});
    await page.waitForTimeout(150);
    const s = await page.evaluate(() => {
      const b = document.getElementById("adminBtn");
      const r = b.getBoundingClientRect();
      return {w: Math.round(r.width), h: Math.round(r.height),
        labelShown: getComputedStyle(b.querySelector("span")).display,
        visibleText: (b.querySelector("span").textContent || "").trim(),
        name: (b.getAttribute("aria-label") || b.getAttribute("title") || "").trim()};
    });
    ok(s.w >= 40 && s.h >= 40, "the Admin button stays a 40px touch target on a phone", JSON.stringify(s));
    ok(s.name.length > 0,
      "the Admin button carries an accessible name on a phone", JSON.stringify(s));
    ok(s.labelShown !== "none" && (s.visibleText || "").length > 0,
      "the Admin button is labelled on screen, not icon-only", JSON.stringify(s));

    // The header was eating a third of a phone screen before any attendance
    // showed. These are the budgets it was trimmed to; they are the point of
    // the change, so they are asserted rather than eyeballed once.
    const phone = await headerOnLog(page);
    ok(phone <= 200, "the header stays under 200px on a phone", `${phone}px`);
    await page.setViewportSize({width: 1280, height: 900});
    await page.waitForTimeout(150);
    await page.evaluate(() => document.getElementById("adminBtn").click());
    await page.waitForTimeout(300);
  }

  // ------------------------------------------------------------ the console
  // Seven sections stacked as accordions was several thousand pixels of
  // scrolling to reach the log, and every section you opened pushed the rest
  // further down. The nav column makes each of them one click from anywhere,
  // and the panel's height stops depending on what is open.
  {
    const s = await page.evaluate(() => {
      const root = document.getElementById("adminConsole");
      const items = [...root.querySelectorAll(".console-nav-item")];
      const secs = [...root.querySelectorAll(".console-section")];
      return {
        count: items.length,
        sections: secs.length,
        // Every nav row names a section that exists, and vice versa.
        paired: items.every(i => root.querySelector(
          '.console-section[data-section="' + i.getAttribute("data-console-target") + '"]')),
        controls: items.every(i => {
          const sec = document.getElementById(i.getAttribute("aria-controls"));
          return sec && sec.getAttribute("data-section") === i.getAttribute("data-console-target");
        }),
        // Exactly one showing, and it is the one the nav says is selected.
        shown: secs.filter(x => x.classList.contains("active")).map(x => x.getAttribute("data-section")),
        selected: items.filter(i => i.getAttribute("aria-selected") === "true")
                       .map(i => i.getAttribute("data-console-target")),
        // Every row carries a line saying what the section holds — that is what
        // makes a section you are not looking at still worth reading.
        described: items.every(i => (i.querySelector(".console-nav-desc")?.textContent || "").trim().length > 0),
        panelHeight: Math.round(document.getElementById("tab-admin").getBoundingClientRect().height),
      };
    });
    // 7 since "Themes & Layouts" was removed with the theme picker, +1 for
    // the Notifications section added alongside push notifications, +1 for
    // Crash Reports, which gave the rows written by the global error handler
    // somewhere to be read that is not the Supabase dashboard. 10: +1 for
    // Who's Away. 9: Overview and Backup & Storage became Data & Backup.
    // 10: +1 for Labels, the team's own wording for any text (2026-11-22).
    // 11: +1 for Leave Carry-Over (2026-12-27).
    ok(s.count === 11, "the console is split into eleven sections", JSON.stringify(s.count));
    ok(s.sections === 11, "every nav row has a section behind it", JSON.stringify(s.sections));
    ok(s.paired && s.controls, "each nav row points at the section it selects", JSON.stringify(s));
    ok(s.shown.length === 1 && s.selected.length === 1 && s.shown[0] === s.selected[0],
      "exactly one section shows, and the nav agrees which", JSON.stringify(s));
    ok(s.described, "each nav row says what its section holds", JSON.stringify(s.described));
    ok(s.panelHeight < 1800, "the console fits a scannable page", `${s.panelHeight}px`);
  }
  {
    const s = await page.evaluate(() => {
      const root = document.getElementById("adminConsole");
      const item = root.querySelector('.console-nav-item[data-console-target="admin-audit"]');
      const sec = root.querySelector('.console-section[data-section="admin-audit"]');
      const before = getComputedStyle(sec).display;
      item.click();
      const after = {display: getComputedStyle(sec).display, aria: item.getAttribute("aria-selected")};
      // Arrow keys move between sections — a vertical list of mutually
      // exclusive panels is a tablist, and is driven like one.
      item.dispatchEvent(new KeyboardEvent("keydown", {key: "ArrowDown", bubbles: true}));
      const moved = {
        audit: item.getAttribute("aria-selected"),
        // Crash Reports, not Storage: it sits between Activity Log and Storage
        // in the Monitor group, so it is what ArrowDown from the audit row
        // reaches. The assertion is about the arrow key moving one row, so the
        // row it names has to be whichever one is actually next.
        next: root.querySelector('.console-nav-item[data-console-target="admin-crashes"]')
                  .getAttribute("aria-selected")
      };
      return {before, after, moved};
    });
    ok(s.before === "none" && s.after.display !== "none",
      "picking a section from the nav shows it", JSON.stringify(s));
    ok(s.after.aria === "true", "the nav row reports itself selected", JSON.stringify(s.after));
    ok(s.moved.audit === "false" && s.moved.next === "true",
      "an arrow key moves to the next section", JSON.stringify(s.moved));
  }

  // ------------------------------------------------------------ People
  {
    const s = await page.evaluate(() => {
      const rows = [...document.querySelectorAll("#adminUsersList .admin-user-row")];
      return {
        count: rows.length,
        badges: rows.map(r => [...r.querySelectorAll(".admin-badge")].map(b => b.textContent.trim())),
        countLabel: document.getElementById("adminUserCount").textContent,
        inlineActionsLeft: document.querySelectorAll(
          "#adminUsersList [data-delete-user], #adminUsersList [data-toggle-active], " +
          "#adminUsersList [data-reset], #adminUsersList .role-btn").length,
      };
    });
    ok(s.count === 3, "the People list renders every account", JSON.stringify(s));
    ok(s.inlineActionsLeft === 0,
      "the row itself carries no action buttons — they live in the menu", JSON.stringify(s));
    ok(s.badges.some(b => b.includes("No schedule")),
      "someone with no user_settings row is flagged", JSON.stringify(s.badges));
    ok(s.badges.some(b => b.includes("Deactivated")), "a deactivated account is flagged", JSON.stringify(s.badges));
    ok(s.badges.some(b => b.includes("Admin")),
      "an admin is marked as one now the role toggle is gone", JSON.stringify(s.badges));
    ok(/1 admin/.test(s.countLabel), "the header counts admins", s.countLabel);
  }

  // The row menu. Opening it is the only way to reach an action now, so the
  // "you cannot delete your own account" rule has to be checked through it —
  // asserting the row has no [data-delete-user] would pass for every row on
  // this screen, including the ones that must offer it.
  {
    const menuFor = async (which) => page.evaluate((w) => {
      const rows = [...document.querySelectorAll("#adminUsersList .admin-user-row")];
      const me = document.getElementById("viewerSelect");
      const selfUid = me ? me.value : null;
      const row = w === "self"
        ? rows.find(r => r.querySelector(".admin-badge.role-you"))
        : rows.find(r => !r.querySelector(".admin-badge.role-you"));
      if(!row) return { error: "no " + w + " row found" };
      row.querySelector(".row-menu-btn").click();
      const menu = document.getElementById("adminRowMenu");
      // getClientRects, not .hidden: .row-menu is display:flex, which outranks
      // the UA sheet's [hidden]{display:none}, so the property can say closed
      // while the menu is still painted over the page. That is precisely the
      // bug that shipped, and reading the property is what let it through.
      if(!menu || !menu.getClientRects().length) return { error: "menu did not open" };
      const r = menu.getBoundingClientRect();
      return {
        uid: menu.getAttribute("data-uid"),
        selfUid,
        items: [...menu.querySelectorAll(".row-menu-item")].map(b => b.textContent.trim()),
        danger: [...menu.querySelectorAll(".row-menu-item.danger")].map(b => b.textContent.trim()),
        onScreen: r.width > 0 && r.height > 0 &&
                  r.top >= 0 && r.left >= 0 &&
                  r.bottom <= window.innerHeight && r.right <= window.innerWidth,
        focused: document.activeElement && document.activeElement.classList.contains("row-menu-item")
      };
    }, which);

    const other = await menuFor("other");
    ok(!other.error, "the row menu opens", other.error || "");
    ok(other.onScreen, "and opens fully inside the viewport", JSON.stringify(other));
    ok(other.focused, "and moves focus into itself for the keyboard", JSON.stringify(other));
    ok(other.items.some(t => /^Delete/.test(t)), "someone else's menu offers Delete", JSON.stringify(other.items));
    ok(other.items.some(t => /Deactivate|Reactivate/.test(t)), "and Deactivate", JSON.stringify(other.items));
    ok(other.danger.length === 1 && /^Delete/.test(other.danger[0]),
      "Delete is the one item marked destructive", JSON.stringify(other.danger));
    ok(other.items.some(t => /Admin/.test(t)), "and role is changed from here", JSON.stringify(other.items));
    ok(other.items.includes("Edit Schedule"), "and their schedule is one step away", JSON.stringify(other.items));

    const self = await menuFor("self");
    ok(!self.error, "your own row menu opens", self.error || "");
    ok(!self.items.some(t => /^Delete/.test(t)),
      "you cannot delete your own account", JSON.stringify(self.items));
    ok(!self.items.some(t => /Deactivate|Reactivate/.test(t)),
      "nor deactivate it", JSON.stringify(self.items));
    ok(self.items.some(t => /Open Record|Reset Password/.test(t)),
      "but the harmless actions are still there", JSON.stringify(self.items));

    // A real click at a real coordinate. document.body.click() dispatches the
    // event straight at the body and would pass against an outside-dismiss
    // that no real interaction can ever reach — which is exactly the bug that
    // shipped: on iOS nothing fires for a tap on a plain element at all (see
    // tests/apple/devices.js for that half).
    const away = await page.evaluate(() => {
      const r = document.querySelector("#csec-admin-people .console-section-head h3").getBoundingClientRect();
      return { x: Math.round(r.left + 4), y: Math.round(r.top + 4) };
    });
    await page.mouse.click(away.x, away.y);
    await page.waitForTimeout(150);
    const closed = await page.evaluate(() => {
      const m = document.getElementById("adminRowMenu");
      const btn = document.querySelector("#adminUsersList .row-menu-btn");
      return {
        painted: !!(m && m.getClientRects().length),
        display: m ? getComputedStyle(m).display : "-",
        hiddenProp: !!(m && m.hidden),
        expanded: btn.getAttribute("aria-expanded")
      };
    });
    ok(!closed.painted,
      "clicking away takes it off the screen, not just out of the DOM's opinion",
      JSON.stringify(closed));
    ok(closed.expanded === "false", "and the button stops reporting itself open", JSON.stringify(closed));
  }
  {
    const s = await page.evaluate(async () => {
      const search = document.getElementById("adminUserSearch");
      search.value = "kim";
      search.dispatchEvent(new Event("input"));
      const searched = document.querySelectorAll("#adminUsersList .admin-user-row").length;
      search.value = "";
      search.dispatchEvent(new Event("input"));

      const filter = document.getElementById("adminUserFilter");
      filter.value = "unconfigured";
      filter.dispatchEvent(new Event("change"));
      const unconfigured = document.querySelectorAll("#adminUsersList .admin-user-row").length;
      filter.value = "admin";
      filter.dispatchEvent(new Event("change"));
      const admins = document.querySelectorAll("#adminUsersList .admin-user-row").length;
      filter.value = "all";
      filter.dispatchEvent(new Event("change"));
      return {searched, unconfigured, admins,
        restored: document.querySelectorAll("#adminUsersList .admin-user-row").length};
    });
    ok(s.searched === 1, "search narrows the People list", JSON.stringify(s));
    ok(s.unconfigured === 1, "the 'no schedule set' filter finds exactly the unconfigured account", JSON.stringify(s));
    ok(s.admins === 1, "the admins filter finds exactly the admins", JSON.stringify(s));
    ok(s.restored === 3, "clearing the filter restores everyone", JSON.stringify(s));
  }

  // ------------------------------------------------------------ data health
  {
    const s = await page.evaluate(() => {
      const items = [...document.querySelectorAll("#adminAttentionList .attention-item")];
      return {
        count: items.length,
        first: items[0] ? items[0].querySelector(".attention-count").textContent.trim() : null,
        titles: items.map(i => i.querySelector(".attention-title").textContent.trim()),
        clears: items.filter(i => i.querySelector(".attention-count.is-clear")).length,
      };
    });
    ok(s.count === 4, "every health check reports, clean or not", JSON.stringify(s));
    ok(s.first === "3", "the worst finding sorts first", JSON.stringify(s));
    ok(s.titles.some(t => /open shift/i.test(t)), "open shifts are reported", JSON.stringify(s.titles));
    ok(s.titles.some(t => /(person|people) (has|have) no schedule$/i.test(t)),
      "people with no schedule are reported", JSON.stringify(s.titles));
    ok(s.clears === 2, "checks that passed are shown as clear rather than hidden", JSON.stringify(s));
  }

  // A count alone left the admin to hunt for the offending rows one viewer
  // switch at a time. Each finding should now expand into a worklist naming
  // exactly who and when, and each row should deep-link straight to that day.
  {
    const s = await page.evaluate(() => {
      const items = [...document.querySelectorAll("#adminAttentionList .attention-item")];
      const openShiftItem = items.find(i => /open shift/i.test(i.querySelector(".attention-title").textContent));
      const rows = [...openShiftItem.querySelectorAll(".attention-rows button[data-goto-user]")];
      return {rowCount: rows.length, labels: rows.map(r => r.textContent.trim())};
    });
    ok(s.rowCount === 3, "the open-shifts finding lists its rows", JSON.stringify(s));
    ok(s.labels.some(l => l.includes("Kim Rivera")) && s.labels.some(l => l.includes("Sam Osei")),
      "each row names the person, not just a count", JSON.stringify(s.labels));
  }
  {
    const s = await page.evaluate(async () => {
      const btn = document.querySelector('#adminAttentionList .attention-rows button[data-goto-user="u-2"]');
      btn.click();
      await new Promise(r => setTimeout(r, 200));
      return {
        viewer: document.getElementById("viewerSelect").value,
        onLog: document.getElementById("tab-log").classList.contains("active"),
        from: document.getElementById("fromDate").value,
        to: document.getElementById("toDate").value,
      };
    });
    ok(s.viewer === "u-2", "clicking a finding row switches the viewer to that person", JSON.stringify(s));
    ok(s.onLog, "and lands on the Log tab", JSON.stringify(s));
    ok(s.from === "2026-08-01" && s.to === "2026-08-01",
      "with the date filter pinned to the exact offending day", JSON.stringify(s));
  }

  // ------------------------------------------------------------ org defaults
  {
    const s = await page.evaluate(() => ({
      days: [...document.querySelectorAll("#defaultsDayPicker input")].map(i => i.checked),
      targetField: !!document.getElementById("dTargetH") || !!document.getElementById("dTargetM"),
      start: document.getElementById("dIn").value,
      end: document.getElementById("dOut").value,
      leave: document.getElementById("dLeaveDays").value,
      state: document.getElementById("adminDefaultsState").textContent,
    }));
    ok(s.days.join(",") === "false,true,true,true,true,true,false",
      "the defaults form loads the stored working week", JSON.stringify(s.days));
    // No Daily Target field: the day's hours are Standard Start to Standard End.
    ok(!s.targetField, "there is no separate daily-target field", JSON.stringify(s));
    ok(s.start === "09:00" && s.end === "17:00" && s.leave === "25",
      "stored start and end times and leave allowance load", JSON.stringify(s));
    ok(s.state === "Everyone's week and hours", "a set Team Schedule says what it is on its row", s.state);
  }

  // ------------------------------------------------------------ activity log
  {
    const s = await page.evaluate(() => ({
      rows: document.querySelectorAll("#auditBody tr").length,
      people: document.querySelectorAll("#auditFilterUser option").length,
      count: document.getElementById("auditCount").textContent,
      detail: document.querySelector("#auditBody tr .audit-detail").textContent,
      hasExport: !!document.getElementById("auditExportBtn"),
      labelled: [...document.querySelectorAll("#auditBody tr:first-child td")]
        .every(td => td.querySelector(".cell-label")),
    }));
    ok(s.rows === 3, "the activity log renders its rows", JSON.stringify(s));
    ok(s.people === 4, "the person filter is populated from the account list", JSON.stringify(s));
    ok(/3 entries/.test(s.count), "the log reports how much is on screen", s.count);
    ok(/user . admin/.test(s.detail) || /→/.test(s.detail), "a role change spells out the transition", s.detail);
    ok(s.hasExport, "the log can be exported", JSON.stringify(s));
    ok(s.labelled, "log cells carry real DOM column labels for mobile screen readers", JSON.stringify(s));
  }

  // ------------------------------------------------------------ accessibility
  {
    const s = await page.evaluate(() => {
      const panel = document.getElementById("tab-admin");
      const controls = [...panel.querySelectorAll("input, select, textarea")];
      const unlabelled = controls.filter(c => {
        if(c.getAttribute("aria-label") || c.getAttribute("aria-labelledby")) return false;
        if(c.id && panel.querySelector(`label[for="${c.id}"]`)) return false;
        return !c.closest("label");
      }).map(c => c.id || c.type);
      const buttons = [...panel.querySelectorAll("button")]
        .filter(b => !b.textContent.trim() && !b.getAttribute("aria-label")).length;
      return {controls: controls.length, unlabelled, buttons};
    });
    ok(s.controls > 15, "the panel really was scanned", JSON.stringify({controls:s.controls}));
    ok(s.unlabelled.length === 0, "every admin control has an accessible name", JSON.stringify(s.unlabelled));
    ok(s.buttons === 0, "every admin button has an accessible name", JSON.stringify(s));
  }

  // ------------------------------------------------------------ Team roster
  // The other admin-only surface. Its old form was a flat list of three numbers
  // per person, all computed against whichever schedule the VIEWER happened to
  // hold — so a Sun–Thu admin looking at a Mon–Fri employee saw a target for a
  // week that employee does not work.
  {
    await page.evaluate(() => document.querySelector('.tab-btn[data-tab="team"]').click());
    await page.waitForTimeout(600);
    const s = await page.evaluate(() => {
      const cards = [...document.querySelectorAll("#teamList .team-card")];
      return {
        cards: cards.length,
        tags: cards.map(c => c.tagName),
        focusable: cards.every(c => c.tabIndex >= 0),
        named: cards.every(c => (c.getAttribute("aria-label") || "").length > 10),
        month: document.getElementById("teamMonthLabel").textContent,
        nextDisabled: document.getElementById("teamNextMonth").disabled,
        summary: document.getElementById("teamSummary").textContent.replace(/\s+/g, " ").trim(),
        statuses: cards.map(c => (c.querySelector(".team-status") || {}).textContent),
        bars: cards.map(c => (c.querySelector(".team-bar span") || {}).style?.width),
      };
    });
    ok(s.cards === 3, "the roster renders a card per person", JSON.stringify(s.cards));
    ok(s.tags.every(t => t === "BUTTON") && s.focusable,
      "cards are real buttons, reachable from a keyboard", JSON.stringify(s.tags));
    ok(s.named, "each card says whose record it opens", JSON.stringify(s.named));
    ok(s.nextDisabled, "the roster cannot walk into future months", JSON.stringify(s));
    // "Target Hours Met", not "Target Met Rate": the figure is worked hours over
    // target hours, and the old name read as a count of days that met target —
    // a different number the same tab could plausibly have shown.
    //
    // "Avg / Day", not "Hours Worked": the tile carried the month's running
    // total, which grows with the size of the team and with how far into the
    // month it is, so no row underneath it could be read against it. Per
    // logged day it is the same measure each person's own row now leads with,
    // and the tile is the line they are above or below. "Avg / Day" rather
    // than "Avg Hours / Day": the one name the figure has on every screen.
    ok(/people/i.test(s.summary) && /avg \/ day/i.test(s.summary) &&
       /target hours met/i.test(s.summary),
      "a team-wide summary sits above the cards", s.summary.slice(0, 120));
    ok(s.statuses.every(x => typeof x === "string" && x.length),
      "every card says what that person is doing today", JSON.stringify(s.statuses));
    ok(s.bars.every(w => /%$/.test(w || "")), "every card shows progress against target",
      JSON.stringify(s.bars));
  }
  {
    // Kim is Mon–Fri 7h with one Friday (8h worked) and one Sunday (4h) logged.
    // Under her OWN schedule the Friday is a working day and the Sunday is not:
    // target 7h, worked 8h, diff +1h. The off-day Sunday is neutral — 4 hours
    // logged on a day outside her schedule must not move the diff or the day
    // count, the same as logging nothing at all would not.
    const s = await page.evaluate(() => {
      const card = [...document.querySelectorAll("#teamList .team-card")]
        .find(c => /Kim/.test(c.textContent));
      const fig = {};
      card.querySelectorAll(".team-card-figures > div").forEach(d => {
        fig[d.querySelector(".label").textContent.trim()] = d.querySelector(".value").textContent.trim();
      });
      return {note: card.querySelector(".team-bar-note").textContent.trim(), fig};
    });
    ok(/of 7h target/.test(s.note),
      "a card is measured against that person's own schedule, not the viewer's", JSON.stringify(s));
    ok(s.fig.Diff === "+1h", "the off-day hours do not inflate the difference", JSON.stringify(s.fig));
    ok(s.fig.Days === "1", "only the day inside her own schedule counts", JSON.stringify(s.fig));
  }
  {
    const s = await page.evaluate(async () => {
      const names = () => [...document.querySelectorAll("#teamList .team-card .team-name")]
        .map(n => n.textContent.trim().split(" ")[0]);
      const search = document.getElementById("teamSearch");
      search.value = "kim"; search.dispatchEvent(new Event("input"));
      const searched = names();
      search.value = ""; search.dispatchEvent(new Event("input"));

      const sort = document.getElementById("teamSort");
      sort.value = "worked"; sort.dispatchEvent(new Event("change"));
      const byWorked = names();
      sort.value = "name"; sort.dispatchEvent(new Event("change"));
      return {searched, byWorked, byName: names()};
    });
    ok(s.searched.length === 1 && /Kim/.test(s.searched[0]), "search narrows the roster", JSON.stringify(s));
    ok(s.byWorked[0] === "Kim", "sorting by hours puts the only logger first", JSON.stringify(s.byWorked));
    ok(s.byName.join(",") === "Ada,Kim,Sam", "sorting by name is alphabetical", JSON.stringify(s.byName));
  }
  {
    // The month control must actually re-query, and the label must follow.
    const s = await page.evaluate(async () => {
      const label = () => document.getElementById("teamMonthLabel").textContent;
      const before = label();
      document.getElementById("teamPrevMonth").click();
      await new Promise(r => setTimeout(r, 400));
      const prev = label();
      document.getElementById("teamNextMonth").click();
      await new Promise(r => setTimeout(r, 400));
      return {before, prev, back: label(), nextDisabled: document.getElementById("teamNextMonth").disabled};
    });
    ok(s.prev !== s.before && s.back === s.before,
      "the month arrows move the roster and come back", JSON.stringify(s));
    ok(s.nextDisabled, "forward is disabled again on the current month", JSON.stringify(s));
    await page.evaluate(() => document.getElementById("adminBtn").click());
    await page.waitForTimeout(300);
  }

  // ------------------------------------------------------------ dark mode
  // A search box is not covered by input[type=text] and keeps the UA's white
  // field unless it is styled explicitly — a bright hole in the dark theme.
  {
    const s = await page.evaluate(() => {
      document.documentElement.setAttribute("data-theme", "dark");
      document.body.classList.add("dark");
      const search = getComputedStyle(document.getElementById("adminUserSearch"));
      const plain = getComputedStyle(document.getElementById("bulkApplyNote"));
      return {search: search.backgroundColor, plain: plain.backgroundColor, colour: search.color};
    });
    ok(s.search === s.plain,
      "the People search field is themed like every other input", JSON.stringify(s));
    await page.evaluate(() => {
      document.documentElement.removeAttribute("data-theme");
      document.body.classList.remove("dark");
    });
  }

  // ------------------------------------------------------------ unset defaults
  await ctx.close();
  {
    const {ctx: c2, page: p2} = await boot(browser, server, "?role=admin&defaults=none");
    await p2.evaluate(() => document.getElementById("adminBtn").click());
    await p2.waitForTimeout(500);
    const state = await p2.evaluate(() => document.getElementById("adminDefaultsState").textContent);
    ok(/Not set/.test(state), "an empty default_settings is called out, not hidden", state);
    await c2.close();
  }

  await browser.close();
  server.close();

  console.log(`  admin-tab   pass ${pass}   fail ${fail}`);
  failures.forEach(f => console.log("    ✗ " + f));
  process.exit(fail ? 1 : 0);
})();
