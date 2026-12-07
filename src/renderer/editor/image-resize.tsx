import { useEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";
import Image from "@tiptap/extension-image";
import { NodeViewWrapper, ReactNodeViewRenderer } from "@tiptap/react";
import type { NodeViewProps } from "@tiptap/react";
import {
  AlignCenter,
  AlignLeft,
  AlignRight,
  Check,
  Copy,
  Download,
  ImageOff,
  Maximize2,
  X
} from "lucide-react";

export type ImageAlign = "left" | "center" | "right";

const WIDTH_PRESETS: Array<{ label: string; ratio: number | null }> = [
  { label: "50%", ratio: 0.5 },
  { label: "75%", ratio: 0.75 },
  { label: "100%", ratio: 1 },
  { label: "重置", ratio: null }
];

const ALIGN_OPTIONS: Array<{ value: ImageAlign; label: string; icon: typeof AlignLeft }> = [
  { value: "left", label: "左对齐", icon: AlignLeft },
  { value: "center", label: "居中对齐", icon: AlignCenter },
  { value: "right", label: "右对齐", icon: AlignRight }
];

export type ImageActionEventDetail = {
  pos: number;
  action: "preview" | "copy" | "edit-caption";
};

export function dispatchImageNodeAction(pos: number, action: ImageActionEventDetail["action"]) {
  window.dispatchEvent(new CustomEvent<ImageActionEventDetail>("suiji:image-action", { detail: { pos, action } }));
}

function ResizableImageView({ node, getPos, updateAttributes }: NodeViewProps) {
  const width = typeof node.attrs.width === "number" ? node.attrs.width : null;
  const src = (node.attrs.src as string) || "";
  const alt = (node.attrs.alt as string) || "";
  const rawAlign = node.attrs.align;
  const align: ImageAlign = rawAlign === "center" || rawAlign === "right" ? rawAlign : "left";
  const caption = typeof node.attrs.caption === "string" ? node.attrs.caption : "";

  const dragRef = useRef<{ startX: number; startW: number } | null>(null);
  const imgRef = useRef<HTMLImageElement | null>(null);
  const captionInputRef = useRef<HTMLInputElement | null>(null);
  const copyActionRef = useRef<() => Promise<void>>(async () => {});

  const [lightboxOpen, setLightboxOpen] = useState(false);
  const [naturalSize, setNaturalSize] = useState<{ w: number; h: number } | null>(null);
  const [copied, setCopied] = useState(false);
  const [draggingWidth, setDraggingWidth] = useState<number | null>(null);
  const [failedSrc, setFailedSrc] = useState<string | null>(null);
  const [editingCaption, setEditingCaption] = useState(false);
  const [captionDraft, setCaptionDraft] = useState("");

  const hasLoadError = !src || failedSrc === src;

  useEffect(() => {
    if (!lightboxOpen) return;
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === "Escape") {
        event.preventDefault();
        setLightboxOpen(false);
      }
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [lightboxOpen]);

  useEffect(() => {
    if (!editingCaption) return;
    const timer = window.setTimeout(() => {
      captionInputRef.current?.focus();
      captionInputRef.current?.select();
    }, 0);
    return () => window.clearTimeout(timer);
  }, [editingCaption]);

  function onResizeStart(event: React.MouseEvent) {
    event.preventDefault();
    event.stopPropagation();
    const startW = width ?? (imgRef.current?.clientWidth || 300);
    dragRef.current = { startX: event.clientX, startW };
    setDraggingWidth(Math.round(startW));
    const onMove = (moveEvent: MouseEvent) => {
      if (!dragRef.current) return;
      const next = Math.max(80, Math.round(dragRef.current.startW + (moveEvent.clientX - dragRef.current.startX)));
      setDraggingWidth(next);
      updateAttributes({ width: next });
    };
    const onUp = () => {
      dragRef.current = null;
      setDraggingWidth(null);
      document.removeEventListener("mousemove", onMove);
      document.removeEventListener("mouseup", onUp);
    };
    document.addEventListener("mousemove", onMove);
    document.addEventListener("mouseup", onUp);
  }

  function applyWidthPreset(ratio: number | null) {
    if (ratio === null) {
      updateAttributes({ width: null });
      return;
    }
    const editorEl = imgRef.current?.closest(".ProseMirror") as HTMLElement | null;
    const containerWidth = editorEl?.clientWidth ? Math.max(240, editorEl.clientWidth - 16) : 640;
    updateAttributes({ width: Math.max(80, Math.round(containerWidth * ratio)) });
  }

  async function copyImage() {
    if (typeof ClipboardItem === "undefined" || !navigator.clipboard?.write) return;
    const markCopied = () => {
      setCopied(true);
      window.setTimeout(() => setCopied(false), 1400);
    };
    const img = imgRef.current;
    if (img && img.naturalWidth > 0) {
      try {
        const canvas = document.createElement("canvas");
        canvas.width = img.naturalWidth;
        canvas.height = img.naturalHeight;
        const ctx = canvas.getContext("2d");
        if (ctx) {
          ctx.drawImage(img, 0, 0);
          const blob = await new Promise<Blob | null>((resolve) => canvas.toBlob(resolve, "image/png"));
          if (blob) {
            await navigator.clipboard.write([new ClipboardItem({ "image/png": blob })]);
            markCopied();
            return;
          }
        }
      } catch {
        // 跨域图画布污染等场景回退到 fetch
      }
    }
    if (!src) return;
    try {
      const response = await fetch(src);
      const blob = await response.blob();
      if (blob.type.startsWith("image/")) {
        await navigator.clipboard.write([new ClipboardItem({ [blob.type]: blob })]);
        markCopied();
      }
    } catch {
      // 剪贴板不可用时静默忽略
    }
  }

  useEffect(() => {
    copyActionRef.current = copyImage;
  });

  useEffect(() => {
    const onImageAction = (event: Event) => {
      const detail = (event as CustomEvent<ImageActionEventDetail>).detail;
      if (!detail || typeof getPos !== "function" || getPos() !== detail.pos) return;
      if (detail.action === "preview") {
        setLightboxOpen(true);
      } else if (detail.action === "copy") {
        void copyActionRef.current();
      } else if (detail.action === "edit-caption") {
        setCaptionDraft(caption);
        setEditingCaption(true);
      }
    };
    window.addEventListener("suiji:image-action", onImageAction);
    return () => window.removeEventListener("suiji:image-action", onImageAction);
  }, [caption, getPos]);

  async function saveImageAs() {
    if (!src) return;
    if (typeof window.suiji?.saveImageAssetAs === "function") {
      try {
        await window.suiji.saveImageAssetAs({
          src,
          suggestedName: caption.trim() || alt.trim() || undefined
        });
        return;
      } catch {
        // 取消或报错时允许回退
      }
    }
    const anchor = document.createElement("a");
    anchor.href = src;
    anchor.download = (caption.trim() || alt.trim() || "suiji-image") + ".png";
    document.body.appendChild(anchor);
    anchor.click();
    anchor.remove();
  }

  function commitCaption() {
    const trimmed = captionDraft.trim();
    updateAttributes({ caption: trimmed, ...(trimmed && !alt ? { alt: trimmed } : {}) });
    setEditingCaption(false);
  }

  return (
    <NodeViewWrapper className="image-block" data-align={align}>
      <div className="image-block-frame">
        <div className="image-block-toolbar" contentEditable={false}>
          {WIDTH_PRESETS.map((preset) => (
            <button
              key={preset.label}
              type="button"
              onMouseDown={(event) => {
                event.preventDefault();
                event.stopPropagation();
              }}
              onClick={(event) => {
                event.stopPropagation();
                applyWidthPreset(preset.ratio);
              }}
            >
              {preset.label}
            </button>
          ))}
          <span className="image-toolbar-sep" aria-hidden="true" />
          {ALIGN_OPTIONS.map(({ value, label, icon: Icon }) => (
            <button
              key={value}
              type="button"
              className={align === value ? "is-active" : undefined}
              title={label}
              aria-label={label}
              onMouseDown={(event) => {
                event.preventDefault();
                event.stopPropagation();
              }}
              onClick={(event) => {
                event.stopPropagation();
                updateAttributes({ align: value });
              }}
            >
              <Icon size={12} />
            </button>
          ))}
          <span className="image-toolbar-sep" aria-hidden="true" />
          <button
            type="button"
            title="大图预览"
            aria-label="大图预览"
            onMouseDown={(event) => {
              event.preventDefault();
              event.stopPropagation();
            }}
            onClick={(event) => {
              event.stopPropagation();
              if (!hasLoadError) setLightboxOpen(true);
            }}
            disabled={hasLoadError}
          >
            <Maximize2 size={12} />
          </button>
        </div>

        {hasLoadError ? (
          <div className="image-load-error" contentEditable={false}>
            <ImageOff size={20} aria-hidden="true" />
            <span>图片加载失败</span>
            <small>{src || "缺少图片地址"}</small>
          </div>
        ) : (
          <img
            ref={imgRef}
            src={src}
            alt={alt || caption}
            style={{ width: width ? `${width}px` : undefined }}
            draggable={false}
            onLoad={(event) => {
              const target = event.currentTarget;
              if (failedSrc === src) setFailedSrc(null);
              if (target.naturalWidth && target.naturalHeight) {
                setNaturalSize({ w: target.naturalWidth, h: target.naturalHeight });
              }
            }}
            onError={() => setFailedSrc(src || "__empty__")}
            onDoubleClick={() => setLightboxOpen(true)}
          />
        )}

        {draggingWidth !== null ? (
          <span className="image-width-badge" contentEditable={false}>
            {draggingWidth} px
          </span>
        ) : null}

        {!hasLoadError ? (
          <span
            className="image-resize-handle"
            contentEditable={false}
            title="拖动调整宽度"
            onMouseDown={onResizeStart}
          />
        ) : null}

        {editingCaption ? (
          <div className="image-caption-edit" contentEditable={false}>
            <input
              ref={captionInputRef}
              value={captionDraft}
              placeholder="输入图片说明（回车保存，Esc 取消）"
              onChange={(event) => setCaptionDraft(event.target.value)}
              onKeyDown={(event) => {
                if (event.key === "Enter") {
                  event.preventDefault();
                  commitCaption();
                } else if (event.key === "Escape") {
                  event.preventDefault();
                  setEditingCaption(false);
                }
              }}
              onBlur={commitCaption}
            />
          </div>
        ) : caption.trim() ? (
          <figcaption
            className="image-caption"
            contentEditable={false}
            title="双击编辑图片说明"
            onDoubleClick={(event) => {
              event.stopPropagation();
              setCaptionDraft(caption);
              setEditingCaption(true);
            }}
          >
            {caption}
          </figcaption>
        ) : null}
      </div>

      {lightboxOpen && !hasLoadError
        ? createPortal(
            <div
              className="image-lightbox-backdrop"
              role="dialog"
              aria-modal="true"
              aria-label="图片预览"
              onClick={() => setLightboxOpen(false)}
            >
              <div className="image-lightbox-panel" onClick={(event) => event.stopPropagation()}>
                <div className="image-lightbox-bar">
                  <span className="image-lightbox-meta">
                    {caption || alt || "图片预览"}
                    {naturalSize ? ` · ${naturalSize.w} × ${naturalSize.h}` : ""}
                  </span>
                  <div className="image-lightbox-actions">
                    <button type="button" onClick={() => void copyImage()}>
                      {copied ? <Check size={14} /> : <Copy size={14} />}
                      {copied ? "已复制" : "复制图片"}
                    </button>
                    <button type="button" onClick={() => void saveImageAs()}>
                      <Download size={14} />
                      另存为...
                    </button>
                    <button type="button" onClick={() => setLightboxOpen(false)} aria-label="关闭预览">
                      <X size={15} />
                    </button>
                  </div>
                </div>
                <img src={src} alt={alt || caption} className="image-lightbox-img" draggable={false} />
              </div>
            </div>,
            document.body
          )
        : null}
    </NodeViewWrapper>
  );
}

export const ResizableImageExtension = Image.extend({
  addAttributes() {
    return {
      ...this.parent?.(),
      width: {
        default: null,
        parseHTML: (element) => {
          const value = element.getAttribute("width");
          const parsed = value ? Number.parseInt(value, 10) : Number.NaN;
          return Number.isFinite(parsed) ? parsed : null;
        },
        renderHTML: (attributes) => (attributes.width ? { width: attributes.width } : {})
      },
      align: {
        default: null,
        parseHTML: (element) => {
          const raw = element.getAttribute("data-align");
          return raw === "center" || raw === "right" || raw === "left" ? raw : null;
        },
        renderHTML: (attributes) => (attributes.align ? { "data-align": attributes.align } : {})
      },
      caption: {
        default: "",
        parseHTML: (element) => element.getAttribute("data-caption") || "",
        renderHTML: (attributes) => (attributes.caption ? { "data-caption": attributes.caption } : {})
      }
    };
  },
  addNodeView() {
    return ReactNodeViewRenderer(ResizableImageView);
  }
});
