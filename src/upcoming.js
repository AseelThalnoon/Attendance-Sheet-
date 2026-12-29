// What "Coming up" on the Overview lists (owner, 2026-12-27, in place of "In
// today", which showed everyone when their colleagues came and went): the
// next days off, the leave and trips already on the record, and Ramadan's
// shorter hours. Only the person's own record and schedule go into it.
//
// Nothing here touches the page; app.js's renderComingUp() draws it.
import { dateFromStr, dateToStr } from "./time.js";

// A period on the schedule is Ramadan when its name says so.
var RAMADAN_NAME = /ramad|رمضان/i;
// The two Saudi public holidays with a fixed Gregorian date. The others
// follow the moon, and those dates are the admin's to set: both Eids are
// taken from the end of the schedule's Ramadan and marked as expected until
// an admin marks the real days (Admin > Company-Wide Days). Eid al-Adha is
// 68 days after Eid al-Fitr, 69 in a few years (Umm al-Qura, to 2035).
var FIXED_DAYS = [
  { md: "02-22", title: "Founding Day" },
  { md: "09-23", title: "National Day" }
];
// How far an admin's own Eid days may sit from the expected one and still be
// the same Eid.
var EID_SLACK_DAYS = 6;
var EID_ADHA_AFTER = 68;

function addDays(s, n){ var d = dateFromStr(s); d.setDate(d.getDate() + n); return dateToStr(d); }
function daysBetween(a, b){ return Math.round((dateFromStr(b) - dateFromStr(a)) / 86400000); }
function fixedTitle(date){
  var f = FIXED_DAYS.find(function(x){ return x.md === date.slice(5); });
  return f ? f.title : "";
}
// A holiday is marked under a name typed, or filled in, in the admin's own
// language. These four are the app's words, so each person reads them in
// theirs; any other name stays as it was written.
var KNOWN_NAMES = {
  "founding day": "Founding Day", "يوم التأسيس": "Founding Day",
  "national day": "National Day", "اليوم الوطني": "National Day",
  "eid al-fitr": "Eid al-Fitr", "عيد الفطر": "Eid al-Fitr",
  "eid al-adha": "Eid al-Adha", "عيد الأضحى": "Eid al-Adha"
};
function holidayTitle(date, note){
  return fixedTitle(date) || KNOWN_NAMES[(note || "").trim().toLowerCase()] || "";
}

// Days of one kind that follow each other, the week's days off aside: leave
// on Thursday and Sunday is one stretch in a Sun-Thu week.
function spansOf(entries, workDays){
  var groups = {};
  entries.forEach(function(e){
    var k = e.type + "|" + (e.type === "holiday" ? (e.note || "").trim() || fixedTitle(e.date) : "");
    (groups[k] = groups[k] || []).push(e);
  });
  var out = [];
  Object.keys(groups).forEach(function(k){
    var cur = null;
    groups[k].sort(function(a, b){ return a.date < b.date ? -1 : 1; }).forEach(function(e){
      var joined = false;
      if(cur){
        var d = addDays(cur.to, 1);
        while(d < e.date && workDays.indexOf(dateFromStr(d).getDay()) === -1) d = addDays(d, 1);
        joined = d >= e.date;
      }
      if(joined){ cur.to = e.date; cur.days++; cur.dates.push(e.date); }
      else { cur = { type: e.type, from: e.date, to: e.date, days: 1, dates: [e.date], note: (e.note || "").trim() }; out.push(cur); }
    });
  });
  return out;
}

// The list, soonest first. Each item: kind ("entry", "day", "eid", "period"),
// from, to, title (the app's own words) or name (somebody's), and inDays, 0
// or less once it has begun.
function comingUp(entries, settings, today, limit){
  var workDays = settings.workDays || [];
  // A day with a clock-in is a day being worked, not one coming up. The
  // sixty days back are for a stretch that is already running.
  var since = addDays(today, -60);
  var items = spansOf(entries.filter(function(e){
    return e.date >= since && e.type && e.type !== "regular" && !e.clockIn;
  }), workDays).map(function(s){
    var item = { kind: "entry", type: s.type, from: s.from, to: s.to, days: s.days };
    if(s.type === "holiday"){
      item.title = holidayTitle(s.from, s.note);
      if(!item.title && s.note) item.name = s.note;
    }
    return item;
  });
  var holidays = items.filter(function(i){ return i.type === "holiday"; });
  var marked = function(from, to){ return holidays.some(function(h){ return h.from <= to && h.to >= from; }); };

  // The next of each fixed day, unless the record already has it.
  FIXED_DAYS.forEach(function(f){
    var date = today.slice(0, 4) + "-" + f.md;
    if(date < today) date = (Number(today.slice(0, 4)) + 1) + "-" + f.md;
    if(!marked(date, date)) items.push({ kind: "day", type: "holiday", from: date, to: date, days: 1, title: f.title });
  });

  (settings.periods || []).forEach(function(p){
    if(!p.start || !p.end) return;
    var ramadan = RAMADAN_NAME.test(p.name || "");
    items.push({ kind: "period", from: p.start, to: p.end, title: ramadan ? "Ramadan" : "", name: ramadan ? "" : p.name,
      standardIn: p.standardIn, standardOut: p.standardOut });
    if(ramadan){
      [["Eid al-Fitr", 1], ["Eid al-Adha", 1 + EID_ADHA_AFTER]].forEach(function(e){
        var eid = addDays(p.end, e[1]);
        if(!marked(addDays(eid, -EID_SLACK_DAYS), addDays(eid, EID_SLACK_DAYS)))
          items.push({ kind: "eid", type: "holiday", from: eid, to: eid, days: 1, title: e[0] });
      });
    }
  });

  var horizon = addDays(today, 365);
  return items.filter(function(i){ return i.to >= today && i.from <= horizon; })
    .map(function(i){ i.inDays = daysBetween(today, i.from); return i; })
    .sort(function(a, b){ return a.from < b.from ? -1 : a.from > b.from ? 1 : 0; })
    .slice(0, limit || 6);
}

export { comingUp, spansOf, holidayTitle, RAMADAN_NAME };
