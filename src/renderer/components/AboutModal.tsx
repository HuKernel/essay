import { useRef } from "react";
import { Download, ExternalLink, Keyboard, Lock, RefreshCw, RotateCcw, ShieldCheck, Layers, X } from "lucide-react";
import { GITHUB_REPO_NAME, GITHUB_REPO_OWNER, type AppUpdateState } from "../../shared/update";
import { useDialogFocus } from "../hooks/useDialogFocus";

type AboutModalProps = {
  version: string;
  updateState?: AppUpdateState | null;
  onCheckUpdates: () => void;
  onDownloadUpdate: () => void;
  onInstallUpdate: () => void;
  onOpenReleasePage: () => void;
  onOpenGitHub: () => void;
  onOpenShortcuts: () => void;
  onClose: () => void;
};

/** 随记内置应用图标（与 assets/icon-source.svg 保持一致，避免受资源路径或离线影响） */
function SuijiAppIcon() {
  return (
    <svg className="about-logo-svg" viewBox="0 0 512 512" aria-hidden="true">
      <rect width="512" height="512" rx="115" fill="#234238" />
      <path
        d="M 136 104 H 304 L 376 176 V 384 C 376 401.67 361.67 416 344 416 H 136 C 118.33 416 104 401.67 104 384 V 136 C 104 118.33 118.33 104 136 104 Z"
        fill="#F6F4EE"
      />
      <path d="M 304 104 V 152 C 304 165.25 314.75 176 328 176 H 376 Z" fill="#DCD8CC" />
      <rect x="148" y="188" width="108" height="18" rx="9" fill="#234238" />
      <rect x="148" y="232" width="168" height="16" rx="8" fill="#A3B1AA" />
      <rect x="148" y="272" width="128" height="16" rx="8" fill="#A3B1AA" />
      <rect x="148" y="328" width="84" height="24" rx="12" fill="#E89B4C" />
      <g transform="translate(356, 336) rotate(-45)">
        <rect x="-20" y="-90" width="40" height="140" rx="20" fill="#E89B4C" />
        <path d="M -14 35 L 0 68 L 14 35 Z" fill="#1A2E27" />
        <rect x="-20" y="-55" width="40" height="12" fill="#F6F4EE" />
      </g>
    </svg>
  );
}

export function AboutModal(props: AboutModalProps) {
  const {
    version,
    updateState,
    onCheckUpdates,
    onDownloadUpdate,
    onInstallUpdate,
    onOpenReleasePage,
    onOpenGitHub,
    onOpenShortcuts,
    onClose
  } = props;

  const dialogRef = useRef<HTMLDivElement | null>(null);
  useDialogFocus(dialogRef);

  const safeVersion = version || updateState?.currentVersion || "0.9.127";
  const phase = updateState?.phase ?? "idle";

  let updateStatusText = `当前已是 v${safeVersion}`;
  if (phase === "checking") {
    updateStatusText = "正在从 GitHub Releases 检查更新...";
  } else if (phase === "downloading") {
    updateStatusText = `正在下载 v${updateState?.latestVersion ?? ""}（${updateState?.progressPercent ?? 0}%）`;
  } else if (phase === "downloaded") {
    updateStatusText = `新版本 v${updateState?.latestVersion ?? ""} 已准备就绪，重启即可完成安装`;
  } else if (phase === "available") {
    updateStatusText = `发现新版本 v${updateState?.latestVersion ?? ""}`;
  } else if (phase === "not-available") {
    updateStatusText = `v${safeVersion} 已是最新发布版本`;
  } else if (phase === "unsupported" || phase === "error") {
    updateStatusText = updateState?.errorMessage || "暂无法检查更新，可前往 GitHub Releases 查看";
  }

  return (
    <div className="modal-backdrop" role="presentation" onMouseDown={onClose}>
      <div
        ref={dialogRef}
        className="modal about-modal"
        role="dialog"
        aria-modal="true"
        aria-label="关于随记"
        onMouseDown={(event) => event.stopPropagation()}
      >
        <div className="about-hero">
          <div className="about-logo">
            <SuijiAppIcon />
          </div>
          <div className="about-hero-copy">
            <div className="about-title-row">
              <h2>随记</h2>
              <span className="settings-status-pill is-active">v{safeVersion}</span>
            </div>
            <p className="modal-description">
              快捷呼出的本地自动保存富文本记录工具。专注流畅写作、隐私可控与长久留存。
            </p>
          </div>
        </div>

        <div className="about-highlights" aria-label="核心特性">
          <div className="about-highlight-card">
            <ShieldCheck size={16} className="about-highlight-icon" />
            <div>
              <strong>本地优先与即时保存</strong>
              <p>SQLite 索引搭配影子副本和历史版本回溯，断电与切换都不丢失记录。</p>
            </div>
          </div>
          <div className="about-highlight-card">
            <Lock size={16} className="about-highlight-icon" />
            <div>
              <strong>AES 隐私加密存储</strong>
              <p>可选隐私 PIN 锁定与全库加密，历史备份和单篇 / 批量导出均支持加密。</p>
            </div>
          </div>
          <div className="about-highlight-card">
            <Layers size={16} className="about-highlight-icon" />
            <div>
              <strong>结构化记录体验</strong>
              <p>支持多标签工作区、折叠块、表格公式与 Mermaid，以及 Markdown / HTML / PDF 导出。</p>
            </div>
          </div>
        </div>

        <div className="about-update-box">
          <div className="about-update-copy">
            <strong>版本更新</strong>
            <span>{updateStatusText}</span>
          </div>
          <div className="settings-update-actions">
            {phase === "downloaded" ? (
              <button type="button" className="primary" onClick={onInstallUpdate}>
                <RotateCcw size={14} />
                <span>立即重启安装</span>
              </button>
            ) : phase === "available" && updateState?.canAutoUpdate ? (
              <button type="button" className="primary" onClick={onDownloadUpdate}>
                <Download size={14} />
                <span>下载更新</span>
              </button>
            ) : (
              <button
                type="button"
                onClick={onCheckUpdates}
                disabled={phase === "checking" || phase === "downloading"}
              >
                <RefreshCw size={14} />
                <span>{phase === "checking" ? "检查中..." : "检查更新"}</span>
              </button>
            )}
            <button type="button" onClick={onOpenReleasePage}>
              <ExternalLink size={14} />
              <span>更新日志</span>
            </button>
          </div>
        </div>

        <p className="about-footer-meta">
          GitHub: {GITHUB_REPO_OWNER}/{GITHUB_REPO_NAME} · MIT License · Copyright © 2026 Suiji
        </p>

        <div className="modal-actions about-modal-actions">
          <div className="about-secondary-actions">
            <button
              type="button"
              onClick={() => {
                onClose();
                onOpenShortcuts();
              }}
            >
              <Keyboard size={14} />
              <span>快捷键</span>
            </button>
            <button type="button" onClick={onOpenGitHub}>
              <ExternalLink size={14} />
              <span>GitHub 主页</span>
            </button>
          </div>
          <button type="button" className="primary" onClick={onClose}>
            <X size={14} />
            <span>关闭</span>
          </button>
        </div>
      </div>
    </div>
  );
}
