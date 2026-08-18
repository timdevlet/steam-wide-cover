// Release helpers driven by npm scripts (see package.json):
//   npm run tag 0.7.0          — bump package.json/package-lock to 0.7.0, commit, and git-tag
//   npm run push               — push main plus the latest release tag to origin
//   npm run tag_and_push 0.7.0 — both of the above
//
// Tags are created bare (`0.7.0`, no leading `v`) to match the repo's existing style, and
// pushed explicitly by name because they are lightweight (`--follow-tags` would skip them).
// Pushing the tag triggers the release build in CI; sync-version.mjs then treats the tag as
// the source of truth for the packaged version.

import { execFileSync, execSync } from "node:child_process";
import { readFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");

function run(cmd) {
  console.log(`$ ${cmd}`);
  execSync(cmd, { cwd: root, stdio: "inherit" });
}

function capture(cmd) {
  return execSync(cmd, { cwd: root, encoding: "utf8" }).trim();
}

function fail(msg) {
  console.error(`release: ${msg}`);
  process.exit(1);
}

function tag(versionArg) {
  if (!versionArg) fail("missing version — usage: npm run tag 0.7.0");
  const version = versionArg.replace(/^v/, "");
  if (!/^\d+\.\d+\.\d+$/.test(version)) fail(`"${versionArg}" is not a semver version like 0.7.0`);
  if (capture(`git tag -l ${version}`)) fail(`tag ${version} already exists`);
  if (capture("git status --porcelain")) fail("working tree is not clean — commit or stash first");
  run(`npm version ${version} --no-git-tag-version`);
  if (capture("git status --porcelain")) {
    run(`git commit -am "chore: bump version to ${version}"`);
  } else {
    console.log(`release: already at ${version}, nothing to commit.`);
  }
  run(`git tag ${version}`);
  return version;
}

function latestTag() {
  try {
    return capture('git describe --tags --abbrev=0 --match "v[0-9]*" --match "[0-9]*"');
  } catch {
    return undefined;
  }
}

// The project-local .env wins over tokens inherited from the shell environment — a stale
// GITHUB_TOKEN exported by ~/.zshrc for another account would otherwise silently shadow
// the token that actually has write access to this repo.
function githubToken() {
  try {
    const env = readFileSync(path.join(root, ".env"), "utf8");
    const match = env.match(/^GITHUB_TOKEN=(.+)$/m);
    const fromFile = match?.[1].trim();
    if (fromFile) return fromFile;
  } catch {
    // no .env — fall through to the environment
  }
  return process.env.GITHUB_TOKEN ?? process.env.GH_TOKEN;
}

// Push one ref. When a GitHub token is available (.env or GITHUB_TOKEN/GH_TOKEN), push over
// HTTPS with a basic-auth header instead of the origin remote — works when SSH auth to
// GitHub is unavailable. The token itself is never printed and never written to git config.
function gitPush(ref) {
  const token = githubToken();
  if (!token) {
    run(`git push origin ${ref}`);
    return;
  }
  // Accept both a bare token and a `user:token` pair.
  const pair = token.includes(":") ? token : `x-access-token:${token}`;
  const httpsUrl = capture("git remote get-url origin")
    .replace(/^git@github\.com:/, "https://github.com/")
    .replace(/^ssh:\/\/git@github\.com\//, "https://github.com/");
  const auth = Buffer.from(pair).toString("base64");
  console.log(`$ git push ${httpsUrl} ${ref} (using GitHub token)`);
  try {
    execFileSync(
      "git",
      [
        "-c",
        "credential.helper=",
        "-c",
        `http.https://github.com/.extraheader=Authorization: Basic ${auth}`,
        "push",
        httpsUrl,
        ref,
      ],
      { cwd: root, stdio: "inherit" },
    );
  } catch {
    // git already printed its error via stdio: inherit; rethrowing would dump the
    // full command line including the auth header.
    fail(`push of ${ref} failed — see git output above`);
  }
}

function push(version) {
  const tagName = version ?? latestTag();
  if (!tagName) fail("no release tag found to push");
  if (!capture(`git tag -l ${tagName}`)) {
    fail(`tag ${tagName} does not exist — create it first with: npm run tag_and_push ${tagName}`);
  }
  gitPush("main");
  gitPush(tagName);
}

const [, , command, versionArg] = process.argv;
switch (command) {
  case "tag":
    tag(versionArg);
    break;
  case "push":
    push(versionArg);
    break;
  case "tag_and_push":
    push(tag(versionArg));
    break;
  default:
    fail(`unknown command "${command ?? ""}" — expected tag, push, or tag_and_push`);
}
