// @vitest-environment jsdom
import { act, createElement } from "react";
import { createRoot } from "react-dom/client";
import { describe, expect, it } from "vitest";
import { Editor, EditorContent } from "@tiptap/react";
import StarterKit from "@tiptap/starter-kit";
import {
  CollapsibleBlockExtensions,
  computeCollapsibleMenuPosition,
  expandCollapsibleAncestors,
  setAllCollapsibleBlocksOpen
} from "../src/renderer/editor/collapsible-block";
import { EditorPlaceholder } from "../src/renderer/editor/placeholder";
import type { JSONContent } from "@tiptap/react";

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

function createEditor(content: JSONContent) {
  return new Editor({
    extensions: [StarterKit.configure({ trailingNode: false }), ...CollapsibleBlockExtensions, EditorPlaceholder],
    content
  });
}

function pressKey(editor: Editor, key: string, options: KeyboardEventInit = {}) {
  const event = new KeyboardEvent("keydown", { key, cancelable: true, ...options });
  return editor.view.someProp("handleKeyDown", (fn) => fn(editor.view, event));
}

const block = (title: string, open: boolean, body: JSONContent[] = []): JSONContent => ({
  type: "collapsibleBlock",
  attrs: { open },
  content: [
    title ? { type: "collapsibleTitle", content: [{ type: "text", text: title }] } : { type: "collapsibleTitle" },
    { type: "collapsibleBody", content: body }
  ]
});

const para = (text?: string): JSONContent =>
  text ? { type: "paragraph", content: [{ type: "text", text }] } : { type: "paragraph" };

describe("折叠块现代富文本交互", () => {
  it("空段落插入折叠块默认展开并自带首段正文，光标落在标题", () => {
    const editor = createEditor({ type: "doc", content: [para()] });
    editor.commands.setTextSelection(1);
    expect(editor.commands.insertCollapsibleBlock()).toBe(true);

    const doc = editor.getJSON().content!;
    expect(doc).toHaveLength(1);
    expect(doc[0]).toMatchObject({
      type: "collapsibleBlock",
      attrs: { open: true },
      content: [{ type: "collapsibleTitle" }, { type: "collapsibleBody", content: [{ type: "paragraph" }] }]
    });
    expect(editor.state.selection.$from.parent.type.name).toBe("collapsibleTitle");
    editor.destroy();
  });

  it("选中整段文字插入折叠块会转为折叠标题并把光标放到正文", () => {
    const editor = createEditor({ type: "doc", content: [para("重点摘要")] });
    editor.commands.setTextSelection({ from: 1, to: 5 });
    expect(editor.commands.insertCollapsibleBlock()).toBe(true);

    const first = editor.getJSON().content![0];
    expect(first.attrs?.open).toBe(true);
    expect(first.content?.[0]).toMatchObject({ type: "collapsibleTitle", content: [{ type: "text", text: "重点摘要" }] });
    expect(first.content?.[1]).toMatchObject({ type: "collapsibleBody", content: [{ type: "paragraph" }] });
    expect(editor.state.selection.$from.parent.type.name).toBe("paragraph");
    editor.destroy();
  });

  it("在折叠标题内调用插入指令时在块后新建同级折叠块", () => {
    const editor = createEditor({ type: "doc", content: [block("一", true, [para("正文")])] });
    editor.commands.setTextSelection(3);
    expect(editor.commands.insertCollapsibleBlock()).toBe(true);

    const doc = editor.getJSON().content!;
    expect(doc).toHaveLength(2);
    expect(doc[1].type).toBe("collapsibleBlock");
    expect(editor.state.selection.$from.parent.type.name).toBe("collapsibleTitle");
    editor.destroy();
  });

  it("空标题回车直接取消折叠退回普通段落（空正文变普通段落，有正文上提）", () => {
    const emptyEditor = createEditor({ type: "doc", content: [block("", true, [para()])] });
    emptyEditor.commands.setTextSelection(2);
    expect(pressKey(emptyEditor, "Enter")).toBe(true);
    expect(emptyEditor.getJSON().content).toEqual([{ type: "paragraph" }]);
    emptyEditor.destroy();

    const editor = createEditor({ type: "doc", content: [block("", true, [para("已存正文")])] });
    editor.commands.setTextSelection(2);
    expect(pressKey(editor, "Enter")).toBe(true);

    const doc = editor.getJSON().content!;
    expect(doc).toHaveLength(1);
    expect(doc[0]).toMatchObject({ type: "paragraph", content: [{ type: "text", text: "已存正文" }] });
    expect(editor.state.selection.$from.parent.type.name).toBe("paragraph");
    editor.destroy();
  });

  it("有字标题末尾回车自动展开并进入内容区（不插多余空行）", () => {
    const editor = createEditor({ type: "doc", content: [block("计划", false, [para("第一项")])] });
    editor.commands.setTextSelection(4);
    expect(pressKey(editor, "Enter")).toBe(true);

    const first = editor.getJSON().content![0];
    expect(first.attrs?.open).toBe(true);
    expect(first.content![1].content).toHaveLength(1);
    expect(editor.state.selection.$from.parent.type.name).toBe("paragraph");
    expect(editor.state.selection.$from.parent.textContent).toBe("第一项");
    editor.destroy();
  });

  it("有字标题行中回车将后半段拆入正文首段", () => {
    const editor = createEditor({ type: "doc", content: [block("甲乙", true, [para()])] });
    editor.commands.setTextSelection(3);
    expect(pressKey(editor, "Enter")).toBe(true);

    const first = editor.getJSON().content![0];
    expect(first.content![0]).toMatchObject({ content: [{ type: "text", text: "甲" }] });
    expect(first.content![1].content![0]).toMatchObject({ type: "paragraph", content: [{ type: "text", text: "乙" }] });
    expect(editor.state.selection.$from.parent.textContent).toBe("乙");
    editor.destroy();
  });

  it("内容区正常回车新建普通段落，不再生成子折叠块", () => {
    const editor = createEditor({ type: "doc", content: [block("标题", true, [para("第一行")])] });
    // 标题(2字) 2..4，body 起点 6，段落在 6..11，末尾位置 10
    let paraEnd = 0;
    editor.state.doc.descendants((node, pos) => {
      if (node.type.name === "paragraph") paraEnd = pos + node.nodeSize - 1;
    });
    editor.commands.setTextSelection(paraEnd);
    expect(pressKey(editor, "Enter")).toBe(true);

    const body = editor.getJSON().content![0].content![1].content!;
    expect(body).toHaveLength(2);
    expect(body[0]).toMatchObject({ type: "paragraph", content: [{ type: "text", text: "第一行" }] });
    expect(body[1]).toEqual({ type: "paragraph" });
    expect(body.some((item) => item.type === "collapsibleBlock")).toBe(false);
    expect(editor.state.selection.$from.parent.type.name).toBe("paragraph");
    editor.destroy();
  });

  it("内容区非末段或首段行中回车切分段落且不嵌套折叠块", () => {
    const editor = createEditor({ type: "doc", content: [block("标题", true, [para("甲乙丙")])] });
    let splitPos = 0;
    editor.state.doc.descendants((node, pos) => {
      if (node.type.name === "paragraph") splitPos = pos + 2;
    });
    editor.commands.setTextSelection(splitPos);
    expect(pressKey(editor, "Enter")).toBe(true);

    const body = editor.getJSON().content![0].content![1].content!;
    expect(body).toHaveLength(2);
    expect(body[0]).toMatchObject({ type: "paragraph", content: [{ type: "text", text: "甲" }] });
    expect(body[1]).toMatchObject({ type: "paragraph", content: [{ type: "text", text: "乙丙" }] });
    editor.destroy();
  });

  it("内容区末尾空行再次回车自动跳出折叠块到外部段落", () => {
    const editor = createEditor({ type: "doc", content: [block("标题", true, [para("正文"), para()])] });
    let lastParaPos = 0;
    editor.state.doc.descendants((node, pos) => {
      if (node.type.name === "paragraph" && node.childCount === 0) lastParaPos = pos + 1;
    });
    editor.commands.setTextSelection(lastParaPos);
    expect(pressKey(editor, "Enter")).toBe(true);

    const doc = editor.getJSON().content!;
    expect(doc).toHaveLength(2);
    expect(doc[0].content![1].content).toHaveLength(1);
    expect(doc[1]).toEqual({ type: "paragraph" });
    expect(editor.state.selection.$from.depth).toBe(1);
    expect(editor.state.selection.$from.parent.type.name).toBe("paragraph");
    editor.destroy();
  });

  it("内容区无序列表内按回车正常续写列表项", () => {
    const editor = createEditor({
      type: "doc",
      content: [block("清单", true, [{ type: "bulletList", content: [{ type: "listItem", content: [para("第一条")] }] }])]
    });
    let itemEnd = 0;
    editor.state.doc.descendants((node, pos) => {
      if (node.type.name === "paragraph" && node.textContent === "第一条") itemEnd = pos + node.nodeSize - 1;
    });
    editor.commands.setTextSelection(itemEnd);
    expect(pressKey(editor, "Enter")).toBe(true);

    const listItems = editor.getJSON().content![0].content![1].content![0].content!;
    expect(listItems).toHaveLength(2);
    expect(listItems[1].type).toBe("listItem");
    editor.destroy();
  });

  it("空标题空正文退格删除整块", () => {
    const editor = createEditor({ type: "doc", content: [para("前文"), block("", true, [para()])] });
    let target = 0;
    editor.state.doc.descendants((node, pos) => {
      if (node.type.name === "collapsibleTitle") target = pos + 1;
    });
    editor.commands.setTextSelection(target);
    expect(pressKey(editor, "Backspace")).toBe(true);

    const doc = editor.getJSON().content!;
    expect(doc).toHaveLength(1);
    expect(doc[0]).toMatchObject({ type: "paragraph", content: [{ type: "text", text: "前文" }] });
    editor.destroy();
  });

  it("有字标题行首退格解除折叠保留正文，不吞并进上一折叠块", () => {
    const editor = createEditor({
      type: "doc",
      content: [block("甲", true, [para("甲正文")]), block("乙", true, [para("乙正文")])]
    });
    let target = 0;
    editor.state.doc.descendants((node, pos) => {
      if (node.type.name === "collapsibleTitle" && node.textContent === "乙") target = pos + 1;
    });
    editor.commands.setTextSelection(target);
    expect(pressKey(editor, "Backspace")).toBe(true);

    const doc = editor.getJSON().content!;
    expect(doc).toHaveLength(3);
    expect(doc[0].type).toBe("collapsibleBlock");
    expect(doc[1]).toMatchObject({ type: "paragraph", content: [{ type: "text", text: "乙" }] });
    expect(doc[2]).toMatchObject({ type: "paragraph", content: [{ type: "text", text: "乙正文" }] });
    editor.destroy();
  });

  it("unwrapCollapsibleBlock 命令拆解块并保留光标位置", () => {
    const editor = createEditor({ type: "doc", content: [block("标题", true, [para("内容ABC")])] });
    let bodyCaret = 0;
    editor.state.doc.descendants((node, pos) => {
      if (node.type.name === "paragraph" && node.textContent === "内容ABC") bodyCaret = pos + 3;
    });
    editor.commands.setTextSelection(bodyCaret);
    expect(editor.commands.unwrapCollapsibleBlock()).toBe(true);

    const doc = editor.getJSON().content!;
    expect(doc).toHaveLength(2);
    expect(doc[0]).toMatchObject({ type: "paragraph", content: [{ type: "text", text: "标题" }] });
    expect(doc[1]).toMatchObject({ type: "paragraph", content: [{ type: "text", text: "内容ABC" }] });
    expect(editor.state.selection.$from.parent.textContent).toBe("内容ABC");
    expect(editor.state.selection.$from.parentOffset).toBe(2);
    editor.destroy();
  });

  it("内容区首段空行退格删除该段回标题", () => {
    const editor = createEditor({ type: "doc", content: [block("标题", true, [para()])] });
    editor.commands.setTextSelection(7);
    expect(pressKey(editor, "Backspace")).toBe(true);

    const first = editor.getJSON().content![0];
    expect(first.content![1].content ?? []).toHaveLength(0);
    expect(editor.state.selection.$from.parent.type.name).toBe("collapsibleTitle");
    editor.destroy();
  });

  it("内容区首段有字行首退格并回标题", () => {
    const editor = createEditor({ type: "doc", content: [block("标题", true, [para("正文")])] });
    editor.commands.setTextSelection(7);
    expect(pressKey(editor, "Backspace")).toBe(true);

    const first = editor.getJSON().content![0];
    expect(first.content![0]).toMatchObject({ content: [{ type: "text", text: "标题正文" }] });
    expect(first.content![1].content ?? []).toHaveLength(0);
    editor.destroy();
  });

  it("收起状态下标题按向下方向键直接越过折叠块", () => {
    const editor = createEditor({ type: "doc", content: [block("折叠头", false, [para("隐藏")]), para("下文")] });
    editor.commands.setTextSelection(5);
    expect(pressKey(editor, "ArrowDown")).toBe(true);

    expect(editor.state.selection.$from.parent.type.name).toBe("paragraph");
    expect(editor.state.selection.$from.parent.textContent).toBe("下文");
    editor.destroy();
  });

  it("Ctrl+Enter 逃逸出块，Ctrl+Shift+Enter 切换展开收起", () => {
    const editor = createEditor({ type: "doc", content: [block("甲", true, [para("乙")]), block("丙", false)] });
    let bodyCaret = 0;
    editor.state.doc.descendants((node, pos) => {
      if (node.type.name === "paragraph" && node.textContent === "乙") bodyCaret = pos + 1;
    });
    editor.commands.setTextSelection(bodyCaret);
    expect(pressKey(editor, "Enter", { ctrlKey: true, shiftKey: true })).toBe(true);
    expect(editor.getJSON().content![0].attrs?.open).toBe(false);

    editor.commands.setTextSelection(2);
    expect(pressKey(editor, "Enter", { ctrlKey: true })).toBe(true);
    const doc = editor.getJSON().content!;
    expect(doc[1].type).toBe("paragraph");
    expect(editor.state.selection.$from.parent.type.name).toBe("paragraph");
    editor.destroy();
  });

  it("行首输入 >>> + 空格快速新建默认展开的折叠块", () => {
    const editor = createEditor({ type: "doc", content: [para(">>>")] });
    editor.commands.setTextSelection(4);
    const handled = editor.view.someProp("handleTextInput", (fn) => fn(editor.view, 4, 4, " "));
    expect(handled).toBe(true);

    const doc = editor.getJSON().content!;
    expect(doc).toHaveLength(1);
    expect(doc[0]).toMatchObject({
      type: "collapsibleBlock",
      attrs: { open: true },
      content: [{ type: "collapsibleTitle" }, { type: "collapsibleBody", content: [{ type: "paragraph" }] }]
    });
    expect(editor.state.selection.$from.parent.type.name).toBe("collapsibleTitle");
    editor.destroy();
  });

  it("Tab / Shift-Tab 调整折叠标题嵌套层级且不误伤首个块", () => {
    const editor = createEditor({ type: "doc", content: [block("甲", false), block("乙", false)] });
    editor.commands.setTextSelection(3);
    expect(pressKey(editor, "Tab")).toBeUndefined();

    editor.commands.setTextSelection(9);
    expect(pressKey(editor, "Tab")).toBe(true);
    expect(editor.getJSON().content).toHaveLength(1);
    expect(editor.state.selection.$from.parent.type.name).toBe("collapsibleTitle");

    expect(pressKey(editor, "Tab", { shiftKey: true })).toBe(true);
    expect(editor.getJSON().content).toHaveLength(2);
    editor.destroy();
  });

  it("标题内 Shift+Enter 插入换行", () => {
    const editor = createEditor({ type: "doc", content: [block("甲", false)] });
    editor.commands.setTextSelection(3);
    expect(pressKey(editor, "Enter", { shiftKey: true })).toBe(true);

    const title = editor.getJSON().content![0].content![0];
    expect(title.content?.some((n) => n.type === "hardBreak")).toBe(true);
    editor.destroy();
  });

  it("插入空折叠块后「开始记录」占位符不再叠在块上", () => {
    const empty = createEditor({ type: "doc", content: [{ type: "paragraph" }] });
    expect(empty.view.dom.firstElementChild?.getAttribute("data-placeholder")).toBe("开始记录...");
    empty.destroy();

    const withBlock = createEditor({ type: "doc", content: [block("", true, [para()])] });
    expect(withBlock.view.dom.firstElementChild?.getAttribute("data-placeholder") ?? "").toBe("");
    withBlock.destroy();
  });

  it("菜单定位在底部空间不足时自动上翻且保持在视口边界内", () => {
    expect(
      computeCollapsibleMenuPosition(
        { top: 120, bottom: 146, right: 600 },
        { width: 140, height: 112 },
        { width: 1024, height: 768 }
      )
    ).toEqual({
      left: 460,
      top: 152,
      placement: "bottom"
    });

    expect(
      computeCollapsibleMenuPosition(
        { top: 710, bottom: 736, right: 600 },
        { width: 140, height: 112 },
        { width: 1024, height: 768 }
      )
    ).toEqual({
      left: 460,
      top: 592,
      placement: "top"
    });

    expect(
      computeCollapsibleMenuPosition(
        { top: 40, bottom: 66, right: 80 },
        { width: 140, height: 112 },
        { width: 1024, height: 768 }
      )
    ).toEqual({
      left: 8,
      top: 72,
      placement: "bottom"
    });
  });

  it("嵌套折叠块点击三点菜单会挂载到 .app-shell 顶层弹层，避免被外层裁剪或遮挡", async () => {
    const host = document.createElement("div");
    host.className = "app-shell";
    const wrap = document.createElement("div");
    wrap.className = "editor-wrap";
    host.appendChild(wrap);
    document.body.appendChild(host);

    const editor = createEditor({
      type: "doc",
      content: [block("外层", true, [para("前置文字"), block("内层", true, [para("内层正文")])])]
    });

    const root = createRoot(wrap);
    await act(async () => {
      root.render(createElement(EditorContent, { editor }));
      await Promise.resolve();
      await Promise.resolve();
    });

    const triggers = host.querySelectorAll<HTMLButtonElement>(".collapsible-block-menu-trigger");
    expect(triggers).toHaveLength(2);
    const innerTrigger = triggers[1];

    await act(async () => {
      innerTrigger.click();
      await Promise.resolve();
    });

    const menu = host.querySelector<HTMLElement>(".collapsible-block-menu");
    expect(menu).not.toBeNull();
    expect(menu?.parentElement).toBe(host);
    expect(wrap.contains(menu!)).toBe(false);

    const actionBtn = Array.from(menu!.querySelectorAll("button")).find((btn) => btn.textContent?.includes("收起内容"));
    expect(actionBtn).toBeDefined();
    await act(async () => {
      actionBtn!.click();
      await Promise.resolve();
    });

    const innerJson = editor.getJSON().content?.[0]?.content?.[1]?.content?.[1];
    expect(innerJson?.attrs?.open).toBe(false);
    expect(host.querySelector(".collapsible-block-menu")).toBeNull();

    // 重新打开后：点菜单内部保持打开，点外部关闭，按 Escape 也可关闭
    const outerTrigger = triggers[0];
    outerTrigger.getBoundingClientRect = () =>
      ({ top: window.innerHeight - 40, bottom: window.innerHeight - 14, right: 500, left: 474, width: 26, height: 26, x: 474, y: window.innerHeight - 40, toJSON: () => ({}) }) as DOMRect;
    await act(async () => {
      outerTrigger.click();
      await Promise.resolve();
    });
    const outerMenu = host.querySelector<HTMLElement>(".collapsible-block-menu");
    expect(outerMenu).not.toBeNull();
    expect(outerMenu?.dataset.placement).toBe("top");

    await act(async () => {
      outerMenu!.dispatchEvent(new MouseEvent("mousedown", { bubbles: true }));
      await Promise.resolve();
    });
    expect(host.querySelector(".collapsible-block-menu")).not.toBeNull();

    await act(async () => {
      document.body.dispatchEvent(new MouseEvent("mousedown", { bubbles: true }));
      await Promise.resolve();
    });
    expect(host.querySelector(".collapsible-block-menu")).toBeNull();

    await act(async () => {
      outerTrigger.click();
      await Promise.resolve();
    });
    expect(host.querySelector(".collapsible-block-menu")).not.toBeNull();
    await act(async () => {
      document.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true }));
      await Promise.resolve();
    });
    expect(host.querySelector(".collapsible-block-menu")).toBeNull();

    await act(async () => {
      root.unmount();
      await Promise.resolve();
    });
    editor.destroy();
    host.remove();
  });

  it("expandCollapsibleAncestors 展开嵌套父折叠块，setAllCollapsibleBlocksOpen 批量切换全部折叠块", () => {
    const editor = createEditor({
      type: "doc",
      content: [block("外层", false, [block("内层", false, [para("目标正文")])])]
    });
    let targetPos = 0;
    editor.state.doc.descendants((node, pos) => {
      if (node.type.name === "paragraph" && node.textContent === "目标正文") targetPos = pos + 1;
    });
    const tr = editor.state.tr;
    expect(expandCollapsibleAncestors(tr, targetPos)).toBe(true);
    editor.view.dispatch(tr);
    const outerAfter = editor.getJSON().content?.[0];
    expect(outerAfter?.attrs?.open).toBe(true);
    expect(outerAfter?.content?.[1]?.content?.[0]?.attrs?.open).toBe(true);

    expect(setAllCollapsibleBlocksOpen(editor, false)).toBe(true);
    expect(editor.getJSON().content?.[0]?.attrs?.open).toBe(false);
    expect(setAllCollapsibleBlocksOpen(editor, true)).toBe(true);
    expect(editor.getJSON().content?.[0]?.content?.[1]?.content?.[0]?.attrs?.open).toBe(true);
    editor.destroy();
  });
});
