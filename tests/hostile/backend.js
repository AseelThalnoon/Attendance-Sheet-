// A scripted Supabase, installed as a Playwright route handler.
//
// The point is not to reimplement PostgREST. It is to hold the app's own
// requests still so a suite can decide what comes back: a 200-character name,
// three thousand entries, a 500, a request that never answers. None of those
// are reachable against the live project, and every one of them is a state a
// real user can land in.
//
// Route interception sits below the page's Content-Security-Policy, so the
// app's connect-src stays exactly as it ships and the requests are answered
// locally anyway.
const PROJECT = "lxnfiszrlgddpcbwavfw";
const HOST = `https://${PROJECT}.supabase.co`;
const STORAGE_KEY = `sb-${PROJECT}-auth-token`;

// ---- PostgREST filter subset -------------------------------------------------
// eq, in and is are the only operators app.js uses. An unrecognised one throws
// rather than quietly matching everything, which would make a test pass by
// filtering nothing.
function matches(row, params){
  for(const [key, raw] of params){
    if(["select","order","limit","offset","on_conflict","columns"].includes(key)) continue;
    if(key === "or"){
      if(!raw.replace(/^\(|\)$/g, "").split(",").some(p => {
        const at = p.indexOf(".");
        return matches(row, [[p.slice(0, at), p.slice(at + 1)]]);
      })) return false;
      continue;
    }
    const dot = raw.indexOf(".");
    const op = raw.slice(0, dot), val = raw.slice(dot + 1);
    const cell = row[key];
    if(op === "eq"){ if(String(cell) !== val) return false; }
    else if(op === "in"){
      const list = val.replace(/^\(|\)$/g, "").split(",").map(s => s.replace(/^"|"$/g, ""));
      if(!list.includes(String(cell))) return false;
    }
    else if(op === "is"){ if(val === "null" ? cell != null : String(cell) !== val) return false; }
    else if(op === "neq"){ if(String(cell) === val) return false; }
    else if(op === "gt"){  if(!(String(cell) >  val)) return false; }
    else if(op === "gte"){ if(!(String(cell) >= val)) return false; }
    else if(op === "lt"){  if(!(String(cell) <  val)) return false; }
    else if(op === "lte"){ if(!(String(cell) <= val)) return false; }
    else if(op === "not"){ continue; }
    else throw new Error(`backend: unsupported PostgREST operator "${op}" on ${key}`);
  }
  return true;
}

function sortRows(rows, order){
  if(!order) return rows;
  const [col, dir] = order.split(".");
  return rows.slice().sort((a, b) => {
    const x = a[col], y = b[col];
    const c = x === y ? 0 : (x > y ? 1 : -1);
    return dir === "desc" ? -c : c;
  });
}

// Constraints the live schema enforces regardless of what a given query names
// as its on_conflict target — a plain `.insert()` still hits them.
const UNIQUE_KEYS = { entries: ["user_id", "date"] };

function createBackend(seed){
  const state = {
    // Tables, keyed the way PostgREST addresses them.
    entries: (seed && seed.entries) || [],
    profiles: (seed && seed.profiles) || [],
    user_settings: (seed && seed.user_settings) || [],
    app_settings: (seed && seed.app_settings) || [{ id: 1, default_settings: null, announcement: null, allow_signup: true }],
    audit_log: (seed && seed.audit_log) || [],
    // The push tables, so a suite can seed a send history or a set of
    // subscribed devices. Unseeded they behave like the empty tables they
    // are, which is what every suite that does not care about them wants.
    push_notifications: (seed && seed.push_notifications) || [],
    push_subscriptions: (seed && seed.push_subscriptions) || [],
    push_deliveries: (seed && seed.push_deliveries) || [],
    notification_reads: (seed && seed.notification_reads) || [],
    announcement_hides: (seed && seed.announcement_hides) || [],
    client_errors: (seed && seed.client_errors) || [],
    // Stand in for a project running the pre-20260917140000 admin_push_reach.
    omitReachIds: !!(seed && seed.omitReachIds),
    // Seed a password and a password sign-in is checked against it (and a
    // password change updates it); leave it out and the auth endpoints
    // answer as they always have. What the account asked of Auth is kept
    // so a suite can see it.
    password: (seed && seed.password) || null,
    authCalls: [],
    // Faults, keyed by a substring of the request path ("entries", "rpc/admin_list_users").
    // Value: {status, message} | "hang" | {delayMs, ...}
    faults: new Map(),
    // Every request the app made, so a test can assert on traffic (was a
    // second load fired? did the stale one land?).
    log: [],
    nextId: 100000
  };

  // A fault that applies to the next N matching requests only, so a test can
  // fail one load and let the retry succeed.
  function fail(key, spec, times){
    state.faults.set(key, Object.assign({ times: times == null ? Infinity : times }, spec));
  }
  function clearFaults(){ state.faults.clear(); }

  function takeFault(pathname){
    for(const [key, f] of state.faults){
      if(!pathname.includes(key)) continue;
      if(f.times <= 0) continue;
      f.times--;
      return f;
    }
    return null;
  }

  const json = (body, status, headers) => ({
    status: status || 200,
    contentType: "application/json",
    headers: Object.assign({ "Access-Control-Allow-Origin": "*" }, headers || {}),
    body: JSON.stringify(body)
  });

  async function handle(route, request){
    const url = new URL(request.url());
    const method = request.method();
    const path = url.pathname;
    state.log.push({ method, path, search: url.search, at: Date.now() });

    if(method === "OPTIONS"){
      return route.fulfill({ status: 204, headers: {
        "Access-Control-Allow-Origin": "*",
        "Access-Control-Allow-Headers": "*",
        "Access-Control-Allow-Methods": "GET,POST,PATCH,DELETE,OPTIONS"
      }});
    }

    const fault = takeFault(path + url.search);
    if(fault){
      if(fault.mode === "hang") return;                       // never fulfilled
      if(fault.mode === "offline") return route.abort("failed"); // what a dropped connection looks like
      if(fault.delayMs) await new Promise(r => setTimeout(r, fault.delayMs));
      if(fault.status){
        return route.fulfill(json({
          message: fault.message || "server error",
          code: fault.code || null, details: null, hint: null
        }, fault.status));
      }
    }

    if(path.startsWith("/auth/v1/")){
      const answered = authCall(path, url, request);
      if(answered) return route.fulfill(answered);
      return route.fulfill(json(authResponse(path, request)));
    }
    if(path.startsWith("/storage/v1/")) return route.fulfill(json({ message: "Object not found" }, 404));
    if(path.startsWith("/rest/v1/rpc/")) return route.fulfill(rpc(path.split("/rpc/")[1], request));
    if(path.startsWith("/rest/v1/")) return route.fulfill(await table(path.split("/rest/v1/")[1], url, request));

    return route.fulfill(json({ message: "unhandled: " + path }, 500));
  }

  // The Auth calls Settings > Sign-in & Security makes, modelled only when
  // the seed gave a password: sign in with it (right or wrong), set a new
  // one, email a reset link, sign out the other devices.
  function authCall(path, url, request){
    if(!state.password) return null;
    const method = request.method();
    let body = {};
    try{ body = JSON.parse(request.postData() || "{}"); }catch(e){}
    const me = state.profiles.find(p => p.id === state.meId) || {};
    if(method === "POST" && path.endsWith("/token") && url.searchParams.get("grant_type") === "password"){
      state.authCalls.push({ call: "signIn", email: body.email, ok: body.password === state.password });
      if(body.password !== state.password)
        return json({ code: "invalid_credentials", error_code: "invalid_credentials", msg: "Invalid login credentials", message: "Invalid login credentials" }, 400);
      return json({ access_token: "test-access-token-2", token_type: "bearer", expires_in: 3600,
        expires_at: Math.floor(Date.now() / 1000) + 3600, refresh_token: "test-refresh-token-2",
        user: { id: me.id, aud: "authenticated", role: "authenticated", email: me.email,
                app_metadata: {}, user_metadata: {}, created_at: "2026-01-01T00:00:00Z" } });
    }
    if(method === "PUT" && path.endsWith("/user")){
      state.authCalls.push({ call: "updateUser", password: body.password, current_password: body.current_password });
      if(body.password) state.password = body.password;
      return json({ id: me.id, aud: "authenticated", role: "authenticated", email: me.email,
                    app_metadata: {}, user_metadata: {}, created_at: "2026-01-01T00:00:00Z" });
    }
    if(method === "POST" && path.endsWith("/recover")){
      state.authCalls.push({ call: "recover", email: body.email });
      return json({});
    }
    if(method === "POST" && path.endsWith("/logout")){
      state.authCalls.push({ call: "logout", scope: url.searchParams.get("scope") });
      return { status: 204, headers: { "Access-Control-Allow-Origin": "*" }, body: "" };
    }
    return null;
  }

  function authResponse(path, request){
    if(path.endsWith("/logout")) return {};
    if(path.endsWith("/user")) return state.profiles[0]
      ? { id: state.profiles[0].id, email: state.profiles[0].email }
      : {};
    return {};
  }

  function rpc(name, request){
    const args = JSON.parse(request.postData() || "{}");
    const me = state.profiles.find(p => p.id === state.meId);
    if(name.startsWith("admin_") && (!me || me.role !== "admin")){
      return json({ message: `Only admins can do that`, code: "42501" }, 403);
    }
    if(name === "admin_list_users"){
      return json(state.profiles.map(p => ({
        id: p.id, email: p.email, full_name: p.full_name, role: p.role,
        created_at: p.created_at || "2026-01-01T00:00:00Z",
        last_sign_in_at: p.last_sign_in_at || null,
        last_seen_at: p.last_seen_at || null,
        deactivated: !!p.deactivated,
        entry_count: state.entries.filter(e => e.user_id === p.id).length
      })));
    }
    // Counts only, the way the real SECURITY DEFINER function does -- a suite
    // seeds push_subscriptions and this reports the reach they add up to.
    if(name === "admin_push_reach"){
      const active = state.profiles.filter(p => !p.deactivated);
      const subs = state.push_subscriptions.filter(s => active.some(p => p.id === s.user_id));
      // subscribed_ids arrived with 20260917140000_push_reach_per_person.sql.
      // A suite can drop it (`omitReachIds`) to stand in for a project that
      // has not run that migration yet — the composer is best-effort against
      // this function and has to keep working, saying less, when it is absent.
      const payload = {
        people: active.length,
        subscribed: new Set(subs.map(s => s.user_id)).size,
        devices: subs.length
      };
      if(!state.omitReachIds) payload.subscribed_ids = [...new Set(subs.map(s => s.user_id))];
      return json(payload);
    }
    if(name === "admin_db_stats"){
      return json({
        db_size_bytes: 41_943_040, active_connections: 4, max_connections: 60,
        postgres_version: "15.6",
        tables: [{ name: "entries", total_bytes: 2_097_152, rows: state.entries.length }],
        counts: {
          profiles: state.profiles.length,
          entries: state.entries.length,
          admins: state.profiles.filter(p => p.role === "admin").length
        },
        generated_at: new Date().toISOString()
      });
    }
    if(name === "admin_set_user_role"){
      const t = state.profiles.find(p => p.id === args.target_id);
      if(t) t.role = args.new_role;
      return json(null);
    }
    if(name === "admin_set_user_active" || name === "admin_delete_user") return json(null);
    // The notification bell's two read/write paths. Mirrors the SQL in
    // 20260911090000_notification_center.sql: only 'sent' rows, only ones
    // addressed to the caller, newest first, with this user's read state
    // joined on -- and mark is insert-only and idempotent.
    // The one RPC the signed-OUT screen calls: whether "Create an account"
    // belongs on it. anon-executable by design (20260813205003).
    if(name === "public_app_flags"){
      const cfg = state.app_settings[0] || {};
      return json({ allow_registration: cfg.allow_registration !== false });
    }
    if(name === "list_my_notifications"){
      const mine = state.push_notifications
        .filter(n => n.status === "sent" &&
          (n.target_type === "all" ||
           (n.target_type === "users" && (n.target_user_ids || []).includes(state.meId))))
        .filter(n => !state.notification_reads.some(r =>
          r.user_id === state.meId && r.notification_id === n.id && r.dismissed_at))
        .sort((a, b) => String(b.sent_at || b.created_at).localeCompare(String(a.sent_at || a.created_at)))
        .slice(0, Math.min(Math.max(args.p_limit || 50, 1), 200))
        .map(n => ({
          id: n.id, title: n.title, body: n.body,
          action: n.action || null, action_payload: n.action_payload || null,
          sent_at: n.sent_at || n.created_at,
          from_system: !n.created_by,
          read: state.notification_reads.some(r => r.user_id === state.meId && r.notification_id === n.id)
        }));
      return json(mine);
    }
    if(name === "mark_notifications_read"){
      let added = 0;
      (args.p_ids || []).forEach(id => {
        const n = state.push_notifications.find(x => x.id === id && x.status === "sent");
        if(!n) return;
        if(state.notification_reads.some(r => r.user_id === state.meId && r.notification_id === id)) return;
        state.notification_reads.push({ user_id: state.meId, notification_id: id, read_at: new Date().toISOString() });
        added++;
      });
      return json(added);
    }
    if(name === "dismiss_notifications"){
      let cleared = 0;
      state.push_notifications
        .filter(n => n.status === "sent" &&
          (n.target_type === "all" ||
           (n.target_type === "users" && (n.target_user_ids || []).includes(state.meId))) &&
          (args.p_all || (args.p_ids || []).includes(n.id)))
        .forEach(n => {
          let r = state.notification_reads.find(x => x.user_id === state.meId && x.notification_id === n.id);
          if(!r){
            r = { user_id: state.meId, notification_id: n.id, read_at: new Date().toISOString() };
            state.notification_reads.push(r);
          }
          if(r.dismissed_at) return;
          r.dismissed_at = new Date().toISOString();
          cleared++;
        });
      return json(cleared);
    }
    if(name === "admin_client_errors"){
      // Mirrors the real function: newest first, optional kind filter, and the
      // reporter's email/name joined in from profiles rather than left as the
      // uuid the table actually stores.
      const rows = state.client_errors
        .filter(r => !args.filter_kind || r.kind === args.filter_kind)
        .slice()
        .sort((a, b) => String(b.occurred_at).localeCompare(String(a.occurred_at)))
        .slice(0, Math.min(args.limit_n || 100, 500))
        .map(r => {
          const who = state.profiles.find(p => p.id === r.user_id);
          return Object.assign({}, r, {
            reporter_email: who ? who.email : null,
            reporter_name: who ? who.full_name : null,
            // A crash on the sign-in or sign-up screens has no user.
            signed_out: !r.user_id
          });
        });
      return json(rows);
    }
    // A void ping the app fires once an hour on sign-in, granted to
    // `authenticated` in 20260909060549_profiles_last_seen_at.sql. The app
    // treats a failure as costing "a slightly stale timestamp, nothing more"
    // and swallows it — which is right, and meant every boot here logged a 404
    // nobody could see a reason for. A harness that always has one error in the
    // console is a harness that can never assert the console is clean.
    // Mirrors the real function: one row per person, stamped with the
    // server's clock, never the client's.
    if(name === "hide_announcement"){
      const now = new Date().toISOString();
      const mine = state.announcement_hides.find(r => r.user_id === state.meId);
      if(mine) mine.hidden_at = now;
      else state.announcement_hides.push({ user_id: state.meId, hidden_at: now });
      return json(null);
    }
    if(name === "touch_last_seen"){
      const who = state.profiles.find(p => p.id === state.meId);
      if(who) who.last_seen_at = new Date().toISOString();
      return json(null);
    }
    // What an admin sees of someone else's devices in Settings > Reminders
    // (20260909210000_admin_view_user_push_devices.sql).
    if(name === "admin_list_user_push_devices"){
      return json(state.push_subscriptions.filter(s => s.user_id === args.target_id)
        .map(s => ({ endpoint: s.endpoint, user_agent: s.user_agent, created_at: s.created_at })));
    }
    // The one door an employee has into their own user_settings row
    // (20261118090000_schedules_set_by_admins.sql): one reminder key, own row.
    if(name === "set_my_reminder"){
      if(!["remindClockIn", "remindClockOut"].includes(args.p_key) || typeof args.p_on !== "boolean")
        return json({ code: "22023", message: "That is not one of your reminders." }, 400);
      let row = state.user_settings.find(r => r.user_id === state.meId);
      if(!row){
        const d = (state.app_settings[0] || {}).default_settings || {};
        row = { user_id: state.meId, settings: Object.assign({}, d) };
        state.user_settings.push(row);
      }
      row.settings = Object.assign({}, row.settings, { [args.p_key]: args.p_on });
      return json(null);
    }
    // The other door (20261227175138_people_edit_own_times.sql): own Start,
    // End and leave days, while the admin's switch is on.
    if(name === "set_my_schedule"){
      const cfg = state.app_settings[0] || {};
      const me = state.profiles.find(p => p.id === state.meId);
      if(cfg.allow_schedule_edit !== true && !(me && me.role === "admin"))
        return json({ code: "P0001", message: "Your admin has turned off schedule editing." }, 400);
      const min = t => Number(t.slice(0, 2)) * 60 + Number(t.slice(3));
      let row = state.user_settings.find(r => r.user_id === state.meId);
      if(!row){
        row = { user_id: state.meId, settings: Object.assign({}, cfg.default_settings || {}) };
        state.user_settings.push(row);
      }
      row.settings = Object.assign({}, row.settings, { standardIn: args.p_start, standardOut: args.p_end,
        targetMin: (min(args.p_end) - min(args.p_start) + 1440) % 1440, annualLeaveDays: args.p_leave_days });
      return json(row.settings);
    }
    return json({ message: "unknown rpc " + name }, 404);
  }

  async function table(rest, url, request){
    const name = rest.split("?")[0];
    const rows = state[name];
    if(!rows) return json({ message: `relation "${name}" does not exist` }, 404);

    const params = Array.from(url.searchParams.entries());
    const wantsObject = (request.headers()["accept"] || "").includes("pgrst.object");
    const prefer = request.headers()["prefer"] || "";
    const method = request.method();

    // user_settings is written by admins only (the same migration). Modelled
    // here so a suite fails if the app ever tries the write the live
    // database would refuse, rather than passing against a backend that
    // let it through.
    if(name === "user_settings" && (method === "POST" || method === "PATCH")){
      const me = state.profiles.find(p => p.id === state.meId);
      if(!me || me.role !== "admin")
        return json({ code: "42501", message: 'new row violates row-level security policy for table "user_settings"' }, 403);
    }

    if(method === "GET" || method === "HEAD"){
      let out = rows.filter(r => matches(r, params));
      out = sortRows(out, url.searchParams.get("order"));
      if(prefer.includes("count=exact") || method === "HEAD"){
        return {
          status: 200, contentType: "application/json",
          // Exposed, as Supabase's gateway exposes it: the app is on another
          // origin, and without this the browser hides the header and every
          // count reads as unknown.
          headers: { "Content-Range": `0-${Math.max(0, out.length - 1)}/${out.length}`,
                     "Access-Control-Allow-Origin": "*",
                     "Access-Control-Expose-Headers": "Content-Range" },
          body: method === "HEAD" ? "" : JSON.stringify(out)
        };
      }
      if(wantsObject){
        if(out.length === 1) return json(out[0]);
        // PGRST116 is what .single()/.maybeSingle() key off; returning an
        // array here instead would make "no settings row" look like success.
        return json({ code: "PGRST116", message: "JSON object requested, multiple (or no) rows returned" }, 406);
      }
      const from = +url.searchParams.get("offset") || 0, limit = +url.searchParams.get("limit") || Infinity;
      return json(out.slice(from, from + limit));
    }

    const body = JSON.parse(request.postData() || "null");
    const incoming = Array.isArray(body) ? body : [body];

    if(method === "POST"){
      const onConflict = url.searchParams.get("on_conflict");
      // `entries` carries a real unique constraint on (user_id, date) whether
      // or not the query names it — sbUpsertEntry's plain `.insert()` (no
      // on_conflict) relies on exactly this to turn a second insert for the
      // same day into a 23505 rather than a second row. Only checking
      // `onConflict` here made every plain insert look conflict-free and let
      // ten rapid submits create ten rows for one date, which the live
      // database would have refused after the first.
      const keys = onConflict ? onConflict.split(",") : (UNIQUE_KEYS[name] || null);
      const saved = [];
      for(const row of incoming){
        let existing = null;
        if(keys){
          existing = rows.find(r => keys.every(k => String(r[k]) === String(row[k])));
        }
        if(existing && prefer.includes("resolution=merge-duplicates")){
          Object.assign(existing, row); saved.push(existing);
        } else if(existing){
          return json({ code: "23505", message: `duplicate key value violates unique constraint` }, 409);
        } else {
          const created = Object.assign({ id: state.nextId++ }, row);
          rows.push(created); saved.push(created);
        }
      }
      if(!prefer.includes("return=representation")) return json(null, 201);
      return wantsObject ? json(saved[0]) : json(saved);
    }

    if(method === "PATCH"){
      const hit = rows.filter(r => matches(r, params));
      hit.forEach(r => {
        const before = Object.assign({}, r);
        Object.assign(r, incoming[0]);
        if(name === "app_settings") stampAnnouncement(before, r);
      });
      if(!prefer.includes("return=representation")) return json(null, 204);
      // .update().select().single() on a row that is not there. PostgREST
      // answers that with PGRST116, exactly as it does for a GET; answering
      // with an empty 200 here made "the entry was deleted on another device"
      // look like a successful save of nothing.
      if(wantsObject && hit.length !== 1){
        return json({ code: "PGRST116", message: "JSON object requested, multiple (or no) rows returned" }, 406);
      }
      return wantsObject ? json(hit[0]) : json(hit);
    }

    if(method === "DELETE"){
      const gone = rows.filter(r => matches(r, params));
      state[name] = rows.filter(r => !gone.includes(r));
      return prefer.includes("return=representation") ? json(gone) : json(null, 204);
    }

    return json({ message: "unhandled method " + method }, 405);
  }

  // The app_settings_stamp_announcement trigger, restated: posted_at moves
  // when the banner goes from not showing to showing, or its wording changes
  // while it shows -- and a client can never set it directly.
  function stampAnnouncement(before, row){
    const pad = n => String(n).padStart(2, "0");
    const d = new Date(), today = `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
    const live = r => !!r.announcement_active && !!String(r.announcement || "").trim() &&
      (!r.announcement_until || r.announcement_until >= today);
    row.announcement_posted_at = before.announcement_posted_at || null;
    if(live(row) && (!live(before) || row.announcement !== before.announcement)){
      row.announcement_posted_at = new Date().toISOString();
    }
  }

  // Signs the browser in without touching the auth endpoints: supabase-js
  // reads its session straight out of localStorage on construction.
  function sessionScript(user){
    const session = {
      access_token: "test-access-token", token_type: "bearer",
      expires_in: 3600, expires_at: Math.floor(Date.now() / 1000) + 3600,
      refresh_token: "test-refresh-token",
      user: {
        id: user.id, aud: "authenticated", role: "authenticated", email: user.email,
        app_metadata: {}, user_metadata: {}, created_at: "2026-01-01T00:00:00Z"
      }
    };
    return [STORAGE_KEY, JSON.stringify(session)];
  }

  // signedOut leaves the session out entirely, so the app lands on the auth
  // screen. Without it every suite here starts signed in, which is why nothing
  // had ever exercised the signed-out screen against these routes.
  async function install(page, meId, signedOut){
    state.meId = meId || (state.profiles[0] && state.profiles[0].id);
    const me = state.profiles.find(p => p.id === state.meId) || { id: state.meId, email: "me@example.com" };
    if(!signedOut){
      const [key, value] = sessionScript(me);
      // Once per tab, not once per page load. An init script runs again on
      // every navigation, so this used to sign the browser back in on each
      // reload -- including the reload the app now makes after a sign-out
      // (startCleanAfterSignOut), which would have bounced every signed-out
      // test straight back into the account it had just left. sessionStorage
      // lasts as long as the tab does, which is how long a real session
      // survives without anyone putting it back.
      await page.addInitScript(([k, v]) => {
        try{
          if(window.sessionStorage.getItem("__sessionSeeded")) return;
          window.sessionStorage.setItem("__sessionSeeded", "1");
          window.localStorage.setItem(k, v);
        }catch(e){}
      }, [key, value]);
    }
    await page.route(`${HOST}/**`, handle);
  }

  return { state, install, fail, clearFaults, HOST };
}

module.exports = { createBackend, PROJECT, HOST, STORAGE_KEY };
