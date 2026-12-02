export type TabCloseScope = "one" | "others" | "left" | "right";

export type TabClosePlan = {
  nextTabs: string[];
  closedIds: string[];
  nextActiveIndex: number;
  activeTabClosed: boolean;
};

/** 保持首次出现顺序对标签 ID 去重，防止同一篇笔记重复出现在标签栏 */
export function dedupeTabs(tabs: string[]): string[] {
  const seen = new Set<string>();
  const result: string[] = [];
  for (const id of tabs) {
    if (!id || seen.has(id)) continue;
    seen.add(id);
    result.push(id);
  }
  return result;
}

/** 计算关闭指定范围标签后保留的标签列表、被关闭 ID 与新的激活索引 */
export function computeRemainingTabs(
  tabs: string[],
  activeIndex: number,
  targetIndex: number,
  scope: TabCloseScope
): TabClosePlan {
  if (tabs.length <= 1 || targetIndex < 0 || targetIndex >= tabs.length) {
    return {
      nextTabs: tabs,
      closedIds: [],
      nextActiveIndex: Math.max(0, Math.min(activeIndex, Math.max(tabs.length - 1, 0))),
      activeTabClosed: false
    };
  }

  const nextTabs: string[] = [];
  const closedIds: string[] = [];

  for (let i = 0; i < tabs.length; i += 1) {
    const keep =
      scope === "one"
        ? i !== targetIndex
        : scope === "others"
          ? i === targetIndex
          : scope === "left"
            ? i >= targetIndex
            : i <= targetIndex;

    if (keep) nextTabs.push(tabs[i]);
    else closedIds.push(tabs[i]);
  }

  if (nextTabs.length === 0 || closedIds.length === 0) {
    return {
      nextTabs: tabs,
      closedIds: [],
      nextActiveIndex: Math.max(0, Math.min(activeIndex, tabs.length - 1)),
      activeTabClosed: false
    };
  }

  const activeId = tabs[activeIndex];
  const preservedActiveIndex = activeId ? nextTabs.indexOf(activeId) : -1;
  if (preservedActiveIndex >= 0) {
    return {
      nextTabs,
      closedIds,
      nextActiveIndex: preservedActiveIndex,
      activeTabClosed: false
    };
  }

  const fallbackIndex =
    scope === "one"
      ? Math.max(0, Math.min(targetIndex, nextTabs.length - 1))
      : Math.max(0, nextTabs.indexOf(tabs[targetIndex]));

  return {
    nextTabs,
    closedIds,
    nextActiveIndex: fallbackIndex,
    activeTabClosed: true
  };
}
