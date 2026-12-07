// @vitest-environment jsdom
import { act, createElement } from "react";
import { createRoot } from "react-dom/client";
import { describe, expect, it, vi } from "vitest";
import { buildApplicationMenuTemplate } from "../src/main/app-shell";
import { DEFAULT_SETTINGS, publicSettings, sanitizeStoredSettings } from "../src/main/security";
import {
  buildGitHubReleaseFileUrl,
  buildGitHubTargetUrl,
  buildReleaseTagUrl,
  createInitialUpdateState,
  DIRECT_GITHUB_SOURCE,
  DOMESTIC_UPDATE_MIRRORS,
  formatUpdateError,
  getUpdateCheckSources,
  getUpdateDownloadSources,
  GITHUB_LATEST_RELEASE_URL,
  normalizeCustomProxyPrefix,
  normalizeReleaseNotes,
  parseAtomLatestRelease,
  parseLatestReleaseJson,
  parseLatestReleaseTagJson
} from "../src/shared/update";
import { AboutModal } from "../src/renderer/components/AboutModal";
import { TopBar } from "../src/renderer/components/TopBar";
import { UpdateBanner } from "../src/renderer/components/UpdateBanner";

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

describe("应用更新工具与配置", () => {
  it("正确生成 GitHub Release 标签链接并兜底非法版本号", () => {
    expect(buildReleaseTagUrl("0.9.126")).toBe("https://github.com/HuKernel/essay/releases/tag/v0.9.126");
    expect(buildReleaseTagUrl("v1.2.3-beta.1")).toBe("https://github.com/HuKernel/essay/releases/tag/v1.2.3-beta.1");
    expect(buildReleaseTagUrl("")).toBe(GITHUB_LATEST_RELEASE_URL);
    expect(buildReleaseTagUrl("invalid/tag")).toBe(GITHUB_LATEST_RELEASE_URL);
    expect(buildReleaseTagUrl(null)).toBe(GITHUB_LATEST_RELEASE_URL);
  });

  it("把 HTML 或分段 Release Notes 转成可读纯文本", () => {
    expect(normalizeReleaseNotes("<p>更新说明：</p><ul><li>支持折叠块</li><li>修复&amp;优化</li></ul>")).toBe(
      "更新说明：\n\n• 支持折叠块\n• 修复&优化"
    );
    expect(
      normalizeReleaseNotes([
        { version: "0.9.126", note: "<p>接入自动更新</p>" },
        { version: "0.9.125", note: "重做折叠块" }
      ])
    ).toBe("v0.9.126\n接入自动更新\n\nv0.9.125\n重做折叠块");
    expect(normalizeReleaseNotes(null)).toBe("");
  });

  it("映射常见网络、超时与未发布 Release 错误", () => {
    expect(formatUpdateError(new Error("HttpError: 404 Not Found"))).toContain("尚未在 GitHub Releases 找到");
    expect(formatUpdateError(new Error("Request timed out"))).toContain("连接 GitHub 超时");
    expect(formatUpdateError(new Error("net::ERR_INTERNET_DISCONNECTED"))).toContain("无法连接 GitHub");
    expect(formatUpdateError(new Error("sha512 checksum mismatch"))).toContain("校验失败");
  });

  it("设置项默认开启自动检查更新与国内镜像加速并支持关闭持久化", () => {
    expect(DEFAULT_SETTINGS.autoCheckUpdates).toBe(true);
    expect(DEFAULT_SETTINGS.updateProxyEnabled).toBe(true);
    expect(sanitizeStoredSettings({}).autoCheckUpdates).toBe(true);
    expect(sanitizeStoredSettings({}).updateProxyEnabled).toBe(true);
    const disabled = sanitizeStoredSettings({ autoCheckUpdates: false, updateProxyEnabled: false });
    expect(disabled.autoCheckUpdates).toBe(false);
    expect(disabled.updateProxyEnabled).toBe(false);
    const pub = publicSettings(disabled, null);
    expect(pub.autoCheckUpdates).toBe(false);
    expect(pub.updateProxyEnabled).toBe(false);
  });

  it("按默认国内代理与直连兜底顺序生成检查与下载通道列表并正确拼接 GitHub 地址", () => {
    const checkSources = getUpdateCheckSources(true);
    expect(checkSources.length).toBe(DOMESTIC_UPDATE_MIRRORS.length + 1);
    expect(checkSources[0]?.supportsAtom).toBe(true);
    expect(checkSources[checkSources.length - 1]).toEqual(DIRECT_GITHUB_SOURCE);

    const downloadSources = getUpdateDownloadSources(true);
    expect(downloadSources[0]?.id).toBe("ghfast");
    expect(downloadSources[downloadSources.length - 1]).toEqual(DIRECT_GITHUB_SOURCE);

    expect(getUpdateCheckSources(false)).toEqual([DIRECT_GITHUB_SOURCE]);
    expect(getUpdateDownloadSources(false)).toEqual([DIRECT_GITHUB_SOURCE]);

    expect(buildGitHubTargetUrl(downloadSources[0], "/HuKernel/essay/releases.atom")).toBe(
      "https://ghfast.top/https://github.com/HuKernel/essay/releases.atom"
    );
    expect(
      buildGitHubReleaseFileUrl(downloadSources[0], "HuKernel", "essay", "v0.9.130", "suiji-Setup-0.9.130.exe")
    ).toBe("https://ghfast.top/https://github.com/HuKernel/essay/releases/download/v0.9.130/suiji-Setup-0.9.130.exe");
    expect(buildGitHubReleaseFileUrl(DIRECT_GITHUB_SOURCE, "HuKernel", "essay", "v0.9.130", "latest.yml")).toBe(
      "https://github.com/HuKernel/essay/releases/download/v0.9.130/latest.yml"
    );

    expect(normalizeCustomProxyPrefix("https://custom.proxy.example///")).toBe("https://custom.proxy.example/");
    expect(normalizeCustomProxyPrefix("ftp://invalid.example")).toBe("");
    const withCustomCheck = getUpdateCheckSources(true, "https://custom.proxy.example");
    expect(withCustomCheck[0]?.id).toBe("custom");
    expect(withCustomCheck[0]?.proxyPrefix).toBe("https://custom.proxy.example/");
    const withCustomDownload = getUpdateDownloadSources(true, "https://custom.proxy.example/");
    expect(withCustomDownload[0]?.id).toBe("custom");
    expect(getUpdateDownloadSources(false, "https://custom.proxy.example/")).toEqual([DIRECT_GITHUB_SOURCE]);
  });

  it("从 releases.atom XML 与 latest JSON 提取正式版标签和中文更新说明", () => {
    const atomXml = `
      <feed>
        <entry>
          <id>tag:github.com,2008:Repository/1/v0.9.131-beta.1</id>
          <link rel="alternate" type="text/html" href="https://github.com/HuKernel/essay/releases/tag/v0.9.131-beta.1"/>
          <title>v0.9.131-beta.1</title>
          <content type="html">&lt;p&gt;测试版&lt;/p&gt;</content>
        </entry>
        <entry>
          <id>tag:github.com,2008:Repository/1/v0.9.130</id>
          <link rel="alternate" type="text/html" href="https://github.com/HuKernel/essay/releases/tag/v0.9.130"/>
          <title>v0.9.130</title>
          <content type="html">&lt;ul&gt;&lt;li&gt;默认接入国内代理加速&lt;/li&gt;&lt;li&gt;收窄左侧边栏&lt;/li&gt;&lt;/ul&gt;</content>
        </entry>
      </feed>
    `;
    const parsedStable = parseAtomLatestRelease(atomXml);
    expect(parsedStable).toEqual({
      tag: "v0.9.130",
      releaseNotes: "• 默认接入国内代理加速\n• 收窄左侧边栏"
    });
    expect(parseAtomLatestRelease(atomXml, { allowPrerelease: true })?.tag).toBe("v0.9.131-beta.1");
    expect(parseLatestReleaseTagJson('{"tag_name":"v0.9.130"}')).toBe("v0.9.130");
    expect(parseLatestReleaseTagJson("<html>not json</html>")).toBeNull();
    expect(
      parseLatestReleaseJson('{"tag_name":"v0.9.131","body":"### 新增功能\\n- **本地图片**：支持右键菜单"}')
    ).toEqual({
      tag: "v0.9.131",
      releaseNotes: "### 新增功能\n- **本地图片**：支持右键菜单"
    });
    expect(parseLatestReleaseJson('{"tag_name":"v0.9.131-beta.1","prerelease":true}')).toBeNull();
  });

  it("帮助菜单提供检查更新入口并触发回调", () => {
    const onCheckUpdates = vi.fn();
    const template = buildApplicationMenuTemplate({
      appQuit: vi.fn(),
      hideWindow: vi.fn(),
      onAbout: vi.fn(),
      onCheckUpdates,
      onClipboardNote: vi.fn(async () => null),
      reloadWindow: vi.fn(async () => undefined),
      sendMenu: vi.fn(),
      showWindow: vi.fn()
    });
    const helpMenu = template.find((item) => item.label === "帮助");
    const checkItem = (helpMenu?.submenu as Array<{ label?: string; click?: () => void }>).find(
      (item) => item.label === "检查更新..."
    );
    expect(checkItem).toBeTruthy();
    checkItem?.click?.();
    expect(onCheckUpdates).toHaveBeenCalledOnce();
  });
});

describe("更新通知 UI 与顶栏状态胶囊", () => {
  it("发现新版时渲染更新说明并区分安装包与便携版动作", () => {
    const host = document.createElement("div");
    document.body.appendChild(host);
    const root = createRoot(host);
    const onDownload = vi.fn();
    const onOpenRelease = vi.fn();
    const onDismiss = vi.fn();

    const base = {
      ...createInitialUpdateState("0.9.125", true),
      phase: "available" as const,
      latestVersion: "0.9.126",
      releaseNotes: "• 新增 GitHub 更新提醒"
    };

    act(() => {
      root.render(
        createElement(UpdateBanner, {
          updateState: base,
          visible: true,
          onCheckAgain: vi.fn(),
          onDownload,
          onInstall: vi.fn(),
          onOpenRelease,
          onDismiss
        })
      );
    });

    expect(host.textContent).toContain("发现新版本 v0.9.126");
    expect(host.textContent).toContain("新增 GitHub 更新提醒");
    const downloadBtn = Array.from(host.querySelectorAll("button")).find((btn) =>
      btn.textContent?.includes("下载更新")
    );
    expect(downloadBtn).toBeTruthy();
    act(() => {
      downloadBtn?.click();
    });
    expect(onDownload).toHaveBeenCalledOnce();

    // 便携版不支持自动覆盖更新：应直接展示前往 GitHub 下载主按钮
    act(() => {
      root.render(
        createElement(UpdateBanner, {
          updateState: { ...base, canAutoUpdate: false },
          visible: true,
          onCheckAgain: vi.fn(),
          onDownload,
          onInstall: vi.fn(),
          onOpenRelease,
          onDismiss
        })
      );
    });
    const githubBtn = Array.from(host.querySelectorAll("button")).find((btn) =>
      btn.textContent?.includes("前往 GitHub 下载")
    );
    expect(githubBtn).toBeTruthy();
    act(() => {
      githubBtn?.click();
    });
    expect(onOpenRelease).toHaveBeenCalledOnce();

    act(() => {
      root.unmount();
    });
    host.remove();
  });

  it("下载就绪后提示立即重启安装，TopBar 同步显示更新胶囊", () => {
    const host = document.createElement("div");
    document.body.appendChild(host);
    const root = createRoot(host);
    const onInstall = vi.fn();
    const onOpenUpdate = vi.fn();

    const downloaded = {
      ...createInitialUpdateState("0.9.125", true),
      phase: "downloaded" as const,
      latestVersion: "0.9.126",
      progressPercent: 100
    };

    act(() => {
      root.render(
        createElement(
          "div",
          null,
          createElement(TopBar, {
            saveState: "saved",
            lastEditedText: "",
            updateState: downloaded,
            onOpenUpdate,
            canGoBack: false,
            onGoBack: vi.fn(),
            canGoForward: false,
            onGoForward: vi.fn(),
            showSidebarToggle: false,
            onToggleSidebar: vi.fn(),
            formatOpen: false,
            onToggleFormat: vi.fn(),
            infoOpen: false,
            onToggleInfo: vi.fn()
          }),
          createElement(UpdateBanner, {
            updateState: downloaded,
            visible: true,
            onCheckAgain: vi.fn(),
            onDownload: vi.fn(),
            onInstall,
            onOpenRelease: vi.fn(),
            onDismiss: vi.fn()
          })
        )
      );
    });

    const pill = host.querySelector(".topbar-update-pill") as HTMLButtonElement | null;
    expect(pill).toBeTruthy();
    expect(pill?.textContent).toContain("重启更新 v0.9.126");
    act(() => {
      pill?.click();
    });
    expect(onOpenUpdate).toHaveBeenCalledOnce();

    const installBtn = Array.from(host.querySelectorAll("button")).find((btn) =>
      btn.textContent?.includes("立即重启安装")
    );
    expect(installBtn).toBeTruthy();
    act(() => {
      installBtn?.click();
    });
    expect(onInstall).toHaveBeenCalledOnce();

    act(() => {
      root.unmount();
    });
    host.remove();
  });

  it("关于随记弹窗正常渲染品牌标识、版本号与快捷操作", () => {
    const host = document.createElement("div");
    document.body.appendChild(host);
    const root = createRoot(host);
    const onCheckUpdates = vi.fn();
    const onOpenShortcuts = vi.fn();
    const onClose = vi.fn();

    act(() => {
      root.render(
        createElement(AboutModal, {
          version: "0.9.127",
          updateState: createInitialUpdateState("0.9.127", true),
          onCheckUpdates,
          onDownloadUpdate: vi.fn(),
          onInstallUpdate: vi.fn(),
          onOpenReleasePage: vi.fn(),
          onOpenGitHub: vi.fn(),
          onOpenShortcuts,
          onClose
        })
      );
    });

    expect(host.querySelector('.modal.about-modal[aria-label="关于随记"]')).toBeTruthy();
    expect(host.querySelector(".about-logo-svg")).toBeTruthy();
    expect(host.textContent).toContain("v0.9.127");
    expect(host.textContent).toContain("HuKernel/essay");

    const checkBtn = Array.from(host.querySelectorAll("button")).find((btn) => btn.textContent?.includes("检查更新"));
    act(() => {
      checkBtn?.click();
    });
    expect(onCheckUpdates).toHaveBeenCalledOnce();

    const shortcutsBtn = Array.from(host.querySelectorAll("button")).find((btn) => btn.textContent?.includes("快捷键"));
    act(() => {
      shortcutsBtn?.click();
    });
    expect(onClose).toHaveBeenCalledOnce();
    expect(onOpenShortcuts).toHaveBeenCalledOnce();

    act(() => {
      root.unmount();
    });
    host.remove();
  });

  it("更新横幅在下载阶段展示当前加速通道与速度信息", () => {
    const host = document.createElement("div");
    document.body.appendChild(host);
    const root = createRoot(host);

    act(() => {
      root.render(
        createElement(UpdateBanner, {
          updateState: {
            ...createInitialUpdateState("0.9.130", true),
            phase: "downloading",
            latestVersion: "0.9.131",
            activeMirrorLabel: "国内加速 (ghfast.top)",
            progressPercent: 42,
            transferredBytes: 42 * 1024 * 1024,
            totalBytes: 100 * 1024 * 1024,
            bytesPerSecond: 8 * 1024 * 1024
          },
          visible: true,
          onCheckAgain: vi.fn(),
          onDownload: vi.fn(),
          onInstall: vi.fn(),
          onOpenRelease: vi.fn(),
          onDismiss: vi.fn()
        })
      );
    });

    expect(host.textContent).toContain("正在下载新版本 v0.9.131");
    expect(host.textContent).toContain("国内加速 (ghfast.top)");

    act(() => {
      root.unmount();
    });
    host.remove();
  });
});
