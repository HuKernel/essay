import { EventEmitter } from "node:events";
import { beforeEach, describe, expect, it, vi } from "vitest";

const VALID_LATEST_YML = [
  "version: 0.9.131",
  "files:",
  "  - url: suiji-Setup-0.9.131.exe",
  "    sha512: abc123==",
  "    size: 150000000",
  "path: suiji-Setup-0.9.131.exe",
  "sha512: abc123==",
  "releaseDate: '2026-12-04T02:00:00.000Z'"
].join("\n");

const ATOM_XML = `
<feed>
  <entry>
    <id>tag:github.com,2008:Repository/1/v0.9.131</id>
    <link rel="alternate" type="text/html" href="https://github.com/HuKernel/essay/releases/tag/v0.9.131"/>
    <title>v0.9.131</title>
    <content type="html">&lt;p&gt;国内更新加速测试&lt;/p&gt;</content>
  </entry>
</feed>
`;

const mockState = vi.hoisted(() => ({
  proxyEnabled: true,
  feedOptions: null as any,
  providerInstance: null as any,
  httpRequest: vi.fn(),
  checkForUpdates: vi.fn(),
  downloadUpdate: vi.fn(),
  quitAndInstall: vi.fn(),
  emitter: null as EventEmitter | null
}));

vi.mock("electron", () => ({
  app: {
    getVersion: () => "0.9.130",
    isPackaged: true
  },
  Notification: class {
    on() {}
    show() {}
    static isSupported() {
      return false;
    }
  }
}));

vi.mock("electron-updater", async () => {
  const { Provider } = await vi.importActual<typeof import("electron-updater/out/providers/Provider")>(
    "electron-updater/out/providers/Provider"
  );
  const { EventEmitter: NodeEventEmitter } = await import("node:events");
  const emitter = new NodeEventEmitter();
  mockState.emitter = emitter;

  class MockCancellationToken extends NodeEventEmitter {
    private _cancelled = false;
    get cancelled() {
      return this._cancelled;
    }
    cancel() {
      this._cancelled = true;
      this.emit("cancel");
    }
    dispose() {}
  }

  const autoUpdater = Object.assign(emitter, {
    autoDownload: false,
    autoInstallOnAppQuit: false,
    allowPrerelease: false,
    fullChangelog: false,
    logger: null,
    setFeedURL(options: any) {
      mockState.feedOptions = options;
      const ProviderCtor = options.updateProvider;
      mockState.providerInstance = new ProviderCtor(options, autoUpdater, {
        isUseMultipleRangeRequest: true,
        platform: "win32",
        executor: {
          request: (...args: any[]) => mockState.httpRequest(...args)
        }
      });
    },
    checkForUpdates: () => mockState.checkForUpdates(),
    downloadUpdate: (token?: unknown) => mockState.downloadUpdate(token),
    quitAndInstall: (...args: any[]) => mockState.quitAndInstall(...args)
  });

  return {
    Provider,
    CancellationToken: MockCancellationToken,
    autoUpdater
  };
});

import { createUpdaterController } from "../src/main/updater";

describe("createUpdaterController 国内镜像故障切换", () => {
  beforeEach(() => {
    mockState.proxyEnabled = true;
    mockState.feedOptions = null;
    mockState.providerInstance = null;
    mockState.httpRequest.mockReset();
    mockState.checkForUpdates.mockReset();
    mockState.downloadUpdate.mockReset();
    mockState.quitAndInstall.mockReset();
    mockState.emitter?.removeAllListeners();
  });

  function makeController() {
    return createUpdaterController({
      getMainWindow: () => null,
      showMainWindow: () => undefined,
      prepareForInstall: async () => true,
      rollbackInstallFlags: () => undefined,
      openExternalUrl: async () => true,
      writeDebugLog: () => undefined,
      isUpdateProxyEnabled: () => mockState.proxyEnabled
    });
  }

  it("第一个国内镜像失败时自动切换下一镜像并携带中文更新说明", async () => {
    mockState.httpRequest.mockImplementation(async (options: { hostname?: string; path?: string }) => {
      const target = `${options.hostname ?? ""}${options.path ?? ""}`;
      if (target.includes("gh-proxy.org")) {
        throw new Error("502 Bad Gateway");
      }
      if (target.includes("gh-proxy.com") && target.includes("releases.atom")) {
        return ATOM_XML;
      }
      if (target.includes("gh-proxy.com") && target.includes("latest.yml")) {
        return VALID_LATEST_YML;
      }
      throw new Error(`unexpected URL: ${target}`);
    });

    mockState.checkForUpdates.mockImplementation(async () => {
      const info = await mockState.providerInstance.getLatestVersion();
      mockState.emitter?.emit("update-available", info);
      return { isUpdateAvailable: true, updateInfo: info, versionInfo: info };
    });

    const controller = makeController();
    const state = await controller.checkForUpdates({ silent: false });

    expect(mockState.providerInstance.isUseMultipleRangeRequest).toBe(false);
    expect(state.phase).toBe("available");
    expect(state.latestVersion).toBe("0.9.131");
    expect(state.releaseNotes).toContain("国内更新加速测试");
    expect(state.activeMirrorLabel).toBe("国内加速 (gh-proxy.com)");
  });

  it("所有国内镜像均异常时自动回退至 GitHub 官方直连", async () => {
    mockState.httpRequest.mockImplementation(async (options: { hostname?: string; path?: string }) => {
      const target = `${options.hostname ?? ""}${options.path ?? ""}`;
      if (options.hostname && options.hostname !== "github.com") {
        throw new Error("mirror offline");
      }
      if (target.includes("releases.atom")) return ATOM_XML;
      if (target.includes("latest.yml")) return VALID_LATEST_YML;
      throw new Error(`unexpected URL: ${target}`);
    });

    mockState.checkForUpdates.mockImplementation(async () => {
      const info = await mockState.providerInstance.getLatestVersion();
      mockState.emitter?.emit("update-available", info);
      return { isUpdateAvailable: true, updateInfo: info, versionInfo: info };
    });

    const controller = makeController();
    const state = await controller.checkForUpdates({ silent: false });

    expect(state.phase).toBe("available");
    expect(state.activeMirrorLabel).toBe("GitHub 官方直连");
  });

  it("下载安装包时遇到镜像报错可无感切换下一个节点继续下载", async () => {
    mockState.httpRequest.mockImplementation(async (options: { hostname?: string; path?: string }) => {
      const target = `${options.hostname ?? ""}${options.path ?? ""}`;
      if (target.includes("gh-proxy.org") && target.includes("releases.atom")) return ATOM_XML;
      if (target.includes("gh-proxy.org") && target.includes("latest.yml")) return VALID_LATEST_YML;
      throw new Error(`unexpected URL: ${target}`);
    });

    let resolvedUpdateInfo: any = null;
    mockState.checkForUpdates.mockImplementation(async () => {
      resolvedUpdateInfo = await mockState.providerInstance.getLatestVersion();
      mockState.emitter?.emit("update-available", resolvedUpdateInfo);
      return { isUpdateAvailable: true, updateInfo: resolvedUpdateInfo, versionInfo: resolvedUpdateInfo };
    });

    const attemptedUrls: string[] = [];
    mockState.downloadUpdate.mockImplementation(async () => {
      const files = mockState.providerInstance.resolveFiles(resolvedUpdateInfo);
      const downloadUrl = files[0].url.href;
      attemptedUrls.push(downloadUrl);
      if (downloadUrl.includes("ghfast.top")) {
        const err = new Error("net::ERR_CONNECTION_RESET");
        mockState.emitter?.emit("error", err);
        throw err;
      }
      mockState.emitter?.emit("update-downloaded", { ...resolvedUpdateInfo, downloadedFile: "C:/tmp/setup.exe" });
      return ["C:/tmp/setup.exe"];
    });

    const controller = makeController();
    await controller.checkForUpdates({ silent: false });
    const downloadedState = await controller.downloadUpdate();

    expect(attemptedUrls).toEqual([
      "https://ghfast.top/https://github.com/HuKernel/essay/releases/download/v0.9.131/suiji-Setup-0.9.131.exe",
      "https://gh-proxy.org/https://github.com/HuKernel/essay/releases/download/v0.9.131/suiji-Setup-0.9.131.exe"
    ]);
    expect(downloadedState.phase).toBe("downloaded");
    expect(downloadedState.activeMirrorLabel).toBe("国内加速 (gh-proxy.org)");
    expect(downloadedState.errorMessage).toBeNull();
  });

  it("关闭国内镜像开关后仅通过 GitHub 官方直连下载", async () => {
    mockState.proxyEnabled = false;
    mockState.httpRequest.mockImplementation(async (options: { hostname?: string; path?: string }) => {
      expect(options.hostname).toBe("github.com");
      const target = `${options.hostname ?? ""}${options.path ?? ""}`;
      if (target.includes("releases.atom")) return ATOM_XML;
      if (target.includes("latest.yml")) return VALID_LATEST_YML;
      throw new Error(`unexpected URL: ${target}`);
    });

    let resolvedUpdateInfo: any = null;
    mockState.checkForUpdates.mockImplementation(async () => {
      resolvedUpdateInfo = await mockState.providerInstance.getLatestVersion();
      mockState.emitter?.emit("update-available", resolvedUpdateInfo);
      return { isUpdateAvailable: true, updateInfo: resolvedUpdateInfo, versionInfo: resolvedUpdateInfo };
    });

    const controller = makeController();
    const checked = await controller.checkForUpdates({ silent: false });
    expect(checked.activeMirrorLabel).toBe("GitHub 官方直连");

    const files = mockState.providerInstance.resolveFiles(resolvedUpdateInfo);
    expect(files[0].url.href).toBe(
      "https://github.com/HuKernel/essay/releases/download/v0.9.131/suiji-Setup-0.9.131.exe"
    );
  });
});
