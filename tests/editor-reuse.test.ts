// @vitest-environment jsdom
import { describe, expect, it } from "vitest";
import { Editor } from "@tiptap/react";
import { EditorState } from "@tiptap/pm/state";
import StarterKit from "@tiptap/starter-kit";
import { CollapsibleBlockExtensions } from "../src/renderer/editor/collapsible-block";
import { interactiveBlocksKey } from "../src/renderer/editor/interactive-blocks";

describe("single editor instance reuse across notes", () => {
  it("resets undo history and plugin state cleanly via EditorState.create without recreating Editor", () => {
    const editor = new Editor({
      extensions: [StarterKit.configure({ trailingNode: false }), ...CollapsibleBlockExtensions],
      content: { type: "doc", content: [{ type: "paragraph", content: [{ type: "text", text: "第一篇" }] }] }
    });

    editor.commands.setTextSelection(4);
    editor.commands.insertContent("追加");
    expect(editor.getText()).toBe("第一篇追加");

    // 切换到第二篇文档时复用同一个 Editor，仅替换 EditorState
    const nextDoc = editor.schema.nodeFromJSON({
      type: "doc",
      content: [{ type: "paragraph", content: [{ type: "text", text: "第二篇正文" }] }]
    });
    const nextState = EditorState.create({
      schema: editor.state.schema,
      doc: nextDoc,
      plugins: editor.state.plugins
    });
    editor.view.updateState(nextState);

    expect(editor.getText()).toBe("第二篇正文");
    // 撤销栈已重置：不会把第一篇的修改撤回或清空第二篇初始内容
    expect(editor.can().undo()).toBe(false);
    expect(interactiveBlocksKey.getState(editor.state) ?? { hoverPos: -1, anchorPos: -1 }).toEqual({
      hoverPos: -1,
      anchorPos: -1
    });

    // 第二篇内部的新编辑仍可正常撤销
    editor.commands.setTextSelection(6);
    editor.commands.insertContent("!");
    expect(editor.getText()).toBe("第二篇正文!");
    expect(editor.can().undo()).toBe(true);
    editor.commands.undo();
    expect(editor.getText()).toBe("第二篇正文");

    editor.destroy();
  });
});
