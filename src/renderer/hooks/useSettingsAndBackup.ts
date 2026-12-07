import { useRef, useState, type Dispatch, type MutableRefObject, type SetStateAction } from "react";
import { DEFAULT_APP_SETTINGS, type ViewMode } from "../constants";
import { describeRestoreFailures, formatHotkeyEvent, settingsPayload } from "../utils/text";
import { formatStorageBytes } from "../../shared/format";
import type { AppSettings, NoteRecord, NoteSummary, StorageStats } from "../../shared/types";

type UseSettingsAndBackupParams = {
  settings: AppSettings | null;
  setSettings: Dispatch<SetStateAction<AppSettings | null>>;
  settingsRef: MutableRefObject<AppSettings | null>;
  saveActive: (options?: { skipClean?: boolean }) => Promise<unknown>;
  reloadNotes: (selectMode?: ViewMode) => Promise<NoteRecord[]>;
  reloadNotesAfterExternalImport: (preferredId?: string) => Promise<void>;
  onImportedMarkdownNotes: (summaries: NoteSummary[], activeId: string) => void;
  onDataFolderLocked: () => void;
  onDataFolderUnlocked: (createdFirst?: NoteRecord) => void;
  onRequireUnlock: () => void;
};

/** 封装设置弹窗草稿、热键检测、备份恢复、Markdown 导入、孤立附件清理与数据目录切换 */
export function useSettingsAndBackup(params: UseSettingsAndBackupParams) {
  const {
    settings,
    setSettings,
    settingsRef,
    saveActive,
    reloadNotes,
    reloadNotesAfterExternalImport,
    onImportedMarkdownNotes,
    onDataFolderLocked,
    onDataFolderUnlocked,
    onRequireUnlock
  } = params;

  const [settingsOpen, setSettingsOpen] = useState(false);
  const [hotkeyDraft, setHotkeyDraft] = useState("");
  const [hotkeyStatus, setHotkeyStatus] = useState("");
  const [quickNewHotkeyDraft, setQuickNewHotkeyDraft] = useState("");
  const [quickNewHotkeyStatus, setQuickNewHotkeyStatus] = useState("");
  const [currentPrivacyPinDraft, setCurrentPrivacyPinDraft] = useState("");
  const [privacyPinDraft, setPrivacyPinDraft] = useState("");
  const [clearPrivacyPin, setClearPrivacyPin] = useState(false);
  const [settingsSaving, setSettingsSaving] = useState(false);
  const [dataActionStatus, setDataActionStatus] = useState("");
  const [storageStats, setStorageStats] = useState<StorageStats | null>(null);

  const settingsSnapshotRef = useRef<AppSettings | null>(null);
  const hotkeyTestSeqRef = useRef(0);
  const quickNewHotkeyTestSeqRef = useRef(0);

  async function refreshStorageStats() {
    if (typeof window.suiji.getStorageStats !== "function") return;
    try {
      const stats = await window.suiji.getStorageStats();
      setStorageStats(stats);
    } catch (error) {
      console.error("[storage] getStorageStats failed:", error);
    }
  }

  function openSettings() {
    // 已有快照说明设置已在打开流程中，重复进入会覆盖快照，Esc/取消就无法回滚了
    if (settingsSnapshotRef.current) return;
    settingsSnapshotRef.current = settingsRef.current;
    setHotkeyDraft(settingsRef.current?.hotkey ?? "");
    setQuickNewHotkeyDraft(settingsRef.current?.quickNewHotkey ?? "");
    setSettingsOpen(true);
    void refreshStorageStats();
  }

  function closeSettings() {
    if (settingsSaving) return;
    // 未保存而关闭：回滚弹窗内即时预览的更改
    if (settingsSnapshotRef.current) {
      setSettings(settingsSnapshotRef.current);
      settingsSnapshotRef.current = null;
    }
    setSettingsOpen(false);
    setCurrentPrivacyPinDraft("");
    setPrivacyPinDraft("");
    setClearPrivacyPin(false);
    setHotkeyStatus("");
    setHotkeyDraft(settings?.hotkey ?? "");
    setQuickNewHotkeyStatus("");
    setQuickNewHotkeyDraft(settings?.quickNewHotkey ?? "");
  }

  async function recordHotkeyCombination(
    event: React.KeyboardEvent<HTMLInputElement>,
    setDraft: Dispatch<SetStateAction<string>>,
    setStatus: Dispatch<SetStateAction<string>>,
    seqRef: MutableRefObject<number>
  ) {
    event.preventDefault();
    event.stopPropagation();
    const next = formatHotkeyEvent(event);
    if (!next) {
      setStatus("继续按下带 Ctrl/Alt/Shift 的完整组合键");
      return;
    }
    setDraft(next);
    setStatus("正在检测冲突...");
    const seq = ++seqRef.current;
    const available = await window.suiji.testHotkey(next);
    if (seq !== seqRef.current) return;
    setStatus(available ? "快捷键可用" : "快捷键可能已被占用，建议更换");
  }

  function handleHotkeyRecord(event: React.KeyboardEvent<HTMLInputElement>) {
    return recordHotkeyCombination(event, setHotkeyDraft, setHotkeyStatus, hotkeyTestSeqRef);
  }

  function handleQuickNewHotkeyRecord(event: React.KeyboardEvent<HTMLInputElement>) {
    return recordHotkeyCombination(
      event,
      setQuickNewHotkeyDraft,
      setQuickNewHotkeyStatus,
      quickNewHotkeyTestSeqRef
    );
  }

  async function handleSettingsSave() {
    if (settingsSaving) return;
    const currentSettings = settings ?? DEFAULT_APP_SETTINGS;
    const payload = settingsPayload(currentSettings, hotkeyDraft, quickNewHotkeyDraft);
    const rewritesLocalData =
      payload.encryptLocalData !== currentSettings.storageEncrypted ||
      payload.backupHistoryEnabled !== currentSettings.backupHistoryEnabled ||
      payload.backupHistoryLimit !== currentSettings.backupHistoryLimit ||
      Boolean(privacyPinDraft.trim()) ||
      clearPrivacyPin;
    try {
      setSettingsSaving(true);
      setDataActionStatus(rewritesLocalData ? "正在重写本地数据，请稍候..." : "正在保存设置...");
      await new Promise<void>((resolve) => window.requestAnimationFrame(() => resolve()));
      const next = await window.suiji.updateSettings({
        ...payload,
        currentPrivacyPin: currentPrivacyPinDraft.trim() || undefined,
        privacyPin: privacyPinDraft.trim() || undefined,
        clearPrivacyPin
      });
      setSettings(next);
      setHotkeyDraft(next.hotkey);
      setHotkeyStatus("");
      setQuickNewHotkeyDraft(next.quickNewHotkey);
      setQuickNewHotkeyStatus("");
      setCurrentPrivacyPinDraft("");
      setPrivacyPinDraft("");
      setClearPrivacyPin(false);
      setDataActionStatus("");
      settingsSnapshotRef.current = null;
      setSettingsOpen(false);
      if (next.storageEncrypted && !next.storageUnlocked) {
        onRequireUnlock();
      }
    } catch (error) {
      setDataActionStatus(error instanceof Error ? error.message : "保存设置失败");
    } finally {
      setSettingsSaving(false);
    }
  }

  async function handleBackupAllNotes() {
    try {
      setDataActionStatus("正在备份...");
      await saveActive({ skipClean: true });
      const filePath = await window.suiji.backupAllNotes({
        encrypted: false,
        currentPrivacyPin: currentPrivacyPinDraft.trim() || undefined
      });
      setDataActionStatus(filePath ? `备份已保存：${filePath}` : "已取消备份");
    } catch (error) {
      setDataActionStatus(error instanceof Error ? error.message : "备份失败");
    }
  }

  async function handleEncryptedBackupAllNotes() {
    try {
      setDataActionStatus("正在导出加密备份...");
      await saveActive({ skipClean: true });
      const filePath = await window.suiji.backupAllNotes({
        encrypted: true,
        currentPrivacyPin: currentPrivacyPinDraft.trim() || undefined
      });
      setDataActionStatus(filePath ? `加密备份已保存：${filePath}` : "已取消加密备份");
    } catch (error) {
      setDataActionStatus(error instanceof Error ? error.message : "加密备份失败");
    }
  }

  async function handleRestoreNotesBackup() {
    try {
      setDataActionStatus("正在恢复...");
      await saveActive({ skipClean: true });
      const result = await window.suiji.restoreNotesBackup({
        currentPrivacyPin: currentPrivacyPinDraft.trim() || undefined
      });
      if (!result) {
        setDataActionStatus("已取消恢复");
        return;
      }
      await reloadNotesAfterExternalImport();
      setDataActionStatus(
        `恢复完成：导入 ${result.imported}/${result.total} 条，跳过 ${result.skipped} 条${describeRestoreFailures(result.failures)}`
      );
      void refreshStorageStats();
    } catch (error) {
      setDataActionStatus(error instanceof Error ? error.message : "恢复失败");
    }
  }

  async function handleImportEncryptedExport() {
    try {
      setDataActionStatus("正在导入加密导出...");
      await saveActive({ skipClean: true });
      const result = await window.suiji.importEncryptedExport({
        currentPrivacyPin: currentPrivacyPinDraft.trim() || undefined
      });
      if (!result) {
        setDataActionStatus("已取消导入加密导出");
        return;
      }
      await reloadNotesAfterExternalImport();
      setDataActionStatus(
        `导入完成：${result.kind === "note-export" ? "单篇" : "批量"}加密导出，导入 ${result.imported}/${result.total} 条，跳过 ${result.skipped} 条${describeRestoreFailures(result.failures)}`
      );
      void refreshStorageStats();
    } catch (error) {
      setDataActionStatus(error instanceof Error ? error.message : "导入加密导出失败");
    }
  }

  async function handleImportMarkdown() {
    setDataActionStatus("正在导入 Markdown...");
    await saveActive({ skipClean: true });
    const imported = await window.suiji.importMarkdownNotes();
    if (imported.length === 0) {
      setDataActionStatus("已取消 Markdown 导入");
      return;
    }
    const summaries = await window.suiji.listNoteSummaries();
    onImportedMarkdownNotes(summaries, imported[0].id);
    setDataActionStatus(`已导入 ${imported.length} 个 Markdown 文件`);
    void refreshStorageStats();
  }

  async function handleExportSettings() {
    if (typeof window.suiji.exportSettings !== "function") return;
    try {
      setDataActionStatus("正在导出配置...");
      const filePath = await window.suiji.exportSettings();
      setDataActionStatus(filePath ? `配置已导出：${filePath}` : "已取消导出配置");
    } catch (error) {
      setDataActionStatus(error instanceof Error ? error.message : "导出配置失败");
    }
  }

  async function handleImportSettings() {
    if (typeof window.suiji.importSettings !== "function") return;
    try {
      setDataActionStatus("正在导入配置...");
      const imported = await window.suiji.importSettings();
      if (!imported) {
        setDataActionStatus("已取消导入配置");
        return;
      }
      setSettings(imported);
      setHotkeyDraft(imported.hotkey);
      setQuickNewHotkeyDraft(imported.quickNewHotkey);
      settingsSnapshotRef.current = imported;
      setDataActionStatus("已导入配置（不含隐私密码，加密状态保持不变）");
    } catch (error) {
      setDataActionStatus(error instanceof Error ? error.message : "导入配置失败");
    }
  }

  async function handleCleanupOrphanAssets() {
    if (typeof window.suiji.cleanupOrphanAssets !== "function") return;
    try {
      const result = await window.suiji.cleanupOrphanAssets();
      setDataActionStatus(
        result.deletedCount > 0
          ? `已清理 ${result.deletedCount} 个孤立附件，释放 ${formatStorageBytes(result.freedBytes)}`
          : "没有可清理的孤立附件"
      );
      await refreshStorageStats();
    } catch (error) {
      setDataActionStatus(error instanceof Error ? error.message : "清理孤立附件失败");
    }
  }

  async function handleOpenDataFolder() {
    const error = await window.suiji.openDataFolder();
    setDataActionStatus(error ? `打开失败：${error}` : "已打开本地数据目录");
  }

  async function handleChangeDataFolder() {
    const savedActive = await saveActive({ skipClean: true });
    if (savedActive === null) {
      setDataActionStatus("当前记录保存失败，已取消修改数据目录");
      return;
    }
    setDataActionStatus("正在选择数据目录...");
    const dataPath = await window.suiji.changeDataFolder();
    if (!dataPath) {
      setDataActionStatus("已取消修改数据目录");
      return;
    }

    const loadedSettings = await window.suiji.getSettings();
    setSettings(loadedSettings);
    setHotkeyDraft(loadedSettings.hotkey);
    setQuickNewHotkeyDraft(loadedSettings.quickNewHotkey);
    if (loadedSettings.storageEncrypted && !loadedSettings.storageUnlocked) {
      onDataFolderLocked();
      setDataActionStatus(`数据目录已切换：${dataPath}`);
      return;
    }

    const loaded = await reloadNotes("active");
    if (loaded.length === 0) {
      const created = await window.suiji.createNote();
      onDataFolderUnlocked(created);
    } else {
      onDataFolderUnlocked();
    }
    setDataActionStatus(`数据目录已切换：${dataPath}`);
    void refreshStorageStats();
  }

  return {
    settingsOpen,
    setSettingsOpen,
    hotkeyDraft,
    setHotkeyDraft,
    hotkeyStatus,
    setHotkeyStatus,
    quickNewHotkeyDraft,
    setQuickNewHotkeyDraft,
    quickNewHotkeyStatus,
    setQuickNewHotkeyStatus,
    currentPrivacyPinDraft,
    setCurrentPrivacyPinDraft,
    privacyPinDraft,
    setPrivacyPinDraft,
    clearPrivacyPin,
    setClearPrivacyPin,
    settingsSaving,
    dataActionStatus,
    setDataActionStatus,
    storageStats,
    openSettings,
    closeSettings,
    handleHotkeyRecord,
    handleQuickNewHotkeyRecord,
    handleSettingsSave,
    handleBackupAllNotes,
    handleEncryptedBackupAllNotes,
    handleRestoreNotesBackup,
    handleImportEncryptedExport,
    handleImportMarkdown,
    handleExportSettings,
    handleImportSettings,
    handleCleanupOrphanAssets,
    handleOpenDataFolder,
    handleChangeDataFolder
  };
}
