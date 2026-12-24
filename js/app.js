// Gift dashboard: the next 90 days of occasions, each with its gifts (Ordered / Arrived / Wrapped /
// Given), Keep ideas and last year's gifts; a form to add gifts given and received; all the ideas.
import { dashboard, rowLink, sheetLink, applyMarks, withMark, mergeMarks, liveMarks, liveAdds, withAdds, implied, spent, parseIdeas,
  giftFromIdea, removeIdea, fromShare, yearFor, plainName, sameOccasion, occasionsAhead, norm, canSend, givers, FIELDS, FILTERS } from "./model.js?v=2026.12.24-1";
import { fetchAll, cached, hasToken, saveJson, saveFile, saveCache, loadLocal, saveLocal, SOURCES } from "./github.js?v=2026.12.24-1";
import { loadShared, saveShared, syncExpiry, expiryBanner, escapeHtml as h, TOKEN_HELP } from "./shared-auth.js?v=2026.12.24-1";

export const APP_VERSION = "2026.12.24-1";
const DAYS = 90;
const CORE = ["Dave", "Joy", "Sam", "Lily", "Luke"];
const $ = (id) => document.getElementById(id);
const view = $("view"), status = $("status"), sheetBtn = $("sheet");
let data = cached();
let local = loadLocal();          // this device's changes, until the sheet has them
let error = "", loading = false;
const filters = new Map();        // occasion key → { name, ids }: the rows a tapped tile shows
let form = null;                  // the add form's values while it is open
let saved = "";                   // "Added: ..." above the form

const fmtDate = (d) => d.toLocaleDateString("en-US", { weekday: "short", month: "short", day: "numeric" });
const fmtTime = (s) => {
  const d = new Date(s);
  return isNaN(d) ? "" : d.toLocaleString("en-US", { month: "short", day: "numeric", hour: "numeric", minute: "2-digit" });
};
const plural = (n, one, many = `${one}s`) => `${n} ${n === 1 ? one : many}`;
const money = (n) => "$" + Math.round(n).toLocaleString("en-US");
const recent = (s) => Date.now() - new Date(s) < 7 * 86400000;
const pill = (n) => `<span class="days ${n < 0 ? "calm" : n <= 14 ? "red" : "amb"}">${n < 0 ? `${plural(-n, "day")} ago` : n === 0 ? "today" : plural(n, "day")}</span>`;
const ELSE = "+else";             // the From list's "Someone else"
const LABELS = { ordered: "Ordered", arrived: "Arrived", wrapped: "Wrapped", given: "Given", thanked: "Thank-you sent" };

// The sheet with every waiting change on it, from this device and others.
function shown() {
  const sheet = applyMarks(data.sheet, mergeMarks(data.marks, local.marks));
  return withAdds(sheet, liveAdds(local.adds, data));
}
const waiting = () => mergeMarks(data?.marks, local.marks).length + (data ? liveAdds(local.adds, data).length : 0) + local.ideas.length;
const toSend = () => local.marks.filter((m) => !m.sent && canSend(m, data?.sheet));
const held = () => local.marks.filter((m) => !m.sent && !canSend(m, data?.sheet)).length;   // From changes the sheet's script can't take yet
const unsent = () => toSend().length + local.adds.filter((x) => !x.sent).length + local.ideas.length;

// ---- Saving: changes gather for a moment, then go to GitHub in one commit per file. ----
let timer = 0, flushing = null;
const strip = ({ sent, ...x }) => x;
function changed(delay = 1200) {
  saveLocal(local);
  clearTimeout(timer);
  timer = setTimeout(flush, delay);
}
function flush() {
  clearTimeout(timer);
  flushing ??= doFlush().finally(() => {
    flushing = null;
    if (!error && hasToken() && unsent()) changed();
    else watch();
  });
  return flushing;
}
async function doFlush() {
  if (!hasToken() || !unsent()) return;
  try {
    const marks = toSend(), adds = local.adds.filter((a) => !a.sent);
    if (marks.length) {
      const m = marks[0];
      const label = marks.length === 1 ? `${m.gift} (${m.for}, row ${m.row}) ${m.field === "from" ? `from ${m.value || "(blank)"}` : `${m.value ? "" : "not "}${m.field}`}` : `${marks.length} ${marks.some((x) => x.field === "from") ? "changes" : "boxes tapped"}`;
      const file = await saveJson(SOURCES.marks, (j) => ({ ...j, marks: mergeMarks(j.marks, marks.map(strip)), skipped: j.skipped || [] }), `Gift app: ${label}`);
      for (const x of marks) x.sent = true;
      if (data) { data.marks = file.marks; data.skipped = file.skipped; }
    }
    if (adds.length) {
      const label = adds.length === 1 ? `${adds[0].gift} (${adds[0].for}) ${adds[0].kind === "gift" ? "added" : "received"}` : `${adds.length} gifts added`;
      const file = await saveJson(SOURCES.adds, (j) => {
        const have = new Set([...(j.adds || []), ...(j.done || [])].map((a) => a.id));
        return { ...j, adds: [...(j.adds || []), ...adds.filter((a) => !have.has(a.id)).map(strip)], done: j.done || [] };
      }, `Gift app: ${label}`);
      for (const x of adds) x.sent = true;
      if (data) { data.adds = file.adds; data.done = file.done; }
    }
    // A bought idea leaves the Keep note only once its gift is saved.
    for (const line of [...local.ideas]) {
      const text = await saveFile(SOURCES.keepNote, (t) => removeIdea(t, line), "Update note: Gift Ideas (bought, now in the Gift Tracker)");
      local.ideas = local.ideas.filter((x) => x !== line);
      if (data) data.keepNote = text;
    }
    error = "";
  } catch (e) {
    error = `${plural(unsent(), "change")} not saved yet: ${e.message} Kept on this device; Refresh tries again.`;
  }
  saveLocal(local);
  if (data) saveCache(data);
  redraw();
}

// While the sheet's script has something of ours to copy, look again every 20 seconds (5 minutes at most).
let looks = 0, watching = 0;
function watch(again = false) {
  clearTimeout(watching);
  if (!again) looks = 0;
  if (error || !waiting() || document.hidden || looks++ >= 15) return;
  watching = setTimeout(async () => { await load(true); watch(true); }, 20000);
}

// ---- Home ----
// A tappable box. Dashed ring: tapped here, not in the sheet yet.
const box = (g, field) => {
  const on = Boolean(g[field]), wait = Boolean(g.pending?.[field]);
  return `<button type="button" class="dot${on ? " on" : ""}${wait ? " pending" : ""}" data-tab="${h(g.tab || "")}" data-row="${g.row}" data-field="${field}"
    aria-pressed="${on}" aria-label="${h(g.gift)}, ${LABELS[field]}: ${on ? "yes" : "no"}${wait ? " (saving to the sheet)" : ""}">${on ? "&#10003;" : ""}</button>`;
};
// Who a gift is from, changed in place.
const fromOptions = (gifts, current) => `<option value=""${current ? "" : " selected"}>choose…</option>` +
  givers(gifts, current).map((n) => `<option value="${h(n)}"${n === current ? " selected" : ""}>${h(n)}</option>`).join("") + `<option value="${ELSE}">Someone else…</option>`;
const fromPick = (g, gifts) => `<label class="from${g.from ? "" : " unset"}${"from" in (g.pending || {}) ? " pending" : ""}">from <select data-tab="${h(g.tab || "")}" data-row="${g.row}"
  aria-label="${h(g.gift)}, from">${fromOptions(gifts, g.from)}</select></label>`;
const rowId = (g) => g.id || `${g.tab || ""}:${g.row}`;

function giftRow(g, sheet, o) {
  if (!g.gift) {
    return `<tr class="miss"><td class="g">Needs a gift</td><td class="wait" colspan="4"><button type="button" class="btn" data-act="fill" data-for="${h(g.for)}" data-occasion="${h(o.kind)}" data-year="${h(g.year)}">Add</button></td></tr>`;
  }
  if (g.adding) return `<tr class="adding"><td class="g">${h(g.gift)}${g.from ? `<br><small>from ${h(g.from)}</small>` : ""}</td><td class="wait" colspan="4">going to the sheet</td></tr>`;
  const link = rowLink(sheet, g);
  const code = g.code ? `<span class="code">${h(g.code)}</span> ` : "";
  const name = code + (link ? `<a href="${h(link)}" target="_blank" rel="noopener">${h(g.gift)}</a>` : h(g.gift));
  return `<tr class="${!g.ordered ? "miss" : g.given ? "done" : ""}"><td class="g">${name}${fromPick(g, sheet.gifts)}</td>${FIELDS.map((f) => `<td class="m">${box(g, f)}</td>`).join("")}</tr>`;
}

function giftTable(o, sheet) {
  const c = o.counts, f = filters.get(o.key);
  const tile = (name, label) => `<button type="button" class="${name === "toOrder" && c.toOrder ? "hot" : ""}" data-act="filter" data-key="${h(o.key)}" data-name="${name}" aria-pressed="${f?.name === name}"><b>${c[name]}</b>${label}</button>`;
  const body = o.people.map((p) => {
    const rows = f ? p.rows.filter((g) => f.ids.has(rowId(g))) : p.rows;
    if (!rows.length) return "";
    const s = spent(p.rows), real = p.rows.filter((g) => g.gift).length;
    const total = real ? `${p.arrived} of ${real} in · <b>${money(s.total)}</b>${s.missing ? ` + ${s.missing} without a cost` : ""}` : "";
    return `<tr class="who"><td>${h(p.person)}</td><td class="n" colspan="4">${total}</td></tr>` + rows.map((g) => giftRow(g, sheet, o)).join("");
  }).join("");
  return `<div class="todo">${tile("toOrder", "to order")}${tile("toArrive", "to arrive")}${tile("toWrap", "to wrap")}${tile("given", "given")}</div>
    ${f ? `<p class="note">Showing only these. Tap the number again for all.</p>` : ""}
    <table><thead><tr><th>Gift</th><th>Ord</th><th>Arr</th><th>Wrap</th><th>Given</th></tr></thead><tbody>${body}</tbody></table>`;
}

const ideaItem = (i, person, occasion = "") => `<div class="idea"><span>${i.url ? `<a href="${h(i.url)}" target="_blank" rel="noopener">${h(i.text || i.url)}</a>` : h(i.text)}</span>
  <button type="button" class="btn" data-act="bought" data-line="${h(i.line)}" data-for="${h(person)}" data-occasion="${h(occasion)}">${i.ticked ? "Add to sheet" : "Bought"}</button></div>`;

function card(o, sheet) {
  const real = o.rows.filter((g) => g.gift), s = spent(o.rows);
  const when = o.undated ? "No date" : fmtDate(o.date);
  const sub = [when, plural(real.length, "gift"), real.length ? money(s.total) : ""].filter(Boolean).join(" · ");
  const more = o.ideas.map((p) => {
    const left = p.ideas.filter((i) => !local.ideas.includes(i.line));
    return (left.length ? `<p class="lab">Ideas from Keep</p>${left.map((i) => ideaItem(i, p.person, o.kind)).join("")}` : "") +
      (p.last.length ? `<p class="lab">Last year</p><p class="line">${h(p.last.join("; "))}</p>` : "");
  }).join("");
  return `<section class="card"><h2>${h(o.title)} ${o.undated ? "" : pill(o.days)}</h2><p class="sub">${sub}</p>
    ${o.rows.length ? giftTable(o, sheet) : `<p class="none">Nothing planned yet</p>`}${more}</section>`;
}

const occasions = () => dashboard({ ...data, sheet: shown() }, new Date(), DAYS);

function statusLine() {
  const late = held(), n = waiting() - late;
  const adds = liveAdds(local.adds, data).length;
  const skipped = (data.skipped || []).filter((m) => recent(m.skipped || m.at)), failed = (data.done || []).filter((d) => d.error && recent(d.at));
  status.textContent = error || [
    unsent() ? "Saving…" : loading ? "Loading…" : `Updated ${fmtTime(data.sheet?.updated)}`,
    n && !unsent() ? `${plural(n, "change")} waiting for the sheet (about a minute)` : "",
    late ? `${plural(late, "From change")} kept on this device until the sheet's new script is pasted in` : "",
    adds && !(data.sheet?.script >= 2) ? "Added gifts wait until the sheet's new script is pasted in" : "",
    skipped.length ? `${plural(skipped.length, "tap")} couldn't be matched to the sheet (rows moved): ${skipped.map((m) => m.gift).join(", ")}` : "",
    failed.length ? `Not added to the sheet: ${failed.map((d) => `${d.gift} (${d.error})`).join(", ")}` : "",
  ].filter(Boolean).join(". ");
  status.classList.toggle("err", Boolean(error));
}

function renderHome() {
  const list = occasions(), sheet = shown();
  view.innerHTML = expiryBanner() + (list.length ? list.map((o) => card(o, sheet)).join("")
    : `<section class="card"><p class="empty">No occasions in the next ${DAYS} days.</p></section>`);
}

// ---- Ideas ----
function renderIdeas() {
  const sections = parseIdeas(data.keepNote).map((s) => ({ ...s, ideas: s.ideas.filter((i) => !local.ideas.includes(i.line)) })).filter((s) => s.ideas.length);
  view.innerHTML = `<p class="note">From the Keep note "Gift Ideas". Bought opens the gift form; saving it takes the idea out of the note.</p>` +
    (sections.length ? sections.map((s) => {
      const person = ideaPerson(s.name), open = s.ideas.filter((i) => !i.ticked), ticked = s.ideas.filter((i) => i.ticked);
      return `<section class="card"><h2>${h(s.name)}</h2>${open.map((i) => ideaItem(i, person)).join("")}
        ${ticked.length ? `<p class="lab">Ticked in Keep, still in the note</p>${ticked.map((i) => ideaItem(i, person)).join("")}` : ""}</section>`;
    }).join("") : `<section class="card"><p class="empty">No ideas to show.</p></section>`);
}
// A section named for one person is that person; "Lucien and McKenna (...)" is left to choose.
const ideaPerson = (name) => names().find((n) => norm(n) === norm(name)) || (/\band\b|&/.test(name) ? "" : plainName(name));

// ---- Received ----
function renderReceived() {
  const rows = [...(shown().received || [])].reverse();
  const groups = new Map();
  for (const r of rows) { const k = `${r.occasion || "No occasion"} ${r.year}`; groups.set(k, [...(groups.get(k) || []), r]); }
  const owed = rows.filter((r) => !r.thanked).length;
  view.innerHTML = `<div class="row"><a class="btn primary" href="#/received/add">+ Gift received</a></div>
    <p class="note">${!rows.length ? "Nothing received is recorded yet." : owed ? `${plural(owed, "thank-you")} still to send. Tick a gift once its thank-you is sent.` : "Every thank-you is sent."}</p>` +
    [...groups].map(([title, list]) => `<section class="card"><h2>${h(title)}</h2><table><thead><tr><th>Gift</th><th>Thanked</th></tr></thead><tbody>${list.map((r) =>
      `<tr class="${r.adding ? "adding" : r.thanked ? "done" : ""}"><td class="g">${h(r.gift)}<br><small>${h([r.from && `from ${r.from}`, r.for && `for ${r.for}`].filter(Boolean).join(", "))}</small></td>
      <td class="${r.adding ? "wait" : "m"}">${r.adding ? "going to the sheet" : box(r, "thanked")}</td></tr>`).join("")}</tbody></table></section>`).join("");
}

// ---- The form: a gift to give (one row per person picked) or a gift received ----
function names() {
  const all = [...CORE, ...(data?.sheet?.gifts || []).map((g) => g.for), ...(data?.sheet?.received || []).map((g) => g.from),
    ...(data?.context?.people || []).filter((p) => !CORE.includes(p.short)).map((p) => plainName(p.name))];
  const seen = new Set();
  return all.filter((n) => n && !seen.has(norm(n)) && seen.add(norm(n)));
}
const kinds = () => ["Christmas", "Birthday", ...(data?.context?.fixed || []).map((f) => f.name).filter((n) => n !== "Christmas"), "Thank you"];
// The occasion most likely meant: one up to two weeks past, else the next.
const nearest = () => {
  const list = occasionsAhead(data?.context || {}, new Date(), 366, 14);
  return (list.find((o) => o.past && o.group) || list.find((o) => !o.past))?.kind || "Christmas";
};
const usualFrom = (f) => f.kind === "received" ? "" : f.who.length && f.who.every((p) => CORE.includes(p))
  ? (f.occasion === "Christmas" ? "Santa" : f.who[0] === "Joy" ? "Dave" : f.who[0] === "Dave" ? "Joy" : "Dave and Joy") : "Dave and Joy";

function newForm(kind, start = {}) {
  const f = { kind, gift: "", who: [], other: "", from: null, occasion: nearest(), custom: "", year: null, cost: "", hint: "", notes: "",
    ordered: true, arrived: false, wrapped: false, idea: "", ...start };
  if (!kinds().includes(f.occasion)) { f.custom = f.occasion; f.occasion = "Other"; }
  return f;
}
const occasionOf = (f) => (f.occasion === "Other" ? f.custom.trim() : f.occasion);
const peopleOf = (f) => [...f.who, ...f.other.split(",").map((s) => s.trim()).filter(Boolean)];
const yearOf = (f) => f.year ?? yearFor(occasionOf(f) || "x", peopleOf(f)[0] || "", data?.context, new Date());

function renderForm() {
  const f = form, got = f.kind === "received";
  const chip = (act, value, on, label = value) => `<button type="button" class="chip" data-act="${act}" data-value="${h(value)}" aria-pressed="${on}">${h(label)}</button>`;
  view.innerHTML = `${saved ? `<div class="ok" role="status">${h(saved)}</div>` : ""}<div id="problem" class="ok err" role="alert" hidden></div>
  <section class="card"><h2>${got ? "Gift received" : "Add a gift"}</h2><form id="gift" autocomplete="off">
    <label for="f-gift">Gift</label><input id="f-gift" data-f="gift" value="${h(f.gift)}" enterkeyhint="next">
    <label>For${got ? "" : " (more than one: a row each)"}</label>
    <div class="chips">${CORE.map((p) => chip("who", p, f.who.includes(p))).join("")}${got ? chip("who", "Family", f.who.includes("Family"), "All of us") : ""}</div>
    <input id="f-other" data-f="other" list="people" value="${h(f.other)}" placeholder="Someone else, full name" aria-label="For someone else">
    <label for="f-from">From</label>${got ? `<input id="f-from" data-f="from" list="people" value="${h(f.from ?? "")}">`
      : `<select id="f-from" data-f="from">${fromOptions(shown().gifts, f.from ?? usualFrom(f))}</select>
    <input id="f-from-else" data-f="from" list="people" placeholder="Full name" aria-label="From someone else" hidden>`}
    <datalist id="people">${names().filter((n) => !CORE.includes(n)).map((n) => `<option value="${h(n)}">`).join("")}</datalist>
    <div class="two"><div><label for="f-occasion">Occasion</label><select id="f-occasion" data-f="occasion">${[...kinds(), "Other"].map((k) => `<option${k === f.occasion ? " selected" : ""}>${h(k)}</option>`).join("")}</select></div>
    <div><label for="f-year">Year</label><input id="f-year" data-f="year" inputmode="numeric" value="${h(yearOf(f))}"></div></div>
    <div id="custom"${f.occasion === "Other" ? "" : " hidden"}><label for="f-custom">Which occasion</label><input id="f-custom" data-f="custom" value="${h(f.custom)}"></div>
    ${got ? "" : `<label for="f-cost">Cost${f.who.length > 1 ? " of each" : ""}</label><input id="f-cost" data-f="cost" inputmode="decimal" placeholder="${f.hint ? `was $${h(f.hint)} in Keep` : "optional"}" value="${h(f.cost)}">
    <label>So far</label><div class="chips">${["ordered", "arrived", "wrapped"].map((k) => chip("state", k, f[k], LABELS[k])).join("")}</div>`}
    <label for="f-notes">Notes</label><input id="f-notes" data-f="notes" value="${h(f.notes)}" placeholder="optional">
    <div class="row sticky"><button class="btn primary" type="submit">Save</button><a class="btn" href="${got ? "#/received" : "#/"}">Done</a></div>
  </form></section>`;
}

function submitForm() {
  const f = form, got = f.kind === "received", people = peopleOf(f), occasion = occasionOf(f), year = String(yearOf(f)).trim(), cost = String(f.cost).replace(/[$,\s]/g, "");
  const problem = !f.gift.trim() ? "Say what the gift is." : !people.length ? "Pick who it's for." : !occasion ? "Name the occasion."
    : !/^20\d\d$/.test(year) ? "The year needs four digits." : cost && isNaN(cost) ? "The cost should be a number." : got && !(f.from || "").trim() ? "Say who it's from." : "";
  if (problem) { $("problem").textContent = problem; $("problem").hidden = false; window.scrollTo(0, 0); return; }
  const from = (f.from ?? usualFrom(f)).trim(), at = new Date().toISOString();
  const base = { kind: f.kind, year: Number(year), occasion, from, gift: f.gift.trim(), notes: f.notes.trim(), at };
  for (const person of got ? [people.join(", ")] : people) {
    const id = `${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 7)}`;
    local.adds.push(got ? { id, ...base, for: person, thanked: false } : { id, ...base, for: person, cost, ordered: f.ordered, arrived: f.arrived, wrapped: f.wrapped, given: false });
  }
  if (f.idea) local.ideas.push(f.idea);
  saved = `Added: ${base.gift}, for ${people.join(" and ")}. Add another, or tap Done.`;
  // The next one is usually from the same person or for the same people.
  form = newForm(f.kind, { who: f.who, other: f.other, from: f.from, occasion, year: f.year, ordered: f.ordered, arrived: f.arrived, wrapped: f.wrapped });
  changed(200);
  renderForm();
  statusLine();
  window.scrollTo(0, 0);
  $("f-gift").focus();
}

const openForm = (kind, start) => { form = newForm(kind, start); saved = ""; const to = kind === "gift" ? "#/add" : "#/received/add"; if (location.hash === to) route(); else location.hash = to; };

view.addEventListener("input", (e) => {
  const k = e.target.dataset.f;
  if (!k || !form) return;
  form[k] = e.target.value;
  if (e.target.id === "f-from" && form.kind === "gift") {
    const other = $("f-from-else"), on = form.from === ELSE;
    other.hidden = !on;
    if (on) { form.from = other.value; other.focus(); }
  }
  if (k === "occasion") { form.year = null; $("custom").hidden = form.occasion !== "Other"; }
  if (k === "occasion" || k === "other" || k === "custom") {   // the usual giver and year follow, unless typed in
    if (form.from === null) $("f-from").value = usualFrom(form);
    if (form.year === null) $("f-year").value = yearOf(form);
  }
});
// From, changed on a gift's own row.
view.addEventListener("change", (e) => {
  const el = e.target;
  if (!el.matches(".from select") || !data) return;
  const row = Number(el.dataset.row), tab = el.dataset.tab || undefined;
  const g = shown().gifts.find((x) => !x.adding && x.row === row && (x.tab || undefined) === tab);
  const value = el.value === ELSE ? (prompt(`Who is "${g?.gift}" from?`) || "").trim() || null : el.value;
  if (g && value !== null && value !== g.from) {
    local.marks = withMark(local.marks, { tab, row, gift: g.gift, for: g.for, field: "from", value, at: new Date().toISOString() });
    error = "";
    changed();
  }
  route();
});
view.addEventListener("submit", (e) => { if (e.target.id === "gift") { e.preventDefault(); submitForm(); } });

// ---- Settings ----
function renderSettings() {
  const s = loadShared();
  view.innerHTML = `<section class="card"><h2>GitHub token</h2>
    <p class="help">${TOKEN_HELP}</p>
    <p class="help">This app also needs <strong>Gift-Tracker</strong> among the token's repositories (<strong>Contents: Read and write</strong>, so ticks and new gifts can be saved).</p>
    <form id="tok" autocomplete="on">
      <input type="text" name="username" value="eason2561" autocomplete="username" hidden>
      <label for="token">Token</label>
      <input id="token" name="password" type="password" autocomplete="current-password" value="${h(s.token)}">
      <label for="expires">Expires (YYYY-MM-DD)</label>
      <input id="expires" name="expires" type="date" value="${h(s.expires)}">
      <div class="row"><button class="btn primary" type="submit">Save and load</button>
      <button class="btn" type="button" id="forget">Remove from this device</button></div>
    </form></section>`;
  $("tok").addEventListener("submit", (e) => {
    e.preventDefault();
    saveShared({ token: $("token").value.trim(), expires: $("expires").value });
    location.hash = "#/";
    load();
  });
  $("forget").addEventListener("click", () => { saveShared({ token: "" }); renderSettings(); });
}

// ---- Pages ----
function route() {
  const page = location.hash.replace(/^#\/?/, "");
  const url = sheetLink(data?.sheet);
  sheetBtn.hidden = !url;
  if (url) sheetBtn.href = url;
  for (const a of document.querySelectorAll(".tabs a")) {
    if (a.getAttribute("href") === `#/${page.split("/")[0]}`) a.setAttribute("aria-current", "page"); else a.removeAttribute("aria-current");
  }
  if (page !== "add" && page !== "received/add") { form = null; saved = ""; }
  if (page === "settings") {
    status.textContent = `Settings · version ${APP_VERSION}`;
    status.classList.remove("err");
    return renderSettings();
  }
  if (!data) {
    status.textContent = error || (hasToken() ? "Loading…" : "No token yet");
    status.classList.toggle("err", Boolean(error));
    view.innerHTML = hasToken() ? "" : `<section class="card"><p>Add your GitHub token in <a href="#/settings">Settings</a> to load the gifts.</p></section>`;
    return;
  }
  statusLine();
  if (page === "add" || page === "received/add") {
    const kind = page === "add" ? "gift" : "received";
    if (form?.kind !== kind) form = newForm(kind);
    renderForm();
  } else if (page === "ideas") renderIdeas();
  else if (page === "received") renderReceived();
  else renderHome();
}
// After a load or save: never under someone's fingers in a form.
function redraw() {
  if (location.hash === "#/settings") return;
  if (data && document.activeElement?.matches(".from select")) return statusLine();   // its list may be open
  if (form && data && view.querySelector("#gift")) statusLine(); else route();
}

async function load(quiet = false) {
  if (!hasToken()) { route(); return; }
  loading = !quiet;
  if (!quiet) redraw();
  try {
    if (unsent()) await flush();
    data = await fetchAll();
    local.marks = liveMarks(local.marks, data);
    const live = new Set(liveAdds(local.adds, data).map((a) => a.id));
    local.adds = local.adds.filter((a) => !a.sent || live.has(a.id));
    saveLocal(local);
    if (!unsent()) error = "";
  } catch (e) {
    if (!quiet) error = e.message;
  }
  loading = false;
  if (!error && unsent()) changed();   // From changes a new script can now take
  redraw();
  if (!quiet && await syncExpiry()) redraw();
}

view.addEventListener("click", (e) => {
  const b = e.target.closest("button");
  if (!b || !data) return;
  const d = b.dataset;
  if (b.classList.contains("dot")) {
    const row = Number(d.row), tab = d.tab || undefined, sheet = shown();
    const g = [...sheet.gifts, ...sheet.received].find((x) => !x.adding && x.row === row && (x.tab || undefined) === tab && d.field in x);
    if (!g) return;
    const on = !g[d.field], at = new Date().toISOString();
    for (const field of [d.field, ...(on ? implied(d.field) : [])]) {
      if (field === d.field || !g[field]) local.marks = withMark(local.marks, { tab, row, gift: g.gift, for: g.for, field, value: on, at });
    }
    error = "";
    changed();
    route();
  } else if (d.act === "filter") {
    const o = occasions().find((x) => x.key === d.key);
    if (!o || filters.get(d.key)?.name === d.name) filters.delete(d.key);
    else filters.set(d.key, { name: d.name, ids: new Set(o.rows.filter(FILTERS[d.name]).map(rowId)) });   // a row ticked now stays until the next tap
    route();
  } else if (d.act === "fill") {
    openForm("gift", { ...person(d.for), occasion: kindName(d.occasion), year: d.year });
  } else if (d.act === "bought") {
    const idea = parseIdeas(data.keepNote).flatMap((s) => s.ideas).find((i) => i.line === d.line);
    if (!idea) return;
    const { gift, price, url } = giftFromIdea(idea);
    openForm("gift", { gift, hint: price, notes: url, idea: idea.line, ...person(d.for), ...(d.occasion ? { occasion: d.occasion } : {}) });
  } else if (form && d.act === "who") {
    form.who = form.who.includes(d.value) ? form.who.filter((p) => p !== d.value) : [...form.who, d.value];
    renderForm();
  } else if (form && d.act === "state") {
    const order = ["ordered", "arrived", "wrapped"], i = order.indexOf(d.value), on = !form[d.value];
    order.forEach((k, j) => { if (on ? j <= i : j >= i) form[k] = on; });
    renderForm();
  }
});
const person = (name) => (CORE.includes(name) ? { who: [name] } : { other: name || "" });
const kindName = (occasion) => kinds().find((k) => sameOccasion(occasion, k)) || occasion;

$("refresh").addEventListener("click", async () => { error = ""; await load(); watch(); });
window.addEventListener("hashchange", () => { route(); window.scrollTo(0, 0); });
document.addEventListener("visibilitychange", () => {
  if (document.hidden) { if (unsent()) flush(); } else load(true).then(() => watch());
});

// Opened from Android's share sheet: the form, filled in.
const share = fromShare(new URLSearchParams(location.search));
if (share) {
  history.replaceState(null, "", `${location.pathname}#/add`);
  form = newForm("gift", { gift: share.gift, notes: share.url });
}
route();
load().then(() => watch());
