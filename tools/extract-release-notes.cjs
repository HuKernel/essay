const fs = require("node:fs");
const path = require("node:path");

function extractReleaseNotes(changelogText, rawVersion) {
  const version = String(rawVersion || "")
    .trim()
    .replace(/^refs\/tags\//i, "")
    .replace(/^v/i, "");
  const lines = String(changelogText || "").split(/\r?\n/);
  const headingPattern = /^##\s+(\d+\.\d+\.\d+(?:-[0-9A-Za-z.-]+)?)\b/;

  let collecting = false;
  const collected = [];

  for (const line of lines) {
    const match = line.match(headingPattern);
    if (match) {
      if (collecting) break;
      if (!version || match[1] === version) {
        collecting = true;
        continue;
      }
    } else if (collecting) {
      collected.push(line);
    }
  }

  return collected.join("\n").trim();
}

if (require.main === module) {
  const versionArg = process.argv[2] || process.env.GITHUB_REF_NAME || "";
  const outArg = process.argv[3] || "release-notes.md";
  const changelog = fs.readFileSync(path.resolve(process.cwd(), "CHANGELOG.md"), "utf8");
  let notes = extractReleaseNotes(changelog, versionArg);
  if (!notes) {
    notes = extractReleaseNotes(changelog, "");
  }
  const output = notes || `### 随记 ${versionArg || ""}`.trim();
  fs.writeFileSync(path.resolve(process.cwd(), outArg), `${output}\n`, "utf8");
}

module.exports = { extractReleaseNotes };
