// The one place that ever actually talks to a push service. Both an admin's
// broadcast and check-clockout-reminders' automatic nudge do nothing more
// than insert a row into push_notifications -- this function is what turns
// that row into a real Web Push message, and the only thing capable of
// getting delivery wrong.
//
// Invoked two ways, both landing in the same claim-then-send path:
//   - by pg_cron every minute, with no body -- picks up everything due
//   - directly by the admin composer right after inserting a row (body:
//     {id: "<uuid>"}), so a "send now" broadcast doesn't wait out the next
//     cron tick to feel like it went anywhere
//
// Claiming (pending -> sending, in one UPDATE ... RETURNING) is what stops
// those two paths from racing each other into a double send.
import { createClient } from "npm:@supabase/supabase-js@2";
import webpush from "npm:web-push@3";

const SUPABASE_URL = Deno.env.get("SUPABASE_URL")!;
const SERVICE_ROLE_KEY = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!;
const VAPID_PUBLIC_KEY = Deno.env.get("VAPID_PUBLIC_KEY")!;
const VAPID_PRIVATE_KEY = Deno.env.get("VAPID_PRIVATE_KEY")!;
const VAPID_SUBJECT = Deno.env.get("VAPID_SUBJECT")!;

webpush.setVapidDetails(VAPID_SUBJECT, VAPID_PUBLIC_KEY, VAPID_PRIVATE_KEY);

const supabase = createClient(SUPABASE_URL, SERVICE_ROLE_KEY);

// Who is calling. There are exactly two legitimate callers -- pg_cron, with the
// service-role key, and an administrator's browser straight after composing a
// message -- and until 2026-11-14 this function did not check for either. The
// platform's own gate (verify_jwt) only establishes that the token is one this
// project issued, and every signed-in account holds one of those: with sign-up
// open, anyone who registered could run the sender on demand.
//
// It could not be made to send anything that was not already queued, which is
// why this was a gap and not an incident. But "anyone may trigger the thing
// that talks to the outside world" is not a property to leave standing.
//
// The role is read from the token's own payload. That is sound for one reason
// only: this function is deployed with verify_jwt ON, so the platform has
// already checked the signature before any of this code runs. If that setting
// is ever turned off, the claim below becomes something a caller can type, and
// this check has to change with it. The exact-match test beside it does not
// depend on that setting.
function tokenRole(token: string): string | null {
  try {
    const part = token.split(".")[1] ?? "";
    const b64 = part.replace(/-/g, "+").replace(/_/g, "/");
    const padded = b64.padEnd(Math.ceil(b64.length / 4) * 4, "=");
    return JSON.parse(atob(padded))?.role ?? null;
  } catch {
    return null;
  }
}

async function callerMaySend(req: Request): Promise<boolean> {
  const token = (req.headers.get("Authorization") ?? "").replace(/^Bearer\s+/i, "").trim();
  if (!token) return false;
  if (token === SERVICE_ROLE_KEY || tokenRole(token) === "service_role") return true;
  // Otherwise a person. Ask the auth server who, rather than trusting the
  // token's word for it, then ask the database whether they are an admin --
  // the same profiles.role every policy in this project keys off.
  const { data, error } = await supabase.auth.getUser(token);
  if (error || !data?.user) return false;
  const { data: profile } = await supabase
    .from("profiles").select("role").eq("id", data.user.id).maybeSingle();
  return profile?.role === "admin";
}

// The push services browsers actually register with. An endpoint is a URL
// this function will make a request to, and it comes from a row any signed-in
// account can write for itself -- so without this, registering a "device"
// whose endpoint is somebody else's server turned every broadcast into a
// request sent there from inside this project. https only, and only these.
function isPushService(endpoint: string): boolean {
  let url: URL;
  try { url = new URL(endpoint); } catch { return false; }
  if (url.protocol !== "https:") return false;
  const h = url.hostname.toLowerCase();
  return h === "fcm.googleapis.com" || h === "android.googleapis.com"   // Chrome, Edge, Opera, Brave, Samsung
    || h.endsWith(".push.services.mozilla.com")                          // Firefox
    || h.endsWith(".push.apple.com")                                     // Safari, and every browser on iOS
    || h.endsWith(".notify.windows.com");                                // Edge on Windows (WNS)
}

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

// The administrator's "send now" comes from a web page on another origin, and
// a browser asks permission for one of those first -- a preflight OPTIONS,
// carrying no token -- and reads the headers on the answer before it will send
// the real request. This function had no answer for it. What it did with one
// was treat it as a tick: an OPTIONS has no body, so it fell through to "send
// everything that is due", which included the message just composed.
//
// That is very likely why a send-now has gone out within seconds all along
// (median 3.0s over the twelve on record on 2026-11-14): by way of a request
// with no credentials, while the real one was refused by the browser for want
// of these headers and the app, which treats the call as a best-effort nudge,
// never said so. The preflight is answered as a preflight now, and the send
// is done by the request that is entitled to ask for it.
//
// "*" is safe here because nothing rides on the browser's ambient credentials:
// there is no cookie, and the token that authorises the call is one only this
// app's own origin can read out of its storage.
const CORS = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Headers": "authorization, x-client-info, apikey, content-type",
  "Access-Control-Allow-Methods": "POST, OPTIONS",
};
const JSON_HEADERS = { ...CORS, "Content-Type": "application/json" };

// How long a push service may hold a message for a device that is off, and how
// soon it hands it to one that is asleep. Until 2026-12-29 every message went
// out on the library's defaults: held for four weeks, at normal urgency. So
// "You haven't clocked in" could reach a phone days after the morning it was
// about, and a dozing Android phone could sit on a reminder until it next woke.
//
// A reminder (action clock_in or clock_out) is about today. It is dropped at
// midnight Riyadh time (UTC+3 all year, as in check-clockout-reminders), with
// at least an hour to arrive in for one sent late at night, and is marked
// urgent. An administrator's own message keeps the defaults: it is worth
// reading whenever the phone comes back.
const RIYADH_OFFSET_MS = 3 * 60 * 60 * 1000;
const DAY_MS = 24 * 60 * 60 * 1000;
const REMINDER_ACTIONS = ["clock_in", "clock_out"];
const REMINDER_MIN_TTL_S = 60 * 60;

function pushOptions(action: string | null | undefined, nowMs: number): { TTL?: number; urgency?: "high" } {
  if (!REMINDER_ACTIONS.includes(action ?? "")) return {};
  const intoDay = (nowMs + RIYADH_OFFSET_MS) % DAY_MS;
  const untilMidnight = Math.floor((DAY_MS - intoDay) / 1000);
  return { TTL: Math.max(REMINDER_MIN_TTL_S, untilMidnight), urgency: "high" };
}

// Where a tapped notification opens on an iPhone, which needs the whole
// address: this function has no page of its own for a short one to start from.
const APP_URL = "https://aseelthalnoon.github.io/Attendance-Sheet-/index.html";
// What the encryption leaves of the 4096 bytes a push service has to accept,
// rounded down.
const MAX_PAYLOAD_BYTES = 3900;

function isApplePush(endpoint: string): boolean {
  try { return new URL(endpoint).hostname.toLowerCase().endsWith(".push.apple.com"); } catch { return false; }
}

// What the device is handed. sw.js reads title, body, action and data and
// draws the notification -- which on an iPhone means iOS first has to wake the
// app's service worker. On 2026-12-29 Apple accepted a "Still clocked in" for
// a phone that then showed nothing, and a worker that shows nothing, for any
// reason, also costs the phone its subscription.
//
// So a message for Apple is written as a declarative one as well (web_push:
// 8030, https://webkit.org/blog/16535/meet-declarative-web-push/): from iOS
// 18.4 the phone shows it by itself, with no worker to wake and no penalty.
// The first form stays in it for an older iPhone or Mac, unless the two
// together are too long to send -- a long announcement in Arabic -- where only
// the new one goes. No other push service is sent anything new.
function payloadFor(notification: Record<string, any>, endpoint: string): string {
  const forWorker = {
    title: notification.title,
    body: notification.body,
    action: notification.action || null,
    data: notification.action_payload || {},
  };
  if (!isApplePush(endpoint)) return JSON.stringify(forWorker);
  const declarative = {
    web_push: 8030,
    notification: { title: notification.title, body: notification.body, dir: "auto", navigate: APP_URL },
  };
  const both = JSON.stringify({ ...declarative, ...forWorker });
  return new TextEncoder().encode(both).length <= MAX_PAYLOAD_BYTES ? both : JSON.stringify(declarative);
}

Deno.serve(async (req) => {
  // Answered before anything else, and with nothing else: a preflight carries
  // no token, and it must never be mistaken for a tick and start a send.
  if (req.method === "OPTIONS") {
    return new Response("ok", { headers: CORS });
  }
  if (!(await callerMaySend(req))) {
    return new Response(JSON.stringify({ error: "forbidden" }), {
      status: 403,
      headers: JSON_HEADERS,
    });
  }

  let targetId: string | null = null;
  try {
    const body = await req.json();
    targetId = body?.id ?? null;
  } catch {
    // No body (or not JSON) is the normal cron-tick case, not an error.
  }
  // An id that is not an id would reach Postgres as a type error and come back
  // as a 500 carrying the database's wording.
  if (targetId !== null && !(typeof targetId === "string" && UUID.test(targetId))) {
    return new Response(JSON.stringify({ error: "id must be a notification id" }), {
      status: 400,
      headers: JSON_HEADERS,
    });
  }

  let claim = supabase
    .from("push_notifications")
    .update({ status: "sending" })
    .eq("status", "pending")
    .lte("scheduled_for", new Date().toISOString());
  if (targetId) claim = claim.eq("id", targetId);

  const { data: claimed, error: claimErr } = await claim.select("*");
  if (claimErr) {
    return new Response(JSON.stringify({ error: claimErr.message }), {
      status: 500,
      headers: JSON_HEADERS,
    });
  }

  const results = [];
  for (const notification of claimed ?? []) {
    results.push(await sendOne(notification));
  }
  return new Response(JSON.stringify({ processed: results.length, results }), {
    headers: JSON_HEADERS,
  });
});

// "Which device" in the words a person would use about their own, out of the
// user agent the browser sent when it subscribed. Not parsing for accuracy --
// nothing depends on being right about a rare browser -- just enough for
// someone reading a failure to know which of their devices to go and look at.
// Order matters: every Chromium browser also says "Safari", and Edge and Opera
// both also say "Chrome".
function deviceLabel(ua: string | null | undefined): string | null {
  if (!ua) return null;
  const browser = /Edg\//.test(ua) ? "Edge"
    : /OPR\/|Opera/.test(ua) ? "Opera"
    : /Firefox\//.test(ua) ? "Firefox"
    : /Chrome\//.test(ua) ? "Chrome"
    : /Safari\//.test(ua) ? "Safari"
    : null;
  const os = /iPhone/.test(ua) ? "iPhone"
    : /iPad/.test(ua) ? "iPad"
    : /Android/.test(ua) ? "Android"
    : /Mac OS X|Macintosh/.test(ua) ? "Mac"
    : /Windows/.test(ua) ? "Windows"
    : /Linux/.test(ua) ? "Linux"
    : null;
  if (browser && os) return `${browser} on ${os}`;
  return browser ?? os;
}

// What went wrong, said so an administrator can decide what to do about it.
// web-push throws a WebPushError carrying the push service's own status code
// and body; the body is often empty and the raw message is written for whoever
// wrote the library, not for whoever has to act on it.
function describePushError(err: any, gone: boolean): string {
  const code = err?.statusCode;
  if (gone) {
    return "This device's subscription has expired or was revoked (" + code +
      "). It has been removed -- that person can switch notifications back on " +
      "from Settings on that device.";
  }
  if (code === 401 || code === 403) {
    return "The push service rejected this app's credentials (" + code +
      "). Check the VAPID keys configured for the project.";
  }
  if (code === 413) return "The message was too large for the push service (413).";
  if (code === 429) {
    return "The push service is rate limiting this app (429). It should " +
      "succeed on a later send.";
  }
  const body = typeof err?.body === "string" ? err.body.trim() : "";
  const base = code ? `The push service returned ${code}.` : "The push service could not be reached.";
  return body ? `${base} ${body.slice(0, 300)}` : base;
}

async function sendOne(notification: Record<string, any>) {
  // Deliberately not joined to profiles/auth.users to check for a
  // deactivated or deleted account: a deleted user's rows are already gone
  // (ON DELETE CASCADE from push_subscriptions.user_id), and auth.users
  // (where "deactivated" actually lives, as banned_until) isn't reachable
  // from this client the way public tables are. A still-subscribed but
  // deactivated employee getting one more push is an acceptable gap, not a
  // security issue -- they're already locked out of the app itself.
  let subsQuery = supabase
    .from("push_subscriptions")
    .select("id, user_id, endpoint, p256dh, auth, user_agent");
  if (notification.target_type === "users") {
    subsQuery = subsQuery.in("user_id", notification.target_user_ids ?? []);
  }
  const { data: subs, error: subsErr } = await subsQuery;

  if (subsErr) {
    await supabase.from("push_notifications").update({
      status: "failed",
      error_detail: subsErr.message,
      sent_at: new Date().toISOString(),
    }).eq("id", notification.id);
    return { id: notification.id, ok: false, error: subsErr.message };
  }

  let sent = 0, failed = 0;
  // One record per attempt, so "1 failed" can name the person, the device and
  // the reason. Collected here and written in a single insert below rather
  // than a round trip inside the send loop.
  const deliveries: Record<string, unknown>[] = [];
  for (const sub of subs ?? []) {
    // Counted as a failure the administrator can see, with the reason, and
    // left for them to remove from that person's devices: nothing is sent.
    if (!isPushService(sub.endpoint)) {
      failed++;
      let host = "an unreadable address";
      try { host = new URL(sub.endpoint).hostname; } catch { /* keep the fallback */ }
      deliveries.push({
        notification_id: notification.id,
        user_id: sub.user_id,
        device: deviceLabel(sub.user_agent),
        status: "failed",
        status_code: null,
        // The host goes last: the one-line summary further down is the text up
        // to the first full stop, and a hostname is full of them.
        error_detail: "This device is registered with a service this app does not send " +
          "push messages to. Nothing was sent to it -- remove the device from that " +
          "person's notifications. Host: " + host.slice(0, 120),
      });
      continue;
    }
    try {
      await webpush.sendNotification(
        { endpoint: sub.endpoint, keys: { p256dh: sub.p256dh, auth: sub.auth } },
        payloadFor(notification, sub.endpoint),
        pushOptions(notification.action, Date.now()),
      );
      sent++;
      deliveries.push({
        notification_id: notification.id,
        user_id: sub.user_id,
        device: deviceLabel(sub.user_agent),
        status: "delivered",
      });
    } catch (err: any) {
      failed++;
      // The push service itself is saying this subscription is dead -- kept
      // around, it would just fail exactly the same way on every future send.
      const code = err?.statusCode;
      const gone = code === 404 || code === 410;
      if (gone) {
        await supabase.from("push_subscriptions").delete().eq("id", sub.id);
      }
      deliveries.push({
        notification_id: notification.id,
        user_id: sub.user_id,
        device: deviceLabel(sub.user_agent),
        // A dead subscription is not the same event as a push service
        // refusing a live one, and the admin's next move differs: the first
        // resolves itself (the row is gone, that person re-enables on that
        // device), the second is a fault to look into.
        status: gone ? "expired" : "failed",
        status_code: typeof code === "number" ? code : null,
        error_detail: describePushError(err, gone),
      });
    }
  }
  if (deliveries.length) {
    // Never let bookkeeping fail a send that already happened.
    const { error: delErr } = await supabase.from("push_deliveries").insert(deliveries);
    if (delErr) console.error("push_deliveries insert failed", delErr.message);
  }

  // A subscriptionless target (nobody opted in yet) is not a failure of the
  // send itself -- there was simply nothing to deliver to.
  const status = failed > 0 && sent === 0 && (subs ?? []).length > 0 ? "failed" : "sent";
  // A one-line summary on the notification itself, so the row explains its own
  // badge before anyone opens the per-device breakdown. Distinct reasons are
  // listed rather than counted: five devices failing for one reason and five
  // failing for five different ones need different responses.
  let summary: string | null = null;
  if (failed > 0) {
    const reasons = [
      ...new Set(
        deliveries.filter((d) => d.status !== "delivered")
          .map((d) => String(d.error_detail ?? "").split(".")[0])
          .filter(Boolean),
      ),
    ];
    summary = `${failed} of ${(subs ?? []).length} device${(subs ?? []).length === 1 ? "" : "s"} ` +
      `did not receive this. ${reasons.join(". ")}.`;
  } else if ((subs ?? []).length === 0) {
    summary = "Nobody had notifications switched on, so this reached no one. " +
      "Each person enables them under Settings, on each device.";
  }
  await supabase.from("push_notifications").update({
    status,
    sent_at: new Date().toISOString(),
    recipient_count: sent,
    failure_count: failed,
    error_detail: summary,
  }).eq("id", notification.id);

  // One audit row per send, not per recipient: the count already says how
  // many, and a thousand identical rows for one broadcast would drown out
  // the log that exists to surface the unusual thing.
  // audit_log's actor_email/target_email are plain columns, resolved once at
  // write time (see log_entry_change()'s own trigger for entries) rather than
  // joined live by admin_audit_log() -- this function is the "trigger" for
  // push_notifications, so it has to do that resolution itself.
  const singleTargetId =
    notification.target_type === "users" && notification.target_user_ids?.length === 1
      ? notification.target_user_ids[0]
      : null;
  const emailLookupIds = [notification.created_by, singleTargetId].filter(Boolean);
  const emailByUserId: Record<string, string> = {};
  if (emailLookupIds.length) {
    const { data: emailRows } = await supabase
      .from("profiles")
      .select("id, email")
      .in("id", emailLookupIds);
    for (const row of emailRows ?? []) emailByUserId[row.id] = row.email;
  }

  await supabase.from("audit_log").insert({
    actor_id: notification.created_by,
    actor_email: notification.created_by ? emailByUserId[notification.created_by] ?? null : null,
    action: "notification_sent",
    table_name: "push_notifications",
    record_id: notification.id,
    target_user_id: singleTargetId,
    target_email: singleTargetId ? emailByUserId[singleTargetId] ?? null : null,
    new_values: {
      title: notification.title,
      target_type: notification.target_type,
      recipient_count: sent,
      failure_count: failed,
    },
  });

  return { id: notification.id, ok: sent > 0, sent, failed };
}
