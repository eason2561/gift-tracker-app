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
// 'Susan Marsh ("Cheeky")' → "Susan Marsh": the name as the sheet writes it.
export const plainName = (name) => String(name || "").replace(/\s*\(.*?\)/g, "").trim();

// Every yearly occasion, with the names a sheet row may use for its person (short and full).
// context: { people: [{ short, name, birthday: "MM-DD" }], fixed: [{ name, rule, for: [short] }] }
function yearly(context) {
  const out = [];
  for (const p of context.people || []) {
    if (!/^\d{2}-\d{2}$/.test(p.birthday || "")) continue;
    out.push({ key: `birthday:${p.short}`, title: `${p.short}'s birthday`, kind: "Birthday", for: [p.short],
      names: [p.short, plainName(p.name)].filter(Boolean), rule: p.birthday });
  }
  for (const f of context.fixed || []) {
    const who = f.for || [];
    out.push({ key: `fixed:${f.name}`, title: f.name, kind: f.name, for: who, names: who, group: who.length > 1, rule: f.rule });
  }
  return out;
}

// Occasions from today to today + days, soonest first. With back > 0, also those up to that many
// days ago (past: true, negative days), which come first.
export function occasionsAhead(context, today = new Date(), days = 90, back = 0) {
  const t = midnight(today), out = [];
  const gap = (d) => Math.round((d - t) / DAY);
  for (const o of yearly(context)) {
    const ahead = next(o.rule, t);
    if (!ahead) continue;
    if (gap(ahead) <= days) out.push({ ...o, date: ahead });
    const before = [0, 1].map((n) => dateFor(o.rule, t.getFullYear() - n)).find((d) => d < t);
    if (back && before && -gap(before) <= back) out.push({ ...o, date: before, past: true });
  }
  return out.map((o) => ({ ...o, year: o.date.getFullYear(), days: gap(o.date) }))
    .sort((a, b) => a.date - b.date || a.title.localeCompare(b.title));
}

const isFor = (occ, name) => occ.group || (occ.names || occ.for).some((p) => samePerson(p, name));

// A row with a person but no gift says that person still needs one. It is dropped once the person
// has a gift for the same occasion.
const dropFilled = (rows) => rows.filter((g) => g.gift || !rows.some((x) => x.gift && samePerson(x.for, g.for)));

// Sheet rows for an occasion: same year and kind, and (for one person's occasion) for that person.
export function rowsFor(occ, gifts) {
  return dropFilled((gifts || []).filter((g) => String(g.year) === String(occ.year) && sameOccasion(g.occasion, occ.kind) && isFor(occ, g.for)));
}

// Gifts whose occasion has no date here (a thank-you, a birthday of someone not in the context),
// one group per occasion and year, kept until everything in it is given.
export function undated(context, gifts) {
  const known = yearly(context), map = new Map();
  for (const g of gifts || []) {
    if (known.some((o) => sameOccasion(g.occasion, o.kind) && isFor(o, g.for))) continue;
    const birthday = sameOccasion(g.occasion, "Birthday");
    const title = birthday && g.for ? `${g.for}'s birthday` : g.occasion || "No occasion";
    const key = `other:${norm(title)}:${g.year}`;
    if (!map.has(key)) map.set(key, { key, title, kind: g.occasion, for: [], year: g.year, undated: true, rows: [] });
    map.get(key).rows.push(g);
  }
  return [...map.values()].map((o) => ({ ...o, rows: dropFilled(o.rows) })).filter((o) => o.rows.some((g) => !g.given));
}

export function counts(rows) {
  return {
    toOrder: rows.filter(FILTERS.toOrder).length,
    toArrive: rows.filter(FILTERS.toArrive).length,
    toWrap: rows.filter(FILTERS.toWrap).length,
    given: rows.filter((g) => g.given).length,
  };
}

// What each tile counts, and shows when tapped.
export const FILTERS = {
  toOrder: (g) => !g.ordered,
  toArrive: (g) => g.ordered && !g.arrived,
  toWrap: (g) => Boolean(g.gift) && !g.wrapped && !g.given,
  given: (g) => g.given,
};

// Money spent on some rows, and how many gifts have no cost yet.
export function spent(rows) {
  const real = rows.filter((g) => g.gift);
  const cost = (g) => { const t = String(g.cost ?? "").replace(/[$,\s]/g, ""); return t === "" || isNaN(t) ? null : Number(t); };
  return { total: real.reduce((n, g) => n + (cost(g) || 0), 0), missing: real.filter((g) => cost(g) === null).length };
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
// idea was bought. "line" is the item exactly as in the note, so it can be found and removed.
export function parseIdeas(markdown) {
  const body = String(markdown || "").replace(/^---\n[\s\S]*?\n---\n/, "");
  const sections = [];
  let cur = null;
  for (const line of body.split("\n")) {
    let m = /^- \[[ xX]\] (.+)$/.exec(line);
    if (m) { cur = { name: m[1].trim(), ideas: [] }; sections.push(cur); continue; }
    m = /^\s+- \[( |x|X)\] (.*)$/.exec(line);
    if (!m || !cur) continue;
    const url = (/https?:\/\/\S+/.exec(m[2]) || [""])[0];
    const text = m[2].replace(/https?:\/\/\S+/g, "").replace(/\s+[-—–]\s*$/, "").replace(/\s+/g, " ").trim();
    if (text || url) cur.ideas.push({ text, url, line, ticked: m[1] !== " " });
  }
  return sections;
}

export function ideasFor(person, sections, n = 3) {
  const p = norm(person);
  const s = sections.find((x) => norm(x.name) === p) || sections.find((x) => norm(x.name).split(" ")[0] === p);
  return s ? s.ideas.filter((i) => !i.ticked && i.text).slice(0, n) : [];
}

// An idea as the start of a gift row: the name without its price or "(Christmas 2026)", the price
// it had then (a hint only, never saved as the cost), and its link.
export function giftFromIdea(idea) {
  const price = (/\$(\d[\d,]*(?:\.\d\d)?)/.exec(idea.text) || [])[1] || "";
  const gift = idea.text.replace(/\s*\((?:Christmas|Birthday|Anniversary|Mother's Day)[^)]*\)+/gi, "")
    .replace(/,?\s*(?:about\s+)?\$\d.*$/i, "").replace(/[\s,;:—–-]+$/, "").trim();
  return { gift, price: price.replace(/,/g, ""), url: idea.url };
}

// The note without one idea, its "updated" time set. Unchanged text means the idea wasn't there.
export function removeIdea(markdown, line, now = new Date()) {
  const lines = String(markdown).split("\n"), i = lines.indexOf(line);
  if (i < 0) return markdown;
  lines.splice(i, 1);
  return lines.join("\n").replace(/^updated: .*$/m, `updated: ${now.toISOString().replace(/\.\d+Z$/, "Z")}`);
}

// What Android's share sheet sends (title, text, url), as the start of a gift row.
export function fromShare(params) {
  const title = (params.get("title") || "").trim(), text = (params.get("text") || "").trim(), given = (params.get("url") || "").trim();
  if (!title && !text && !given) return null;
  const link = /https?:\/\/\S+/;
  const url = given || (link.exec(text) || link.exec(title) || [""])[0];
  const clean = (t) => t.replace(/https?:\/\/\S+/g, "").replace(/I think you might like this product\.?|Please check it out!?|Check (?:this|it) out[!:]?/gi, "")
    .replace(/^\s*Amazon\.com\s*:\s*/i, "").replace(/\s+/g, " ").trim();
  return { gift: clean(text) || clean(title), url };
}

// The year a new gift belongs to: an occasion up to 30 days ago is still that one, else the next.
export function yearFor(kind, person, context, today = new Date()) {
  const o = yearly(context || {}).find((x) => sameOccasion(kind, x.kind) && isFor(x, person)) ||
    yearly(context || {}).find((x) => x.kind !== "Birthday" && sameOccasion(kind, x.kind));
  if (!o) return today.getFullYear();
  const t = midnight(today), before = [0, 1].map((n) => dateFor(o.rule, t.getFullYear() - n)).find((d) => d <= t);
  return before && t - before <= 30 * DAY ? before.getFullYear() : next(o.rule, t).getFullYear();
}

// What the person got for this kind of occasion the year before: the sheet first, else the
// Wiki's gift log (context.history, written by tools/export.py).
export function lastYear(person, occ, gifts, history) {
  const y = String(occ.year - 1), names = [person, ...(occ.names || [])];
  const pick = (list) => (list || []).filter((g) => g.gift && String(g.year) === y && sameOccasion(g.occasion, occ.kind) &&
    names.some((n) => samePerson(g.for, n))).map((g) => g.gift);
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

// Everything the home page shows, in order: occasions just past with something still to give (14
// days), those ahead, with the undated ones after the closest occasion that has gifts.
export function dashboard({ sheet, context, keepNote }, today = new Date(), days = 90) {
  const gifts = sheet?.gifts || [], sections = parseIdeas(keepNote);
  const card = (occ, rows) => ({ ...occ, dateIso: occ.date ? iso(occ.date) : "", rows, counts: counts(rows), people: byPerson(rows),
    ideas: occ.group || occ.past || occ.undated ? [] : occ.for.map((p) => ({ person: p, ideas: ideasFor(p, sections), last: lastYear(p, occ, gifts, context?.history) })) });
  const dated = occasionsAhead(context || {}, today, days, 14).map((o) => card(o, rowsFor(o, gifts)))
    .filter((o) => !o.past || o.rows.some((g) => g.gift && !g.given));
  const other = undated(context || {}, gifts).map((o) => card(o, o.rows));
  const at = dated.findIndex((o) => !o.past && o.rows.length);
  const split = at >= 0 ? at + 1 : dated.filter((o) => o.past).length;
  return [...dated.slice(0, split), ...other, ...dated.slice(split)];
}

// Taps wait in data/marks.json until the sheet's Apps Script copies them into the sheet. Each mark
// names its tab ("Gifts 2026"), row, gift and person, so a row that moved is skipped rather than
// ticking the wrong gift. "thanked" marks belong to a Received tab.
export const FIELDS = ["ordered", "arrived", "wrapped", "given"];
const ALL_FIELDS = [...FIELDS, "from", "thanked"];   // "from" holds a name, the rest true or false
const sameGift = (m, g) => (m.tab ?? g.tab) === g.tab && m.row === g.row && m.gift === g.gift && (m.for || "") === (g.for || "");
const sameBox = (a, b) => a.field === b.field && sameGift(a, b);

// The sheet's script copies From changes since version 3. An older one would drop them, so until
// then they stay on this device.
export const FROM_SCRIPT = 3;
export const canSend = (mark, sheet) => mark.field !== "from" || sheet?.script >= FROM_SCRIPT;

// The choices in a From list: the usual ones, then any other giver in the sheet, each once ("Dave &
// Joy" is "Dave and Joy"). The current value is always there, spelled as it is.
const USUAL = ["Dave and Joy", "Santa", "Dave", "Joy", "Sam", "Lily", "Luke"];
export function givers(gifts, current = "") {
  const key = (s) => norm(String(s).replace(/&/g, " and ")), out = current ? [current] : [];
  for (const n of [...USUAL, ...(gifts || []).map((g) => g.from)]) if (n && !out.some((x) => key(x) === key(n))) out.push(n);
  const at = (n) => { const i = USUAL.findIndex((u) => key(u) === key(n)); return i < 0 ? USUAL.length : i; };
  return out.sort((a, b) => at(a) - at(b) || a.localeCompare(b));
}

// Ticking a box also ticks the ones that must be true first.
export const implied = (field) => ({ arrived: ["ordered"], wrapped: ["ordered", "arrived"], given: ["ordered", "arrived"] })[field] || [];

// The sheet as the app should show it: each waiting mark over the sheet's value, flagged pending.
export function applyMarks(sheet, marks = []) {
  const over = (list, kind) => (list || []).map((g) => {
    const mine = marks.filter((m) => ALL_FIELDS.includes(m.field) && (m.field === "thanked") === (kind === "received") && sameGift(m, g) && g[m.field] !== m.value);
    if (!mine.length) return g;
    const out = { ...g, pending: {} };
    for (const m of mine) { out[m.field] = m.value; out.pending[m.field] = true; }
    return out;
  });
  return { ...sheet, gifts: over(sheet?.gifts, "gifts"), received: over(sheet?.received, "received") };
}

// Add or replace the mark for one box. It is kept even when it equals the sheet copy on screen:
// that copy may be old, and the script may already have written the earlier tap.
export const withMark = (marks, mark) => [...(marks || []).filter((m) => !sameBox(m, mark)), mark];

// This device's own taps, over whatever is waiting on GitHub.
export const mergeMarks = (server, local) => (local || []).reduce(withMark, server || []);

const MIN = 60000;
const time = (s) => new Date(s || 0).getTime() || 0;

// This device's taps still worth showing: not sent yet, still waiting on GitHub, or taken by the
// script but not yet in the copy of the sheet we loaded.
export function liveMarks(local, { sheet, marks = [], skipped = [] }) {
  return (local || []).filter((m) => {
    if (!m.sent || marks.some((x) => sameBox(x, m) && x.at === m.at)) return true;
    if (skipped.some((x) => x.at === m.at && x.field === m.field && x.gift === m.gift)) return false;
    const row = [...(sheet?.gifts || []), ...(sheet?.received || [])].find((g) => m.field in g && sameGift(m, g));
    return Boolean(row) && row[m.field] !== m.value && time(sheet.updated) < time(m.at) + 3 * MIN;
  });
}

// New rows wait in data/adds.json: { adds: [...], done: [{ id, at }] }. All that the sheet we
// loaded doesn't have yet, from this device and others. (The sheet's time is in whole seconds.)
export function liveAdds(local, { sheet, adds = [], done = [] }) {
  const all = [...adds, ...(local || []).filter((a) => !adds.some((x) => x.id === a.id))];
  return all.filter((a) => { const d = done.find((x) => x.id === a.id); return !d || (!d.error && time(sheet?.updated) + 999 < time(d.at)); });
}

// The sheet with the waiting rows in it (adding: true, no row number, so no boxes to tap).
export function withAdds(sheet, adds) {
  const rows = (kind) => adds.filter((a) => a.kind === kind && !a.error).map((a) => ({ ...a, year: String(a.year), adding: true }));
  return { ...sheet, gifts: [...(sheet?.gifts || []), ...rows("gift")], received: [...(sheet?.received || []), ...rows("received")] };
}
