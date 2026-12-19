// Gift dashboard: the next 90 days of occasions. The closest one in full (every gift and its
// Ordered / Arrived / Wrapped / Given marks); later ones with Keep ideas and last year's gifts.
import { dashboard, rowLink, sheetLink, applyMarks, withMark, FIELDS } from "./model.js?v=2026.12.19-4";
import { fetchAll, cached, hasToken, saveMarks, saveCache } from "./github.js?v=2026.12.19-4";
import { loadShared, saveShared, syncExpiry, expiryBanner, escapeHtml as h, TOKEN_HELP } from "./shared-auth.js?v=2026.12.19-4";

export const APP_VERSION = "2026.12.19-4";
const DAYS = 90;
const view = document.getElementById("view");
const status = document.getElementById("status");
let data = cached();
let error = "";
let note = "";
let queue = Promise.resolve();

const fmtDate = (d) => d.toLocaleDateString("en-US", { weekday: "short", month: "short", day: "numeric" });
const fmtTime = (s) => {
  const d = new Date(s);
  return isNaN(d) ? "" : d.toLocaleString("en-US", { month: "short", day: "numeric", hour: "numeric", minute: "2-digit" });
};
const pill = (n) => `<span class="days ${n <= 14 ? "red" : n <= 90 ? "amb" : "calm"}">${n === 0 ? "today" : n === 1 ? "1 day" : `${n} days`}</span>`;
const LABELS = { ordered: "Ordered", arrived: "Arrived", wrapped: "Wrapped", given: "Given" };
// A tappable box. Dashed ring: tapped here, not in the sheet yet.
const box = (g, field) => {
  const on = Boolean(g[field]), wait = Boolean(g.pending?.[field]);
  return `<button type="button" class="dot${on ? " on" : ""}${wait ? " pending" : ""}" data-tab="${h(g.tab || "")}" data-row="${g.row}" data-field="${field}"
    aria-pressed="${on}" aria-label="${LABELS[field]}: ${on ? "yes" : "no"}${wait ? " (saving to the sheet)" : ""}">${on ? "&#10003;" : ""}</button>`;
};
const plural = (n, one, many = `${one}s`) => `${n} ${n === 1 ? one : many}`;

function fullCard(o, sheet) {
  const c = o.counts;
  const tiles = `<div class="todo">
    <div class="${c.toOrder ? "hot" : ""}"><b>${c.toOrder}</b>to order</div>
    <div><b>${c.toArrive}</b>to arrive</div>
    <div><b>${c.toWrap}</b>to wrap</div>
    <div><b>${c.given}</b>given</div></div>`;
  const body = o.people.map((p) => `
    <tr class="who"><td>${h(p.person)}</td><td class="n" colspan="4">${p.arrived} of ${p.rows.length} in</td></tr>` +
    p.rows.map((g) => {
      const link = rowLink(sheet, g);
      const code = g.code ? `<span class="code">${h(g.code)}</span> ` : "";
      const name = code + (link ? `<a href="${h(link)}" target="_blank" rel="noopener">${h(g.gift)}</a>` : h(g.gift));
      return `<tr class="${!g.ordered ? "miss" : g.given ? "done" : ""}"><td class="g">${name}</td>
        ${FIELDS.map((f) => `<td class="m">${box(g, f)}</td>`).join("")}</tr>`;
    }).join("")).join("");
  const table = o.rows.length
    ? `${tiles}<table><thead><tr><th>Gift</th><th>Ord</th><th>Arr</th><th>Wrap</th><th>Given</th></tr></thead><tbody>${body}</tbody></table>`
    : `<p class="none">Nothing planned yet</p>`;
  return `<section class="card"><h2>${h(o.title)} ${pill(o.days)}</h2>
    <p class="sub">${fmtDate(o.date)} · ${plural(o.rows.length, "gift")}</p>${table}</section>`;
}

function laterCard(o) {
  const people = o.people.map((p) => {
    const who = o.people.length > 1 ? `<p class="person">${h(p.person)}</p>` : "";
    const ideas = p.ideas.length ? `<p class="lab">Ideas from Keep</p><ul>${p.ideas.map((i) => `<li>${h(i)}</li>`).join("")}</ul>` : "";
    const last = p.last.length ? `<p class="lab">Last year</p><p class="line">${h(p.last.join("; "))}</p>` : "";
    return who + ideas + last;
  }).join("");
  const planned = o.rows.length
    ? `<p class="planned">${plural(o.rows.length, "gift")} in the sheet, ${o.rows.filter((g) => g.ordered).length} ordered</p>`
    : `<p class="none">Nothing planned yet</p>`;
  return `<section class="card"><h2>${h(o.title)} ${pill(o.days)}</h2><p class="sub">${fmtDate(o.date)}</p>${people}${planned}</section>`;
}

function renderHome() {
  if (!data) {
    if (error) { status.textContent = error; status.classList.add("err"); }
    view.innerHTML = hasToken() ? "" : `<section class="card"><p>Add your GitHub token in <a href="#/settings">Settings</a> to load the gifts.</p></section>`;
    return;
  }
  const list = dashboard({ ...data, sheet: applyMarks(data.sheet, data.marks) }, new Date(), DAYS);
  const waiting = (data.marks || []).length;
  const recent = (data.skipped || []).filter((m) => Date.now() - new Date(m.skipped || m.at) < 7 * 86400000);
  status.textContent = error || note || `Next ${DAYS} days. Updated ${fmtTime(data.sheet?.updated)}` +
    (waiting ? `. ${plural(waiting, "tap")} waiting for the sheet` : "") +
    (recent.length ? `. ${plural(recent.length, "tap")} couldn't be matched to the sheet (rows moved): ${recent.map((m) => m.gift).join(", ")}` : "");
  status.classList.toggle("err", Boolean(error));
  view.innerHTML = expiryBanner() + (list.length
    ? list.map((o) => (o.full ? fullCard(o, data.sheet) : laterCard(o))).join("")
    : `<section class="card"><p class="empty">No occasions in the next ${DAYS} days.</p></section>`);
}

function renderSettings() {
  const s = loadShared();
  status.textContent = `Settings · version ${APP_VERSION}`;
  status.classList.remove("err");
  view.innerHTML = `<section class="card"><h2>GitHub token</h2>
    <p class="help">${TOKEN_HELP}</p>
    <p class="help">This app also needs <strong>Gift-Tracker</strong> among the token's repositories (<strong>Contents: Read and write</strong>, so ticking a box can be saved).</p>
    <form id="tok" autocomplete="on">
      <input type="text" name="username" value="eason2561" autocomplete="username" hidden>
      <label for="token">Token</label>
      <input id="token" name="password" type="password" autocomplete="current-password" value="${h(s.token)}">
      <label for="expires">Expires (YYYY-MM-DD)</label>
      <input id="expires" name="expires" type="date" value="${h(s.expires)}">
      <div class="row"><button class="btn primary" type="submit">Save and load</button>
      <button class="btn" type="button" id="forget">Remove from this device</button></div>
    </form></section>`;
  document.getElementById("tok").addEventListener("submit", (e) => {
    e.preventDefault();
    saveShared({ token: document.getElementById("token").value.trim(), expires: document.getElementById("expires").value });
    location.hash = "#/";
    load();
  });
  document.getElementById("forget").addEventListener("click", () => { saveShared({ token: "" }); renderSettings(); });
}

const sheetBtn = document.getElementById("sheet");
function route() {
  const url = sheetLink(data?.sheet);
  sheetBtn.hidden = !url;
  if (url) sheetBtn.href = url;
  if (location.hash === "#/settings") renderSettings(); else renderHome();
}

async function load() {
  if (!hasToken()) { status.textContent = "No token yet"; route(); return; }
  status.textContent = "Loading…";
  try {
    data = await fetchAll();
    error = "";
  } catch (e) {
    error = e.message;
  }
  route();
  if (await syncExpiry()) route();
}

// Tap a box: show it at once, save it to data/marks.json, and let the sheet's script copy it in.
view.addEventListener("click", (e) => {
  const b = e.target.closest("button.dot");
  if (!b || !data) return;
  const row = Number(b.dataset.row), field = b.dataset.field, tab = b.dataset.tab || undefined;
  const here = (x) => x.row === row && (x.tab || undefined) === tab;
  const g = data.sheet.gifts.find(here);
  if (!g || !FIELDS.includes(field)) return;
  const shown = applyMarks(data.sheet, data.marks).gifts.find(here);
  const mark = { tab, row, gift: g.gift, for: g.for, field, value: !shown[field], at: new Date().toISOString() };
  const update = (marks) => withMark(marks, mark, g[field]);
  data.marks = update(data.marks);
  error = ""; note = "Saving…";
  renderHome();
  const label = `${g.gift} (${g.for}, ${tab ? tab + " " : ""}row ${row}) ${mark.value ? "" : "not "}${field}`;
  queue = queue.then(async () => {
    try {
      const saved = await saveMarks(update, label);
      data.marks = saved.marks; data.skipped = saved.skipped;
      saveCache(data);
      note = "Saved. The sheet picks it up within about a minute.";
    } catch (err) {
      data.marks = withMark(data.marks, { ...mark, value: !mark.value }, !mark.value);   // undo on screen
      note = ""; error = err.message;
    }
    if (location.hash !== "#/settings") renderHome();
  });
});

document.getElementById("refresh").addEventListener("click", () => { note = ""; load(); });
window.addEventListener("hashchange", route);
route();
load();
