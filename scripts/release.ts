import { spawnSync } from "node:child_process";
import { readFileSync, writeFileSync } from "node:fs";
import { cancel, confirm, intro, isCancel, log, note, outro, select, text } from "@clack/prompts";

type Bump = "patch" | "minor" | "major";

function fail(message: string): never {
	log.error(message);
	process.exit(1);
}

function run(command: string, args: string[], options: { capture?: boolean } = {}) {
	const result = spawnSync(command, args, {
		stdio: options.capture ? ["ignore", "pipe", "pipe"] : "inherit",
		encoding: "utf8",
	});
	return result;
}

function runOrFail(command: string, args: string[], message: string) {
	const result = run(command, args);
	if (result.status !== 0) {
		fail(message);
	}
}

function bumpVersion(version: string, bump: Bump): string {
	const match = /^(\d+)\.(\d+)\.(\d+)$/.exec(version);
	if (!match) {
		fail(`Current version "${version}" is not a plain semver version.`);
	}
	const [major, minor, patch] = match.slice(1).map(Number);
	if (bump === "major") return `${major + 1}.0.0`;
	if (bump === "minor") return `${major}.${minor + 1}.0`;
	return `${major}.${minor}.${patch + 1}`;
}

function parseVersion(version: string): [number, number, number] | null {
	const match = /^(\d+)\.(\d+)\.(\d+)$/.exec(version);
	if (!match) return null;
	return [Number(match[1]), Number(match[2]), Number(match[3])];
}

function compareVersions(a: string, b: string): number {
	const left = parseVersion(a);
	const right = parseVersion(b);
	if (!left || !right) return 0;
	for (let i = 0; i < 3; i++) {
		if (left[i] !== right[i]) return left[i] - right[i];
	}
	return 0;
}

function readJson(path: string) {
	try {
		return JSON.parse(readFileSync(path, "utf8"));
	} catch (error) {
		fail(`Cannot read ${path}: ${String(error)}`);
	}
}

function writeJson(path: string, data: unknown) {
	writeFileSync(path, `${JSON.stringify(data, null, "\t")}\n`);
}

intro("Release");

const status = run("git", ["status", "--porcelain"], { capture: true });
if (status.status !== 0) {
	fail("This folder is not a git repository.");
}
if (status.stdout.trim() !== "") {
	fail("The working tree is not clean. Commit or stash your changes first.");
}

const pkg = readJson("package.json");
const jsr = readJson("jsr.json");
const currentVersion: string = pkg.version;

if (typeof currentVersion !== "string") {
	fail("package.json has no version.");
}
if (jsr.version !== currentVersion) {
	log.warn(`jsr.json version (${jsr.version}) differs from package.json (${currentVersion}). Both will be set to the new version.`);
}

const bump = await select({
	message: "Select the version bump",
	options: [
		{ value: "patch", label: "patch", hint: bumpVersion(currentVersion, "patch") },
		{ value: "minor", label: "minor", hint: bumpVersion(currentVersion, "minor") },
		{ value: "major", label: "major", hint: bumpVersion(currentVersion, "major") },
		{ value: "custom", label: "custom", hint: "enter an explicit version" },
	],
});
if (isCancel(bump)) {
	cancel("Release cancelled.");
	process.exit(0);
}

let nextVersion: string;
if (bump === "custom") {
	const entered = await text({
		message: `Enter the explicit version (current: ${currentVersion})`,
		placeholder: currentVersion,
		validate(value) {
			const version = value?.trim() ?? "";
			if (!parseVersion(version)) return "Use a plain semver version, for example 3.0.0.";
			if (compareVersions(version, currentVersion) <= 0) return `Version must be greater than ${currentVersion}.`;
		},
	});
	if (isCancel(entered)) {
		cancel("Release cancelled.");
		process.exit(0);
	}
	nextVersion = entered.trim();
} else {
	nextVersion = bumpVersion(currentVersion, bump as Bump);
}

if (run("git", ["rev-parse", "-q", "--verify", `refs/tags/${nextVersion}`], { capture: true }).status === 0) {
	fail(`Tag ${nextVersion} already exists.`);
}

const proceed = await confirm({
	message: `Release ${currentVersion} -> ${nextVersion}? This commits, tags, pushes and creates a GitHub release.`,
	initialValue: false,
});
if (isCancel(proceed) || !proceed) {
	cancel("Release cancelled.");
	process.exit(0);
}

pkg.version = nextVersion;
jsr.version = nextVersion;
writeJson("package.json", pkg);
writeJson("jsr.json", jsr);

log.step("Updating bun.lock");
const install = run("bun", ["install"]);
if (install.status !== 0) {
	run("git", ["checkout", "--", "package.json", "jsr.json", "bun.lock"]);
	fail("bun install failed. Reverted version files.");
}

runOrFail("git", ["add", "package.json", "jsr.json", "bun.lock"], "git add failed.");
runOrFail("git", ["commit", "-m", `chore(release): ${nextVersion}`], "git commit failed.");
runOrFail("git", ["tag", "-a", nextVersion, "-m", `Release ${nextVersion}`], "git tag failed.");

log.step(`Pushing commit and tag ${nextVersion}`);
const push = run("git", ["push", "--atomic", "origin", "HEAD", nextVersion]);
if (push.status !== 0) {
	fail(`Push failed. The commit and tag ${nextVersion} exist locally. Push them, then run: gh release create ${nextVersion} --title ${nextVersion} --generate-notes --latest`);
}

const ghVersion = run("gh", ["--version"], { capture: true });
if (ghVersion.status !== 0) {
	fail(`gh CLI is not available. Run: gh release create ${nextVersion} --title ${nextVersion} --generate-notes --latest`);
}

log.step(`Creating GitHub release ${nextVersion}`);
const release = run("gh", ["release", "create", nextVersion, "--title", nextVersion, "--generate-notes", "--latest"]);
if (release.status !== 0) {
	fail(`GitHub release was not created. Run: gh release create ${nextVersion} --title ${nextVersion} --generate-notes --latest`);
}

note(`Pushed tag ${nextVersion} and created the GitHub release. The release notes list all changes since the last release.`, "Release done");
outro(`Released ${nextVersion}`);
