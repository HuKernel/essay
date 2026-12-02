import { app, Notification, type BrowserWindow } from "electron";
import { autoUpdater } from "electron-updater";
import {
  buildReleaseTagUrl,
  createInitialUpdateState,
  formatUpdateError,
  GITHUB_LATEST_RELEASE_URL,
  GITHUB_REPO_NAME,
  GITHUB_REPO_OWNER,
  normalizeReleaseNotes,
  type AppUpdateState
} from "../shared/update.js";

const STARTUP_CHECK_DELAY_MS = 6000;
const CHECK_TIMEOUT_MS = 18_000;
const PROGRESS_THROTTLE_MS = 180;

type UpdaterControllerDeps = {
  getMainWindow: () => BrowserWindow | null;
  showMainWindow: () => void;
  prepareForInstall: () => Promise<boolean>;
  rollbackInstallFlags: () => void;
  openExternalUrl: (url: string) => Promise<boolean>;
  writeDebugLog: (message: string) => void;
};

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
  let initialized = false;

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
        provider: "github",
        owner: GITHUB_REPO_OWNER,
        repo: GITHUB_REPO_NAME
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
        progressPercent: null,
        transferredBytes: null,
        totalBytes: null,
        bytesPerSecond: null,
        checkedAt: new Date().toISOString(),
        errorMessage: null
      });
    });

    autoUpdater.on("download-progress", (progress) => {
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

    patchState({
      phase: "checking",
      silent,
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
      let timeoutHandle: NodeJS.Timeout | null = null;
      try {
        await Promise.race([
          autoUpdater.checkForUpdates(),
          new Promise<never>((_resolve, reject) => {
            timeoutHandle = setTimeout(() => reject(new Error("Request timed out")), CHECK_TIMEOUT_MS);
          })
        ]);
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
        if (timeoutHandle) clearTimeout(timeoutHandle);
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

    lastProgressEmitAt = 0;
    lastProgressPercent = -1;
    patchState({
      phase: "downloading",
      silent: false,
      progressPercent: 0,
      transferredBytes: 0,
      totalBytes: null,
      bytesPerSecond: null,
      errorMessage: null
    });

    downloadPromise = (async () => {
      try {
        await autoUpdater.downloadUpdate();
        return state;
      } catch (error) {
        deps.writeDebugLog(`[updater] download failed: ${String(error)}`);
        patchState({
          phase: "error",
          bytesPerSecond: null,
          errorMessage: formatUpdateError(error)
        });
        return state;
      } finally {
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
