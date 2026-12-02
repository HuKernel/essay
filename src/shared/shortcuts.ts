export type ShortcutGroup = {
  label: string;
  items: Array<[string, string]>;
};

/** 主进程菜单栏 Accelerator 统一定义 */
export const MENU_ACCELERATORS = {
  newNote: "CommandOrControl+N",
  save: "CommandOrControl+S",
  quit: "CommandOrControl+Q",
  find: "CommandOrControl+F",
  replace: "CommandOrControl+H",
  shortcuts: "CommandOrControl+/"
} as const;

/** 命令面板与快捷键面板共用的展示文案 */
export const SHORTCUT_HINTS = {
  globalToggle: "Ctrl + Alt + J",
  newNote: "Ctrl+N",
  save: "Ctrl+S",
  palette: "Ctrl+K",
  quickJump: "Ctrl+O",
  focusMode: "Ctrl+Shift+F",
  settings: "Ctrl+,",
  shortcuts: "Ctrl+/",
  find: "Ctrl+F",
  replace: "Ctrl+H",
  mathBlock: "Ctrl+Shift+E",
  newTab: "Ctrl+T",
  closeTab: "Ctrl+W",
  nextTab: "Ctrl+Tab"
} as const;

export type RendererShortcutId =
  | "focusMode"
  | "newTab"
  | "closeTab"
  | "nextTab"
  | "find"
  | "replace"
  | "mathBlock"
  | "linkOrPalette"
  | "palette"
  | "quickJump"
  | "settings";

/** 渲染层按物理键位（event.code）派发的 Ctrl/Cmd 快捷键注册表 */
export const RENDERER_SHORTCUT_BINDINGS: ReadonlyArray<{
  id: RendererShortcutId;
  code: string;
  shift?: boolean;
}> = [
  { id: "focusMode", code: "KeyF", shift: true },
  { id: "newTab", code: "KeyT", shift: false },
  { id: "closeTab", code: "KeyW" },
  { id: "nextTab", code: "Tab" },
  { id: "find", code: "KeyF", shift: false },
  { id: "replace", code: "KeyH", shift: false },
  { id: "mathBlock", code: "KeyE", shift: true },
  { id: "linkOrPalette", code: "KeyK" },
  { id: "palette", code: "KeyP" },
  { id: "quickJump", code: "KeyO" },
  { id: "settings", code: "Comma" }
];

export function matchRendererShortcut(code: string, shiftKey: boolean): RendererShortcutId | null {
  for (const binding of RENDERER_SHORTCUT_BINDINGS) {
    if (binding.code === code && (binding.shift === undefined || binding.shift === shiftKey)) {
      return binding.id;
    }
  }
  return null;
}

export const SHORTCUT_GROUPS: ShortcutGroup[] = [
  {
    label: "通用",
    items: [
      [SHORTCUT_HINTS.globalToggle, "呼出 / 隐藏窗口（全局，可在设置改）"],
      ["Ctrl + K", "命令面板（选中文字时则变为插入链接）"],
      ["Ctrl + O", "快速跳转笔记"],
      ["Ctrl + P 同 Ctrl + K", "命令面板别名"],
      ["Ctrl + Shift + F", "专注模式开 / 关"],
      ["Ctrl + ,", "打开设置"],
      ["Ctrl + /", "打开快捷键总览"],
      ["Esc", "按层级关闭弹窗 / 退出专注模式"]
    ]
  },
  {
    label: "编辑",
    items: [
      ["Ctrl + B / I / U", "加粗 / 斜体 / 下划线"],
      ["Ctrl + Shift + X", "删除线（Word 习惯）"],
      ["Ctrl + Shift + H", "高亮"],
      ["Ctrl + E", "行内代码（选中文本后）"],
      ["Ctrl + K（选中文字）", "插入链接（与命令面板同键，按是否有选区自动区分）"],
      ["Ctrl + Shift + E", "插入 TeX 公式块"],
      ["$公式$", "输入 $x^2$ 自动转行内公式"],
      ["[[", "笔记互链（输入时触发）"],
      ["/", "斜杠菜单插入块"],
      [">>> 空格", "行首快速新建折叠块"],
      ["空尾行 Enter / Ctrl + Enter", "折叠块内容区跳出到外部正文"],
      ["Ctrl + Shift + Enter", "展开 / 收起当前折叠块"],
      ["Tab / Shift + Tab", "折叠标题缩进 / 上提层级"],
      ["右键块", "类型互转 / 移动 / 复制 / 删除"]
    ]
  },
  {
    label: "查找",
    items: [
      ["Ctrl + F", "文档内查找"],
      ["Ctrl + H", "查找并替换"],
      ["Enter / Shift + Enter", "下一个 / 上一个匹配"],
      ["正则按钮", "切换正则模式（替换支持 $1..$9）"]
    ]
  },
  {
    label: "标签页",
    items: [
      ["Ctrl + T", "新建标签页"],
      ["Ctrl + W", "关闭当前标签页"],
      ["Ctrl + Tab", "切换到下一个标签页"],
      ["Ctrl + 点击（列表）", "在新标签页打开"]
    ]
  }
];
