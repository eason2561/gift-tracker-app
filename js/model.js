// Pure logic for the gift dashboard: which occasions fall in the window, which sheet rows belong
// to each, Keep ideas and last year's gifts. No DOM and no network, so tests/model.test.mjs can
// run it under node.

const DAY = 86400000;
const pad = (n) => String(n).padStart(2, "0");
export const iso = (d) => `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
const midnight = (d) => new Date(d.getFullYear(), d.getMonth(), d.getDate());

// "12-25" → that day in the year; "may-2-sun" → 2nd Sunday of May; "jun-3-sun" → 3rd Sunday of June.
const MONTHS = ["jan", "feb", "mar", "apr", "may", "jun", "jul", "aug", "sep", "oct", "nov", "dec"];
export function dateFor(rule, year) {
  let m = /^(\d{2})-(\d{2})$/.exec(rule);
  if (m) {
    const d = new Date(year, +m[1] - 1, +m[2]);
    return d.getMonth() === +m[1] - 1 ? d : new Date(year, 2, 1); // Feb 29 → Mar 1 in other years
  }
  m = /^([a-z]{3})-(\d)-sun$/.exec(rule);
  if (m) {
    const first = new Date(year, MONTHS.indexOf(m[1]), 1);
    return new Date(year, first.getMonth(), 1 + ((7 - first.getDay()) % 7) + (+m[2] - 1) * 7);
  }
  return null;
}

// The next date on or after today for a yearly rule.
function next(rule, today) {
  const y = today.getFullYear();
  const d = dateFor(rule, y);
  return d && d < today ? dateFor(rule, y + 1) : d;
}

export const norm = (s) => String(s ?? "").toLowerCase().replace(/[’']s\b/g, "").replace(/[^a-z0-9]+/g, " ").trim();

// Does a sheet row's Occasion name this kind of occasion? "Birthday", "Sam's birthday",
// "13th birthday" all count as Birthday.
export function sameOccasion(rowOccasion, kind) {
  const r = norm(rowOccasion), k = norm(kind);
  return r === k || (k === "birthday" && /\bbirthday\b/.test(r)) || r.includes(k);
}
const samePerson = (a, b) => norm(a) === norm(b);

// Occasions from today to today + days, soonest first.
// context: { people: [{ short, birthday: "MM-DD" }], fixed: [{ name, rule, for: [short] }] }
export function occasionsAhead(context, today = new Date(), days = 90) {
  const t = midnight(today), end = new Date(t.getTime() + days * DAY);
  const out = [];
  for (const p of context.people || []) {
    if (!/^\d{2}-\d{2}$/.test(p.birthday || "")) continue;
    const date = next(p.birthday, t);
    out.push({ key: `birthday:${p.short}`, title: `${p.short}'s birthday`, kind: "Birthday", for: [p.short], date });
  }
  for (const f of context.fixed || []) {
    const date = next(f.rule, t);
    if (date) out.push({ key: `fixed:${f.name}`, title: f.name, kind: f.name, for: f.for || [], group: (f.for || []).length > 1, date });
  }
  return out
    .filter((o) => o.date && o.date <= end)
    .map((o) => ({ ...o, year: o.date.getFullYear(), days: Math.round((o.date - t) / DAY) }))
    .sort((a, b) => a.date - b.date || a.title.localeCompare(b.title));
}

// Sheet rows for an occasion: same year and kind, and (for one person's occasion) for that person.
export function rowsFor(occ, gifts) {
  return (gifts || []).filter((g) => String(g.year) === String(occ.year) && sameOccasion(g.occasion, occ.kind) &&
    (occ.group || occ.for.some((p) => samePerson(p, g.for))));
}

export function counts(rows) {
  return {
    toOrder: rows.filter((g) => !g.ordered).length,
    toArrive: rows.filter((g) => g.ordered && !g.arrived).length,
    toWrap: rows.filter((g) => !g.wrapped && !g.given).length,
    given: rows.filter((g) => g.given).length,
  };
}

// Rows grouped by recipient, in the order people first appear. "in" = arrived.
export function byPerson(rows) {
  const map = new Map();
  for (const g of rows) {
    const k = g.for || "(no one)";
    if (!map.has(k)) map.set(k, []);
    map.get(k).push(g);
  }
  return [...map].map(([person, list]) => ({ person, rows: list, arrived: list.filter((g) => g.arrived).length }));
}

// Keep note "Gift Ideas": top-level "- [ ] Name" sections, indented "- [ ] idea" items. A ticked
// idea was bought (it has moved to the sheet), so only unticked ones are ideas.
export function parseIdeas(markdown) {
  const body = String(markdown || "").replace(/^---\n[\s\S]*?\n---\n/, "");
  const sections = [];
  let cur = null;
  for (const line of body.split("\n")) {
    let m = /^- \[[ xX]\] (.+)$/.exec(line);
    if (m) { cur = { name: m[1].trim(), ideas: [] }; sections.push(cur); continue; }
    m = /^\s+- \[( |x|X)\] (.*)$/.exec(line);
    if (m && cur && m[1] === " ") {
      const text = m[2].replace(/https?:\/\/\S+/g, "").replace(/\s+[-—–]\s*$/, "").replace(/\s+/g, " ").trim();
      if (text) cur.ideas.push(text);
    }
  }
  return sections;
}

export function ideasFor(person, sections, n = 3) {
  const p = norm(person);
  const s = sections.find((x) => norm(x.name) === p) || sections.find((x) => norm(x.name).split(" ")[0] === p);
  return s ? s.ideas.slice(0, n) : [];
}

// What the person got for this kind of occasion the year before: the sheet first, else the
// Wiki's gift log (context.history, written by tools/export.py).
export function lastYear(person, occ, gifts, history) {
  const y = String(occ.year - 1);
  const pick = (list) => (list || []).filter((g) => String(g.year) === y && sameOccasion(g.occasion, occ.kind) && samePerson(g.for, person)).map((g) => g.gift);
  const fromSheet = pick(gifts);
  return fromSheet.length ? fromSheet : pick(history);
}

// A link straight to the gift's row in the sheet.
export function rowLink(sheet, row) {
  if (!sheet?.spreadsheetId || !row?.row) return "";
  const gid = sheet.gid?.[row.tab || "Gifts"] ?? sheet.gid?.Gifts ?? 0;
  return `https://docs.google.com/spreadsheets/d/${sheet.spreadsheetId}/edit#gid=${gid}&range=A${row.row}:L${row.row}`;
}

// The whole sheet. The id comes from the private data, never from this published code.
export function sheetLink(sheet) {
  return sheet?.spreadsheetId ? `https://docs.google.com/spreadsheets/d/${sheet.spreadsheetId}/edit` : "";
}

// Everything the page shows, in one object.
export function dashboard({ sheet, context, keepNote }, today = new Date(), days = 90) {
  const gifts = sheet?.gifts || [];
  const sections = parseIdeas(keepNote);
  const occs = occasionsAhead(context || {}, today, days);
  return occs.map((occ, i) => {
    const rows = rowsFor(occ, gifts);
    const base = { ...occ, dateIso: iso(occ.date), rows, full: i === 0 };
    if (i === 0) return { ...base, counts: counts(rows), people: byPerson(rows) };
    const people = occ.group ? [] : occ.for.map((p) => ({ person: p, ideas: ideasFor(p, sections), last: lastYear(p, occ, gifts, context?.history) }));
    return { ...base, people };
  });
}

// Taps in the app are saved to data/marks.json and wait there until the sheet's Apps Script
// copies them into the sheet. Each mark names its tab ("Gifts 2026"), row, gift and person, so a
// row that moved is skipped rather than ticking the wrong gift.
export const FIELDS = ["ordered", "arrived", "wrapped", "given"];
const sameGift = (m, g) => (m.tab ?? g.tab) === g.tab && m.row === g.row && m.gift === g.gift && (m.for || "") === (g.for || "");

// The sheet as the app should show it: each waiting mark over the sheet's value, flagged pending.
export function applyMarks(sheet, marks = []) {
  const live = marks.filter((m) => FIELDS.includes(m.field));
  const gifts = (sheet?.gifts || []).map((g) => {
    const mine = live.filter((m) => sameGift(m, g) && g[m.field] !== m.value);
    if (!mine.length) return g;
    const out = { ...g, pending: {} };
    for (const m of mine) { out[m.field] = m.value; out.pending[m.field] = true; }
    return out;
  });
  return { ...sheet, gifts };
}

// Add or replace the mark for one box; tapping back to the sheet's own value just cancels it.
export function withMark(marks, mark, sheetValue) {
  const rest = (marks || []).filter((m) => !(sameGift(m, mark) && m.field === mark.field));
  return mark.value === sheetValue ? rest : [...rest, mark];
}
