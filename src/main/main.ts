import {
  app,
  BrowserWindow,
  clipboard,
  dialog,
  globalShortcut,
  ipcMain,
  Menu,
  nativeImage,
  net,
  Notification,
  powerMonitor,
  protocol,
  screen,
  shell,
  Tray
} from "electron";
import type { MessageBoxOptions } from "electron";
import { createHash, randomBytes, randomUUID } from "node:crypto";
import { constants as fsConstants, readFileSync, writeFileSync } from "node:fs";
import fs from "node:fs/promises";
import path from "node:path";
import { pathToFileURL } from "node:url";
import { buildApplicationMenuTemplate, buildTrayMenuTemplate } from "./app-shell.js";
import { createUpdaterController } from "./updater.js";
import { buildHtmlExport, inlineAssetImages } from "./html-export.js";
import { renameWithBusyRetry } from "./file-retry.js";
import {
  collectBackupAttachmentsFromDir,
  computeStorageStatsFromDisk,
  deleteOrphanAssetFiles
} from "./storage-maintenance.js";
import {
  beginStorageReconfigurationBackup,
  recoverInterruptedStorageReconfiguration,
  restoreStorageReconfigurationBackup,
  cleanupStorageReconfigurationBackup
} from "./storage-reconfiguration.js";
import {
  DEFAULT_HOTKEY,
  DEFAULT_QUICK_NEW_HOTKEY,
  DEFAULT_SETTINGS,
  DEFAULT_BACKUP_HISTORY_LIMIT,
  MAX_BACKUP_HISTORY_LIMIT,
  MAX_PIN_LENGTH,
  StoredSettings,
  clearStorageKeyCache,
  decodeStoredBytes,
  encodeStoredBytes,
  hashPin,
  isStorageEncryptionEnabled,
  publicSettings,
  resolveVerifiedPin,
  sanitizeStoredSettings,
  verifyPin
} from "./security.js";
import {
  backupFilesToDelete,
  buildExportText,
  DATA_MIGRATION_ENTRIES,
  defaultBackupName,
  defaultEncryptedBatchExportName,
  parseBackupEntryName,
  parseBackupNotes,
  plainDoc,
  safeExportBaseName,
  safeExportName
} from "./note-transfer.js";
import { buildImportedMarkdownUpdate, importedMarkdownTitle, markdownToDoc } from "../shared/markdown-doc.js";
import { toMarkdown } from "../shared/markdown.js";
import { upgradeCollapsibleContent } from "../shared/content-upgrade.js";
import { parseEncryptedExportBundle } from "../shared/encrypted-export.js";
import { ASSET_URL_PREFIX, collectAssetFileNames } from "../shared/note-assets.js";
import { extractLinkedNoteIds } from "../shared/note-links.js";
import { removeNoteMetadata, type NoteMetadataKind } from "../shared/note-metadata.js";
import { extractIndexedTaskItems } from "../shared/note-tasks.js";
import { normalizeCustomProxyPrefix } from "../shared/update.js";
import {
  buildFtsQuery,
  escapeSqlLike,
  extractMatchSnippet,
  needsTrigramFallback,
  splitSearchTokens,
  type NoteSearchHit
} from "../shared/search.js";
import type {
  AppSettings,
  BackupAttachment,
  BackupEntry,
  BackupExportOptions,
  BackupImportOptions,
  BatchExportRequest,
  BatchExportFormat,
  CleanupAssetsResult,
  EncryptedExportImportOptions,
  EncryptedExportImportResult,
  ExportPayload,
  ExternalFileConflict,
  NoteRecord,
  NotesBackup,
  NoteSummary,
  RestoreFailure,
  RestoreResult,
  SettingsUpdatePayload,
  StorageStats
} from "../shared/types.js";

const NOTE_ID_PATTERN = /^[a-f0-9-]{36}$/i;
const MAX_TEXT_FIELD_LENGTH = 500_000;
const MAX_FOLDER_LENGTH = 40;
const EDIT_BACKUP_INTERVAL_MS = 5 * 60 * 1000;
const ENCRYPTED_NOTE_EXPORT_EXTENSION = "suiji-note";
const ENCRYPTED_BATCH_EXPORT_EXTENSION = "suiji-export";
const ALLOWED_EXPORT_FORMATS = new Set(["html", "json", "txt", "md", "pdf"]);
const ALLOWED_BATCH_EXPORT_FORMATS = new Set(["html", "json", "txt", "md", "pdf"]);
const ALLOWED_EXTERNAL_PROTOCOLS = new Set(["http:", "https:", "mailto:"]);
const DB_FLUSH_DELAY_MS = 900;
const DB_FLUSH_MAX_DELAY_MS = 5 * 1000;
const IDLE_LOCK_CHECK_INTERVAL_MS = 15_000;
// 打包版默认不写日志；SUIJI_DEBUG_LOG=1 使用数据目录，也可直接指定文件路径。
const requestedDebugLog = process.env.SUIJI_DEBUG_LOG || "";
const DEBUG_LOG_PATH = requestedDebugLog
  ? requestedDebugLog === "1"
    ? path.join(app.getPath("userData"), "suiji-debug.log")
    : requestedDebugLog
  : app.isPackaged
    ? ""
    : path.join(app.getAppPath(), "runtime_cache", "suiji-debug.log");
const DEBUG_PORT = process.env.SUIJI_DEBUG_PORT || "";

let mainWindow: BrowserWindow | null = null;
let tray: Tray | null = null;
let updaterController: ReturnType<typeof createUpdaterController> | null = null;
let currentUpdateProxyEnabled = true;
let currentCustomUpdateProxy = "";
let currentQuickNewHotkey = DEFAULT_QUICK_NEW_HOTKEY;
let isQuitting = false;
let isFlushingBeforeQuit = false;
let dataRootDir = "";
let notesDir = "";
let backupsDir = "";
let attachmentsDir = "";
let settingsPath = "";
let databasePath = "";
let databaseVirtualPath = "";
let sqliteRuntimePromise: Promise<any> | null = null;
let sqliteRuntime: any = null;
let notesDb: any = null;
let notesDbDirty = false;
let notesDbInitPromise: Promise<void> | null = null;
let notesDbFlushTimer: NodeJS.Timeout | null = null;
let notesDbFlushDeadline = 0;
let notesDbPersistQueue: Promise<void> = Promise.resolve();
let settingsCache: StoredSettings | null = null;
let activePrivacyPin: string | null = null;
const lastNoteBackupAt = new Map<string, number>();
let idleLockTimer: NodeJS.Timeout | null = null;
let idleLockTriggered = false;
let pinFailureCount = 0;
let pinLockUntil = 0;
const PIN_FAILURE_LOCK_THRESHOLD = 5;

type StorageConfig = {
  dataRoot?: string;
};

const ASSET_PROTOCOL = "suiji-asset";
const MAX_ASSET_BYTES = 20 * 1024 * 1024;

// 附件图片走自定义协议落盘加载，不进文档 JSON/数据库
protocol.registerSchemesAsPrivileged([
  {
    scheme: ASSET_PROTOCOL,
    privileges: { standard: false, secure: true, supportFetchAPI: true, stream: true }
  }
]);

function assetUrlForFileName(fileName: string) {
  return `${ASSET_URL_PREFIX}${fileName}`;
}

function resolveAssetFilePath(rawUrlOrSrc: string): { fileName: string; filePath: string } | null {
  if (typeof rawUrlOrSrc !== "string" || !rawUrlOrSrc.startsWith(ASSET_URL_PREFIX)) return null;
  let decoded: string;
  try {
    decoded = decodeURIComponent(rawUrlOrSrc.slice(ASSET_URL_PREFIX.length));
  } catch {
    return null;
  }
  const fileName = path.basename(decoded);
  if (!fileName || fileName !== decoded) return null;
  return { fileName, filePath: path.join(attachmentsDir, fileName) };
}

function registerAssetProtocol() {
  protocol.handle(ASSET_PROTOCOL, (request) => {
    const resolved = resolveAssetFilePath(request.url);
    if (!resolved) {
      return new Response(null, { status: 403 });
    }
    return net.fetch(pathToFileURL(resolved.filePath).toString());
  });
}

// 调试用：独立 userData 并行跑第二个实例（绕过单实例锁）
if (process.env.SUIJI_DEV_USER_DATA) {
  app.setPath("userData", process.env.SUIJI_DEV_USER_DATA);
}

const THEME_PRESETS = new Set<string>(["paper", "pure", "amber", "forest", "ocean"]);

const gotTheLock = app.requestSingleInstanceLock();
writeDebugLog(`startup gotTheLock=${gotTheLock} argv=${process.argv.join(" ")}`);

if (!gotTheLock) {
  writeDebugLog("quit because another instance owns the lock");
  app.quit();
}

if (DEBUG_PORT) {
  app.commandLine.appendSwitch("remote-debugging-port", DEBUG_PORT);
}

const emptyDoc = {
  type: "doc",
  content: [
    {
      type: "paragraph"
    }
  ]
};

function assetPath(fileName: string) {
  if (app.isPackaged) {
    return path.join(process.resourcesPath, "build", fileName);
  }
  return path.join(app.getAppPath(), "build", fileName);
}

function writeDebugLog(message: string) {
  if (!DEBUG_LOG_PATH) return;
  const line = `[${new Date().toISOString()}] ${message}\n`;
  void (async () => {
    try {
      const stat = await fs.stat(DEBUG_LOG_PATH).catch(() => null);
      if (stat && stat.size > 1024 * 1024) {
        await fs.rename(DEBUG_LOG_PATH, `${DEBUG_LOG_PATH}.1`).catch(() => undefined);
      }
      await fs.appendFile(DEBUG_LOG_PATH, line, "utf8");
    } catch {
      // 日志失败不影响主流程
    }
  })();
}

function defaultDataRoot() {
  return app.getPath("userData");
}

function storageConfigPath() {
  return path.join(defaultDataRoot(), "storage.json");
}

function dataRootHintPath() {
  return path.join(defaultDataRoot(), "data-root.path");
}

async function syncCustomDataRootHint(configuredRoot: string) {
  const hintPath = dataRootHintPath();
  const trimmed = configuredRoot.trim();
  if (!trimmed) {
    await fs.rm(hintPath, { force: true }).catch(() => undefined);
    return;
  }
  await fs.mkdir(defaultDataRoot(), { recursive: true });
  // UTF-16LE 无 BOM 单行文本：供 Unicode NSIS FileReadUTF16LE 原样读取中文路径
  await atomicWriteBytes(hintPath, Buffer.from(path.resolve(trimmed), "utf16le"));
}

function windowStatePath() {
  return path.join(defaultDataRoot(), "window-state.json");
}

async function readStorageConfig(): Promise<StorageConfig> {
  try {
    const raw = await fs.readFile(storageConfigPath(), "utf8");
    return JSON.parse(raw) as StorageConfig;
  } catch {
    return {};
  }
}

async function writeStorageConfig(config: StorageConfig) {
  await fs.mkdir(defaultDataRoot(), { recursive: true });
  await atomicWriteFile(storageConfigPath(), JSON.stringify(config, null, 2));
  await syncCustomDataRootHint(typeof config.dataRoot === "string" ? config.dataRoot : "");
}

async function prepareStoragePaths() {
  const config = await readStorageConfig();
  const configuredRoot = typeof config.dataRoot === "string" && config.dataRoot.trim() ? config.dataRoot.trim() : "";
  await syncCustomDataRootHint(configuredRoot);
  const dataRoot = configuredRoot ? path.resolve(configuredRoot) : defaultDataRoot();
  dataRootDir = dataRoot;
  notesDir = path.join(dataRoot, "notes");
  backupsDir = path.join(dataRoot, "backups");
  attachmentsDir = path.join(dataRoot, "attachments");
  settingsPath = path.join(dataRoot, "settings.json");
  databasePath = path.join(dataRoot, "suiji.db");
  databaseVirtualPath = `/suiji-${createHash("sha1").update(dataRoot).digest("hex").slice(0, 16)}-${Date.now()}.db`;
  await fs.mkdir(notesDir, { recursive: true });
  await fs.mkdir(backupsDir, { recursive: true });
  await fs.mkdir(attachmentsDir, { recursive: true });
  await recoverInterruptedStorageReconfiguration(dataRoot);
  settingsCache = null;
  lastNoteBackupAt.clear();
  return readStoredSettings();
}

async function ensureStorage() {
  const settings = await prepareStoragePaths();
  if (isStorageEncryptionEnabled(settings) && !activePrivacyPin) {
    if (notesDb) {
      notesDb.close();
      notesDb = null;
    }
    return;
  }
  try {
    await initializeNotesDatabase(settings);
  } catch (error) {
    if (isStorageEncryptionEnabled(settings)) {
      clearStorageKeyCache();
      activePrivacyPin = null;
      if (notesDb) {
        notesDb.close();
        notesDb = null;
      }
      return;
    }
    throw error;
  }
}

function assertNoteId(id: string) {
  if (!NOTE_ID_PATTERN.test(id)) {
    throw new Error("Invalid note id");
  }
}

function notePath(id: string) {
  assertNoteId(id);
  return path.join(notesDir, `${id}.json`);
}

function backupPath(prefix: string, id: string) {
  const stamp = new Date().toISOString().replace(/[:.]/g, "-");
  return path.join(backupsDir, `${prefix}-${stamp}-${id}.json`);
}

async function atomicWriteFile(filePath: string, content: string) {
  const tmpPath = `${filePath}.${process.pid}.${Date.now()}.tmp`;
  try {
    await fs.writeFile(tmpPath, content, "utf8");
    await renameWithBusyRetry(() => fs.rename(tmpPath, filePath));
  } catch (error) {
    await fs.rm(tmpPath, { force: true }).catch(() => undefined);
    throw error;
  }
}

async function atomicWriteBytes(filePath: string, content: Uint8Array) {
  const tmpPath = `${filePath}.${process.pid}.${Date.now()}.tmp`;
  try {
    await fs.writeFile(tmpPath, content);
    await renameWithBusyRetry(() => fs.rename(tmpPath, filePath));
  } catch (error) {
    await fs.rm(tmpPath, { force: true }).catch(() => undefined);
    throw error;
  }
}

async function readStoredBytesFile(filePath: string) {
  const raw = await fs.readFile(filePath);
  return decodeStoredBytes(raw, activePrivacyPin);
}

async function readStoredTextFile(filePath: string) {
  return (await readStoredBytesFile(filePath)).toString("utf8");
}

async function writeStoredBytesFile(filePath: string, content: Uint8Array, settings: StoredSettings) {
  const payload = encodeStoredBytes(
    content,
    activePrivacyPin,
    settings.privacyPinSalt,
    isStorageEncryptionEnabled(settings)
  );
  await atomicWriteBytes(filePath, payload);
}

async function writeStoredJsonFile(filePath: string, value: unknown, settings: StoredSettings, pretty = true) {
  const text = pretty ? JSON.stringify(value, null, 2) : JSON.stringify(value);
  await writeStoredBytesFile(filePath, Buffer.from(text, "utf8"), settings);
}

async function writeNoteShadowFile(note: NoteRecord, settingsOverride?: StoredSettings) {
  const settings = settingsOverride ?? (await readStoredSettings());
  // 内部影子 JSON 采用紧凑序列化，减少自动保存写盘体积与耗时
  await writeStoredJsonFile(notePath(note.id), note, settings, false);
}

async function writeEncryptedBackupExport(filePath: string, value: unknown, pin: string) {
  const payload = encodeStoredBytes(
    Buffer.from(JSON.stringify(value, null, 2), "utf8"),
    pin,
    randomBytes(16).toString("hex"),
    true
  );
  await atomicWriteBytes(filePath, payload);
}

async function readImportedBackupText(filePath: string, providedPin?: string) {
  const raw = await fs.readFile(filePath);
  const pin = coerceString(providedPin, "", MAX_PIN_LENGTH).trim() || activePrivacyPin || null;
  if (!pin) {
    try {
      return decodeStoredBytes(raw, null).toString("utf8");
    } catch {
      throw new Error("加密文件需要先输入当前隐私密码");
    }
  }
  try {
    return decodeStoredBytes(raw, pin).toString("utf8");
  } catch {
    throw new Error("当前隐私密码无法解密这个文件");
  }
}

async function ensureNotesDatabaseReady() {
  const settings = await readStoredSettings();
  if (isStorageEncryptionEnabled(settings) && !activePrivacyPin) {
    throw new Error("Storage locked");
  }
  if (notesDbInitPromise) {
    await notesDbInitPromise;
  }
  if (!notesDb) {
    await initializeNotesDatabase(settings);
  }
  return settings;
}

function noteBackupCacheKey(prefix: string, id: string) {
  return `${prefix}:${id}`;
}

async function backupExistingNote(id: string, prefix = "note") {
  const settings = await readStoredSettings();
  if (!settings.backupHistoryEnabled) return;
  try {
    const note = await readNote(id);
    await writeStoredJsonFile(backupPath(prefix, id), note, settings);
    lastNoteBackupAt.set(noteBackupCacheKey(prefix, id), Date.now());
  } catch {
    // No backup is needed when the note does not exist yet.
  }
}

async function backupExistingNoteIfStale(id: string, prefix = "note", minIntervalMs = EDIT_BACKUP_INTERVAL_MS) {
  const settings = await readStoredSettings();
  if (!settings.backupHistoryEnabled) return;
  const cacheKey = noteBackupCacheKey(prefix, id);
  const now = Date.now();
  const cachedAt = lastNoteBackupAt.get(cacheKey);
  if (cachedAt !== undefined && now - cachedAt < minIntervalMs) {
    return;
  }
  try {
    const entries = await fs.readdir(backupsDir, { withFileTypes: true });
    const mtimes = await Promise.all(
      entries
        .filter((entry) => entry.isFile() && entry.name.startsWith(`${prefix}-`) && entry.name.endsWith(`-${id}.json`))
        .map(async (entry) => {
          const stat = await fs.stat(path.join(backupsDir, entry.name));
          return stat.mtimeMs;
        })
    );
    const latestMtime = mtimes.reduce((max, value) => (value > max ? value : max), 0);
    if (latestMtime > 0) {
      lastNoteBackupAt.set(cacheKey, latestMtime);
      if (now - latestMtime < minIntervalMs) return;
    }
  } catch {
    // Fall through to a best-effort backup when checking existing backups fails.
  }

  await backupExistingNote(id, prefix);
}

// 备份滚动保留窗口：超过 7 天的历史版本备份与写入中断的 .tmp 残留一律清理
const BACKUP_MAX_AGE_MS = 7 * 24 * 60 * 60_000;
const TMP_MAX_AGE_MS = 24 * 60 * 60_000;

async function pruneBackups() {
  const settings = await readStoredSettings();
  const limit = settings.backupHistoryEnabled ? settings.backupHistoryLimit : 0;
  try {
    const entries = await fs.readdir(backupsDir, { withFileTypes: true });
    const now = Date.now();
    const files = await Promise.all(
      entries
        .filter((entry) => entry.isFile() && (entry.name.endsWith(".json") || entry.name.endsWith(".tmp")))
        .map(async (entry) => {
          const filePath = path.join(backupsDir, entry.name);
          const stat = await fs.stat(filePath);
          return { fileName: entry.name, filePath, mtime: stat.mtimeMs, tmp: entry.name.endsWith(".tmp") };
        })
    );
    // 先按时间清（超期备份、超过一天的写入中断残留），再对每篇笔记分别按份数封顶
    const deletions = backupFilesToDelete(files, limit, now, BACKUP_MAX_AGE_MS, TMP_MAX_AGE_MS);
    if (deletions.length > 0) {
      lastNoteBackupAt.clear();
      await Promise.all(deletions.map((file) => fs.rm(file.filePath, { force: true })));
    }
  } catch {
    // Backup pruning should never block note saving.
  }
}

async function uniqueExportPath(directory: string, fileName: string) {
  const parsed = path.parse(fileName);
  let candidate = path.join(directory, fileName);
  let index = 2;
  while (true) {
    try {
      await fs.access(candidate, fsConstants.F_OK);
      candidate = path.join(directory, `${parsed.name}-${index}${parsed.ext}`);
      index += 1;
    } catch {
      return candidate;
    }
  }
}

function isBatchExportFormat(value: unknown): value is BatchExportFormat {
  return typeof value === "string" && ALLOWED_BATCH_EXPORT_FORMATS.has(value);
}

function coerceString(value: unknown, fallback = "", maxLength = MAX_TEXT_FIELD_LENGTH) {
  if (typeof value !== "string") return fallback;
  return value.slice(0, maxLength);
}

function normalizeTags(value: unknown) {
  if (!Array.isArray(value)) return [];
  return Array.from(
    new Set(
      value
        .filter((item): item is string => typeof item === "string")
        .map((item) => item.trim())
        .filter(Boolean)
        .map((item) => item.slice(0, 24))
    )
  ).slice(0, 12);
}

function normalizeFolder(value: unknown) {
  return (
    coerceString(value, "", MAX_FOLDER_LENGTH)
      // eslint-disable-next-line no-control-regex
      .replace(/[<>:"/\\|?*\x00-\x1f]/g, "_")
      .trim()
  );
}

function validateExternalUrl(value: string) {
  try {
    const url = new URL(value);
    return ALLOWED_EXTERNAL_PROTOCOLS.has(url.protocol) ? url.toString() : null;
  } catch {
    return null;
  }
}

function isAllowedAppNavigation(targetUrl: string) {
  try {
    const url = new URL(targetUrl);
    const devServer = process.env.VITE_DEV_SERVER_URL;
    if (devServer && url.origin === new URL(devServer).origin) return true;
    if (url.protocol !== "file:") return false;

    const rendererRoot = path.resolve(__dirname, "../renderer");
    const targetPath = path.resolve(decodeURIComponent(url.pathname.replace(/^\/([A-Za-z]:)/, "$1")));
    return targetPath === rendererRoot || targetPath.startsWith(`${rendererRoot}${path.sep}`);
  } catch {
    return false;
  }
}

function isExportFormat(value: unknown): value is ExportPayload["format"] {
  return typeof value === "string" && ALLOWED_EXPORT_FORMATS.has(value);
}

function normalizeThemePreset(value: unknown): AppSettings["themePreset"] {
  return typeof value === "string" && THEME_PRESETS.has(value) ? (value as AppSettings["themePreset"]) : "paper";
}

function sanitizeSettingsPayload(raw: unknown): SettingsUpdatePayload {
  if (!raw || typeof raw !== "object") {
    throw new Error("Invalid settings payload");
  }
  const payload = raw as Partial<SettingsUpdatePayload>;
  return {
    hotkey: coerceString(payload.hotkey, DEFAULT_HOTKEY, 120).trim() || DEFAULT_HOTKEY,
    startHidden: Boolean(payload.startHidden),
    lockOnHide: Boolean(payload.lockOnHide),
    idleLockMinutes: Math.min(Math.max(Number(payload.idleLockMinutes) || 0, 0), 240),
    backupHistoryEnabled: payload.backupHistoryEnabled !== false,
    backupHistoryLimit: Math.min(
      Math.max(Number(payload.backupHistoryLimit) || DEFAULT_BACKUP_HISTORY_LIMIT, 1),
      MAX_BACKUP_HISTORY_LIMIT
    ),
    encryptLocalData: Boolean(payload.encryptLocalData),
    launchAtLogin: Boolean(payload.launchAtLogin),
    alwaysOnTop: Boolean(payload.alwaysOnTop),
    theme: payload.theme === "dark" ? "dark" : "light",
    themePreset: normalizeThemePreset(payload.themePreset),
    fontFamily: coerceString(payload.fontFamily, "", 120),
    fontSize: Math.min(Math.max(Number(payload.fontSize) || 16, 13), 24),
    lineWidth: Math.min(Math.max(Number(payload.lineWidth) || 850, 640), 1600),
    lineWidthAuto: payload.lineWidthAuto !== false,
    lineHeight: Math.min(Math.max(Number(payload.lineHeight) || 1.72, 1.35), 2.2),
    trashRetentionDays: Number.isFinite(Number(payload.trashRetentionDays))
      ? Math.min(Math.max(Math.round(Number(payload.trashRetentionDays)), 0), 365)
      : 30,
    autoCheckUpdates: payload.autoCheckUpdates !== false,
    updateProxyEnabled: payload.updateProxyEnabled !== false,
    quickNewHotkey: coerceString(payload.quickNewHotkey, DEFAULT_QUICK_NEW_HOTKEY, 120).trim() || DEFAULT_QUICK_NEW_HOTKEY,
    customUpdateProxy: normalizeCustomProxyPrefix(payload.customUpdateProxy),
    currentPrivacyPin:
      typeof payload.currentPrivacyPin === "string" ? payload.currentPrivacyPin.slice(0, MAX_PIN_LENGTH) : undefined,
    privacyPin: typeof payload.privacyPin === "string" ? payload.privacyPin.slice(0, MAX_PIN_LENGTH) : undefined,
    clearPrivacyPin: Boolean(payload.clearPrivacyPin)
  };
}

function sanitizeNotePayload(raw: unknown): NoteRecord {
  if (!raw || typeof raw !== "object") {
    throw new Error("Invalid note payload");
  }

  const note = raw as Partial<NoteRecord>;
  if (typeof note.id !== "string") {
    throw new Error("Invalid note id");
  }
  assertNoteId(note.id);

  return normalizeNote({
    id: note.id,
    title: coerceString(note.title, "未命名记录", 300),
    excerpt: coerceString(note.excerpt, "", 500),
    tags: normalizeTags(note.tags),
    folder: normalizeFolder(note.folder),
    favoriteAt: typeof note.favoriteAt === "string" ? note.favoriteAt : null,
    archivedAt: typeof note.archivedAt === "string" ? note.archivedAt : null,
    trashedAt: typeof note.trashedAt === "string" ? note.trashedAt : null,
    pinnedAt: typeof note.pinnedAt === "string" ? note.pinnedAt : null,
    parentId: typeof note.parentId === "string" ? note.parentId : null,
    bodyFont: note.bodyFont ?? null,
    coverAsset: note.coverAsset ?? null,
    pageBg: note.pageBg ?? null,
    content: note.content && typeof note.content === "object" ? note.content : emptyDoc,
    html: coerceString(note.html),
    plainText: coerceString(note.plainText),
    createdAt: coerceString(note.createdAt, new Date().toISOString(), 80),
    updatedAt: coerceString(note.updatedAt, new Date().toISOString(), 80)
  });
}

function sanitizeExportPayload(raw: unknown): ExportPayload {
  if (!raw || typeof raw !== "object") {
    throw new Error("Invalid export payload");
  }
  const payload = raw as Partial<ExportPayload>;
  if (!isExportFormat(payload.format)) {
    throw new Error("Invalid export format");
  }
  return {
    format: payload.format,
    note: sanitizeNotePayload(payload.note),
    encrypted: Boolean(payload.encrypted),
    currentPrivacyPin:
      typeof payload.currentPrivacyPin === "string" ? payload.currentPrivacyPin.slice(0, MAX_PIN_LENGTH) : undefined
  };
}

function sanitizeBatchExportRequest(raw: unknown): BatchExportRequest {
  if (typeof raw === "string") {
    if (!isBatchExportFormat(raw)) {
      throw new Error("Invalid export format");
    }
    return { format: raw };
  }
  if (!raw || typeof raw !== "object") {
    throw new Error("Invalid export payload");
  }
  const payload = raw as Partial<BatchExportRequest>;
  if (!isBatchExportFormat(payload.format)) {
    throw new Error("Invalid export format");
  }
  return {
    format: payload.format,
    encrypted: Boolean(payload.encrypted),
    currentPrivacyPin:
      typeof payload.currentPrivacyPin === "string" ? payload.currentPrivacyPin.slice(0, MAX_PIN_LENGTH) : undefined
  };
}

async function renderNotePdfWithWindow(
  pdfWindow: BrowserWindow,
  note: NoteRecord,
  assetCache = new Map<string, string>()
): Promise<Uint8Array> {
  const html = buildHtmlExport({ ...note, content: await inlineAssetImages(note.content, attachmentsDir, assetCache) });
  await pdfWindow.loadURL(`data:text/html;charset=utf-8,${encodeURIComponent(html)}`);
  await pdfWindow.webContents.executeJavaScript(
    "document.fonts && document.fonts.ready ? document.fonts.ready.then(() => true) : Promise.resolve(true)",
    true
  );
  return await pdfWindow.webContents.printToPDF({
    printBackground: true,
    preferCSSPageSize: true,
    pageSize: "A4",
    margins: {
      top: 0,
      bottom: 0,
      left: 0,
      right: 0
    }
  });
}

function createHiddenPdfWindow() {
  return new BrowserWindow({
    show: false,
    width: 960,
    height: 1280,
    backgroundColor: "#ffffff",
    webPreferences: {
      sandbox: true,
      contextIsolation: true,
      nodeIntegration: false,
      backgroundThrottling: false
    }
  });
}

async function buildPdfExport(note: NoteRecord): Promise<Uint8Array> {
  const window = createHiddenPdfWindow();
  try {
    return await renderNotePdfWithWindow(window, note);
  } finally {
    if (!window.isDestroyed()) {
      window.destroy();
    }
  }
}

const BODY_FONT_IDS = new Set(["default", "serif", "mono", "rounded"]);
const COVER_ASSET_PATTERN = /^[A-Za-z0-9_-]+\.[A-Za-z0-9]{1,10}$/;
/** 页面背景：color:#rgb/#rrggbb、grad:#a,#b（最多双色）或 pattern:dots|grid|paper */
const PAGE_BG_PATTERN = /^(?:color|grad):#[0-9a-fA-F]{3,8}(?:,#[0-9a-fA-F]{3,8})?$|^pattern:(?:dots|grid|paper)$/;

function normalizeBodyFont(value: unknown): string | null {
  return typeof value === "string" && BODY_FONT_IDS.has(value) ? value : null;
}

function normalizeCoverAsset(value: unknown): string | null {
  if (typeof value !== "string") return null;
  return COVER_ASSET_PATTERN.test(value) ? value : null;
}

function normalizePageBg(value: unknown): string | null {
  if (typeof value !== "string" || !value) return null;
  return PAGE_BG_PATTERN.test(value) ? value.slice(0, 40) : null;
}

function normalizeNote(raw: Partial<NoteRecord>): NoteRecord {
  const now = new Date().toISOString();
  return {
    id: typeof raw.id === "string" && raw.id ? raw.id : randomUUID(),
    title: typeof raw.title === "string" && raw.title.trim() ? raw.title.trim() : "未命名记录",
    excerpt: typeof raw.excerpt === "string" ? raw.excerpt : "",
    tags: normalizeTags(raw.tags),
    folder: normalizeFolder(raw.folder),
    favoriteAt: typeof raw.favoriteAt === "string" ? raw.favoriteAt : null,
    archivedAt: typeof raw.archivedAt === "string" ? raw.archivedAt : null,
    trashedAt: typeof raw.trashedAt === "string" ? raw.trashedAt : null,
    pinnedAt: typeof raw.pinnedAt === "string" ? raw.pinnedAt : null,
    parentId: typeof raw.parentId === "string" && raw.parentId ? raw.parentId : null,
    bodyFont: normalizeBodyFont(raw.bodyFont),
    coverAsset: normalizeCoverAsset(raw.coverAsset),
    pageBg: normalizePageBg(raw.pageBg),
    // 旧折叠块的标题存在节点属性里，统一升级为文档内的标题/内容节点
    content: upgradeCollapsibleContent(raw.content ?? emptyDoc),
    html: typeof raw.html === "string" ? raw.html : "",
    plainText: typeof raw.plainText === "string" ? raw.plainText : "",
    createdAt: typeof raw.createdAt === "string" ? raw.createdAt : now,
    updatedAt: typeof raw.updatedAt === "string" ? raw.updatedAt : now
  };
}

type NoteSummaryDbRow = {
  id: string;
  title: string;
  excerpt: string;
  tags_json: string;
  folder: string;
  favorite_at: string | null;
  archived_at: string | null;
  trashed_at: string | null;
  pinned_at: string | null;
  created_at: string;
  updated_at: string;
};

function noteSummaryFromDbRow(row: NoteSummaryDbRow, meta?: NoteMetaRow): NoteSummary {
  return applyNoteMeta(
    {
      id: row.id,
      title: row.title,
      excerpt: row.excerpt,
      tags: normalizeTags(JSON.parse(row.tags_json || "[]")),
      folder: normalizeFolder(row.folder),
      favoriteAt: row.favorite_at,
      archivedAt: row.archived_at,
      trashedAt: row.trashed_at,
      pinnedAt: row.pinned_at,
      parentId: null,
      bodyFont: null,
      coverAsset: null,
      pageBg: null,
      createdAt: row.created_at,
      updatedAt: row.updated_at
    },
    meta ?? loadNoteMeta(row.id)
  );
}

type NoteDbRow = {
  id: string;
  title: string;
  excerpt: string;
  tags_json: string;
  folder: string;
  favorite_at: string | null;
  archived_at: string | null;
  trashed_at: string | null;
  pinned_at: string | null;
  content_json: string;
  html: string;
  plain_text: string;
  created_at: string;
  updated_at: string;
};

function noteToDbParams(note: NoteRecord) {
  return [
    note.id,
    note.title,
    note.excerpt,
    JSON.stringify(note.tags),
    note.folder,
    note.favoriteAt,
    note.archivedAt,
    note.trashedAt,
    note.pinnedAt,
    JSON.stringify(note.content),
    note.html,
    note.plainText,
    note.createdAt,
    note.updatedAt
  ];
}

function noteFromDbRow(row: NoteDbRow): NoteRecord {
  return normalizeNote({
    id: row.id,
    title: row.title,
    excerpt: row.excerpt,
    tags: JSON.parse(row.tags_json || "[]"),
    folder: row.folder,
    favoriteAt: row.favorite_at,
    archivedAt: row.archived_at,
    trashedAt: row.trashed_at,
    pinnedAt: row.pinned_at,
    content: JSON.parse(row.content_json || JSON.stringify(emptyDoc)),
    html: row.html,
    plainText: row.plain_text,
    createdAt: row.created_at,
    updatedAt: row.updated_at
  });
}

type NoteMetaRow = { id: string; parent_id: string | null; body_font: string | null; cover_asset: string | null; page_bg: string | null };

function loadAllNoteMeta(): Map<string, NoteMetaRow> {
  const rows = dbRows<NoteMetaRow>("SELECT id, parent_id, body_font, cover_asset, page_bg FROM note_meta");
  return new Map(rows.map((row) => [row.id, row]));
}

function loadNoteMeta(id: string): NoteMetaRow | undefined {
  return dbRows<NoteMetaRow>("SELECT id, parent_id, body_font, cover_asset, page_bg FROM note_meta WHERE id = ?", [id])[0];
}

function applyNoteMeta<T extends NoteSummary>(note: T, meta?: NoteMetaRow): T {
  if (!meta) return note;
  return {
    ...note,
    parentId: meta.parent_id,
    bodyFont: normalizeBodyFont(meta.body_font),
    coverAsset: normalizeCoverAsset(meta.cover_asset),
    pageBg: normalizePageBg(meta.page_bg)
  };
}

function upsertNoteMeta(note: NoteRecord) {
  dbExec(
    `INSERT INTO note_meta (id, parent_id, body_font, cover_asset, page_bg) VALUES (?, ?, ?, ?, ?)
     ON CONFLICT(id) DO UPDATE SET parent_id = excluded.parent_id, body_font = excluded.body_font, cover_asset = excluded.cover_asset, page_bg = excluded.page_bg`,
    [note.id, note.parentId ?? null, note.bodyFont ?? null, note.coverAsset ?? null, note.pageBg ?? null]
  );
}

const notifiedExternalConflicts = new Set<string>();

/** 右键/双击打开同一文件时复用已导入的笔记，不再重复建条 */
function setNoteFilePath(id: string, filePath: string, fileMtimeMs = 0) {
  dbExec(
    `INSERT INTO note_meta (id, parent_id, file_path, file_mtime_ms) VALUES (?, NULL, ?, ?)
     ON CONFLICT(id) DO UPDATE SET file_path = excluded.file_path, file_mtime_ms = excluded.file_mtime_ms`,
    [id, filePath, fileMtimeMs > 0 ? fileMtimeMs : null]
  );
}

/** 从文件导入的笔记：保存时把 markdown 同步写回原文件；若外部已被其他程序修改则提示冲突而不盲目覆盖 */
async function writeBackNoteFile(
  id: string,
  title: string,
  content: NoteRecord["content"],
  forceOverwrite = false
) {
  const row = dbRows<{ file_path: string | null; file_mtime_ms: number | null }>(
    "SELECT file_path, file_mtime_ms FROM note_meta WHERE id = ?",
    [id]
  )[0];
  const filePath = row?.file_path;
  if (!filePath) return;
  try {
    if (!forceOverwrite && typeof row.file_mtime_ms === "number" && row.file_mtime_ms > 0) {
      const diskStat = await fs.stat(filePath).catch(() => null);
      if (diskStat && diskStat.mtimeMs > row.file_mtime_ms + 500) {
        const conflictKey = `${id}:${Math.round(diskStat.mtimeMs)}`;
        if (!notifiedExternalConflicts.has(conflictKey)) {
          notifiedExternalConflicts.add(conflictKey);
          mainWindow?.webContents.send("notes:external-conflict", {
            noteId: id,
            noteTitle: title || "未命名记录",
            filePath
          } satisfies ExternalFileConflict);
        }
        writeDebugLog(`write-back skipped due to external modification file=${filePath}`);
        return;
      }
    }
    await atomicWriteFile(filePath, toMarkdown(await inlineAssetImages(content, attachmentsDir)));
    const nextStat = await fs.stat(filePath).catch(() => null);
    if (nextStat) {
      dbExec("UPDATE note_meta SET file_mtime_ms = ? WHERE id = ?", [nextStat.mtimeMs, id]);
      notesDbDirty = true;
    }
  } catch (error) {
    writeDebugLog(`write-back failed: ${String(error)} file=${filePath}`);
  }
}

async function loadSqliteRuntime() {
  if (!sqliteRuntimePromise) {
    sqliteRuntimePromise = (async () => {
      const dynamicImport = new Function("specifier", "return import(specifier)") as (
        specifier: string
      ) => Promise<any>;
      const module = await dynamicImport("@sqlite.org/sqlite-wasm");
      const initSqlite = module.default ?? module;
      return initSqlite({
        print: () => undefined,
        printErr: () => undefined
      });
    })();
  }
  sqliteRuntime = await sqliteRuntimePromise;
  return sqliteRuntime;
}

function dbExec(sql: string, bind: unknown[] = []) {
  if (!notesDb) throw new Error("Storage locked");
  notesDb.exec({ sql, bind });
}

function dbRows<T>(sql: string, bind: unknown[] = []) {
  if (!notesDb) throw new Error("Storage locked");
  const rows: T[] = [];
  notesDb.exec({
    sql,
    bind,
    rowMode: "object",
    callback: (row: T) => {
      rows.push(row);
    }
  });
  return rows;
}

async function persistNotesDatabase(settingsOverride?: StoredSettings) {
  if (!sqliteRuntime || !notesDb) return;
  if (notesDbFlushTimer) {
    clearTimeout(notesDbFlushTimer);
    notesDbFlushTimer = null;
  }
  notesDbFlushDeadline = 0;
  if (!notesDbDirty) return notesDbPersistQueue;
  const task = notesDbPersistQueue.then(async () => {
    if (!notesDbDirty || !sqliteRuntime || !notesDb) return;
    notesDbDirty = false;
    try {
      const bytes = sqliteRuntime.capi.sqlite3_js_db_export(notesDb);
      const settings = settingsOverride ?? (await readStoredSettings());
      await writeStoredBytesFile(databasePath, bytes, settings);
    } catch (error) {
      notesDbDirty = true;
      writeDebugLog(`notes database persist failed: ${String(error)}`);
      // 影子 JSON 已在 saveNote 内先落盘；数据库失败时保留脏标记并安排重试。
      scheduleNotesDatabasePersist();
      throw error;
    }
  });
  notesDbPersistQueue = task.then(
    () => undefined,
    () => undefined
  );
  return task;
}

function scheduleNotesDatabasePersist() {
  notesDbDirty = true;
  const now = Date.now();
  // 防抖合并连续编辑，但设置最迟落盘时间，避免长时间输入让数据库一直饥饿。
  if (!notesDbFlushDeadline) notesDbFlushDeadline = now + DB_FLUSH_MAX_DELAY_MS;
  const delay = Math.min(DB_FLUSH_DELAY_MS, Math.max(0, notesDbFlushDeadline - now));
  if (notesDbFlushTimer) clearTimeout(notesDbFlushTimer);
  notesDbFlushTimer = setTimeout(() => {
    notesDbFlushTimer = null;
    void persistNotesDatabase();
  }, delay);
}

function ensureNotesSchema() {
  dbExec(`
    PRAGMA journal_mode=MEMORY;
    CREATE TABLE IF NOT EXISTS notes (
      id TEXT PRIMARY KEY,
      title TEXT NOT NULL,
      excerpt TEXT NOT NULL,
      tags_json TEXT NOT NULL,
      folder TEXT NOT NULL,
      favorite_at TEXT,
      archived_at TEXT,
      trashed_at TEXT,
      pinned_at TEXT,
      content_json TEXT NOT NULL,
      html TEXT NOT NULL,
      plain_text TEXT NOT NULL,
      created_at TEXT NOT NULL,
      updated_at TEXT NOT NULL
    );
    CREATE INDEX IF NOT EXISTS idx_notes_updated_at ON notes(updated_at);
    CREATE INDEX IF NOT EXISTS idx_notes_pinned_at ON notes(pinned_at);
    CREATE INDEX IF NOT EXISTS idx_notes_folder ON notes(folder);
    CREATE VIRTUAL TABLE IF NOT EXISTS notes_fts USING fts5(
      id UNINDEXED,
      title,
      excerpt,
      tags,
      folder,
      plain_text,
      tokenize='trigram'
    );
    CREATE TABLE IF NOT EXISTS note_meta (
      id TEXT PRIMARY KEY,
      parent_id TEXT,
      file_path TEXT,
      file_mtime_ms REAL,
      body_font TEXT,
      cover_asset TEXT,
      page_bg TEXT
    );
    CREATE TABLE IF NOT EXISTS note_links (
      source_id TEXT NOT NULL,
      target_id TEXT NOT NULL,
      PRIMARY KEY (source_id, target_id)
    );
    CREATE INDEX IF NOT EXISTS idx_note_links_target_id ON note_links(target_id);
    CREATE TABLE IF NOT EXISTS note_tasks (
      note_id TEXT NOT NULL,
      task_index INTEGER NOT NULL,
      text TEXT NOT NULL,
      checked INTEGER NOT NULL,
      due_date TEXT,
      scheduled_date TEXT,
      remind_at TEXT,
      updated_at TEXT NOT NULL,
      PRIMARY KEY (note_id, task_index)
    );
    CREATE INDEX IF NOT EXISTS idx_note_tasks_due ON note_tasks(checked, due_date);
    CREATE INDEX IF NOT EXISTS idx_note_tasks_remind ON note_tasks(checked, remind_at);
    CREATE TABLE IF NOT EXISTS db_meta (
      key TEXT PRIMARY KEY,
      value TEXT NOT NULL
    );
  `);
  // 旧库的 note_meta 没有 file_path / file_mtime_ms 等列，补上（已存在则忽略）
  try {
    dbExec("ALTER TABLE note_meta ADD COLUMN file_path TEXT");
  } catch {
    // column already exists
  }
  try {
    dbExec("ALTER TABLE note_meta ADD COLUMN file_mtime_ms REAL");
  } catch {
    // column already exists
  }
  try {
    dbExec("ALTER TABLE note_meta ADD COLUMN body_font TEXT");
  } catch {
    // column already exists
  }
  try {
    dbExec("ALTER TABLE note_meta ADD COLUMN cover_asset TEXT");
  } catch {
    // column already exists
  }
  try {
    dbExec("ALTER TABLE note_meta ADD COLUMN page_bg TEXT");
  } catch {
    // column already exists
  }
}

function upsertNoteInDatabase(note: NoteRecord) {
  dbExec(
    `
      INSERT INTO notes (
        id, title, excerpt, tags_json, folder, favorite_at, archived_at, trashed_at,
        pinned_at, content_json, html, plain_text, created_at, updated_at
      )
      VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
      ON CONFLICT(id) DO UPDATE SET
        title = excluded.title,
        excerpt = excluded.excerpt,
        tags_json = excluded.tags_json,
        folder = excluded.folder,
        favorite_at = excluded.favorite_at,
        archived_at = excluded.archived_at,
        trashed_at = excluded.trashed_at,
        pinned_at = excluded.pinned_at,
        content_json = excluded.content_json,
        html = excluded.html,
        plain_text = excluded.plain_text,
        created_at = excluded.created_at,
        updated_at = excluded.updated_at
    `,
    noteToDbParams(note)
  );
  dbExec("DELETE FROM notes_fts WHERE id = ?", [note.id]);
  dbExec("INSERT INTO notes_fts(id, title, excerpt, tags, folder, plain_text) VALUES (?, ?, ?, ?, ?, ?)", [
    note.id,
    note.title,
    note.excerpt,
    note.tags.join(" "),
    note.folder,
    note.plainText
  ]);
  syncNoteLinksInDatabase(note.id, note.content);
  syncNoteTasksInDatabase(note.id, note.content, note.updatedAt);
}

function syncNoteLinksInDatabase(sourceId: string, content: NoteRecord["content"] | undefined) {
  dbExec("DELETE FROM note_links WHERE source_id = ?", [sourceId]);
  for (const targetId of extractLinkedNoteIds(content, sourceId)) {
    dbExec("INSERT OR IGNORE INTO note_links(source_id, target_id) VALUES (?, ?)", [sourceId, targetId]);
  }
}

function syncNoteTasksInDatabase(noteId: string, content: NoteRecord["content"] | undefined, updatedAt: string) {
  dbExec("DELETE FROM note_tasks WHERE note_id = ?", [noteId]);
  for (const item of extractIndexedTaskItems(content)) {
    dbExec(
      `INSERT INTO note_tasks (note_id, task_index, text, checked, due_date, scheduled_date, remind_at, updated_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?)`,
      [noteId, item.taskIndex, item.text, item.checked ? 1 : 0, item.dueDate, item.scheduledDate, item.remindAt, updatedAt]
    );
  }
}

function deleteNoteFromDatabase(id: string) {
  dbExec("DELETE FROM notes_fts WHERE id = ?", [id]);
  dbExec("DELETE FROM note_meta WHERE id = ?", [id]);
  dbExec("DELETE FROM note_links WHERE source_id = ? OR target_id = ?", [id, id]);
  dbExec("DELETE FROM note_tasks WHERE note_id = ?", [id]);
  dbExec("DELETE FROM notes WHERE id = ?", [id]);
}

function migrateNotesFtsIfNeeded() {
  const flag = dbRows<{ value: string }>("SELECT value FROM db_meta WHERE key = 'notes_fts_v2_trigram'");
  if (flag[0]?.value === "1") return;
  const rows = dbRows<{
    id: string;
    title: string;
    excerpt: string;
    tags_json: string;
    folder: string;
    plain_text: string;
  }>("SELECT id, title, excerpt, tags_json, folder, plain_text FROM notes");
  dbExec("BEGIN");
  try {
    dbExec("DROP TABLE IF EXISTS notes_fts");
    dbExec(`
      CREATE VIRTUAL TABLE notes_fts USING fts5(
        id UNINDEXED,
        title,
        excerpt,
        tags,
        folder,
        plain_text,
        tokenize='trigram'
      )
    `);
    for (const row of rows) {
      let tagsText = "";
      try {
        const tags = JSON.parse(row.tags_json || "[]");
        if (Array.isArray(tags)) tagsText = tags.join(" ");
      } catch {
        tagsText = "";
      }
      dbExec("INSERT INTO notes_fts(id, title, excerpt, tags, folder, plain_text) VALUES (?, ?, ?, ?, ?, ?)", [
        row.id,
        row.title,
        row.excerpt,
        tagsText,
        row.folder,
        row.plain_text
      ]);
    }
    dbExec("INSERT OR REPLACE INTO db_meta(key, value) VALUES ('notes_fts_v2_trigram', '1')");
    dbExec("COMMIT");
    notesDbDirty = true;
  } catch (error) {
    try {
      dbExec("ROLLBACK");
    } catch {
      // ignore rollback error
    }
    throw error;
  }
}

function backfillNoteTasksIfNeeded() {
  const flag = dbRows<{ value: string }>("SELECT value FROM db_meta WHERE key = 'note_tasks_v1'");
  if (flag[0]?.value === "1") return;
  const rows = dbRows<{ id: string; content_json: string; updated_at: string }>(
    "SELECT id, content_json, updated_at FROM notes"
  );
  dbExec("BEGIN");
  try {
    for (const row of rows) {
      try {
        const parsed = JSON.parse(row.content_json) as NoteRecord["content"];
        syncNoteTasksInDatabase(row.id, parsed, row.updated_at);
      } catch {
        dbExec("DELETE FROM note_tasks WHERE note_id = ?", [row.id]);
      }
    }
    dbExec("INSERT OR REPLACE INTO db_meta(key, value) VALUES ('note_tasks_v1', '1')");
    dbExec("COMMIT");
    notesDbDirty = true;
  } catch (error) {
    try {
      dbExec("ROLLBACK");
    } catch {
      // ignore rollback error
    }
    throw error;
  }
}

function backfillNoteLinksIfNeeded() {
  const flag = dbRows<{ value: string }>("SELECT value FROM db_meta WHERE key = 'note_links_v1'");
  if (flag[0]?.value === "1") return;
  const rows = dbRows<{ id: string; content_json: string }>("SELECT id, content_json FROM notes");
  dbExec("BEGIN");
  try {
    for (const row of rows) {
      try {
        const parsed = JSON.parse(row.content_json) as NoteRecord["content"];
        syncNoteLinksInDatabase(row.id, parsed);
      } catch {
        dbExec("DELETE FROM note_links WHERE source_id = ?", [row.id]);
      }
    }
    dbExec("INSERT OR REPLACE INTO db_meta(key, value) VALUES ('note_links_v1', '1')");
    dbExec("COMMIT");
    notesDbDirty = true;
  } catch (error) {
    try {
      dbExec("ROLLBACK");
    } catch {
      // ignore rollback error
    }
    throw error;
  }
}

function updateNoteMetaFields(
  id: string,
  patch: {
    pinnedAt?: string | null;
    favoriteAt?: string | null;
    archivedAt?: string | null;
    trashedAt?: string | null;
  }
) {
  const columns: string[] = [];
  const values: (string | null)[] = [];
  if ("pinnedAt" in patch) {
    columns.push("pinned_at = ?");
    values.push(patch.pinnedAt ?? null);
  }
  if ("favoriteAt" in patch) {
    columns.push("favorite_at = ?");
    values.push(patch.favoriteAt ?? null);
  }
  if ("archivedAt" in patch) {
    columns.push("archived_at = ?");
    values.push(patch.archivedAt ?? null);
  }
  if ("trashedAt" in patch) {
    columns.push("trashed_at = ?");
    values.push(patch.trashedAt ?? null);
  }
  values.push(id);
  dbExec(`UPDATE notes SET ${columns.join(", ")} WHERE id = ?`, values);
}

const SYNC_MTIME_SLACK_MS = 5_000;

async function syncJsonNotesToDatabase(dbMtimeMs = 0): Promise<boolean> {
  const entries = await fs.readdir(notesDir, { withFileTypes: true }).catch(() => []);
  const noteFiles = entries
    .filter((entry) => entry.isFile() && entry.name.endsWith(".json") && NOTE_ID_PATTERN.test(path.basename(entry.name, ".json")))
    .map((entry) => entry.name);
  if (noteFiles.length === 0) return false;

  // 先只查 id 列表，已存在且早于 db 的影子 JSON 跳过读取解密与全库比对
  const existingIds = new Set(dbRows<{ id: string }>("SELECT id FROM notes").map((row) => row.id));
  const candidates: string[] = [];

  if (dbMtimeMs <= 0) {
    candidates.push(...noteFiles);
  } else {
    await Promise.all(
      noteFiles.map(async (file) => {
        const id = path.basename(file, ".json");
        if (!existingIds.has(id)) {
          candidates.push(file);
          return;
        }
        const stat = await fs.stat(path.join(notesDir, file)).catch(() => null);
        if (!stat || stat.mtimeMs + SYNC_MTIME_SLACK_MS >= dbMtimeMs) {
          candidates.push(file);
        }
      })
    );
  }

  if (candidates.length === 0) return false;

  const corruptDir = path.join(notesDir, "corrupt");
  let changed = false;

  dbExec("BEGIN");
  try {
    for (const file of candidates) {
      const filePath = path.join(notesDir, file);
      try {
        const raw = await readStoredTextFile(filePath);
        const note = normalizeNote(JSON.parse(raw));
        const existingRow = existingIds.has(note.id)
          ? dbRows<NoteDbRow>(
              `SELECT
                id, title, excerpt, tags_json, folder, favorite_at, archived_at, trashed_at,
                pinned_at, content_json, html, plain_text, created_at, updated_at
              FROM notes WHERE id = ?`,
              [note.id]
            )[0]
          : undefined;
        const existing = existingRow ? noteFromDbRow(existingRow) : undefined;
        const shouldSync =
          !existing ||
          Date.parse(note.updatedAt) > Date.parse(existing.updatedAt) ||
          (note.updatedAt === existing.updatedAt && JSON.stringify(note) !== JSON.stringify(existing));
        if (shouldSync) {
          upsertNoteInDatabase(note);
          existingIds.add(note.id);
          changed = true;
        }
      } catch {
        await fs.mkdir(corruptDir, { recursive: true });
        await fs.rename(filePath, path.join(corruptDir, `${Date.now()}-${file}`)).catch(() => undefined);
      }
    }
    dbExec("COMMIT");
  } catch (error) {
    dbExec("ROLLBACK");
    throw error;
  }
  if (changed) {
    notesDbDirty = true;
  }
  return changed;
}

async function initializeNotesDatabase(settings?: StoredSettings) {
  if (notesDbInitPromise) return notesDbInitPromise;
  const initTask = (async () => {
    const effectiveSettings = settings ?? (await readStoredSettings());
    if (notesDb) {
      notesDb.close();
      notesDb = null;
    }
    notesDbDirty = false;

    const sqlite3 = await loadSqliteRuntime();
    let loadedExistingDb = false;
    let dbMtimeMs = 0;
    try {
      const [bytes, stat] = await Promise.all([readStoredBytesFile(databasePath), fs.stat(databasePath)]);
      sqlite3.capi.sqlite3_js_posix_create_file(databaseVirtualPath, bytes);
      loadedExistingDb = true;
      dbMtimeMs = stat.mtimeMs;
    } catch {
      // A missing database file means this is the first launch for the data directory.
    }

    notesDb = new sqlite3.oo1.DB(databaseVirtualPath, "c");
    sqlite3.capi.sqlite3_trace_v2(notesDb.pointer, 0, 0, 0);
    ensureNotesSchema();
    migrateNotesFtsIfNeeded();
    const jsonChanged = await syncJsonNotesToDatabase(loadedExistingDb ? dbMtimeMs : 0);
    backfillNoteLinksIfNeeded();
    backfillNoteTasksIfNeeded();
    if (!loadedExistingDb) {
      notesDbDirty = true;
    }
    if (notesDbDirty || jsonChanged) {
      await persistNotesDatabase(effectiveSettings);
    }
  })();
  notesDbInitPromise = initTask;
  try {
    await initTask;
  } finally {
    if (notesDbInitPromise === initTask) {
      notesDbInitPromise = null;
    }
  }
}

async function writeNoteToDatabase(note: NoteRecord, persist = true) {
  await ensureNotesDatabaseReady();
  upsertNoteInDatabase(note);
  upsertNoteMeta(note);
  notesDbDirty = true;
  await writeNoteShadowFile(note);
  if (persist) scheduleNotesDatabasePersist();
}

async function readStoredSettings(): Promise<StoredSettings> {
  if (settingsCache) return settingsCache;
  try {
    const raw = await fs.readFile(settingsPath, "utf8");
    settingsCache = sanitizeStoredSettings(JSON.parse(raw) as Partial<StoredSettings>);
    return settingsCache;
  } catch {
    await writeStoredSettings(DEFAULT_SETTINGS);
    settingsCache = DEFAULT_SETTINGS;
    return DEFAULT_SETTINGS;
  }
}

async function readSettings(): Promise<AppSettings> {
  return publicSettings(await readStoredSettings(), activePrivacyPin);
}

async function writeStoredSettings(settings: StoredSettings) {
  settingsCache = sanitizeStoredSettings(settings);
  await atomicWriteFile(settingsPath, JSON.stringify(settingsCache, null, 2));
}

function hasFastPinHash(settings: StoredSettings) {
  return Boolean(settings.privacyPinHash && settings.privacyPinSalt && !settings.privacyPinKdf);
}

async function refreshPinHashAfterUnlock(settings: StoredSettings, pin: string) {
  if (!settings.privacyPinHash || !settings.privacyPinSalt || hasFastPinHash(settings)) return settings;
  const next: StoredSettings = {
    ...settings,
    privacyPinKdf: null,
    privacyPinHash: hashPin(pin, settings.privacyPinSalt)
  };
  await writeStoredSettings(next);
  return next;
}

async function rewriteStoredJsonFiles(
  directory: string,
  currentPin: string | null,
  nextSettings: StoredSettings,
  nextPin: string | null
) {
  const entries = await fs.readdir(directory, { withFileTypes: true }).catch(() => []);
  for (const entry of entries) {
    if (!entry.isFile() || !entry.name.endsWith(".json")) continue;
    const filePath = path.join(directory, entry.name);
    const raw = decodeStoredBytes(await fs.readFile(filePath), currentPin).toString("utf8");
    const pinBeforeWrite = activePrivacyPin;
    activePrivacyPin = nextPin;
    try {
      await writeStoredBytesFile(filePath, Buffer.from(raw, "utf8"), nextSettings);
    } finally {
      activePrivacyPin = pinBeforeWrite;
    }
  }
}

async function reconfigureLocalStorage(current: StoredSettings, next: StoredSettings, nextPin: string | null) {
  const currentPin = activePrivacyPin;
  if (!notesDb) {
    const pinBeforeReload = activePrivacyPin;
    activePrivacyPin = nextPin;
    try {
      if (!isStorageEncryptionEnabled(next) || nextPin) {
        await initializeNotesDatabase(next);
      }
    } finally {
      activePrivacyPin = pinBeforeReload;
    }
    return;
  }

  const pinBeforeRewrite = activePrivacyPin;
  activePrivacyPin = nextPin;
  try {
    notesDbDirty = true;
    await persistNotesDatabase(next);
    await rewriteStoredJsonFiles(notesDir, currentPin, next, nextPin);
    if (!next.backupHistoryEnabled) {
      await pruneBackups();
    } else {
      await rewriteStoredJsonFiles(backupsDir, currentPin, next, nextPin);
      await pruneBackups();
    }
  } finally {
    activePrivacyPin = pinBeforeRewrite;
  }
}

async function updateStoredSettings(payload: SettingsUpdatePayload): Promise<AppSettings> {
  const current = await readStoredSettings();
  const requiresCurrentPin =
    Boolean(current.privacyPinHash && current.privacyPinSalt) &&
    (Boolean(payload.clearPrivacyPin) ||
      (typeof payload.privacyPin === "string" && payload.privacyPin.trim()) ||
      Boolean(payload.encryptLocalData) !== Boolean(current.storageEncrypted));
  const verifiedCurrentPin = requiresCurrentPin
    ? resolveVerifiedPin(current, payload.currentPrivacyPin, activePrivacyPin, false)
    : activePrivacyPin;
  const nextPin = payload.clearPrivacyPin
    ? null
    : typeof payload.privacyPin === "string" && payload.privacyPin.trim()
      ? payload.privacyPin.trim().slice(0, MAX_PIN_LENGTH)
      : verifiedCurrentPin;
  const next: StoredSettings = {
    ...current,
    hotkey: payload.hotkey || DEFAULT_HOTKEY,
    startHidden: Boolean(payload.startHidden),
    lockOnHide: Boolean(payload.lockOnHide),
    idleLockMinutes: payload.idleLockMinutes,
    backupHistoryEnabled: Boolean(payload.backupHistoryEnabled),
    backupHistoryLimit: payload.backupHistoryLimit,
    storageEncrypted: Boolean(payload.encryptLocalData),
    launchAtLogin: Boolean(payload.launchAtLogin),
    alwaysOnTop: Boolean(payload.alwaysOnTop),
    theme: payload.theme === "dark" ? "dark" : "light",
    themePreset: normalizeThemePreset(payload.themePreset),
    fontFamily: payload.fontFamily,
    fontSize: payload.fontSize,
    lineWidth: payload.lineWidth,
    lineWidthAuto: payload.lineWidthAuto,
    lineHeight: payload.lineHeight,
    trashRetentionDays: payload.trashRetentionDays ?? current.trashRetentionDays,
    autoCheckUpdates: payload.autoCheckUpdates !== false,
    updateProxyEnabled: payload.updateProxyEnabled !== false,
    quickNewHotkey: payload.quickNewHotkey || DEFAULT_QUICK_NEW_HOTKEY,
    customUpdateProxy: payload.customUpdateProxy ?? ""
  };

  if (payload.clearPrivacyPin) {
    next.privacyPinHash = null;
    next.privacyPinSalt = null;
    next.privacyPinKdf = null;
  } else if (typeof payload.privacyPin === "string" && payload.privacyPin.trim()) {
    const pin = payload.privacyPin.trim().slice(0, MAX_PIN_LENGTH);
    const salt = randomBytes(16).toString("hex");
    next.privacyPinSalt = salt;
    next.privacyPinKdf = null;
    next.privacyPinHash = hashPin(pin, salt);
  }

  if (next.storageEncrypted && !(next.privacyPinHash && next.privacyPinSalt && nextPin)) {
    throw new Error("开启本地加密前需要先输入隐私密码");
  }

  if (!next.privacyPinHash || !next.privacyPinSalt) {
    next.storageEncrypted = false;
  }

  const previousPin = activePrivacyPin;
  const storageChanged =
    current.backupHistoryEnabled !== next.backupHistoryEnabled ||
    current.backupHistoryLimit !== next.backupHistoryLimit ||
    isStorageEncryptionEnabled(current) !== isStorageEncryptionEnabled(next) ||
    current.privacyPinHash !== next.privacyPinHash ||
    current.privacyPinSalt !== next.privacyPinSalt ||
    JSON.stringify(current.privacyPinKdf) !== JSON.stringify(next.privacyPinKdf);
  if (storageChanged) {
    const currentPin = activePrivacyPin;
    let backup: Awaited<ReturnType<typeof beginStorageReconfigurationBackup>> | null = null;
    try {
      if (notesDb) await persistNotesDatabase();
      backup = await beginStorageReconfigurationBackup(dataRootDir);
      await reconfigureLocalStorage(current, next, nextPin);
      await writeStoredSettings(next);
    } catch (error) {
      if (backup) {
        if (notesDb) {
          try {
            notesDb.close();
          } catch {
            // The database is replaced from the backup below.
          }
          notesDb = null;
        }
        activePrivacyPin = currentPin;
        try {
          await restoreStorageReconfigurationBackup(backup);
          await ensureStorage();
        } catch (restoreError) {
          throw new Error(`本地存储切换失败，自动恢复也失败：${String(restoreError)}`, { cause: restoreError });
        }
      }
      throw error;
    }
    if (backup) await cleanupStorageReconfigurationBackup(backup).catch(() => undefined);
  }
  activePrivacyPin = next.storageEncrypted || next.privacyPinHash ? nextPin : null;
  if (!activePrivacyPin || activePrivacyPin !== previousPin) {
    clearStorageKeyCache();
  }
  if (!storageChanged) await writeStoredSettings(next);
  if (!next.backupHistoryEnabled) {
    await pruneBackups();
  }
  app.setLoginItemSettings({
    openAtLogin: next.launchAtLogin,
    openAsHidden: next.startHidden
  });
  mainWindow?.setAlwaysOnTop(next.alwaysOnTop);
  applyTitleBarOverlay(next.theme);
  refreshIdleLockMonitor();
  return publicSettings(next, activePrivacyPin);
}

/** 清理空占位记录（新建后从未输入、或正文被删光后遗留的"未命名记录"），
 *  与渲染端 isBlankNote 同一判定；图片/公式笔记（plainText 为空但有内容）排除 */
async function purgeBlankNotes() {
  await ensureNotesDatabaseReady();
  // 只清理「较早遗留」的空占位记录：updatedAt 在 10 分钟内的新建笔记可能是用户刚建、
  // 还没来得及输入第一个字（60s 任务扫描会轮询 listNotes），此时删除会让后续保存
  // 抛 Note not found；离开笔记的即时清理由渲染层 activeId 切换路径负责
  const staleBefore = new Date(Date.now() - 10 * 60_000).toISOString();
  const rows = dbRows<{ id: string }>(
    `SELECT id FROM notes
     WHERE trashed_at IS NULL
       AND title IN ('', '未命名记录')
       AND TRIM(COALESCE(plain_text, '')) = ''
       AND html NOT LIKE '%<img%'
       AND content_json NOT LIKE '%"image"%'
       AND content_json NOT LIKE '%mathBlock%'
       AND content_json NOT LIKE '%mathInline%'
       AND updated_at < ?`,
    [staleBefore]
  );
  if (rows.length === 0) return;
  for (const row of rows) {
    deleteNoteFromDatabase(row.id);
    await fs.rm(notePath(row.id), { force: true }).catch(() => undefined);
  }
  notesDbDirty = true;
  await persistNotesDatabase();
}

async function listNoteSummaries(): Promise<NoteSummary[]> {
  await ensureNotesDatabaseReady();
  const metaMap = loadAllNoteMeta();
  return sortNotes(
    dbRows<NoteSummaryDbRow>(
      `SELECT
        id, title, excerpt, tags_json, folder, favorite_at, archived_at, trashed_at,
        pinned_at, created_at, updated_at
      FROM notes`
    ).map((row) => noteSummaryFromDbRow(row, metaMap.get(row.id)))
  ) as NoteSummary[];
}

async function queryNotes(whereClause = "", bind: unknown[] = []): Promise<NoteRecord[]> {
  await ensureNotesDatabaseReady();
  const metaMap = loadAllNoteMeta();
  const sql = `SELECT
      id, title, excerpt, tags_json, folder, favorite_at, archived_at, trashed_at,
      pinned_at, content_json, html, plain_text, created_at, updated_at
    FROM notes${whereClause ? ` ${whereClause}` : ""}`;
  const notes = dbRows<NoteDbRow>(sql, bind).map((row) => applyNoteMeta(noteFromDbRow(row), metaMap.get(row.id)));
  return sortNotes(notes);
}

async function listNotes(): Promise<NoteRecord[]> {
  return queryNotes();
}

async function listActiveNotes(): Promise<NoteRecord[]> {
  return queryNotes("WHERE trashed_at IS NULL");
}

/** 仅查询包含未完成 taskItem 的笔记（通过 note_tasks 索引表），避免全表扫描与无效反序列化 */
async function listTaskCandidateNotes(): Promise<NoteRecord[]> {
  await ensureNotesDatabaseReady();
  const metaMap = loadAllNoteMeta();
  return dbRows<NoteDbRow>(
    `SELECT DISTINCT
      n.id, n.title, n.excerpt, n.tags_json, n.folder, n.favorite_at, n.archived_at, n.trashed_at,
      n.pinned_at, n.content_json, n.html, n.plain_text, n.created_at, n.updated_at
    FROM notes n
    INNER JOIN note_tasks t ON t.note_id = n.id
    WHERE n.trashed_at IS NULL
      AND t.checked = 0`
  ).map((row) => applyNoteMeta(noteFromDbRow(row), metaMap.get(row.id)));
}

/** 已提醒过的任务键（noteId + 文本 + 时间），本次会话内去重 */
const notifiedTaskKeys = new Set<string>();

type DueTaskRow = {
  note_id: string;
  note_title: string;
  text: string;
  due_date: string | null;
  remind_at: string | null;
};

/** 周期维护：空占位清理 + 回收站过期清理 + 备份滚动修剪（7 天窗口）。延迟数秒首跑以免争抢冷启动 IO */
function startMaintenanceScheduler() {
  async function run() {
    await purgeBlankNotes().catch(() => undefined);
    await purgeExpiredTrash().catch(() => undefined);
    await pruneBackups().catch(() => undefined);
  }

  setTimeout(() => void run(), 5000).unref();
  setInterval(() => void run(), 6 * 60 * 60_000).unref();
}

/** 周期扫描到期任务并弹系统通知（直接命中 note_tasks 索引表，不再每分钟遍历所有 AST） */
function startTaskReminderScheduler() {
  async function run() {
    try {
      await ensureNotesDatabaseReady();
      const now = new Date();
      const today = `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, "0")}-${String(now.getDate()).padStart(2, "0")}`;
      const nowIso = now.toISOString();
      const dueRows = dbRows<DueTaskRow>(
        `SELECT t.note_id, n.title AS note_title, t.text, t.due_date, t.remind_at
         FROM note_tasks t
         INNER JOIN notes n ON n.id = t.note_id
         WHERE n.trashed_at IS NULL
           AND t.checked = 0
           AND t.text != ''
           AND ((t.remind_at IS NOT NULL AND t.remind_at <= ?) OR (t.due_date IS NOT NULL AND t.due_date <= ?))
         ORDER BY t.updated_at DESC
         LIMIT 20`,
        [nowIso, today]
      );
      let shownCount = 0;
      for (const row of dueRows) {
        if (shownCount >= 5) break;
        const text = row.text.trim().slice(0, 60);
        if (!text) continue;
        const noteTitle = row.note_title || "未命名记录";
        const isRemindDue = Boolean(row.remind_at && row.remind_at <= nowIso);
        const keyStamp = isRemindDue ? row.remind_at : row.due_date;
        const key = `${row.note_id}|${text}|${keyStamp}`;
        if (notifiedTaskKeys.has(key)) continue;
        notifiedTaskKeys.add(key);
        shownCount += 1;
        const body = isRemindDue ? `提醒：${text}（${noteTitle}）` : `任务到期：${text}（${noteTitle}）`;
        const notification = new Notification({
          title: "随记 · 任务提醒",
          body,
          icon: path.join(__dirname, "../build/icon.ico")
        });
        notification.on("click", () => {
          if (mainWindow?.isMinimized() || !mainWindow?.isVisible()) {
            mainWindow?.show();
          }
          mainWindow?.webContents.send("task:open-due", { noteId: row.note_id, text });
        });
        notification.show();
      }
    } catch (error) {
      writeDebugLog(`task reminder failed: ${String(error)}`);
    }
  }
  setTimeout(() => void run(), 20000).unref();
  setInterval(() => void run(), 60 * 1000).unref();
}

type BacklinkItem = { id: string; title: string; kind: "linked" | "unlinked" };

async function listBacklinks(id: string): Promise<BacklinkItem[]> {
  await ensureNotesDatabaseReady();
  assertNoteId(id);
  const active = await readNote(id);
  const linkedRows = dbRows<{ id: string; title: string }>(
    `SELECT n.id, n.title
     FROM note_links l
     JOIN notes n ON n.id = l.source_id
     WHERE l.target_id = ?
       AND n.trashed_at IS NULL
       AND n.id != ?
     ORDER BY n.updated_at DESC`,
    [active.id, active.id]
  );

  const items: BacklinkItem[] = [];
  const linkedIds = new Set<string>();
  for (const row of linkedRows) {
    if (linkedIds.has(row.id)) continue;
    linkedIds.add(row.id);
    items.push({ id: row.id, title: row.title || "未命名记录", kind: "linked" });
  }

  const titleKey = active.title.trim();
  if (titleKey.length > 0) {
    const mentionRows = dbRows<{ id: string; title: string }>(
      `SELECT id, title
       FROM notes
       WHERE trashed_at IS NULL
         AND id != ?
         AND plain_text LIKE ? ESCAPE '\\'
       ORDER BY updated_at DESC`,
      [active.id, `%${escapeSqlLike(titleKey)}%`]
    );
    for (const row of mentionRows) {
      if (linkedIds.has(row.id)) continue;
      items.push({ id: row.id, title: row.title || "未命名记录", kind: "unlinked" });
    }
  }
  return items;
}

async function searchNoteHits(rawQuery: string): Promise<NoteSearchHit[]> {
  try {
    await ensureNotesDatabaseReady();
  } catch {
    return [];
  }
  const query = coerceString(rawQuery, "", 500).trim();
  const ftsQuery = buildFtsQuery(query);
  if (!ftsQuery) return [];

  const needsFallback = needsTrigramFallback(query);
  const hits = new Map<string, string>();
  if (!needsFallback) {
    try {
      const ftsRows = dbRows<{ id: string; snippet: string }>(
        "SELECT id, snippet(notes_fts, 5, '', '', '…', 18) AS snippet FROM notes_fts WHERE notes_fts MATCH ? ORDER BY bm25(notes_fts) LIMIT 1000",
        [ftsQuery]
      );
      for (const row of ftsRows) {
        hits.set(row.id, (row.snippet ?? "").replace(/\s+/g, " ").trim());
      }
    } catch {
      // FTS 查询语法异常时仍允许后续 LIKE 兜底继续工作
    }
  }

  // FTS5 trigram 索引原生覆盖 >=3 字符中文与英文子串；仅在含 <3 字符短词或 FTS 未命中时才走 LIKE 兜底
  const tokens = splitSearchTokens(query);
  if (tokens.length > 0 && (needsFallback || hits.size === 0)) {
    try {
      const clauses = tokens.map(
        () => "(title LIKE ? ESCAPE '\\' OR excerpt LIKE ? ESCAPE '\\' OR tags_json LIKE ? ESCAPE '\\' OR folder LIKE ? ESCAPE '\\' OR plain_text LIKE ? ESCAPE '\\')"
      );
      const params: string[] = [];
      for (const token of tokens) {
        const like = `%${escapeSqlLike(token)}%`;
        params.push(like, like, like, like, like);
      }
      const fallbackRows = dbRows<{ id: string; plain_text: string }>(
        `SELECT id, plain_text FROM notes WHERE ${clauses.join(" AND ")} ORDER BY updated_at DESC LIMIT 1000`,
        params
      );
      for (const row of fallbackRows) {
        const snippet = extractMatchSnippet(row.plain_text ?? "", query);
        if (!hits.has(row.id) || (!hits.get(row.id) && snippet)) {
          hits.set(row.id, snippet || hits.get(row.id) || "");
        }
      }
    } catch {
      // 忽略兜底查询失败
    }
  }

  return Array.from(hits.entries()).map(([id, snippet]) => ({ id, snippet }));
}

async function searchNoteIds(query: string): Promise<string[]> {
  const hits = await searchNoteHits(query);
  return hits.map((hit) => hit.id);
}

async function collectBackupAttachments(notes: NoteRecord[]): Promise<BackupAttachment[] | undefined> {
  return collectBackupAttachmentsFromDir(notes, attachmentsDir);
}

async function exportAllNotesBackup(options?: BackupExportOptions) {
  const notes = await listNotes();
  const settings = await readStoredSettings();
  const encrypted = Boolean(options?.encrypted);
  const verifiedPin = encrypted ? resolveVerifiedPin(settings, options?.currentPrivacyPin, activePrivacyPin) : null;
  const backup: NotesBackup = {
    app: "suiji",
    version: app.getVersion(),
    exportedAt: new Date().toISOString(),
    notes
  };
  // 把记录引用的图片附件一并打进备份，恢复后图片才能跟随迁移
  const attachments = await collectBackupAttachments(notes);
  if (attachments) backup.attachments = attachments;
  const result = mainWindow
    ? await dialog.showSaveDialog(mainWindow, {
        title: encrypted ? "导出加密备份" : "备份全部记录",
        defaultPath: defaultBackupName(encrypted),
        filters: [
          encrypted
            ? { name: "Suiji Encrypted Backup", extensions: ["suiji-backup"] }
            : { name: "JSON Backup", extensions: ["json"] },
          { name: "All Files", extensions: ["*"] }
        ]
      })
    : await dialog.showSaveDialog({
        title: encrypted ? "导出加密备份" : "备份全部记录",
        defaultPath: defaultBackupName(encrypted),
        filters: [
          encrypted
            ? { name: "Suiji Encrypted Backup", extensions: ["suiji-backup"] }
            : { name: "JSON Backup", extensions: ["json"] },
          { name: "All Files", extensions: ["*"] }
        ]
      });

  if (result.canceled || !result.filePath) return null;
  if (encrypted && verifiedPin) {
    await writeEncryptedBackupExport(result.filePath, backup, verifiedPin);
  } else {
    // 大型带图备份跳过缩进空白，降低峰值内存与序列化开销
    await atomicWriteFile(result.filePath, JSON.stringify(backup));
  }
  return result.filePath;
}

async function restoreNotesBackup(options?: BackupImportOptions): Promise<RestoreResult | null> {
  const result = mainWindow
    ? await dialog.showOpenDialog(mainWindow, {
        title: "恢复记录备份",
        properties: ["openFile"],
        filters: [
          { name: "Suiji Backup", extensions: ["json", "suiji-backup"] },
          { name: "All Files", extensions: ["*"] }
        ]
      })
    : await dialog.showOpenDialog({
        title: "恢复记录备份",
        properties: ["openFile"],
        filters: [
          { name: "Suiji Backup", extensions: ["json", "suiji-backup"] },
          { name: "All Files", extensions: ["*"] }
        ]
      });

  if (result.canceled || result.filePaths.length === 0) return null;

  const warningOptions: MessageBoxOptions = {
    type: "warning",
    buttons: ["继续恢复", "取消"],
    cancelId: 1,
    defaultId: 1,
    title: "恢复记录备份",
    message: "恢复会导入备份中的记录",
    detail: "如果备份中存在和本地相同 ID 的记录，本地记录会先保存到 backups/ 后再被覆盖。"
  };
  const warning = mainWindow
    ? await dialog.showMessageBox(mainWindow, warningOptions)
    : await dialog.showMessageBox(warningOptions);
  if (warning.response !== 0) return null;

  const raw = await readImportedBackupText(result.filePaths[0], options?.currentPrivacyPin);
  const parsed = JSON.parse(raw) as Partial<NotesBackup>;
  await restoreBackupAttachments(parsed.attachments);
  const backupNotes = parseBackupNotes(parsed);
  return importSanitizedNotes(backupNotes, "restore");
}

async function restoreBackupAttachments(attachments: unknown) {
  if (!Array.isArray(attachments) || attachments.length === 0) return;
  await fs.mkdir(attachmentsDir, { recursive: true });
  for (const item of attachments as Array<{ name?: unknown; data?: unknown }>) {
    const name = typeof item?.name === "string" ? path.basename(item.name) : "";
    const data = typeof item?.data === "string" ? item.data : "";
    if (!name || name !== item?.name || !data) continue;
    const buffer = Buffer.from(data, "base64");
    if (!buffer.byteLength || buffer.byteLength > MAX_ASSET_BYTES) continue;
    await fs.writeFile(path.join(attachmentsDir, name), buffer).catch(() => undefined);
  }
}

async function importEncryptedExport(
  options?: EncryptedExportImportOptions
): Promise<EncryptedExportImportResult | null> {
  const result = mainWindow
    ? await dialog.showOpenDialog(mainWindow, {
        title: "导入加密导出",
        properties: ["openFile"],
        filters: [
          {
            name: "Suiji Encrypted Export",
            extensions: [ENCRYPTED_NOTE_EXPORT_EXTENSION, ENCRYPTED_BATCH_EXPORT_EXTENSION]
          },
          { name: "All Files", extensions: ["*"] }
        ]
      })
    : await dialog.showOpenDialog({
        title: "导入加密导出",
        properties: ["openFile"],
        filters: [
          {
            name: "Suiji Encrypted Export",
            extensions: [ENCRYPTED_NOTE_EXPORT_EXTENSION, ENCRYPTED_BATCH_EXPORT_EXTENSION]
          },
          { name: "All Files", extensions: ["*"] }
        ]
      });

  if (result.canceled || result.filePaths.length === 0) return null;

  const warningOptions: MessageBoxOptions = {
    type: "warning",
    buttons: ["继续导入", "取消"],
    cancelId: 1,
    defaultId: 1,
    title: "导入加密导出",
    message: "导入会把加密导出里的记录写回当前资料库",
    detail: "如果本地存在相同 ID 的记录，应用会先保留本地历史版本，再用导出内容覆盖。"
  };
  const warning = mainWindow
    ? await dialog.showMessageBox(mainWindow, warningOptions)
    : await dialog.showMessageBox(warningOptions);
  if (warning.response !== 0) return null;

  const raw = await readImportedBackupText(result.filePaths[0], options?.currentPrivacyPin);
  const parsed = parseEncryptedExportBundle(JSON.parse(raw));
  await restoreBackupAttachments(parsed.attachments);
  const imported = await importSanitizedNotes(
    parsed.notes,
    parsed.kind === "note-export" ? "import-note" : "import-batch"
  );
  return {
    ...imported,
    kind: parsed.kind
  };
}

async function importSanitizedNotes(rawNotes: unknown[], backupPrefix: string): Promise<RestoreResult> {
  let imported = 0;
  let skipped = 0;
  const failures: RestoreFailure[] = [];

  for (const rawNote of rawNotes) {
    try {
      const note = sanitizeNotePayload(rawNote);
      await backupExistingNote(note.id, backupPrefix);
      await writeNoteToDatabase(note, false);
      imported += 1;
    } catch (error) {
      skipped += 1;
      const meta = (rawNote && typeof rawNote === "object" ? rawNote : {}) as { id?: unknown; title?: unknown };
      failures.push({
        id: typeof meta.id === "string" ? meta.id : undefined,
        title: typeof meta.title === "string" ? meta.title : undefined,
        reason: error instanceof Error ? error.message : String(error)
      });
    }
  }

  notesDbDirty = true;
  await persistNotesDatabase();
  void pruneBackups();
  return {
    total: rawNotes.length,
    imported,
    skipped,
    failures
  };
}

function sortNotes<T extends NoteSummary>(notes: T[]): T[] {
  return [...notes].sort((a, b) => {
    if (a.pinnedAt && !b.pinnedAt) return -1;
    if (!a.pinnedAt && b.pinnedAt) return 1;
    if (a.pinnedAt && b.pinnedAt) return Date.parse(b.pinnedAt) - Date.parse(a.pinnedAt);
    return Date.parse(b.updatedAt) - Date.parse(a.updatedAt);
  });
}

async function saveNote(rawNote: NoteRecord): Promise<NoteRecord> {
  await ensureNotesDatabaseReady();
  const note = sanitizeNotePayload(rawNote);
  const plainText = note.plainText.trim();
  const normalized = normalizeNote({
    ...note,
    title: note.title.trim() || plainText.split(/\r?\n/)[0] || "未命名记录",
    excerpt: plainText.replace(/\s+/g, " ").slice(0, 120),
    updatedAt: new Date().toISOString()
  });

  await backupExistingNoteIfStale(normalized.id);
  // upsert 而非仅 UPDATE：行不存在时（曾被清理误删或库异常）把笔记完整插回，
  // 自愈"编辑器还开着但库里已没有这行"导致的持续保存失败
  upsertNoteInDatabase(normalized);
  upsertNoteMeta(normalized);
  notesDbDirty = true;
  const latest = await finalizeNoteWrite(normalized.id, normalized);
  scheduleNotesDatabasePersist();
  await writeBackNoteFile(normalized.id, normalized.title, normalized.content);
  return latest;
}

async function readNote(id: string): Promise<NoteRecord> {
  await ensureNotesDatabaseReady();
  assertNoteId(id);
  const row = dbRows<NoteDbRow>(
    `SELECT
      id, title, excerpt, tags_json, folder, favorite_at, archived_at, trashed_at,
      pinned_at, content_json, html, plain_text, created_at, updated_at
    FROM notes
    WHERE id = ?`,
    [id]
  )[0];
  if (!row) throw new Error("Note not found");
  return applyNoteMeta(noteFromDbRow(row), loadNoteMeta(id));
}

async function finalizeNoteWrite(id: string, preloadedNote?: NoteRecord): Promise<NoteRecord> {
  const latest = preloadedNote ? applyNoteMeta(preloadedNote, loadNoteMeta(id)) : await readNote(id);
  await writeNoteShadowFile(latest);
  return latest;
}

async function togglePinNote(id: string): Promise<NoteRecord> {
  const note = await readNote(id);
  const now = new Date().toISOString();
  await backupExistingNote(id);
  updateNoteMetaFields(id, { pinnedAt: note.pinnedAt ? null : now });
  notesDbDirty = true;
  const latest = await finalizeNoteWrite(id);
  await persistNotesDatabase();
  void pruneBackups();
  return latest;
}

async function toggleFavoriteNote(id: string): Promise<NoteRecord> {
  const note = await readNote(id);
  const now = new Date().toISOString();
  await backupExistingNote(id);
  updateNoteMetaFields(id, { favoriteAt: note.favoriteAt ? null : now });
  notesDbDirty = true;
  const latest = await finalizeNoteWrite(id);
  await persistNotesDatabase();
  void pruneBackups();
  return latest;
}

async function toggleArchiveNote(id: string): Promise<NoteRecord> {
  const note = await readNote(id);
  const now = new Date().toISOString();
  await backupExistingNote(id);
  updateNoteMetaFields(id, { archivedAt: note.archivedAt ? null : now });
  notesDbDirty = true;
  const latest = await finalizeNoteWrite(id);
  await persistNotesDatabase();
  void pruneBackups();
  return latest;
}

async function setNoteBodyFont(id: string, bodyFont: string | null): Promise<NoteRecord> {
  const note = await readNote(id);
  dbExec(`INSERT INTO note_meta (id, parent_id, body_font, cover_asset, page_bg) VALUES (?, ?, ?, ?, ?)
     ON CONFLICT(id) DO UPDATE SET body_font = excluded.body_font`, [
    note.id,
    note.parentId ?? null,
    normalizeBodyFont(bodyFont),
    note.coverAsset ?? null,
    note.pageBg ?? null
  ]);
  notesDbDirty = true;
  const latest = await finalizeNoteWrite(id);
  await persistNotesDatabase();
  return latest;
}

async function setNoteCover(id: string, coverAsset: string | null): Promise<NoteRecord> {
  const note = await readNote(id);
  const now = new Date().toISOString();
  dbExec(`INSERT INTO note_meta (id, parent_id, body_font, cover_asset, page_bg) VALUES (?, ?, ?, ?, ?)
     ON CONFLICT(id) DO UPDATE SET cover_asset = excluded.cover_asset`, [
    note.id,
    note.parentId ?? null,
    note.bodyFont ?? null,
    normalizeCoverAsset(coverAsset),
    note.pageBg ?? null
  ]);
  // 封面属于用户可见的记录修改，需驱动“最近编辑”的时间和排序。
  dbExec("UPDATE notes SET updated_at = ? WHERE id = ?", [now, note.id]);
  notesDbDirty = true;
  const latest = await finalizeNoteWrite(id);
  await persistNotesDatabase();
  return latest;
}

async function setNotePageBg(id: string, pageBg: string | null): Promise<NoteRecord> {
  const note = await readNote(id);
  dbExec(`INSERT INTO note_meta (id, parent_id, body_font, cover_asset, page_bg) VALUES (?, ?, ?, ?, ?)
     ON CONFLICT(id) DO UPDATE SET page_bg = excluded.page_bg`, [
    note.id,
    note.parentId ?? null,
    note.bodyFont ?? null,
    note.coverAsset ?? null,
    normalizePageBg(pageBg)
  ]);
  notesDbDirty = true;
  const latest = await finalizeNoteWrite(id);
  await persistNotesDatabase();
  return latest;
}

async function createNote(): Promise<NoteRecord> {
  await ensureNotesDatabaseReady();
  const now = new Date().toISOString();
  const note = normalizeNote({
    id: randomUUID(),
    title: "未命名记录",
    content: emptyDoc,
    createdAt: now,
    updatedAt: now
  });
  await writeNoteToDatabase(note, false);
  await persistNotesDatabase();
  return note;
}

async function createNoteFromContent(title: string, plainText: string, content: NoteRecord["content"], html = "") {
  await ensureNotesDatabaseReady();
  const now = new Date().toISOString();
  const note = normalizeNote({
    id: randomUUID(),
    title: title.trim() || plainText.trim().split(/\r?\n/)[0] || "Imported note",
    excerpt: plainText.trim().replace(/\s+/g, " ").slice(0, 120),
    content,
    html,
    plainText,
    createdAt: now,
    updatedAt: now
  });
  await writeNoteToDatabase(note, false);
  await persistNotesDatabase();
  return note;
}

// 右键"用随记打开"：命令行传入的 markdown/txt 文件路径
function importablePathsFromArgv(argv: string[]) {
  return argv.filter((arg) => /\.(md|markdown|txt)$/i.test(arg));
}

let pendingOpenFiles = importablePathsFromArgv(process.argv);

async function importMarkdownFile(filePath: string): Promise<NoteRecord> {
  const resolved = path.resolve(filePath);
  const existingId = dbRows<{ id: string }>("SELECT id FROM note_meta WHERE file_path = ?", [resolved])[0]?.id;
  const [raw, stat] = await Promise.all([fs.readFile(resolved, "utf8"), fs.stat(resolved).catch(() => null)]);
  const mtimeMs = stat?.mtimeMs ?? 0;
  const fallbackTitle = path.basename(resolved, path.extname(resolved));
  if (existingId) {
    // 关联记录已被删除时重新导入
    const existing = await readNote(existingId).catch(() => null);
    if (existing) {
      setNoteFilePath(existing.id, resolved, mtimeMs);
      notesDbDirty = true;
      const currentMarkdown = toMarkdown(await inlineAssetImages(existing.content, attachmentsDir));
      const update = buildImportedMarkdownUpdate(existing, raw, fallbackTitle, currentMarkdown);
      return update ? await saveNote(update) : existing;
    }
  }
  const note = await createNoteFromContent(importedMarkdownTitle(raw, fallbackTitle), raw, markdownToDoc(raw));
  setNoteFilePath(note.id, resolved, mtimeMs);
  notesDbDirty = true;
  scheduleNotesDatabasePersist();
  return note;
}

async function resolveExternalFileConflict(id: string, action: "reload" | "overwrite"): Promise<NoteRecord | null> {
  await ensureNotesDatabaseReady();
  assertNoteId(id);
  const existing = await readNote(id).catch(() => null);
  const metaRow = dbRows<{ file_path: string | null }>("SELECT file_path FROM note_meta WHERE id = ?", [id])[0];
  const filePath = metaRow?.file_path;
  if (!existing || !filePath) return existing;

  if (action === "overwrite") {
    await writeBackNoteFile(id, existing.title, existing.content, true);
    return existing;
  }

  const [raw, stat] = await Promise.all([fs.readFile(filePath, "utf8"), fs.stat(filePath).catch(() => null)]);
  const fallbackTitle = path.basename(filePath, path.extname(filePath));
  setNoteFilePath(id, filePath, stat?.mtimeMs ?? 0);
  const currentMarkdown = toMarkdown(await inlineAssetImages(existing.content, attachmentsDir));
  const update = buildImportedMarkdownUpdate(existing, raw, fallbackTitle, currentMarkdown);
  if (!update) {
    scheduleNotesDatabasePersist();
    return existing;
  }
  const normalized = normalizeNote({
    ...update,
    title: update.title.trim() || update.plainText.trim().split(/\r?\n/)[0] || fallbackTitle,
    excerpt: update.plainText.trim().replace(/\s+/g, " ").slice(0, 120),
    updatedAt: new Date().toISOString()
  });
  await backupExistingNote(id, "external-reload");
  upsertNoteInDatabase(normalized);
  upsertNoteMeta(normalized);
  notesDbDirty = true;
  const latest = await finalizeNoteWrite(id, normalized);
  scheduleNotesDatabasePersist();
  return latest;
}

async function removeMetadataInDatabase(kind: NoteMetadataKind, rawValue: unknown): Promise<number> {
  const value = coerceString(rawValue, "", 100).trim();
  if (!value) return 0;
  await ensureNotesDatabaseReady();
  const candidates =
    kind === "tag"
      ? await queryNotes("WHERE tags_json LIKE ? ESCAPE '\\'", [`%${escapeSqlLike(value)}%`])
      : await queryNotes("WHERE folder = ?", [value]);
  const updatedNotes: NoteRecord[] = [];
  const now = new Date().toISOString();

  dbExec("BEGIN");
  try {
    for (const note of candidates) {
      const hasTarget = kind === "tag" ? note.tags.includes(value) : note.folder === value;
      if (!hasTarget) continue;
      const next = normalizeNote({ ...removeNoteMetadata(note, kind, value), updatedAt: now });
      upsertNoteInDatabase(next);
      updatedNotes.push(next);
    }
    dbExec("COMMIT");
  } catch (error) {
    try {
      dbExec("ROLLBACK");
    } catch {
      // ignore rollback failure
    }
    throw error;
  }

  if (updatedNotes.length > 0) {
    notesDbDirty = true;
    await Promise.all(updatedNotes.map((note) => writeNoteShadowFile(note)));
    scheduleNotesDatabasePersist();
  }
  return updatedNotes.length;
}

async function importMarkdownNotes(): Promise<NoteRecord[]> {
  const result = mainWindow
    ? await dialog.showOpenDialog(mainWindow, {
        title: "导入 Markdown",
        properties: ["openFile", "multiSelections"],
        filters: [
          { name: "Markdown", extensions: ["md", "markdown", "txt"] },
          { name: "All Files", extensions: ["*"] }
        ]
      })
    : await dialog.showOpenDialog({
        title: "导入 Markdown",
        properties: ["openFile", "multiSelections"],
        filters: [
          { name: "Markdown", extensions: ["md", "markdown", "txt"] },
          { name: "All Files", extensions: ["*"] }
        ]
      });

  if (result.canceled || result.filePaths.length === 0) return [];
  const imported: NoteRecord[] = [];
  for (const filePath of result.filePaths) {
    imported.push(await importMarkdownFile(filePath));
  }
  return sortNotes(imported);
}

async function batchExportNotes(
  rawPayload: BatchExportRequest | BatchExportFormat
): Promise<string | { directory: string; count: number } | null> {
  const payload = sanitizeBatchExportRequest(rawPayload);
  const settings = await readStoredSettings();
  const canEncrypt = true;
  const warningOptions: MessageBoxOptions = canEncrypt
    ? {
        type: "question",
        buttons: ["明文导出", "加密导出", "取消"],
        cancelId: 2,
        defaultId: 0,
        title: "批量导出记录",
        message: "请选择导出方式",
        detail: "明文导出会生成普通文件；加密导出会生成仅限随记识别的专用加密文件。"
      }
    : {
        type: "warning",
        buttons: ["继续导出", "取消"],
        cancelId: 1,
        defaultId: 1,
        title: "批量导出记录",
        message: "批量导出会生成明文文件",
        detail: "请确认导出目录安全，避免把包含隐私的记录导出到公共目录、同步盘或共享设备。"
      };
  const warning = mainWindow
    ? await dialog.showMessageBox(mainWindow, warningOptions)
    : await dialog.showMessageBox(warningOptions);
  if (warning.response === warningOptions.cancelId) return null;

  const encrypted = canEncrypt && warning.response === 1;
  const notes = await listActiveNotes();

  if (encrypted) {
    const verifiedPin = resolveVerifiedPin(settings, payload.currentPrivacyPin, activePrivacyPin);
    const result = mainWindow
      ? await dialog.showSaveDialog(mainWindow, {
          title: "导出加密记录",
          defaultPath: defaultEncryptedBatchExportName(),
          filters: [
            { name: "Suiji Encrypted Export", extensions: [ENCRYPTED_BATCH_EXPORT_EXTENSION] },
            { name: "All Files", extensions: ["*"] }
          ]
        })
      : await dialog.showSaveDialog({
          title: "导出加密记录",
          defaultPath: defaultEncryptedBatchExportName(),
          filters: [
            { name: "Suiji Encrypted Export", extensions: [ENCRYPTED_BATCH_EXPORT_EXTENSION] },
            { name: "All Files", extensions: ["*"] }
          ]
        });
    if (result.canceled || !result.filePath) return null;
    await writeEncryptedBackupExport(
      result.filePath,
      {
        app: "suiji",
        kind: "batch-export",
        version: 1,
        exportedAt: new Date().toISOString(),
        format: payload.format,
        notes,
        attachments: await collectBackupAttachments(notes)
      },
      verifiedPin
    );
    return result.filePath;
  }

  const result = mainWindow
    ? await dialog.showOpenDialog(mainWindow, {
        title: "选择批量导出目录",
        properties: ["openDirectory", "createDirectory"]
      })
    : await dialog.showOpenDialog({
        title: "选择批量导出目录",
        properties: ["openDirectory", "createDirectory"]
      });
  if (result.canceled || result.filePaths.length === 0) return null;

  const directory = result.filePaths[0];
  const batchAssetCache = new Map<string, string>();
  const batchPdfWindow = payload.format === "pdf" ? createHiddenPdfWindow() : null;
  try {
    for (const note of notes) {
      const filePath = await uniqueExportPath(directory, safeExportName(note.title, payload.format));
      if (payload.format === "pdf" && batchPdfWindow) {
        const pdf = await renderNotePdfWithWindow(batchPdfWindow, note, batchAssetCache);
        await atomicWriteBytes(filePath, pdf);
      } else {
        const exportNote = {
          ...note,
          content: await inlineAssetImages(note.content, attachmentsDir, batchAssetCache)
        };
        await atomicWriteFile(filePath, buildExportText(exportNote, payload.format as Exclude<BatchExportFormat, "pdf">));
      }
    }
  } finally {
    if (batchPdfWindow && !batchPdfWindow.isDestroyed()) {
      batchPdfWindow.destroy();
    }
  }

  return { directory, count: notes.length };
}
async function createClipboardNote(): Promise<NoteRecord | null> {
  const image = clipboard.readImage();
  if (!image.isEmpty()) {
    await ensureNotesDatabaseReady();
    await fs.mkdir(attachmentsDir, { recursive: true });
    const fileName = `${randomUUID()}.png`;
    const pngBuffer = image.toPNG();
    await fs.writeFile(path.join(attachmentsDir, fileName), pngBuffer);
    const assetSrc = assetUrlForFileName(fileName);
    const content: NoteRecord["content"] = {
      type: "doc",
      content: [{ type: "image", attrs: { src: assetSrc, alt: "", title: null } }]
    };
    return createNoteFromContent("Clipboard image", "[image]", content, "");
  }

  const text = clipboard.readText().trim();
  // 剪贴板为空时不新建，避免留下没有任何内容的空记录
  if (!text) return null;
  return createNoteFromContent(text.split(/\r?\n/)[0].slice(0, 80), text, plainDoc(text));
}

async function deleteNote(id: string) {
  await readNote(id);
  const now = new Date().toISOString();
  await backupExistingNote(id, "deleted");
  updateNoteMetaFields(id, { trashedAt: now });
  notesDbDirty = true;
  await finalizeNoteWrite(id);
  await persistNotesDatabase();
  void pruneBackups();
}

async function deleteNotes(ids: string[]): Promise<string[]> {
  const uniqueIds = Array.from(new Set(ids));
  const originalNotes = await Promise.all(uniqueIds.map((id) => readNote(id)));
  const now = new Date().toISOString();
  for (const id of uniqueIds) await backupExistingNote(id, "deleted");

  dbExec("BEGIN");
  try {
    for (const id of uniqueIds) {
      updateNoteMetaFields(id, { trashedAt: now });
      await finalizeNoteWrite(id);
    }
    dbExec("COMMIT");
  } catch (error) {
    try {
      dbExec("ROLLBACK");
    } catch (rollbackError) {
      writeDebugLog(`batch delete rollback failed: ${String(rollbackError)}`);
    }
    // SQLite 会回滚，但影子 JSON 已逐条写出；恢复操作前快照，避免下次启动又被影子数据同步成已删除
    for (const note of originalNotes) {
      await writeNoteShadowFile(note).catch((shadowError) => {
        writeDebugLog(`batch delete shadow rollback failed: ${String(shadowError)} file=${notePath(note.id)}`);
      });
    }
    throw error;
  }

  notesDbDirty = true;
  await persistNotesDatabase();
  void pruneBackups();
  return uniqueIds;
}

async function restoreNote(id: string): Promise<NoteRecord> {
  await readNote(id);
  await backupExistingNote(id, "restore-trash");
  updateNoteMetaFields(id, { trashedAt: null });
  notesDbDirty = true;
  const latest = await finalizeNoteWrite(id);
  await persistNotesDatabase();
  void pruneBackups();
  return latest;
}

async function purgeNote(id: string) {
  const note = await readNote(id).catch(() => null);
  await backupExistingNote(id, "purged");
  deleteNoteFromDatabase(id);
  await fs.rm(notePath(id), { force: true }).catch(() => undefined);
  notesDbDirty = true;
  await persistNotesDatabase();
  await cleanupUnreferencedAssets(collectAssetFileNames(note?.content));
  void pruneBackups();
}

function collectReferencedAttachmentNames(): Set<string> {
  const referenced = new Set<string>();
  const contentRows = dbRows<{ content_json: string }>("SELECT content_json FROM notes");
  for (const row of contentRows) {
    try {
      const content = JSON.parse(row.content_json) as NoteRecord["content"];
      for (const name of collectAssetFileNames(content)) referenced.add(name);
    } catch {
      // ignore malformed content_json
    }
  }
  const coverRows = dbRows<{ cover_asset: string }>("SELECT cover_asset FROM note_meta WHERE cover_asset IS NOT NULL");
  for (const row of coverRows) {
    if (row.cover_asset) referenced.add(row.cover_asset);
  }
  return referenced;
}

// 附件只在没有其它记录引用时才删除，避免同一图片或封面被多篇记录复用时误删
async function cleanupUnreferencedAssets(candidates: Set<string>) {
  if (candidates.size === 0) return;
  const referenced = collectReferencedAttachmentNames();
  for (const name of candidates) {
    if (referenced.has(name)) continue;
    await fs.rm(path.join(attachmentsDir, path.basename(name)), { force: true }).catch(() => undefined);
  }
}

async function emptyTrash(): Promise<number> {
  await ensureNotesDatabaseReady();
  const trashed = dbRows<{ id: string; content_json: string }>(
    "SELECT id, content_json FROM notes WHERE trashed_at IS NOT NULL"
  );
  if (trashed.length === 0) return 0;

  const assetCandidates = new Set<string>();
  for (const row of trashed) {
    await backupExistingNote(row.id, "purged");
    try {
      const content = JSON.parse(row.content_json) as NoteRecord["content"];
      for (const name of collectAssetFileNames(content)) assetCandidates.add(name);
    } catch {
      // ignore
    }
    deleteNoteFromDatabase(row.id);
    await fs.rm(notePath(row.id), { force: true }).catch(() => undefined);
  }
  notesDbDirty = true;
  await persistNotesDatabase();
  await cleanupUnreferencedAssets(assetCandidates);
  void pruneBackups();
  return trashed.length;
}

async function getStorageStats(): Promise<StorageStats> {
  await ensureNotesDatabaseReady();
  const counts = dbRows<{ total: number; trashed: number }>(
    "SELECT COUNT(*) AS total, COALESCE(SUM(CASE WHEN trashed_at IS NOT NULL THEN 1 ELSE 0 END), 0) AS trashed FROM notes"
  )[0] ?? { total: 0, trashed: 0 };
  return computeStorageStatsFromDisk(counts, attachmentsDir, backupsDir, collectReferencedAttachmentNames());
}

async function cleanupOrphanAssets(): Promise<CleanupAssetsResult> {
  await ensureNotesDatabaseReady();
  return deleteOrphanAssetFiles(attachmentsDir, collectReferencedAttachmentNames());
}

// 回收站超过保留天数的记录启动时彻底删除；0 表示不自动清理
async function purgeExpiredTrash() {
  const settings = await readStoredSettings();
  const days = settings.trashRetentionDays;
  if (!days || days <= 0) return;
  const cutoff = Date.now() - days * 86_400_000;
  const trashed = await queryNotes("WHERE trashed_at IS NOT NULL");
  const expired = trashed.filter((note) => note.trashedAt && Date.parse(note.trashedAt) < cutoff);
  for (const note of expired) {
    await purgeNote(note.id);
  }
}

async function listNoteBackups(id: string): Promise<BackupEntry[]> {
  assertNoteId(id);
  const entries = await fs.readdir(backupsDir, { withFileTypes: true }).catch(() => []);
  const backups = await Promise.all(
    entries
      .filter((entry) => entry.isFile() && entry.name.endsWith(`-${id}.json`))
      .map(async (entry) => {
        const stat = await fs.stat(path.join(backupsDir, entry.name));
        return parseBackupEntryName(entry.name, id, stat.size, stat.mtime);
      })
  );
  return backups
    .filter((entry): entry is BackupEntry => Boolean(entry))
    .sort((a, b) => Date.parse(b.createdAt) - Date.parse(a.createdAt));
}

async function restoreNoteBackup(id: string, fileName: string): Promise<NoteRecord> {
  assertNoteId(id);
  const safeName = path.basename(fileName);
  if (safeName !== fileName || !safeName.endsWith(`-${id}.json`)) {
    throw new Error("Invalid backup file");
  }

  const raw = await readStoredTextFile(path.join(backupsDir, safeName));
  const note = sanitizeNotePayload(JSON.parse(raw));
  if (note.id !== id) {
    throw new Error("Backup note id mismatch");
  }

  await backupExistingNote(id, "version-restore");
  const restored = normalizeNote({
    ...note,
    updatedAt: new Date().toISOString()
  });
  await writeNoteToDatabase(restored);
  void pruneBackups();
  return restored;
}

async function copyPathIfExists(source: string, target: string) {
  try {
    const stat = await fs.stat(source);
    if (stat.isDirectory()) {
      await fs.cp(source, target, { recursive: true, force: false, errorOnExist: false });
      return;
    }
    await fs.mkdir(path.dirname(target), { recursive: true });
    await fs.copyFile(source, target, fsConstants.COPYFILE_EXCL).catch((error: NodeJS.ErrnoException) => {
      if (error.code !== "EEXIST") throw error;
    });
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code !== "ENOENT") throw error;
  }
}

async function migrateDataRoot(targetRoot: string) {
  const sourceRoot = dataRootDir;
  const resolvedTarget = path.resolve(targetRoot);
  const resolvedSource = path.resolve(sourceRoot);
  if (resolvedTarget === resolvedSource || resolvedTarget.startsWith(`${resolvedSource}${path.sep}`)) {
    throw new Error("新数据目录不能位于当前数据目录内部");
  }

  await fs.mkdir(resolvedTarget, { recursive: true });
  await persistNotesDatabase();

  // 暂存目录隔离复制过程，失败可清理；并入沿用 copyPathIfExists 的“不覆盖已有”语义。
  const staging = path.join(resolvedTarget, ".suiji-migrating-tmp");
  await fs.rm(staging, { recursive: true, force: true });
  await fs.mkdir(staging, { recursive: true });
  const entries = DATA_MIGRATION_ENTRIES;
  try {
    for (const entry of entries) {
      await copyPathIfExists(path.join(sourceRoot, entry), path.join(staging, entry));
    }
  } catch (error) {
    await fs.rm(staging, { recursive: true, force: true }).catch(() => undefined);
    throw error;
  }

  for (const entry of entries) {
    await copyPathIfExists(path.join(staging, entry), path.join(resolvedTarget, entry));
  }
  await fs.rm(staging, { recursive: true, force: true }).catch(() => undefined);
}

async function changeDataFolder() {
  const result = mainWindow
    ? await dialog.showOpenDialog(mainWindow, {
        title: "选择数据目录",
        defaultPath: dataRootDir,
        properties: ["openDirectory", "createDirectory"]
      })
    : await dialog.showOpenDialog({
        title: "选择数据目录",
        defaultPath: dataRootDir,
        properties: ["openDirectory", "createDirectory"]
      });

  if (result.canceled || result.filePaths.length === 0) return null;

  const selectedRoot = path.resolve(result.filePaths[0]);
  if (selectedRoot === path.resolve(dataRootDir)) return dataRootDir;

  const options: MessageBoxOptions = {
    type: "question",
    buttons: ["复制现有数据并切换", "只切换目录", "取消"],
    defaultId: 0,
    cancelId: 2,
    title: "修改数据目录",
    message: "是否把当前记录和设置复制到新数据目录？",
    detail: "选择“只切换目录”会使用新目录中的现有数据；如果新目录为空，应用会重新创建空记录。"
  };
  const answer = mainWindow ? await dialog.showMessageBox(mainWindow, options) : await dialog.showMessageBox(options);
  if (answer.response === 2) return null;

  if (answer.response === 0) {
    await migrateDataRoot(selectedRoot);
  }

  await writeStorageConfig({ dataRoot: selectedRoot });
  await ensureStorage();
  return dataRootDir;
}

function setupWebContentsGuards(window: BrowserWindow) {
  window.webContents.on("console-message", (_event, level, message, line, sourceId) => {
    writeDebugLog(`console level=${level} ${sourceId}:${line} ${message}`);
  });

  window.webContents.on("did-fail-load", (_event, errorCode, errorDescription, validatedURL) => {
    writeDebugLog(`did-fail-load code=${errorCode} description=${errorDescription} url=${validatedURL}`);
  });

  window.webContents.on("render-process-gone", (_event, details) => {
    writeDebugLog(`render-process-gone reason=${details.reason} exitCode=${details.exitCode}`);
  });

  window.webContents.on("did-finish-load", () => {
    writeDebugLog("did-finish-load");
  });

  window.webContents.on("will-attach-webview", (event) => {
    event.preventDefault();
  });

  window.webContents.setWindowOpenHandler(({ url }) => {
    const externalUrl = validateExternalUrl(url);
    if (externalUrl) {
      void shell.openExternal(externalUrl);
    }
    return { action: "deny" };
  });

  window.webContents.on("will-navigate", (event, url) => {
    if (isAllowedAppNavigation(url)) return;

    event.preventDefault();
    const externalUrl = validateExternalUrl(url);
    if (externalUrl) {
      void shell.openExternal(externalUrl);
    }
  });

  // clipboard-sanitized-write 只允许 navigator.clipboard.writeText 写纯文本，
  // 代码块"复制"按钮依赖它；读剪贴板（clipboard-read）仍拒绝
  const allowPermission = (permission: string) => permission === "clipboard-sanitized-write";

  window.webContents.session.setPermissionRequestHandler((_webContents, permission, callback) => {
    callback(allowPermission(permission));
  });

  window.webContents.session.setPermissionCheckHandler((_webContents, permission) => allowPermission(permission));
}

let currentTheme: "light" | "dark" = "light";

function titleBarOverlayOptions(theme: "light" | "dark") {
  // 底色透明：系统绘制的窗口控制按钮直接浮在网页内容上，
  // 弹窗遮罩变暗时按钮区随之变暗，不再出现突兀的亮色块
  return theme === "dark"
    ? { color: "#00000000", symbolColor: "#e7e5e4", height: 40 }
    : { color: "#00000000", symbolColor: "#1c1917", height: 40 };
}

function applyTitleBarOverlay(theme: "light" | "dark") {
  currentTheme = theme;
  mainWindow?.setTitleBarOverlay(titleBarOverlayOptions(theme));
}

interface PersistedWindowState {
  x: number;
  y: number;
  width: number;
  height: number;
  maximized: boolean;
}

// 读取上次窗口位置；与任一显示器可见工作区交集不小于 100x100 才采用，否则回退默认值
function readWindowState(): PersistedWindowState | null {
  try {
    const state = JSON.parse(readFileSync(windowStatePath(), "utf8")) as Partial<PersistedWindowState>;
    const { x, y, width, height } = state;
    if (
      typeof x !== "number" || typeof y !== "number" ||
      typeof width !== "number" || typeof height !== "number"
    ) {
      return null;
    }
    for (const display of screen.getAllDisplays()) {
      const area = display.workArea;
      if (
        Math.min(x + width, area.x + area.width) - Math.max(x, area.x) >= 100 &&
        Math.min(y + height, area.y + area.height) - Math.max(y, area.y) >= 100
      ) {
        return {
          x,
          y,
          // 宽高钳制到当前屏可见工作区，防止分辨率/缩放变化后超出屏幕
          width: Math.min(width, area.width),
          height: Math.min(height, area.height),
          maximized: state.maximized === true
        };
      }
    }
    return null;
  } catch {
    return null;
  }
}

function saveWindowState() {
  if (!mainWindow || mainWindow.isMinimized()) return;
  const bounds = mainWindow.getNormalBounds();
  // Win32 最小化时坐标在 -32000 附近，异常坐标不落盘
  if (bounds.x <= -30000 || bounds.y <= -30000) return;
  try {
    writeFileSync(windowStatePath(), JSON.stringify({ ...bounds, maximized: mainWindow.isMaximized() }), "utf8");
  } catch (error) {
    writeDebugLog(`window-state 写入失败: ${String(error)}`);
  }
}

function createWindow() {
  const restored = readWindowState();
  mainWindow = new BrowserWindow({
    width: restored?.width ?? 1080,
    height: restored?.height ?? 720,
    ...(restored ? { x: restored.x, y: restored.y } : {}),
    minWidth: 820,
    minHeight: 520,
    show: false,
    title: "随记",
    icon: assetPath("icon.ico"),
    backgroundColor: currentTheme === "dark" ? "#1b1d21" : "#f7f3ec",
    titleBarStyle: "hidden",
    titleBarOverlay: titleBarOverlayOptions(currentTheme),
    webPreferences: {
      preload: path.join(__dirname, "preload.js"),
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: true,
      webSecurity: true,
      allowRunningInsecureContent: false,
      devTools: !app.isPackaged,
      spellcheck: false,
      backgroundThrottling: true
    }
  });

  // 上次退出时是最大化状态，则创建后立即恢复
  if (restored?.maximized) mainWindow.maximize();

  setupWebContentsGuards(mainWindow);

  mainWindow.on("close", (event) => {
    if (!isQuitting) {
      event.preventDefault();
      void hideWindow();
    }
  });

  mainWindow.on("minimize", () => {
    void lockContentForPrivacy();
  });

  const devServer = process.env.VITE_DEV_SERVER_URL;
  if (devServer) {
    void mainWindow.loadURL(devServer);
  } else {
    void mainWindow.loadFile(path.join(__dirname, "../renderer/index.html"));
  }
}

function dispatchPrivacyLock() {
  mainWindow?.webContents.send("privacy:lock");
}

async function lockContentForPrivacy(force = false) {
  const settings = await readStoredSettings();
  if (!force && !settings.lockOnHide) return;
  if (force && isStorageEncryptionEnabled(settings)) {
    await persistNotesDatabase(settings);
    clearStorageKeyCache();
    activePrivacyPin = null;
    if (notesDb) {
      try {
        notesDb.close();
      } catch {
        // Lock cleanup is best effort after flushing the encrypted store.
      }
      notesDb = null;
    }
  }
  idleLockTriggered = true;
  dispatchPrivacyLock();
}

function refreshIdleLockMonitor() {
  if (idleLockTimer) {
    clearInterval(idleLockTimer);
    idleLockTimer = null;
  }
  idleLockTriggered = false;
  void readStoredSettings().then((settings) => {
    if (!settings.idleLockMinutes || !(settings.privacyPinHash && settings.privacyPinSalt)) return;
    idleLockTimer = setInterval(() => {
      const thresholdSeconds = settings.idleLockMinutes * 60;
      const idleSeconds = powerMonitor.getSystemIdleTime();
      if (idleSeconds < Math.min(thresholdSeconds, 10)) {
        idleLockTriggered = false;
        return;
      }
      if (idleSeconds >= thresholdSeconds && !idleLockTriggered) {
        idleLockTriggered = true;
        void lockContentForPrivacy(true);
      }
    }, IDLE_LOCK_CHECK_INTERVAL_MS);
  });
}

function showAboutDialog() {
  showWindow();
  mainWindow?.webContents.send("menu:about");
}

let rendererFlushSequence = 0;

function flushRendererNotes(timeoutMs = 2000): Promise<boolean> {
  const window = mainWindow;
  if (!window || window.isDestroyed()) return Promise.resolve(true);
  const sequence = ++rendererFlushSequence;
  return new Promise((resolve) => {
    let finished = false;
    const finish = (ok: boolean) => {
      if (finished) return;
      finished = true;
      ipcMain.removeListener("app:flushed", onFlushed);
      clearTimeout(timeout);
      resolve(ok);
    };
    const onFlushed = (_event: unknown, completedSequence: number, ok: boolean) => {
      if (completedSequence === sequence) finish(Boolean(ok));
    };
    const timeout = setTimeout(() => finish(false), timeoutMs);
    ipcMain.on("app:flushed", onFlushed);
    window.webContents.send("app:flush", sequence);
  });
}

async function quitApp() {
  if (!(await flushRendererNotes())) return;
  isQuitting = true;
  app.quit();
}

async function prepareForUpdateInstall() {
  saveWindowState();
  if (isFlushingBeforeQuit) return false;
  isFlushingBeforeQuit = true;
  if (!(await flushRendererNotes())) {
    isFlushingBeforeQuit = false;
    return false;
  }
  await persistNotesDatabase().catch((error) => writeDebugLog(`update database flush failed: ${String(error)}`));
  isQuitting = true;
  return true;
}

function rollbackUpdateInstallFlags() {
  isQuitting = false;
  isFlushingBeforeQuit = false;
}

async function openValidatedExternalUrl(value: string) {
  const url = validateExternalUrl(coerceString(value, "", 2048));
  if (!url) return false;
  await shell.openExternal(url);
  return true;
}

async function reloadWindow() {
  if (!(await flushRendererNotes())) return;
  if (!mainWindow?.isDestroyed()) mainWindow?.webContents.reload();
}

function createApplicationMenu() {
  Menu.setApplicationMenu(
    Menu.buildFromTemplate(
      buildApplicationMenuTemplate({
        appQuit: quitApp,
        hideWindow,
        onAbout: showAboutDialog,
        onCheckUpdates: () => {
          showWindow();
          mainWindow?.webContents.send("menu:check-updates");
          void updaterController?.checkForUpdates({ silent: false });
        },
        onClipboardNote: createClipboardNote,
        reloadWindow,
        sendMenu: (channel, payload) => mainWindow?.webContents.send(channel, payload),
        showWindow
      })
    )
  );
}

function showWindow() {
  if (!mainWindow) return;
  if (mainWindow.isMinimized()) mainWindow.restore();
  mainWindow.show();
  mainWindow.focus();
}

async function hideWindow() {
  saveWindowState();
  if (!(await flushRendererNotes())) return;
  await persistNotesDatabase().catch(() => undefined);
  await lockContentForPrivacy();
  mainWindow?.hide();
}

function toggleWindow() {
  if (!mainWindow) return;
  if (mainWindow.isVisible() && mainWindow.isFocused()) {
    hideWindow();
    return;
  }
  showWindow();
}

function quickNewNote() {
  showWindow();
  mainWindow?.webContents.send("menu:new-note");
}

function registerHotkey(hotkey: string, quickNewHotkey = currentQuickNewHotkey) {
  globalShortcut.unregisterAll();
  const quickTarget = quickNewHotkey.trim() || DEFAULT_QUICK_NEW_HOTKEY;
  const quickNewOk = globalShortcut.register(quickTarget, quickNewNote);
  if (!quickNewOk) console.warn(`[hotkey] 全局新建快捷键 ${quickTarget} 注册失败（可能被占用）`);
  const ok = globalShortcut.register(hotkey || DEFAULT_HOTKEY, toggleWindow);
  if (!ok) {
    globalShortcut.register(DEFAULT_HOTKEY, toggleWindow);
  }
}

function createTray(settings: AppSettings) {
  const trayIcon = nativeImage.createFromPath(assetPath("icon.ico"));
  tray = new Tray(trayIcon.isEmpty() ? assetPath("icon.png") : trayIcon);
  tray.setToolTip(`随记 - ${settings.hotkey} 呼出`);
  tray.setContextMenu(
    Menu.buildFromTemplate(
      buildTrayMenuTemplate(settings, {
        appQuit: () => {
          isQuitting = true;
          app.quit();
        },
        hideWindow,
        onAbout: () => undefined,
        onClipboardNote: createClipboardNote,
        reloadWindow,
        sendMenu: (channel, payload) => mainWindow?.webContents.send(channel, payload),
        showWindow
      })
    )
  );
  tray.on("double-click", showWindow);
}

function registerIpc() {
  ipcMain.handle("notes:list", listNotes);
  ipcMain.handle("notes:list-summaries", listNoteSummaries);
  ipcMain.handle("notes:read", (_event, id: string) => readNote(id));
  ipcMain.handle("notes:list-tasks", listTaskCandidateNotes);
  ipcMain.handle("notes:backlinks", (_event, id: string) => listBacklinks(id));
  ipcMain.handle("notes:search", (_event, query: string) => searchNoteIds(query));
  ipcMain.handle("notes:search-hits", (_event, query: string) => searchNoteHits(query));
  ipcMain.handle("notes:create", createNote);
  ipcMain.handle("app:consume-open-files", async () => {
    const files = pendingOpenFiles;
    pendingOpenFiles = [];
    const ids: string[] = [];
    for (const file of files) {
      try {
        ids.push((await importMarkdownFile(file)).id);
      } catch (error) {
        writeDebugLog(`consume-open-files failed: ${String(error)} file=${file}`);
      }
    }
    writeDebugLog(`consume-open-files: asked=${files.length} imported=${ids.length}`);
    return ids;
  });
  ipcMain.handle("notes:save", (_event, note: NoteRecord) => saveNote(note));
  ipcMain.handle("notes:toggle-pin", (_event, id: string) => togglePinNote(id));
  ipcMain.handle("notes:toggle-favorite", (_event, id: string) => toggleFavoriteNote(id));
  ipcMain.handle("notes:toggle-archive", (_event, id: string) => toggleArchiveNote(id));
  ipcMain.handle("notes:set-body-font", (_event, id: string, bodyFont: string | null) =>
    setNoteBodyFont(id, bodyFont)
  );
  ipcMain.handle("notes:set-cover", (_event, id: string, coverAsset: string | null) =>
    setNoteCover(id, coverAsset)
  );
  ipcMain.handle("notes:set-page-bg", (_event, id: string, pageBg: string | null) =>
    setNotePageBg(id, pageBg)
  );
  ipcMain.handle("notes:delete", (_event, id: string) => deleteNote(id));
  ipcMain.handle("notes:delete-batch", (_event, ids: string[]) => deleteNotes(ids));
  ipcMain.handle("notes:restore", (_event, id: string) => restoreNote(id));
  ipcMain.handle("notes:purge", (_event, id: string) => purgeNote(id));
  ipcMain.handle("notes:empty-trash", emptyTrash);
  ipcMain.handle("notes:storage-stats", getStorageStats);
  ipcMain.handle("notes:cleanup-assets", cleanupOrphanAssets);
  ipcMain.handle("notes:rename-tag", async (_event, rawFrom: unknown, rawTo: unknown) => {
    const from = coerceString(rawFrom, "", 100).trim();
    const to = coerceString(rawTo, "", 100).trim();
    if (!from || !to || from === to) return 0;
    let changed = 0;
    const candidates = await queryNotes("WHERE tags_json LIKE ? ESCAPE '\\'", [`%${escapeSqlLike(from)}%`]);
    for (const note of candidates) {
      if (!note.tags.includes(from)) continue;
      // Set 去重：目标标签已存在时自然合并
      const tags = Array.from(new Set(note.tags.map((tag) => (tag === from ? to : tag))));
      await saveNote({ ...note, tags });
      changed += 1;
    }
    return changed;
  });
  ipcMain.handle("notes:remove-metadata", (_event, kind: NoteMetadataKind, value: string) =>
    removeMetadataInDatabase(kind, value)
  );
  ipcMain.handle("notes:resolve-external-conflict", (_event, id: string, action: "reload" | "overwrite") =>
    resolveExternalFileConflict(id, action)
  );
  ipcMain.handle("notes:list-backups", (_event, id: string) => listNoteBackups(id));
  ipcMain.handle("notes:restore-backup-version", (_event, id: string, fileName: string) =>
    restoreNoteBackup(id, fileName)
  );
  ipcMain.handle("notes:backup-all", (_event, options?: BackupExportOptions) => exportAllNotesBackup(options));
  ipcMain.handle("notes:restore-backup", (_event, options?: BackupImportOptions) => restoreNotesBackup(options));
  ipcMain.handle("notes:import-encrypted-export", (_event, options?: EncryptedExportImportOptions) =>
    importEncryptedExport(options)
  );
  ipcMain.handle("notes:import-markdown", importMarkdownNotes);
  ipcMain.handle("notes:batch-export", (_event, payload: BatchExportRequest | BatchExportFormat) =>
    batchExportNotes(payload)
  );
  ipcMain.handle("notes:export", async (_event, rawPayload: ExportPayload) => {
    const payload = sanitizeExportPayload(rawPayload);
    const settings = await readStoredSettings();
    const canEncrypt = payload.format !== "pdf";
    const warningOptions: MessageBoxOptions = canEncrypt
      ? {
          type: "question",
          buttons: ["明文导出", "加密导出", "取消"],
          cancelId: 2,
          defaultId: 0,
          title: "导出记录",
          message: "请选择导出方式",
          detail: "明文导出会保存普通文件；加密导出会保存为仅限随记识别的专用加密文件。"
        }
      : {
          type: "warning",
          buttons: ["继续导出", "取消"],
          cancelId: 1,
          defaultId: 1,
          title: "导出 PDF 文件",
          message: "导出的文件会保存为 PDF",
          detail: "请确认保存位置安全，避免把包含隐私的记录导出到公共目录、同步盘或共享设备。"
        };
    const warning = mainWindow
      ? await dialog.showMessageBox(mainWindow, warningOptions)
      : await dialog.showMessageBox(warningOptions);
    if (warning.response === warningOptions.cancelId) return null;

    const encrypted = canEncrypt && warning.response === 1;
    const ext = encrypted ? ENCRYPTED_NOTE_EXPORT_EXTENSION : payload.format;
    const dialogOptions = encrypted
      ? {
          title: "导出加密记录",
          defaultPath: `${safeExportBaseName(payload.note.title)}.${ENCRYPTED_NOTE_EXPORT_EXTENSION}`,
          filters: [
            { name: "Suiji Encrypted Note", extensions: [ENCRYPTED_NOTE_EXPORT_EXTENSION] },
            { name: "All Files", extensions: ["*"] }
          ]
        }
      : {
          title: "导出记录",
          defaultPath: safeExportName(payload.note.title, ext),
          filters: [
            { name: ext.toUpperCase(), extensions: [ext] },
            { name: "All Files", extensions: ["*"] }
          ]
        };
    const result = mainWindow
      ? await dialog.showSaveDialog(mainWindow, dialogOptions)
      : await dialog.showSaveDialog(dialogOptions);

    if (result.canceled || !result.filePath) return null;

    if (payload.format === "pdf") {
      const pdf = await buildPdfExport(payload.note);
      await atomicWriteBytes(result.filePath, pdf);
      return result.filePath;
    }

    if (encrypted) {
      const verifiedPin = resolveVerifiedPin(settings, payload.currentPrivacyPin, activePrivacyPin);
      await writeEncryptedBackupExport(
        result.filePath,
        {
          app: "suiji",
          kind: "note-export",
          version: 1,
          exportedAt: new Date().toISOString(),
          format: payload.format,
          note: payload.note,
          attachments: await collectBackupAttachments([payload.note])
        },
        verifiedPin
      );
      return result.filePath;
    }

    const exportNote = { ...payload.note, content: await inlineAssetImages(payload.note.content, attachmentsDir) };
    await atomicWriteFile(result.filePath, buildExportText(exportNote, payload.format));
    return result.filePath;
  });
  ipcMain.handle("settings:get", readSettings);
  ipcMain.handle("settings:update", async (_event, rawSettings: SettingsUpdatePayload) => {
    const settings = sanitizeSettingsPayload(rawSettings);
    const next = await updateStoredSettings(settings);
    currentUpdateProxyEnabled = next.updateProxyEnabled;
    currentCustomUpdateProxy = next.customUpdateProxy;
    currentQuickNewHotkey = next.quickNewHotkey;
    registerHotkey(next.hotkey, next.quickNewHotkey);
    tray?.setToolTip(`随记 - ${next.hotkey} 呼出`);
    return next;
  });
  ipcMain.handle("settings:export", async () => {
    const stored = await readStoredSettings();
    const {
      privacyPinHash: _hash,
      privacyPinSalt: _salt,
      privacyPinKdf: _kdf,
      storageEncrypted: _encrypted,
      ...portableSettings
    } = stored;
    const dialogOpts = {
      title: "导出应用设置",
      defaultPath: `suiji-settings-${new Date().toISOString().slice(0, 10)}.json`,
      filters: [
        { name: "JSON Settings", extensions: ["json"] },
        { name: "All Files", extensions: ["*"] }
      ]
    };
    const result = mainWindow ? await dialog.showSaveDialog(mainWindow, dialogOpts) : await dialog.showSaveDialog(dialogOpts);
    if (result.canceled || !result.filePath) return null;
    await atomicWriteFile(
      result.filePath,
      JSON.stringify({ app: "suiji", kind: "settings", version: 1, settings: portableSettings }, null, 2)
    );
    return result.filePath;
  });
  ipcMain.handle("settings:import", async () => {
    const dialogOpts = {
      title: "导入应用设置",
      properties: ["openFile" as const],
      filters: [
        { name: "JSON Settings", extensions: ["json"] },
        { name: "All Files", extensions: ["*"] }
      ]
    };
    const result = mainWindow ? await dialog.showOpenDialog(mainWindow, dialogOpts) : await dialog.showOpenDialog(dialogOpts);
    if (result.canceled || result.filePaths.length === 0) return null;
    const parsed = JSON.parse(await fs.readFile(result.filePaths[0], "utf8")) as {
      kind?: unknown;
      settings?: Partial<StoredSettings>;
    };
    if (!parsed || typeof parsed !== "object" || !parsed.settings || typeof parsed.settings !== "object") {
      throw new Error("无效的设置文件格式");
    }
    const current = await readStoredSettings();
    const sanitizedIncoming = sanitizeStoredSettings(parsed.settings);
    const next: StoredSettings = {
      ...sanitizedIncoming,
      storageEncrypted: current.storageEncrypted,
      privacyPinHash: current.privacyPinHash,
      privacyPinSalt: current.privacyPinSalt,
      privacyPinKdf: current.privacyPinKdf
    };
    await writeStoredSettings(next);
    currentTheme = next.theme;
    currentUpdateProxyEnabled = next.updateProxyEnabled;
    currentCustomUpdateProxy = next.customUpdateProxy;
    currentQuickNewHotkey = next.quickNewHotkey;
    app.setLoginItemSettings({ openAtLogin: next.launchAtLogin, openAsHidden: next.startHidden });
    mainWindow?.setAlwaysOnTop(next.alwaysOnTop);
    applyTitleBarOverlay(next.theme);
    registerHotkey(next.hotkey, next.quickNewHotkey);
    tray?.setToolTip(`随记 - ${next.hotkey} 呼出`);
    refreshIdleLockMonitor();
    return publicSettings(next, activePrivacyPin);
  });
  ipcMain.handle("settings:test-hotkey", async (_event, hotkey: string) => {
    const settings = await readSettings();
    const candidate = coerceString(hotkey, "", 120).trim();
    if (!candidate) return false;
    globalShortcut.unregisterAll();
    let ok: boolean;
    try {
      ok = globalShortcut.register(candidate, () => undefined);
      if (ok) globalShortcut.unregister(candidate);
    } catch {
      ok = false;
    }
    registerHotkey(settings.hotkey, settings.quickNewHotkey);
    return ok;
  });
  ipcMain.handle("privacy:verify-pin", async (_event, pin: string) => {
    const now = Date.now();
    if (now < pinLockUntil) {
      throw new Error(`尝试次数过多，请 ${Math.ceil((pinLockUntil - now) / 1000)} 秒后再试`);
    }

    const candidate = coerceString(pin, "", MAX_PIN_LENGTH);
    if (activePrivacyPin && candidate && activePrivacyPin === candidate && notesDb) {
      pinFailureCount = 0;
      pinLockUntil = 0;
      idleLockTriggered = false;
      return true;
    }

    const settings = await readStoredSettings();
    const sessionPinMatches = Boolean(activePrivacyPin && candidate && activePrivacyPin === candidate);
    const ok = sessionPinMatches || verifyPin(settings, candidate);
    if (!ok) {
      pinFailureCount += 1;
      if (pinFailureCount >= PIN_FAILURE_LOCK_THRESHOLD) {
        const lockSeconds = Math.min(2 ** (pinFailureCount - PIN_FAILURE_LOCK_THRESHOLD), 60);
        pinLockUntil = Date.now() + lockSeconds * 1000;
      }
      return false;
    }
    const effectiveSettings = sessionPinMatches ? settings : await refreshPinHashAfterUnlock(settings, candidate);
    activePrivacyPin = candidate;
    pinFailureCount = 0;
    pinLockUntil = 0;
    idleLockTriggered = false;
    if (isStorageEncryptionEnabled(effectiveSettings) && !notesDb) {
      await initializeNotesDatabase(effectiveSettings);
    }
    return true;
  });
  ipcMain.handle("shell:open-external", async (_event, value: string) => {
    return openValidatedExternalUrl(value);
  });
  ipcMain.handle("app:get-update-state", () => {
    return updaterController?.getState();
  });
  ipcMain.handle("app:check-for-updates", async (_event, options?: { silent?: boolean }) => {
    return updaterController?.checkForUpdates(options);
  });
  ipcMain.handle("app:download-update", async () => {
    return updaterController?.downloadUpdate();
  });
  ipcMain.handle("app:install-update", async () => {
    return (await updaterController?.installUpdate()) ?? false;
  });
  ipcMain.handle("app:open-data-folder", async () => {
    await fs.mkdir(dataRootDir, { recursive: true });
    const error = await shell.openPath(dataRootDir);
    return error || null;
  });
  ipcMain.handle("app:change-data-folder", changeDataFolder);
  ipcMain.handle("window:hide", () => {
    hideWindow();
  });
  ipcMain.handle("app:quit", () => {
    quitApp();
  });
  ipcMain.handle("app:about", () => {
    showAboutDialog();
  });
  ipcMain.handle("app:version", () => app.getVersion());
  ipcMain.handle("notes:save-asset", async (_event, payload: unknown) => {
    const body = payload as { data?: unknown; ext?: unknown };
    const ext =
      typeof body.ext === "string"
        ? body.ext
            .toLowerCase()
            .replace(/[^a-z0-9]/g, "")
            .slice(0, 10)
        : "";
    const data = body.data;
    const buffer =
      data instanceof ArrayBuffer
        ? Buffer.from(data)
        : ArrayBuffer.isView(data)
          ? Buffer.from(data.buffer, data.byteOffset, data.byteLength)
          : null;
    if (!buffer?.byteLength || !ext) throw new Error("Invalid asset payload");
    if (buffer.byteLength > MAX_ASSET_BYTES) throw new Error("图片超过 20MB 上限");
    await ensureNotesDatabaseReady();
    await fs.mkdir(attachmentsDir, { recursive: true });
    const fileName = `${randomUUID()}.${ext}`;
    await fs.writeFile(path.join(attachmentsDir, fileName), buffer);
    return assetUrlForFileName(fileName);
  });
  ipcMain.handle("notes:save-image-as", async (_event, payload: unknown) => {
    const body = (payload ?? {}) as { src?: unknown; suggestedName?: unknown };
    const src = typeof body.src === "string" ? body.src.trim() : "";
    if (!src) throw new Error("图片地址无效");

    await ensureNotesDatabaseReady();
    let buffer: Buffer;
    let ext = "png";
    let fallbackBaseName = "suiji-image";

    const localResolved = resolveAssetFilePath(src);
    if (localResolved) {
      buffer = await fs.readFile(localResolved.filePath);
      const parsedExt = path.extname(localResolved.fileName).slice(1).toLowerCase();
      if (parsedExt) ext = parsedExt;
      fallbackBaseName = path.basename(localResolved.fileName, path.extname(localResolved.fileName)) || "suiji-image";
    } else if (src.startsWith("data:image/")) {
      const match = src.match(/^data:image\/([a-z0-9.+-]+)(?:;(base64))?,(.*)$/i);
      if (!match) throw new Error("不支持的数据图片格式");
      ext = match[1].toLowerCase().replace("jpeg", "jpg").replace("svg+xml", "svg");
      buffer = match[2]
        ? Buffer.from(match[3], "base64")
        : Buffer.from(decodeURIComponent(match[3]), "utf8");
    } else if (/^https?:\/\//i.test(src)) {
      const res = await net.fetch(src, { signal: AbortSignal.timeout(15_000) });
      if (!res.ok) throw new Error(`下载图片失败（HTTP ${res.status}）`);
      const arr = await res.arrayBuffer();
      if (arr.byteLength > MAX_ASSET_BYTES) throw new Error("图片超过 20MB 上限");
      buffer = Buffer.from(arr);
      const ct = (res.headers.get("content-type") || "").toLowerCase();
      if (ct.includes("jpeg") || ct.includes("jpg")) ext = "jpg";
      else if (ct.includes("webp")) ext = "webp";
      else if (ct.includes("gif")) ext = "gif";
      else if (ct.includes("svg")) ext = "svg";
      else if (ct.includes("png")) ext = "png";
    } else {
      throw new Error("不支持保存此图片来源");
    }

    const rawSuggested = typeof body.suggestedName === "string" ? body.suggestedName.trim() : "";
    const safeSuggested = rawSuggested
      // eslint-disable-next-line no-control-regex -- 清洗导出文件名非法字符
      .replace(/[<>:"/\\|?*\x00-\x1f]/g, "_")
      .replace(/\.+$/, "")
      .slice(0, 80);
    const baseName = safeSuggested || fallbackBaseName;
    const defaultFileName = baseName.toLowerCase().endsWith(`.${ext}`) ? baseName : `${baseName}.${ext}`;

    const saveOpts = {
      title: "图片另存为",
      defaultPath: defaultFileName,
      filters: [
        { name: "Images", extensions: [ext, "png", "jpg", "jpeg", "webp", "gif", "svg"] },
        { name: "All Files", extensions: ["*"] }
      ]
    };
    const result = mainWindow ? await dialog.showSaveDialog(mainWindow, saveOpts) : await dialog.showSaveDialog(saveOpts);
    if (result.canceled || !result.filePath) return null;
    await fs.writeFile(result.filePath, buffer);
    return result.filePath;
  });
  ipcMain.handle("notes:reveal-image-asset", async (_event, src: unknown) => {
    if (typeof src !== "string") return false;
    await ensureNotesDatabaseReady();
    const resolved = resolveAssetFilePath(src.trim());
    if (!resolved) return false;
    try {
      await fs.stat(resolved.filePath);
    } catch {
      return false;
    }
    shell.showItemInFolder(resolved.filePath);
    return true;
  });
}

if (gotTheLock) {
  app.on("second-instance", (_event, argv) => {
    showWindow();
    const files = importablePathsFromArgv(argv);
    if (!files.length) return;
    void (async () => {
      let lastId = "";
      for (const file of files) {
        try {
          lastId = (await importMarkdownFile(file)).id;
        } catch {
          // 路径无效或文件不可读时跳过
        }
      }
      if (lastId) mainWindow?.webContents.send("notes:reload", lastId);
    })();
  });

  app.whenReady().then(async () => {
    app.setAppUserModelId("com.suiji.desktop");
    const rawSettings = await prepareStoragePaths();
    const settings = publicSettings(rawSettings, activePrivacyPin);
    currentTheme = settings.theme;
    currentUpdateProxyEnabled = settings.updateProxyEnabled;
    currentCustomUpdateProxy = settings.customUpdateProxy;
    currentQuickNewHotkey = settings.quickNewHotkey;
    app.setLoginItemSettings({
      openAtLogin: settings.launchAtLogin,
      openAsHidden: settings.startHidden
    });
    registerAssetProtocol();
    updaterController = createUpdaterController({
      getMainWindow: () => mainWindow,
      showMainWindow: showWindow,
      prepareForInstall: prepareForUpdateInstall,
      rollbackInstallFlags: rollbackUpdateInstallFlags,
      openExternalUrl: openValidatedExternalUrl,
      writeDebugLog,
      isUpdateProxyEnabled: () => currentUpdateProxyEnabled,
      getCustomUpdateProxy: () => currentCustomUpdateProxy
    });
    registerIpc();
    createApplicationMenu();
    createWindow();
    mainWindow?.setAlwaysOnTop(settings.alwaysOnTop);
    applyTitleBarOverlay(settings.theme);
    createTray(settings);
    registerHotkey(settings.hotkey, settings.quickNewHotkey);
    refreshIdleLockMonitor();

    // 渲染进程首屏加载与主进程 SQLite WASM / 增量同步并行推进，加速冷启动
    if (!isStorageEncryptionEnabled(rawSettings) || activePrivacyPin) {
      void initializeNotesDatabase(rawSettings).catch((error) => {
        if (isStorageEncryptionEnabled(rawSettings)) {
          clearStorageKeyCache();
          activePrivacyPin = null;
          if (notesDb) {
            try {
              notesDb.close();
            } catch {
              // ignore close failure on locked store
            }
            notesDb = null;
          }
          return;
        }
        writeDebugLog(`startup storage init failed: ${String(error)}`);
      });
    }

    startTaskReminderScheduler();
    startMaintenanceScheduler();
    updaterController.scheduleStartupCheck(settings.autoCheckUpdates);
    powerMonitor.on("suspend", () => {
      void lockContentForPrivacy(true);
    });
    powerMonitor.on("lock-screen", () => {
      void lockContentForPrivacy(true);
    });

    if (!settings.startHidden) {
      showWindow();
    }
  });

  app.on("activate", () => {
    if (BrowserWindow.getAllWindows().length === 0) {
      createWindow();
    }
    showWindow();
  });

  app.on("before-quit", (event) => {
    saveWindowState();
    if (isFlushingBeforeQuit) return;
    event.preventDefault();
    isFlushingBeforeQuit = true;
    void (async () => {
      if (!(await flushRendererNotes())) {
        isFlushingBeforeQuit = false;
        return;
      }
      await persistNotesDatabase().catch((error) => writeDebugLog(`quit database flush failed: ${String(error)}`));
      isQuitting = true;
      app.quit();
    })();
  });

  app.on("will-quit", () => {
    updaterController?.dispose();
    clearStorageKeyCache();
    globalShortcut.unregisterAll();
    if (idleLockTimer) clearInterval(idleLockTimer);
    if (notesDb) {
      try {
        notesDb.close();
      } catch {
        // Shutdown cleanup is best effort; pending writes are flushed in before-quit.
      }
    }
  });
}
