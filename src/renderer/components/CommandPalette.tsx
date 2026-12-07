import { useEffect, useMemo, useRef, useState } from "react";
import { FileText, Terminal } from "lucide-react";
import { useDialogFocus } from "../hooks/useDialogFocus";
import { filterCommandItems } from "../utils/command-search";

export type CommandPaletteItem = {
  id: string;
  label: string;
  hint?: string;
  kind: "note" | "command";
  run: () => void;
};

type CommandPaletteProps = {
  items: CommandPaletteItem[];
  /** notes 模式只展示记录条目，用于纯跳转（Ctrl+O） */
  mode?: "all" | "notes";
  onClose: () => void;
};

export function CommandPalette({ items, mode = "all", onClose }: CommandPaletteProps) {
  const [query, setQuery] = useState("");
  const [activeIndex, setActiveIndex] = useState(0);
  const dialogRef = useRef<HTMLDivElement | null>(null);
  const inputRef = useRef<HTMLInputElement | null>(null);

  useEffect(() => {
    inputRef.current?.focus();
  }, []);
  useDialogFocus(dialogRef);

  const filtered = useMemo(() => filterCommandItems(items, query, 50), [items, query]);
  const selectedIndex = Math.min(activeIndex, Math.max(filtered.length - 1, 0));

  function pick(item: CommandPaletteItem | undefined) {
    if (!item) return;
    onClose();
    item.run();
  }

  function onKeyDown(event: React.KeyboardEvent) {
    if (event.key === "ArrowDown") {
      event.preventDefault();
      setActiveIndex(Math.min(selectedIndex + 1, Math.max(filtered.length - 1, 0)));
    } else if (event.key === "ArrowUp") {
      event.preventDefault();
      setActiveIndex(Math.max(selectedIndex - 1, 0));
    } else if (event.key === "Enter") {
      event.preventDefault();
      pick(filtered[selectedIndex]);
    } else if (event.key === "Escape") {
      event.preventDefault();
      onClose();
    }
  }

  return (
    <div className="modal-backdrop command-palette-backdrop" role="presentation" onMouseDown={onClose}>
      <div
        ref={dialogRef}
        className="command-palette"
        role="dialog"
        aria-modal="true"
        aria-label="命令面板"
        onMouseDown={(event) => event.stopPropagation()}
      >
        <input
          ref={inputRef}
          value={query}
          onChange={(event) => {
            setQuery(event.target.value);
            setActiveIndex(0);
          }}
          onKeyDown={onKeyDown}
          placeholder={mode === "notes" ? "搜索记录或输入拼音首字母..." : "搜索记录、拼音首字母，或输入 > 仅搜命令..."}
          aria-label={mode === "notes" ? "搜索记录" : "搜索记录或命令"}
        />
        <div className="command-palette-list" role="listbox">
          {filtered.length === 0 ? (
            <p className="note-list-empty" role="status">
              {mode === "notes" ? "没有匹配的记录" : "没有匹配的记录或命令"}
            </p>
          ) : (
            filtered.map((item, index) => (
              <button
                key={`${item.kind}-${item.id}`}
                type="button"
                role="option"
                aria-selected={index === selectedIndex}
                className={index === selectedIndex ? "command-palette-item is-active" : "command-palette-item"}
                onMouseEnter={() => setActiveIndex(index)}
                onClick={() => pick(item)}
              >
                {item.kind === "note" ? <FileText size={14} /> : <Terminal size={14} />}
                <span className="command-palette-label">{item.label}</span>
                {item.hint ? <span className="command-palette-hint">{item.hint}</span> : null}
              </button>
            ))
          )}
        </div>
      </div>
    </div>
  );
}
