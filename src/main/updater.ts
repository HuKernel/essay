import { app, Notification, type BrowserWindow } from "electron";
import type { OutgoingHttpHeaders } from "node:http";
import { URL } from "node:url";
import {
  autoUpdater,
  CancellationToken,
  Provider,
  type AppUpdater,
  type ResolvedUpdateFileInfo,
  type UpdateInfo
} from "electron-updater";
import { parseUpdateInfo, type ProviderRuntimeOptions } from "electron-updater/out/providers/Provider";
import {
  buildGitHubReleaseFileUrl,
  buildGitHubTargetUrl,
  buildReleaseTagUrl,
  createInitialUpdateState,
  DIRECT_GITHUB_SOURCE,
  formatUpdateError,
  getUpdateCheckSources,
  getUpdateDownloadSources,
  GITHUB_LATEST_RELEASE_URL,
  GITHUB_REPO_NAME,
  GITHUB_REPO_OWNER,
  normalizeReleaseNotes,
  parseAtomLatestRelease,
  parseLatestReleaseJson,
  type AppUpdateState,
  type UpdateMirrorSource
} from "../shared/update.js";

const STARTUP_CHECK_DELAY_MS = 6000;
const PER_SOURCE_CHECK_TIMEOUT_MS = 7500;
const CHECK_TIMEOUT_MS = 35_000;
const DOWNLOAD_STALL_TIMEOUT_MS = 20_000;
const DOWNLOAD_STALL_CHECK_INTERVAL_MS = 2000;
const PROGRESS_THROTTLE_MS = 180;

type GitHubMirrorUpdateInfo = UpdateInfo & {
  tag: string;
};

type UpdaterControllerDeps = {
  getMainWindow: () => BrowserWindow | null;
  showMainWindow: () => void;
  prepareForInstall: () => Promise<boolean>;
  rollbackInstallFlags: () => void;
  openExternalUrl: (url: string) => Promise<boolean>;
  writeDebugLog: (message: string) => void;
  isUpdateProxyEnabled?: () => boolean;
  getCustomUpdateProxy?: () => string;
};

async function raceWithTimeout<T>(promise: Promise<T>, timeoutMs: number, onTimeout?: () => void): Promise<T> {
  let timer: NodeJS.Timeout | null = null;
  try {
    return await Promise.race([
      promise,
      new Promise<never>((_resolve, reject) => {
        timer = setTimeout(() => {
          onTimeout?.();
          reject(new Error("Request timed out"));
        }, timeoutMs);
      })
    ]);
  } finally {
    if (timer) clearTimeout(timer);
  }
}

export function createUpdaterController(deps: UpdaterControllerDeps) {
  const currentVersion = app.getVersion();
  const isPackaged = app.isPackaged;
  const isPortable = Boolean(process.env.PORTABLE_EXECUTABLE_DIR);
  const canAutoUpdate = isPackaged && !isPortable;

  let state: AppUpdateState = createInitialUpdateState(currentVersion, canAutoUpdate);
  let checkPromise: Promise<AppUpdateState> | null = null;
  let downloadPromise: Promise<AppUpdateState> | null = null;
  let startupTimer: NodeJS.Timeout | null = null;
  let notifiedVersion = "";
  let lastProgressEmitAt = 0;
  let lastProgressPercent = -1;
  let lastDownloadActivityAt = 0;
  let lastDownloadedBytes = 0;
  let suppressingErrorEvents = false;
  let activeCheckSource: UpdateMirrorSource | null = null;
  let activeDownloadSource: UpdateMirrorSource = DIRECT_GITHUB_SOURCE;
  let initialized = false;

  const isProxyEnabled = () => deps.isUpdateProxyEnabled?.() ?? true;
  const getCustomProxy = () => deps.getCustomUpdateProxy?.() ?? "";

  class DomesticGitHubProvider extends Provider<GitHubMirrorUpdateInfo> {
    private readonly updaterInstance: AppUpdater;
    private readonly owner: string;
    private readonly repo: string;

    constructor(
      options: { provider: string; [key: string]: unknown },
      updater: AppUpdater,
      runtimeOptions: ProviderRuntimeOptions
    ) {
      // Proxy workers / GitHub S3 don't reliably support multipart/byteranges, match official GitHubProvider
      super({ ...runtimeOptions, isUseMultipleRangeRequest: false });
      this.updaterInstance = updater;
      this.owner = typeof options.owner === "string" && options.owner ? options.owner : GITHUB_REPO_OWNER;
      this.repo = typeof options.repo === "string" && options.repo ? options.repo : GITHUB_REPO_NAME;
    }

    private async fetchText(url: URL, headers: OutgoingHttpHeaders): Promise<string | null> {
      const token = new CancellationToken();
      try {
        return await raceWithTimeout(this.httpRequest(url, headers, token), PER_SOURCE_CHECK_TIMEOUT_MS, () =>
          token.cancel()
        );
      } finally {
        token.dispose();
      }
    }

    private async resolveTagAndNotes(
      source: UpdateMirrorSource
    ): Promise<{ tag: string; releaseNotes: string } | null> {
      if (source.supportsAtom) {
        const atomUrl = new URL(buildGitHubTargetUrl(source, `${this.owner}/${this.repo}/releases.atom`));
        const rawAtom = await this.fetchText(atomUrl, {
          accept: "application/atom+xml, application/xml, text/xml"
        });
        if (rawAtom) {
          const parsedAtom = parseAtomLatestRelease(rawAtom, {
            allowPrerelease: Boolean(this.updaterInstance.allowPrerelease)
          });
          if (parsedAtom) return parsedAtom;
        }
      }
      if (source.supportsLatestJson) {
        const latestUrl = new URL(buildGitHubTargetUrl(source, `${this.owner}/${this.repo}/releases/latest`));
        const rawJson = await this.fetchText(latestUrl, { accept: "application/json" });
        if (rawJson) {
          const parsedJson = parseLatestReleaseJson(rawJson, {
            allowPrerelease: Boolean(this.updaterInstance.allowPrerelease)
          });
          if (parsedJson) {
            return parsedJson;
          }
        }
      }
      return null;
    }

    private async resolveFromSource(source: UpdateMirrorSource): Promise<GitHubMirrorUpdateInfo | null> {
      const resolvedTag = await this.resolveTagAndNotes(source);
      if (!resolvedTag) {
        throw new Error(`No valid release tag resolved via ${source.id}`);
      }
      const channelFile = `${this.getDefaultChannelName()}.yml`;
      const ymlUrl = new URL(buildGitHubReleaseFileUrl(source, this.owner, this.repo, resolvedTag.tag, channelFile));
      const rawYml = await this.fetchText(ymlUrl, { accept: "*/*" });
      const info = parseUpdateInfo(rawYml, channelFile, ymlUrl);
      const hasChecksum =
        (Array.isArray(info.files) && info.files.some((file) => Boolean(file.sha512))) ||
        Boolean(info.path && info.sha512);
      if (!info.version || !hasChecksum) {
        throw new Error(`Invalid update manifest from ${source.id}`);
      }
      return {
        ...info,
        tag: resolvedTag.tag,
        releaseNotes: resolvedTag.releaseNotes || info.releaseNotes
      };
    }

    async getLatestVersion(): Promise<GitHubMirrorUpdateInfo> {
      const sources = getUpdateCheckSources(isProxyEnabled(), getCustomProxy());
      let lastError: unknown = null;
      for (const source of sources) {
        try {
          const result = await this.resolveFromSource(source);
          if (result) {
            activeCheckSource = source;
            deps.writeDebugLog(`[updater] check resolved via ${source.id}: v${result.version}`);
            return result;
          }
        } catch (error) {
          lastError = error;
          const message = error instanceof Error ? error.message : String(error);
          deps.writeDebugLog(`[updater] check source ${source.id} failed: ${message}`);
        }
      }
      throw lastError instanceof Error
        ? lastError
        : new Error(typeof lastError === "string" && lastError ? lastError : "Request timed out");
    }

    resolveFiles(updateInfo: GitHubMirrorUpdateInfo): Array<ResolvedUpdateFileInfo> {
      const files =
        Array.isArray(updateInfo.files) && updateInfo.files.length > 0
          ? updateInfo.files
          : updateInfo.path
            ? [{ url: updateInfo.path, sha512: updateInfo.sha512 }]
            : [];
      if (!files.length) {
        throw new Error("No installer files provided in update manifest");
      }
      const tag = updateInfo.tag || `v${updateInfo.version}`;
      return files.map((fileInfo) => {
        if (!fileInfo.sha512) {
          throw new Error("Update manifest entry is missing sha512 checksum");
        }
        return {
          url: new URL(buildGitHubReleaseFileUrl(activeDownloadSource, this.owner, this.repo, tag, fileInfo.url)),
          info: fileInfo
        };
      });
    }
  }

  function broadcastState() {
    const win = deps.getMainWindow();
    if (!win || win.isDestroyed()) return;
    win.webContents.send("app:update-state", state);
  }

  function patchState(patch: Partial<AppUpdateState>) {
    state = { ...state, ...patch };
    broadcastState();
  }

  function notifyIfHidden(version: string) {
    if (!version || notifiedVersion === version) return;
    notifiedVersion = version;
    const win = deps.getMainWindow();
    if (win && !win.isDestroyed() && win.isVisible()) return;
    if (!Notification.isSupported()) return;

    try {
      const notice = new Notification({
        title: `随记发现新版本 v${version}`,
        body: canAutoUpdate ? "点击打开应用查看更新日志并升级" : "点击打开应用前往 GitHub 下载新版"
      });
      notice.on("click", () => {
        deps.showMainWindow();
      });
      notice.show();
    } catch {
      // 通知权限或系统托盘不可用时不影响后台检查
    }
  }

  function ensureInitialized() {
    if (initialized) return;
    initialized = true;

    autoUpdater.autoDownload = false;
    autoUpdater.autoInstallOnAppQuit = false;
    autoUpdater.allowPrerelease = false;
    autoUpdater.fullChangelog = false;
    autoUpdater.logger = {
      info: (message) => deps.writeDebugLog(`[updater:info] ${String(message)}`),
      warn: (message) => deps.writeDebugLog(`[updater:warn] ${String(message)}`),
      error: (message) => deps.writeDebugLog(`[updater:error] ${String(message)}`)
    };

    try {
      autoUpdater.setFeedURL({
        provider: "custom",
        owner: GITHUB_REPO_OWNER,
        repo: GITHUB_REPO_NAME,
        updateProvider: DomesticGitHubProvider
      });
    } catch (error) {
      deps.writeDebugLog(`[updater] setFeedURL warning: ${String(error)}`);
    }

    autoUpdater.on("checking-for-update", () => {
      patchState({
        phase: "checking",
        errorMessage: null
      });
    });

    autoUpdater.on("update-available", (info) => {
      const latestVersion = typeof info.version === "string" ? info.version.trim() : null;
      const releaseUrl = buildReleaseTagUrl(latestVersion);
      const releaseNotes = normalizeReleaseNotes(info.releaseNotes);
      patchState({
        phase: "available",
        latestVersion,
        releaseNotes,
        releaseUrl,
        activeMirrorLabel: activeCheckSource?.label ?? null,
        progressPercent: null,
        transferredBytes: null,
        totalBytes: null,
        bytesPerSecond: null,
        checkedAt: new Date().toISOString(),
        errorMessage: null
      });
      if (latestVersion) notifyIfHidden(latestVersion);
    });

    autoUpdater.on("update-not-available", () => {
      patchState({
        phase: "not-available",
        latestVersion: null,
        releaseNotes: "",
        releaseUrl: GITHUB_LATEST_RELEASE_URL,
        activeMirrorLabel: activeCheckSource?.label ?? null,
        progressPercent: null,
        transferredBytes: null,
        totalBytes: null,
        bytesPerSecond: null,
        checkedAt: new Date().toISOString(),
        errorMessage: null
      });
    });

    autoUpdater.on("download-progress", (progress) => {
      if (progress.transferred > lastDownloadedBytes) {
        lastDownloadedBytes = progress.transferred;
        lastDownloadActivityAt = Date.now();
      }
      const percent = Math.max(0, Math.min(100, Math.round(progress.percent)));
      const now = Date.now();
      if (percent < 100 && percent === lastProgressPercent && now - lastProgressEmitAt < PROGRESS_THROTTLE_MS) {
        return;
      }
      if (percent < 100 && now - lastProgressEmitAt < PROGRESS_THROTTLE_MS && lastProgressPercent >= 0) {
        return;
      }
      lastProgressEmitAt = now;
      lastProgressPercent = percent;
      patchState({
        phase: "downloading",
        progressPercent: percent,
        transferredBytes: progress.transferred,
        totalBytes: progress.total,
        bytesPerSecond: progress.bytesPerSecond,
        errorMessage: null
      });
    });

    autoUpdater.on("update-downloaded", (event) => {
      const latestVersion = typeof event.version === "string" ? event.version.trim() : state.latestVersion;
      const releaseNotes = normalizeReleaseNotes(event.releaseNotes) || state.releaseNotes;
      patchState({
        phase: "downloaded",
        latestVersion,
        releaseNotes,
        releaseUrl: buildReleaseTagUrl(latestVersion),
        progressPercent: 100,
        bytesPerSecond: null,
        errorMessage: null
      });
    });

    autoUpdater.on("error", (error) => {
      deps.writeDebugLog(`[updater] error: ${error instanceof Error ? error.stack || error.message : String(error)}`);
      if (suppressingErrorEvents) {
        return;
      }
      if (state.phase === "checking" && state.silent) {
        patchState({
          phase: "idle",
          errorMessage: null
        });
        return;
      }
      patchState({
        phase: "error",
        bytesPerSecond: null,
        errorMessage: formatUpdateError(error)
      });
    });
  }

  async function checkForUpdates(options?: { silent?: boolean }): Promise<AppUpdateState> {
    ensureInitialized();
    const silent = options?.silent === true;

    if (state.phase === "downloading" || state.phase === "downloaded") {
      return state;
    }
    if (!isPackaged) {
      if (!silent) {
        patchState({
          phase: "unsupported",
          silent: false,
          checkedAt: new Date().toISOString(),
          errorMessage: "开发模式下不启用自动更新；安装打包版本后可自动检测 GitHub 新版。"
        });
      }
      return state;
    }
    if (checkPromise) {
      if (!silent && state.silent) {
        patchState({ silent: false });
      }
      return checkPromise;
    }

    activeCheckSource = null;
    patchState({
      phase: "checking",
      silent,
      activeMirrorLabel: null,
      errorMessage: null
    });

    const previousAvailable =
      state.latestVersion && (state.phase === "available" || state.phase === "error")
        ? {
            latestVersion: state.latestVersion,
            releaseNotes: state.releaseNotes,
            releaseUrl: state.releaseUrl
          }
        : null;

    checkPromise = (async () => {
      try {
        await raceWithTimeout(autoUpdater.checkForUpdates(), CHECK_TIMEOUT_MS);
        return state;
      } catch (error) {
        deps.writeDebugLog(`[updater] check failed: ${String(error)}`);
        if (state.silent) {
          patchState(
            previousAvailable
              ? { phase: "available", ...previousAvailable, errorMessage: null }
              : { phase: "idle", errorMessage: null }
          );
        } else {
          patchState({
            phase: "error",
            checkedAt: new Date().toISOString(),
            errorMessage: formatUpdateError(error)
          });
        }
        return state;
      } finally {
        checkPromise = null;
      }
    })();

    return checkPromise;
  }

  async function downloadUpdate(): Promise<AppUpdateState> {
    ensureInitialized();
    if (!canAutoUpdate) {
      await deps.openExternalUrl(state.releaseUrl || GITHUB_LATEST_RELEASE_URL);
      return state;
    }
    if (state.phase === "downloaded") {
      return state;
    }
    if (!state.latestVersion) {
      await checkForUpdates({ silent: false });
      if (state.phase !== "available") return state;
    }
    if (downloadPromise) {
      return downloadPromise;
    }

    const sources = getUpdateDownloadSources(isProxyEnabled(), getCustomProxy());

    downloadPromise = (async () => {
      try {
        for (let index = 0; index < sources.length; index += 1) {
          const source = sources[index];
          const isLastSource = index === sources.length - 1;
          activeDownloadSource = source;
          lastProgressEmitAt = 0;
          lastProgressPercent = -1;
          lastDownloadedBytes = 0;
          lastDownloadActivityAt = Date.now();
          suppressingErrorEvents = !isLastSource;

          patchState({
            phase: "downloading",
            silent: false,
            activeMirrorLabel: source.label,
            progressPercent: 0,
            transferredBytes: 0,
            totalBytes: null,
            bytesPerSecond: null,
            errorMessage: null
          });
          deps.writeDebugLog(`[updater] downloading via ${source.id} (${source.label})`);

          const attemptToken = new CancellationToken();
          let stalled = false;
          const stallTimer = isLastSource
            ? null
            : setInterval(() => {
                if (Date.now() - lastDownloadActivityAt >= DOWNLOAD_STALL_TIMEOUT_MS) {
                  stalled = true;
                  attemptToken.cancel();
                }
              }, DOWNLOAD_STALL_CHECK_INTERVAL_MS);

          try {
            await autoUpdater.downloadUpdate(attemptToken);
            return state;
          } catch (error) {
            const attemptError = stalled ? new Error("Request timed out") : error;
            deps.writeDebugLog(
              `[updater] download source ${source.id} failed${stalled ? " (stalled)" : ""}: ${String(attemptError)}`
            );
            if (isLastSource) {
              patchState({
                phase: "error",
                bytesPerSecond: null,
                errorMessage: formatUpdateError(attemptError)
              });
              return state;
            }
          } finally {
            suppressingErrorEvents = false;
            if (stallTimer) clearInterval(stallTimer);
            attemptToken.dispose();
          }
        }
        return state;
      } finally {
        suppressingErrorEvents = false;
        downloadPromise = null;
      }
    })();

    return downloadPromise;
  }

  async function installUpdate(): Promise<boolean> {
    ensureInitialized();
    if (!canAutoUpdate || state.phase !== "downloaded") {
      if (state.releaseUrl) {
        await deps.openExternalUrl(state.releaseUrl);
      }
      return false;
    }
    const flushed = await deps.prepareForInstall();
    if (!flushed) {
      patchState({
        phase: "error",
        errorMessage: "退出安装前保存当前记录未完成，请先手动保存后再试。"
      });
      return false;
    }
    setImmediate(() => {
      try {
        autoUpdater.quitAndInstall(false, true);
      } catch (error) {
        deps.rollbackInstallFlags();
        deps.writeDebugLog(`[updater] quitAndInstall failed: ${String(error)}`);
        patchState({
          phase: "error",
          errorMessage: formatUpdateError(error)
        });
      }
    });
    return true;
  }

  function scheduleStartupCheck(enabled: boolean) {
    ensureInitialized();
    if (startupTimer) {
      clearTimeout(startupTimer);
      startupTimer = null;
    }
    if (!enabled || !isPackaged) return;
    startupTimer = setTimeout(() => {
      startupTimer = null;
      void checkForUpdates({ silent: true });
    }, STARTUP_CHECK_DELAY_MS);
  }

  function dispose() {
    if (startupTimer) {
      clearTimeout(startupTimer);
      startupTimer = null;
    }
  }

  return {
    getState: () => state,
    checkForUpdates,
    downloadUpdate,
    installUpdate,
    scheduleStartupCheck,
    dispose
  };
}
