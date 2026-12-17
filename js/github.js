// Reads the dashboard's data through api.github.com only, with the token saved on this device
// (shared with Keep, Fitness Log and Money through shared-auth.js).
import { resolveToken } from "./shared-auth.js?v=2026.12.16-1";

const API = "https://api.github.com";
const CACHE = "gifts:data";

export const SOURCES = {
  sheet: { owner: "eason2561", repo: "Gift-Tracker", path: "data/sheet.json" },
  context: { owner: "eason2561", repo: "Gift-Tracker", path: "data/context.json" },
  keepNote: { owner: "eason2561", repo: "Keep", path: "notes/20260921-123256-ede4.md" },  // "Gift Ideas"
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
  const data = { sheet: JSON.parse(sheet), context: JSON.parse(context), keepNote };
  try { localStorage.setItem(CACHE, JSON.stringify(data)); } catch { /* not cached: fine */ }
  return data;
}
