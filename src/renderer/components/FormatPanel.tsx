import {
  AlignCenter,
  AlignLeft,
  AlignRight,
  BetweenHorizontalEnd,
  BetweenHorizontalStart,
  BetweenVerticalEnd,
  BetweenVerticalStart,
  Bold,
  Check,
  CheckSquare,
  ChevronDown,
  Code2,
  Heading1,
  Heading2,
  Heading3,
  Highlighter,
  Image as ImageIcon,
  Info,
  Italic,
  Link2,
  List,
  ListOrdered,
  Minus,
  PanelLeft,
  PanelTop,
  Sigma,
  Strikethrough,
  Table2,
  TableCellsMerge,
  TableCellsSplit,
  Trash2,
  Underline as UnderlineIcon,
  X
} from "lucide-react";
import { memo, useEffect, useState } from "react";
import type { ChainedCommands, Editor } from "@tiptap/react";
import { DOODLE_STYLES, type BlockFormat } from "../editor/block-format";
import { FORMAT_COLORS, FONT_PRESETS, type FontPresetId } from "../constants";
import { TABLE_CELL_COLORS } from "../../shared/table-cells";
import { keepEditorFocus } from "./common";

const TABLE_PICKER_ROWS = 8;
const TABLE_PICKER_COLS = 10;

type FormatPanelProps = {
  editor: Editor | null;
  editorDisabled: boolean;
  currentBlockFormat: BlockFormat;
  currentColorValue: string;
  currentFontPresetId: FontPresetId;
  settingsReady: boolean;
  open: boolean;
  onClose: () => void;
  onSetTextPreset: (preset: "heading-1" | "heading-2" | "heading-3" | "body" | "caption") => void;
  onApplyBlockFormat: (attributes: Partial<BlockFormat>) => void;
  onCustomColorChange: (event: React.ChangeEvent<HTMLInputElement>) => void;
  customColorInputRef: { current: HTMLInputElement | null };
  onFontPreset: (presetId: FontPresetId) => void;
  onInsertCollapsibleBlock: () => void;
  onInsertImage?: () => void;
  onInsertImageUrl: () => void;
  onInsertMathBlock: () => void;
  onEditLink: () => void;
  tableToolbarVisible: boolean;
  tableBuilderOpen: boolean;
  onToggleTableBuilder: () => void;
  onRunTableCommand: (command: () => boolean) => void;
};

type CustomBlockStyle = {
  id: string;
  name: string;
  attrs: Partial<BlockFormat>;
};

const CUSTOM_STYLES_KEY = "suiji.custom-block-styles";

function loadCustomStyles(): CustomBlockStyle[] {
  try {
    const raw = window.localStorage.getItem(CUSTOM_STYLES_KEY);
    if (!raw) return [];
    const parsed = JSON.parse(raw);
    return Array.isArray(parsed)
      ? parsed.filter((item) => item && typeof item.name === "string" && item.attrs && typeof item.attrs === "object").slice(0, 24)
      : [];
  } catch {
    return [];
  }
}

export const FormatPanel = memo(function FormatPanel(props: FormatPanelProps) {
  const {
    editor,
    editorDisabled,
    currentBlockFormat,
    currentColorValue,
    currentFontPresetId,
    settingsReady,
    open,
    onClose,
    onSetTextPreset,
    onApplyBlockFormat,
    onCustomColorChange,
    customColorInputRef,
    onFontPreset,
    onInsertCollapsibleBlock,
    onInsertImage,
    onInsertImageUrl,
    onInsertMathBlock,
    onEditLink,
    tableToolbarVisible,
    tableBuilderOpen,
    onToggleTableBuilder,
    onRunTableCommand
  } = props;

  const disabled = !editor || editorDisabled;
  const [customStyles, setCustomStyles] = useState<CustomBlockStyle[]>(loadCustomStyles);
  const [styleNaming, setStyleNaming] = useState(false);
  const [styleNameDraft, setStyleNameDraft] = useState("");
  const [doodleMenuOpen, setDoodleMenuOpen] = useState(false);
  const [tableRows, setTableRows] = useState("3");
  const [tableCols, setTableCols] = useState("3");
  const [tableWithHeader, setTableWithHeader] = useState(true);
  const [tablePickerHover, setTablePickerHover] = useState<{ rows: number; cols: number } | null>(null);
  const tableRowsValue = Number(tableRows);
  const tableColsValue = Number(tableCols);
  const validTableSize =
    Number.isInteger(tableRowsValue) && tableRowsValue >= 1 && tableRowsValue <= 100 &&
    Number.isInteger(tableColsValue) && tableColsValue >= 1 && tableColsValue <= 20;
  const tableInsertDisabled = disabled || !editor || editor.isActive("table");
  const previewRows = tablePickerHover?.rows ?? (validTableSize ? tableRowsValue : 0);
  const previewCols = tablePickerHover?.cols ?? (validTableSize ? tableColsValue : 0);

  function insertTable(rows: number, cols: number) {
    if (!editor || tableInsertDisabled) return;
    editor.chain().focus().insertTable({ rows, cols, withHeaderRow: tableWithHeader }).run();
    setTablePickerHover(null);
    onToggleTableBuilder();
  }

  /** 表格工具：按 行 / 列 / 单元格 / 表头 分组，图标 + 短文案，便于在窄面板中扫读 */
  const tableToolGroups: Array<{
    label: string;
    items: Array<{ key: string; label: string; title: string; icon: React.ReactNode; run: (chain: ChainedCommands) => ChainedCommands }>;
  }> = [
    {
      label: "行",
      items: [
        { key: "row-before", label: "上方插入", title: "在上方插入一行", icon: <BetweenHorizontalStart size={14} />, run: (c) => c.addRowBefore() },
        { key: "row-after", label: "下方插入", title: "在下方插入一行", icon: <BetweenHorizontalEnd size={14} />, run: (c) => c.addRowAfter() },
        { key: "row-delete", label: "删除行", title: "删除当前行", icon: <Minus size={14} />, run: (c) => c.deleteRow() }
      ]
    },
    {
      label: "列",
      items: [
        { key: "col-before", label: "左侧插入", title: "在左侧插入一列", icon: <BetweenVerticalStart size={14} />, run: (c) => c.addColumnBefore() },
        { key: "col-after", label: "右侧插入", title: "在右侧插入一列", icon: <BetweenVerticalEnd size={14} />, run: (c) => c.addColumnAfter() },
        { key: "col-delete", label: "删除列", title: "删除当前列", icon: <Minus size={14} />, run: (c) => c.deleteColumn() }
      ]
    },
    {
      label: "单元格与表头",
      items: [
        { key: "merge", label: "合并", title: "合并选中的单元格", icon: <TableCellsMerge size={14} />, run: (c) => c.mergeCells() },
        { key: "split", label: "拆分", title: "拆分当前单元格", icon: <TableCellsSplit size={14} />, run: (c) => c.splitCell() },
        { key: "header-row", label: "表头行", title: "切换首行表头", icon: <PanelTop size={14} />, run: (c) => c.toggleHeaderRow() },
        { key: "header-col", label: "表头列", title: "切换首列表头", icon: <PanelLeft size={14} />, run: (c) => c.toggleHeaderColumn() }
      ]
    }
  ];

  useEffect(() => {
    window.localStorage.setItem(CUSTOM_STYLES_KEY, JSON.stringify(customStyles));
  }, [customStyles]);

  function saveStyleWithName() {
    const name = styleNameDraft.trim();
    setStyleNaming(false);
    if (!name) return;
    const attrs: Partial<BlockFormat> = {
      textRole: currentBlockFormat.textRole,
      colorToken: currentBlockFormat.colorToken,
      customColor: currentBlockFormat.customColor,
      focusMode: currentBlockFormat.focusMode,
      cardMode: currentBlockFormat.cardMode,
      doodleMode: currentBlockFormat.doodleMode
    };
    setCustomStyles((current) => [...current, { id: `${Date.now()}-${name}`, name, attrs }].slice(-24));
  }

  return (
    <aside
      className={open ? "format-panel is-floating is-open" : "format-panel is-floating"}
      aria-label="格式工具"
      aria-hidden={!open}
    >
      <div className="format-panel-header">
        <strong>格式</strong>
        <span className="format-panel-chip">Aa</span>
        <button type="button" className="icon-button format-panel-close" title="收起" aria-label="收起格式面板" onClick={onClose}>
          <X size={15} />
        </button>
      </div>

      <div className="format-panel-group">
        <span className="format-panel-label">文本</span>
        <div className="format-grid format-grid-text">
          <button
            type="button"
            className={editor?.isActive("heading", { level: 1 }) ? "format-button is-active" : "format-button"}
            onMouseDown={keepEditorFocus}
            onClick={() => onSetTextPreset("heading-1")}
            disabled={disabled}
          >
            <Heading1 size={16} />
            标题
          </button>
          <button
            type="button"
            className={editor?.isActive("heading", { level: 2 }) ? "format-button is-active" : "format-button"}
            onMouseDown={keepEditorFocus}
            onClick={() => onSetTextPreset("heading-2")}
            disabled={disabled}
          >
            <Heading2 size={16} />
            副标题
          </button>
          <button
            type="button"
            className={editor?.isActive("heading", { level: 3 }) ? "format-button is-active" : "format-button"}
            onMouseDown={keepEditorFocus}
            onClick={() => onSetTextPreset("heading-3")}
            disabled={disabled}
          >
            <Heading3 size={16} />
            小标题
          </button>
          <button
            type="button"
            className={
              editor?.isActive("paragraph") && currentBlockFormat.textRole !== "caption"
                ? "format-button is-active"
                : "format-button"
            }
            onMouseDown={keepEditorFocus}
            onClick={() => onSetTextPreset("body")}
            disabled={disabled}
          >
            <AlignLeft size={16} />
            正文
          </button>
          <button
            type="button"
            className={
              editor?.isActive("paragraph") && currentBlockFormat.textRole === "caption"
                ? "format-button is-active"
                : "format-button"
            }
            onMouseDown={keepEditorFocus}
            onClick={() => onSetTextPreset("caption")}
            disabled={disabled}
          >
            <Info size={16} />
            说明
          </button>
        </div>
      </div>

      <div className="format-panel-group">
        <span className="format-panel-label">样式</span>
        <div className="format-grid compact">
          <button
            type="button"
            className={editor?.isActive("bold") ? "format-icon-button is-active" : "format-icon-button"}
            onMouseDown={keepEditorFocus}
            onClick={() => editor?.chain().focus().toggleBold().run()}
            disabled={disabled}
          >
            <Bold size={16} />
          </button>
          <button
            type="button"
            className={editor?.isActive("italic") ? "format-icon-button is-active" : "format-icon-button"}
            onMouseDown={keepEditorFocus}
            onClick={() => editor?.chain().focus().toggleItalic().run()}
            disabled={disabled}
          >
            <Italic size={16} />
          </button>
          <button
            type="button"
            className={editor?.isActive("underline") ? "format-icon-button is-active" : "format-icon-button"}
            onMouseDown={keepEditorFocus}
            onClick={() => editor?.chain().focus().toggleUnderline().run()}
            disabled={disabled}
          >
            <UnderlineIcon size={16} />
          </button>
          <button
            type="button"
            className={editor?.isActive("strike") ? "format-icon-button is-active" : "format-icon-button"}
            onMouseDown={keepEditorFocus}
            onClick={() => editor?.chain().focus().toggleStrike().run()}
            disabled={disabled}
          >
            <Strikethrough size={16} />
          </button>
          <button
            type="button"
            className={editor?.isActive("highlight") ? "format-icon-button is-active" : "format-icon-button"}
            onMouseDown={keepEditorFocus}
            onClick={() => editor?.chain().focus().toggleHighlight().run()}
            disabled={disabled}
          >
            <Highlighter size={16} />
          </button>
          <button
            type="button"
            className={editor?.isActive("link") ? "format-icon-button is-active" : "format-icon-button"}
            onMouseDown={keepEditorFocus}
            onClick={onEditLink}
            disabled={disabled}
          >
            <Link2 size={16} />
          </button>
        </div>
      </div>

      <div className="format-panel-group">
        <span className="format-panel-label">对齐</span>
        <div className="format-grid compact">
          <button
            type="button"
            className={editor?.isActive({ textAlign: "left" }) ? "format-icon-button is-active" : "format-icon-button"}
            onMouseDown={keepEditorFocus}
            onClick={() => editor?.chain().focus().setTextAlign("left").run()}
            disabled={disabled}
          >
            <AlignLeft size={16} />
          </button>
          <button
            type="button"
            className={
              editor?.isActive({ textAlign: "center" }) ? "format-icon-button is-active" : "format-icon-button"
            }
            onMouseDown={keepEditorFocus}
            onClick={() => editor?.chain().focus().setTextAlign("center").run()}
            disabled={disabled}
          >
            <AlignCenter size={16} />
          </button>
          <button
            type="button"
            className={editor?.isActive({ textAlign: "right" }) ? "format-icon-button is-active" : "format-icon-button"}
            onMouseDown={keepEditorFocus}
            onClick={() => editor?.chain().focus().setTextAlign("right").run()}
            disabled={disabled}
          >
            <AlignRight size={16} />
          </button>
        </div>
      </div>

      <div className="format-panel-group">
        <span className="format-panel-label">块</span>
        <div className="format-grid">
          <button
            type="button"
            className={editor?.isActive("bulletList") ? "format-button is-active" : "format-button"}
            onMouseDown={keepEditorFocus}
            onClick={() => editor?.chain().focus().toggleBulletList().run()}
            disabled={disabled}
          >
            <List size={16} />
            列表
          </button>
          <button
            type="button"
            className={editor?.isActive("orderedList") ? "format-button is-active" : "format-button"}
            onMouseDown={keepEditorFocus}
            onClick={() => editor?.chain().focus().toggleOrderedList().run()}
            disabled={disabled}
          >
            <ListOrdered size={16} />
            编号
          </button>
          <button
            type="button"
            className={editor?.isActive("taskList") ? "format-button is-active" : "format-button"}
            onMouseDown={keepEditorFocus}
            onClick={() => editor?.chain().focus().toggleTaskList().run()}
            disabled={disabled}
          >
            <CheckSquare size={16} />
            任务
          </button>
          <button
            type="button"
            className={editor?.isActive("collapsibleBlock") ? "format-button is-active" : "format-button"}
            onMouseDown={keepEditorFocus}
            onClick={onInsertCollapsibleBlock}
            disabled={disabled}
          >
            <ChevronDown size={16} />
            折叠块
          </button>
          <button
            type="button"
            className="format-button"
            onMouseDown={keepEditorFocus}
            onClick={onInsertMathBlock}
            disabled={disabled}
            title="插入公式（Ctrl/Cmd + Shift + E）"
          >
            <Sigma size={16} />
            公式
          </button>
          <button
            type="button"
            className={editor?.isActive("codeBlock") ? "format-button is-active" : "format-button"}
            onMouseDown={keepEditorFocus}
            onClick={() => editor?.chain().focus().toggleCodeBlock().run()}
            disabled={disabled}
          >
            <Code2 size={16} />
            代码
          </button>
          <button
            type="button"
            className="format-button"
            onMouseDown={keepEditorFocus}
            onClick={() => editor?.chain().focus().setHorizontalRule().run()}
            disabled={disabled}
            title="插入分割线（右键可切换样式）"
          >
            <Minus size={16} />
            分割线
          </button>
          {onInsertImage ? (
            <button
              type="button"
              className="format-button"
              onMouseDown={keepEditorFocus}
              onClick={onInsertImage}
              disabled={disabled}
              title="插入本地图片（支持多选）"
            >
              <ImageIcon size={16} />
              图片
            </button>
          ) : null}
          <button
            type="button"
            className="format-button"
            onMouseDown={keepEditorFocus}
            onClick={onInsertImageUrl}
            disabled={disabled}
            title="插入网络图片链接"
          >
            <Link2 size={16} />
            图链
          </button>
          <button
            type="button"
            className={tableBuilderOpen ? "format-button is-active" : "format-button"}
            onMouseDown={keepEditorFocus}
            onClick={onToggleTableBuilder}
            disabled={disabled}
          >
            <Table2 size={16} />
            自定义表格
          </button>
        </div>
        {tableBuilderOpen ? (
          <div className="table-builder">
            <div
              className="table-builder-grid"
              role="group"
              aria-label="拖选表格尺寸"
              style={{ "--table-builder-cols": TABLE_PICKER_COLS } as React.CSSProperties}
              onMouseLeave={() => setTablePickerHover(null)}
            >
              {Array.from({ length: TABLE_PICKER_ROWS * TABLE_PICKER_COLS }, (_, index) => {
                const row = Math.floor(index / TABLE_PICKER_COLS) + 1;
                const col = (index % TABLE_PICKER_COLS) + 1;
                const active = row <= previewRows && col <= previewCols;
                return (
                  <button
                    key={index}
                    type="button"
                    tabIndex={-1}
                    className={active ? "table-builder-cell is-active" : "table-builder-cell"}
                    aria-label={`插入 ${row} 行 × ${col} 列表格`}
                    disabled={tableInsertDisabled}
                    onMouseDown={keepEditorFocus}
                    onMouseEnter={() => setTablePickerHover({ rows: row, cols: col })}
                    onClick={() => insertTable(row, col)}
                  />
                );
              })}
            </div>
            <span className="table-builder-size">
              {tablePickerHover ? `${previewRows} 行 × ${previewCols} 列` : "移动鼠标选择尺寸，或在下方输入"}
            </span>
            <div className="table-builder-fields">
              <label>
                行数
                <input
                  type="number"
                  min={1}
                  max={100}
                  value={tableRows}
                  aria-label="表格行数"
                  onChange={(event) => setTableRows(event.target.value)}
                />
              </label>
              <label>
                列数
                <input
                  type="number"
                  min={1}
                  max={20}
                  value={tableCols}
                  aria-label="表格列数"
                  onChange={(event) => setTableCols(event.target.value)}
                />
              </label>
              <button
                type="button"
                className="table-builder-insert"
                onMouseDown={keepEditorFocus}
                disabled={tableInsertDisabled || !validTableSize}
                onClick={() => insertTable(tableRowsValue, tableColsValue)}
              >
                插入
              </button>
              <label className="table-builder-header-toggle">
                <input
                  type="checkbox"
                  checked={tableWithHeader}
                  onChange={(event) => setTableWithHeader(event.target.checked)}
                />
                首行作为表头
              </label>
            </div>
            {editor?.isActive("table") ? <span className="table-builder-hint">已位于表格内；请把光标移到表格外部再插入新表格</span> : null}
          </div>
        ) : null}
      </div>

      <div className="format-panel-group">
        <span className="format-panel-label">装饰</span>
        <div className="format-grid">
          <button
            type="button"
            className={
              currentBlockFormat.focusMode
                ? "format-button format-decor-button is-active"
                : "format-button format-decor-button"
            }
            onMouseDown={keepEditorFocus}
            onClick={() => onApplyBlockFormat({ focusMode: !currentBlockFormat.focusMode })}
            disabled={disabled}
          >
            <span className="format-decor-chip format-decor-chip-focus" aria-hidden="true">
              <span className="format-decor-focus-bar" />
              <span>焦点</span>
            </span>
          </button>
          <button
            type="button"
            className={
              currentBlockFormat.cardMode
                ? "format-button format-decor-button is-active"
                : "format-button format-decor-button"
            }
            onMouseDown={keepEditorFocus}
            onClick={() => onApplyBlockFormat({ cardMode: !currentBlockFormat.cardMode })}
            disabled={disabled}
          >
            <span className="format-decor-chip format-decor-chip-card" aria-hidden="true">
              <span>块</span>
            </span>
          </button>
          <button
            type="button"
            className={
              currentBlockFormat.doodleMode !== "none"
                ? "format-button format-decor-button is-active"
                : "format-button format-decor-button"
            }
            onMouseDown={keepEditorFocus}
            onClick={() => setDoodleMenuOpen((current) => !current)}
            disabled={disabled}
            title="手绘涂鸦装饰（多种样式）"
          >
            <span className="format-decor-chip format-decor-chip-doodle" aria-hidden="true">
              <span>涂鸦</span>
            </span>
          </button>
        </div>
        {doodleMenuOpen ? (
          <div className="format-doodle-menu" role="group" aria-label="涂鸦样式">
            {DOODLE_STYLES.map((style) => (
              <button
                key={style.id}
                type="button"
                className={`format-doodle-sample format-doodle-${style.id}${currentBlockFormat.doodleMode === style.id ? " is-active" : ""}`}
                onMouseDown={keepEditorFocus}
                onClick={() => {
                  onApplyBlockFormat({ doodleMode: style.id });
                  setDoodleMenuOpen(false);
                }}
                disabled={disabled}
              >
                {style.label}
              </button>
            ))}
          </div>
        ) : null}
      </div>

      <div className="format-panel-group">
        <span className="format-panel-label">我的样式</span>
        <div className="format-style-list">
          {customStyles.length === 0 && !styleNaming ? (
            <span className="format-style-empty">把当前块格式保存成可复用样式</span>
          ) : null}
          {customStyles.map((style) => (
            <span key={style.id} className="format-style-row">
              <button
                type="button"
                className="format-style-apply"
                onMouseDown={keepEditorFocus}
                onClick={() => onApplyBlockFormat(style.attrs)}
                disabled={disabled}
                title={`套用「${style.name}」`}
              >
                {style.name}
              </button>
              <button
                type="button"
                className="format-style-delete"
                aria-label={`删除样式「${style.name}」`}
                onClick={() => setCustomStyles((current) => current.filter((item) => item.id !== style.id))}
              >
                <X size={12} />
              </button>
            </span>
          ))}
          {styleNaming ? (
            <span className="format-style-row format-style-naming">
              <input
                autoFocus
                value={styleNameDraft}
                placeholder="样式名"
                aria-label="样式名"
                onKeyDown={(event) => {
                  if (event.key === "Enter") {
                    event.preventDefault();
                    saveStyleWithName();
                  }
                  if (event.key === "Escape") {
                    event.preventDefault();
                    setStyleNaming(false);
                  }
                }}
                onChange={(event) => setStyleNameDraft(event.target.value)}
              />
              <button type="button" className="format-style-delete" title="保存" aria-label="保存样式" onClick={saveStyleWithName}>
                <Check size={12} />
              </button>
            </span>
          ) : (
            <button
              type="button"
              className="format-style-save"
              onMouseDown={keepEditorFocus}
              onClick={() => {
                setStyleNameDraft("");
                setStyleNaming(true);
              }}
              disabled={disabled}
            >
              存为样式
            </button>
          )}
        </div>
      </div>

      <div className="format-panel-group">
        <span className="format-panel-label">颜色</span>
        <div className="format-color-grid">
          {FORMAT_COLORS.map((color) => (
            <button
              key={color.id}
              type="button"
              className={
                currentBlockFormat.colorToken === color.id ? "format-color-button is-active" : "format-color-button"
              }
              style={{ "--format-swatch": color.swatch } as React.CSSProperties}
              title={color.label}
              aria-label={color.label}
              onMouseDown={keepEditorFocus}
              onClick={() => onApplyBlockFormat({ colorToken: color.id, customColor: "" })}
              disabled={disabled}
            >
              {currentBlockFormat.colorToken === color.id ? <Check size={14} /> : null}
            </button>
          ))}
          <button
            type="button"
            className={
              currentBlockFormat.customColor
                ? "format-color-button format-color-button-rainbow is-active"
                : "format-color-button format-color-button-rainbow"
            }
            title="自定义颜色"
            aria-label="自定义颜色"
            onMouseDown={keepEditorFocus}
            onClick={() => customColorInputRef.current?.click()}
            disabled={disabled}
          >
            {currentBlockFormat.customColor ? <Check size={14} /> : null}
          </button>
        </div>
        <input
          ref={customColorInputRef}
          className="format-color-input"
          type="color"
          value={currentColorValue}
          onChange={onCustomColorChange}
        />
      </div>

      <div className="format-panel-group">
        <span className="format-panel-label">字体</span>
        <div className="format-font-grid">
          {FONT_PRESETS.map((preset) => (
            <button
              key={preset.id}
              type="button"
              className={currentFontPresetId === preset.id ? "format-font-button is-active" : "format-font-button"}
              title={preset.label}
              aria-label={preset.label}
              style={
                {
                  "--format-font-family":
                    preset.family ||
                    'var(--editor-font-family, "SF Pro Text", "PingFang SC", "Helvetica Neue", sans-serif)'
                } as React.CSSProperties
              }
              onMouseDown={keepEditorFocus}
              onClick={() => onFontPreset(preset.id)}
              disabled={!settingsReady}
            >
              <span className="format-font-preview">{preset.preview}</span>
              <span className="format-font-label">{preset.label}</span>
            </button>
          ))}
        </div>
      </div>

      {tableToolbarVisible && editor ? (
        <div className="format-panel-group">
          <span className="format-panel-label">表格</span>
          {tableToolGroups.map((group) => (
            <div key={group.label} className="table-tools-section" role="group" aria-label={`表格${group.label}`}>
              <span className="table-tools-caption">{group.label}</span>
              <div className="table-tools-grid">
                {group.items.map((item) => (
                  <button
                    key={item.key}
                    type="button"
                    className="format-button table-tools-button"
                    title={item.title}
                    onMouseDown={keepEditorFocus}
                    onClick={() => onRunTableCommand(() => item.run(editor.chain().focus()).run())}
                  >
                    {item.icon}
                    <span>{item.label}</span>
                  </button>
                ))}
              </div>
            </div>
          ))}
          <div className="format-panel-subgroup" aria-label="单元格背景色">
            <span className="format-panel-label">单元格底色</span>
            <div className="format-color-grid table-color-grid">
              {TABLE_CELL_COLORS.map((color) => (
                <button
                  key={color.value}
                  type="button"
                  className="format-color-button"
                  title={color.label}
                  aria-label={`单元格背景：${color.label}`}
                  style={{ "--format-swatch": color.value } as React.CSSProperties}
                  onMouseDown={keepEditorFocus}
                  onClick={() => onRunTableCommand(() => editor.chain().focus().setCellAttribute("backgroundColor", color.value).run())}
                />
              ))}
              <button
                type="button"
                className="format-button table-color-clear"
                onMouseDown={keepEditorFocus}
                onClick={() => onRunTableCommand(() => editor.chain().focus().setCellAttribute("backgroundColor", null).run())}
              >
                清除
              </button>
            </div>
          </div>
          <button
            type="button"
            className="format-button danger table-tools-delete"
            onMouseDown={keepEditorFocus}
            onClick={() => onRunTableCommand(() => editor.chain().focus().deleteTable().run())}
          >
            <Trash2 size={14} />
            删除整个表格
          </button>
        </div>
      ) : null}
    </aside>
  );
});
