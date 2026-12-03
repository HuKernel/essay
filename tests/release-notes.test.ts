import fs from "node:fs";
import { createRequire } from "node:module";
import path from "node:path";
import { describe, expect, it } from "vitest";

const require = createRequire(import.meta.url);
const { extractReleaseNotes } = require("../tools/extract-release-notes.cjs") as {
  extractReleaseNotes: (changelogText: string, rawVersion?: string) => string;
};

describe("release notes extraction", () => {
  it("extracts matching version section from CHANGELOG.md", () => {
    const sample = [
      "## 0.9.200 - 2026-12-04",
      "",
      "### 新增功能",
      "- 支持中文说明",
      "",
      "## 0.9.199 - 2026-12-03",
      "",
      "- 旧版本记录"
    ].join("\n");

    expect(extractReleaseNotes(sample, "v0.9.200")).toBe("### 新增功能\n- 支持中文说明");
    expect(extractReleaseNotes(sample, "refs/tags/v0.9.199")).toBe("- 旧版本记录");
    expect(extractReleaseNotes(sample, "non-version-ref")).toBe("");
    expect(extractReleaseNotes(sample, "")).toBe("### 新增功能\n- 支持中文说明");
  });

  it("extracts detailed Chinese release notes from repo CHANGELOG.md", () => {
    const changelog = fs.readFileSync(path.resolve(process.cwd(), "CHANGELOG.md"), "utf8");
    const pkg = JSON.parse(fs.readFileSync(path.resolve(process.cwd(), "package.json"), "utf8")) as { version: string };
    const notes = extractReleaseNotes(changelog, `v${pkg.version}`);
    expect(notes).not.toBe("");
    expect(/[\u4e00-\u9fa5]/.test(notes)).toBe(true);
  });
});
