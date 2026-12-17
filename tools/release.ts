#!/usr/bin/env bun
// Cuts a release candidate: bun tools/release.ts "<German release notes>" [--version v1.3.0-RC12] [--final] [--no-watch]
// Next version: the latest vX.Y.Z-RCn tag with n + 1 (or --version). Checks a clean tree on main that equals origin/main, tags the commit
// (annotated, the message becomes the Play release notes), pushes the tag and waits for the release and deploy workflows. Prints a few lines.
import { $ } from "bun";

const args = process.argv.slice(2);
const flag = (n: string) => args.includes(`--${n}`);
const opt = (n: string) => { const i = args.indexOf(`--${n}`); return i >= 0 ? args[i + 1] : undefined; };
const notes = args.filter((a, i) => !a.startsWith("--") && !(i > 0 && args[i - 1] === "--version"))[0];
const run = async (cmd: string) => (await $`sh -c ${cmd}`.quiet().nothrow().text()).trim();
const die = (m: string): never => { console.error("release: " + m); process.exit(1); };

if (!notes) die('release notes (German, one paragraph) are required: bun tools/release.ts "Neu: ..."');
if (await run("git status --porcelain")) die("working tree is not clean (commit first)");
if ((await run("git rev-parse --abbrev-ref HEAD")) !== "main") die("not on main");
await run("git fetch -q --tags");
const head = await run("git rev-parse HEAD");
if (head !== (await run("git rev-parse origin/main"))) die("main differs from origin/main (push first)");

let version = opt("version");
if (!version) {
  const tags = (await run("git tag --list 'v*'")).split("\n");
  const rc = tags.map((t) => /^v(\d+)\.(\d+)\.(\d+)-RC(\d+)$/.exec(t)).filter(Boolean).map((m) => m!.slice(1).map(Number));
  rc.sort((a, b) => a[0] - b[0] || a[1] - b[1] || a[2] - b[2] || a[3] - b[3]);
  const last = rc[rc.length - 1];
  if (!last) die("no vX.Y.Z-RCn tag found; pass --version");
  version = flag("final") ? `v${last[0]}.${last[1]}.${last[2]}` : `v${last[0]}.${last[1]}.${last[2]}-RC${last[3] + 1}`;
}
if (await run(`git tag --list ${version}`)) die(`tag ${version} exists`);

// Pages names a deployment by its commit SHA and ignores a second deployment of the same SHA, so the tag must sit on a commit that was never
// deployed: an empty release commit, pushed together with the tag (atomically, so the main run already sees the tag and prints the bare version).
await $`git commit -q --allow-empty -m ${"Release " + version}`.quiet();
await $`git tag -a ${version} -m ${notes}`.quiet();
await $`git push -q --atomic origin main ${version}`.quiet();
console.log(`tagged ${version} on ${(await run("git rev-parse HEAD")).slice(0, 7)}`);
if (flag("no-watch")) process.exit(0);

const latestRun = async (wf: string) => {
  for (let i = 0; i < 20; i++) {
    const j = await run(`gh run list --workflow=${wf} --branch ${version} --limit 1 --json databaseId,status,conclusion`);
    try { const r = JSON.parse(j)[0]; if (r) return r; } catch {}
    await Bun.sleep(3000);
  }
  return null;
};
for (const wf of ["release.yml", "deploy.yml"]) {
  const r = await latestRun(wf);
  if (!r) { console.log(`${wf}: no run found for ${version}`); continue; }
  await run(`gh run watch ${r.databaseId} --exit-status`);
  const done = JSON.parse(await run(`gh run view ${r.databaseId} --json conclusion,url`));
  console.log(`${wf}: ${done.conclusion} ${done.url}`);
}
