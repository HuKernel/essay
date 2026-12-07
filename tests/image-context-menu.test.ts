// @vitest-environment jsdom
import { act, createElement, createRef } from "react";
import { createRoot } from "react-dom/client";
import { describe, expect, it, vi } from "vitest";
import { Editor } from "@tiptap/react";
import StarterKit from "@tiptap/starter-kit";
import { EditorArea } from "../src/renderer/components/EditorArea";
import { CollapsibleBlockExtensions } from "../src/renderer/editor/collapsible-block";
import { ResizableImageExtension } from "../src/renderer/editor/image-resize";
import { toMarkdown } from "../src/shared/markdown";

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

// jsdom 无布局 API，给 ProseMirror focus/scrollIntoView 补齐最小几何桩，避免异步清理阶段抛错
for (const proto of [window.Element.prototype, window.Text.prototype, window.Range.prototype]) {
  const target = proto as unknown as Record<string, unknown>;
  target.getClientRects ??= function () {
    return [];
  };
  target.getBoundingClientRect ??= function () {
    return { left: 0, top: 0, right: 0, bottom: 0, width: 0, height: 0, x: 0, y: 0 };
  };
}
window.HTMLElement.prototype.scrollIntoView ??= function () {};

describe("图片右键菜单与多图扩展", () => {
  it("右键点击图片（含折叠块内嵌套图片）能精准弹出图片菜单并调整对齐与宽度", async () => {
    const host = document.createElement("div");
    document.body.appendChild(host);
    const editorWrapRef = createRef<HTMLDivElement>();
    const imageInputRef = createRef<HTMLInputElement>();

    const editor = new Editor({
      extensions: [
        StarterKit.configure({ trailingNode: false }),
        ...CollapsibleBlockExtensions,
        ResizableImageExtension.configure({ inline: false, allowBase64: true })
      ],
      content: {
        type: "doc",
        content: [
          {
            type: "collapsibleBlock",
            attrs: { open: true },
            content: [
              { type: "collapsibleTitle", content: [{ type: "text", text: "分组" }] },
              {
                type: "collapsibleBody",
                content: [
                  {
                    type: "image",
                    attrs: { src: "suiji-asset://sample-123.png", alt: "示例图", caption: "架构图" }
                  }
                ]
              }
            ]
          }
        ]
      }
    });

    const onSaveImageAs = vi.fn();
    const onRevealImageAsset = vi.fn();
    const onSetNoteCoverFromImage = vi.fn();
    const onReplaceImage = vi.fn();
    const onEditImageUrl = vi.fn();

    const root = createRoot(host);
    await act(async () => {
      root.render(
        createElement(EditorArea, {
          editor,
          editorWrapRef,
          imageInputRef,
          trashed: false,
          noteId: "note-1",
          onHoverBlock: vi.fn(),
          onLeave: vi.fn(),
          onFocusEnd: vi.fn(),
          onFocus: vi.fn(),
          onImageChosen: vi.fn(),
          onImagesChosen: vi.fn(),
          onEditLink: vi.fn(),
          onOpenFormat: vi.fn(),
          onReplaceImage,
          onEditImageUrl,
          onSetNoteCoverFromImage,
          onSaveImageAs,
          onRevealImageAsset,
          onPromoteToSubpage: vi.fn()
        })
      );
      await Promise.resolve();
    });

    const input = host.querySelector<HTMLInputElement>('input[type="file"]');
    expect(input?.multiple).toBe(true);

    const imgEl = host.querySelector<HTMLImageElement>(".image-block img");
    expect(imgEl).not.toBeNull();

    await act(async () => {
      imgEl!.dispatchEvent(new MouseEvent("contextmenu", { bubbles: true, cancelable: true, clientX: 120, clientY: 140 }));
      await Promise.resolve();
    });

    const menu = host.querySelector<HTMLElement>(".block-ctx-menu");
    expect(menu).not.toBeNull();
    const labels = Array.from(menu!.querySelectorAll("button")).map((b) => b.textContent?.trim() || b.getAttribute("aria-label") || "");
    expect(labels).toContain("查看大图");
    expect(labels).toContain("复制图片");
    expect(labels).toContain("另存为...");
    expect(labels).toContain("在文件夹中显示");
    expect(labels).toContain("设为当前笔记封面");
    expect(labels).toContain("编辑图注说明");
    expect(labels).toContain("替换本地图片...");
    expect(labels).toContain("更换图片链接...");
    expect(labels).toContain("删除图片");
    // 嵌套在折叠块内的图片不展示顶级移动按钮
    expect(labels).not.toContain("提升为子页面");

    const centerBtn = menu!.querySelector<HTMLButtonElement>('button[aria-label="居中对齐"]');
    await act(async () => {
      centerBtn!.click();
      await Promise.resolve();
    });

    let imgAlign: string | null = null;
    editor.state.doc.descendants((node) => {
      if (node.type.name === "image") imgAlign = node.attrs.align;
    });
    expect(imgAlign).toBe("center");

    await act(async () => {
      await new Promise((resolve) => setTimeout(resolve, 20));
      root.unmount();
      await Promise.resolve();
    });
    editor.destroy();
    host.remove();
  });

  it("toMarkdown 在 alt 为空时回退导出 caption 说明", () => {
    const md = toMarkdown({
      type: "doc",
      content: [{ type: "image", attrs: { src: "https://example.com/pic.png", alt: "", caption: "系统架构图" } }]
    });
    expect(md).toBe("![系统架构图](https://example.com/pic.png)\n");
  });
});
