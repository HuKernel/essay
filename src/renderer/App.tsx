import { Suspense, lazy, useCallback, useEffect, useMemo, useRef, useState } from "react";
import { useEditor } from "@tiptap/react";
import type { JSONContent } from "@tiptap/react";
import { EditorState, TextSelection } from "@tiptap/pm/state";
import { Fragment, Slice } from "@tiptap/pm/model";
import StarterKit from "@tiptap/starter-kit";
import { HrVariantExtension } from "./editor/hr-variant";
import { PageBreakExtension } from "./editor/page-break";
import { BlockGroupExtension } from "./editor/block-group";
import { ResizableImageExtension } from "./editor/image-resize";
import { ResizableTableRow } from "./editor/table-row-resize";
import { StyledTableCell, StyledTableHeader } from "./editor/table-cell-styles";
import { EditorPlaceholder } from "./editor/placeholder";
import { TableGuardExtension } from "./editor/table-guard";
import TaskList from "@tiptap/extension-task-list";
import { TaskItemDue } from "./editor/task-item-due";
import Highlight from "@tiptap/extension-highlight";
import TextAlign from "@tiptap/extension-text-align";
import Typography from "@tiptap/extension-typography";
import { CodeBlockExtension } from "./editor/code-block";
import { coreLowlight } from "./editor/code-highlight-core";
import { BlockRefBlock, PageLinkBlock, requestOpenNote } from "./editor/craft-blocks";
import { SafeAutolink } from "./safe-link";
import { getBatchTrashTargets } from "./utils/note-selection";
import { findMatchesInDoc } from "./utils/find";
import { computeRemainingTabs, dedupeTabs, type TabCloseScope } from "./utils/tabs";
import { MathExtensions } from "./math-extension";
import { type NoteMetadataKind } from "../shared/note-metadata";
import { hasMarkdownFence, looksLikeMarkdown, markdownToDoc } from "../shared/markdown-doc";
import { SHORTCUT_HINTS } from "../shared/shortcuts";
import type {
  AppSettings,
  BackupEntry,
  BatchExportFormat,
  ExternalFileConflict,
  NoteRecord,
  NoteSummary
} from "../shared/types";
import { GITHUB_LATEST_RELEASE_URL, GITHUB_REPO_NAME, GITHUB_REPO_OWNER, type AppUpdateState } from "../shared/update";
import {
  DEFAULT_APP_SETTINGS,
  FONT_PRESETS,
  FORMAT_COLORS,
  type BlockMenuCommand,
  type ConfirmDialogState,
  type ExportFormat,
  type FindMatch,
  type FontPresetId,
  type LinkDialogState,
  type OutlineItem,
  type SaveState,
  type ViewMode
} from "./constants";
import {
  buildPlainTextBlocks,
  collectOpenTasks,
  collectPlainImageSrcsFromHtml,
  countNonWhitespaceChars,
  extractOutline,
  findScrollParent,
  getContentPlainText,
  getCurrentFontPresetId,
  isBlankNote,
  mergeNoteSummariesPreservingLoaded,
  normalizeFolderInput,
  normalizeLinkUrl,
  noteRecordFromSummary,
  parseSearchSyntax,
  parseTagsInput,
  settingsPayload,
  sortNotes,
  splitPastedMath,
  toggleTaskAtIndex,
  type OpenTask
} from "./utils/text";
import { BlockFormatExtension, getCurrentBlockFormat } from "./editor/block-format";
import {
  CollapsibleBlockExtensions,
  expandCollapsibleAncestors,
  setAllCollapsibleBlocksOpen
} from "./editor/collapsible-block";
import { collectTodayTasks, type TodayTaskItem } from "./editor/task-item-due";
import { CalloutExtension } from "./editor/callout";
import { FindHighlightExtension, clearFindHighlights, setFindHighlights } from "./editor/find-highlight";
import {
  InteractiveBlocksExtension,
  interactiveBlockPosAt,
  interactiveBlockPosFromDom,
  setInteractiveBlocks
} from "./editor/interactive-blocks";
import { NoteLinkSuggestionExtension } from "./editor/note-link-suggestion";
import { SlashMenuExtension } from "./editor/slash-menu";
import { Sidebar } from "./components/Sidebar";
import { InfoPanel } from "./components/InfoPanel";
import { WorkspaceHome } from "./components/WorkspaceHome";
import { DocumentListPage } from "./components/DocumentListPage";
import { TopBar } from "./components/TopBar";
import { UpdateBanner } from "./components/UpdateBanner";
import { FindPanel } from "./components/FindPanel";
import { FormatPanel } from "./components/FormatPanel";
import { EditorArea } from "./components/EditorArea";
import type { CommandPaletteItem } from "./components/CommandPalette";
import { TabBar } from "./components/TabBar";
import { ConfirmDialog, HistoryModal, LinkDialog, PrivacyLock, PromptDialog, BlockRefPicker } from "./components/Modals";
import { useWindowKeybindings } from "./hooks/useWindowKeybindings";
import { useSettingsAndBackup } from "./hooks/useSettingsAndBackup";

const CommandPalette = lazy(() =>
  import("./components/CommandPalette").then((module) => ({ default: module.CommandPalette }))
);
const SettingsModal = lazy(() =>
  import("./components/SettingsModal").then((module) => ({ default: module.SettingsModal }))
);
const ShortcutsModal = lazy(() =>
  import("./components/ShortcutsModal").then((module) => ({ default: module.ShortcutsModal }))
);
const AboutModal = lazy(() =>
  import("./components/AboutModal").then((module) => ({ default: module.AboutModal }))
);

type ActiveEditor = NonNullable<ReturnType<typeof useEditor>>;

const docDateFormat = new Intl.DateTimeFormat("zh-CN", {
  year: "numeric",
  month: "2-digit",
  day: "2-digit"
});

const CENTER_TITLES: Partial<Record<ViewMode, string>> = {
  active: "全部记录",
  favorites: "收藏",
  recent: "最近编辑",
  tasks: "待办",
  archive: "归档",
  trash: "回收站",
  calendar: "日历"
};

// 各视图按各自的语义时间排序：回收站按删除时间、收藏按收藏时间、归档按归档时间、最近按编辑时间
const VIEW_TIME_FIELD: Partial<Record<ViewMode, "trashedAt" | "favoriteAt" | "archivedAt" | "updatedAt">> = {
  trash: "trashedAt",
  favorites: "favoriteAt",
  archive: "archivedAt",
  recent: "updatedAt"
};

// 「最近编辑」只显示该窗口内编辑过的记录，与「全部」区分开（纯显示过滤，不删数据）
const RECENT_VIEW_WINDOW_MS = 7 * 24 * 60 * 60_000;

export default function App() {
  const [notes, setNotes] = useState<NoteRecord[]>([]);
  const [loadedNoteIds, setLoadedNoteIds] = useState<Set<string>>(() => new Set());
  const loadedNoteIdsRef = useRef<Set<string>>(new Set());
  const [activeId, setActiveId] = useState<string>("");
  const [title, setTitle] = useState("");
  const [titleEditing, setTitleEditing] = useState(false);
  const [titleDraft, setTitleDraft] = useState("");
  const [tagsDraft, setTagsDraft] = useState("");
  const [folderDraft, setFolderDraft] = useState("");
  const [query, setQuery] = useState("");
  const [selectedTag, setSelectedTag] = useState("");
  const [selectedFolder, setSelectedFolder] = useState("");
  const [viewMode, setViewMode] = useState<ViewMode>("active");
  const [saveState, setSaveState] = useState<SaveState>("idle");
  const [settings, setSettings] = useState<AppSettings | null>(null);
  const [isCompactViewport, setIsCompactViewport] = useState(() => window.innerWidth < 980);
  // 桌面(≥1280) 216px 全侧栏；平板(980-1279) 64px 图标栏；手机(<980) 隐藏浮层
  const [sidebarCollapsed, setSidebarCollapsed] = useState(() => window.innerWidth < 1280);
  const [formatPopoverOpen, setFormatPopoverOpen] = useState(false);
  const [tableBuilderOpen, setTableBuilderOpen] = useState(false);
  const [infoPanelOpen, setInfoPanelOpen] = useState(() => window.innerWidth >= 1280);
  // 中心区三态：工作空间主页 / 文档列表 / 阅读器（侧栏只负责导航）
  const [centerView, setCenterView] = useState<"home" | "list" | "reader">("reader");
  const [privacyLocked, setPrivacyLocked] = useState(false);
  const [unlockPin, setUnlockPin] = useState("");
  const [unlockError, setUnlockError] = useState("");
  const [unlockBusy, setUnlockBusy] = useState(false);
  const [findOpen, setFindOpen] = useState(false);
  const [navBackStack, setNavBackStack] = useState<Array<{ view: "home" | "list" | "reader"; noteId: string }>>([]);
  const [navForwardStack, setNavForwardStack] = useState<Array<{ view: "home" | "list" | "reader"; noteId: string }>>([]);
  const [replaceOpen, setReplaceOpen] = useState(false);
  const [findQuery, setFindQuery] = useState("");
  const [replaceValue, setReplaceValue] = useState("");
  const [findMatches, setFindMatches] = useState<FindMatch[]>([]);
  const [findIndex, setFindIndex] = useState(0);
  const [findRegex, setFindRegex] = useState(false);
  const [ftsMatchedIds, setFtsMatchedIds] = useState<string[] | null>(null);
  const [searchSnippets, setSearchSnippets] = useState<Record<string, string>>({});
  const [historyOpen, setHistoryOpen] = useState(false);
  const [historyEntries, setHistoryEntries] = useState<BackupEntry[]>([]);
  const [historyStatus, setHistoryStatus] = useState("");
  const [outlineItems, setOutlineItems] = useState<OutlineItem[]>([]);
  const [editorCharCount, setEditorCharCount] = useState(0);
  const [tableToolbarVisible, setTableToolbarVisible] = useState(false);
  const [metaEditorOpen, setMetaEditorOpen] = useState(false);
  const [linkDialog, setLinkDialog] = useState<LinkDialogState | null>(null);
  const [linkDraft, setLinkDraft] = useState("");
  const [confirmDialog, setConfirmDialog] = useState<ConfirmDialogState | null>(null);
  const [confirmBusy, setConfirmBusy] = useState(false);
  const [batchBusy, setBatchBusy] = useState(false);
  const [toast, setToast] = useState<{
    message: string;
    action?: () => void;
    actionLabel?: string;
    kind?: "save-error";
  } | null>(null);
  const [blockRefPicker, setBlockRefPicker] = useState<{ pos: number } | null>(null);
  const [backlinks, setBacklinks] = useState<Array<{ id: string; title: string; kind: "linked" | "unlinked" }>>([]);
  const [openTasks, setOpenTasks] = useState<OpenTask[]>([]);
  const [todayTasks, setTodayTasks] = useState<TodayTaskItem[]>([]);
  const [taskSyncNonce, setTaskSyncNonce] = useState(0);
  const [externalConflict, setExternalConflict] = useState<ExternalFileConflict | null>(null);
  const [imageUrlDialog, setImageUrlDialog] = useState<
    { mode: "insert"; draft: string } | { mode: "edit"; pos: number; draft: string } | null
  >(null);
  const [shortcutsOpen, setShortcutsOpen] = useState(false);
  const [aboutOpen, setAboutOpen] = useState(false);
  const [appVersion, setAppVersion] = useState("");
  const [updateState, setUpdateState] = useState<AppUpdateState | null>(null);
  const [dismissedUpdateKey, setDismissedUpdateKey] = useState<string | null>(null);
  const [manualUpdateBannerOpen, setManualUpdateBannerOpen] = useState(false);
  const [listSort, setListSort] = useState<"default" | "updated" | "created" | "title">(
    () => (window.localStorage.getItem("suiji.list-sort") as "default" | "updated" | "created" | "title" | null) ?? "default"
  );

  function changeListSort(sort: "default" | "updated" | "created" | "title") {
    setListSort(sort);
    window.localStorage.setItem("suiji.list-sort", sort);
  }

  // ---------- 多标签 ----------
  const [tabs, setTabs] = useState<string[]>([]);
  const tabsRef = useRef<string[]>([]);
  const [activeTabIndex, setActiveTabIndex] = useState(0);
  const activeTabIndexRef = useRef(0);
  const [editorReloadNonce, setEditorReloadNonce] = useState(0);

  useEffect(() => {
    tabsRef.current = tabs;
  }, [tabs]);

  useEffect(() => {
    activeTabIndexRef.current = activeTabIndex;
  }, [activeTabIndex]);

  const markNoteLoaded = useCallback((id: string) => {
    if (!id || loadedNoteIdsRef.current.has(id)) return;
    const next = new Set(loadedNoteIdsRef.current);
    next.add(id);
    loadedNoteIdsRef.current = next;
    setLoadedNoteIds(next);
  }, []);

  const updateNotesFromSummaries = useCallback(
    (summaries: NoteSummary[], invalidateIds?: ReadonlySet<string>) => {
      const merged = mergeNoteSummariesPreservingLoaded(
        notesRef.current,
        summaries,
        loadedNoteIdsRef.current,
        invalidateIds
      );
      notesRef.current = merged.notes;
      loadedNoteIdsRef.current = merged.loadedIds;
      setNotes(merged.notes);
      setLoadedNoteIds(merged.loadedIds);
      return merged.notes;
    },
    []
  );

  function pruneTabsByIds(removedIds: Iterable<string>) {
    const removed = new Set(removedIds);
    if (removed.size === 0) return;
    const next = tabsRef.current.filter((id) => !removed.has(id));
    if (next.length === tabsRef.current.length) return;
    const nextIdx = Math.max(0, Math.min(activeTabIndexRef.current, Math.max(next.length - 1, 0)));
    tabsRef.current = next;
    activeTabIndexRef.current = nextIdx;
    setTabs(next);
    setActiveTabIndex(nextIdx);
  }

  // 笔记加载后恢复上次会话的标签（无效 id 过滤）
  useEffect(() => {
    if (tabs.length > 0 || notes.length === 0) return;
    const current = activeIdRef.current;
    let saved: string[];
    try {
      const raw = window.localStorage.getItem("suiji.tabs");
      saved = Array.isArray(JSON.parse(raw ?? "[]")) ? (JSON.parse(raw ?? "[]") as string[]) : [];
    } catch {
      saved = [];
    }
    const valid = saved.filter((id) => notes.some((note) => note.id === id));
    const base = valid.length > 0 ? valid : current ? [current] : [];
    const finalTabs = dedupeTabs(current && !base.includes(current) ? [...base, current] : base);
    if (finalTabs.length > 0) {
      const nextIdx = Math.max(0, finalTabs.indexOf(current ?? finalTabs[0]));
      tabsRef.current = finalTabs;
      activeTabIndexRef.current = nextIdx;
      setTabs(finalTabs);
      setActiveTabIndex(nextIdx);
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [notes.length]);

  // 当前标签跟随 activeId：若已存在于其他标签直接切过去，否则更新当前标签槽位，绝不产生重复标签
  useEffect(() => {
    if (!activeId || tabs.length === 0) return;
    const existingIndex = tabs.indexOf(activeId);
    if (existingIndex >= 0) {
      if (activeTabIndex !== existingIndex) setActiveTabIndex(existingIndex);
      return;
    }
    setTabs((current) => dedupeTabs(current.map((id, index) => (index === activeTabIndex ? activeId : id))));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [activeId]);

  useEffect(() => {
    if (tabs.length > 0) window.localStorage.setItem("suiji.tabs", JSON.stringify(tabs));
  }, [tabs]);

  function selectTab(index: number) {
    const noteId = tabsRef.current[index];
    if (!noteId) return;
    activeTabIndexRef.current = index;
    setActiveTabIndex(index);
    setCenterView("reader");
    void handleSelectNote(noteId);
  }

  function openInNewTab(noteId: string, options?: { skipSave?: boolean }) {
    const currentTabs = tabsRef.current;
    const existing = currentTabs.indexOf(noteId);
    if (existing >= 0) {
      selectTab(existing);
      return;
    }
    const base =
      currentTabs.length === 0 && activeIdRef.current && activeIdRef.current !== noteId
        ? [activeIdRef.current]
        : [...currentTabs];
    const insertAt = currentTabs.length === 0 ? base.length : Math.min(activeTabIndexRef.current + 1, base.length);
    base.splice(insertAt, 0, noteId);
    const nextTabs = dedupeTabs(base);
    const nextIndex = Math.max(0, nextTabs.indexOf(noteId));
    tabsRef.current = nextTabs;
    activeTabIndexRef.current = nextIndex;
    setTabs(nextTabs);
    setActiveTabIndex(nextIndex);
    setCenterView("reader");
    if (options?.skipSave) {
      setActiveId(noteId);
      if (isCompactViewport) setSidebarCollapsed(true);
      focusEditorSoon();
    } else {
      void handleSelectNote(noteId);
    }
  }

  async function closeTabsWithScope(targetIndex: number, scope: TabCloseScope) {
    const initialPlan = computeRemainingTabs(tabsRef.current, activeTabIndexRef.current, targetIndex, scope);
    if (initialPlan.closedIds.length === 0) return;

    let savedActive: NoteRecord | null | undefined;
    if (initialPlan.activeTabClosed) {
      savedActive = await saveActive({ skipClean: true });
      if (savedActive === null) return;
    }

    const latestTabs = tabsRef.current;
    const safeTarget = Math.max(0, Math.min(targetIndex, Math.max(latestTabs.length - 1, 0)));
    const plan = computeRemainingTabs(latestTabs, activeTabIndexRef.current, safeTarget, scope);
    if (plan.closedIds.length === 0) return;

    const closedSet = new Set(plan.closedIds);
    const blankIdsToDiscard = plan.closedIds.filter((id) => {
      if (savedActive && savedActive.id === id) return isBlankNote(savedActive);
      if (!loadedNoteIdsRef.current.has(id)) return false;
      const found = notesRef.current.find((note) => note.id === id);
      return found ? isBlankNote(found) : false;
    });

    tabsRef.current = plan.nextTabs;
    activeTabIndexRef.current = plan.nextActiveIndex;
    setTabs(plan.nextTabs);
    setActiveTabIndex(plan.nextActiveIndex);

    if (blankIdsToDiscard.length > 0) {
      const discardSet = new Set(blankIdsToDiscard);
      notesRef.current = notesRef.current.filter((note) => !discardSet.has(note.id));
      setNotes((current) => current.filter((note) => !discardSet.has(note.id)));
      const nextLoaded = new Set(loadedNoteIdsRef.current);
      for (const blankId of blankIdsToDiscard) {
        nextLoaded.delete(blankId);
        void window.suiji.purgeNote(blankId);
      }
      loadedNoteIdsRef.current = nextLoaded;
      setLoadedNoteIds(nextLoaded);
    }

    if (plan.activeTabClosed || (activeIdRef.current && closedSet.has(activeIdRef.current))) {
      const fallbackId = plan.nextTabs[plan.nextActiveIndex];
      if (fallbackId) {
        setActiveId(fallbackId);
        setCenterView("reader");
        focusEditorSoon();
      }
    }
  }

  async function openNewTab() {
    if ((await saveActive({ skipClean: true })) === null) return;
    const created = await window.suiji.createNote();
    const note = selectedFolder ? await window.suiji.saveNote({ ...created, folder: selectedFolder }) : created;
    notesRef.current = sortNotes([note, ...notesRef.current]);
    setNotes(notesRef.current);
    markNoteLoaded(note.id);
    setViewMode("active");
    openInNewTab(note.id, { skipSave: true });
  }

  const handleSelectTab = useCallback((index: number) => {
    selectTabRef.current(index);
  }, []);
  const handleCloseTabOne = useCallback((index: number) => {
    void closeTabsWithScopeRef.current(index, "one");
  }, []);
  const handleCloseTabOthers = useCallback((index: number) => {
    void closeTabsWithScopeRef.current(index, "others");
  }, []);
  const handleCloseTabLeft = useCallback((index: number) => {
    void closeTabsWithScopeRef.current(index, "left");
  }, []);
  const handleCloseTabRight = useCallback((index: number) => {
    void closeTabsWithScopeRef.current(index, "right");
  }, []);
  const handleOpenNewTab = useCallback(() => {
    void openNewTabRef.current();
  }, []);
  const handleOpenNoteReader = useCallback((id: string) => {
    openNoteInReaderRef.current(id);
  }, []);
  const handleWorkspaceOpenAll = useCallback(() => {
    setViewMode("active");
    setCenterView("list");
  }, []);
  const handleWorkspaceOpenTag = useCallback((tag: string) => {
    setSelectedTag(tag);
    setViewMode("active");
    setCenterView("list");
  }, []);

  const [palette, setPalette] = useState<"all" | "notes" | null>(null);
  const [focusMode, setFocusMode] = useState(false);
  const preFocusStateRef = useRef<{ sidebarCollapsed: boolean; infoPanelOpen: boolean } | null>(null);

  // 专注模式进入/退出时同步侧栏与信息面板（记住进入前状态，退出还原）
  useEffect(() => {
    if (focusMode) {
      preFocusStateRef.current = { sidebarCollapsed, infoPanelOpen };
      setSidebarCollapsed(true);
      setInfoPanelOpen(false);
      setFormatPopoverOpen(false);
    } else if (preFocusStateRef.current) {
      setSidebarCollapsed(preFocusStateRef.current.sidebarCollapsed);
      setInfoPanelOpen(preFocusStateRef.current.infoPanelOpen);
      preFocusStateRef.current = null;
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [focusMode]);

  function toggleFocusMode() {
    setFocusMode((current) => !current);
  }
  const [tagRename, setTagRename] = useState<{ from: string; draft: string } | null>(null);
  const imageInputRef = useRef<HTMLInputElement | null>(null);
  const replaceImagePosRef = useRef<number | null>(null);
  const coverInputRef = useRef<HTMLInputElement | null>(null);
  const linkInputRef = useRef<HTMLInputElement | null>(null);
  const findInputRef = useRef<HTMLInputElement | null>(null);
  const customColorInputRef = useRef<HTMLInputElement | null>(null);
  const editorWrapRef = useRef<HTMLDivElement | null>(null);
  const hoverPosRef = useRef(-1);
  const anchorPosRef = useRef(-1);
  const outlineTimerRef = useRef<number | null>(null);
  const settingsRef = useRef<AppSettings | null>(null);
  const saveActiveRef = useRef<(options?: { skipClean?: boolean }) => Promise<unknown>>(async () => undefined);
  const editorUiSigRef = useRef("");
  const [, setEditorUiTick] = useState(0);
  const activeIdRef = useRef("");
  const notesRef = useRef<NoteRecord[]>([]);
  const activeNoteTrashedRef = useRef(false);
  const loadedEditorDocKeyRef = useRef("");
  const slashCommandsRef = useRef<BlockMenuCommand[]>([]);
  const revisionRef = useRef(0);
  const saveStateRef = useRef<SaveState>("idle");
  const saveQueueRef = useRef<Promise<void>>(Promise.resolve());
  const toastTimerRef = useRef<number | null>(null);
  const selectNoteRef = useRef<(id: string) => void>(() => {});
  const openNoteInReaderRef = useRef<(id: string) => void>(() => {});
  const selectTabRef = useRef<(index: number) => void>(() => {});
  const closeTabsWithScopeRef = useRef<(targetIndex: number, scope: TabCloseScope) => Promise<void>>(async () => {});
  const openNewTabRef = useRef<() => Promise<void>>(async () => {});
  const insertImageRef = useRef<(files: File | File[] | undefined, atPos?: number) => Promise<void>>(async () => {});
  const handleOpenHistoryRef = useRef<() => Promise<void>>(async () => {});
  const handleExportRef = useRef<(format: ExportFormat) => Promise<void>>(async () => {});
  const handleBatchExportRef = useRef<(format: BatchExportFormat) => Promise<void>>(async () => {});
  const pendingBlockScrollRef = useRef<{ text: string } | null>(null);

  const {
    settingsOpen,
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
  } = useSettingsAndBackup({
    settings,
    setSettings,
    settingsRef,
    saveActive: (options) => saveActiveRef.current(options),
    reloadNotes,
    reloadNotesAfterExternalImport,
    onImportedMarkdownNotes: (summaries, importedId) => {
      updateNotesFromSummaries(summaries, new Set([importedId]));
      setActiveId(importedId);
      setEditorReloadNonce((nonce) => nonce + 1);
      setViewMode("active");
    },
    onDataFolderLocked: () => {
      loadedNoteIdsRef.current = new Set();
      setLoadedNoteIds(new Set());
      setNotes([]);
      setActiveId("");
      setPrivacyLocked(true);
      setViewMode("active");
      setSelectedFolder("");
      setSelectedTag("");
    },
    onDataFolderUnlocked: (createdFirst) => {
      if (createdFirst) {
        const nextLoaded = new Set([createdFirst.id]);
        loadedNoteIdsRef.current = nextLoaded;
        setLoadedNoteIds(nextLoaded);
        setNotes([createdFirst]);
        setActiveId(createdFirst.id);
      }
      setViewMode("active");
      setSelectedFolder("");
      setSelectedTag("");
    },
    onRequireUnlock: () => setPrivacyLocked(true)
  });

  const notesById = useMemo(() => new Map(notes.map((note) => [note.id, note])), [notes]);
  const activeNote = activeId ? notesById.get(activeId) ?? null : null;
  const activeContentLoaded = Boolean(activeNote && loadedNoteIds.has(activeNote.id));
  const activeTabDirty = saveState === "dirty";
  const tabItemsKey = useMemo(
    () =>
      JSON.stringify(
        tabs.map((noteId) => {
          const note = notesById.get(noteId);
          return [noteId, note?.title ?? "", noteId === activeId && activeTabDirty];
        })
      ),
    [activeId, activeTabDirty, notesById, tabs]
  );
  const tabItems = useMemo(
    () =>
      (JSON.parse(tabItemsKey) as Array<[string, string, boolean]>).map(([noteId, noteTitle, dirty]) => ({
        noteId,
        title: noteTitle,
        dirty
      })),
    [tabItemsKey]
  );

  const markDirty = useCallback(() => {
    revisionRef.current += 1;
    setSaveState("dirty");
  }, []);

  /** 在当前文档中按文字快照定位引用块：选中、滚动到可视区并闪烁高亮 */
  function scrollToBlockInEditor(text: string): boolean {
    if (!editor || !text.trim()) return false;
    const target = text.trim();
    let found = -1;
    editor.state.doc.descendants((node, pos) => {
      if (found >= 0) return false;
      if ((node.type.name === "paragraph" || node.type.name === "heading") && node.isTextblock) {
        const blockText = node.textContent.trim();
        if (blockText && (blockText.includes(target) || target.includes(blockText))) found = pos;
      }
      return true;
    });
    if (found < 0) return false;
    editor.view.dispatch(editor.state.tr.setSelection(TextSelection.near(editor.state.doc.resolve(found + 1))));
    const dom = editor.view.nodeDOM(found);
    if (dom instanceof HTMLElement) {
      // scrollIntoView 只做最少滚动（块会贴在视口底部），这里手动让目标块对齐到编辑区顶部附近
      const scroller = findScrollParent(dom);
      if (scroller) {
        const domRect = dom.getBoundingClientRect();
        const scRect = scroller.getBoundingClientRect();
        scroller.scrollTop += domRect.top - scRect.top - 24;
      }
      dom.classList.add("block-target-flash");
      window.setTimeout(() => dom.classList.remove("block-target-flash"), 1800);
    }
    return true;
  }

  const editor = useEditor({
    extensions: [
      StarterKit.configure({
        link: { autolink: true, openOnClick: false },
        underline: {},
        heading: { levels: [1, 2, 3] },
        // 代码块交给 CodeBlockLowlight 以获得语法高亮
        codeBlock: false,
        // 分隔线换成带样式变体的扩展
        horizontalRule: false,
        trailingNode: false
      }),
      HrVariantExtension,
      PageBreakExtension,
      BlockGroupExtension,
      CodeBlockExtension.configure({ lowlight: coreLowlight, defaultLanguage: null }),
      BlockFormatExtension,
      InteractiveBlocksExtension,
      FindHighlightExtension,
      ...CollapsibleBlockExtensions,
      CalloutExtension,
      ...MathExtensions,
      SafeAutolink,
      ResizableImageExtension.configure({
        inline: false,
        allowBase64: true
      }),
      TableGuardExtension.configure({
        resizable: true,
        handleWidth: 6,
        cellMinWidth: 60
      }),
      ResizableTableRow,
      StyledTableHeader,
      StyledTableCell,
      PageLinkBlock,
      BlockRefBlock,
      TextAlign.configure({
        types: ["heading", "paragraph"]
      }),
      EditorPlaceholder,
      TaskList,
      TaskItemDue.configure({
        nested: true
      }),
      Highlight,
      Typography,
      NoteLinkSuggestionExtension.configure({
        getNotes: () => notesRef.current.filter((note) => !note.trashedAt)
      }),
      SlashMenuExtension.configure({
        getCommands: () => slashCommandsRef.current
      })
    ],
    content: { type: "doc", content: [{ type: "paragraph" }] },
    editable: true,
    autofocus: false,
    // 关闭 tiptap 默认的"每次 transaction 重渲染"：拖选时每秒几十个 transaction
    // 会导致整个 App 重渲染、选区闪烁。UI 状态改为按签名变化才刷新（见 refreshEditorUi）
    shouldRerenderOnTransaction: false,
    editorProps: {
      attributes: {
        class: "editor-surface",
        spellcheck: "false"
      },
      handleClick: (_view, _pos, event) => {
        const target = event.target instanceof HTMLElement ? event.target : null;
        const href = (target?.closest("a[href]") as HTMLAnchorElement | null)?.getAttribute("href") ?? "";
        if (!href) return false;
        event.preventDefault();
        // 笔记互链：suiji-note://<id> 直接在应用内跳转
        if (href.startsWith("suiji-note://")) {
          const id = decodeURIComponent(href.slice("suiji-note://".length));
          if (notesRef.current.some((note) => note.id === id)) selectNoteRef.current(id);
          return true;
        }
        void window.suiji.openExternalLink(href);
        return true;
      },
      handlePaste: (view, event) => {
        const clipboardData = event.clipboardData;
        if (!clipboardData) return false;
        // 图片文件优先走落盘通道，必须在 tiptap 默认 HTML 解析之前拦截，
        // 否则 Chromium 会把剪贴板图片以 data: URI 内联进文档
        const imageFiles = Array.from(clipboardData.files).filter((item) => item.type.startsWith("image/"));
        if (imageFiles.length > 0) {
          event.preventDefault();
          void insertImageRef.current(imageFiles);
          return true;
        }
        const text = clipboardData.getData("text/plain") ?? "";
        const html = clipboardData.getData("text/html") ?? "";
        // Markdown 源码粘贴（以 ``` 围栏判定）：走 markdown 解析，代码块等结构不再丢失
        if (text && hasMarkdownFence(text)) {
          event.preventDefault();
          const doc = markdownToDoc(text);
          const mdNodes = (doc.content ?? []).map((block) => view.state.schema.nodeFromJSON(block));
          view.dispatch(view.state.tr.replaceSelection(new Slice(Fragment.from(mdNodes), 0, 0)).scrollIntoView());
          return true;
        }
        // 网页复制的纯图片剪贴板常带 <p>/<br> 空壳包裹，默认解析会在光标前残留空行把图挤到下一行
        const plainImageSrcs = collectPlainImageSrcsFromHtml(html);
        if (plainImageSrcs.length) {
          event.preventDefault();
          void (async () => {
            for (const rawSrc of plainImageSrcs) {
              let src = rawSrc;
              if (rawSrc.startsWith("data:image/")) {
                const match = rawSrc.match(/^data:image\/([a-z0-9.+-]+)(?:;[^,]*)?,/i);
                const ext = (match?.[1] || "png").toLowerCase().replace("jpeg", "jpg").replace("svg+xml", "svg");
                try {
                  const data = await (await fetch(rawSrc)).arrayBuffer();
                  src = await window.suiji.saveImageAsset({ data, ext });
                } catch {
                  src = rawSrc;
                }
              }
              if (!view.isDestroyed) {
                view.dispatch(
                  view.state.tr.replaceSelectionWith(view.state.schema.nodes.image.create({ src })).scrollIntoView()
                );
              }
            }
          })();
          return true;
        }
        const segments = splitPastedMath(text);
        if (segments) {
          event.preventDefault();
          const segNodes = segments.map((segment) => view.state.schema.nodeFromJSON(segment));
          view.dispatch(view.state.tr.replaceSelection(new Slice(Fragment.from(segNodes), 0, 0)).scrollIntoView());
          return true;
        }
        // 剪贴板不是富文本(PDF、纯文本源、IDE 高亮壳):span/font 只是 IDE 粘贴板的着色标签不算富文本,
        // 真富文本(标题/加粗/链接/表格/图片)交给默认解析,保留原格式与图片
        const isRichHtml =
          /<\/?(?:h[1-6]|ul|ol|li|table|tr|td|th|b|strong|i|em|u|a\b|img|blockquote)\b/i.test(html);
        if (text && !isRichHtml) {
          // Markdown 源码特征(##+ 标题/列表/加粗/链接):解析为对应富文本结构
          if (looksLikeMarkdown(text)) {
            event.preventDefault();
            const doc = markdownToDoc(text);
            const mdNodes = (doc.content ?? []).map((block) => view.state.schema.nodeFromJSON(block));
            view.dispatch(view.state.tr.replaceSelection(new Slice(Fragment.from(mdNodes), 0, 0)).scrollIntoView());
            return true;
          }
          // 逐行成块,保留源文本的行结构
          const blocks = buildPlainTextBlocks(text);
          if (blocks.length) {
            event.preventDefault();
            const blockNodes = blocks.map((block) => view.state.schema.nodeFromJSON(block));
            view.dispatch(view.state.tr.replaceSelection(new Slice(Fragment.from(blockNodes), 1, 1)).scrollIntoView());
            return true;
          }
        }
        return false;
      },
      handleDrop: (view, event) => {
        const dataTransfer = event.dataTransfer;
        if (!dataTransfer) return false;
        const imageFiles = Array.from(dataTransfer.files).filter((item) => item.type.startsWith("image/"));
        if (imageFiles.length === 0) return false;
        event.preventDefault();
        const pos = view.posAtCoords({ left: event.clientX, top: event.clientY });
        void insertImageRef.current(imageFiles, pos?.pos);
        return true;
      }
    },
    onTransaction: ({ editor: instance, transaction }) => {
      // Hover / 查找高亮等纯装饰 Meta 事务不改变正文与选区格式，跳过 23 项 isActive 检查
      if (!transaction.docChanged && !transaction.selectionSet && !transaction.storedMarksSet) {
        return;
      }
      refreshEditorUi(instance);
    },
    onSelectionUpdate: ({ editor: instance }) => {
      setTableToolbarVisible(instance.isActive("table") && !activeNoteTrashedRef.current);
      window.requestAnimationFrame(() => syncCurrentEditorBlock(instance));
    },
    onUpdate: ({ editor: instance, transaction }) => {
      if (transaction.getMeta("suijiHighlightRefresh")) return;
      markDirty();
      setTableToolbarVisible(instance.isActive("table") && !activeNoteTrashedRef.current);
      if (outlineTimerRef.current) window.clearTimeout(outlineTimerRef.current);
      outlineTimerRef.current = window.setTimeout(() => {
        if (instance.isDestroyed) return;
        const content = instance.getJSON();
        setEditorCharCount(countNonWhitespaceChars(getContentPlainText(content)));
        setOutlineItems(extractOutline(instance));
        outlineTimerRef.current = null;
      }, 500);
      window.requestAnimationFrame(() => syncCurrentEditorBlock(instance));
    }
  }, []);

  const currentBlockFormat = getCurrentBlockFormat(editor);
  const currentFontPresetId = getCurrentFontPresetId(settings?.fontFamily);
  const currentColorValue =
    currentBlockFormat.customColor ||
    FORMAT_COLORS.find((color) => color.id === currentBlockFormat.colorToken)?.swatch ||
    "#316ee8";

  function syncCurrentEditorBlock(targetEditor: ActiveEditor | null = editor) {
    if (!targetEditor || targetEditor.isDestroyed) return;
    const next = interactiveBlockPosAt(targetEditor.state, targetEditor.state.selection.from);
    if (anchorPosRef.current === next) return;
    anchorPosRef.current = next;
    setInteractiveBlocks(targetEditor, hoverPosRef.current, next);
  }

  function updateHoveredEditorBlock(target: EventTarget | null) {
    if (!editor) return;
    const excluded =
      target instanceof HTMLElement &&
      target.closest(
        ".block-insert-anchor, .block-insert-menu, .table-toolbar, .code-block-header, .code-block-language-menu, .code-block-collapsed-hint, .collapsible-block-chrome, .collapsible-block-menu-wrap"
      );
    const next = excluded ? -1 : interactiveBlockPosFromDom(editor.view, target instanceof globalThis.Node ? target : null);
    if (hoverPosRef.current === next) return;
    hoverPosRef.current = next;
    setInteractiveBlocks(editor, next, anchorPosRef.current);
  }

  // 汇总会影响 UI（格式按钮高亮、块格式面板）的编辑器状态签名，变化才触发重渲染
  function refreshEditorUi(instance: ActiveEditor) {
    const format = getCurrentBlockFormat(instance);
    const signature = [
      instance.isActive("bold"),
      instance.isActive("italic"),
      instance.isActive("underline"),
      instance.isActive("strike"),
      instance.isActive("highlight"),
      instance.isActive("link"),
      instance.isActive("bulletList"),
      instance.isActive("orderedList"),
      instance.isActive("taskList"),
      instance.isActive("codeBlock"),
      instance.isActive("collapsibleBlock"),
      instance.isActive({ textAlign: "left" }),
      instance.isActive({ textAlign: "center" }),
      instance.isActive({ textAlign: "right" }),
      instance.isActive("heading", { level: 1 }),
      instance.isActive("heading", { level: 2 }),
      instance.isActive("heading", { level: 3 }),
      instance.isActive("paragraph"),
      format.textRole,
      format.focusMode,
      format.cardMode,
      format.colorToken,
      format.customColor
    ].join("|");
    if (signature !== editorUiSigRef.current) {
      editorUiSigRef.current = signature;
      setEditorUiTick((tick) => tick + 1);
    }
  }

  function applyBlockFormat(attributes: Partial<ReturnType<typeof getCurrentBlockFormat>>) {
    if (!editor || activeNote?.trashedAt) return;
    editor.chain().focus().run();
    editor.commands.updateAttributes("paragraph", attributes);
    editor.commands.updateAttributes("heading", attributes);
  }

  function setTextPreset(preset: "heading-1" | "heading-2" | "heading-3" | "body" | "caption") {
    if (!editor || activeNote?.trashedAt) return;
    if (preset === "heading-1") {
      editor.chain().focus().setHeading({ level: 1 }).run();
      applyBlockFormat({ textRole: "body" });
      return;
    }
    if (preset === "heading-2") {
      editor.chain().focus().setHeading({ level: 2 }).run();
      applyBlockFormat({ textRole: "body" });
      return;
    }
    if (preset === "heading-3") {
      editor.chain().focus().setHeading({ level: 3 }).run();
      applyBlockFormat({ textRole: "body" });
      return;
    }
    editor.chain().focus().setParagraph().run();
    applyBlockFormat({ textRole: preset === "caption" ? "caption" : "body" });
  }

  async function applyFontPreset(presetId: FontPresetId) {
    const preset = FONT_PRESETS.find((item) => item.id === presetId);
    if (!preset) return;
    if (settingsOpen) {
      setSettings((current) => (current ? { ...current, fontFamily: preset.family } : current));
      return;
    }
    // 只提交字体设置：不带热键/隐私 PIN 草稿，避免把设置弹窗里未保存的内容一并落盘
    const base = settings ?? DEFAULT_APP_SETTINGS;
    try {
      const next = await window.suiji.updateSettings(
        settingsPayload({ ...base, fontFamily: preset.family }, base.hotkey)
      );
      setSettings(next);
      setHotkeyDraft(next.hotkey);
    } catch (error) {
      setDataActionStatus(error instanceof Error ? error.message : "保存字体设置失败");
    }
  }

  function handleCustomColorChange(event: React.ChangeEvent<HTMLInputElement>) {
    applyBlockFormat({ colorToken: "default", customColor: event.target.value });
  }

  function insertCollapsibleBlock() {
    if (!editor || activeNote?.trashedAt) return;
    editor.chain().focus().insertCollapsibleBlock().run();
  }

  function focusEditorEnd() {
    if (!editor) return;
    const last = editor.state.doc.lastChild;
    if (last?.type.name === "collapsibleBlock" && last.attrs.open === false && !activeNote?.trashedAt) {
      const endPos = editor.state.doc.content.size;
      editor.chain().focus().insertContentAt(endPos, { type: "paragraph" }).setTextSelection(endPos + 1).run();
      return;
    }
    editor.commands.focus("end");
  }

  function insertMathBlock() {
    if (!editor || activeNote?.trashedAt) return;
    const { from, to } = editor.state.selection;
    const selectedLatex = editor.state.doc.textBetween(from, to, "\n").trim();
    editor
      .chain()
      .focus()
      .deleteSelection()
      .insertContent({ type: "mathBlock", attrs: { latex: selectedLatex, editOnCreate: true } })
      .run();
  }

  const loadNotes = useCallback(async () => {
    const loadedSettings = await window.suiji.getSettings();
    setSettings(loadedSettings);
    setHotkeyDraft(loadedSettings.hotkey);
    setQuickNewHotkeyDraft(loadedSettings.quickNewHotkey);
    if (loadedSettings.storageEncrypted && !loadedSettings.storageUnlocked) {
      loadedNoteIdsRef.current = new Set();
      setLoadedNoteIds(new Set());
      setNotes([]);
      setActiveId("");
      setPrivacyLocked(true);
      return;
    }

    const summaries = await window.suiji.listNoteSummaries();
    let nextNotes = summaries.map(noteRecordFromSummary);
    let nextLoadedIds = new Set<string>();
    if (nextNotes.length === 0) {
      const created = await window.suiji.createNote();
      nextNotes = [created];
      nextLoadedIds = new Set([created.id]);
    }
    notesRef.current = nextNotes;
    loadedNoteIdsRef.current = nextLoadedIds;
    setNotes(nextNotes);
    setLoadedNoteIds(nextLoadedIds);
    setActiveId((current) => current || nextNotes[0]?.id || "");
    setPrivacyLocked(false);
  }, [setHotkeyDraft, setQuickNewHotkeyDraft]);

  useEffect(() => {
    void loadNotes();
  }, [loadNotes]);

  useEffect(() => {
    return () => {
      if (outlineTimerRef.current) window.clearTimeout(outlineTimerRef.current);
    };
  }, []);

  useEffect(() => {
    function syncResponsiveLayout() {
      const compact = window.innerWidth < 980;
      setIsCompactViewport(compact);
      if (window.innerWidth < 1280) {
        setSidebarCollapsed(true);
      }
    }

    window.addEventListener("resize", syncResponsiveLayout);
    return () => window.removeEventListener("resize", syncResponsiveLayout);
  }, []);

  useEffect(() => {
    activeIdRef.current = activeId;
  }, [activeId]);

  useEffect(() => {
    notesRef.current = notes;
  }, [notes]);

  useEffect(() => {
    loadedNoteIdsRef.current = loadedNoteIds;
  }, [loadedNoteIds]);

  useEffect(() => {
    if (!activeId || loadedNoteIds.has(activeId)) return;
    let canceled = false;
    void window.suiji.readNote(activeId).then(
      (note) => {
        if (canceled) return;
        setNotes((current) =>
          current.some((item) => item.id === note.id)
            ? current.map((item) => (item.id === note.id ? note : item))
            : current
        );
        markNoteLoaded(note.id);
      },
      () => {
        if (canceled) return;
        setNotes((current) => current.filter((item) => item.id !== activeId));
        const next = new Set(loadedNoteIdsRef.current);
        next.delete(activeId);
        loadedNoteIdsRef.current = next;
        setLoadedNoteIds(next);
      }
    );
    return () => {
      canceled = true;
    };
  }, [activeId, loadedNoteIds, markNoteLoaded]);

  // 离开一条笔记后（切换/新建/恢复会话等任何改变当前笔记的入口）：
  // 若它自始至终没有任何内容且未作为多标签页保留，直接物理清除
  const prevActiveIdRef = useRef("");
  useEffect(() => {
    const prevId = prevActiveIdRef.current;
    prevActiveIdRef.current = activeId;
    if (!prevId || prevId === activeId) return;
    if (tabsRef.current.length > 1 && tabsRef.current.includes(prevId)) return;
    const prev = notesRef.current.find((note) => note.id === prevId);
    if (!prev || !loadedNoteIdsRef.current.has(prevId) || !isBlankNote(prev)) return;
    void window.suiji.purgeNote(prevId).then(() => {
      setNotes((current) => current.filter((note) => note.id !== prevId));
      const next = new Set(loadedNoteIdsRef.current);
      next.delete(prevId);
      loadedNoteIdsRef.current = next;
      setLoadedNoteIds(next);
    });
  }, [activeId]);

  useEffect(() => {
    saveStateRef.current = saveState;
  }, [saveState]);

  useEffect(() => {
    settingsRef.current = settings;
  }, [settings]);

  useEffect(() => {
    if (!linkDialog) return;
    window.setTimeout(() => {
      linkInputRef.current?.focus();
      linkInputRef.current?.select();
    }, 0);
  }, [linkDialog]);

  useEffect(() => {
    if (!editor) return;
    window.requestAnimationFrame(() => syncCurrentEditorBlock(editor));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [activeNote?.id, editor]);

  useEffect(() => {
    if (!editor) return;
    if (!activeNote || !loadedNoteIds.has(activeNote.id)) {
      loadedEditorDocKeyRef.current = "";
      return;
    }
    const docKey = `${activeNote.id}:${editorReloadNonce}`;
    if (loadedEditorDocKeyRef.current === docKey) return;
    loadedEditorDocKeyRef.current = docKey;

    if (outlineTimerRef.current) {
      window.clearTimeout(outlineTimerRef.current);
      outlineTimerRef.current = null;
    }

    let nextDoc;
    try {
      nextDoc = editor.schema.nodeFromJSON(activeNote.content ?? { type: "doc", content: [{ type: "paragraph" }] });
    } catch {
      nextDoc = editor.schema.nodeFromJSON({ type: "doc", content: [{ type: "paragraph" }] });
    }
    hoverPosRef.current = -1;
    anchorPosRef.current = -1;
    const nextState = EditorState.create({
      schema: editor.state.schema,
      doc: nextDoc,
      plugins: editor.state.plugins
    });
    editor.view.updateState(nextState);
    editor.setEditable(!activeNote.trashedAt, false);
    activeNoteTrashedRef.current = Boolean(activeNote.trashedAt);

    setTitle(activeNote.title);
    setTitleEditing(false);
    setTagsDraft(activeNote.tags.join(", "));
    setFolderDraft(activeNote.folder);
    setMetaEditorOpen(false);
    setFindMatches([]);
    setFindIndex(0);
    setLinkDialog(null);
    clearFindHighlights(editor);
    setEditorCharCount(countNonWhitespaceChars(getContentPlainText(activeNote.content)));
    setOutlineItems(extractOutline(editor));
    setTableToolbarVisible(editor.isActive("table") && !activeNote.trashedAt);
    refreshEditorUi(editor);
    window.requestAnimationFrame(() => syncCurrentEditorBlock(editor));
    const pendingBlock = pendingBlockScrollRef.current;
    pendingBlockScrollRef.current = null;
    let located = false;
    if (pendingBlock) {
      try {
        located = scrollToBlockInEditor(pendingBlock.text);
      } catch (error) {
        console.error("[blockref] 定位失败:", error);
      }
    }
    // 定位成功时不能再 focus 到文末，否则会把视口又滚回底部
    if (!located) {
      const instance = editor;
      window.setTimeout(() => {
        if (!instance.isDestroyed) instance.commands.focus("end");
      }, 0);
    }
    revisionRef.current = 0;
    setSaveState("saved");
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [activeContentLoaded, activeNote?.id, editor, editorReloadNonce]);

  useEffect(() => {
    activeNoteTrashedRef.current = Boolean(activeNote?.trashedAt);
    if (!editor) return;
    editor.setEditable(!activeNote?.trashedAt, false);
    setTableToolbarVisible(editor.isActive("table") && !activeNote?.trashedAt);
  }, [activeNote?.trashedAt, editor]);

  // 关键词/模式变化：重算匹配并自动定位到第一个
  useEffect(() => {
    if (!findOpen) return;
    const matches = findText();
    if (matches.length > 0) selectFindMatch(matches, 0);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [findQuery, findOpen, findRegex]);

  // 文档变化：只刷新匹配位置，不移动选区（避免抢走用户正在输入的光标）
  useEffect(() => {
    if (!findOpen) return;
    findText();
  }, [editor?.state.doc]);

  // 同步全部匹配的高亮装饰
  useEffect(() => {
    if (!editor) return;
    if (findOpen && findQuery) {
      setFindHighlights(editor, findMatches, findIndex);
    } else {
      clearFindHighlights(editor);
    }
  }, [editor, findMatches, findIndex, findOpen, findQuery]);

  const handleCreateRef = useRef(handleCreate);
  useEffect(() => {
    handleCreateRef.current = handleCreate;
  });

  useEffect(() => {
    return window.suiji.onNewNote(() => {
      void handleCreateRef.current();
    });
  }, []);

  useEffect(() => {
    const dispose = window.suiji.onNotesReload((id) => {
      void (async () => {
        const summaries = await window.suiji.listNoteSummaries();
        const loaded = updateNotesFromSummaries(summaries, id ? new Set([id]) : undefined);
        if (id) {
          // 同一条笔记重新加载时 id 不变，显式触发编辑器内容刷新
          setEditorReloadNonce((nonce) => nonce + 1);
          setActiveId(id);
          return;
        }
        // 外部变更（如恢复备份）后当前笔记可能已不存在，回退到第一篇
        setActiveId((current) => {
          if (loaded.some((note) => note.id === current)) return current;
          return loaded[0]?.id || "";
        });
      })();
    });
    return dispose;
  }, [updateNotesFromSummaries]);

  // 应用内更新状态订阅（GitHub Releases 发现新版 / 下载进度 / 就绪提示）
  useEffect(() => {
    let active = true;
    void window.suiji.getAppVersion?.()
      .then((ver) => {
        if (active && ver) setAppVersion(ver);
      })
      .catch(() => undefined);
    void window.suiji.getUpdateState?.()
      .then((next) => {
        if (active && next) {
          setUpdateState(next);
          if (next.currentVersion) setAppVersion(next.currentVersion);
        }
      })
      .catch(() => undefined);
    const disposeState = window.suiji.onUpdateState?.((next) => setUpdateState(next));
    const disposeMenu = window.suiji.onMenuCheckUpdates?.(() => {
      setDismissedUpdateKey(null);
      setManualUpdateBannerOpen(true);
    });
    const disposeAbout = window.suiji.onOpenAbout?.(() => setAboutOpen(true));
    const disposeConflict = window.suiji.onExternalConflict?.((payload) => setExternalConflict(payload));
    return () => {
      active = false;
      disposeState?.();
      disposeMenu?.();
      disposeAbout?.();
      disposeConflict?.();
    };
  }, []);

  async function handleCheckUpdates(showBanner = true) {
    setDismissedUpdateKey(null);
    if (showBanner) setManualUpdateBannerOpen(true);
    try {
      const next = await window.suiji.checkForUpdates?.();
      if (next) setUpdateState(next);
    } catch {
      // 主进程事件会同步错误状态
    }
  }

  async function handleDownloadUpdate() {
    setDismissedUpdateKey(null);
    setManualUpdateBannerOpen(true);
    try {
      const next = await window.suiji.downloadUpdate?.();
      if (next) setUpdateState(next);
    } catch {
      // 主进程事件会同步错误状态
    }
  }

  async function handleInstallUpdate() {
    try {
      await window.suiji.installUpdate?.();
    } catch {
      // 主进程事件会同步错误状态
    }
  }

  function handleOpenReleasePage() {
    void window.suiji.openExternalLink(updateState?.releaseUrl || GITHUB_LATEST_RELEASE_URL);
  }

  function dismissUpdateBanner() {
    if (updateState?.latestVersion) {
      setDismissedUpdateKey(`${updateState.phase}:${updateState.latestVersion}`);
    }
    setManualUpdateBannerOpen(false);
  }

  function openUpdateBanner() {
    setDismissedUpdateKey(null);
    setManualUpdateBannerOpen(true);
  }

  const updateKey = updateState?.latestVersion ? `${updateState.phase}:${updateState.latestVersion}` : "";
  const updateBannerVisible = Boolean(
    updateState &&
      !privacyLocked &&
      !settingsOpen &&
      !aboutOpen &&
      ((updateState.phase === "available" && updateKey !== dismissedUpdateKey) ||
        (updateState.phase === "downloaded" && updateKey !== dismissedUpdateKey) ||
        (manualUpdateBannerOpen && updateState.phase !== "idle"))
  );

  // 任务到期通知点击：跳转并滚动定位到任务块（复用子页面跳转管线）
  useEffect(() => {
    return window.suiji.onOpenDueTask((payload) => {
      requestOpenNote(payload.noteId, payload.text);
    });
  }, []);

  // 右键"用随记打开"：消费启动命令行传入的 markdown 文件，导入并选中
  useEffect(() => {
    void (async () => {
      const ids = await window.suiji.consumeOpenFiles();
      if (!ids.length) return;
      const summaries = await window.suiji.listNoteSummaries();
      updateNotesFromSummaries(summaries, new Set(ids));
      setEditorReloadNonce((nonce) => nonce + 1);
      setActiveId(ids[ids.length - 1]);
    })();
  }, [updateNotesFromSummaries]);

  // 子页面卡片 / 块引用卡片点击打开对应笔记（NodeView 派发全局事件）
  selectNoteRef.current = (id: string) => void handleSelectNote(id);
  useEffect(() => {
    function onOpenNote(event: Event) {
      const detail = (event as CustomEvent<{ noteId: string; blockText?: string }>).detail;
      if (!detail?.noteId) return;
      if (detail.blockText) pendingBlockScrollRef.current = { text: detail.blockText };
      if (detail.noteId === activeIdRef.current) {
        // 目标就是当前笔记：直接定位块，不重新加载
        if (pendingBlockScrollRef.current) scrollToBlockInEditor(pendingBlockScrollRef.current.text);
        pendingBlockScrollRef.current = null;
        return;
      }
      selectNoteRef.current(detail.noteId);
    }
    window.addEventListener("suiji:open-note", onOpenNote);
    return () => window.removeEventListener("suiji:open-note", onOpenNote);
  }, []);

  useEffect(() => {
    const dispose = window.suiji.onPrivacyLock(() => {
      setPrivacyLocked(true);
      setUnlockPin("");
      setUnlockError("");
    });
    return dispose;
  }, []);

  function openFindPanel(withReplace: boolean) {
    setFindOpen(true);
    setReplaceOpen(withReplace && !activeNote?.trashedAt);
    // 面板已打开时 autoFocus 不会再次生效，手动聚焦
    window.setTimeout(() => {
      findInputRef.current?.focus();
      findInputRef.current?.select();
    }, 0);
  }

  function closeFindPanel() {
    setFindOpen(false);
    focusEditorSoon();
  }

  useEffect(() => {
    const disposeFind = window.suiji.onOpenFind(() => openFindPanel(false));
    const disposeReplace = window.suiji.onOpenReplace(() => openFindPanel(true));
    // Ctrl+/ 归应用菜单 accelerator（见 app-shell.ts），此处只负责收到 IPC 后幂等打开
    const disposeShortcuts = window.suiji.onOpenShortcuts(() => setShortcutsOpen(true));
    return () => {
      disposeFind();
      disposeReplace();
      disposeShortcuts();
    };
  }, []);

  useWindowKeybindings({
    editor,
    activeTabIndex,
    tabsCount: tabs.length,
    toggleFocusMode,
    openNewTab: () => void openNewTab(),
    closeTab: (index) => void closeTabsWithScope(index, "one"),
    selectTab,
    openFindPanel,
    insertMathBlock,
    handleLink,
    togglePaletteAll: () => setPalette((current) => (current ? null : "all")),
    openNotesPalette: () => setPalette("notes"),
    openSettings,
    shortcutsOpen,
    closeShortcuts: () => setShortcutsOpen(false),
    aboutOpen,
    closeAbout: () => setAboutOpen(false),
    paletteOpen: Boolean(palette),
    closePalette: () => setPalette(null),
    tagRenameOpen: Boolean(tagRename),
    closeTagRename: () => setTagRename(null),
    confirmDialogOpen: Boolean(confirmDialog),
    confirmBusy,
    closeConfirmDialog: () => setConfirmDialog(null),
    linkDialogOpen: Boolean(linkDialog),
    closeLinkDialog,
    historyOpen,
    closeHistory: () => setHistoryOpen(false),
    settingsOpen,
    closeSettings,
    findOpen,
    closeFindPanel,
    focusMode,
    exitFocusMode: () => setFocusMode(false)
  });

  useEffect(() => {
    const keyword = parseSearchSyntax(query).text;
    if (!keyword) {
      setFtsMatchedIds(null);
      setSearchSnippets({});
      return;
    }

    let canceled = false;
    const timer = window.setTimeout(() => {
      if (typeof window.suiji.searchNoteHits === "function") {
        void window.suiji.searchNoteHits(keyword).then((hits) => {
          if (canceled) return;
          setFtsMatchedIds(hits.map((hit) => hit.id));
          const snippets: Record<string, string> = {};
          for (const hit of hits) {
            if (hit.snippet) snippets[hit.id] = hit.snippet;
          }
          setSearchSnippets(snippets);
        });
      } else {
        void window.suiji.searchNotes(keyword).then((ids) => {
          if (canceled) return;
          setFtsMatchedIds(ids);
          setSearchSnippets({});
        });
      }
    }, 120);

    return () => {
      canceled = true;
      window.clearTimeout(timer);
    };
  }, [query]);

  // 队列内落库：saveActive 与保存失败后的“重试”共用；重试复用原 snapshot，不重读编辑器
  function commitNote(snapshot: NoteRecord, revisionAtStart: number) {
    const saveTask = saveQueueRef.current.then(async () => {
      if (activeIdRef.current === snapshot.id) {
        setSaveState("saving");
      }

      try {
        const saved = await window.suiji.saveNote(snapshot);
        // 原位替换，避免自动保存 updatedAt 变化导致编辑中的笔记在列表里跳位
        setNotes((current) => current.map((note) => (note.id === saved.id ? saved : note)));
        markNoteLoaded(saved.id);
        setTaskSyncNonce((nonce) => nonce + 1);
        if (activeIdRef.current === saved.id) {
          setSaveState(revisionRef.current === revisionAtStart ? "saved" : "dirty");
        }
        // 保存成功后清掉挂着的保存失败提示，不误清其他 toast（如删除撤销条）
        setToast((current) => (current?.kind === "save-error" ? null : current));
        return saved;
      } catch (error) {
        console.error("[save] 保存失败:", error);
        if (activeIdRef.current === snapshot.id) {
          setSaveState("error");
        }
        // 单槽 toast：连续失败只替换不叠加；重试把同一 snapshot 重新入队
        showToast(
          String(error).includes("Storage locked") ? "保存失败：本地存储已锁定，请重新解锁" : "保存失败，请重试",
          () => commitNote(snapshot, revisionAtStart),
          "重试",
          "save-error"
        );
        return null;
      }
    });

    saveQueueRef.current = saveTask.then(
      () => undefined,
      () => undefined
    );

    return saveTask;
  }

  const saveActive = useCallback(
    async (options?: { skipClean?: boolean }) => {
      if (!editor || !activeNote) return;
      // 回收站笔记是只读的，任何对它的保存都是错误路径
      if (activeNote.trashedAt) return activeNote;
      // error 状态也要放行：上次保存失败的内容不能因切换笔记被静默丢弃
      if (options?.skipClean && saveStateRef.current !== "dirty" && saveStateRef.current !== "error") {
        return activeNote;
      }
      // 守卫：自加载以来没有任何编辑（正文未改且标题/标签/文件夹未变）时不写库，
      // 避免视图切换等路径上的误触发把 updatedAt 刷新成当前时间
      if (
        revisionRef.current === 0 &&
        title === activeNote.title &&
        parseTagsInput(tagsDraft).join(",") === activeNote.tags.join(",") &&
        normalizeFolderInput(folderDraft) === activeNote.folder
      ) {
        return activeNote;
      }

      const revisionAtStart = revisionRef.current;
      const content = editor.getJSON();
      const snapshot: NoteRecord = {
        ...activeNote,
        title,
        tags: parseTagsInput(tagsDraft),
        folder: normalizeFolderInput(folderDraft),
        content,
        // HTML 导出直接基于 content JSON 渲染，自动保存不再序列化整篇 DOM HTML
        html: "",
        plainText: getContentPlainText(content)
      };

      return commitNote(snapshot, revisionAtStart);
    },
    [activeNote, editor, folderDraft, tagsDraft, title]
  );

  useEffect(() => {
    saveActiveRef.current = saveActive;
    insertImageRef.current = handleInsertImage;
    handleOpenHistoryRef.current = handleOpenHistory;
    handleExportRef.current = handleExport;
    handleBatchExportRef.current = handleBatchExport;
    openNoteInReaderRef.current = openNoteInReader;
    selectTabRef.current = selectTab;
    closeTabsWithScopeRef.current = closeTabsWithScope;
    openNewTabRef.current = openNewTab;
  });

  useEffect(() => {
    if (saveState !== "dirty") return;
    const timer = window.setTimeout(() => {
      void saveActive();
    }, 650);
    return () => window.clearTimeout(timer);
  }, [saveActive, saveState]);

  useEffect(() => {
    return window.suiji.onFlushRequest(async () => {
      const saved = await saveActiveRef.current({ skipClean: true });
      if (saved === null) throw new Error("save failed");
    });
  }, []);

  useEffect(() => {
    const disposeSave =
      typeof window.suiji.onSaveRequest === "function"
        ? window.suiji.onSaveRequest(() => {
            void saveActiveRef.current();
          })
        : () => {};
    const disposeSettings =
      typeof window.suiji.onOpenSettings === "function"
        ? window.suiji.onOpenSettings(() => {
            openSettings();
          })
        : () => {};
    const disposeHistory =
      typeof window.suiji.onOpenHistory === "function"
        ? window.suiji.onOpenHistory(() => {
            void handleOpenHistoryRef.current();
          })
        : () => {};
    const disposeExport =
      typeof window.suiji.onExportNote === "function"
        ? window.suiji.onExportNote((format) => {
            void handleExportRef.current(format);
          })
        : () => {};
    const disposeBatchExport =
      typeof window.suiji.onBatchExport === "function"
        ? window.suiji.onBatchExport((format) => {
            void handleBatchExportRef.current(format);
          })
        : () => {};
    return () => {
      disposeSave();
      disposeSettings();
      disposeHistory();
      disposeExport();
      disposeBatchExport();
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const searchSyntax = useMemo(() => parseSearchSyntax(query), [query]);
  const searchKeyword = searchSyntax.text;
  const ftsMatchedIdSet = useMemo(() => (ftsMatchedIds ? new Set(ftsMatchedIds) : null), [ftsMatchedIds]);
  const editorStats = useMemo(
    () => ({
      chars: editorCharCount,
      readingMinutes: editorCharCount ? Math.max(1, Math.ceil(editorCharCount / 500)) : 0
    }),
    [editorCharCount]
  );
  const metaTagsPreview = useMemo(() => parseTagsInput(tagsDraft), [tagsDraft]);
  const folderPreview = folderDraft.trim();
  const editorDisabled = Boolean(activeNote?.trashedAt);

  const filteredNotes = useMemo(() => {
    const keyword = searchSyntax.text.toLowerCase();
    const timeField = VIEW_TIME_FIELD[viewMode];
    const source = timeField
      ? [...notes].sort((a, b) => Date.parse(b[timeField] ?? "") - Date.parse(a[timeField] ?? ""))
      : notes;
    const filtered = source.filter((note) => {
      if (searchSyntax.trash) {
        if (!note.trashedAt) return false;
      } else {
        if (viewMode === "trash" && !note.trashedAt) return false;
        if (viewMode !== "trash" && note.trashedAt) return false;
      }
      if (viewMode === "recent" && Date.parse(note.updatedAt) < Date.now() - RECENT_VIEW_WINDOW_MS) return false;
      if (viewMode === "active" && note.archivedAt && !searchSyntax.archive) return false;
      if (viewMode === "favorites" && !note.favoriteAt) return false;
      if (viewMode === "archive" && !note.archivedAt) return false;
      if (searchSyntax.fav && !note.favoriteAt) return false;
      if (searchSyntax.archive && !note.archivedAt) return false;
      if (searchSyntax.folder && !note.folder.toLowerCase().includes(searchSyntax.folder)) return false;
      if (
        searchSyntax.tags.length > 0 &&
        !searchSyntax.tags.every((tag) => note.tags.some((item) => item.toLowerCase().includes(tag)))
      ) {
        return false;
      }
      const matchesTag = !selectedTag || note.tags.includes(selectedTag);
      const matchesFolder = !selectedFolder || note.folder === selectedFolder;
      const matchesKeyword =
        !keyword ||
        Boolean(ftsMatchedIdSet?.has(note.id)) ||
        note.title.toLowerCase().includes(keyword) ||
        note.excerpt.toLowerCase().includes(keyword) ||
        note.plainText.toLowerCase().includes(keyword) ||
        note.tags.some((tag) => tag.toLowerCase().includes(keyword)) ||
        note.folder.toLowerCase().includes(keyword);
      return matchesTag && matchesFolder && matchesKeyword;
    });
    // 用户显式选择的排序优先于视图默认排序（置顶始终最前）
    if (listSort === "created") {
      return [...filtered].sort((a, b) => Date.parse(b.createdAt) - Date.parse(a.createdAt));
    }
    if (listSort === "title") {
      return [...filtered].sort((a, b) => (a.title || "未命名记录").localeCompare(b.title || "未命名记录", "zh-CN"));
    }
    if (listSort === "updated") {
      return [...filtered].sort((a, b) => Date.parse(b.updatedAt) - Date.parse(a.updatedAt));
    }
    return filtered;
  }, [ftsMatchedIdSet, listSort, notes, searchSyntax, selectedFolder, selectedTag, viewMode]);

  const allTagsKey = useMemo(
    () =>
      JSON.stringify(
        Array.from(new Set(notes.filter((note) => !note.trashedAt).flatMap((note) => note.tags))).sort((a, b) =>
          a.localeCompare(b, "zh-CN")
        )
      ),
    [notes]
  );
  const allTags = useMemo(() => JSON.parse(allTagsKey) as string[], [allTagsKey]);

  const allFoldersKey = useMemo(
    () =>
      JSON.stringify(
        Array.from(new Set(notes.filter((note) => !note.trashedAt && note.folder).map((note) => note.folder))).sort(
          (a, b) => a.localeCompare(b, "zh-CN")
        )
      ),
    [notes]
  );
  const allFolders = useMemo(() => JSON.parse(allFoldersKey) as string[], [allFoldersKey]);

  useEffect(() => {
    if (viewMode !== "tasks" && viewMode !== "calendar" && centerView !== "home") return;
    let canceled = false;
    void window.suiji.listTaskNotes().then((taskNotes) => {
      if (canceled) return;
      setOpenTasks(collectOpenTasks(taskNotes));
      setTodayTasks(collectTodayTasks(taskNotes));
    });
    return () => {
      canceled = true;
    };
  }, [centerView, taskSyncNonce, viewMode]);

  useEffect(() => {
    if (!infoPanelOpen || !activeNote) {
      setBacklinks([]);
      return;
    }
    let canceled = false;
    void window.suiji.listBacklinks(activeNote.id).then((items) => {
      if (!canceled) setBacklinks(items);
    });
    return () => {
      canceled = true;
    };
  }, [activeNote?.id, activeNote?.updatedAt, infoPanelOpen]);

  useEffect(() => {
    if (!blockRefPicker) return;
    let canceled = false;
    void window.suiji.listNoteSummaries().then((summaries) => {
      if (canceled) return;
      updateNotesFromSummaries(summaries);
    });
    return () => {
      canceled = true;
    };
  }, [blockRefPicker, updateNotesFromSummaries]);

  function focusEditorSoon() {
    const instance = editor;
    window.setTimeout(() => {
      if (!instance?.isDestroyed) instance?.commands.focus("end");
    }, 0);
  }

  function focusEditorSelectionSoon(selection: number | { from: number; to: number }) {
    window.setTimeout(() => {
      editor?.chain().focus().setTextSelection(selection).run();
    }, 0);
  }

  function firstVisibleNote(source: NoteRecord[], mode = viewMode) {
    // 与 filteredNotes 一致：有语义时间的视图按该时间排序，其余用服务端排序（置顶优先）
    const timeField = VIEW_TIME_FIELD[mode];
    const ordered = timeField
      ? [...source].sort((a, b) => Date.parse(b[timeField] ?? "") - Date.parse(a[timeField] ?? ""))
      : sortNotes(source);
    return ordered.find((note) => {
      if (mode === "trash") return Boolean(note.trashedAt);
      if (note.trashedAt) return false;
      if (mode === "favorites") return Boolean(note.favoriteAt);
      if (mode === "archive") return Boolean(note.archivedAt);
      if (mode === "active" || mode === "tasks") return !note.archivedAt;
      return true;
    });
  }

  async function reloadNotes(selectMode = viewMode) {
    const summaries = await window.suiji.listNoteSummaries();
    const loaded = updateNotesFromSummaries(summaries);
    const stillVisible = firstVisibleNote(
      loaded.filter((note) => note.id === activeId),
      selectMode
    );
    const next = stillVisible ?? firstVisibleNote(loaded, selectMode) ?? firstVisibleNote(loaded, "active");
    setActiveId(next?.id || "");
    return loaded;
  }

  async function reloadNotesAfterExternalImport(preferredId?: string) {
    const summaries = await window.suiji.listNoteSummaries();
    const invalidate = new Set<string>();
    if (preferredId) invalidate.add(preferredId);
    if (activeIdRef.current) invalidate.add(activeIdRef.current);
    let nextNotes = updateNotesFromSummaries(summaries, invalidate);
    if (nextNotes.length === 0) {
      const created = await window.suiji.createNote();
      const singleLoaded = new Set([created.id]);
      notesRef.current = [created];
      loadedNoteIdsRef.current = singleLoaded;
      setNotes([created]);
      setLoadedNoteIds(singleLoaded);
      nextNotes = [created];
    }
    const nextActive =
      (preferredId ? nextNotes.find((note) => note.id === preferredId) : null) ??
      nextNotes.find((note) => note.id === activeIdRef.current) ??
      nextNotes[0];
    setActiveId(nextActive?.id || "");
    setEditorReloadNonce((nonce) => nonce + 1);
  }

  function findText(query = findQuery) {
    if (!editor || !query) {
      setFindMatches([]);
      setFindIndex(0);
      return [];
    }

    const matches = findMatchesInDoc(editor.state.doc, query, findRegex);
    setFindMatches(matches);
    setFindIndex((current) => Math.min(current, Math.max(matches.length - 1, 0)));
    return matches;
  }

  /** 正则替换中把 $1..$9 展开为捕获组 */
  function expandReplace(text: string, match: FindMatch) {
    if (!findRegex || !match.captures) return text;
    return text.replace(/\$(\d)/g, (all, digit: string) => match.captures?.[Number(digit) - 1] ?? all);
  }

  function selectFindMatch(matches = findMatches, index = findIndex) {
    if (!editor || matches.length === 0) return;
    const safeIndex = (index + matches.length) % matches.length;
    const match = matches[safeIndex];
    const tr = editor.state.tr;
    const $pos = editor.state.doc.resolve(match.from);
    let expandedBlock = false;
    for (let depth = 1; depth <= $pos.depth; depth += 1) {
      const ancestor = $pos.node(depth);
      const ancestorPos = $pos.before(depth);
      if (ancestor.type.name === "collapsibleBlock" && ancestor.attrs.open === false) {
        tr.setNodeMarkup(ancestorPos, undefined, { ...ancestor.attrs, open: true });
        expandedBlock = true;
      } else if (ancestor.type.name === "codeBlock") {
        window.dispatchEvent(new CustomEvent("suiji:expand-code-block", { detail: { pos: ancestorPos } }));
        expandedBlock = true;
      }
    }
    // 不抢占焦点：用户可以继续按 Enter 或修改关键词
    tr.setSelection(TextSelection.create(tr.doc, match.from, match.to));
    editor.view.dispatch(tr);
    setFindIndex(safeIndex);
    if (expandedBlock) {
      window.requestAnimationFrame(() => revealEditorPosition(match.from));
    } else {
      revealEditorPosition(match.from);
    }
  }

  function handleFindNext(direction: 1 | -1 = 1) {
    const matches = findText();
    if (matches.length === 0) return;
    selectFindMatch(matches, findIndex + direction);
  }

  function handleReplaceCurrent() {
    if (!editor || activeNote?.trashedAt || findMatches.length === 0) return;
    const match = findMatches[findIndex];
    editor.view.dispatch(editor.state.tr.insertText(expandReplace(replaceValue, match), match.from, match.to));
    markDirty();
    window.setTimeout(() => {
      const matches = findText();
      selectFindMatch(matches, Math.min(findIndex, Math.max(matches.length - 1, 0)));
    }, 0);
  }

  function handleReplaceAll() {
    if (!editor || activeNote?.trashedAt || !findQuery) return;
    const matches = findText();
    if (matches.length === 0) return;
    const tr = editor.state.tr;
    [...matches].reverse().forEach((match) => {
      tr.insertText(expandReplace(replaceValue, match), match.from, match.to);
    });
    editor.view.dispatch(tr);
    markDirty();
    setFindMatches([]);
    setFindIndex(0);
  }

  function revealEditorPosition(targetPos: number) {
    if (!editor) return;
    window.requestAnimationFrame(() => {
      const wrap = editorWrapRef.current;
      if (!wrap) return;
      const boundedPos = Math.min(Math.max(targetPos, 1), editor.state.doc.content.size);
      const coords = editor.view.coordsAtPos(boundedPos);
      const wrapRect = wrap.getBoundingClientRect();
      const contentTop = coords.top - wrapRect.top + wrap.scrollTop;
      const contentBottom = coords.bottom - wrapRect.top + wrap.scrollTop;
      const visibleTop = wrap.scrollTop + 56;
      const visibleBottom = wrap.scrollTop + wrap.clientHeight - 72;
      if (contentTop >= visibleTop && contentBottom <= visibleBottom) return;
      const nextTop = Math.max(0, contentTop - Math.max(88, wrap.clientHeight * 0.22));
      wrap.scrollTo({ top: nextTop, behavior: "smooth" });
    });
  }

  function triggerInsertLocalImage(replacePos?: number) {
    replaceImagePosRef.current = typeof replacePos === "number" ? replacePos : null;
    imageInputRef.current?.click();
  }

  async function handleInsertImage(input: File | File[] | undefined, atPos?: number) {
    if (!editor || !input) return;
    const files = (Array.isArray(input) ? input : [input]).filter((file) => file.type.startsWith("image/"));
    if (files.length === 0) {
      replaceImagePosRef.current = null;
      return;
    }

    const replacePos = replaceImagePosRef.current;
    replaceImagePosRef.current = null;
    if (typeof replacePos === "number") {
      const file = files[0];
      const src = await saveImageFileToAsset(file);
      editor
        .chain()
        .focus()
        .command(({ tr, state }) => {
          const target = state.doc.nodeAt(replacePos);
          if (!target || target.type.name !== "image") return false;
          tr.setNodeMarkup(replacePos, undefined, { ...target.attrs, src, alt: file.name });
          return true;
        })
        .run();
      markDirty();
      return;
    }

    // 图片落盘到 attachments/，文档里只存 asset 引用，避免 base64 撑爆文档和数据库
    const uploaded: Array<{ type: "image"; attrs: { src: string; alt: string } }> = [];
    for (const file of files) {
      const src = await saveImageFileToAsset(file);
      uploaded.push({ type: "image", attrs: { src, alt: file.name } });
    }
    if (typeof atPos === "number") {
      editor.chain().focus().insertContentAt(atPos, uploaded).run();
    } else {
      editor.chain().focus().insertContent(uploaded).run();
    }
    markDirty();
  }

  async function handleSaveImageAs(src: string, suggestedName?: string) {
    try {
      const savedPath = await window.suiji.saveImageAssetAs({ src, suggestedName });
      if (savedPath) showToast(`图片已保存到：${savedPath}`);
    } catch (error) {
      showToast(`保存图片失败：${error instanceof Error ? error.message : String(error)}`);
    }
  }

  async function handleRevealImageAsset(src: string) {
    const ok = await window.suiji.revealImageAsset(src);
    if (!ok) showToast("未能定位本地图片文件");
  }

  async function saveImageFileToAsset(file: File) {
    const ext = (file.type.split("/")[1] || "png").replace("jpeg", "jpg");
    const data = await file.arrayBuffer();
    return window.suiji.saveImageAsset({ data, ext });
  }

  function runTableCommand(command: () => boolean) {
    if (!editor || activeNote?.trashedAt) return;
    command();
    setTableToolbarVisible(editor.isActive("table") && !activeNote?.trashedAt);
    focusEditorSoon();
  }

  async function handleCreate() {
    const active = activeIdRef.current ? notesRef.current.find((note) => note.id === activeIdRef.current) : null;
    if (
      tabsRef.current.length <= 1 &&
      active &&
      loadedNoteIdsRef.current.has(active.id) &&
      isBlankNote(active)
    ) {
      setViewMode("active");
      setCenterView("reader");
      focusEditorSoon();
      return;
    }
    await openNewTab();
  }

  async function handleSelectNote(id: string): Promise<boolean> {
    if (id === activeId) {
      if (isCompactViewport) setSidebarCollapsed(true);
      focusEditorSoon();
      return true;
    }
    if ((await saveActive({ skipClean: true })) === null) return false;
    setActiveId(id);
    if (isCompactViewport) setSidebarCollapsed(true);
    focusEditorSoon();
    return true;
  }

  function openNoteInReader(id: string) {
    // 记录跳转前的页面状态（视图 + 文档），供顶栏返回按钮回退到"上一页"
    if (id !== activeId || centerView !== "reader") {
      setNavBackStack((stack) => [
        ...stack,
        { view: centerView, noteId: activeId }
      ]);
      // 新跳转清空前进栈（浏览器语义）
      setNavForwardStack([]);
    }
    void handleSelectNote(id);
    setCenterView("reader");
  }

  function applyNavState(target: { view: "home" | "list" | "reader"; noteId: string }) {
    if (target.view === "reader" && target.noteId) {
      if (target.noteId !== activeId) void handleSelectNote(target.noteId);
      setCenterView("reader");
    } else {
      setCenterView(target.view);
    }
  }

  function goBackNote() {
    const prev = navBackStack[navBackStack.length - 1];
    if (!prev) return;
    setNavBackStack((stack) => stack.slice(0, -1));
    setNavForwardStack((stack) => [...stack, { view: centerView, noteId: activeId }]);
    applyNavState(prev);
  }

  function goForwardNote() {
    const next = navForwardStack[navForwardStack.length - 1];
    if (!next) return;
    setNavForwardStack((stack) => stack.slice(0, -1));
    setNavBackStack((stack) => [...stack, { view: centerView, noteId: activeId }]);
    applyNavState(next);
  }

  async function handleDeleteNote(id: string) {
    const note = notes.find((item) => item.id === id);
    if (!note) return;
    await window.suiji.deleteNote(id);
    pruneTabsByIds([id]);
    await reloadNotes(viewMode === "trash" ? "trash" : "active");
    // Craft 式无确认删除：有回收站兜底，用 Toast 提供撤销入口
    showToast(`已将「${note.title || "未命名记录"}」移到回收站`, () => void handleRestoreNote(id));
  }

  async function refreshNotesPreservingActive() {
    const summaries = await window.suiji.listNoteSummaries();
    const loaded = updateNotesFromSummaries(summaries);
    // 只刷新当前列表数据；当前记录被移入回收站时清空 active，不留下可编辑的幽灵记录
    const current = loaded.find((note) => note.id === activeIdRef.current);
    if (!current || current.trashedAt) setActiveId("");
  }

  async function handleBatchDelete(ids: string[]) {
    const uniqueIds = [...new Set(ids)];
    if (!uniqueIds.length || batchBusy) return;
    const savedActive = await saveActive({ skipClean: true });
    if (savedActive === null) return;
    const targets = getBatchTrashTargets(uniqueIds, notesRef.current);
    if (!targets.length) return;
    setBatchBusy(true);
    try {
      const deletedIds = await window.suiji.deleteNotes(targets.map((note) => note.id));
      const deletedTargets = targets.filter((note) => deletedIds.includes(note.id));
      pruneTabsByIds(deletedIds);
      await refreshNotesPreservingActive();
      // 批量删除也走回收站兜底；撤销时整体恢复并刷新当前列表
      showToast(`已将 ${deletedTargets.length} 篇记录移到回收站`, () => {
        void (async () => {
          try {
            for (const note of deletedTargets) await window.suiji.restoreNote(note.id);
            await refreshNotesPreservingActive();
          } catch (error) {
            console.error("[notes] batch restore failed:", error);
            await refreshNotesPreservingActive();
            showToast("批量撤销失败，请到回收站恢复");
          }
        })();
      }, "撤销全部");
    } catch (error) {
      console.error("[notes] batch delete failed:", error);
      await refreshNotesPreservingActive();
      showToast("批量移到回收站失败，请重试");
    } finally {
      setBatchBusy(false);
    }
  }

  function showToast(message: string, action?: () => void, actionLabel?: string, kind?: "save-error") {
    setToast({ message, action, actionLabel, kind });
    if (toastTimerRef.current) window.clearTimeout(toastTimerRef.current);
    toastTimerRef.current = window.setTimeout(() => setToast(null), 5000);
  }

  async function hydrateNoteForEdit(note: NoteRecord) {
    if (loadedNoteIdsRef.current.has(note.id)) return note;
    const full = await window.suiji.readNote(note.id);
    setNotes((current) => current.map((item) => (item.id === full.id ? full : item)));
    markNoteLoaded(full.id);
    return full;
  }

  async function handleAssignFolder(noteId: string, folder: string) {
    const note = notesRef.current.find((item) => item.id === noteId);
    if (!note) return;
    const source = await hydrateNoteForEdit(note);
    const updated = await window.suiji.saveNote({ ...source, folder });
    setNotes((current) => sortNotes([updated, ...current.filter((item) => item.id !== updated.id)]));
  }

  async function handleAssignTag(noteId: string, tag: string) {
    const note = notesRef.current.find((item) => item.id === noteId);
    if (!note || note.tags.includes(tag)) return;
    const source = await hydrateNoteForEdit(note);
    const updated = await window.suiji.saveNote({ ...source, tags: [...source.tags, tag] });
    setNotes((current) => sortNotes([updated, ...current.filter((item) => item.id !== updated.id)]));
  }

  async function handleCreateSubpage() {
    if (!editor) return;
    try {
      await createSubpageInner();
    } catch (error) {
      console.error("[subpage] 创建失败:", error);
      showToast(`子页面创建失败: ${String(error)}`);
    }
  }

  async function createSubpageInner() {
    if (!editor) return;
    const created = await window.suiji.createNote();
    const child = await window.suiji.saveNote({
      ...created,
      title: "未命名子页面",
      parentId: activeId || null
    });
    markNoteLoaded(child.id);
    setNotes((current) => sortNotes([child, ...current.filter((item) => item.id !== child.id)]));
    editor.chain().focus().insertContent({ type: "pageLink", attrs: { noteId: child.id, title: child.title } }).run();
  }

  function openBlockRefPicker() {
    if (!editor) return;
    setBlockRefPicker({ pos: editor.state.selection.from });
  }

  function insertBlockRef(target: { noteId: string; title: string; text: string }) {
    if (!editor || !blockRefPicker) return;
    editor
      .chain()
      .focus()
      .insertContentAt(blockRefPicker.pos, {
        type: "blockRef",
        attrs: { refNoteId: target.noteId, refTitle: target.title, text: target.text }
      })
      .run();
    setBlockRefPicker(null);
  }

  async function handleTogglePin(id: string) {
    await saveActive({ skipClean: true });
    const updated = await window.suiji.togglePinNote(id);
    setNotes((current) => sortNotes([updated, ...current.filter((note) => note.id !== updated.id)]));
  }

  async function handleToggleFavorite(id: string) {
    await saveActive({ skipClean: true });
    const updated = await window.suiji.toggleFavoriteNote(id);
    setNotes((current) => sortNotes([updated, ...current.filter((note) => note.id !== updated.id)]));
  }

  async function handleToggleArchive(id: string) {
    await saveActive({ skipClean: true });
    const updated = await window.suiji.toggleArchiveNote(id);
    setNotes((current) => sortNotes([updated, ...current.filter((note) => note.id !== updated.id)]));
    if (viewMode === "active" && updated.archivedAt) {
      await reloadNotes("active");
    }
  }

  async function handleSetBodyFont(id: string, bodyFont: string | null) {
    await saveActive({ skipClean: true });
    const updated = await window.suiji.setNoteBodyFont(id, bodyFont);
    setNotes((current) => current.map((note) => (note.id === updated.id ? updated : note)));
  }

  async function handleSetCover(id: string, coverAsset: string | null) {
    await saveActive({ skipClean: true });
    const updated = await window.suiji.setNoteCover(id, coverAsset);
    setNotes((current) => sortNotes(current.map((note) => (note.id === updated.id ? updated : note))));
  }

  async function handleSetPageBg(id: string, pageBg: string | null) {
    await saveActive({ skipClean: true });
    const updated = await window.suiji.setNotePageBg(id, pageBg);
    setNotes((current) => current.map((note) => (note.id === updated.id ? updated : note)));
  }

  async function handleCoverChosen(file: File | undefined) {
    if (!file || !activeNote) return;
    if (!file.type.startsWith("image/")) return;
    const url = await saveImageFileToAsset(file);
    await handleSetCover(activeNote.id, url.replace("suiji-asset://", ""));
  }

  /** 把一段顶级块范围提取为新笔记（子页面），原位替换为子页面卡片 */
  async function promoteRangeToSubpage(from: number, to: number) {
    if (!editor || !activeNote || activeNote.trashedAt) return;
    const doc = editor.state.doc;
    if (from < 0 || to <= from || to > doc.content.size) return;
    const nodesJson = doc.slice(from, to).content.toJSON();
    if (!Array.isArray(nodesJson) || nodesJson.length === 0) return;
    const textOf = (node: JSONContent): string =>
      (node.content ?? []).map((child) => (child.type === "text" ? child.text ?? "" : textOf(child))).join("");
    let subTitle = "";
    for (const node of nodesJson) {
      if (node.type === "heading" && textOf(node).trim()) {
        subTitle = textOf(node).trim();
        break;
      }
    }
    if (!subTitle) {
      for (const node of nodesJson) {
        const text = textOf(node).trim();
        if (text) {
          subTitle = text.slice(0, 30);
          break;
        }
      }
    }
    if (!subTitle) subTitle = "子页面";

    await saveActive({ skipClean: true });
    const created = await window.suiji.createNote();
    const content: JSONContent = { type: "doc", content: nodesJson };
    const saved = await window.suiji.saveNote({
      ...created,
      title: subTitle,
      excerpt: subTitle.slice(0, 100),
      parentId: activeNote.id,
      content,
      html: "",
      plainText: getContentPlainText(content)
    });
    markNoteLoaded(saved.id);
    setNotes((current) => sortNotes([saved, ...current]));
    editor
      .chain()
      .focus()
      .insertContentAt({ from, to }, { type: "pageLink", attrs: { noteId: saved.id, title: subTitle } })
      .run();
    markDirty();
  }

  async function handleRestoreNote(id: string) {
    const restored = await window.suiji.restoreNote(id);
    markNoteLoaded(restored.id);
    setNotes((current) => sortNotes([restored, ...current.filter((note) => note.id !== restored.id)]));
    setActiveId(restored.id);
    setViewMode("active");
  }

  async function handlePurgeNote(id: string) {
    const note = notes.find((item) => item.id === id);
    if (!note) return;
    setConfirmDialog({
      title: "永久删除记录",
      description: `「${note.title}」会被彻底删除，历史版本和内容都无法恢复。`,
      confirmLabel: "永久删除",
      tone: "danger",
      icon: "trash",
      onConfirm: async () => {
        await window.suiji.purgeNote(id);
        pruneTabsByIds([id]);
        await reloadNotes("trash");
      }
    });
  }

  function handleEmptyTrash() {
    const trashedIds = notesRef.current.filter((note) => Boolean(note.trashedAt)).map((note) => note.id);
    const trashedCount = trashedIds.length;
    if (!trashedCount) return;
    setConfirmDialog({
      title: "清空回收站",
      description: `确认永久删除回收站中的全部 ${trashedCount} 条记录？此操作无法撤销。`,
      confirmLabel: "清空回收站",
      tone: "danger",
      icon: "trash",
      onConfirm: async () => {
        const removed = await window.suiji.emptyTrash();
        pruneTabsByIds(trashedIds);
        await reloadNotes("trash");
        showToast(`已清空回收站（共删除 ${removed} 篇）`);
      }
    });
  }

  function handleRemoveMetadata(kind: NoteMetadataKind, value: string) {
    const affectedCount = notes.filter((note) =>
      kind === "tag" ? note.tags.includes(value) : note.folder === value
    ).length;
    const label = kind === "tag" ? "标签" : "文件夹";
    setConfirmDialog({
      title: `删除${label}`,
      description: `「${value}」已用于 ${affectedCount} 篇记录。确认后会从这些记录中移除，无法自动恢复。`,
      confirmLabel: `删除${label}`,
      tone: "danger",
      icon: "trash",
      onConfirm: async () => {
        await saveActive({ skipClean: true });
        await window.suiji.removeMetadata(kind, value);
        const loaded = await reloadNotes();
        const nextActive = loaded.find((note) => note.id === activeIdRef.current);
        if (nextActive) {
          setTagsDraft(nextActive.tags.join(", "));
          setFolderDraft(nextActive.folder);
        }
        if (kind === "tag") setSelectedTag((current) => (current === value ? "" : current));
        else setSelectedFolder((current) => (current === value ? "" : current));
      }
    });
  }

  async function applyTagRename() {
    if (!tagRename) return;
    const from = tagRename.from;
    const to = tagRename.draft.trim();
    setTagRename(null);
    if (!to || to === from) return;
    await saveActive({ skipClean: true });
    await window.suiji.renameTag(from, to);
    const loaded = await reloadNotes();
    const nextActive = loaded.find((note) => note.id === activeIdRef.current);
    if (nextActive) setTagsDraft(nextActive.tags.join(", "));
    setSelectedTag((current) => (current === from ? to : current));
  }

  async function toggleTheme() {
    const base = settings ?? DEFAULT_APP_SETTINGS;
    const next = await window.suiji.updateSettings(
      settingsPayload({ ...base, theme: base.theme === "dark" ? "light" : "dark" }, base.hotkey)
    );
    setSettings(next);
  }

  async function toggleAlwaysOnTop() {
    const base = settings ?? DEFAULT_APP_SETTINGS;
    const next = await window.suiji.updateSettings(
      settingsPayload({ ...base, alwaysOnTop: !base.alwaysOnTop }, base.hotkey)
    );
    setSettings(next);
  }

  // 待办汇总视图里直接勾掉任务：改 JSON 后走正常保存通道，当前打开的笔记同步编辑器
  async function handleToggleTask(task: OpenTask) {
    const note = notesRef.current.find((item) => item.id === task.noteId);
    if (!note) return;
    const source = await hydrateNoteForEdit(note);
    const content = toggleTaskAtIndex(source.content, task.taskIndex);
    const saved = await window.suiji.saveNote({ ...source, content, plainText: getContentPlainText(content) });
    markNoteLoaded(saved.id);
    setNotes((current) => current.map((item) => (item.id === saved.id ? saved : item)));
    setTaskSyncNonce((nonce) => nonce + 1);
    if (activeIdRef.current === saved.id && editor) {
      setEditorReloadNonce((nonce) => nonce + 1);
      setEditorCharCount(countNonWhitespaceChars(getContentPlainText(saved.content)));
      setOutlineItems(extractOutline(editor));
    }
  }

  function localDateStr(date = new Date()) {
    return `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, "0")}-${String(date.getDate()).padStart(2, "0")}`;
  }

  async function openDailyNote(targetDate?: string) {
    const dayKey = targetDate || localDateStr();
    const existing = notesRef.current.find((note) => !note.trashedAt && note.title === dayKey);
    if (existing) {
      setViewMode("active");
      setCenterView("reader");
      void handleSelectNote(existing.id);
      return;
    }
    if ((await saveActive({ skipClean: true })) === null) return;
    const created = await window.suiji.createNote();
    const note = await window.suiji.saveNote({ ...created, title: dayKey });
    markNoteLoaded(note.id);
    setNotes((current) => sortNotes([note, ...current]));
    setViewMode("active");
    setCenterView("reader");
    setActiveId(note.id);
  }

  function substituteTemplateVars(node: JSONContent): JSONContent {
    const now = new Date();
    const weekdays = ["周日", "周一", "周二", "周三", "周四", "周五", "周六"];
    const vars: Record<string, string> = {
      title: title || "未命名记录",
      date: localDateStr(now),
      time: `${String(now.getHours()).padStart(2, "0")}:${String(now.getMinutes()).padStart(2, "0")}`,
      weekday: weekdays[now.getDay()],
      folder: normalizeFolderInput(folderDraft) || "未分类",
      tags: parseTagsInput(tagsDraft).join(", ")
    };
    const walk = (n: JSONContent): JSONContent => ({
      ...n,
      text:
        typeof n.text === "string"
          ? n.text.replace(/\{\{(title|date|time|weekday|folder|tags)\}\}/g, (_m, k) => vars[k])
          : n.text,
      content: n.content?.map(walk)
    });
    return walk(node);
  }

  function insertTemplate(templateNote: NoteRecord) {
    if (!editor) return;
    const content = (templateNote.content?.content ?? []).map(substituteTemplateVars);
    editor.chain().focus().insertContent(content).run();
    markDirty();
  }

  const paletteOpen = palette !== null;
  const noteItems = useMemo<CommandPaletteItem[]>(
    () =>
      paletteOpen
        ? notes
        .filter((note) => !note.trashedAt)
        .map((note) => ({
          id: note.id,
          kind: "note" as const,
          label: note.title || "未命名记录",
          hint: note.excerpt.slice(0, 40),
          run: () => void handleSelectNote(note.id)
        }))
        : [],
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [notes, paletteOpen]
  );

  const paletteItems = useMemo<CommandPaletteItem[]>(() => {
    if (!paletteOpen) return [];
    const commands: CommandPaletteItem[] = [
      { id: "new", kind: "command", label: "新建记录", hint: SHORTCUT_HINTS.newNote, run: () => void handleCreate() },
      { id: "new-tab", kind: "command", label: "新建标签页", hint: SHORTCUT_HINTS.newTab, run: () => void openNewTab() },
      { id: "find", kind: "command", label: "文档内查找", hint: SHORTCUT_HINTS.find, run: () => openFindPanel(false) },
      { id: "replace", kind: "command", label: "查找并替换", hint: SHORTCUT_HINTS.replace, run: () => openFindPanel(true) },
      { id: "home", kind: "command", label: "打开工作空间主页", run: () => setCenterView("home") },
      { id: "theme", kind: "command", label: settings?.theme === "dark" ? "切换到浅色模式" : "切换到深色模式", run: () => void toggleTheme() },
      { id: "always-on-top", kind: "command", label: settings?.alwaysOnTop ? "取消窗口置顶" : "窗口置顶", run: () => void toggleAlwaysOnTop() },
      { id: "sidebar", kind: "command", label: sidebarCollapsed ? "展开侧边栏" : "收起侧边栏", run: () => setSidebarCollapsed((c) => !c) },
      { id: "info-panel", kind: "command", label: infoPanelOpen ? "关闭信息与反向链接面板" : "打开信息与反向链接面板", run: () => setInfoPanelOpen((c) => !c) },
      {
        id: "expand-collapsibles",
        kind: "command",
        label: "展开当前文档全部折叠块",
        run: () => {
          if (editor) {
            setAllCollapsibleBlocksOpen(editor, true);
            focusEditorSoon();
          }
        }
      },
      {
        id: "collapse-collapsibles",
        kind: "command",
        label: "收起当前文档全部折叠块",
        run: () => {
          if (editor) {
            setAllCollapsibleBlocksOpen(editor, false);
            focusEditorSoon();
          }
        }
      },
      { id: "history", kind: "command", label: "当前记录的历史版本", run: () => void handleOpenHistory() },
      { id: "export-md", kind: "command", label: "导出当前记录为 Markdown", run: () => void handleExport("md") },
      { id: "export-html", kind: "command", label: "导出当前记录为 HTML", run: () => void handleExport("html") },
      { id: "export-pdf", kind: "command", label: "导出当前记录为 PDF", run: () => void handleExport("pdf") },
      { id: "settings", kind: "command", label: "打开设置", hint: SHORTCUT_HINTS.settings, run: () => openSettings() },
      { id: "focus", kind: "command", label: focusMode ? "退出专注模式" : "进入专注模式", hint: SHORTCUT_HINTS.focusMode, run: () => toggleFocusMode() },
      { id: "shortcuts", kind: "command", label: "快捷键总览", hint: SHORTCUT_HINTS.shortcuts, run: () => setShortcutsOpen(true) },
      { id: "insert-image", kind: "command", label: "插入本地图片", run: () => triggerInsertLocalImage() },
      {
        id: "insert-image-url",
        kind: "command",
        label: "插入网络图片链接",
        run: () => setImageUrlDialog({ mode: "insert", draft: "" })
      },
      { id: "daily", kind: "command", label: "每日笔记（打开/创建今日）", run: () => void openDailyNote() },
      { id: "check-updates", kind: "command", label: "检查应用更新", run: () => void handleCheckUpdates(true) }
    ];
    const views: CommandPaletteItem[] = (
      [
        ["active", "视图：记录"],
        ["tasks", "视图：待办"],
        ["calendar", "视图：日历"],
        ["favorites", "视图：收藏"],
        ["archive", "视图：归档"],
        ["trash", "视图：回收站"],
        ["recent", "视图：最近"]
      ] as Array<[ViewMode, string]>
    ).map(([mode, label]) => ({
      id: `view-${mode}`,
      kind: "command",
      label,
      run: () => {
        setViewMode(mode);
        setCenterView("list");
        if (mode !== "tasks" && mode !== "calendar") {
          const next = firstVisibleNote(notesRef.current, mode);
          if (next) setActiveId(next.id);
        }
      }
    }));
    const templateItems: CommandPaletteItem[] = notes
      .filter((note) => !note.trashedAt && note.folder === "模板")
      .map((note) => ({
        id: `tpl-${note.id}`,
        kind: "command",
        label: `插入模板：${note.title || "未命名记录"}`,
        run: () => void window.suiji.readNote(note.id).then(insertTemplate)
      }));
    return [...commands, ...views, ...templateItems, ...noteItems];
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [paletteOpen, notes, settings?.theme, settings?.alwaysOnTop, focusMode, sidebarCollapsed, infoPanelOpen, noteItems]);

  async function handleExport(format: ExportFormat) {
    await saveActive({ skipClean: true });
    if (!activeNote || !editor) return;
    const doc = editor.getJSON();
    await window.suiji.exportNote({
      note: {
        ...activeNote,
        title,
        tags: parseTagsInput(tagsDraft),
        folder: normalizeFolderInput(folderDraft),
        content: doc,
        html: editor.getHTML(),
        plainText: getContentPlainText(doc)
      },
      format,
      currentPrivacyPin: currentPrivacyPinDraft.trim() || undefined
    });
  }

  async function handleBatchExport(format: BatchExportFormat) {
    setDataActionStatus("正在批量导出...");
    await saveActive({ skipClean: true });
    const result = await window.suiji.batchExportNotes({
      format,
      currentPrivacyPin: currentPrivacyPinDraft.trim() || undefined
    });
    setDataActionStatus(
      typeof result === "string"
        ? `加密导出已保存：${result}`
        : result
          ? `已导出 ${result.count} 条：${result.directory}`
          : "已取消批量导出"
    );
  }

  function jumpToOutline(item: OutlineItem) {
    if (!editor) return;
    const targetPos = Math.min(item.pos + 1, editor.state.doc.content.size);
    const tr = editor.state.tr;
    let expanded = expandCollapsibleAncestors(tr, targetPos);
    const $pos = editor.state.doc.resolve(targetPos);
    for (let depth = 1; depth <= $pos.depth; depth += 1) {
      if ($pos.node(depth).type.name === "codeBlock") {
        window.dispatchEvent(new CustomEvent("suiji:expand-code-block", { detail: { pos: $pos.before(depth) } }));
        expanded = true;
      }
    }
    tr.setSelection(TextSelection.create(tr.doc, targetPos));
    editor.view.dispatch(tr);
    editor.commands.focus();
    if (expanded) {
      window.requestAnimationFrame(() => revealEditorPosition(targetPos));
    } else {
      revealEditorPosition(targetPos);
    }
  }

  async function handleOpenHistory() {
    if (!activeNote) return;
    if (!settings?.backupHistoryEnabled) {
      setHistoryStatus("历史版本已关闭");
      setHistoryEntries([]);
      setHistoryOpen(true);
      return;
    }
    setHistoryStatus("正在读取历史版本...");
    setHistoryOpen(true);
    const entries = await window.suiji.listNoteBackups(activeNote.id);
    setHistoryEntries(entries);
    setHistoryStatus(entries.length ? "" : "暂无可恢复的历史版本");
  }

  async function handleRestoreHistory(entry: BackupEntry) {
    if (!activeNote) return;
    setConfirmDialog({
      title: "恢复历史版本",
      description: "当前内容会先自动备份，然后用这个历史版本覆盖编辑区。",
      confirmLabel: "确认恢复",
      tone: "default",
      icon: "history",
      onConfirm: async () => {
        const restored = await window.suiji.restoreNoteBackup(activeNote.id, entry.fileName);
        markNoteLoaded(restored.id);
        setNotes((current) => sortNotes([restored, ...current.filter((note) => note.id !== restored.id)]));
        setActiveId(restored.id);
        setTitle(restored.title);
        setTagsDraft(restored.tags.join(", "));
        setFolderDraft(restored.folder);
        if (editor) {
          setEditorReloadNonce((nonce) => nonce + 1);
          setEditorCharCount(countNonWhitespaceChars(getContentPlainText(restored.content)));
          setOutlineItems(extractOutline(editor));
        }
        revisionRef.current = 0;
        setSaveState("saved");
        setHistoryOpen(false);
      }
    });
  }

  async function handleResolveExternalConflict(action: "reload" | "overwrite") {
    const conflict = externalConflict;
    if (!conflict) return;
    setExternalConflict(null);
    try {
      const updated = await window.suiji.resolveExternalConflict(conflict.noteId, action);
      if (action === "reload" && updated) {
        markNoteLoaded(updated.id);
        setNotes((current) => sortNotes([updated, ...current.filter((note) => note.id !== updated.id)]));
        if (activeIdRef.current === updated.id) {
          setTitle(updated.title);
          setTagsDraft(updated.tags.join(", "));
          setFolderDraft(updated.folder);
          setEditorReloadNonce((nonce) => nonce + 1);
          setEditorCharCount(countNonWhitespaceChars(getContentPlainText(updated.content)));
          revisionRef.current = 0;
          setSaveState("saved");
        }
        showToast(`已从外部文件重载「${updated.title || "未命名记录"}」`);
      } else if (action === "overwrite") {
        showToast(`已用随记内容覆盖外部文件「${conflict.noteTitle}」`);
      }
    } catch (error) {
      showToast(`处理外部文件冲突失败：${error instanceof Error ? error.message : String(error)}`);
    }
  }

  async function handleUnlock() {
    if (unlockBusy) return;
    if (!settings?.hasPrivacyPin) {
      setPrivacyLocked(false);
      setUnlockError("");
      focusEditorSoon();
      return;
    }

    try {
      setUnlockBusy(true);
      setUnlockError("");
      const ok = await window.suiji.verifyPrivacyPin(unlockPin);
      if (!ok) {
        setUnlockError("密码不正确");
        return;
      }
      if (settings.storageEncrypted && !settings.storageUnlocked) {
        await loadNotes();
      } else {
        setSettings((current) => (current ? { ...current, storageUnlocked: true } : current));
      }
      setPrivacyLocked(false);
      setUnlockPin("");
      focusEditorSoon();
    } catch (error) {
      const message =
        error instanceof Error ? error.message.replace(/^Error invoking remote method '[^']+': Error:\s*/, "") : "";
      setUnlockError(message || "解锁失败，请稍后重试");
    } finally {
      setUnlockBusy(false);
    }
  }

  function handleLink() {
    if (!editor) return;

    const current = editor.getAttributes("link").href as string | undefined;
    const { from, to, empty } = editor.state.selection;
    setLinkDraft(current || "https://");
    setLinkDialog({ from, to, empty, hasActiveLink: Boolean(current) });
  }

  function closeLinkDialog() {
    const selection = linkDialog
      ? linkDialog.empty
        ? linkDialog.from
        : { from: linkDialog.from, to: linkDialog.to }
      : null;
    setLinkDialog(null);
    setLinkDraft("");
    if (selection !== null) {
      focusEditorSelectionSoon(selection);
      return;
    }
    focusEditorSoon();
  }

  function applyLinkDialog() {
    if (!editor || !linkDialog) return;

    const normalizedUrl = normalizeLinkUrl(linkDraft);
    if (!normalizedUrl) {
      editor
        .chain()
        .focus()
        .setTextSelection({ from: linkDialog.from, to: linkDialog.to })
        .extendMarkRange("link")
        .unsetLink()
        .run();
      closeLinkDialog();
      return;
    }

    if (linkDialog.empty && !linkDialog.hasActiveLink) {
      editor
        .chain()
        .focus()
        .setTextSelection(linkDialog.from)
        .insertContent({
          type: "text",
          text: normalizedUrl,
          marks: [{ type: "link", attrs: { href: normalizedUrl } }]
        })
        .run();
      closeLinkDialog();
      return;
    }

    const selection = linkDialog.empty ? linkDialog.from : { from: linkDialog.from, to: linkDialog.to };
    editor.chain().focus().setTextSelection(selection).extendMarkRange("link").setLink({ href: normalizedUrl }).run();
    closeLinkDialog();
  }

  function removeLinkFromDialog() {
    if (!editor || !linkDialog) return;
    editor
      .chain()
      .focus()
      .setTextSelection({ from: linkDialog.from, to: linkDialog.to })
      .extendMarkRange("link")
      .unsetLink()
      .run();
    closeLinkDialog();
  }

  const blockMenuCommands: BlockMenuCommand[] = [
    {
      id: "heading-1",
      label: "一级标题",
      hint: "大标题",
      run: () => editor?.chain().focus().toggleHeading({ level: 1 }).run()
    },
    {
      id: "heading-2",
      label: "二级标题",
      hint: "分节标题",
      run: () => editor?.chain().focus().toggleHeading({ level: 2 }).run()
    },
    {
      id: "bullet-list",
      label: "项目列表",
      hint: "无序列表",
      run: () => editor?.chain().focus().toggleBulletList().run()
    },
    {
      id: "ordered-list",
      label: "编号列表",
      hint: "有序列表",
      run: () => editor?.chain().focus().toggleOrderedList().run()
    },
    {
      id: "task-list",
      label: "任务列表",
      hint: "待办事项",
      run: () => editor?.chain().focus().toggleTaskList().run()
    },
    {
      id: "collapsible-block",
      label: "折叠块",
      hint: "可收起 / 展开正文内容",
      run: () => insertCollapsibleBlock()
    },
    {
      id: "math-block",
      label: "公式",
      hint: "LaTeX 实时预览",
      run: () => insertMathBlock()
    },
    {
      id: "code-block",
      label: "代码块",
      hint: "输入代码",
      run: () => editor?.chain().focus().toggleCodeBlock().run()
    },
    {
      id: "divider",
      label: "分割线",
      hint: "插入分隔",
      run: () => editor?.chain().focus().setHorizontalRule().run()
    },
    {
      id: "page-break",
      label: "分页符",
      hint: "打印 / 导出 PDF 时分页",
      run: () => editor?.chain().focus().insertContent({ type: "pageBreak" }).run()
    },
    {
      id: "callout",
      label: "提示块",
      hint: "信息/提示/警告",
      run: () => editor?.chain().focus().insertContent({ type: "callout", content: [{ type: "paragraph" }] }).run()
    },
    {
      id: "table",
      label: "自定义表格",
      hint: "设置行数和列数",
      run: () => {
        setFormatPopoverOpen(true);
        setTableBuilderOpen(true);
      }
    },
    {
      id: "image",
      label: "图片",
      hint: "选择本地图片",
      run: () => triggerInsertLocalImage()
    }
  ];
  slashCommandsRef.current = [
    { id: "subpage", label: "子页面", hint: "新建子笔记并链接到这里", run: () => void handleCreateSubpage() },
    { id: "blockref", label: "引用笔记块", hint: "插入其它笔记的块引用卡片", run: openBlockRefPicker },
    ...blockMenuCommands
  ];

  function closeConfirmDialog() {
    if (confirmBusy) return;
    setConfirmDialog(null);
  }

  async function runConfirmDialog() {
    if (!confirmDialog || confirmBusy) return;
    setConfirmBusy(true);
    try {
      await confirmDialog.onConfirm();
      setConfirmDialog(null);
    } finally {
      setConfirmBusy(false);
    }
  }

  const appClassName = [
    "app-shell",
    sidebarCollapsed ? "sidebar-collapsed" : "",
    settings?.theme === "dark" ? "theme-dark" : "",
    focusMode ? "focus-mode" : ""
  ]
    .filter(Boolean)
    .join(" ");  const normalizedTitle = title.trim().toLowerCase();
  // 正文首个 H1 与文档标题重复时，编辑列做显示层去重（数据不动）
  const firstHeadingDupesTitle =
    normalizedTitle.length > 0 &&
    outlineItems.length > 0 &&
    outlineItems[0].level === 1 &&
    outlineItems[0].text.trim().toLowerCase() === normalizedTitle;

  // 每篇笔记的字体档位优先于全局默认
  const noteBodyFontFamily =
    activeNote?.bodyFont && activeNote.bodyFont !== "default"
      ? FONT_PRESETS.find((preset) => preset.id === activeNote.bodyFont)?.family
      : undefined;

  // 页面背景：color:#hex → 纯色；grad:#a,#b → 渐变；pattern:* → 主题适配图案
  function pageBgCss(value: string | null | undefined) {
    if (!value) return undefined;
    if (value.startsWith("color:")) return value.slice(6);
    if (value.startsWith("grad:")) {
      const [from, to] = value.slice(5).split(",");
      return `linear-gradient(160deg, ${from}, ${to ?? from})`;
    }
    if (value === "pattern:dots") {
      return "radial-gradient(circle at 1px 1px, var(--line-strong) 1px, transparent 0) 0 0/22px 22px, var(--app-bg)";
    }
    if (value === "pattern:grid") {
      return "linear-gradient(var(--line-soft) 1px, transparent 1px) 0 0/28px 28px, linear-gradient(90deg, var(--line-soft) 1px, transparent 1px) 0 0/28px 28px, var(--app-bg)";
    }
    if (value === "pattern:paper") {
      return "repeating-linear-gradient(0deg, transparent 0 3px, color-mix(in srgb, var(--line-soft) 34%, transparent) 3px 4px), var(--app-bg)";
    }
    return undefined;
  }

  const appStyle = {
    "--editor-width": settings?.lineWidthAuto !== false ? "min(100%, 1400px)" : `${settings?.lineWidth ?? 900}px`,
    "--editor-font-family": noteBodyFontFamily || settings?.fontFamily?.trim() || undefined,
    "--editor-font-size": `${settings?.fontSize ?? 16}px`,
    "--editor-line-height": settings?.lineHeight ?? 1.8,
    "--page-bg": pageBgCss(activeNote?.pageBg)
  } as React.CSSProperties;

  return (
    <main
      className={appClassName}
      style={appStyle}
      data-theme-preset={settings?.themePreset ?? "paper"}
    >
      <TopBar
          saveState={saveState}
          lastEditedText={activeNote ? docDateFormat.format(new Date(activeNote.updatedAt)) : ""}
          updateState={updateState}
          onOpenUpdate={openUpdateBanner}
          canGoBack={navBackStack.length > 0}
          onGoBack={goBackNote}
          canGoForward={navForwardStack.length > 0}
          onGoForward={goForwardNote}
          showSidebarToggle={isCompactViewport && sidebarCollapsed}
          onToggleSidebar={() => setSidebarCollapsed(false)}
          formatOpen={formatPopoverOpen}
          onToggleFormat={() => setFormatPopoverOpen((current) => !current)}
          infoOpen={infoPanelOpen}
          onToggleInfo={() => setInfoPanelOpen((current) => !current)}
        >
          <nav className="app-breadcrumb" aria-label="位置">
            <button type="button" className="app-breadcrumb-root" onClick={() => setCenterView("home")}>
              我的空间
            </button>
            {centerView === "list" ? (
              <>
                <span className="app-breadcrumb-sep" aria-hidden="true">/</span>
                <strong>{selectedTag ? `#${selectedTag}` : selectedFolder || (CENTER_TITLES[viewMode] ?? "全部记录")}</strong>
              </>
            ) : null}
            {centerView === "reader" ? (
              <>
                {folderPreview ? (
                  <>
                    <span className="app-breadcrumb-sep" aria-hidden="true">/</span>
                    <button
                      type="button"
                      onClick={() => {
                        setSelectedFolder(folderPreview);
                        setViewMode("active");
                        setCenterView("list");
                      }}
                      title="按此文件夹筛选"
                    >
                      {folderPreview}
                    </button>
                  </>
                ) : null}
                {activeNote?.parentId ? (
                  <>
                    <span className="app-breadcrumb-sep" aria-hidden="true">/</span>
                    <button type="button" onClick={() => openNoteInReader(activeNote.parentId as string)}>
                      {notesById.get(activeNote.parentId)?.title || "父页面"}
                    </button>
                  </>
                ) : null}
                <span className="app-breadcrumb-sep" aria-hidden="true">/</span>
                {titleEditing ? (
                  <input
                    className="app-breadcrumb-edit"
                    value={titleDraft}
                    autoFocus
                    aria-label="编辑记录标题"
                    onChange={(event) => setTitleDraft(event.target.value)}
                    onBlur={() => {
                      setTitle(titleDraft);
                      markDirty();
                      setTitleEditing(false);
                    }}
                    onKeyDown={(event) => {
                      if (event.key === "Enter") {
                        event.preventDefault();
                        setTitle(titleDraft);
                        markDirty();
                        setTitleEditing(false);
                      } else if (event.key === "Escape") {
                        event.preventDefault();
                        setTitleEditing(false);
                      }
                    }}
                  />
                ) : (
                  <button
                    type="button"
                    className="app-breadcrumb-title"
                    title="点击修改标题"
                    onClick={() => {
                      setTitleDraft(title);
                      setTitleEditing(true);
                    }}
                    disabled={editorDisabled}
                  >
                    {title.trim() || activeNote?.title || "未命名记录"}
                  </button>
                )}
              </>
            ) : null}
          </nav>
        </TopBar>

      <Sidebar
        sidebarCollapsed={sidebarCollapsed}
        onExpandSidebar={() => setSidebarCollapsed(false)}
        onCollapseSidebar={() => setSidebarCollapsed(true)}
        onOpenHome={() => setCenterView("home")}
        onOpenFind={() => openFindPanel(false)}
        onSave={() => void saveActive()}
        onOpenHistory={() => void handleOpenHistory()}
        onExportNote={(format) => void handleExport(format)}
        onBatchExport={(format) => void handleBatchExport(format)}
        onAbout={() => setAboutOpen(true)}
        onQuit={() => void window.suiji.quit()}
        onCreateNote={() => {
          void handleCreate();
          setCenterView("reader");
        }}
        onHideWindow={() => void window.suiji.hideWindow()}
        onOpenSettings={openSettings}
        onOpenShortcuts={() => setShortcutsOpen(true)}
        alwaysOnTop={settings?.alwaysOnTop ?? false}
        onToggleAlwaysOnTop={() => void toggleAlwaysOnTop()}
        query={query}
        onQueryChange={(value) => {
          setQuery(value);
          setCenterView("list");
        }}
        viewMode={viewMode}
        onViewModeChange={(mode) => {
          void (async () => {
            // 先落盘当前未保存的修改，再切换，避免 650ms 防抖窗口内丢内容
            await saveActive({ skipClean: true });
            if (mode === "active") {
              setSelectedFolder("");
              setSelectedTag("");
            }
            setViewMode(mode);
            setCenterView("list");
          })();
        }}
        allFolders={allFolders}
        selectedFolder={selectedFolder}
        onSelectFolder={(folder) => {
          setSelectedFolder(folder);
          setCenterView("list");
        }}
        onRemoveFolder={(folder) => handleRemoveMetadata("folder", folder)}
        allTags={allTags}
        selectedTag={selectedTag}
        onSelectTag={(tag) => {
          setSelectedTag(tag);
          setCenterView("list");
        }}
        onRemoveTag={(tag) => handleRemoveMetadata("tag", tag)}
        onRenameTag={(tag) => setTagRename({ from: tag, draft: tag })}
        onAssignFolder={(noteId, folder) => void handleAssignFolder(noteId, folder)}
        onAssignTag={(noteId, tag) => void handleAssignTag(noteId, tag)}
      />

        <section className="workspace">
          <TabBar
            tabs={tabItems}
            activeIndex={activeTabIndex}
            onSelect={handleSelectTab}
            onClose={handleCloseTabOne}
            onCloseOthers={handleCloseTabOthers}
            onCloseLeft={handleCloseTabLeft}
            onCloseRight={handleCloseTabRight}
            onNew={handleOpenNewTab}
          />
          <div className="workspace-main">
            {centerView === "home" ? (
              <WorkspaceHome
                notes={notes}
                activeId={activeId}
                allTags={allTags}
                todayTasks={todayTasks}
                onOpenNote={handleOpenNoteReader}
                onOpenAll={handleWorkspaceOpenAll}
                onOpenTag={handleWorkspaceOpenTag}
              />
            ) : null}
            {centerView === "list" ? (
              <DocumentListPage
                selectionScope={`${viewMode}:${query}:${selectedFolder}:${selectedTag}`}
                viewMode={viewMode}
                filteredNotes={filteredNotes}
                activeId={activeId}
                searchKeyword={searchKeyword}
                searchSnippets={searchSnippets}
                hasFilter={Boolean(query || selectedFolder || selectedTag)}
                filterLabel={selectedTag ? `#${selectedTag}` : selectedFolder || undefined}
                openTasks={openTasks}
                onOpenNoteNewTab={openInNewTab}
                listSort={listSort}
                onListSortChange={changeListSort}
                onOpenNote={openNoteInReader}
                onToggleTask={(task) => void handleToggleTask(task)}
                onCreateDailyNote={(dateKey) => void openDailyNote(dateKey)}
                onTogglePin={(id) => void handleTogglePin(id)}
                onToggleFavorite={(id) => void handleToggleFavorite(id)}
                onToggleArchive={(id) => void handleToggleArchive(id)}
                onDeleteNote={(id) => void handleDeleteNote(id)}
                onRestoreNote={(id) => void handleRestoreNote(id)}
                onPurgeNote={(id) => void handlePurgeNote(id)}
                onEmptyTrash={handleEmptyTrash}
                onBatchDelete={(ids) => void handleBatchDelete(ids)}
                batchBusy={batchBusy}
              />
            ) : null}
          <div className={centerView !== "reader" ? "document-stage is-hidden" : "document-stage"}>
            <div className={firstHeadingDupesTitle ? "editor-column dedupe-first-h1" : "editor-column"}>
              {activeNote && (activeNote.coverAsset || !editorDisabled) ? (
                <div className="doc-cover">
                  <input
                    ref={coverInputRef}
                    className="hidden-file-input"
                    type="file"
                    accept="image/*"
                    onChange={(event) => {
                      void handleCoverChosen(event.target.files?.[0]);
                      event.currentTarget.value = "";
                    }}
                  />
                  {activeNote.coverAsset ? (
                    <div className="doc-cover-figure">
                      <img
                        className="doc-cover-image"
                        src={`suiji-asset://${activeNote.coverAsset}`}
                        alt="笔记封面"
                        draggable={false}
                       loading="lazy"
                       decoding="async"
                      />
                      {!editorDisabled ? (
                        <div className="doc-cover-actions" contentEditable={false}>
                          <button type="button" onClick={() => coverInputRef.current?.click()}>
                            更换封面
                          </button>
                          <button type="button" onClick={() => void handleSetCover(activeNote.id, null)}>
                            移除
                          </button>
                        </div>
                      ) : null}
                    </div>
                  ) : (
                    <button
                      type="button"
                      className="doc-cover-add"
                      onClick={() => coverInputRef.current?.click()}
                    >
                      添加封面
                    </button>
                  )}
                </div>
              ) : null}
            {findOpen ? (
              <FindPanel
                readOnly={editorDisabled}
                findInputRef={findInputRef}
                findQuery={findQuery}
                findRegex={findRegex}
                onToggleFindRegex={() => setFindRegex((current) => !current)}
                onFindQueryChange={setFindQuery}
                replaceOpen={replaceOpen}
                replaceValue={replaceValue}
                onReplaceValueChange={setReplaceValue}
                matchCount={findMatches.length}
                findIndex={findIndex}
                onFindNext={handleFindNext}
                onReplaceCurrent={handleReplaceCurrent}
                onReplaceAll={handleReplaceAll}
                onToggleReplace={() => setReplaceOpen((current) => !current)}
                onClose={closeFindPanel}
              />
            ) : null}
            <EditorArea
              editor={editor}
              editorWrapRef={editorWrapRef}
              imageInputRef={imageInputRef}
              trashed={Boolean(activeNote?.trashedAt)}
              noteId={activeId}
              onHoverBlock={updateHoveredEditorBlock}
              onLeave={() => updateHoveredEditorBlock(null)}
              onFocusEnd={focusEditorEnd}
              onFocus={() => editor?.commands.focus()}
              onImageChosen={(file) => void handleInsertImage(file)}
              onImagesChosen={(files) => void handleInsertImage(files)}
              onEditLink={handleLink}
              onOpenFormat={() => setFormatPopoverOpen(true)}
              onReplaceImage={(pos) => triggerInsertLocalImage(pos)}
              onEditImageUrl={(pos, currentSrc) => setImageUrlDialog({ mode: "edit", pos, draft: currentSrc })}
              onSetNoteCoverFromImage={(assetName) => activeNote && void handleSetCover(activeNote.id, assetName)}
              onSaveImageAs={(src, alt) => void handleSaveImageAs(src, alt)}
              onRevealImageAsset={(src) => void handleRevealImageAsset(src)}
              onPromoteToSubpage={(range) => void promoteRangeToSubpage(range.from, range.to)}
            />
          </div>
          </div>

          {activeNote && infoPanelOpen ? (
            <InfoPanel
              open={infoPanelOpen}
              readOnly={editorDisabled}
              createdAt={activeNote.createdAt}
              chars={editorStats.chars}
              readingMinutes={editorStats.readingMinutes}
              folder={folderPreview}
              tags={metaTagsPreview}
              metaEditorOpen={metaEditorOpen}
              onToggleMetaEditor={() => setMetaEditorOpen((current) => !current)}
              bodyFont={activeNote.bodyFont}
              defaultBodyFontId={currentFontPresetId}
              onSetBodyFont={(bodyFont) => void handleSetBodyFont(activeNote.id, bodyFont)}
              pageBg={activeNote.pageBg}
              onSetPageBg={(pageBg) => void handleSetPageBg(activeNote.id, pageBg)}
              tagsDraft={tagsDraft}
              onTagsChange={(value) => {
                setTagsDraft(value);
                markDirty();
              }}
              folderDraft={folderDraft}
              onFolderChange={(value) => {
                setFolderDraft(value);
                markDirty();
              }}
              onTagClick={(tag) => {
                setSelectedTag(tag);
                setViewMode("active");
                setCenterView("list");
              }}
              onFolderClick={(folder) => {
                setSelectedFolder(folder);
                setViewMode("active");
                setCenterView("list");
              }}
              backlinks={backlinks}
              onJump={(id) => openNoteInReader(id)}
              onExport={(format) => void handleExport(format)}
              outlineItems={outlineItems}
              onJumpToOutline={jumpToOutline}
            />
          ) : null}

          <FormatPanel
            editor={editor}
            editorDisabled={editorDisabled}
            currentBlockFormat={currentBlockFormat}
            currentColorValue={currentColorValue}
            currentFontPresetId={currentFontPresetId}
            settingsReady={Boolean(settings)}
            open={formatPopoverOpen}
            onClose={() => setFormatPopoverOpen(false)}
            onSetTextPreset={setTextPreset}
            onApplyBlockFormat={applyBlockFormat}
            onCustomColorChange={handleCustomColorChange}
            customColorInputRef={customColorInputRef}
            onFontPreset={(id) => void applyFontPreset(id)}
            onInsertCollapsibleBlock={insertCollapsibleBlock}
            onInsertImage={() => triggerInsertLocalImage()}
            onInsertImageUrl={() => setImageUrlDialog({ mode: "insert", draft: "" })}
            onInsertMathBlock={insertMathBlock}
            onEditLink={handleLink}
            tableToolbarVisible={tableToolbarVisible}
            tableBuilderOpen={tableBuilderOpen}
            onToggleTableBuilder={() => setTableBuilderOpen((current) => !current)}
            onRunTableCommand={runTableCommand}
          />
          </div>
      </section>

      {palette ? (
        <Suspense fallback={null}>
          <CommandPalette
            items={palette === "notes" ? noteItems : paletteItems}
            mode={palette}
            onClose={() => setPalette(null)}
          />
        </Suspense>
      ) : null}

      {imageUrlDialog ? (
        <PromptDialog
          title={imageUrlDialog.mode === "edit" ? "更换图片链接" : "插入网络图片"}
          description="粘贴图片链接（https://…），图片会以原地址显示。"
          value={imageUrlDialog.draft}
          confirmLabel={imageUrlDialog.mode === "edit" ? "更新" : "插入"}
          onChange={(value) =>
            setImageUrlDialog((current) => (current ? { ...current, draft: value } : current))
          }
          onConfirm={() => {
            const currentDialog = imageUrlDialog;
            const url = currentDialog.draft.trim();
            setImageUrlDialog(null);
            if (!url || !editor) return;
            const normalizedUrl = normalizeLinkUrl(url);
            if (currentDialog.mode === "edit") {
              editor
                .chain()
                .focus()
                .command(({ tr, state }) => {
                  const target = state.doc.nodeAt(currentDialog.pos);
                  if (!target || target.type.name !== "image") return false;
                  tr.setNodeMarkup(currentDialog.pos, undefined, { ...target.attrs, src: normalizedUrl });
                  return true;
                })
                .run();
            } else {
              editor.chain().focus().setImage({ src: normalizedUrl }).run();
            }
            markDirty();
          }}
          onClose={() => setImageUrlDialog(null)}
        />
      ) : null}

      {tagRename ? (
        <PromptDialog
          title="重命名标签"
          description={`把「${tagRename.from}」改成新名字；如果新名字已存在，两个标签会合并。`}
          value={tagRename.draft}
          confirmLabel="重命名"
          onChange={(value) => setTagRename((current) => (current ? { ...current, draft: value } : current))}
          onConfirm={() => void applyTagRename()}
          onClose={() => setTagRename(null)}
        />
      ) : null}

      {linkDialog ? (
        <LinkDialog
          dialog={linkDialog}
          linkDraft={linkDraft}
          linkInputRef={linkInputRef}
          onDraftChange={setLinkDraft}
          onApply={applyLinkDialog}
          onRemove={removeLinkFromDialog}
          onClose={closeLinkDialog}
        />
      ) : null}

      {settingsOpen ? (
        <Suspense fallback={null}>
          <SettingsModal
            settings={settings}
            settingsSaving={settingsSaving}
            updateState={updateState}
            onCheckUpdates={() => void handleCheckUpdates(false)}
            onDownloadUpdate={() => void handleDownloadUpdate()}
            onInstallUpdate={() => void handleInstallUpdate()}
            onOpenReleasePage={handleOpenReleasePage}
            hotkeyDraft={hotkeyDraft}
            hotkeyStatus={hotkeyStatus}
            onHotkeyRecord={(event) => void handleHotkeyRecord(event)}
            onHotkeyFocus={() => setHotkeyStatus("按下新的快捷键组合")}
            quickNewHotkeyDraft={quickNewHotkeyDraft}
            quickNewHotkeyStatus={quickNewHotkeyStatus}
            onQuickNewHotkeyRecord={(event) => void handleQuickNewHotkeyRecord(event)}
            onQuickNewHotkeyFocus={() => setQuickNewHotkeyStatus("按下新的快捷键组合")}
            onSettingsChange={(updater) => setSettings((current) => (current ? updater(current) : current))}
            currentPrivacyPinDraft={currentPrivacyPinDraft}
            onCurrentPrivacyPinChange={setCurrentPrivacyPinDraft}
            privacyPinDraft={privacyPinDraft}
            onPrivacyPinChange={(value) => {
              setPrivacyPinDraft(value);
              setClearPrivacyPin(false);
            }}
            clearPrivacyPin={clearPrivacyPin}
            onClearPrivacyPinChange={(checked) => {
              setClearPrivacyPin(checked);
              if (checked) setPrivacyPinDraft("");
            }}
            dataActionStatus={dataActionStatus}
            storageStats={storageStats}
            onCleanupOrphanAssets={() => void handleCleanupOrphanAssets()}
            onExportSettings={() => void handleExportSettings()}
            onImportSettings={() => void handleImportSettings()}
            onBackupAll={() => void handleBackupAllNotes()}
            onEncryptedBackup={() => void handleEncryptedBackupAllNotes()}
            onRestoreBackup={() => void handleRestoreNotesBackup()}
            onImportEncrypted={() => void handleImportEncryptedExport()}
            onImportMarkdown={() => void handleImportMarkdown()}
            onOpenDataFolder={() => void handleOpenDataFolder()}
            onChangeDataFolder={() => void handleChangeDataFolder()}
            onClose={closeSettings}
            onSave={() => void handleSettingsSave()}
          />
        </Suspense>
      ) : null}

      {historyOpen ? (
        <HistoryModal
          entries={historyEntries}
          status={historyStatus}
          onRestore={(entry) => void handleRestoreHistory(entry)}
          onClose={() => setHistoryOpen(false)}
        />
      ) : null}

      {confirmDialog ? (
        <ConfirmDialog
          dialog={confirmDialog}
          busy={confirmBusy}
          onClose={closeConfirmDialog}
          onConfirm={() => void runConfirmDialog()}
        />
      ) : null}
      {blockRefPicker ? (
        <BlockRefPicker
          notes={notes}
          activeNoteId={activeId}
          onLoadNote={(id) => window.suiji.readNote(id)}
          onPick={insertBlockRef}
          onClose={() => setBlockRefPicker(null)}
        />
      ) : null}
      {shortcutsOpen ? (
        <Suspense fallback={null}>
          <ShortcutsModal onClose={() => setShortcutsOpen(false)} />
        </Suspense>
      ) : null}
      {aboutOpen ? (
        <Suspense fallback={null}>
          <AboutModal
            version={appVersion || updateState?.currentVersion || ""}
            updateState={updateState}
            onCheckUpdates={() => void handleCheckUpdates(false)}
            onDownloadUpdate={() => void handleDownloadUpdate()}
            onInstallUpdate={() => void handleInstallUpdate()}
            onOpenReleasePage={handleOpenReleasePage}
            onOpenGitHub={() =>
              void window.suiji.openExternalLink(`https://github.com/${GITHUB_REPO_OWNER}/${GITHUB_REPO_NAME}`)
            }
            onOpenShortcuts={() => setShortcutsOpen(true)}
            onClose={() => setAboutOpen(false)}
          />
        </Suspense>
      ) : null}
      {externalConflict ? (
        <div className="toast-bar is-conflict" role="alert">
          <span className="toast-message">
            外部文件「{externalConflict.noteTitle || "未命名记录"}」已被其他程序修改，已暂停自动回写
          </span>
          <div className="toast-actions">
            <button
              type="button"
              className="toast-undo"
              onClick={() => void handleResolveExternalConflict("reload")}
            >
              重载外部文件
            </button>
            <button
              type="button"
              className="toast-undo is-danger"
              onClick={() => void handleResolveExternalConflict("overwrite")}
            >
              覆盖外部文件
            </button>
            <button
              type="button"
              className="toast-undo is-secondary"
              onClick={() => setExternalConflict(null)}
            >
              忽略
            </button>
          </div>
        </div>
      ) : null}
      {toast ? (
        <div className="toast-bar" role="status">
          <span className="toast-message">{toast.message}</span>
          {toast.action ? (
            <button
              type="button"
              className="toast-undo"
              onClick={() => {
                toast.action?.();
                setToast(null);
              }}
            >
              {toast.actionLabel ?? "撤销"}
            </button>
          ) : null}
        </div>
      ) : null}

      <UpdateBanner
        updateState={updateState}
        visible={updateBannerVisible}
        onCheckAgain={() => void handleCheckUpdates(true)}
        onDownload={() => void handleDownloadUpdate()}
        onInstall={() => void handleInstallUpdate()}
        onOpenRelease={handleOpenReleasePage}
        onDismiss={dismissUpdateBanner}
      />

      {privacyLocked ? (
        <PrivacyLock
          hasPrivacyPin={Boolean(settings?.hasPrivacyPin)}
          unlockPin={unlockPin}
          unlockError={unlockError}
          unlockBusy={unlockBusy}
          onUnlockPinChange={(value) => {
            setUnlockPin(value);
            setUnlockError("");
          }}
          onUnlock={() => void handleUnlock()}
        />
      ) : null}
    </main>
  );
}
