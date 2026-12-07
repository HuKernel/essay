import { memo, useEffect, useMemo, useRef, useState } from "react";
import {
  Archive,
  ArchiveRestore,
  CheckSquare,
  Folder,
  ListTodo,
  Pin,
  PinOff,
  Square,
  Star,
  StarOff,
  Trash2
} from "lucide-react";
import type { NoteRecord } from "../../shared/types";
import type { DragEvent as ReactDragEvent } from "react";
import type { ViewMode } from "../constants";
import { HighlightedText } from "./common";
import { canBatchTrash, getBatchTrashTargets, retainVisibleNoteIds } from "../utils/note-selection";
import { formatTime, type OpenTask } from "../utils/text";

type DocumentListPageProps = {
  viewMode: ViewMode;
  filteredNotes: NoteRecord[];
  activeId: string;
  searchKeyword: string;
  searchSnippets?: Record<string, string>;
  hasFilter: boolean;
  filterLabel?: string;
  openTasks: OpenTask[];
  onOpenNoteNewTab: (id: string) => void;
  listSort: "default" | "updated" | "created" | "title";
  onListSortChange: (sort: "default" | "updated" | "created" | "title") => void;
  onOpenNote: (id: string) => void;
  onToggleTask: (task: OpenTask) => void;
  onCreateDailyNote?: (dateKey: string) => void;
  onTogglePin: (id: string) => void;
  onToggleFavorite: (id: string) => void;
  onToggleArchive: (id: string) => void;
  onDeleteNote: (id: string) => void;
  onRestoreNote: (id: string) => void;
  onPurgeNote: (id: string) => void;
  onEmptyTrash?: () => void;
  onBatchDelete: (ids: string[]) => void;
  selectionScope: string;
  batchBusy: boolean;
};

const VIEW_TITLES: Partial<Record<ViewMode, string>> = {
  active: "全部记录",
  recent: "最近编辑",
  favorites: "收藏",
  tasks: "待办",
  archive: "归档",
  trash: "回收站",
  calendar: "日历"
};

const WEEKDAY_LABELS = ["日", "一", "二", "三", "四", "五", "六"];
const INITIAL_LIST_BATCH = 60;
const LIST_BATCH_STEP = 60;

function dayKeyOf(value: string | Date) {
  const date = typeof value === "string" ? new Date(value) : value;
  const month = `${date.getMonth() + 1}`.padStart(2, "0");
  const day = `${date.getDate()}`.padStart(2, "0");
  return `${date.getFullYear()}-${month}-${day}`;
}

export const DocumentListPage = memo(function DocumentListPage(props: DocumentListPageProps) {
  const {
    viewMode,
    filteredNotes,
    activeId,
    searchKeyword,
    hasFilter,
    filterLabel,
    openTasks,
    onOpenNoteNewTab,
    listSort,
    onListSortChange,
    onOpenNote,
    onToggleTask,
    onCreateDailyNote,
    onTogglePin,
    onToggleFavorite,
    onToggleArchive,
    onDeleteNote,
    onRestoreNote,
    onPurgeNote,
    onEmptyTrash,
    onBatchDelete,
    selectionScope,
    batchBusy
  } = props;

  const [calendarMonth, setCalendarMonth] = useState(() => {
    const now = new Date();
    return new Date(now.getFullYear(), now.getMonth(), 1);
  });
  const [calendarDay, setCalendarDay] = useState<string | null>(() => dayKeyOf(new Date()));
  const [selectionMode, setSelectionMode] = useState(false);
  const [selectedIds, setSelectedIds] = useState<string[]>([]);
  const [visibleLimit, setVisibleLimit] = useState(INITIAL_LIST_BATCH);
  const [lastSelectionScope, setLastSelectionScope] = useState(selectionScope);
  if (lastSelectionScope !== selectionScope) {
    setLastSelectionScope(selectionScope);
    setSelectionMode(false);
    setSelectedIds([]);
    setVisibleLimit(INITIAL_LIST_BATCH);
  }
  const visibleSelectedIds = retainVisibleNoteIds(selectedIds, filteredNotes);

  const { calendarCells, dayNotes, dayTasks } = useMemo(() => {
    if (viewMode !== "calendar") {
      return {
        calendarCells: [] as Array<{ day: number; key: string; count: number } | null>,
        dayNotes: [] as NoteRecord[],
        dayTasks: [] as OpenTask[]
      };
    }
    const itemsByDay = new Map<string, number>();
    for (const note of filteredNotes) {
      const key = dayKeyOf(note.updatedAt);
      itemsByDay.set(key, (itemsByDay.get(key) ?? 0) + 1);
    }
    for (const task of openTasks) {
      const taskDay = task.dueDate ?? task.scheduledDate;
      if (taskDay) itemsByDay.set(taskDay, (itemsByDay.get(taskDay) ?? 0) + 1);
    }
    const monthPrefix = `${calendarMonth.getFullYear()}-${`${calendarMonth.getMonth() + 1}`.padStart(2, "0")}-`;
    const cells: Array<{ day: number; key: string; count: number } | null> = [
      ...Array.from({ length: calendarMonth.getDay() }, () => null),
      ...Array.from({ length: new Date(calendarMonth.getFullYear(), calendarMonth.getMonth() + 1, 0).getDate() }, (_, index) => {
        const day = index + 1;
        const key = `${monthPrefix}${`${day}`.padStart(2, "0")}`;
        return { day, key, count: itemsByDay.get(key) ?? 0 };
      })
    ];
    const selectedDayNotes = calendarDay
      ? filteredNotes
          .filter((note) => dayKeyOf(note.updatedAt) === calendarDay)
          .sort((a, b) => Date.parse(b.updatedAt) - Date.parse(a.updatedAt))
      : [];
    const selectedDayTasks = calendarDay
      ? openTasks.filter((task) => task.dueDate === calendarDay || task.scheduledDate === calendarDay)
      : [];
    return { calendarCells: cells, dayNotes: selectedDayNotes, dayTasks: selectedDayTasks };
  }, [viewMode, filteredNotes, openTasks, calendarMonth, calendarDay]);

  const totalListItems = viewMode === "tasks" ? openTasks.length : viewMode === "calendar" ? 0 : filteredNotes.length;
  const hasMoreItems = visibleLimit < totalListItems;
  const displayedTasks = useMemo(() => openTasks.slice(0, visibleLimit), [openTasks, visibleLimit]);
  const displayedNotes = useMemo(() => filteredNotes.slice(0, visibleLimit), [filteredNotes, visibleLimit]);
  const loadMoreRef = useRef<HTMLDivElement | null>(null);

  useEffect(() => {
    if (!hasMoreItems) return;
    const node = loadMoreRef.current;
    if (!node || typeof IntersectionObserver === "undefined") return;
    const observer = new IntersectionObserver(
      (entries) => {
        if (entries.some((entry) => entry.isIntersecting)) {
          setVisibleLimit((current) => current + LIST_BATCH_STEP);
        }
      },
      { rootMargin: "240px 0px" }
    );
    observer.observe(node);
    return () => observer.disconnect();
  }, [hasMoreItems, visibleLimit, totalListItems]);

  const todayKey = dayKeyOf(new Date());

  const emptyText = hasFilter ? "没有匹配的记录" : "这里还没有记录";

  function toggleSelected(noteId: string) {
    setSelectedIds((current) =>
      current.includes(noteId) ? current.filter((id) => id !== noteId) : [...retainVisibleNoteIds(current, filteredNotes), noteId]
    );
  }

  function noteDragStart(event: ReactDragEvent, noteId: string) {
    event.dataTransfer.setData("text/suiji-note", noteId);
    event.dataTransfer.effectAllowed = "move";
  }

  return (
    <div className="doc-list-page" aria-label="文档列表">
      <div className="doc-list-head">
        <h2>
          {viewMode === "tasks" ? <ListTodo size={18} /> : null}
          {filterLabel || (VIEW_TITLES[viewMode] ?? "全部记录")}
        </h2>
        {viewMode !== "tasks" && viewMode !== "calendar" ? (
          <label className="doc-list-sort">
            <span>排序</span>
            <select
              value={listSort}
              onChange={(event) => onListSortChange(event.target.value as "default" | "updated" | "created" | "title")}
              aria-label="列表排序"
            >
              <option value="default">默认</option>
              <option value="updated">最近编辑</option>
              <option value="created">创建时间</option>
              <option value="title">标题</option>
            </select>
          </label>
        ) : null}
        <span>{viewMode === "tasks" ? openTasks.length : filteredNotes.length} 篇</span>
      </div>

      {viewMode === "trash" && filteredNotes.length > 0 && onEmptyTrash ? (
        <div className="doc-list-batchbar">
          <button type="button" className="is-danger" disabled={batchBusy} onClick={onEmptyTrash}>
            <Trash2 size={13} />
            清空回收站
          </button>
        </div>
      ) : null}

      {canBatchTrash(viewMode) ? (
        <div className="doc-list-batchbar">
          {selectionMode ? (
            <>
              <button
                type="button"
                onClick={() =>
                  setSelectedIds(
                    visibleSelectedIds.length === filteredNotes.length ? [] : filteredNotes.map((note) => note.id)
                  )
                }
              >
                {visibleSelectedIds.length === filteredNotes.length && filteredNotes.length > 0 ? "取消全选" : "全选当前可见"}
              </button>
              <button type="button" onClick={() => setSelectionMode(false)}>
                取消多选
              </button>
              <button
                type="button"
                className="is-danger"
                disabled={batchBusy || visibleSelectedIds.length === 0}
                onClick={() => {
                  onBatchDelete(getBatchTrashTargets(visibleSelectedIds, filteredNotes).map((note) => note.id));
                  setSelectionMode(false);
                  setSelectedIds([]);
                }}
              >
                移到回收站{visibleSelectedIds.length ? `（${visibleSelectedIds.length}）` : ""}
              </button>
              <span>已选 {visibleSelectedIds.length} 篇</span>
            </>
          ) : (
            <button type="button" disabled={batchBusy} onClick={() => setSelectionMode(true)}>
              多选
            </button>
          )}
        </div>
      ) : null}

      {viewMode === "calendar" ? (
        <div className="calendar-wrap is-page">
          <div className="calendar-nav">
            <button
              type="button"
              aria-label="上个月"
              onClick={() => setCalendarMonth(new Date(calendarMonth.getFullYear(), calendarMonth.getMonth() - 1, 1))}
            >
              ‹
            </button>
            <strong>
              {calendarMonth.getFullYear()}年{calendarMonth.getMonth() + 1}月
            </strong>
            <button
              type="button"
              aria-label="下个月"
              onClick={() => setCalendarMonth(new Date(calendarMonth.getFullYear(), calendarMonth.getMonth() + 1, 1))}
            >
              ›
            </button>
            <button
              type="button"
              className="calendar-today"
              onClick={() => {
                const now = new Date();
                setCalendarMonth(new Date(now.getFullYear(), now.getMonth(), 1));
                setCalendarDay(todayKey);
              }}
            >
              今天
            </button>
          </div>
          <div className="calendar-grid">
            {WEEKDAY_LABELS.map((label) => (
              <span key={label} className="calendar-weekday">
                {label}
              </span>
            ))}
            {calendarCells.map((cell, index) =>
              cell ? (
                <button
                  key={cell.key}
                  type="button"
                  title={cell.count ? `${cell.count} 条记录` : undefined}
                  className={[
                    "calendar-cell",
                    cell.key === calendarDay ? "is-selected" : "",
                    cell.key === todayKey ? "is-today" : ""
                  ]
                    .filter(Boolean)
                    .join(" ")}
                  onClick={() => setCalendarDay(cell.key === calendarDay ? null : cell.key)}
                >
                  <span>{cell.day}</span>
                  {cell.count ? <span className="calendar-dot" /> : null}
                </button>
              ) : (
                <span key={`pad-${index}`} className="calendar-pad" />
              )
            )}
          </div>
          {calendarDay ? (
            <>
              <div className="calendar-day-head">
                <div className="doc-list-section-label">
                  {calendarDay} 的记录 · {dayNotes.length}
                  {dayTasks.length > 0 ? ` · 待办 ${dayTasks.length}` : ""}
                </div>
                {onCreateDailyNote ? (
                  <button
                    type="button"
                    className="calendar-day-create"
                    onClick={() => onCreateDailyNote(calendarDay)}
                  >
                    + 新建当日记录
                  </button>
                ) : null}
              </div>
              {dayTasks.length > 0 ? (
                <div className="calendar-day-tasks">
                  {dayTasks.map((task, index) => (
                    <button
                      key={`${task.noteId}-${task.taskIndex}-${index}`}
                      type="button"
                      className="calendar-day-task"
                      onClick={() => onOpenNote(task.noteId)}
                    >
                      <span className="calendar-day-task-text">{task.text || "未命名待办"}</span>
                      <span className="calendar-day-task-note">{task.noteTitle}</span>
                    </button>
                  ))}
                </div>
              ) : null}
              <div className="doc-list-grid">
                {dayNotes.length === 0 ? (
                  <p className="doc-list-empty">这一天没有记录</p>
                ) : (
                  dayNotes.map((note) => (
                    <button
                      key={note.id}
                      type="button"
                      className={note.id === activeId ? "home-doc-row is-active" : "home-doc-row"}
                      onClick={() => onOpenNote(note.id)}
                    >
                      <strong>{note.title || "未命名记录"}</strong>
                      <span>{note.excerpt || "空记录"}</span>
                      <em>{formatTime(note.updatedAt)}</em>
                    </button>
                  ))
                )}
              </div>
            </>
          ) : null}
        </div>
      ) : viewMode === "tasks" ? (
        <div className="doc-list-grid">
          {openTasks.length === 0 ? (
            <p className="doc-list-empty">没有未完成的待办事项</p>
          ) : (
            displayedTasks.map((task, index) => (
              <div key={`${task.noteId}-${index}`} className="note-item is-task">
                <div className="note-item-header">
                  <span className="note-title">
                    <button
                      type="button"
                      className="task-toggle"
                      aria-label={`完成待办：${task.text || "未命名待办"}`}
                      title="标记完成"
                      onClick={() => onToggleTask(task)}
                    >
                      <Square size={15} />
                    </button>
                    <span className="note-title-text">{task.text || "未命名待办"}</span>
                  </span>
                </div>
                <span className="note-excerpt">{task.noteTitle}</span>
                <span className="note-time">{formatTime(task.updatedAt)}</span>
              </div>
            ))
          )}
        </div>
      ) : (
        <div className="doc-list-grid">
          {filteredNotes.length === 0 ? (
            <p className="doc-list-empty">{emptyText}</p>
          ) : (
            displayedNotes.map((note) => {
              const isSelected = selectionMode && visibleSelectedIds.includes(note.id);
              return (
              <div
                key={note.id}
                className={[
                  note.id === activeId ? "note-item is-active" : "note-item",
                  isSelected ? "is-selected" : ""
                ].filter(Boolean).join(" ")}
                role="button"
                tabIndex={0}
                draggable={!selectionMode}
                onDragStart={(event) => noteDragStart(event, note.id)}
                onClick={(event) => {
                  if (selectionMode) {
                    event.stopPropagation();
                    toggleSelected(note.id);
                    return;
                  }
                  if (event.ctrlKey || event.metaKey) onOpenNoteNewTab(note.id);
                  else onOpenNote(note.id);
                }}
                onKeyDown={(event) => {
                  if (event.key === "Enter" || event.key === " ") {
                    event.preventDefault();
                    if (selectionMode) toggleSelected(note.id);
                    else onOpenNote(note.id);
                  }
                }}
              >
                {note.coverAsset ? (
                  <span className="note-item-cover" aria-hidden="true">
                    <img src={`suiji-asset://${note.coverAsset}`} alt="" draggable={false} loading="lazy" decoding="async" />
                  </span>
                ) : null}
                <div className={selectionMode ? "note-item-header has-check" : "note-item-header"}>
                  {selectionMode ? (
                    <button
                      type="button"
                      className={isSelected ? "note-check is-checked" : "note-check"}
                      aria-pressed={isSelected}
                      aria-label={isSelected ? "取消选择记录" : "选择记录"}
                      onClick={(event) => {
                        event.stopPropagation();
                        toggleSelected(note.id);
                      }}
                    >
                      {isSelected ? <CheckSquare size={15} /> : <Square size={15} />}
                    </button>
                  ) : null}
                  <span className="note-title">
                    {note.pinnedAt ? <Pin size={13} className="note-pin-mark" /> : null}
                    <span className="note-title-text">
                      <HighlightedText text={note.title} keyword={searchKeyword} />
                    </span>
                  </span>
                  {!selectionMode ? (
                  <div className="note-actions">
                    <button
                      type="button"
                      title={note.pinnedAt ? "取消置顶" : "置顶"}
                      aria-label={note.pinnedAt ? "取消置顶" : "置顶"}
                      onClick={(event) => {
                        event.stopPropagation();
                        onTogglePin(note.id);
                      }}
                    >
                      {note.pinnedAt ? <PinOff size={14} /> : <Pin size={14} />}
                    </button>
                    {note.trashedAt ? (
                      <>
                        <button
                          type="button"
                          title="恢复记录"
                          aria-label="恢复记录"
                          onClick={(event) => {
                            event.stopPropagation();
                            onRestoreNote(note.id);
                          }}
                        >
                          <ArchiveRestore size={14} />
                        </button>
                        <button
                          type="button"
                          title="永久删除"
                          aria-label="永久删除"
                          onClick={(event) => {
                            event.stopPropagation();
                            onPurgeNote(note.id);
                          }}
                        >
                          <Trash2 size={14} />
                        </button>
                      </>
                    ) : (
                      <>
                        <button
                          type="button"
                          title={note.favoriteAt ? "取消收藏" : "收藏"}
                          aria-label={note.favoriteAt ? "取消收藏" : "收藏"}
                          onClick={(event) => {
                            event.stopPropagation();
                            onToggleFavorite(note.id);
                          }}
                        >
                          {note.favoriteAt ? <StarOff size={14} /> : <Star size={14} />}
                        </button>
                        <button
                          type="button"
                          title={note.archivedAt ? "取消归档" : "归档"}
                          aria-label={note.archivedAt ? "取消归档" : "归档"}
                          onClick={(event) => {
                            event.stopPropagation();
                            onToggleArchive(note.id);
                          }}
                        >
                          {note.archivedAt ? <ArchiveRestore size={14} /> : <Archive size={14} />}
                        </button>
                      </>
                    )}
                    {!note.trashedAt ? (
                      <button
                        type="button"
                        title="移到回收站"
                        aria-label="移到回收站"
                        onClick={(event) => {
                          event.stopPropagation();
                          onDeleteNote(note.id);
                        }}
                      >
                        <Trash2 size={14} />
                      </button>
                    ) : null}
                  </div>
                  ) : null}
                </div>
                {note.folder || note.tags.length > 0 ? (
                  <div className="note-meta">
                    {note.folder ? (
                      <span className="note-folder">
                        <Folder size={12} />
                        {note.folder}
                      </span>
                    ) : null}
                    {note.tags.slice(0, 2).map((tag) => (
                      <span key={tag} className="note-tag">
                        <HighlightedText text={tag} keyword={searchKeyword} />
                      </span>
                    ))}
                  </div>
                ) : null}
                <span className="note-excerpt">
                  <HighlightedText
                    text={(searchKeyword && props.searchSnippets?.[note.id]) || note.excerpt || "空记录"}
                    keyword={searchKeyword}
                  />
                </span>
                <span className="note-time">{formatTime(note.updatedAt)}</span>
              </div>
              );
            })
          )}
        </div>
      )}
      {hasMoreItems ? (
        <div ref={loadMoreRef} className="doc-list-load-more">
          <button type="button" onClick={() => setVisibleLimit((current) => current + LIST_BATCH_STEP)}>
            加载更多（剩余 {totalListItems - visibleLimit} 条）
          </button>
        </div>
      ) : null}
    </div>
  );
});
