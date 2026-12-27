// A year of annual leave: what a person had, what they used, and what they may
// take into the next year.
//
// The policy (owner, 2026-12-27): up to LEAVE_CARRY_MAX unused days move to
// the following year, once an admin says so (Admin > Leave Carry-Over). They
// are kept as settings.leaveCarry, {"2027": 5}, and only an admin can write
// it: user_settings' policies refuse anyone else, and set_my_schedule(), the
// door people have to their own times, touches four other keys.
//
// Carried days are used first and belong to their year alone, so they expire
// with it: what is left of them on 31 December is not carried a second time.
import { LEAVE_CARRY_MAX } from "./constants.js";

function leaveYear(entries, settings, year, isWorkday){
  var y = String(year), used = 0;
  entries.forEach(function(e){
    // Only scheduled workdays use up leave. "Mark for Everyone" writes every
    // calendar day in its range, so a Sun-Sat block used to cost a five-day
    // week seven days.
    if(e.date.slice(0, 4) !== y || !isWorkday(e.date)) return;
    if(e.type === "leave") used += 1;
    else if(e.type === "halfleave") used += 0.5;
  });
  var carried = (settings.leaveCarry && settings.leaveCarry[y]) || 0;
  var total = settings.annualLeaveDays + carried;
  var ownLeft = settings.annualLeaveDays - Math.max(0, used - carried);
  return {
    used: used, carried: carried, total: total, left: total - used,
    canCarry: Math.max(0, Math.min(LEAVE_CARRY_MAX, Math.floor(ownLeft * 2) / 2))
  };
}

export { leaveYear };
