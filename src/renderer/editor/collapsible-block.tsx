import { useEffect, useLayoutEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { InputRule, Node as TiptapNode, mergeAttributes } from "@tiptap/core";
import { NodeViewContent, NodeViewWrapper, ReactNodeViewRenderer } from "@tiptap/react";
import type { Editor, NodeViewProps } from "@tiptap/react";
import { Fragment } from "@tiptap/pm/model";
import type { Node as ProseMirrorNode, Schema } from "@tiptap/pm/model";
import { Plugin, PluginKey, Selection, TextSelection } from "@tiptap/pm/state";
import type { EditorState, Transaction } from "@tiptap/pm/state";
import { Boxes, ChevronDown, ChevronsDown, ChevronsUp, GripVertical, MoreHorizontal, Trash2 } from "lucide-react";

declare module "@tiptap/core" {
  interface Commands<ReturnType> {
    collapsibleBlock: {
      /** 在当前位置插入默认展开且带首段正文的折叠块 */
      insertCollapsibleBlock: () => ReturnType;
      /** 解除折叠外壳，保留标题（转为普通段落）与内容区子块 */
      unwrapCollapsibleBlock: (pos?: number) => ReturnType;
      /** 切换当前折叠块展开/收起状态 */
      toggleCollapsibleOpen: () => ReturnType;
    };
  }
}

function isSingleEmptyParagraph(body: ProseMirrorNode | null | undefined): boolean {
  return Boolean(body && body.childCount === 1 && body.firstChild?.type.name === "paragraph" && body.firstChild.childCount === 0);
}

function isBodyVisuallyEmpty(body: ProseMirrorNode | null | undefined): boolean {
  return !body || body.childCount === 0 || isSingleEmptyParagraph(body);
}

function buildCollapsibleBlockNode(
  schema: Schema,
  open = true,
  titleContent?: Fragment | ProseMirrorNode | readonly ProseMirrorNode[] | null,
  withInitialParagraph = true
) {
  const titleNode = schema.nodes.collapsibleTitle.create(null, titleContent ?? undefined);
  const bodyNode = withInitialParagraph
    ? schema.nodes.collapsibleBody.create(null, [schema.nodes.paragraph.create()])
    : schema.nodes.collapsibleBody.create();
  return schema.nodes.collapsibleBlock.create({ open }, [titleNode, bodyNode]);
}

/** 选区在折叠块标题内时，返回所属块的位置信息 */
function findTitleContext(state: EditorState) {
  const { $from, empty } = state.selection;
  if (!empty || $from.parent.type.name !== "collapsibleTitle" || $from.depth < 2) return null;
  const blockDepth = $from.depth - 1;
  const block = $from.node(blockDepth);
  if (block.type.name !== "collapsibleBlock") return null;
  return { block, blockPos: $from.before(blockDepth), blockDepth, offset: $from.parentOffset };
}

/** 选区在内容区直属段落内时，返回段落与所属块的位置信息 */
function findBodyParagraphContext(state: EditorState) {
  const { $from, empty } = state.selection;
  if (!empty || $from.parent.type.name !== "paragraph" || $from.depth < 3) return null;
  const bodyDepth = $from.depth - 1;
  if ($from.node(bodyDepth).type.name !== "collapsibleBody") return null;
  const blockDepth = bodyDepth - 1;
  const block = $from.node(blockDepth);
  if (block.type.name !== "collapsibleBlock") return null;
  return {
    para: $from.parent,
    paraPos: $from.before($from.depth),
    paraIndex: $from.index(bodyDepth),
    body: $from.node(bodyDepth),
    bodyPos: $from.before(bodyDepth),
    block,
    blockPos: $from.before(blockDepth)
  };
}

/** 选区在任意折叠块内部时，返回最近的折叠块 */
function findEnclosingBlock(state: EditorState) {
  const { $from } = state.selection;
  for (let depth = $from.depth; depth > 0; depth -= 1) {
    if ($from.node(depth).type.name === "collapsibleBlock") {
      return { block: $from.node(depth), blockPos: $from.before(depth) };
    }
  }
  return null;
}

/** 将折叠块原地拆解为普通段落 + 正文子块，保留文字与光标位置 */
function unwrapCollapsibleInTransaction(
  tr: Transaction,
  schema: Schema,
  blockPos: number,
  block: ProseMirrorNode,
  mode: { caret: "start" } | { oldSelectionFrom: number }
) {
  const title = block.firstChild;
  const body = block.lastChild;
  if (!title || !body) return false;

  const hasTitle = title.childCount > 0;
  let nodes: Fragment;
  if (hasTitle) {
    const titlePara = schema.nodes.paragraph.create(null, title.content);
    nodes = isBodyVisuallyEmpty(body) ? Fragment.from(titlePara) : Fragment.from(titlePara).append(body.content);
  } else if (isBodyVisuallyEmpty(body)) {
    nodes = Fragment.from(schema.nodes.paragraph.create());
  } else {
    nodes = body.content;
  }

  tr.replaceWith(blockPos, blockPos + block.nodeSize, nodes);

  let targetPos = blockPos;
  if ("caret" in mode) {
    const firstValid = Selection.findFrom(tr.doc.resolve(blockPos), 1);
    if (firstValid && firstValid.from <= blockPos + nodes.size) {
      tr.setSelection(firstValid);
    } else {
      tr.setSelection(Selection.near(tr.doc.resolve(Math.min(blockPos + 1, tr.doc.content.size)), 1));
    }
    return true;
  }

  const oldPos = mode.oldSelectionFrom;
  const titleBoundary = blockPos + 1 + title.nodeSize;
  const oldBodyStart = titleBoundary + 1;
  if (oldPos >= blockPos && oldPos <= blockPos + block.nodeSize) {
    if (oldPos <= titleBoundary) {
      const offset = Math.max(0, Math.min(oldPos - (blockPos + 2), title.content.size));
      targetPos = hasTitle ? blockPos + 1 + offset : blockPos;
    } else if (oldPos >= oldBodyStart) {
      if (hasTitle) {
        targetPos = isBodyVisuallyEmpty(body) ? blockPos + 1 + title.content.size : oldPos - 2;
      } else {
        targetPos = isBodyVisuallyEmpty(body) ? blockPos + 1 : oldPos - (2 + title.nodeSize);
      }
    }
  }
  const clamped = Math.max(blockPos, Math.min(targetPos, blockPos + nodes.size));
  const resolved = tr.doc.resolve(clamped);
  tr.setSelection(resolved.parent.isTextblock ? TextSelection.create(tr.doc, clamped) : Selection.near(resolved, 1));
  return true;
}

/** 块的前一条文本末尾位置（空块删除后光标落点） */
function findPreviousTextEnd(state: EditorState, blockPos: number): number | null {
  const $pos = state.doc.resolve(blockPos);
  const container = $pos.parent;
  const index = $pos.index();
  if (index > 0) {
    const prev = container.child(index - 1);
    const prevPos = blockPos - prev.nodeSize;
    if (prev.type.name === "collapsibleBlock") {
      if (prev.attrs.open !== false && prev.lastChild && prev.lastChild.childCount > 0) {
        const endInside = Selection.findFrom(state.doc.resolve(prevPos + prev.nodeSize - 2), -1);
        if (endInside && endInside.from > prevPos) return endInside.from;
      }
      return prevPos + (prev.firstChild?.nodeSize ?? 1);
    }
    if (prev.isTextblock) return prevPos + prev.nodeSize - 1;
    const prevText = Selection.findFrom(state.doc.resolve(prevPos + prev.nodeSize), -1);
    if (prevText && prevText.from >= prevPos) return prevText.from;
    return null;
  }
  if (container.type.name === "collapsibleBody") return $pos.before($pos.depth) - 1;
  return null;
}

function setCaretAfterDelete(tr: Transaction, prevEnd: number | null, fallbackPos: number) {
  if (prevEnd !== null) {
    tr.setSelection(TextSelection.create(tr.doc, tr.mapping.map(prevEnd)));
    return;
  }
  const near = Math.min(tr.mapping.map(fallbackPos), tr.doc.content.size);
  tr.setSelection(Selection.near(tr.doc.resolve(near), -1));
}

export type CollapsibleMenuPlacement = "bottom" | "top";

export type CollapsibleMenuPosition = {
  left: number;
  top: number;
  placement: CollapsibleMenuPlacement;
};

/** 计算折叠块菜单视口坐标，靠近底部时自动上翻，避免被外层容器或底边遮挡 */
export function computeCollapsibleMenuPosition(
  triggerRect: Pick<DOMRect, "top" | "bottom" | "right">,
  menuSize: { width: number; height: number },
  viewport: { width: number; height: number },
  margin = 8,
  gap = 6
): CollapsibleMenuPosition {
  const width = Math.max(menuSize.width, 1);
  const height = Math.max(menuSize.height, 1);
  const maxLeft = Math.max(margin, viewport.width - width - margin);
  const left = Math.max(margin, Math.min(triggerRect.right - width, maxLeft));

  const spaceBelow = viewport.height - triggerRect.bottom - margin;
  const spaceAbove = triggerRect.top - margin;
  if (spaceBelow < height + gap && spaceAbove > spaceBelow) {
    const top = Math.max(margin, triggerRect.top - gap - height);
    return { left, top, placement: "top" };
  }

  const maxTop = Math.max(margin, viewport.height - height - margin);
  const top = Math.max(margin, Math.min(triggerRect.bottom + gap, maxTop));
  return { left, top, placement: "bottom" };
}

function stopButtonEvent(event: React.MouseEvent) {
  event.preventDefault();
  event.stopPropagation();
}

function CollapsibleBlockView({ editor, getPos, node, selected, updateAttributes }: NodeViewProps) {
  const open = node.attrs.open !== false;
  const [menuOpen, setMenuOpen] = useState(false);
  const [portalHost, setPortalHost] = useState<HTMLElement | null>(null);
  const menuWrapRef = useRef<HTMLDivElement | null>(null);
  const triggerRef = useRef<HTMLButtonElement | null>(null);
  const menuRef = useRef<HTMLDivElement | null>(null);

  useEffect(() => {
    if (!menuOpen) return;
    const onMouseDown = (event: MouseEvent) => {
      const target = event.target;
      if (
        target instanceof globalThis.Node &&
        (menuWrapRef.current?.contains(target) || menuRef.current?.contains(target))
      ) {
        return;
      }
      setMenuOpen(false);
    };
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === "Escape") setMenuOpen(false);
    };
    document.addEventListener("mousedown", onMouseDown, true);
    document.addEventListener("keydown", onKeyDown, true);
    return () => {
      document.removeEventListener("mousedown", onMouseDown, true);
      document.removeEventListener("keydown", onKeyDown, true);
    };
  }, [menuOpen]);

  useLayoutEffect(() => {
    if (!menuOpen) return;
    const triggerEl = triggerRef.current;
    const menuEl = menuRef.current;
    if (!triggerEl || !menuEl) return;

    const positionMenu = () => {
      const triggerRect = triggerEl.getBoundingClientRect();
      // offsetWidth/offsetHeight 不受 panel-pop 初始 scale(0.985) 形变影响
      const width = menuEl.offsetWidth || menuEl.getBoundingClientRect().width || 132;
      const height = menuEl.offsetHeight || menuEl.getBoundingClientRect().height || 108;
      const next = computeCollapsibleMenuPosition(triggerRect, { width, height }, {
        width: window.innerWidth,
        height: window.innerHeight
      });
      menuEl.style.left = `${next.left}px`;
      menuEl.style.top = `${next.top}px`;
      menuEl.dataset.placement = next.placement;
      menuEl.style.visibility = "visible";
    };

    const handleScroll = () => {
      const editorWrap = triggerEl.closest(".editor-wrap");
      if (editorWrap) {
        const wrapRect = editorWrap.getBoundingClientRect();
        const triggerRect = triggerEl.getBoundingClientRect();
        if (wrapRect.height > 0 && (triggerRect.bottom <= wrapRect.top || triggerRect.top >= wrapRect.bottom)) {
          setMenuOpen(false);
          return;
        }
      }
      positionMenu();
    };

    positionMenu();
    window.addEventListener("scroll", handleScroll, { capture: true, passive: true });
    window.addEventListener("resize", positionMenu, { passive: true });
    return () => {
      window.removeEventListener("scroll", handleScroll, true);
      window.removeEventListener("resize", positionMenu);
    };
  }, [menuOpen, open]);

  function toggleOpen() {
    setMenuOpen(false);
    updateAttributes({ open: !open });
  }

  function unwrapBlock() {
    const pos = typeof getPos === "function" ? getPos() : null;
    setMenuOpen(false);
    if (typeof pos !== "number") return;
    editor.chain().focus().unwrapCollapsibleBlock(pos).run();
  }

  function deleteBlock() {
    const pos = typeof getPos === "function" ? getPos() : null;
    if (typeof pos !== "number") return;
    setMenuOpen(false);
    // 删掉文档里唯一的块会留下非法的空 doc，换成空段落
    if (pos === 0 && editor.state.doc.childCount === 1) {
      editor
        .chain()
        .focus()
        .insertContentAt({ from: pos, to: pos + node.nodeSize }, { type: "paragraph" })
        .run();
      return;
    }
    editor.chain().focus().deleteRange({ from: pos, to: pos + node.nodeSize }).run();
  }

  const menuElement = menuOpen ? (
    <div
      ref={menuRef}
      className="collapsible-block-menu"
      role="menu"
      aria-label="折叠块操作"
      style={{ visibility: "hidden" }}
      onMouseDown={stopButtonEvent}
    >
      <button type="button" role="menuitem" onMouseDown={stopButtonEvent} onClick={toggleOpen}>
        {open ? <ChevronsUp size={14} /> : <ChevronsDown size={14} />}
        {open ? "收起内容" : "展开内容"}
      </button>
      <button type="button" role="menuitem" onMouseDown={stopButtonEvent} onClick={unwrapBlock}>
        <Boxes size={14} />
        取消折叠
      </button>
      <span className="collapsible-block-menu-divider" aria-hidden="true" />
      <button
        type="button"
        role="menuitem"
        className="collapsible-block-menu-delete"
        onMouseDown={stopButtonEvent}
        onClick={deleteBlock}
      >
        <Trash2 size={14} />
        删除
      </button>
    </div>
  ) : null;

  return (
    <NodeViewWrapper
      className={selected ? "collapsible-block is-selected" : "collapsible-block"}
      data-open={open ? "true" : "false"}
    >
      <div className="collapsible-block-chrome" contentEditable={false}>
        <span
          className="collapsible-block-drag"
          data-drag-handle
          draggable
          role="button"
          title="拖动排序"
          aria-label="拖动排序"
        >
          <GripVertical size={14} />
        </span>
        <button
          type="button"
          className={open ? "collapsible-block-toggle is-open" : "collapsible-block-toggle"}
          title={open ? "收起折叠块" : "展开折叠块"}
          aria-label={open ? "收起折叠块" : "展开折叠块"}
          onMouseDown={stopButtonEvent}
          onClick={(event) => {
            event.stopPropagation();
            updateAttributes({ open: !open });
          }}
        >
          <ChevronDown size={14} />
        </button>
      </div>
      <div ref={menuWrapRef} className="collapsible-block-menu-wrap" contentEditable={false}>
        <button
          ref={triggerRef}
          type="button"
          className={menuOpen ? "collapsible-block-menu-trigger is-open" : "collapsible-block-menu-trigger"}
          aria-label="折叠块操作"
          aria-expanded={menuOpen}
          title="折叠块操作"
          onMouseDown={stopButtonEvent}
          onClick={(event) => {
            event.stopPropagation();
            if (!menuOpen && typeof document !== "undefined") {
              const host = menuWrapRef.current?.closest(".app-shell");
              setPortalHost(host instanceof HTMLElement ? host : document.body);
            }
            setMenuOpen((current) => !current);
          }}
        >
          <MoreHorizontal size={14} />
        </button>
        {menuElement && portalHost ? createPortal(menuElement, portalHost) : null}
      </div>
      <NodeViewContent />
    </NodeViewWrapper>
  );
}

function CollapsibleTitleView({ node }: NodeViewProps) {
  return (
    <NodeViewWrapper className={node.childCount === 0 ? "collapsible-block-title-wrap is-empty" : "collapsible-block-title-wrap"}>
      <NodeViewContent className="collapsible-block-title" />
    </NodeViewWrapper>
  );
}

function CollapsibleBodyView({ editor, getPos, node }: NodeViewProps) {
  const isBodyEmpty = isSingleEmptyParagraph(node);
  return (
    <NodeViewWrapper className={isBodyEmpty ? "collapsible-block-body is-body-empty" : "collapsible-block-body"}>
      <NodeViewContent className="collapsible-block-content" />
      {node.childCount === 0 ? (
        <button
          type="button"
          className="collapsible-block-insert"
          contentEditable={false}
          onMouseDown={(event) => event.stopPropagation()}
          onClick={() => {
            const pos = typeof getPos === "function" ? getPos() : null;
            if (typeof pos !== "number") return;
            editor.chain().focus().insertContentAt(pos + 1, { type: "paragraph" }).setTextSelection(pos + 2).run();
          }}
        >
          点击添加内容...
        </button>
      ) : null}
    </NodeViewWrapper>
  );
}

const collapsibleSelectionGuardKey = new PluginKey("collapsibleSelectionGuard");

// priority 高于 StarterKit：块内按键语义先于默认处理，块外返回 false 交还默认
const COLLAPSIBLE_PRIORITY = 2000;

export const CollapsibleBlockExtension = TiptapNode.create({
  name: "collapsibleBlock",
  group: "block",
  content: "collapsibleTitle collapsibleBody",
  draggable: true,
  selectable: true,
  defining: true,
  isolating: true,
  priority: COLLAPSIBLE_PRIORITY,
  addAttributes() {
    return {
      open: {
        default: true,
        parseHTML: (element) => element.hasAttribute("open"),
        renderHTML: (attributes) => ({ "data-open": attributes.open === false ? "false" : "true" })
      }
    };
  },
  parseHTML() {
    return [{ tag: 'details[data-type="collapsible-block"]' }];
  },
  renderHTML({ HTMLAttributes }) {
    const isOpen = HTMLAttributes["data-open"] !== "false";
    return [
      "details",
      mergeAttributes(HTMLAttributes, { "data-type": "collapsible-block" }, isOpen ? { open: "open" } : {}),
      0
    ];
  },
  addNodeView() {
    return ReactNodeViewRenderer(CollapsibleBlockView);
  },
  addCommands() {
    return {
      insertCollapsibleBlock:
        () =>
        ({ state, tr, dispatch }) => {
          const { selection } = state;
          const { $from, $to, empty } = selection;
          const schema = state.schema;

          // 选中同一段落里的文字时：以选中内容作为折叠标题，光标直接落入内容区准备写作
          if (!empty && $from.sameParent($to) && $from.parent.type.name === "paragraph") {
            const paraPos = $from.before($from.depth);
            const paraEnd = $from.after($from.depth);
            const selectedInline = state.doc.slice(selection.from, selection.to).content;
            const coversWholePara =
              selection.from === $from.start($from.depth) && selection.to === $from.end($from.depth);
            const block = buildCollapsibleBlockNode(schema, true, selectedInline, true);

            if (dispatch) {
              if (coversWholePara) {
                tr.replaceWith(paraPos, paraEnd, block);
                const bodyParaPos = paraPos + 1 + (block.firstChild?.nodeSize ?? 2) + 2;
                tr.setSelection(TextSelection.create(tr.doc, bodyParaPos));
              } else {
                tr.delete(selection.from, selection.to);
                const insertPos = tr.mapping.map(paraEnd);
                tr.insert(insertPos, block);
                const bodyParaPos = insertPos + 1 + (block.firstChild?.nodeSize ?? 2) + 2;
                tr.setSelection(TextSelection.create(tr.doc, bodyParaPos));
              }
            }
            return true;
          }

          // 光标在空段落内：原地替换为折叠块（不留多余空行）
          if (empty && $from.parent.type.name === "paragraph" && $from.parent.childCount === 0) {
            const parentDepth = $from.depth - 1;
            const index = $from.index(parentDepth);
            const parent = $from.node(parentDepth);
            if (parent.canReplaceWith(index, index + 1, schema.nodes.collapsibleBlock)) {
              const paraPos = $from.before($from.depth);
              const paraEnd = $from.after($from.depth);
              const block = buildCollapsibleBlockNode(schema, true, undefined, true);
              if (dispatch) {
                tr.replaceWith(paraPos, paraEnd, block);
                tr.setSelection(TextSelection.create(tr.doc, paraPos + 2));
              }
              return true;
            }
          }

          // 其余场景（非空段落、折叠标题内、列表中等）：寻找最近的合法容器并在块后插入
          for (let depth = $from.depth; depth >= 1; depth -= 1) {
            const containerDepth = depth - 1;
            const container = $from.node(containerDepth);
            const insertIndex = $from.index(containerDepth) + 1;
            if (!container.canReplaceWith(insertIndex, insertIndex, schema.nodes.collapsibleBlock)) {
              continue;
            }
            const insertPos = $from.after(depth);
            const block = buildCollapsibleBlockNode(schema, true, undefined, true);
            if (dispatch) {
              tr.insert(insertPos, block);
              tr.setSelection(TextSelection.create(tr.doc, insertPos + 2));
            }
            return true;
          }

          return false;
        },

      unwrapCollapsibleBlock:
        (pos?: number) =>
        ({ state, tr, dispatch }) => {
          let targetPos = typeof pos === "number" ? pos : -1;
          let targetNode = targetPos >= 0 ? state.doc.nodeAt(targetPos) : null;
          if (!targetNode || targetNode.type.name !== "collapsibleBlock") {
            const enclosing = findEnclosingBlock(state);
            if (!enclosing) return false;
            targetPos = enclosing.blockPos;
            targetNode = enclosing.block;
          }
          if (dispatch) {
            unwrapCollapsibleInTransaction(tr, state.schema, targetPos, targetNode, {
              oldSelectionFrom: state.selection.from
            });
          }
          return true;
        },

      toggleCollapsibleOpen:
        () =>
        ({ state, tr, dispatch }) => {
          const enclosing = findEnclosingBlock(state);
          if (!enclosing) return false;
          if (dispatch) {
            const nextOpen = enclosing.block.attrs.open === false;
            tr.setNodeMarkup(enclosing.blockPos, undefined, { ...enclosing.block.attrs, open: nextOpen });
          }
          return true;
        }
    };
  },
  addInputRules() {
    return [
      new InputRule({
        // 行首 >>> + 空格快速新建折叠块（不与 StarterKit 的 > 引用块冲突）
        find: /^>>>\s$/,
        handler: ({ chain, state, range }) => {
          const $from = state.doc.resolve(range.from);
          if ($from.parent.type.name !== "paragraph") return null;
          const parentDepth = $from.depth - 1;
          const parent = $from.node(parentDepth);
          const index = $from.index(parentDepth);
          if (!parent.canReplaceWith(index, index + 1, state.schema.nodes.collapsibleBlock)) return null;

          const paraPos = $from.before($from.depth);
          const paraEnd = $from.after($from.depth);
          const trailingOffset = Math.max(0, range.to - $from.start($from.depth));
          const trailingTitle = $from.parent.content.cut(trailingOffset);
          const block = buildCollapsibleBlockNode(state.schema, true, trailingTitle, true);

          chain()
            .command(({ tr }) => {
              tr.replaceWith(paraPos, paraEnd, block);
              tr.setSelection(TextSelection.create(tr.doc, paraPos + 2));
              return true;
            })
            .run();
        }
      })
    ];
  },
  addKeyboardShortcuts() {
    return {
      // 标题 Enter：空标题 → 解除折叠退回普通段落；有字 → 展开并进入正文区（光标在中间则拆下半句进正文）
      Enter: () => {
        const context = findTitleContext(this.editor.state);
        if (!context) return false;
        const { state, view } = this.editor;
        const { block, blockPos, offset } = context;
        const title = block.firstChild;
        const body = block.lastChild;
        if (!title || !body) return false;

        const tr = state.tr;
        if (title.childCount === 0) {
          unwrapCollapsibleInTransaction(tr, state.schema, blockPos, block, { caret: "start" });
          view.dispatch(tr.scrollIntoView());
          return true;
        }

        if (block.attrs.open === false) {
          tr.setNodeMarkup(blockPos, undefined, { ...block.attrs, open: true });
        }

        const trailing = title.content.cut(offset);
        const bodyContentStart = blockPos + 1 + title.nodeSize + 1;

        if (trailing.size > 0) {
          tr.delete(blockPos + 2 + offset, blockPos + 1 + title.nodeSize - 1);
          const mappedBodyStart = tr.mapping.map(bodyContentStart);
          const splitPara = state.schema.nodes.paragraph.create(null, trailing);
          if (isSingleEmptyParagraph(body) && body.firstChild) {
            tr.replaceWith(mappedBodyStart, mappedBodyStart + body.firstChild.nodeSize, splitPara);
          } else {
            tr.insert(mappedBodyStart, splitPara);
          }
          tr.setSelection(TextSelection.create(tr.doc, mappedBodyStart + 1));
        } else if (body.childCount === 0) {
          tr.insert(bodyContentStart, state.schema.nodes.paragraph.create());
          tr.setSelection(TextSelection.create(tr.doc, bodyContentStart + 1));
        } else {
          const bodyEnd = bodyContentStart + body.content.size;
          const target = Selection.findFrom(tr.doc.resolve(bodyContentStart), 1);
          if (target && target.from <= bodyEnd) {
            tr.setSelection(target);
          } else {
            tr.insert(bodyContentStart, state.schema.nodes.paragraph.create());
            tr.setSelection(TextSelection.create(tr.doc, bodyContentStart + 1));
          }
        }
        view.dispatch(tr.scrollIntoView());
        return true;
      },
      // 标题行首 Backspace：全空删除块，其余情形解除折叠外壳为普通段落（不吞并到上一块、不丢正文）
      Backspace: () => {
        const context = findTitleContext(this.editor.state);
        if (!context || context.offset !== 0) return false;
        const { state, view } = this.editor;
        const { schema, tr } = state;
        const { block, blockPos } = context;
        const title = block.firstChild;
        const body = block.lastChild;
        if (!title || !body) return false;

        if (title.childCount === 0 && isBodyVisuallyEmpty(body)) {
          const prevEnd = findPreviousTextEnd(state, blockPos);
          if (state.doc.resolve(blockPos).depth === 0 && state.doc.childCount === 1) {
            tr.replaceWith(blockPos, blockPos + block.nodeSize, schema.nodes.paragraph.create());
            tr.setSelection(TextSelection.create(tr.doc, blockPos + 1));
          } else {
            tr.delete(blockPos, blockPos + block.nodeSize);
            setCaretAfterDelete(tr, prevEnd, blockPos);
          }
          view.dispatch(tr.scrollIntoView());
          return true;
        }

        unwrapCollapsibleInTransaction(tr, schema, blockPos, block, { caret: "start" });
        view.dispatch(tr.scrollIntoView());
        return true;
      },
      // 收起或无内容区时按 ↓ 直接越过当前块，不被 selectionGuard 困在标题里
      ArrowDown: () => {
        const context = findTitleContext(this.editor.state);
        if (!context) return false;
        const { block, blockPos } = context;
        const body = block.lastChild;
        if (block.attrs.open !== false && body && body.childCount > 0) return false;
        if (!this.editor.view.endOfTextblock("down")) return false;

        const afterBlock = blockPos + block.nodeSize;
        const target = Selection.findFrom(this.editor.state.doc.resolve(afterBlock), 1);
        if (target) {
          this.editor.view.dispatch(this.editor.state.tr.setSelection(target).scrollIntoView());
        }
        return true;
      },
      // Ctrl+Enter：随时逃逸出当前块，在块后新建普通段落
      "Mod-Enter": () => {
        const enclosing = findEnclosingBlock(this.editor.state);
        if (!enclosing) return false;
        const after = enclosing.blockPos + enclosing.block.nodeSize;
        this.editor
          .chain()
          .focus()
          .insertContentAt(after, { type: "paragraph" })
          .setTextSelection(after + 1)
          .run();
        return true;
      },
      // Ctrl+Shift+Enter：切换当前折叠块展开 / 收起
      "Mod-Shift-Enter": () => this.editor.commands.toggleCollapsibleOpen(),
      // Tab：标题行缩进到前一兄弟折叠块之下，并保留标题内光标位置
      Tab: () => {
        const context = findTitleContext(this.editor.state);
        if (!context) return false;
        const { state, view } = this.editor;
        const { block, blockPos, offset } = context;
        const $pos = state.doc.resolve(blockPos);
        if ($pos.index() === 0) return false;
        const prev = $pos.parent.child($pos.index() - 1);
        if (prev.type.name !== "collapsibleBlock") return false;

        const prevPos = blockPos - prev.nodeSize;
        const insertAt = prevPos + prev.nodeSize - 2;
        const tr = state.tr.delete(blockPos, blockPos + block.nodeSize);
        tr.insert(insertAt, block);
        if (prev.attrs.open === false) {
          tr.setNodeMarkup(prevPos, undefined, { ...prev.attrs, open: true });
        }
        tr.setSelection(TextSelection.create(tr.doc, insertAt + 2 + offset));
        view.dispatch(tr.scrollIntoView());
        return true;
      },
      // Shift-Tab：从父折叠块上提到父块之后，并保留标题内光标位置
      "Shift-Tab": () => {
        const context = findTitleContext(this.editor.state);
        if (!context) return false;
        const { state, view } = this.editor;
        const { block, blockPos, offset } = context;
        const $pos = state.doc.resolve(blockPos);
        if ($pos.parent.type.name !== "collapsibleBody") return false;
        const parentBlock = $pos.node($pos.depth - 1);
        const parentPos = $pos.before($pos.depth - 1);

        const insertAt = parentPos + parentBlock.nodeSize;
        const tr = state.tr.delete(blockPos, blockPos + block.nodeSize);
        const mappedInsert = tr.mapping.map(insertAt);
        tr.insert(mappedInsert, block);
        tr.setSelection(TextSelection.create(tr.doc, mappedInsert + 2 + offset));
        view.dispatch(tr.scrollIntoView());
        return true;
      }
    };
  },
  addProseMirrorPlugins() {
    return [
      // 光标不允许停留在已收起的内容区，弹回标题末尾
      new Plugin({
        key: collapsibleSelectionGuardKey,
        appendTransaction(_transactions, _oldState, newState) {
          const { $from } = newState.selection;
          for (let depth = $from.depth; depth > 1; depth -= 1) {
            if ($from.node(depth).type.name !== "collapsibleBody") continue;
            const block = $from.node(depth - 1);
            if (block.type.name !== "collapsibleBlock" || block.attrs.open !== false) continue;
            const titleNode = block.firstChild;
            if (!titleNode) return null;
            const titleEnd = $from.before(depth - 1) + titleNode.nodeSize;
            return newState.tr.setSelection(TextSelection.create(newState.doc, titleEnd));
          }
          return null;
        }
      })
    ];
  }
});

export const CollapsibleTitleExtension = TiptapNode.create({
  name: "collapsibleTitle",
  content: "inline*",
  selectable: false,
  defining: true,
  isolating: true,
  priority: COLLAPSIBLE_PRIORITY,
  parseHTML() {
    return [{ tag: 'details[data-type="collapsible-block"] > summary' }];
  },
  renderHTML() {
    return ["summary", 0];
  },
  addNodeView() {
    return ReactNodeViewRenderer(CollapsibleTitleView);
  },
  addKeyboardShortcuts() {
    return {
      // 标题是 isolating 节点，setHardBreak 拒执行，换行手动插入
      "Shift-Enter": () => {
        const { state, view } = this.editor;
        if (state.selection.$from.parent.type.name !== "collapsibleTitle") return false;
        view.dispatch(
          state.tr.replaceSelectionWith(state.schema.nodes.hardBreak.create()).scrollIntoView()
        );
        return true;
      }
    };
  }
});

export const CollapsibleBodyExtension = TiptapNode.create({
  name: "collapsibleBody",
  content: "block*",
  selectable: false,
  defining: true,
  isolating: true,
  priority: COLLAPSIBLE_PRIORITY,
  parseHTML() {
    return [
      { tag: 'div[data-type="collapsible-body"]' },
      // 兼容旧版导出 HTML 里没有 data-type 的内容容器
      { tag: 'details[data-type="collapsible-block"] > div' }
    ];
  },
  renderHTML() {
    return ["div", { "data-type": "collapsible-body" }, 0];
  },
  addNodeView() {
    return ReactNodeViewRenderer(CollapsibleBodyView);
  },
  addKeyboardShortcuts() {
    return {
      // 内容区正常 Enter 换行新建段落/延续列表；仅在“已有前文且末尾空段落”再按 Enter 时自动跳出折叠块
      Enter: () => {
        const context = findBodyParagraphContext(this.editor.state);
        if (!context) return false;
        const { para, paraPos, paraIndex, body, block, blockPos } = context;
        if (para.childCount > 0 || paraIndex !== body.childCount - 1 || body.childCount < 2) {
          return false;
        }

        const { state, view } = this.editor;
        const tr = state.tr;
        tr.delete(paraPos, paraPos + para.nodeSize);
        const afterBlock = tr.mapping.map(blockPos + block.nodeSize);
        tr.insert(afterBlock, state.schema.nodes.paragraph.create());
        tr.setSelection(TextSelection.create(tr.doc, afterBlock + 1));
        view.dispatch(tr.scrollIntoView());
        return true;
      },
      // 内容区首段行首 Backspace：空段删回标题末尾，有字并回标题（"Enter 进正文" 的逆操作）
      Backspace: () => {
        const context = findBodyParagraphContext(this.editor.state);
        if (!context || this.editor.state.selection.$from.parentOffset !== 0) return false;
        const { para, paraPos, bodyPos, block, blockPos } = context;
        if (paraPos !== bodyPos + 1) return false;

        const { state, view } = this.editor;
        const titleEnd = blockPos + (block.firstChild?.nodeSize ?? 1);
        const tr = state.tr;
        if (para.childCount === 0) {
          tr.delete(paraPos, paraPos + para.nodeSize);
          tr.setSelection(TextSelection.create(tr.doc, titleEnd));
        } else {
          tr.insert(titleEnd, para.content);
          const delFrom = tr.mapping.map(paraPos);
          tr.delete(delFrom, delFrom + para.nodeSize);
          tr.setSelection(TextSelection.create(tr.doc, titleEnd));
        }
        view.dispatch(tr.scrollIntoView());
        return true;
      }
    };
  }
});

/** 在给定事务中展开包含目标位置的全部父级折叠块 */
export function expandCollapsibleAncestors(tr: Transaction, targetPos: number): boolean {
  const safePos = Math.min(Math.max(targetPos, 0), tr.doc.content.size);
  const $pos = tr.doc.resolve(safePos);
  let expanded = false;
  for (let depth = 1; depth <= $pos.depth; depth += 1) {
    const ancestor = $pos.node(depth);
    if (ancestor.type.name === "collapsibleBlock" && ancestor.attrs.open === false) {
      tr.setNodeMarkup($pos.before(depth), undefined, { ...ancestor.attrs, open: true });
      expanded = true;
    }
  }
  return expanded;
}

/** 一键展开或折叠当前文档内所有折叠块 */
export function setAllCollapsibleBlocksOpen(editor: Editor, open: boolean): boolean {
  const tr = editor.state.tr;
  let changed = false;
  editor.state.doc.descendants((node, pos) => {
    if (node.type.name === "collapsibleBlock" && (node.attrs.open !== false) !== open) {
      tr.setNodeMarkup(pos, undefined, { ...node.attrs, open });
      changed = true;
    }
  });
  if (!changed) return false;
  editor.view.dispatch(tr);
  return true;
}

/** 折叠块相关的三个节点扩展，需一起注册 */
export const CollapsibleBlockExtensions = [
  CollapsibleBlockExtension,
  CollapsibleTitleExtension,
  CollapsibleBodyExtension
];
