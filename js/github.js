// Reads the dashboard's data through api.github.com only, with the token saved on this device
// (shared with Keep, Fitness Log and Money through shared-auth.js).
import { resolveToken } from "./shared-auth.js?v=2026.12.24-1";

const API = "https://api.github.com";
const CACHE = "gifts:data";

export const SOURCES = {
  sheet: { owner: "eason2561", repo: "Gift-Tracker", path: "data/sheet.json" },
  context: { owner: "eason2561", repo: "Gift-Tracker", path: "data/context.json" },
  keepNote: { owner: "eason2561", repo: "Keep", path: "notes/20260921-123256-ede4.md" },  // "Gift Ideas"
  marks: { owner: "eason2561", repo: "Gift-Tracker", path: "data/marks.json" },  // taps waiting for the sheet
  adds: { owner: "eason2561", repo: "Gift-Tracker", path: "data/adds.json" },    // new gifts waiting for the sheet
};

export const hasToken = () => Boolean(resolveToken());

async function raw({ owner, repo, path }, token) {
  const url = `${API}/repos/${owner}/${repo}/contents/` + path.split("/").map(encodeURIComponent).join("/");
  let res;
  try {
    res = await fetch(url, { cache: "no-store", headers: {
      Authorization: `Bearer ${token}`, Accept: "application/vnd.github.raw+json", "X-GitHub-Api-Version": "2022-11-28" } });
  } catch { throw new Error("Can't reach GitHub (offline?). Showing the last data loaded."); }
  if (res.status === 401) throw new Error("GitHub refused the token (401). Check it in Settings.");
  if (res.status === 404) throw new Error(`Not found (404): the token can't see ${repo}, or ${path} is missing. Add ${repo} to the token's repositories.`);
  if (!res.ok) throw new Error(`GitHub error ${res.status} reading ${repo}/${path}.`);
  return res.text();
}

export function cached() {
  try { const t = localStorage.getItem(CACHE); return t ? JSON.parse(t) : null; } catch { return null; }
}

// Everything the app shows. The Keep note is optional (without it the ideas are left out), and so
// are the two waiting files.
export async function fetchAll() {
  const token = resolveToken();
  if (!token) throw new Error("Add your GitHub token in Settings first.");
  const optional = (src) => readFile(src, token).then((f) => JSON.parse(f.text || "{}")).catch(() => ({}));
  // The waiting files first: a change the script takes after that is then in the sheet we read, or still waiting here.
  const [m, a] = await Promise.all([optional(SOURCES.marks), optional(SOURCES.adds)]);
  const [sheet, context, keepNote] = await Promise.all([raw(SOURCES.sheet, token), raw(SOURCES.context, token), raw(SOURCES.keepNote, token).catch(() => "")]);
  const data = { sheet: JSON.parse(sheet), context: JSON.parse(context), keepNote,
    marks: m.marks || [], skipped: m.skipped || [], adds: a.adds || [], done: a.done || [] };
  saveCache(data);
  return data;
}

export function saveCache(data) {
  try { localStorage.setItem(CACHE, JSON.stringify(data)); } catch { /* not cached: fine */ }
}

const url = ({ owner, repo, path }) => `${API}/repos/${owner}/${repo}/contents/` + path.split("/").map(encodeURIComponent).join("/");
const headers = (token) => ({ Authorization: `Bearer ${token}`, Accept: "application/vnd.github+json", "X-GitHub-Api-Version": "2022-11-28" });
const fromB64 = (b) => new TextDecoder().decode(Uint8Array.from(atob(b.replace(/\s/g, "")), (c) => c.charCodeAt(0)));
function toB64(text) {
  let bin = "";
  for (const byte of new TextEncoder().encode(text)) bin += String.fromCharCode(byte);
  return btoa(bin);
}

// A file's text with its sha (needed to write it back); a missing file reads as empty.
async function readFile(src, token) {
  const res = await fetch(url(src), { cache: "no-store", headers: headers(token) });
  if (res.status === 404) return { text: "", sha: undefined };
  if (!res.ok) throw new Error(`GitHub error ${res.status} reading ${src.path}.`);
  const j = await res.json();
  return { text: fromB64(j.content), sha: j.sha };
}

// Change one file: change(text) returns the new text. Retries when the sheet's script (or another
// phone) wrote it in between. Unchanged text is not written. Returns the text as saved.
export async function saveFile(src, change, message) {
  const token = resolveToken();
  if (!token) throw new Error("Add your GitHub token in Settings first.");
  for (let attempt = 0; attempt < 4; attempt++) {
    let cur;
    try { cur = await readFile(src, token); } catch (e) { throw new Error(e.message.startsWith("GitHub") ? e.message : "Can't reach GitHub (offline?)."); }
    const text = change(cur.text);
    if (text === cur.text) return text;
    let res;
    try {
      res = await fetch(url(src), { method: "PUT", headers: { ...headers(token), "Content-Type": "application/json" },
        body: JSON.stringify({ message, content: toB64(text), sha: cur.sha }) });
    } catch { throw new Error("Can't reach GitHub (offline?)."); }
    if (res.ok) return text;
    if (res.status === 409 || res.status === 422) continue;   // the file changed meanwhile: read it again
    if (res.status === 403 || res.status === 404) throw new Error(`The token needs Contents: Read and write on ${src.repo} (Settings has the steps).`);
    throw new Error(`GitHub error ${res.status}.`);
  }
  throw new Error("The file kept changing.");
}

export async function saveJson(src, change, message) {
  return JSON.parse(await saveFile(src, (text) => JSON.stringify(change(JSON.parse(text || "{}")), null, 1) + "\n", message));
}

// Changes made on this device, kept until they are in the sheet, so closing the app or losing the
// signal doesn't lose them.
const LOCAL = "gifts:local";
export function loadLocal() {
  let j = {};
  try { j = JSON.parse(localStorage.getItem(LOCAL) || "{}"); } catch { /* start empty */ }
  return { marks: j.marks || [], adds: j.adds || [], ideas: j.ideas || [] };
}
export function saveLocal(local) {
  try { localStorage.setItem(LOCAL, JSON.stringify(local)); } catch { /* lasts this visit only */ }
}
