import type { ReactNode } from "react";
import { ArrowLeft, ArrowRight, Download, Menu as MenuIcon, PanelRight, PanelRightClose, RotateCcw, Type } from "lucide-react";
import type { AppUpdateState } from "../../shared/update";
import type { SaveState } from "../constants";
import { keepEditorFocus } from "./common";

type TopBarProps = {
  saveState: SaveState;
  lastEditedText: string;
  updateState?: AppUpdateState | null;
  onOpenUpdate?: () => void;
  canGoBack: boolean;
  onGoBack: () => void;
  canGoForward: boolean;
  onGoForward: () => void;
  showSidebarToggle: boolean;
  onToggleSidebar: () => void;
  formatOpen: boolean;
  onToggleFormat: () => void;
  infoOpen: boolean;
  onToggleInfo: () => void;
  /** 面包屑（位置导航），占顶栏左侧原空白区 */
  children?: ReactNode;
};

const STATUS_TEXT: Record<SaveState, string> = {
  idle: "已保存",
  dirty: "有修改",
  saving: "保存中",
  saved: "已保存",
  error: "保存失败"
};

export function TopBar(props: TopBarProps) {
  const { saveState, lastEditedText, updateState, onOpenUpdate, canGoBack, onGoBack, canGoForward, onGoForward, showSidebarToggle, onToggleSidebar, formatOpen, onToggleFormat, infoOpen, onToggleInfo, children } = props;

  const showUpdatePill =
    Boolean(onOpenUpdate && updateState) &&
    (updateState?.phase === "available" || updateState?.phase === "downloading" || updateState?.phase === "downloaded");

  const updatePillText =
    updateState?.phase === "downloaded"
      ? `重启更新 v${updateState.latestVersion ?? ""}`
      : updateState?.phase === "downloading"
        ? `下载更新 ${updateState.progressPercent ?? 0}%`
        : `有新版 v${updateState?.latestVersion ?? ""}`;

  return (
    <header className="topbar">
      {showSidebarToggle ? (
        <button
          type="button"
          className="icon-button topbar-nav-toggle"
          title="展开侧栏"
          aria-label="展开侧栏"
          onClick={onToggleSidebar}
        >
          <MenuIcon size={16} />
        </button>
      ) : null}
      {canGoBack ? (
        <button
          type="button"
          className="icon-button topbar-back"
          title="返回上一文档"
          aria-label="返回上一文档"
          onClick={onGoBack}
        >
          <ArrowLeft size={16} />
        </button>
      ) : null}
      {canGoForward ? (
        <button
          type="button"
          className="icon-button topbar-back"
          title="前进到下一文档"
          aria-label="前进到下一文档"
          onClick={onGoForward}
        >
          <ArrowRight size={16} />
        </button>
      ) : null}
      {children ? <div className="topbar-breadcrumb">{children}</div> : null}
      <div className="topbar-drag-spacer" aria-hidden="true" />
      <div className="topbar-statuses">
        {showUpdatePill ? (
          <button
            type="button"
            className={updateState?.phase === "downloaded" ? "topbar-update-pill is-ready" : "topbar-update-pill"}
            title={updateState?.phase === "downloaded" ? "点击重启并安装新版本" : "点击查看应用更新"}
            onMouseDown={keepEditorFocus}
            onClick={onOpenUpdate}
          >
            {updateState?.phase === "downloaded" ? <RotateCcw size={12} /> : <Download size={12} />}
            <span>{updatePillText}</span>
          </button>
        ) : null}
        {lastEditedText ? <span className="save-status last-edited">最后编辑 {lastEditedText}</span> : null}
        <span className={`save-status ${saveState}`}>{STATUS_TEXT[saveState]}</span>
        <button
          type="button"
          className={formatOpen ? "icon-button topbar-tool-toggle is-active" : "icon-button topbar-tool-toggle"}
          title="格式面板（字体、颜色、对齐）"
          aria-label="格式面板"
          aria-pressed={formatOpen}
          onMouseDown={keepEditorFocus}
          onClick={onToggleFormat}
        >
          <Type size={16} />
        </button>
        <button
          type="button"
          className={infoOpen ? "icon-button topbar-tool-toggle is-active" : "icon-button topbar-tool-toggle"}
          title={infoOpen ? "折叠信息面板" : "展开信息面板"}
          aria-label="信息面板"
          aria-pressed={infoOpen}
          onClick={onToggleInfo}
        >
          {infoOpen ? <PanelRightClose size={16} /> : <PanelRight size={16} />}
        </button>
      </div>
    </header>
  );
}
