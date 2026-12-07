import { Download, ExternalLink, RefreshCw, RotateCcw, X } from "lucide-react";
import { formatStorageBytes } from "../../shared/format";
import type { AppUpdateState } from "../../shared/update";

type UpdateBannerProps = {
  updateState: AppUpdateState | null;
  visible: boolean;
  onCheckAgain: () => void;
  onDownload: () => void;
  onInstall: () => void;
  onOpenRelease: () => void;
  onDismiss: () => void;
};

/** 右下角悬浮更新提醒卡片：发现新版本、下载进度、就绪重启或报错兜底 */
export function UpdateBanner(props: UpdateBannerProps) {
  const { updateState, visible, onCheckAgain, onDownload, onInstall, onOpenRelease, onDismiss } = props;
  if (!visible || !updateState) return null;

  const {
    phase,
    currentVersion,
    latestVersion,
    releaseNotes,
    activeMirrorLabel,
    progressPercent,
    transferredBytes,
    totalBytes,
    bytesPerSecond,
    canAutoUpdate,
    errorMessage
  } = updateState;

  if (phase === "idle") return null;

  const versionTag = latestVersion ? `v${latestVersion}` : "";
  const percent = Math.max(0, Math.min(100, progressPercent ?? 0));

  let title = `当前版本 v${currentVersion}`;
  let subtitle = "";

  if (phase === "checking") {
    title = "正在检查 GitHub 更新...";
    subtitle = `当前版本 v${currentVersion}`;
  } else if (phase === "available") {
    title = `发现新版本 ${versionTag}`;
    subtitle = canAutoUpdate
      ? `当前版本 v${currentVersion} · 可直接在应用内下载升级${activeMirrorLabel ? `（${activeMirrorLabel}）` : ""}`
      : `当前版本 v${currentVersion} · 当前运行模式请前往 GitHub 下载新版`;
  } else if (phase === "downloading") {
    title = `正在下载新版本 ${versionTag}`;
    const sizeText =
      totalBytes && totalBytes > 0
        ? `${formatStorageBytes(transferredBytes ?? 0)} / ${formatStorageBytes(totalBytes)}`
        : transferredBytes
          ? formatStorageBytes(transferredBytes)
          : "准备下载...";
    const speedText = bytesPerSecond && bytesPerSecond > 0 ? ` · ${formatStorageBytes(bytesPerSecond)}/s` : "";
    const mirrorText = activeMirrorLabel ? ` · ${activeMirrorLabel}` : "";
    subtitle = `${percent}% · ${sizeText}${speedText}${mirrorText}`;
  } else if (phase === "downloaded") {
    title = `新版本 ${versionTag} 已准备就绪`;
    subtitle = "点击「立即重启安装」会自动保存当前记录并升级重启。";
  } else if (phase === "not-available") {
    title = `已是最新版本 v${currentVersion}`;
    subtitle = "目前与 GitHub Releases 最新发布版一致。";
  } else if (phase === "unsupported") {
    title = "当前环境未启用自动更新";
    subtitle = errorMessage || "安装桌面安装包后可从 GitHub 自动获取新版。";
  } else if (phase === "error") {
    title = latestVersion ? `更新 ${versionTag} 时遇到问题` : "检查更新失败";
    subtitle = errorMessage || "可重试检查，或直接前往 GitHub Releases 页面手动下载。";
  }

  return (
    <aside className="update-banner" role="status" aria-live="polite" aria-label="应用更新通知">
      <div className="update-banner-head">
        <div className="update-banner-titles">
          <strong>{title}</strong>
          {subtitle ? <p>{subtitle}</p> : null}
        </div>
        <button
          type="button"
          className="update-banner-close"
          aria-label="关闭更新提示"
          title="稍后提醒"
          onClick={onDismiss}
        >
          <X size={14} />
        </button>
      </div>

      {phase === "downloading" ? (
        <div className="update-progress-track" aria-label={`下载进度 ${percent}%`}>
          <div className="update-progress-fill" style={{ width: `${percent}%` }} />
        </div>
      ) : null}

      {releaseNotes && (phase === "available" || phase === "downloaded") ? (
        <div className="update-banner-notes">{releaseNotes}</div>
      ) : null}

      <div className="update-banner-actions">
        {phase === "available" && canAutoUpdate ? (
          <button type="button" className="primary" onClick={onDownload}>
            <Download size={14} />
            <span>下载更新</span>
          </button>
        ) : null}

        {phase === "available" && !canAutoUpdate ? (
          <button type="button" className="primary" onClick={onOpenRelease}>
            <ExternalLink size={14} />
            <span>前往 GitHub 下载</span>
          </button>
        ) : null}

        {phase === "downloaded" ? (
          <>
            <button type="button" className="primary" onClick={onInstall}>
              <RotateCcw size={14} />
              <span>立即重启安装</span>
            </button>
            <button type="button" onClick={onDismiss}>
              <span>稍后</span>
            </button>
          </>
        ) : null}

        {phase === "error" ? (
          <>
            {latestVersion && canAutoUpdate ? (
              <button type="button" className="primary" onClick={onDownload}>
                <RefreshCw size={14} />
                <span>重试下载</span>
              </button>
            ) : (
              <button type="button" className="primary" onClick={onCheckAgain}>
                <RefreshCw size={14} />
                <span>重新检查</span>
              </button>
            )}
          </>
        ) : null}

        {phase !== "downloaded" ? (
          <button type="button" onClick={onOpenRelease}>
            <ExternalLink size={14} />
            <span>GitHub Release</span>
          </button>
        ) : null}
      </div>
    </aside>
  );
}
