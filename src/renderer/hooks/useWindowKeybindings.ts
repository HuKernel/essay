import { useEffect, useRef } from "react";
import type { Editor } from "@tiptap/react";
import { matchRendererShortcut } from "../../shared/shortcuts";

export type WindowKeybindingHandlers = {
  editor: Editor | null;
  activeTabIndex: number;
  tabsCount: number;
  toggleFocusMode: () => void;
  openNewTab: () => void;
  closeTab: (index: number) => void;
  selectTab: (index: number) => void;
  openFindPanel: (replace: boolean) => void;
  insertMathBlock: () => void;
  handleLink: () => void;
  togglePaletteAll: () => void;
  openNotesPalette: () => void;
  openSettings: () => void;
  shortcutsOpen: boolean;
  closeShortcuts: () => void;
  aboutOpen: boolean;
  closeAbout: () => void;
  paletteOpen: boolean;
  closePalette: () => void;
  tagRenameOpen: boolean;
  closeTagRename: () => void;
  confirmDialogOpen: boolean;
  confirmBusy: boolean;
  closeConfirmDialog: () => void;
  linkDialogOpen: boolean;
  closeLinkDialog: () => void;
  historyOpen: boolean;
  closeHistory: () => void;
  settingsOpen: boolean;
  closeSettings: () => void;
  findOpen: boolean;
  closeFindPanel: () => void;
  focusMode: boolean;
  exitFocusMode: () => void;
};

/** 窗口级快捷键与 Esc 弹窗堆栈关闭统一监听（仅挂载一次，通过 ref 读取最新状态，避免每次渲染重复解绑） */
export function useWindowKeybindings(handlers: WindowKeybindingHandlers) {
  const handlersRef = useRef(handlers);
  useEffect(() => {
    handlersRef.current = handlers;
  });

  useEffect(() => {
    function onKeyDown(event: KeyboardEvent) {
      const h = handlersRef.current;

      if (event.key === "Escape") {
        // 快捷键面板恒在最上层，按层级逐层关闭弹窗/查找/专注模式
        if (h.shortcutsOpen) {
          h.closeShortcuts();
          return;
        }
        if (h.aboutOpen) {
          h.closeAbout();
          return;
        }
        if (h.paletteOpen) {
          h.closePalette();
          return;
        }
        if (h.tagRenameOpen) {
          h.closeTagRename();
          return;
        }
        if (h.confirmDialogOpen) {
          if (!h.confirmBusy) h.closeConfirmDialog();
          return;
        }
        if (h.linkDialogOpen) {
          h.closeLinkDialog();
          return;
        }
        if (h.historyOpen) {
          h.closeHistory();
          return;
        }
        if (h.settingsOpen) {
          h.closeSettings();
          return;
        }
        if (h.findOpen) {
          h.closeFindPanel();
          return;
        }
        if (h.focusMode) h.exitFocusMode();
        return;
      }

      if (!event.ctrlKey && !event.metaKey) return;
      // 诊断用：记录应用实际收到的 Ctrl 组合键，若按键被输入法/全局热键吞掉可在日志定位
      console.log(`[keys] code=${event.code} key=${event.key} composing=${event.isComposing} prevented=${event.defaultPrevented}`);
      if (event.defaultPrevented) return;

      // 中文输入法常把 key 上报为 Process 或全角字符，统一按物理 key code 匹配
      const code = event.code;

      if (h.editor?.isFocused) {
        let handled = true;
        if (code === "KeyB" && !event.shiftKey) h.editor.chain().focus().toggleBold().run();
        else if (code === "KeyI" && !event.shiftKey) h.editor.chain().focus().toggleItalic().run();
        else if (code === "KeyU" && !event.shiftKey) h.editor.chain().focus().toggleUnderline().run();
        else if (code === "KeyE" && !event.shiftKey) h.editor.chain().focus().toggleCode().run();
        else if (code === "KeyX" && event.shiftKey) h.editor.chain().focus().toggleStrike().run();
        else if (code === "KeyH" && event.shiftKey) h.editor.chain().focus().toggleHighlight().run();
        else handled = false;
        if (handled) {
          event.preventDefault();
          return;
        }
      }

      const action = matchRendererShortcut(code, event.shiftKey);
      if (!action) return;
      switch (action) {
        case "focusMode":
          event.preventDefault();
          h.toggleFocusMode();
          return;
        case "newTab":
          event.preventDefault();
          h.openNewTab();
          return;
        case "closeTab":
          event.preventDefault();
          h.closeTab(h.activeTabIndex);
          return;
        case "nextTab":
          event.preventDefault();
          if (h.tabsCount > 1) h.selectTab((h.activeTabIndex + 1) % h.tabsCount);
          return;
        case "find":
          event.preventDefault();
          h.openFindPanel(false);
          return;
        case "replace":
          event.preventDefault();
          h.openFindPanel(true);
          return;
        case "mathBlock":
          event.preventDefault();
          h.insertMathBlock();
          return;
        case "linkOrPalette":
          event.preventDefault();
          if (h.editor?.isFocused && !h.editor.state.selection.empty) {
            h.handleLink();
          } else {
            h.togglePaletteAll();
          }
          return;
        case "palette":
          event.preventDefault();
          h.togglePaletteAll();
          return;
        case "quickJump":
          event.preventDefault();
          h.openNotesPalette();
          return;
        case "settings":
          event.preventDefault();
          h.openSettings();
          return;
      }
    }

    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, []);
}
