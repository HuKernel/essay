// @vitest-environment jsdom
import { act, createElement } from "react";
import { createRoot } from "react-dom/client";
import { describe, expect, it } from "vitest";
import { Editor, EditorContent } from "@tiptap/react";
import StarterKit from "@tiptap/starter-kit";
import Highlight from "@tiptap/extension-highlight";
import {
  buildFtsQuery,
  escapeSqlLike,
  extractMatchSnippet,
  needsSubstringFallback
} from "../src/shared/search";
import { findMatchesInDoc } from "../src/renderer/utils/find";
import { CODE_COLLAPSE_LINE_LIMIT, CodeBlockExtension } from "../src/renderer/editor/code-block";
import { lowlight } from "../src/renderer/editor/code-highlight";

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

describe("search helpers", () => {
  it("escapes SQL LIKE wildcards and detects CJK/substring queries", () => {
    expect(escapeSqlLike("100%_test\\a")).toBe("100\\%\\_test\\\\a");
    expect(buildFtsQuery('alpha "beta"')).toBe('"alpha" AND """beta"""');
    expect(needsSubstringFallback("数据库索引")).toBe(true);
    expect(needsSubstringFallback("a")).toBe(false);
    expect(needsSubstringFallback("ab")).toBe(true);
  });

  it("extracts contextual match snippets around matched tokens", () => {
    const text =
      "这是一段很长的前置说明文字用于测试上下文截断效果，中间出现核心关键词数据库索引优化，后面还有更多补充描述内容以及额外的说明文字用于验证尾部省略号。";
    const snippet = extractMatchSnippet(text, "索引优化", 28);
    expect(snippet).toContain("索引优化");
    expect(snippet.startsWith("…")).toBe(true);
    expect(snippet.endsWith("…")).toBe(true);
    expect(extractMatchSnippet("完全无关的段落", "不存在")).toBe("");
  });
});

describe("in-document find across marks and collapsed blocks", () => {
  it("matches phrases spanning bold and highlight mark boundaries", () => {
    const editor = new Editor({
      extensions: [StarterKit, Highlight],
      content: {
        type: "doc",
        content: [
          {
            type: "paragraph",
            content: [
              { type: "text", text: "Hello " },
              { type: "text", text: "data", marks: [{ type: "bold" }] },
              { type: "text", text: "base", marks: [{ type: "highlight" }] },
              { type: "text", text: " world" }
            ]
          },
          {
            type: "paragraph",
            content: [
              { type: "text", text: "split" },
              { type: "hardBreak" },
              { type: "text", text: "line" }
            ]
          }
        ]
      }
    });

    const plain = findMatchesInDoc(editor.state.doc, "database", false);
    expect(plain).toHaveLength(1);
    expect(editor.state.doc.textBetween(plain[0].from, plain[0].to)).toBe("database");

    const regexMatches = findMatchesInDoc(editor.state.doc, "(data)(base)", true);
    expect(regexMatches).toHaveLength(1);
    expect(regexMatches[0].captures).toEqual(["data", "base"]);

    // 硬换行两侧不应错误连成一片匹配
    expect(findMatchesInDoc(editor.state.doc, "splitline", false)).toHaveLength(0);
    editor.destroy();
  });

  it("expands a collapsed code block when targeted by suiji:expand-code-block", async () => {
    const host = document.createElement("div");
    document.body.appendChild(host);
    const lines = Array.from({ length: CODE_COLLAPSE_LINE_LIMIT + 2 }, (_, i) =>
      i === CODE_COLLAPSE_LINE_LIMIT ? "targetNeedleHere()" : `const line${i} = ${i};`
    ).join("\n");
    const editor = new Editor({
      extensions: [
        StarterKit.configure({ codeBlock: false }),
        CodeBlockExtension.configure({ lowlight, defaultLanguage: null })
      ],
      content: {
        type: "doc",
        content: [{ type: "codeBlock", content: [{ type: "text", text: lines }] }]
      }
    });
    const root = createRoot(host);
    await act(async () => {
      root.render(createElement(EditorContent, { editor }));
    });

    try {
      const wrapper = host.querySelector(".code-block");
      expect(wrapper?.classList.contains("is-collapsed")).toBe(true);
      const matches = findMatchesInDoc(editor.state.doc, "targetNeedleHere", false);
      expect(matches).toHaveLength(1);
      const $pos = editor.state.doc.resolve(matches[0].from);
      const codePos = $pos.before(1);
      await act(async () => {
        window.dispatchEvent(new CustomEvent("suiji:expand-code-block", { detail: { pos: codePos } }));
      });
      expect(wrapper?.classList.contains("is-collapsed")).toBe(false);
    } finally {
      act(() => root.unmount());
      editor.destroy();
      host.remove();
    }
  });
});
