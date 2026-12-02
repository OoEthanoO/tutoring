// Runs as npm's "version" step of `npm run release:*`, after package.json has the new
// version and before the release commit: refuses a website version with no release
// notes in src/data/releases.json, which YanBot posts in #updates.
import { readFileSync } from "node:fs";

const version = JSON.parse(readFileSync(new URL("../package.json", import.meta.url), "utf8")).version;
const { releases } = JSON.parse(readFileSync(new URL("../src/data/releases.json", import.meta.url), "utf8"));
const entry = releases.find((release) => release.product === "website" && release.version === version);
if (!entry || !Array.isArray(entry.notes) || entry.notes.length === 0) {
  console.error(
    `No release notes for website ${version} in src/data/releases.json. Add them (newest first), commit, then run the release again.`
  );
  process.exit(1);
}
console.log(`Release notes for website ${version}: ${entry.notes.length}.`);
