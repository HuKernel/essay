import { useRef } from "react";
import { Download, ExternalLink, Folder, FolderOpen, Lock, RefreshCw, RotateCcw, Trash2, Upload } from "lucide-react";
import { formatStorageBytes } from "../../shared/format";
import type { AppSettings, StorageStats } from "../../shared/types";
import type { AppUpdateState } from "../../shared/update";
import { useDialogFocus } from "../hooks/useDialogFocus";

type SettingsModalProps = {
  settings: AppSettings | null;
  settingsSaving: boolean;
  updateState?: AppUpdateState | null;
  onCheckUpdates?: () => void;
  onDownloadUpdate?: () => void;
  onInstallUpdate?: () => void;
  onOpenReleasePage?: () => void;
  hotkeyDraft: string;
  hotkeyStatus: string;
  onHotkeyRecord: (event: React.KeyboardEvent<HTMLInputElement>) => void;
  onHotkeyFocus: () => void;
  quickNewHotkeyDraft?: string;
  quickNewHotkeyStatus?: string;
  onQuickNewHotkeyRecord?: (event: React.KeyboardEvent<HTMLInputElement>) => void;
  onQuickNewHotkeyFocus?: () => void;
  onSettingsChange: (updater: (current: AppSettings) => AppSettings) => void;
  currentPrivacyPinDraft: string;
  onCurrentPrivacyPinChange: (value: string) => void;
  privacyPinDraft: string;
  onPrivacyPinChange: (value: string) => void;
  clearPrivacyPin: boolean;
  onClearPrivacyPinChange: (checked: boolean) => void;
  dataActionStatus: string;
  storageStats?: StorageStats | null;
  onCleanupOrphanAssets?: () => void;
  onExportSettings?: () => void;
  onImportSettings?: () => void;
  onBackupAll: () => void;
  onEncryptedBackup: () => void;
  onRestoreBackup: () => void;
  onImportEncrypted: () => void;
  onImportMarkdown: () => void;
  onOpenDataFolder: () => void;
  onChangeDataFolder: () => void;
  onClose: () => void;
  onSave: () => void;
};

export function SettingsModal(props: SettingsModalProps) {
  const {
    settings,
    settingsSaving,
    updateState,
    onCheckUpdates,
    onDownloadUpdate,
    onInstallUpdate,
    onOpenReleasePage,
    hotkeyDraft,
    hotkeyStatus,
    onHotkeyRecord,
    onHotkeyFocus,
    quickNewHotkeyDraft,
    quickNewHotkeyStatus,
    onQuickNewHotkeyRecord,
    onQuickNewHotkeyFocus,
    onSettingsChange,
    currentPrivacyPinDraft,
    onCurrentPrivacyPinChange,
    privacyPinDraft,
    onPrivacyPinChange,
    clearPrivacyPin,
    onClearPrivacyPinChange,
    dataActionStatus,
    storageStats,
    onCleanupOrphanAssets,
    onExportSettings,
    onImportSettings,
    onBackupAll,
    onEncryptedBackup,
    onRestoreBackup,
    onImportEncrypted,
    onImportMarkdown,
    onOpenDataFolder,
    onChangeDataFolder,
    onClose,
    onSave
  } = props;

  const dialogRef = useRef<HTMLDivElement | null>(null);
  useDialogFocus(dialogRef);

  return (
    <div className="modal-backdrop" role="presentation" onMouseDown={onClose}>
      <div
        ref={dialogRef}
        className="modal settings-modal"
        role="dialog"
        aria-modal="true"
        aria-busy={settingsSaving}
        onMouseDown={(event) => event.stopPropagation()}
      >
        <div className="modal-header">
          <span className="modal-kicker">偏好与数据</span>
          <h2>设置</h2>
          <p className="modal-description">统一管理快捷键、隐私保护和本地数据目录。</p>
        </div>
        <fieldset className="settings-layout" disabled={settingsSaving}>
          <section className="settings-group" aria-label="基础偏好">
            <div className="settings-group-header">
              <div>
                <span className="settings-group-kicker">基础</span>
                <h3>偏好</h3>
                <p>先处理窗口呼出方式和日常使用习惯。</p>
              </div>
            </div>
            <div className="settings-group-grid">
              <label className="settings-field settings-field-wide">
                <span>全局快捷键</span>
                <input value={hotkeyDraft} readOnly onKeyDown={onHotkeyRecord} onFocus={onHotkeyFocus} />
                {hotkeyStatus ? <small className="setting-hint">{hotkeyStatus}</small> : null}
              </label>
              {onQuickNewHotkeyRecord ? (
                <label className="settings-field settings-field-wide">
                  <span>快速新建快捷键</span>
                  <input
                    value={quickNewHotkeyDraft ?? settings?.quickNewHotkey ?? ""}
                    readOnly
                    onKeyDown={onQuickNewHotkeyRecord}
                    onFocus={onQuickNewHotkeyFocus}
                  />
                  {quickNewHotkeyStatus ? <small className="setting-hint">{quickNewHotkeyStatus}</small> : null}
                </label>
              ) : null}
              <label className="settings-toggle">
                <div className="settings-toggle-copy">
                  <strong>启动后隐藏到托盘</strong>
                  <small>减少启动时对桌面的打断。</small>
                </div>
                <input
                  type="checkbox"
                  checked={settings?.startHidden ?? false}
                  onChange={(event) =>
                    onSettingsChange((current) => ({ ...current, startHidden: event.target.checked }))
                  }
                />
              </label>
              <label className="settings-toggle">
                <div className="settings-toggle-copy">
                  <strong>开机自动启动</strong>
                  <small>系统登录后自动待命。</small>
                </div>
                <input
                  type="checkbox"
                  checked={settings?.launchAtLogin ?? false}
                  onChange={(event) =>
                    onSettingsChange((current) => ({ ...current, launchAtLogin: event.target.checked }))
                  }
                />
              </label>
              <label className="settings-toggle">
                <div className="settings-toggle-copy">
                  <strong>深色模式</strong>
                  <small>切换整体界面主题。</small>
                </div>
                <input
                  type="checkbox"
                  checked={settings?.theme === "dark"}
                  onChange={(event) =>
                    onSettingsChange((current) => ({ ...current, theme: event.target.checked ? "dark" : "light" }))
                  }
                />
              </label>
              <label className="settings-toggle">
                <div className="settings-toggle-copy">
                  <strong>自动检查更新</strong>
                  <small>启动后在后台检查 GitHub Release 新版本。</small>
                </div>
                <input
                  type="checkbox"
                  checked={settings?.autoCheckUpdates ?? true}
                  onChange={(event) =>
                    onSettingsChange((current) => ({ ...current, autoCheckUpdates: event.target.checked }))
                  }
                />
              </label>
              <label className="settings-toggle">
                <div className="settings-toggle-copy">
                  <strong>国内镜像加速更新</strong>
                  <small>优先通过国内代理节点拉取并下载新版，异常时自动回退 GitHub 直连。</small>
                </div>
                <input
                  type="checkbox"
                  checked={settings?.updateProxyEnabled ?? true}
                  onChange={(event) =>
                    onSettingsChange((current) => ({ ...current, updateProxyEnabled: event.target.checked }))
                  }
                />
              </label>
              <label className="settings-field settings-field-wide">
                <span>自定义更新镜像前缀</span>
                <input
                  type="url"
                  value={settings?.customUpdateProxy ?? ""}
                  placeholder="可选，例如 https://ghfast.top/"
                  onChange={(event) =>
                    onSettingsChange((current) => ({ ...current, customUpdateProxy: event.target.value }))
                  }
                />
                <small className="setting-hint">留空则使用内置国内镜像节点；填写 https:// 前缀后会优先使用。</small>
              </label>
              <label className="settings-field settings-field-wide">
                <span>主题预设</span>
                <div className="settings-preset-row" role="group" aria-label="主题预设">
                  {(
                    [
                      ["paper", "纸感", "奶油纸底 + 暖赭点缀，适合长时间阅读"],
                      ["pure", "纯白", "纯白底 + 系统蓝，界面干净利落"],
                      ["amber", "琥珀", "暖米底 + 琥珀点缀，温润书卷气"],
                      ["forest", "林间", "象牙底 + 森林绿，沉静自然"],
                      ["ocean", "海雾", "冷白底 + 雾蓝，清爽专注"]
                    ] as Array<["paper" | "pure" | "amber" | "forest" | "ocean", string, string]>
                  ).map(([id, label, hint]) => (
                    <button
                      key={id}
                      type="button"
                      className={
                        (settings?.themePreset ?? "paper") === id ? "settings-preset is-active" : "settings-preset"
                      }
                      onClick={() => onSettingsChange((current) => ({ ...current, themePreset: id }))}
                    >
                      <strong>{label}</strong>
                      <span>{hint}</span>
                    </button>
                  ))}
                </div>
              </label>
            </div>
          </section>

          <section className="settings-group" aria-label="排版">
            <div className="settings-group-header">
              <div>
                <span className="settings-group-kicker">排版</span>
                <h3>阅读体验</h3>
                <p>调整正文字号、行宽与行高，立即作用于编辑区。</p>
              </div>
            </div>
            <div className="settings-group-grid">
              <label className="settings-field">
                <span>正文字号（{settings?.fontSize ?? 16}px）</span>
                <input
                  type="range"
                  min={13}
                  max={24}
                  step={1}
                  value={settings?.fontSize ?? 16}
                  onChange={(event) =>
                    onSettingsChange((current) => ({ ...current, fontSize: Number(event.target.value) }))
                  }
                />
              </label>
              <label className="settings-field">
                <span>行宽（{settings?.lineWidth ?? 900}px）</span>
                <input
                  type="range"
                  min={640}
                  max={1600}
                  step={20}
                  value={settings?.lineWidth ?? 900}
                  disabled={settings?.lineWidthAuto ?? true}
                  onChange={(event) =>
                    onSettingsChange((current) => ({ ...current, lineWidth: Number(event.target.value) }))
                  }
                />
                <small className="setting-hint">固定行宽：关闭「自适应行宽」后生效。</small>
              </label>
              <label className="settings-toggle settings-field-wide">
                <div className="settings-toggle-copy">
                  <strong>自适应行宽</strong>
                  <small>正文栏随窗口宽度自动伸展（上限 1400px），减少两侧留白；关闭后使用固定行宽。</small>
                </div>
                <input
                  type="checkbox"
                  checked={settings?.lineWidthAuto ?? true}
                  onChange={(event) =>
                    onSettingsChange((current) => ({ ...current, lineWidthAuto: event.target.checked }))
                  }
                />
              </label>
              <label className="settings-field">
                <span>行高（{(settings?.lineHeight ?? 1.8).toFixed(2)}）</span>
                <input
                  type="range"
                  min={1.35}
                  max={2.2}
                  step={0.02}
                  value={settings?.lineHeight ?? 1.8}
                  onChange={(event) =>
                    onSettingsChange((current) => ({ ...current, lineHeight: Number(event.target.value) }))
                  }
                />
              </label>
            </div>
          </section>

          <section className="settings-group settings-group-security" aria-label="安全与隐私">
            <div className="settings-group-header">
              <div>
                <span className="settings-group-kicker">安全</span>
                <h3>隐私保护</h3>
                <p>把锁屏、PIN 和本地加密放在一个清晰的区域里。</p>
              </div>
              <span className={settings?.storageEncrypted ? "settings-status-pill is-active" : "settings-status-pill"}>
                {settings?.storageEncrypted ? "已加密" : "未加密"}
              </span>
            </div>
            <div className="settings-group-grid">
              <label className="settings-toggle settings-field-wide">
                <div className="settings-toggle-copy">
                  <strong>隐藏后重新打开时保护内容</strong>
                  <small>窗口再次显示前先进入隐私锁界面。</small>
                </div>
                <input
                  type="checkbox"
                  checked={settings?.lockOnHide ?? true}
                  onChange={(event) =>
                    onSettingsChange((current) => ({ ...current, lockOnHide: event.target.checked }))
                  }
                />
              </label>
              <label className="settings-field">
                <span>闲置自动锁定（分钟）</span>
                <input
                  type="number"
                  min={0}
                  max={240}
                  value={settings?.idleLockMinutes ?? 0}
                  onChange={(event) =>
                    onSettingsChange((current) => ({
                      ...current,
                      idleLockMinutes: Math.min(Math.max(Number(event.target.value) || 0, 0), 240)
                    }))
                  }
                />
                <small className="setting-hint">`0` 表示关闭；开启后达到时长会自动进入锁定态。</small>
              </label>
              <label className="settings-field">
                <span>{settings?.hasPrivacyPin ? "当前隐私密码" : "备份解密密码"}</span>
                <input
                  type="password"
                  value={currentPrivacyPinDraft}
                  onChange={(event) => onCurrentPrivacyPinChange(event.target.value)}
                  placeholder={
                    settings?.hasPrivacyPin
                      ? "关闭加密、更换 PIN、加密导出/导入时需要"
                      : "恢复或导入加密文件时输入对应密码"
                  }
                />
                <small className="setting-hint">
                  {settings?.hasPrivacyPin
                    ? "敏感操作会要求再次验证当前 PIN。"
                    : "仅在恢复备份、导出或导入加密文件时使用。"}
                </small>
              </label>
              <label className="settings-field settings-field-wide">
                <span>{settings?.hasPrivacyPin ? "更换隐私密码" : "设置隐私密码"}</span>
                <input
                  type="password"
                  value={privacyPinDraft}
                  onChange={(event) => onPrivacyPinChange(event.target.value)}
                  placeholder={
                    settings?.hasPrivacyPin ? "留空则不修改；开启加密时可在此重新输入" : "可选，开启加密前需要先输入"
                  }
                />
                <small className="setting-hint">PIN 只保存在你的会话里，用来解锁和派生本地加密密钥。</small>
              </label>
              <label className="settings-toggle settings-field-wide">
                <div className="settings-toggle-copy">
                  <strong>使用隐私密码加密本地数据库和历史备份</strong>
                  <small>会加密 `suiji.db`、历史版本和整库备份；单篇和批量导出会先让你选择明文或加密。</small>
                </div>
                <input
                  type="checkbox"
                  checked={settings?.storageEncrypted ?? false}
                  disabled={!settings?.hasPrivacyPin && !privacyPinDraft.trim()}
                  onChange={(event) =>
                    onSettingsChange((current) => ({ ...current, storageEncrypted: event.target.checked }))
                  }
                />
              </label>
              {settings?.hasPrivacyPin ? (
                <label className="settings-toggle settings-toggle-danger settings-field-wide">
                  <div className="settings-toggle-copy">
                    <strong>移除隐私密码</strong>
                    <small>关闭后会一并取消本地加密保护。</small>
                  </div>
                  <input
                    type="checkbox"
                    checked={clearPrivacyPin}
                    onChange={(event) => {
                      onClearPrivacyPinChange(event.target.checked);
                      if (event.target.checked) {
                        onSettingsChange((current) => ({ ...current, storageEncrypted: false }));
                      }
                    }}
                  />
                </label>
              ) : null}
            </div>
          </section>

          <section className="settings-group" aria-label="数据与备份">
            <div className="settings-group-header">
              <div>
                <span className="settings-group-kicker">数据</span>
                <h3>历史与文件</h3>
                <p>控制本地历史副本，并集中放置备份与目录操作。</p>
              </div>
            </div>
            <div className="settings-group-grid">
              <label className="settings-toggle settings-field-wide">
                <div className="settings-toggle-copy">
                  <strong>保留自动历史版本</strong>
                  <small>保存笔记时自动保留可恢复的本地版本。</small>
                </div>
                <input
                  type="checkbox"
                  checked={settings?.backupHistoryEnabled ?? true}
                  onChange={(event) =>
                    onSettingsChange((current) => ({ ...current, backupHistoryEnabled: event.target.checked }))
                  }
                />
              </label>
              <label className="settings-field">
                <span>历史版本最多保留份数</span>
                <input
                  type="number"
                  min={1}
                  max={200}
                  value={settings?.backupHistoryLimit ?? 80}
                  disabled={!(settings?.backupHistoryEnabled ?? true)}
                  onChange={(event) =>
                    onSettingsChange((current) => ({
                      ...current,
                      backupHistoryLimit: Math.min(Math.max(Number(event.target.value) || 1, 1), 200)
                    }))
                  }
                />
                <small className="setting-hint">关闭历史版本后会停止生成本地副本，并清空已有版本记录。</small>
              </label>
              <label className="settings-field">
                <span>回收站自动清理（天）</span>
                <input
                  type="number"
                  min={0}
                  max={365}
                  value={settings?.trashRetentionDays ?? 30}
                  onChange={(event) =>
                    onSettingsChange((current) => ({
                      ...current,
                      trashRetentionDays: Math.min(Math.max(Number(event.target.value) || 0, 0), 365)
                    }))
                  }
                />
                <small className="setting-hint">`0` 表示不自动清理；超过天数的回收站记录会在启动时彻底删除。</small>
              </label>
              <section className="data-tools settings-field settings-field-wide" aria-label="数据管理">
                <h3>数据管理</h3>
                <div className="data-tool-grid">
                  <button type="button" onClick={onBackupAll}>
                    <Download size={16} />
                    备份全部
                  </button>
                  <button type="button" onClick={onEncryptedBackup}>
                    <Lock size={16} />
                    加密备份
                  </button>
                  <button type="button" onClick={onRestoreBackup}>
                    <Upload size={16} />
                    恢复备份
                  </button>
                  <button type="button" onClick={onImportEncrypted}>
                    <Lock size={16} />
                    导入加密
                  </button>
                  <button type="button" onClick={onImportMarkdown}>
                    <Upload size={16} />
                    导入 MD
                  </button>
                  <button type="button" onClick={onOpenDataFolder}>
                    <FolderOpen size={16} />
                    数据目录
                  </button>
                  <button type="button" onClick={onChangeDataFolder}>
                    <Folder size={16} />
                    修改目录
                  </button>
                  {onExportSettings ? (
                    <button type="button" onClick={onExportSettings}>
                      <Download size={16} />
                      导出设置
                    </button>
                  ) : null}
                  {onImportSettings ? (
                    <button type="button" onClick={onImportSettings}>
                      <Upload size={16} />
                      导入设置
                    </button>
                  ) : null}
                  {onCleanupOrphanAssets ? (
                    <button
                      type="button"
                      onClick={onCleanupOrphanAssets}
                      disabled={Boolean(storageStats && storageStats.orphanAttachmentCount === 0)}
                    >
                      <Trash2 size={16} />
                      清理孤立附件{storageStats ? `（${storageStats.orphanAttachmentCount}）` : ""}
                    </button>
                  ) : null}
                </div>
                {storageStats ? (
                  <p className="settings-status-text">
                    共 {storageStats.noteCount} 条记录（回收站 {storageStats.trashedCount}） · 附件{" "}
                    {storageStats.attachmentCount} 个（{formatStorageBytes(storageStats.attachmentBytes)}，可清理{" "}
                    {storageStats.orphanAttachmentCount} 个 / {formatStorageBytes(storageStats.orphanAttachmentBytes)}）
                    · 历史备份 {storageStats.backupCount} 份（{formatStorageBytes(storageStats.backupBytes)}）
                  </p>
                ) : null}
                {dataActionStatus && !settingsSaving ? (
                  <p className="settings-status-text">{dataActionStatus}</p>
                ) : null}
              </section>
            </div>
          </section>

          {updateState ? (
            <section className="settings-group" aria-label="版本与更新">
              <div className="settings-group-header">
                <div>
                  <span className="settings-group-kicker">更新</span>
                  <h3>版本与升级</h3>
                  <p>从 GitHub Releases 自动检查新版本、显示更新日志并支持应用内升级。</p>
                </div>
                <span
                  className={
                    updateState.phase === "available" || updateState.phase === "downloaded"
                      ? "settings-status-pill is-active"
                      : "settings-status-pill"
                  }
                >
                  {updateState.phase === "available" && updateState.latestVersion
                    ? `新版本 v${updateState.latestVersion}`
                    : updateState.phase === "downloaded" && updateState.latestVersion
                      ? `待安装 v${updateState.latestVersion}`
                      : `v${updateState.currentVersion}`}
                </span>
              </div>
              <div className="settings-update-card">
                <p className="settings-update-summary">
                  {updateState.phase === "checking"
                    ? "正在连接 GitHub 检查最新版本..."
                    : updateState.phase === "downloading"
                      ? `正在下载 v${updateState.latestVersion ?? ""}（${updateState.progressPercent ?? 0}%${updateState.activeMirrorLabel ? ` · ${updateState.activeMirrorLabel}` : ""}）`
                      : updateState.phase === "downloaded"
                        ? `新版本 v${updateState.latestVersion ?? ""} 已下载完成，重启应用即可安装。`
                        : updateState.phase === "available"
                          ? updateState.canAutoUpdate
                            ? `检测到新版本 v${updateState.latestVersion ?? ""}，可直接下载并安装${updateState.activeMirrorLabel ? `（${updateState.activeMirrorLabel}）` : ""}。`
                            : `检测到新版本 v${updateState.latestVersion ?? ""}（当前运行环境需前往 GitHub 手动下载）。`
                          : updateState.phase === "not-available"
                            ? `当前 v${updateState.currentVersion} 已是最新版本。`
                            : updateState.phase === "unsupported" || updateState.phase === "error"
                              ? updateState.errorMessage || "更新检查暂不可用，可前往 GitHub Releases 查看。"
                              : `当前版本 v${updateState.currentVersion}，发布到 GitHub 后软件内会自动提醒更新。`}
                </p>
                {updateState.phase === "downloading" ? (
                  <div className="update-progress-track" aria-label={`下载进度 ${updateState.progressPercent ?? 0}%`}>
                    <div
                      className="update-progress-fill"
                      style={{ width: `${Math.max(0, Math.min(100, updateState.progressPercent ?? 0))}%` }}
                    />
                  </div>
                ) : null}
                {updateState.releaseNotes &&
                (updateState.phase === "available" || updateState.phase === "downloaded") ? (
                  <div className="update-banner-notes">{updateState.releaseNotes}</div>
                ) : null}
                <div className="settings-update-actions">
                  {onCheckUpdates ? (
                    <button
                      type="button"
                      onClick={onCheckUpdates}
                      disabled={updateState.phase === "checking" || updateState.phase === "downloading"}
                    >
                      <RefreshCw size={14} />
                      <span>{updateState.phase === "checking" ? "检查中..." : "检查更新"}</span>
                    </button>
                  ) : null}
                  {updateState.phase === "available" && updateState.canAutoUpdate && onDownloadUpdate ? (
                    <button type="button" className="primary" onClick={onDownloadUpdate}>
                      <Download size={14} />
                      <span>下载更新</span>
                    </button>
                  ) : null}
                  {updateState.phase === "downloaded" && onInstallUpdate ? (
                    <button type="button" className="primary" onClick={onInstallUpdate}>
                      <RotateCcw size={14} />
                      <span>立即重启安装</span>
                    </button>
                  ) : null}
                  {onOpenReleasePage ? (
                    <button type="button" onClick={onOpenReleasePage}>
                      <ExternalLink size={14} />
                      <span>GitHub Releases</span>
                    </button>
                  ) : null}
                </div>
              </div>
            </section>
          ) : null}
        </fieldset>
        {settingsSaving ? (
          <p className="settings-status-text settings-save-status is-busy" role="status">
            {dataActionStatus || "正在保存设置..."}
          </p>
        ) : null}
        <div className="modal-actions">
          <button type="button" onClick={onClose} disabled={settingsSaving}>
            取消
          </button>
          <button type="button" className="primary" onClick={onSave} disabled={settingsSaving}>
            {settingsSaving ? "保存中..." : "保存"}
          </button>
        </div>
      </div>
    </div>
  );
}
