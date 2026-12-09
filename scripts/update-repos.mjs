// Met à jour repos.json : instantané des dépôts publics de SITE.githubUser (même champs que main.js).
// Sans dépendance. GITHUB_TOKEN est facultatif (limite de requêtes plus haute) ; jamais écrit sur disque.
import { readFileSync, writeFileSync, existsSync, appendFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import vm from "node:vm";

const root = fileURLToPath(new URL("..", import.meta.url));
const outFile = root + "repos.json";

// data.js définit window.SITE : on l'évalue dans un bac à sable pour lire githubUser, hiddenRepos et projects.
const sandbox = { window: {} };
vm.runInNewContext(readFileSync(root + "data.js", "utf8"), sandbox);
const SITE = sandbox.window.SITE;
const hidden = new Set(SITE.hiddenRepos.map((n) => n.toLowerCase()));

const headers = { Accept: "application/vnd.github+json", "X-GitHub-Api-Version": "2022-11-28", "User-Agent": "portfolio-update-repos" };
if (process.env.GITHUB_TOKEN) headers.Authorization = `Bearer ${process.env.GITHUB_TOKEN}`;

async function fetchAll() {
  const all = [];
  for (let page = 1; page < 20; page++) {
    const url = `https://api.github.com/users/${encodeURIComponent(SITE.githubUser)}/repos?per_page=100&type=owner&sort=pushed&page=${page}`;
    const res = await fetch(url, { headers });
    if (!res.ok) throw new Error(`API GitHub ${res.status} : ${await res.text()}`);
    const data = await res.json();
    all.push(...data);
    if (data.length < 100) break;
  }
  return all;
}

// Mêmes règles que visibleRepos() dans main.js : ni fork, ni archivé, ni privé, ni dans hiddenRepos.
const repos = (await fetchAll())
  .filter((r) => !r.private && !r.fork && !r.archived && !hidden.has(r.name.toLowerCase()))
  .map((r) => ({
    name: r.name, description: r.description, url: r.html_url, homepage: r.homepage || null,
    language: r.language, topics: r.topics || [], stars: r.stargazers_count,
    pushed: r.pushed_at, fork: r.fork, archived: r.archived,
  }))
  .sort((a, b) => a.name.localeCompare(b.name));

const before = existsSync(outFile) ? JSON.parse(readFileSync(outFile, "utf8")) : [];
const prev = new Map(before.map((r) => [r.name, r]));
const added = repos.filter((r) => !prev.has(r.name)).map((r) => r.name);
const removed = before.filter((r) => !repos.some((x) => x.name === r.name)).map((r) => r.name);
const updated = repos.filter((r) => prev.has(r.name) && JSON.stringify(prev.get(r.name)) !== JSON.stringify(r)).map((r) => r.name);
const noOverride = added.filter((n) => !SITE.projects[n]);

writeFileSync(outFile, JSON.stringify(repos, null, 2) + "\n");

const lines = [
  `Dépôts affichés : ${repos.length}`,
  `Ajoutés : ${added.join(", ") || "aucun"}`,
  `Mis à jour : ${updated.join(", ") || "aucun"}`,
  `Retirés : ${removed.join(", ") || "aucun"}`,
];
if (noOverride.length) lines.push(`Sans titre ni description bilingue dans data.js : ${noOverride.join(", ")}`);
console.log(lines.join("\n"));

if (process.env.GITHUB_STEP_SUMMARY) appendFileSync(process.env.GITHUB_STEP_SUMMARY, "### Dépôts du site\n\n" + lines.map((l) => `- ${l}`).join("\n") + "\n");
if (process.env.GITHUB_OUTPUT) {
  const parts = [];
  if (added.length) parts.push(`ajout ${added.join(", ")}`);
  if (updated.length) parts.push(`maj ${updated.join(", ")}`);
  if (removed.length) parts.push(`retrait ${removed.join(", ")}`);
  appendFileSync(process.env.GITHUB_OUTPUT, `summary=${parts.join("; ")}\n`);
}
