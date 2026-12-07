import { createCipheriv, createDecipheriv, createHash, randomBytes, scryptSync, timingSafeEqual } from "node:crypto";
import { normalizeCustomProxyPrefix } from "../shared/update.js";
import type { AppSettings } from "../shared/types.js";

export const DEFAULT_HOTKEY = "CommandOrControl+Alt+J";
export const DEFAULT_QUICK_NEW_HOTKEY = "CommandOrControl+Alt+B";
export const MAX_TEXT_FIELD_LENGTH = 500_000;
export const MAX_PIN_LENGTH = 128;
export const DEFAULT_BACKUP_HISTORY_LIMIT = 80;
export const MAX_BACKUP_HISTORY_LIMIT = 200;

const THEME_PRESETS = new Set<string>(["paper", "pure", "amber", "forest", "ocean"]);

function normalizeThemePreset(value: unknown): AppSettings["themePreset"] {
  return typeof value === "string" && THEME_PRESETS.has(value) ? (value as AppSettings["themePreset"]) : "paper";
}

type ScryptKdfParams = {
  name: "scrypt";
  N: number;
  r: number;
  p: number;
  maxmem: number;
};

export type StoredSettings = Omit<AppSettings, "hasPrivacyPin" | "storageUnlocked"> & {
  privacyPinHash: string | null;
  privacyPinSalt: string | null;
  privacyPinKdf: ScryptKdfParams | null;
};

type EncryptedEnvelope = {
  app: "suiji";
  kind: "encrypted";
  version: 1;
  kdf?: ScryptKdfParams;
  salt: string;
  iv: string;
  tag: string;
  data: string;
};

export const LEGACY_STORAGE_KDF_PARAMS: ScryptKdfParams = {
  name: "scrypt",
  N: 1 << 15,
  r: 8,
  p: 1,
  maxmem: 128 * 1024 * 1024
};

export const CURRENT_STORAGE_KDF_PARAMS: ScryptKdfParams = {
  name: "scrypt",
  N: 1 << 18,
  r: 8,
  p: 1,
  maxmem: 384 * 1024 * 1024
};

export const LEGACY_PIN_KDF_PARAMS: ScryptKdfParams = {
  name: "scrypt",
  N: 1 << 14,
  r: 8,
  p: 1,
  maxmem: 64 * 1024 * 1024
};

export const CURRENT_PIN_KDF_PARAMS: ScryptKdfParams = {
  name: "scrypt",
  N: 1 << 15,
  r: 8,
  p: 1,
  maxmem: 128 * 1024 * 1024
};

export const DEFAULT_SETTINGS: StoredSettings = {
  hotkey: DEFAULT_HOTKEY,
  startHidden: false,
  lockOnHide: true,
  idleLockMinutes: 0,
  backupHistoryEnabled: true,
  backupHistoryLimit: DEFAULT_BACKUP_HISTORY_LIMIT,
  storageEncrypted: false,
  launchAtLogin: false,
  alwaysOnTop: false,
  theme: "light",
  themePreset: "paper",
  fontFamily: "",
  fontSize: 16,
  lineWidth: 900,
  lineWidthAuto: true,
  lineHeight: 1.8,
  trashRetentionDays: 30,
  autoCheckUpdates: true,
  updateProxyEnabled: true,
  quickNewHotkey: DEFAULT_QUICK_NEW_HOTKEY,
  customUpdateProxy: "",
  privacyPinHash: null,
  privacyPinSalt: null,
  privacyPinKdf: null
};

function coerceString(value: unknown, fallback = "", maxLength = MAX_TEXT_FIELD_LENGTH) {
  if (typeof value !== "string") return fallback;
  return value.slice(0, maxLength);
}

export function hashPin(pin: string, salt: string) {
  return createHash("sha256").update(`${salt}:${pin}`).digest("hex");
}

function normalizeScryptKdfParams(value: unknown, fallback: ScryptKdfParams): ScryptKdfParams {
  if (!value || typeof value !== "object") return fallback;
  const raw = value as Partial<ScryptKdfParams>;
  const N = Number(raw.N);
  const r = Number(raw.r);
  const p = Number(raw.p);
  const maxmem = Number(raw.maxmem);
  if (
    raw.name !== "scrypt" ||
    !Number.isSafeInteger(N) ||
    !Number.isSafeInteger(r) ||
    !Number.isSafeInteger(p) ||
    !Number.isSafeInteger(maxmem) ||
    N < LEGACY_PIN_KDF_PARAMS.N ||
    r < 1 ||
    p < 1 ||
    maxmem < 32 * 1024 * 1024
  ) {
    return fallback;
  }
  return { name: "scrypt", N, r, p, maxmem };
}

export function hashPinScrypt(pin: string, salt: string, kdf: ScryptKdfParams = CURRENT_PIN_KDF_PARAMS) {
  return scryptSync(pin, salt, 64, kdf).toString("hex");
}

export function publicSettings(settings: StoredSettings, activePrivacyPin: string | null): AppSettings {
  const storageEncrypted = isStorageEncryptionEnabled(settings);
  return {
    hotkey: settings.hotkey,
    startHidden: settings.startHidden,
    lockOnHide: settings.lockOnHide,
    idleLockMinutes: settings.idleLockMinutes,
    backupHistoryEnabled: settings.backupHistoryEnabled,
    backupHistoryLimit: settings.backupHistoryLimit,
    storageEncrypted,
    storageUnlocked: !storageEncrypted || Boolean(activePrivacyPin),
    launchAtLogin: settings.launchAtLogin,
    alwaysOnTop: settings.alwaysOnTop,
    theme: settings.theme,
    themePreset: normalizeThemePreset(settings.themePreset),
    fontFamily: settings.fontFamily,
    fontSize: settings.fontSize,
    lineWidth: settings.lineWidth,
    lineWidthAuto: settings.lineWidthAuto,
    lineHeight: settings.lineHeight,
    trashRetentionDays: settings.trashRetentionDays,
    autoCheckUpdates: settings.autoCheckUpdates !== false,
    updateProxyEnabled: settings.updateProxyEnabled !== false,
    quickNewHotkey: settings.quickNewHotkey || DEFAULT_QUICK_NEW_HOTKEY,
    customUpdateProxy: settings.customUpdateProxy || "",
    hasPrivacyPin: Boolean(settings.privacyPinHash && settings.privacyPinSalt)
  };
}

export function isStorageEncryptionEnabled(settings: StoredSettings) {
  return Boolean(settings.storageEncrypted && settings.privacyPinHash && settings.privacyPinSalt);
}

export function verifyPin(settings: StoredSettings, pin: string) {
  if (!settings.privacyPinHash || !settings.privacyPinSalt) return true;
  const expected = Buffer.from(settings.privacyPinHash, "hex");
  const candidateHash =
    expected.length === 32
      ? hashPin(pin, settings.privacyPinSalt)
      : hashPinScrypt(pin, settings.privacyPinSalt, settings.privacyPinKdf ?? LEGACY_PIN_KDF_PARAMS);
  const actual = Buffer.from(candidateHash, "hex");
  return expected.length === actual.length && timingSafeEqual(expected, actual);
}

export function resolveVerifiedPin(
  settings: StoredSettings,
  suppliedPin: string | undefined,
  activePrivacyPin: string | null,
  allowSessionFallback = true
) {
  const candidate =
    coerceString(suppliedPin, "", MAX_PIN_LENGTH).trim() || (allowSessionFallback ? activePrivacyPin || "" : "");
  if (!candidate || !verifyPin(settings, candidate)) {
    throw new Error("需要先验证当前隐私密码");
  }
  return candidate;
}

export function sanitizeStoredSettings(raw: Partial<StoredSettings>): StoredSettings {
  return {
    hotkey: coerceString(raw.hotkey, DEFAULT_HOTKEY, 120).trim() || DEFAULT_HOTKEY,
    startHidden: Boolean(raw.startHidden),
    lockOnHide: Boolean(raw.lockOnHide),
    idleLockMinutes: Math.min(Math.max(Number(raw.idleLockMinutes) || 0, 0), 240),
    backupHistoryEnabled: raw.backupHistoryEnabled !== false,
    backupHistoryLimit: Math.min(
      Math.max(Number(raw.backupHistoryLimit) || DEFAULT_BACKUP_HISTORY_LIMIT, 1),
      MAX_BACKUP_HISTORY_LIMIT
    ),
    storageEncrypted: Boolean(raw.storageEncrypted),
    launchAtLogin: Boolean(raw.launchAtLogin),
    alwaysOnTop: Boolean(raw.alwaysOnTop),
    theme: raw.theme === "dark" ? "dark" : "light",
    themePreset: normalizeThemePreset(raw.themePreset),
    fontFamily: coerceString(raw.fontFamily, "", 120),
    fontSize: Math.min(Math.max(Number(raw.fontSize) || 16, 13), 24),
    lineWidth: Math.min(Math.max(Number(raw.lineWidth) || 900, 640), 1600),
    lineWidthAuto: raw.lineWidthAuto !== false,
    lineHeight: Math.min(Math.max(Number(raw.lineHeight) || 1.8, 1.35), 2.2),
    trashRetentionDays: Number.isFinite(Number(raw.trashRetentionDays))
      ? Math.min(Math.max(Math.round(Number(raw.trashRetentionDays)), 0), 365)
      : 30,
    autoCheckUpdates: raw.autoCheckUpdates !== false,
    updateProxyEnabled: raw.updateProxyEnabled !== false,
    quickNewHotkey: coerceString(raw.quickNewHotkey, DEFAULT_QUICK_NEW_HOTKEY, 120).trim() || DEFAULT_QUICK_NEW_HOTKEY,
    customUpdateProxy: normalizeCustomProxyPrefix(raw.customUpdateProxy),
    privacyPinHash: typeof raw.privacyPinHash === "string" ? raw.privacyPinHash : null,
    privacyPinSalt: typeof raw.privacyPinSalt === "string" ? raw.privacyPinSalt : null,
    privacyPinKdf: raw.privacyPinKdf ? normalizeScryptKdfParams(raw.privacyPinKdf, LEGACY_PIN_KDF_PARAMS) : null
  };
}

const STORAGE_KEY_CACHE_LIMIT = 8;
const storageKeyCache = new Map<string, Buffer>();

function storageKeyCacheId(pin: string, salt: string, kdf: ScryptKdfParams) {
  return createHash("sha256").update(`${kdf.N}:${kdf.r}:${kdf.p}:${kdf.maxmem}:${salt}\0${pin}`).digest("hex");
}

function storeDerivedStorageKey(cacheId: string, key: Buffer) {
  if (storageKeyCache.has(cacheId)) {
    storageKeyCache.delete(cacheId);
  } else if (storageKeyCache.size >= STORAGE_KEY_CACHE_LIMIT) {
    const oldest = storageKeyCache.keys().next().value;
    if (oldest !== undefined) {
      storageKeyCache.get(oldest)?.fill(0);
      storageKeyCache.delete(oldest);
    }
  }
  storageKeyCache.set(cacheId, key);
}

/** 擦除并清空进程内派生存储密钥缓存（锁定或退出时调用） */
export function clearStorageKeyCache() {
  for (const key of storageKeyCache.values()) {
    key.fill(0);
  }
  storageKeyCache.clear();
}

export function getStorageKeyCacheSizeForTest() {
  return storageKeyCache.size;
}

function deriveStorageKey(pin: string, salt: string, kdf: ScryptKdfParams) {
  return scryptSync(pin, `${salt}:storage`, 32, kdf);
}

function getOrDeriveStorageKey(pin: string, salt: string, kdf: ScryptKdfParams, cacheOnMiss: boolean) {
  const cacheId = storageKeyCacheId(pin, salt, kdf);
  const cached = storageKeyCache.get(cacheId);
  if (cached) {
    storageKeyCache.delete(cacheId);
    storageKeyCache.set(cacheId, cached);
    return { key: cached, cacheId, cachedHit: true };
  }
  const key = deriveStorageKey(pin, salt, kdf);
  if (cacheOnMiss) storeDerivedStorageKey(cacheId, key);
  return { key, cacheId, cachedHit: false };
}

function parseEncryptedEnvelope(raw: Buffer): EncryptedEnvelope | null {
  const text = raw.toString("utf8").trim();
  if (!text.startsWith("{")) return null;
  try {
    const parsed = JSON.parse(text) as Partial<EncryptedEnvelope>;
    if (
      parsed.app !== "suiji" ||
      parsed.kind !== "encrypted" ||
      parsed.version !== 1 ||
      typeof parsed.salt !== "string" ||
      typeof parsed.iv !== "string" ||
      typeof parsed.tag !== "string" ||
      typeof parsed.data !== "string"
    ) {
      return null;
    }
    return {
      ...(parsed as EncryptedEnvelope),
      kdf: parsed.kdf ? normalizeScryptKdfParams(parsed.kdf, LEGACY_STORAGE_KDF_PARAMS) : undefined
    };
  } catch {
    return null;
  }
}

export function encodeStoredBytes(content: Uint8Array, pin: string | null, salt: string | null, encrypt: boolean) {
  if (!encrypt) return Buffer.from(content);
  if (!pin || !salt) {
    throw new Error("Storage key unavailable");
  }
  const iv = randomBytes(12);
  const { key } = getOrDeriveStorageKey(pin, salt, CURRENT_STORAGE_KDF_PARAMS, true);
  const cipher = createCipheriv("aes-256-gcm", key, iv);
  const encrypted = Buffer.concat([cipher.update(Buffer.from(content)), cipher.final()]);
  const envelope: EncryptedEnvelope = {
    app: "suiji",
    kind: "encrypted",
    version: 1,
    kdf: CURRENT_STORAGE_KDF_PARAMS,
    salt,
    iv: iv.toString("base64"),
    tag: cipher.getAuthTag().toString("base64"),
    data: encrypted.toString("base64")
  };
  return Buffer.from(JSON.stringify(envelope), "utf8");
}

export function decodeStoredBytes(content: Buffer, pin: string | null) {
  const envelope = parseEncryptedEnvelope(content);
  if (!envelope) return content;
  if (!pin) {
    throw new Error("Storage locked");
  }
  const kdf = envelope.kdf ?? LEGACY_STORAGE_KDF_PARAMS;
  const { key, cacheId, cachedHit } = getOrDeriveStorageKey(pin, envelope.salt, kdf, false);
  const decipher = createDecipheriv("aes-256-gcm", key, Buffer.from(envelope.iv, "base64"));
  decipher.setAuthTag(Buffer.from(envelope.tag, "base64"));
  try {
    const plain = Buffer.concat([decipher.update(Buffer.from(envelope.data, "base64")), decipher.final()]);
    // 仅在认证解密成功后写入缓存，避免错误口令探测驱逐已有密钥
    if (!cachedHit) {
      storeDerivedStorageKey(cacheId, key);
    }
    return plain;
  } catch (error) {
    if (!cachedHit) key.fill(0);
    throw error;
  }
}
