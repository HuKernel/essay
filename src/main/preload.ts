import { contextBridge, ipcRenderer } from "electron";
import type { NoteSearchHit } from "../shared/search.js";
import type { AppUpdateState } from "../shared/update.js";
import type {
  AppSettings,
  BackupExportOptions,
  BackupImportOptions,
  BackupEntry,
  BatchExportFormat,
  BatchExportRequest,
  CleanupAssetsResult,
  EncryptedExportImportOptions,
  EncryptedExportImportResult,
  ExportPayload,
  ExternalFileConflict,
  NoteRecord,
  NoteSummary,
  RestoreResult,
  SettingsUpdatePayload,
  StorageStats
} from "../shared/types.js";

const api = {
  listNotes: () => ipcRenderer.invoke("notes:list") as Promise<NoteRecord[]>,
  listNoteSummaries: () => ipcRenderer.invoke("notes:list-summaries") as Promise<NoteSummary[]>,
  readNote: (id: string) => ipcRenderer.invoke("notes:read", id) as Promise<NoteRecord>,
  listTaskNotes: () => ipcRenderer.invoke("notes:list-tasks") as Promise<NoteRecord[]>,
  listBacklinks: (id: string) =>
    ipcRenderer.invoke("notes:backlinks", id) as Promise<Array<{ id: string; title: string; kind: "linked" | "unlinked" }>>,
  searchNotes: (query: string) => ipcRenderer.invoke("notes:search", query) as Promise<string[]>,
  searchNoteHits: (query: string) => ipcRenderer.invoke("notes:search-hits", query) as Promise<NoteSearchHit[]>,
  createNote: () => ipcRenderer.invoke("notes:create") as Promise<NoteRecord>,
  saveNote: (note: NoteRecord) => ipcRenderer.invoke("notes:save", note) as Promise<NoteRecord>,
  togglePinNote: (id: string) => ipcRenderer.invoke("notes:toggle-pin", id) as Promise<NoteRecord>,
  toggleFavoriteNote: (id: string) => ipcRenderer.invoke("notes:toggle-favorite", id) as Promise<NoteRecord>,
  toggleArchiveNote: (id: string) => ipcRenderer.invoke("notes:toggle-archive", id) as Promise<NoteRecord>,
  setNoteBodyFont: (id: string, bodyFont: string | null) =>
    ipcRenderer.invoke("notes:set-body-font", id, bodyFont) as Promise<NoteRecord>,
  setNoteCover: (id: string, coverAsset: string | null) =>
    ipcRenderer.invoke("notes:set-cover", id, coverAsset) as Promise<NoteRecord>,
  setNotePageBg: (id: string, pageBg: string | null) =>
    ipcRenderer.invoke("notes:set-page-bg", id, pageBg) as Promise<NoteRecord>,
  deleteNote: (id: string) => ipcRenderer.invoke("notes:delete", id) as Promise<void>,
  deleteNotes: (ids: string[]) => ipcRenderer.invoke("notes:delete-batch", ids) as Promise<string[]>,
  restoreNote: (id: string) => ipcRenderer.invoke("notes:restore", id) as Promise<NoteRecord>,
  purgeNote: (id: string) => ipcRenderer.invoke("notes:purge", id) as Promise<void>,
  emptyTrash: () => ipcRenderer.invoke("notes:empty-trash") as Promise<number>,
  getStorageStats: () => ipcRenderer.invoke("notes:storage-stats") as Promise<StorageStats>,
  cleanupOrphanAssets: () => ipcRenderer.invoke("notes:cleanup-assets") as Promise<CleanupAssetsResult>,
  renameTag: (from: string, to: string) => ipcRenderer.invoke("notes:rename-tag", from, to) as Promise<number>,
  removeMetadata: (kind: "tag" | "folder", value: string) =>
    ipcRenderer.invoke("notes:remove-metadata", kind, value) as Promise<number>,
  resolveExternalConflict: (id: string, action: "reload" | "overwrite") =>
    ipcRenderer.invoke("notes:resolve-external-conflict", id, action) as Promise<NoteRecord | null>,
  listNoteBackups: (id: string) => ipcRenderer.invoke("notes:list-backups", id) as Promise<BackupEntry[]>,
  restoreNoteBackup: (id: string, fileName: string) =>
    ipcRenderer.invoke("notes:restore-backup-version", id, fileName) as Promise<NoteRecord>,
  backupAllNotes: (options: BackupExportOptions) =>
    ipcRenderer.invoke("notes:backup-all", options) as Promise<string | null>,
  restoreNotesBackup: (options: BackupImportOptions) =>
    ipcRenderer.invoke("notes:restore-backup", options) as Promise<RestoreResult | null>,
  importEncryptedExport: (options: EncryptedExportImportOptions) =>
    ipcRenderer.invoke("notes:import-encrypted-export", options) as Promise<EncryptedExportImportResult | null>,
  importMarkdownNotes: () => ipcRenderer.invoke("notes:import-markdown") as Promise<NoteRecord[]>,
  consumeOpenFiles: () => ipcRenderer.invoke("app:consume-open-files") as Promise<string[]>,
  saveImageAsset: (payload: { data: ArrayBuffer; ext: string }) =>
    ipcRenderer.invoke("notes:save-asset", payload) as Promise<string>,
  saveImageAssetAs: (payload: { src: string; suggestedName?: string }) =>
    ipcRenderer.invoke("notes:save-image-as", payload) as Promise<string | null>,
  revealImageAsset: (src: string) =>
    ipcRenderer.invoke("notes:reveal-image-asset", src) as Promise<boolean>,
  batchExportNotes: (payload: BatchExportRequest) =>
    ipcRenderer.invoke("notes:batch-export", payload) as Promise<string | { directory: string; count: number } | null>,
  exportNote: (payload: ExportPayload) => ipcRenderer.invoke("notes:export", payload) as Promise<string | null>,
  getSettings: () => ipcRenderer.invoke("settings:get") as Promise<AppSettings>,
  updateSettings: (settings: SettingsUpdatePayload) =>
    ipcRenderer.invoke("settings:update", settings) as Promise<AppSettings>,
  exportSettings: () => ipcRenderer.invoke("settings:export") as Promise<string | null>,
  importSettings: () => ipcRenderer.invoke("settings:import") as Promise<AppSettings | null>,
  testHotkey: (hotkey: string) => ipcRenderer.invoke("settings:test-hotkey", hotkey) as Promise<boolean>,
  verifyPrivacyPin: (pin: string) => ipcRenderer.invoke("privacy:verify-pin", pin) as Promise<boolean>,
  openExternalLink: (url: string) => ipcRenderer.invoke("shell:open-external", url) as Promise<boolean>,
  openDataFolder: () => ipcRenderer.invoke("app:open-data-folder") as Promise<string | null>,
  changeDataFolder: () => ipcRenderer.invoke("app:change-data-folder") as Promise<string | null>,
  hideWindow: () => ipcRenderer.invoke("window:hide") as Promise<void>,
  quit: () => ipcRenderer.invoke("app:quit") as Promise<void>,
  about: () => ipcRenderer.invoke("app:about") as Promise<void>,
  getAppVersion: () => ipcRenderer.invoke("app:version") as Promise<string>,
  getUpdateState: () => ipcRenderer.invoke("app:get-update-state") as Promise<AppUpdateState>,
  checkForUpdates: () => ipcRenderer.invoke("app:check-for-updates", { silent: false }) as Promise<AppUpdateState>,
  downloadUpdate: () => ipcRenderer.invoke("app:download-update") as Promise<AppUpdateState>,
  installUpdate: () => ipcRenderer.invoke("app:install-update") as Promise<boolean>,
  onUpdateState: (callback: (state: AppUpdateState) => void) => {
    const listener = (_event: Electron.IpcRendererEvent, state: AppUpdateState) => callback(state);
    ipcRenderer.on("app:update-state", listener);
    return () => {
      ipcRenderer.removeListener("app:update-state", listener);
    };
  },
  onMenuCheckUpdates: (callback: () => void) => {
    const listener = () => callback();
    ipcRenderer.on("menu:check-updates", listener);
    return () => {
      ipcRenderer.removeListener("menu:check-updates", listener);
    };
  },
  onOpenAbout: (callback: () => void) => {
    const listener = () => callback();
    ipcRenderer.on("menu:about", listener);
    return () => {
      ipcRenderer.removeListener("menu:about", listener);
    };
  },
  onNewNote: (callback: () => void) => {
    const listener = () => callback();
    ipcRenderer.on("menu:new-note", listener);
    return () => {
      ipcRenderer.removeListener("menu:new-note", listener);
    };
  },
  onOpenFind: (callback: () => void) => {
    const listener = () => callback();
    ipcRenderer.on("menu:find", listener);
    return () => {
      ipcRenderer.removeListener("menu:find", listener);
    };
  },
  onOpenReplace: (callback: () => void) => {
    const listener = () => callback();
    ipcRenderer.on("menu:replace", listener);
    return () => {
      ipcRenderer.removeListener("menu:replace", listener);
    };
  },
  onFlushRequest: (callback: () => Promise<void> | void) => {
    const listener = (_event: Electron.IpcRendererEvent, sequence: number) => {
      Promise.resolve(callback()).then(
        () => ipcRenderer.send("app:flushed", sequence, true),
        () => ipcRenderer.send("app:flushed", sequence, false)
      );
    };
    ipcRenderer.on("app:flush", listener);
    return () => {
      ipcRenderer.removeListener("app:flush", listener);
    };
  },
  onSaveRequest: (callback: () => void) => {
    const listener = () => callback();
    ipcRenderer.on("menu:save", listener);
    return () => {
      ipcRenderer.removeListener("menu:save", listener);
    };
  },
  onOpenSettings: (callback: () => void) => {
    const listener = () => callback();
    ipcRenderer.on("menu:settings", listener);
    return () => {
      ipcRenderer.removeListener("menu:settings", listener);
    };
  },
  onOpenShortcuts: (callback: () => void) => {
    const listener = () => callback();
    ipcRenderer.on("menu:shortcuts", listener);
    return () => {
      ipcRenderer.removeListener("menu:shortcuts", listener);
    };
  },
  onOpenHistory: (callback: () => void) => {
    const listener = () => callback();
    ipcRenderer.on("menu:history", listener);
    return () => {
      ipcRenderer.removeListener("menu:history", listener);
    };
  },
  onExportNote: (callback: (format: ExportPayload["format"]) => void) => {
    const listener = (_event: Electron.IpcRendererEvent, format: ExportPayload["format"]) => callback(format);
    ipcRenderer.on("menu:export-note", listener);
    return () => {
      ipcRenderer.removeListener("menu:export-note", listener);
    };
  },
  onBatchExport: (callback: (format: BatchExportFormat) => void) => {
    const listener = (_event: Electron.IpcRendererEvent, format: BatchExportFormat) => callback(format);
    ipcRenderer.on("menu:batch-export", listener);
    return () => {
      ipcRenderer.removeListener("menu:batch-export", listener);
    };
  },
  onPrivacyLock: (callback: () => void) => {
    const listener = () => callback();
    ipcRenderer.on("privacy:lock", listener);
    return () => {
      ipcRenderer.removeListener("privacy:lock", listener);
    };
  },
  onNotesReload: (callback: (id?: string) => void) => {
    const listener = (_event: Electron.IpcRendererEvent, id?: string) => callback(id);
    ipcRenderer.on("notes:reload", listener);
    return () => {
      ipcRenderer.removeListener("notes:reload", listener);
    };
  },
  onExternalConflict: (callback: (payload: ExternalFileConflict) => void) => {
    const listener = (_event: Electron.IpcRendererEvent, payload: ExternalFileConflict) => callback(payload);
    ipcRenderer.on("notes:external-conflict", listener);
    return () => {
      ipcRenderer.removeListener("notes:external-conflict", listener);
    };
  },
  onOpenDueTask: (callback: (payload: { noteId: string; text: string }) => void) => {
    const listener = (_event: Electron.IpcRendererEvent, payload: { noteId: string; text: string }) => callback(payload);
    ipcRenderer.on("task:open-due", listener);
    return () => {
      ipcRenderer.removeListener("task:open-due", listener);
    };
  }
};

contextBridge.exposeInMainWorld("suiji", api);

export type SuijiApi = typeof api;
