// The days a whole team shares, for Admin > Company-Wide Days (2026-12-29):
// what is marked for everyone, what a Saudi year still has to come, and who
// is missing from a day because they joined after it was marked.
//
// Marking a day writes one entry per person, so nothing in the database says
// "this was for everyone". It is worked out here: a day more than half the
// team holds as the same kind. Below that it is people's own days -- in 2026
// two people typed the holidays in for themselves, and the page listed those
// as if they had been marked.
//
// Nothing here touches the page; app.js's loadCompanyDays() draws it.
import { comingUp, spansOf, holidayTitle } from "./upcoming.js";

// What Mark as offers.
var COMPANY_TYPES = ["holiday", "leave", "training", "other"];

function commonest(notes){
  var n = {};
  notes.forEach(function(x){ n[x] = (n[x] || 0) + 1; });
  // A tie goes to a name over none.
  return Object.keys(n).sort(function(a, b){ return n[b] - n[a] || (b ? 1 : 0) - (a ? 1 : 0); })[0] || "";
}

// `rows` are entries (user_id, date, type, note), `people` the ids of the
// active accounts, `settings` the team's schedule. Returns what is ahead,
// soonest first -- marked days (kind "entry") among the ones nobody has
// marked yet ("day", a fixed date; "eid", an expected one) -- the marked days
// already gone, latest first, and every date marked as a public holiday.
function companyDays(rows, people, settings, today){
  var team = {}, held = {};
  people.forEach(function(id){ team[id] = true; });
  rows.forEach(function(r){
    if(!team[r.user_id] || COMPANY_TYPES.indexOf(r.type) === -1) return;
    var k = r.date + "|" + r.type;
    (held[k] = held[k] || {})[r.user_id] = (r.note || "").trim();
  });

  var byName = {}, holidays = [];
  Object.keys(held).sort().forEach(function(k){
    var who = Object.keys(held[k]), type = k.slice(11);
    // Somebody alone in a team marks holidays for everyone and takes leave
    // for themselves.
    if(who.length * 2 <= people.length || (people.length === 1 && type !== "holiday")) return;
    var day = { date: k.slice(0, 10), type: type, clockIn: "",
      note: commonest(who.map(function(id){ return held[k][id]; })) };
    if(type === "holiday") holidays.push(day);
    var g = type + "|" + day.note;
    (byName[g] = byName[g] || []).push(day);
  });

  var marked = [];
  Object.keys(byName).forEach(function(g){
    spansOf(byName[g], settings.workDays || []).forEach(function(s){
      var title = s.type === "holiday" ? holidayTitle(s.from, s.note) : "";
      marked.push({ kind: "entry", type: s.type, from: s.from, to: s.to, dates: s.dates, note: s.note,
        title: title, name: title ? "" : s.note,
        missing: people.filter(function(id){ return s.dates.some(function(d){ return !(id in held[d + "|" + s.type]); }); }) });
    });
  });
  var open = comingUp(holidays, settings, today, 99).filter(function(i){ return i.kind === "day" || i.kind === "eid"; })
    .map(function(i){ return { kind: i.kind, type: "holiday", from: i.from, to: i.to, dates: [i.from], title: i.title, name: "", missing: [], inDays: i.inDays }; });

  var byFrom = function(a, b){ return a.from < b.from ? -1 : a.from > b.from ? 1 : 0; };
  return {
    ahead: marked.filter(function(i){ return i.to >= today; }).concat(open).sort(byFrom),
    earlier: marked.filter(function(i){ return i.to < today; }).sort(byFrom).reverse(),
    holidays: holidays.map(function(d){ return d.date; })
  };
}

export { companyDays, COMPANY_TYPES };
