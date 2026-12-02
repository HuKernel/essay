// @vitest-environment jsdom
import { act, createElement } from "react";
import { createRoot } from "react-dom/client";
import { describe, expect, it, vi } from "vitest";
import { TabBar } from "../src/renderer/components/TabBar";

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

describe("TabBar", () => {
  it("renders nothing with a single tab and renders full tablist with multiple tabs", () => {
    const host = document.createElement("div");
    document.body.appendChild(host);
    const root = createRoot(host);

    act(() => {
      root.render(
        createElement(TabBar, {
          tabs: [{ noteId: "a", title: "第一篇", dirty: false }],
          activeIndex: 0,
          onSelect: vi.fn(),
          onClose: vi.fn(),
          onNew: vi.fn()
        })
      );
    });
    expect(host.querySelector(".tabbar")).toBeNull();

    const onSelect = vi.fn();
    const onClose = vi.fn();
    const onNew = vi.fn();

    act(() => {
      root.render(
        createElement(TabBar, {
          tabs: [
            { noteId: "a", title: "第一篇", dirty: false },
            { noteId: "b", title: "", dirty: true }
          ],
          activeIndex: 1,
          onSelect,
          onClose,
          onNew
        })
      );
    });

    const tabs = host.querySelectorAll('[role="tab"]');
    expect(tabs).toHaveLength(2);
    expect(tabs[1]?.textContent).toContain("未命名记录");
    expect(tabs[1]?.querySelector(".tabbar-tab-dot")).not.toBeNull();

    act(() => {
      host.querySelector<HTMLButtonElement>(".tabbar-tab-label")?.click();
      host.querySelectorAll<HTMLButtonElement>(".tabbar-tab-close")[1]?.click();
      host.querySelector<HTMLButtonElement>(".tabbar-new")?.click();
    });

    expect(onSelect).toHaveBeenCalledWith(0);
    expect(onClose).toHaveBeenCalledWith(1);
    expect(onNew).toHaveBeenCalledOnce();

    act(() => {
      root.unmount();
    });
    host.remove();
  });
});
