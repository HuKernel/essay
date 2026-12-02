import fs from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";
import { DATA_MIGRATION_ENTRIES } from "../src/main/note-transfer";

describe("NSIS 卸载缓存与数据清理脚本", () => {
  const scriptPath = path.resolve(process.cwd(), "assets/installer.nsh");
  const raw = fs.readFileSync(scriptPath);
  const text = raw.toString("utf8").replace(/^\uFEFF/, "");

  it("使用 UTF-8 BOM 编码以保证中文卸载页在英文 CI runner 下不乱码", () => {
    expect(Array.from(raw.subarray(0, 3))).toEqual([0xef, 0xbb, 0xbf]);
  });

  it("仅在交互式卸载（非更新、非静默）默认不勾选清理数据复选框", () => {
    expect(text).toContain("!ifdef BUILD_UNINSTALLER");
    expect(text).toContain("!macro customUnWelcomePage");
    expect(text).toContain("NSD_CreateCheckbox");
    expect(text).toContain("StrCpy $CleanDataChecked \"${BST_UNCHECKED}\"");
    expect(text).toContain("${ifNot} ${isUpdated}");
    expect(text).toContain("$CleanDataChecked == ${BST_CHECKED}");
  });

  it("勾选后清理默认 AppData/LocalAppData 缓存，且自定义数据目录只清内部衍生数据", () => {
    expect(text).toContain('RMDir /r "$APPDATA\\${APP_FILENAME}"');
    expect(text).toContain('RMDir /r "$LOCALAPPDATA\\suiji-updater"');

    // 自定义目录严格只删除随记管理项并仅用空目录 RMDir 收尾，避免误删用户外部文件
    for (const entry of DATA_MIGRATION_ENTRIES) {
      expect(text).toContain(`$CustomDataRootDir\\${entry}`);
    }
    expect(text).not.toContain('RMDir /r "$CustomDataRootDir"');
    expect(text).toContain('RMDir "$CustomDataRootDir"');
  });
});
