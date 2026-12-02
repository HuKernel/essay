import type { Node as ProseMirrorNode } from "@tiptap/pm/model";
import type { FindMatch } from "../constants";

type TextSegment = {
  start: number;
  end: number;
  pos: number;
};

function mapRunOffset(segments: TextSegment[], offset: number): number {
  for (let index = 0; index < segments.length; index += 1) {
    const seg = segments[index];
    if (offset >= seg.start && offset <= seg.end) {
      return seg.pos + (offset - seg.start);
    }
  }
  const last = segments[segments.length - 1];
  return last ? last.pos + (last.end - last.start) : 0;
}

/**
 * 在 ProseMirror 文档中按文本块扫描匹配：
 * 同一文本块内跨行内格式（加粗/高亮/链接等）拆分出的连续 text 节点会被拼接成同一文本段匹配，
 * 再精准映射回文档绝对位置；遇到非文本行内叶节点（如图片、行内公式、硬换行）时分段，避免错误跨边界。
 */
export function findMatchesInDoc(doc: ProseMirrorNode, query: string, isRegex: boolean): FindMatch[] {
  if (!query) return [];

  let regex: RegExp | null = null;
  if (isRegex) {
    try {
      regex = new RegExp(query, "g");
    } catch {
      return [];
    }
  }
  const lowerQuery = isRegex ? "" : query.toLowerCase();
  const matches: FindMatch[] = [];

  const scanRun = (runText: string, segments: TextSegment[]) => {
    if (!runText || segments.length === 0) return;
    if (regex) {
      regex.lastIndex = 0;
      let match: RegExpExecArray | null;
      while ((match = regex.exec(runText)) !== null) {
        if (match[0].length === 0) {
          regex.lastIndex += 1;
          continue;
        }
        matches.push({
          from: mapRunOffset(segments, match.index),
          to: mapRunOffset(segments, match.index + match[0].length),
          captures: match.slice(1)
        });
      }
      return;
    }

    const lowerText = runText.toLowerCase();
    let index = lowerText.indexOf(lowerQuery);
    while (index >= 0) {
      matches.push({
        from: mapRunOffset(segments, index),
        to: mapRunOffset(segments, index + query.length)
      });
      index = lowerText.indexOf(lowerQuery, index + Math.max(query.length, 1));
    }
  };

  doc.descendants((node, pos) => {
    if (!node.isTextblock) return true;

    let runText = "";
    let segments: TextSegment[] = [];
    const flush = () => {
      scanRun(runText, segments);
      runText = "";
      segments = [];
    };

    let childOffset = pos + 1;
    for (let i = 0; i < node.childCount; i += 1) {
      const child = node.child(i);
      if (child.isText && child.text) {
        const start = runText.length;
        runText += child.text;
        segments.push({ start, end: runText.length, pos: childOffset });
      } else {
        flush();
      }
      childOffset += child.nodeSize;
    }
    flush();
    return false;
  });

  return matches;
}
