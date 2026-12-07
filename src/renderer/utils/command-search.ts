const CJK_PATTERN = /[\u4e00-\u9fff]/;

const PINYIN_BOUNDARIES: ReadonlyArray<[string, string]> = [
  ["a", "阿"],
  ["b", "八"],
  ["c", "擦"],
  ["d", "搭"],
  ["e", "蛾"],
  ["f", "发"],
  ["g", "旮"],
  ["h", "哈"],
  ["j", "讥"],
  ["k", "咔"],
  ["l", "垃"],
  ["m", "妈"],
  ["n", "拿"],
  ["o", "哦"],
  ["p", "啪"],
  ["q", "期"],
  ["r", "然"],
  ["s", "撒"],
  ["t", "塌"],
  ["w", "挖"],
  ["x", "昔"],
  ["y", "压"],
  ["z", "匝"]
];

let pinyinCollator: Intl.Collator | null | undefined;
const initialCache = new Map<string, string>();

function getPinyinCollator(): Intl.Collator | null {
  if (pinyinCollator !== undefined) return pinyinCollator;
  try {
    pinyinCollator = new Intl.Collator("zh-Hans-CN-u-co-pinyin");
  } catch {
    pinyinCollator = null;
  }
  return pinyinCollator;
}

export function charPinyinInitial(ch: string): string {
  if (/^[a-z0-9]$/i.test(ch)) return ch.toLowerCase();
  if (!CJK_PATTERN.test(ch)) return "";

  const cached = initialCache.get(ch);
  if (cached !== undefined) return cached;

  const collator = getPinyinCollator();
  if (!collator) return "";

  let initial = "";
  for (const [letter, boundary] of PINYIN_BOUNDARIES) {
    if (collator.compare(ch, boundary) >= 0) initial = letter;
    else break;
  }
  initialCache.set(ch, initial);
  return initial;
}

export function toPinyinInitials(text: string): string {
  let out = "";
  for (const ch of text) out += charPinyinInitial(ch);
  return out;
}

function subsequenceScore(target: string, query: string): number {
  let qi = 0;
  let firstIdx = -1;
  let lastIdx = -1;
  let gaps = 0;
  for (let ti = 0; ti < target.length && qi < query.length; ti++) {
    if (target[ti] === query[qi]) {
      if (firstIdx === -1) firstIdx = ti;
      else gaps += ti - lastIdx - 1;
      lastIdx = ti;
      qi += 1;
    }
  }
  if (qi < query.length) return 0;
  return Math.max(20, 220 - firstIdx * 2 - gaps * 5);
}

/** 计算命令/文档条目与查询词的匹配度（前缀 > 子串 > 拼音首字母 > 提示/快捷键 > 模糊子序列） */
export function scoreCommandMatch(label: string, rawQuery: string, hint?: string): number {
  const query = rawQuery.trim().toLowerCase().replace(/\s+/g, "");
  if (!query) return 1;

  const compactLabel = label.toLowerCase().replace(/\s+/g, "");
  if (compactLabel.startsWith(query)) return 1000 - Math.min(compactLabel.length, 100);

  const subIdx = compactLabel.indexOf(query);
  if (subIdx >= 0) return 800 - Math.min(subIdx, 100);

  if (/^[a-z0-9]+$/.test(query)) {
    const initials = toPinyinInitials(compactLabel);
    if (initials.startsWith(query)) return 680 - Math.min(initials.length, 100);
    const pyIdx = initials.indexOf(query);
    if (pyIdx >= 0) return 560 - Math.min(pyIdx, 100);
    const pySub = subsequenceScore(initials, query);
    if (pySub > 0) return pySub;
  }

  if (hint) {
    const compactHint = hint.toLowerCase().replace(/\s+/g, "");
    const hintIdx = compactHint.indexOf(query);
    if (hintIdx >= 0) return 420 - Math.min(hintIdx, 100);
  }

  return subsequenceScore(compactLabel, query);
}

export function filterCommandItems<T extends { label: string; hint?: string; kind?: string }>(
  items: T[],
  query: string,
  limit = 50
): T[] {
  const trimmed = query.trim();
  const commandOnly = trimmed.startsWith(">");
  const pool = commandOnly ? items.filter((item) => !item.kind || item.kind === "command") : items;
  const effectiveQuery = commandOnly ? trimmed.slice(1).trim() : trimmed;
  if (!effectiveQuery) return pool.slice(0, limit);

  const scored: Array<{ item: T; score: number; index: number }> = [];
  for (let i = 0; i < pool.length; i++) {
    const item = pool[i];
    const score = scoreCommandMatch(item.label, effectiveQuery, item.hint);
    if (score > 0) scored.push({ item, score, index: i });
  }
  scored.sort((a, b) => b.score - a.score || a.index - b.index);
  return scored.slice(0, limit).map((entry) => entry.item);
}
