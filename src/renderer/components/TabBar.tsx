import { memo, useEffect, useState } from "react";
import { Plus, X } from "lucide-react";

export type TabItem = { noteId: string; title: string; dirty: boolean };

type TabBarProps = {
  tabs: TabItem[];
  activeIndex: number;
  onSelect: (index: number) => void;
  onClose: (index: number) => void;
  onCloseOthers?: (index: number) => void;
  onCloseLeft?: (index: number) => void;
  onCloseRight?: (index: number) => void;
  onNew: () => void;
};

type TabMenuState = {
  index: number;
  x: number;
  y: number;
};

/** 多标签条：仅在多于一个标签时渲染，支持中键关闭与右键批量关闭菜单 */
export const TabBar = memo(function TabBar({
  tabs,
  activeIndex,
  onSelect,
  onClose,
  onCloseOthers,
  onCloseLeft,
  onCloseRight,
  onNew
}: TabBarProps) {
  const [menu, setMenu] = useState<TabMenuState | null>(null);

  useEffect(() => {
    if (!menu) return;
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === "Escape") setMenu(null);
    };
    const onWheel = () => setMenu(null);
    window.addEventListener("keydown", onKeyDown);
    window.addEventListener("wheel", onWheel, { passive: true });
    return () => {
      window.removeEventListener("keydown", onKeyDown);
      window.removeEventListener("wheel", onWheel);
    };
  }, [menu]);

  if (tabs.length <= 1) return null;

  const activeMenu = menu && menu.index >= 0 && menu.index < tabs.length ? menu : null;

  return (
    <>
      <div className="tabbar" role="tablist" aria-label="笔记标签页">
        {tabs.map((tab, index) => (
          <div
            key={tab.noteId}
            role="tab"
            aria-selected={index === activeIndex}
            className={index === activeIndex ? "tabbar-tab is-active" : "tabbar-tab"}
            onAuxClick={(event) => {
              if (event.button === 1) {
                event.preventDefault();
                onClose(index);
              }
            }}
            onContextMenu={(event) => {
              event.preventDefault();
              event.stopPropagation();
              const maxX = typeof window !== "undefined" ? Math.max(8, window.innerWidth - 188) : event.clientX;
              const maxY = typeof window !== "undefined" ? Math.max(8, window.innerHeight - 210) : event.clientY;
              setMenu({
                index,
                x: Math.min(event.clientX, maxX),
                y: Math.min(event.clientY, maxY)
              });
            }}
          >
            <button type="button" className="tabbar-tab-label" onClick={() => onSelect(index)} title={tab.title}>
              <span className="tabbar-tab-title">{tab.title || "未命名记录"}</span>
              {tab.dirty ? <span className="tabbar-tab-dot" aria-label="有修改" /> : null}
            </button>
            <button type="button" className="tabbar-tab-close" aria-label="关闭标签页" onClick={() => onClose(index)}>
              <X size={11} />
            </button>
          </div>
        ))}
        <button type="button" className="tabbar-new" onClick={onNew} title="新建标签页（Ctrl+T）" aria-label="新建标签页">
          <Plus size={13} />
        </button>
      </div>

      {activeMenu ? (
        <div
          className="tabbar-ctx-backdrop"
          role="presentation"
          onMouseDown={() => setMenu(null)}
          onContextMenu={(event) => {
            event.preventDefault();
            setMenu(null);
          }}
        >
          <div
            className="tabbar-ctx-menu"
            style={{ left: activeMenu.x, top: activeMenu.y }}
            role="menu"
            aria-label="标签页操作"
            onMouseDown={(event) => event.stopPropagation()}
          >
            <button
              type="button"
              role="menuitem"
              onClick={() => {
                const idx = activeMenu.index;
                setMenu(null);
                onClose(idx);
              }}
            >
              关闭标签页
            </button>
            <button
              type="button"
              role="menuitem"
              disabled={tabs.length <= 1}
              onClick={() => {
                const idx = activeMenu.index;
                setMenu(null);
                onCloseOthers?.(idx);
              }}
            >
              关闭其他标签页
            </button>
            <button
              type="button"
              role="menuitem"
              disabled={activeMenu.index <= 0}
              onClick={() => {
                const idx = activeMenu.index;
                setMenu(null);
                onCloseLeft?.(idx);
              }}
            >
              关闭左侧所有标签页
            </button>
            <button
              type="button"
              role="menuitem"
              disabled={activeMenu.index >= tabs.length - 1}
              onClick={() => {
                const idx = activeMenu.index;
                setMenu(null);
                onCloseRight?.(idx);
              }}
            >
              关闭右侧所有标签页
            </button>
            <span className="tabbar-ctx-divider" aria-hidden="true" />
            <button
              type="button"
              role="menuitem"
              onClick={() => {
                setMenu(null);
                onNew();
              }}
            >
              新建标签页
            </button>
          </div>
        </div>
      ) : null}
    </>
  );
});
