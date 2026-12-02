// @vitest-environment jsdom
import { act, createElement } from "react";
import { createRoot } from "react-dom/client";
import { describe, expect, it, vi } from "vitest";
import { Editor, EditorContent } from "@tiptap/react";
import StarterKit from "@tiptap/starter-kit";
import { CODE_COLLAPSE_LINE_LIMIT, CodeBlockExtension, MERMAID_SECURITY_LEVEL } from "../src/renderer/editor/code-block";
import { lowlight } from "../src/renderer/editor/code-highlight";

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

async function mountCodeBlock(text: string) {
  const host = document.createElement("div");
  document.body.appendChild(host);
  const onFocusWrap = vi.fn();
  const editor = new Editor({
    extensions: [
      StarterKit.configure({ codeBlock: false }),
      CodeBlockExtension.configure({ lowlight, defaultLanguage: null })
    ],
    content: {
      type: "doc",
      content: [{ type: "codeBlock", content: [{ type: "text", text }] }]
    }
  });
  const root = createRoot(host);
  await act(async () => {
    root.render(createElement("div", { onClick: onFocusWrap }, createElement(EditorContent, { editor })));
  });
  return {
    host,
    editor,
    onFocusWrap,
    cleanup: () => {
      act(() => root.unmount());
      editor.destroy();
      host.remove();
    }
  };
}

describe("code block", () => {
  it("renders untrusted diagrams in strict mode", () => {
    expect(MERMAID_SECURITY_LEVEL).toBe("strict");
  });

  it("renders body inside <pre> and lets expanded blocks pick language without triggering wrapper focus", async () => {
    const { host, editor, onFocusWrap, cleanup } = await mountCodeBlock('{"ok": true}');
    try {
      expect(host.querySelector(".code-block > pre")).not.toBeNull();
      expect(host.querySelector(".code-block")?.classList.contains("is-collapsed")).toBe(false);

      const langButton = host.querySelector<HTMLButtonElement>(".code-block-language");
      expect(langButton).not.toBeNull();
      await act(async () => {
        langButton!.dispatchEvent(new MouseEvent("mousedown", { bubbles: true, cancelable: true }));
        langButton!.click();
      });

      const jsonOption = Array.from(host.querySelectorAll<HTMLButtonElement>(".code-block-language-menu button")).find(
        (button) => button.textContent === "JSON"
      );
      expect(jsonOption).toBeDefined();
      await act(async () => {
        jsonOption!.dispatchEvent(new MouseEvent("mousedown", { bubbles: true, cancelable: true }));
        jsonOption!.click();
      });

      expect(editor.getJSON().content?.[0]?.attrs?.language).toBe("json");
      expect(onFocusWrap).not.toHaveBeenCalled();
    } finally {
      cleanup();
    }
  });

  it("auto-collapses long code blocks and keeps language selection working after expanding", async () => {
    const lines = Array.from({ length: CODE_COLLAPSE_LINE_LIMIT + 3 }, (_, index) => `line ${index + 1}`).join("\n");
    const { host, editor, onFocusWrap, cleanup } = await mountCodeBlock(lines);
    try {
      const wrapper = host.querySelector(".code-block");
      expect(wrapper?.classList.contains("is-collapsed")).toBe(true);

      const toggleButton = host.querySelector<HTMLButtonElement>(".code-block-toggle");
      expect(toggleButton).not.toBeNull();
      await act(async () => {
        toggleButton!.click();
      });
      expect(wrapper?.classList.contains("is-collapsed")).toBe(false);

      const langButton = host.querySelector<HTMLButtonElement>(".code-block-language")!;
      await act(async () => {
        langButton.click();
      });
      const pythonOption = Array.from(host.querySelectorAll<HTMLButtonElement>(".code-block-language-menu button")).find(
        (button) => button.textContent === "Python"
      );
      expect(pythonOption).toBeDefined();
      await act(async () => {
        pythonOption!.click();
      });

      expect(editor.getJSON().content?.[0]?.attrs?.language).toBe("python");
      expect(onFocusWrap).not.toHaveBeenCalled();
    } finally {
      cleanup();
    }
  });
});
