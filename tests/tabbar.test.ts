// @vitest-environment jsdom
import { act, createElement } from "react";
import { createRoot } from "react-dom/client";
import { describe, expect, it, vi } from "vitest";
import { TabBar } from "../src/renderer/components/TabBar";
import { computeRemainingTabs, dedupeTabs } from "../src/renderer/utils/tabs";

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

describe("tab calculations", () => {
  it("deduplicates tab note IDs preserving first-seen order", () => {
    expect(dedupeTabs(["a", "b", "a", "", "c", "b"])).toEqual(["a", "b", "c"]);
  });

  it("closes a non-active tab without affecting the active tab or remaining tabs", () => {
    const closeLeft = computeRemainingTabs(["a", "b", "c"], 1, 0, "one");
    expect(closeLeft).toEqual({
      nextTabs: ["b", "c"],
      closedIds: ["a"],
      nextActiveIndex: 0,
      activeTabClosed: false
    });

    const closeRight = computeRemainingTabs(["a", "b", "c"], 1, 2, "one");
    expect(closeRight).toEqual({
      nextTabs: ["a", "b"],
      closedIds: ["c"],
      nextActiveIndex: 1,
      activeTabClosed: false
    });
  });

  it("closes right, left, and other tabs while preserving targeted tabs cleanly", () => {
    expect(computeRemainingTabs(["a", "b", "c", "d"], 1, 1, "right")).toEqual({
      nextTabs: ["a", "b"],
      closedIds: ["c", "d"],
      nextActiveIndex: 1,
      activeTabClosed: false
    });

    expect(computeRemainingTabs(["a", "b", "c", "d"], 3, 1, "right")).toEqual({
      nextTabs: ["a", "b"],
      closedIds: ["c", "d"],
      nextActiveIndex: 1,
      activeTabClosed: true
    });

    expect(computeRemainingTabs(["a", "b", "c", "d"], 2, 2, "left")).toEqual({
      nextTabs: ["c", "d"],
      closedIds: ["a", "b"],
      nextActiveIndex: 0,
      activeTabClosed: false
    });

    expect(computeRemainingTabs(["a", "b", "c"], 0, 1, "others")).toEqual({
      nextTabs: ["b"],
      closedIds: ["a", "c"],
      nextActiveIndex: 0,
      activeTabClosed: true
    });
  });
});

describe("TabBar", () => {
  it("renders nothing with a single tab and supports context-menu & middle-click actions", () => {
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
    const onCloseOthers = vi.fn();
    const onCloseLeft = vi.fn();
    const onCloseRight = vi.fn();
    const onNew = vi.fn();

    act(() => {
      root.render(
        createElement(TabBar, {
          tabs: [
            { noteId: "a", title: "第一篇", dirty: false },
            { noteId: "b", title: "", dirty: true },
            { noteId: "c", title: "第三篇", dirty: false }
          ],
          activeIndex: 1,
          onSelect,
          onClose,
          onCloseOthers,
          onCloseLeft,
          onCloseRight,
          onNew
        })
      );
    });

    const tabs = host.querySelectorAll('[role="tab"]');
    expect(tabs).toHaveLength(3);
    expect(tabs[1]?.textContent).toContain("未命名记录");
    expect(tabs[1]?.querySelector(".tabbar-tab-dot")).not.toBeNull();

    // Right-click on first tab: left disabled, right enabled
    act(() => {
      tabs[0]?.dispatchEvent(new MouseEvent("contextmenu", { bubbles: true, cancelable: true, clientX: 50, clientY: 50 }));
    });
    const menuItems = Array.from(host.querySelectorAll<HTMLButtonElement>('.tabbar-ctx-menu [role="menuitem"]'));
    expect(menuItems.map((b) => b.textContent)).toEqual([
      "关闭标签页",
      "关闭其他标签页",
      "关闭左侧所有标签页",
      "关闭右侧所有标签页",
      "新建标签页"
    ]);
    expect(menuItems[2]?.disabled).toBe(true);
    expect(menuItems[3]?.disabled).toBe(false);

    act(() => {
      menuItems[3]?.click();
    });
    expect(onCloseRight).toHaveBeenCalledWith(0);

    // Right-click on middle tab and click close others
    act(() => {
      tabs[1]?.dispatchEvent(new MouseEvent("contextmenu", { bubbles: true, cancelable: true, clientX: 60, clientY: 50 }));
    });
    const middleMenu = Array.from(host.querySelectorAll<HTMLButtonElement>('.tabbar-ctx-menu [role="menuitem"]'));
    act(() => {
      middleMenu[1]?.click();
    });
    expect(onCloseOthers).toHaveBeenCalledWith(1);

    // Middle-click on third tab closes it
    act(() => {
      tabs[2]?.dispatchEvent(new MouseEvent("auxclick", { bubbles: true, cancelable: true, button: 1 }));
    });
    expect(onClose).toHaveBeenCalledWith(2);

    act(() => {
      root.unmount();
    });
    host.remove();
  });
});
