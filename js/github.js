// Reads the dashboard's data through api.github.com only, with the token saved on this device
// (shared with Keep, Fitness Log and Money through shared-auth.js).
import { resolveToken } from "./shared-auth.js?v=2026.12.19-2";

const API = "https://api.github.com";
const CACHE = "gifts:data";

export const SOURCES = {
  sheet: { owner: "eason2561", repo: "Gift-Tracker", path: "data/sheet.json" },
  context: { owner: "eason2561", repo: "Gift-Tracker", path: "data/context.json" },
  keepNote: { owner: "eason2561", repo: "Keep", path: "notes/20260921-123256-ede4.md" },  // "Gift Ideas"
  marks: { owner: "eason2561", repo: "Gift-Tracker", path: "data/marks.json" },  // taps waiting for the sheet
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

// All three files. The Keep note is optional: without it the ideas are just left out.
export async function fetchAll() {
  const token = resolveToken();
  if (!token) throw new Error("Add your GitHub token in Settings first.");
  const [sheet, context] = await Promise.all([raw(SOURCES.sheet, token), raw(SOURCES.context, token)]);
  let keepNote = "";
  try { keepNote = await raw(SOURCES.keepNote, token); } catch { /* ideas missing, rest still shows */ }
  let marks = [], skipped = [];
  try { ({ marks, skipped } = (await readJson(SOURCES.marks, token)).json); } catch { /* no taps waiting */ }
  const data = { sheet: JSON.parse(sheet), context: JSON.parse(context), keepNote, marks: marks || [], skipped: skipped || [] };
  try { localStorage.setItem(CACHE, JSON.stringify(data)); } catch { /* not cached: fine */ }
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

// A JSON file with its sha (needed to write it back); a missing file reads as empty.
async function readJson(src, token) {
  const res = await fetch(url(src), { cache: "no-store", headers: headers(token) });
  if (res.status === 404) return { json: {}, sha: undefined };
  if (!res.ok) throw new Error(`GitHub error ${res.status} reading ${src.path}.`);
  const j = await res.json();
  return { json: JSON.parse(fromB64(j.content)), sha: j.sha };
}

// Save one tap to data/marks.json. update(marks) returns the new list. Retries when the sheet's
// script (or another phone) wrote the file in between. Returns the list as saved.
export async function saveMarks(update, label) {
  const token = resolveToken();
  if (!token) throw new Error("Add your GitHub token in Settings first.");
  for (let attempt = 0; attempt < 4; attempt++) {
    let cur;
    try { cur = await readJson(SOURCES.marks, token); } catch (e) { throw new Error(e.message.startsWith("GitHub") ? e.message : "Can't reach GitHub (offline?). Not saved."); }
    const marks = update(cur.json.marks || []);
    const body = { marks, skipped: cur.json.skipped || [] };
    let res;
    try {
      res = await fetch(url(SOURCES.marks), { method: "PUT", headers: { ...headers(token), "Content-Type": "application/json" },
        body: JSON.stringify({ message: `Gift app: ${label}`, content: toB64(JSON.stringify(body, null, 1) + "\n"), sha: cur.sha }) });
    } catch { throw new Error("Can't reach GitHub (offline?). Not saved."); }
    if (res.ok) return body;
    if (res.status === 409 || res.status === 422) continue;   // the file changed meanwhile: read it again
    if (res.status === 403 || res.status === 404) throw new Error("Not saved: the token needs Contents: Read and write on Gift-Tracker (Settings has the steps).");
    throw new Error(`Not saved: GitHub error ${res.status}.`);
  }
  throw new Error("Not saved: the file kept changing. Try again.");
}
