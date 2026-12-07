import { describe, expect, it } from "vitest";
import {
  CURRENT_PIN_KDF_PARAMS,
  CURRENT_STORAGE_KDF_PARAMS,
  DEFAULT_QUICK_NEW_HOTKEY,
  DEFAULT_SETTINGS,
  clearStorageKeyCache,
  decodeStoredBytes,
  encodeStoredBytes,
  getStorageKeyCacheSizeForTest,
  hashPin,
  hashPinScrypt,
  publicSettings,
  resolveVerifiedPin,
  sanitizeStoredSettings,
  verifyPin
} from "../src/main/security";

describe("security helpers", () => {
  it("verifies fast PIN hashes for content protection", () => {
    const salt = "salt-fast";
    const settings = {
      ...DEFAULT_SETTINGS,
      privacyPinSalt: salt,
      privacyPinHash: hashPin("2468", salt),
      privacyPinKdf: null,
      storageEncrypted: true
    };

    expect(verifyPin(settings, "2468")).toBe(true);
    expect(verifyPin(settings, "0000")).toBe(false);
  });

  it("keeps PIN verification lighter than storage encryption", () => {
    expect(CURRENT_PIN_KDF_PARAMS.N).toBeLessThan(CURRENT_STORAGE_KDF_PARAMS.N);
  });

  it("加密内容可以正确往返解密并缓存会话密钥，锁定后可清空缓存", () => {
    clearStorageKeyCache();
    const pin = "123456";
    const salt = "abcdef1234567890";
    const encoded = encodeStoredBytes(Buffer.from("hello", "utf8"), pin, salt, true);
    const envelope = JSON.parse(encoded.toString("utf8"));
    expect(envelope.kdf.N).toBe(CURRENT_STORAGE_KDF_PARAMS.N);
    expect(getStorageKeyCacheSizeForTest()).toBe(1);
    const decoded = decodeStoredBytes(encoded, pin).toString("utf8");
    expect(decoded).toBe("hello");
    expect(() => decodeStoredBytes(encoded, "wrong-pin")).toThrow();
    expect(getStorageKeyCacheSizeForTest()).toBe(1);
    clearStorageKeyCache();
    expect(getStorageKeyCacheSizeForTest()).toBe(0);
  });

  it("明文内容不会被误判为加密", () => {
    const encoded = encodeStoredBytes(Buffer.from("plain", "utf8"), null, null, false);
    const decoded = decodeStoredBytes(encoded, null).toString("utf8");
    expect(decoded).toBe("plain");
  });

  it("可以校验和解析当前 PIN", () => {
    const salt = "salt-1";
    const settings = {
      ...DEFAULT_SETTINGS,
      privacyPinSalt: salt,
      privacyPinHash: hashPinScrypt("2468", salt, CURRENT_PIN_KDF_PARAMS),
      privacyPinKdf: CURRENT_PIN_KDF_PARAMS,
      storageEncrypted: true
    };

    expect(verifyPin(settings, "2468")).toBe(true);
    expect(resolveVerifiedPin(settings, "2468", null, false)).toBe("2468");
  });

  it("清洗 quickNewHotkey 与 customUpdateProxy 设置默认值和非法输入", () => {
    const clean = sanitizeStoredSettings({});
    expect(clean.quickNewHotkey).toBe(DEFAULT_QUICK_NEW_HOTKEY);
    expect(clean.customUpdateProxy).toBe("");

    const custom = sanitizeStoredSettings({
      quickNewHotkey: "CommandOrControl+Shift+N",
      customUpdateProxy: "https://mirror.example/sub///",
      privacyPinHash: "secret"
    });
    expect(custom.quickNewHotkey).toBe("CommandOrControl+Shift+N");
    expect(custom.customUpdateProxy).toBe("https://mirror.example/sub/");
    const pub = publicSettings(custom, null);
    expect(pub.quickNewHotkey).toBe("CommandOrControl+Shift+N");
    expect(pub.customUpdateProxy).toBe("https://mirror.example/sub/");
    expect("privacyPinHash" in pub).toBe(false);
  });
});
