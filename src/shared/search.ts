export type NoteSearchHit = {
  id: string;
  snippet: string;
};

export function buildFtsQuery(query: string) {
  return query
    .trim()
    .split(/\s+/)
    .filter(Boolean)
    .map((token) => `"${token.replace(/"/g, '""')}"`)
    .join(" AND ");
}

export function splitSearchTokens(query: string) {
  return query
    .trim()
    .split(/\s+/)
    .filter(Boolean);
}

/** 转义 SQL LIKE 通配符，供参数化 LIKE ? ESCAPE '\' 使用 */
export function escapeSqlLike(value: string) {
  return value.replace(/[\\%_]/g, "\\$&");
}

/** 判断查询是否可能不被 FTS5 unicode61 分词覆盖（如中文连续词组或短子串） */
export function needsSubstringFallback(query: string) {
  const trimmed = query.trim();
  if (!trimmed) return false;
  return /[\u3040-\u30ff\u3400-\u9fff\uf900-\ufaff\uac00-\ud7af]/.test(trimmed) || trimmed.length >= 2;
}

/** FTS5 trigram 分词器原生覆盖 >=3 个字符的子串（含中文），仅当存在 <3 字符短词时需 LIKE 兜底 */
export function needsTrigramFallback(query: string) {
  const tokens = splitSearchTokens(query);
  if (tokens.length === 0) return false;
  return tokens.some((token) => Array.from(token).length < 3);
}

/** 从正文提取命中的上下文摘要片段（优先用于搜索结果展示） */
export function extractMatchSnippet(plainText: string, query: string, maxLength = 96): string {
  const normalized = plainText.replace(/\s+/g, " ").trim();
  if (!normalized) return "";
  const tokens = splitSearchTokens(query);
  if (tokens.length === 0) return "";

  const lower = normalized.toLowerCase();
  let hitIndex = -1;
  let hitLength = 0;
  for (const token of tokens) {
    const idx = lower.indexOf(token.toLowerCase());
    if (idx >= 0 && (hitIndex < 0 || idx < hitIndex)) {
      hitIndex = idx;
      hitLength = token.length;
    }
  }
  if (hitIndex < 0) return "";

  const side = Math.max(16, Math.floor((maxLength - hitLength) / 2));
  const start = Math.max(0, hitIndex - side);
  const end = Math.min(normalized.length, hitIndex + hitLength + side);
  const prefix = start > 0 ? "…" : "";
  const suffix = end < normalized.length ? "…" : "";
  return `${prefix}${normalized.slice(start, end).trim()}${suffix}`;
}
