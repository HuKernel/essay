import { useEffect, useId, useRef, useState } from "react";
import CodeBlockLowlight from "@tiptap/extension-code-block-lowlight";
import { NodeViewContent, NodeViewWrapper, ReactNodeViewRenderer } from "@tiptap/react";

const PreViewContent = NodeViewContent<"pre">;
import type { NodeViewProps } from "@tiptap/react";
import { Check, ChevronDown, ChevronRight, Copy } from "lucide-react";
import { ensureCodeHighlightLanguagesLoaded, isCodeHighlightLoaded } from "./code-highlight-core";

export const CODE_COLLAPSE_LINE_LIMIT = 20;

// lowlight common 里使用频率最高的语言；空值表示自动检测
const CODE_LANGUAGES: Array<[string, string]> = [
  ["", "自动"],
  ["plaintext", "纯文本"],
  ["mermaid", "Mermaid 图表"],
  ["javascript", "JavaScript"],
  ["typescript", "TypeScript"],
  ["python", "Python"],
  ["java", "Java"],
  ["c", "C"],
  ["cpp", "C++"],
  ["csharp", "C#"],
  ["go", "Go"],
  ["rust", "Rust"],
  ["php", "PHP"],
  ["ruby", "Ruby"],
  ["sql", "SQL"],
  ["json", "JSON"],
  ["yaml", "YAML"],
  ["bash", "Bash"],
  ["html", "HTML"],
  ["css", "CSS"],
  ["xml", "XML"],
  ["markdown", "Markdown"]
];

export const MERMAID_SECURITY_LEVEL = "strict" as const;

let mermaidRenderSeq = 0;

/** 复制来的图源码常带统一缩进，mermaid 解析对行首空格敏感，先去掉公共缩进 */
function dedentMermaid(source: string) {
  const lines = source.replace(/\t/g, "  ").split("\n");
  const indents = lines
    .filter((line) => line.trim().length > 0)
    .map((line) => {
      const match = /^\s*/.exec(line);
      return match ? match[0].length : 0;
    });
  const common = indents.length > 0 ? Math.min(...indents) : 0;
  return lines.map((line) => (line.trim().length > 0 ? line.slice(common) : line)).join("\n").trim();
}

function MermaidPreview({ source }: { source: string }) {
  const [renderResult, setRenderResult] = useState<{ source: string; svg: string; error: string }>({
    source: "",
    svg: "",
    error: ""
  });
  const reactId = useId();
  const trimmed = dedentMermaid(source);

  useEffect(() => {
    if (!trimmed) {
      return;
    }
    let cancelled = false;
    const timer = window.setTimeout(async () => {
      try {
        const mermaid = (await import("mermaid")).default;
        const dark = document.querySelector(".app-shell")?.classList.contains("theme-dark") ?? false;
        // loose 允许 htmlLabels 等特性，避免部分图型在 strict 下误报语法错误
        mermaid.initialize({ startOnLoad: false, securityLevel: MERMAID_SECURITY_LEVEL, theme: dark ? "dark" : "default" });
        mermaidRenderSeq += 1;
        const { svg: rendered } = await mermaid.render(`suiji-mmd-${reactId.replace(/[^a-zA-Z0-9]/g, "")}-${mermaidRenderSeq}`, trimmed);
        if (!cancelled) {
          setRenderResult({ source: trimmed, svg: rendered, error: "" });
        }
      } catch (renderError) {
        if (!cancelled) {
          setRenderResult({
            source: trimmed,
            svg: "",
            error: renderError instanceof Error ? renderError.message : String(renderError)
          });
        }
      }
    }, 400);
    return () => {
      cancelled = true;
      window.clearTimeout(timer);
    };
  }, [trimmed, reactId]);

  if (!trimmed) return null;
  const activeResult = renderResult.source === trimmed ? renderResult : null;
  const svg = activeResult?.svg ?? "";
  const error = activeResult?.error ?? "";
  return (
    <div className="mermaid-preview" contentEditable={false} aria-label="Mermaid 图表预览">
      {svg ? <div dangerouslySetInnerHTML={{ __html: svg }} /> : null}
      {error ? <p className="mermaid-error">图表语法错误：{error}</p> : null}
      {!svg && !error ? <p className="mermaid-loading">渲染中…</p> : null}
    </div>
  );
}

function stopButtonEvent(event: React.MouseEvent) {
  event.preventDefault();
  event.stopPropagation();
}

function CodeBlockView({ node, getPos, updateAttributes, editor }: NodeViewProps) {
  const [copied, setCopied] = useState(false);
  const [menuOpen, setMenuOpen] = useState(false);
  const languageWrapRef = useRef<HTMLDivElement | null>(null);
  const lineCount = node.textContent ? node.textContent.split("\n").length : 1;
  // 超过阈值时默认折叠（仅在初次挂载时判定，避免正在输入新行时突然收起）
  const [collapsed, setCollapsed] = useState(() => lineCount > CODE_COLLAPSE_LINE_LIMIT);
  const language = typeof node.attrs.language === "string" ? node.attrs.language : "";
  const currentLabel = CODE_LANGUAGES.find(([value]) => value === language)?.[1] ?? "自动";

  useEffect(() => {
    if (language === "mermaid" || isCodeHighlightLoaded()) return;
    let cancelled = false;
    void ensureCodeHighlightLanguagesLoaded().then((justLoaded) => {
      if (cancelled || !justLoaded || typeof getPos !== "function") return;
      const pos = getPos();
      if (typeof pos !== "number") return;
      const currentNode = editor.state.doc.nodeAt(pos);
      if (!currentNode || currentNode.type.name !== node.type.name) return;
      editor.view.dispatch(
        editor.state.tr
          .setNodeMarkup(pos, undefined, { ...currentNode.attrs })
          .setMeta("addToHistory", false)
          .setMeta("suijiHighlightRefresh", true)
      );
    });
    return () => {
      cancelled = true;
    };
  }, [editor, getPos, language, node.type.name]);

  useEffect(() => {
    const onExpand = (event: Event) => {
      const targetPos = (event as CustomEvent<{ pos?: number }>).detail?.pos;
      if (typeof targetPos === "number" && typeof getPos === "function" && getPos() === targetPos) {
        setCollapsed(false);
      }
    };
    window.addEventListener("suiji:expand-code-block", onExpand);
    return () => window.removeEventListener("suiji:expand-code-block", onExpand);
  }, [getPos]);

  useEffect(() => {
    if (!menuOpen) return;
    const onMouseDown = (event: MouseEvent) => {
      const target = event.target;
      if (target instanceof Node && languageWrapRef.current?.contains(target)) return;
      setMenuOpen(false);
    };
    document.addEventListener("mousedown", onMouseDown, true);
    return () => document.removeEventListener("mousedown", onMouseDown, true);
  }, [menuOpen]);

  async function copyCode() {
    try {
      await navigator.clipboard.writeText(node.textContent);
      setCopied(true);
      window.setTimeout(() => setCopied(false), 1200);
    } catch {
      // 剪贴板不可用时不打断编辑
    }
  }

  function pickLanguage(value: string) {
    setMenuOpen(false);
    updateAttributes({ language: value || null });
  }

  return (
    <NodeViewWrapper className={collapsed ? "code-block is-collapsed" : "code-block"}>
      <div className="code-block-header" contentEditable={false}>
        <div ref={languageWrapRef} className="code-block-language-wrap">
          <button
            type="button"
            className={menuOpen ? "code-block-language is-open" : "code-block-language"}
            aria-label="代码语言"
            aria-expanded={menuOpen}
            onMouseDown={stopButtonEvent}
            onClick={(event) => {
              event.stopPropagation();
              setMenuOpen((current) => !current);
            }}
          >
            {currentLabel}
            <ChevronDown size={12} />
          </button>
          {menuOpen ? (
            <div className="code-block-language-menu" role="listbox" aria-label="选择代码语言">
              {CODE_LANGUAGES.map(([value, label]) => (
                <button
                  key={value || "auto"}
                  type="button"
                  role="option"
                  aria-selected={value === language}
                  className={value === language ? "is-active" : ""}
                  onMouseDown={stopButtonEvent}
                  onClick={(event) => {
                    event.stopPropagation();
                    pickLanguage(value);
                  }}
                >
                  {label}
                </button>
              ))}
            </div>
          ) : null}
        </div>
        <div className="code-block-actions">
          <button
            type="button"
            className="code-block-toggle"
            aria-label={collapsed ? "展开代码" : "折叠代码"}
            aria-expanded={!collapsed}
            onMouseDown={stopButtonEvent}
            onClick={(event) => {
              event.stopPropagation();
              setCollapsed((current) => !current);
            }}
          >
            {collapsed ? <ChevronRight size={13} /> : <ChevronDown size={13} />}
            {collapsed ? `展开 (${lineCount} 行)` : "折叠"}
          </button>
          <button
            type="button"
            className="code-block-copy"
            aria-label="复制代码"
            onMouseDown={stopButtonEvent}
            onClick={(event) => {
              event.stopPropagation();
              void copyCode();
            }}
          >
            {copied ? <Check size={13} /> : <Copy size={13} />}
            {copied ? "已复制" : "复制"}
          </button>
        </div>
      </div>
      {language === "mermaid" && !collapsed ? <MermaidPreview source={node.textContent} /> : null}
      {collapsed ? (
        <button
          type="button"
          className="code-block-collapsed-hint"
          contentEditable={false}
          onMouseDown={stopButtonEvent}
          onClick={(event) => {
            event.stopPropagation();
            setCollapsed(false);
          }}
        >
          代码已折叠 · 共 {lineCount} 行 · 点击展开
        </button>
      ) : null}
      <PreViewContent as="pre" />
    </NodeViewWrapper>
  );
}

export const CodeBlockExtension = CodeBlockLowlight.extend({
  addNodeView() {
    return ReactNodeViewRenderer(CodeBlockView, {
      // 工具头里的事件必须拦下，否则 ProseMirror 抢焦点，菜单一打开就被关掉
      stopEvent: ({ event }) =>
        event.target instanceof Element &&
        Boolean(event.target.closest(".code-block-header, .code-block-collapsed-hint"))
    });
  }
});
