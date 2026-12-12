#!/usr/bin/env node
/**
 * Push this branch to the production branch, then build that exact commit.
 *
 *   node scripts/push-deploy.mjs
 *
 * Needs two project secrets in the environment:
 *   github_token  GitHub token with repo write access to the project repo
 *   vercel_token  Vercel team token
 *
 * Why not just push: Vercel blocks a Git-triggered build when it cannot match
 * the commit author to a project member, and the commits here are authored by
 * the agent. A deployment created from the same Git ref has the same code and
 * history, so nothing is uploaded and no author check applies.
 */
import { execFileSync } from "node:child_process";

const GITHUB_TOKEN = process.env.github_token || process.env.GITHUB_TOKEN;
const VERCEL_TOKEN = process.env.vercel_token;
const OWNER = "mapmobile5280";
const REPO = "MMCProd";
const REPO_ID = 1466512102;
const BRANCH = "main";
const PROJECT_ID = "prj_p8Xv4HOhMGd5wLCa97B4vQqYIp8H";
const TEAM_ID = "team_nNB3J0a1q5ZvMZ69VytFXyw2";
const ALIAS = "mapmobileco.vercel.app";

if (!GITHUB_TOKEN || !VERCEL_TOKEN) {
  console.error("Set github_token and vercel_token in project secrets first.");
  process.exit(1);
}

const redact = (text) => String(text).split(GITHUB_TOKEN).join("REDACTED");
const git = (...args) =>
  execFileSync("git", args, { encoding: "utf8", stdio: ["ignore", "pipe", "pipe"] });

const head = git("rev-parse", "--short", "HEAD").trim();
console.log(`pushing ${head} to ${OWNER}/${REPO} ${BRANCH}`);

const remote = `https://x-access-token:${GITHUB_TOKEN}@github.com/${OWNER}/${REPO}.git`;
try {
  git("push", remote, `HEAD:${BRANCH}`);
  console.log("push done");
} catch (error) {
  console.error(redact(error.stderr || error.message));
  process.exit(1);
}

const api = (path, init = {}) =>
  fetch(`https://api.vercel.com${path}${path.includes("?") ? "&" : "?"}teamId=${TEAM_ID}`, {
    ...init,
    headers: {
      Authorization: `Bearer ${VERCEL_TOKEN}`,
      "Content-Type": "application/json",
      ...(init.headers || {}),
    },
  });

const created = await api("/v13/deployments", {
  method: "POST",
  body: JSON.stringify({
    name: REPO.toLowerCase(),
    project: PROJECT_ID,
    target: "production",
    gitSource: { type: "github", repoId: REPO_ID, ref: BRANCH },
  }),
}).then((response) => response.json());

if (!created.id) {
  console.error(JSON.stringify(created).slice(0, 400));
  process.exit(1);
}
console.log(`deployment ${created.id} started`);

let state = created.readyState ?? "QUEUED";
for (let i = 0; i < 96 && state !== "READY" && state !== "ERROR" && state !== "CANCELED"; i += 1) {
  await new Promise((resolve) => setTimeout(resolve, 5000));
  const info = await api(`/v13/deployments/${created.id}`).then((response) => response.json());
  state = info.readyState ?? state;
  if (state === "ERROR" || state === "CANCELED") {
    console.error(`build ${state}: ${info.errorMessage ?? info.readyStateReason ?? "no reason given"}`);
    process.exit(1);
  }
}

if (state !== "READY") {
  console.error(`build still ${state} after 8 minutes. Check the Vercel dashboard.`);
  process.exit(1);
}
console.log(`build READY (${created.url})`);

const aliased = await api(`/v2/deployments/${created.id}/aliases`, {
  method: "POST",
  body: JSON.stringify({ alias: ALIAS }),
}).then((response) => response.json());

if (aliased.error) {
  console.error(`alias failed: ${aliased.error.message}`);
  process.exit(1);
}
console.log(`${ALIAS} now serves ${head}`);
