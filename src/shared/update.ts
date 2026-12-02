export const GITHUB_REPO_OWNER = "HuKernel";
export const GITHUB_REPO_NAME = "essay";
export const GITHUB_RELEASES_URL = `https://github.com/${GITHUB_REPO_OWNER}/${GITHUB_REPO_NAME}/releases`;
export const GITHUB_LATEST_RELEASE_URL = `${GITHUB_RELEASES_URL}/latest`;

export type UpdatePhase =
  | "idle"
  | "checking"
  | "available"
  | "not-available"
  | "downloading"
  | "downloaded"
  | "error"
  | "unsupported";

export type AppUpdateState = {
  phase: UpdatePhase;
  currentVersion: string;
  latestVersion: string | null;
  releaseNotes: string;
  releaseUrl: string;
  progressPercent: number | null;
  transferredBytes: number | null;
  totalBytes: number | null;
  bytesPerSecond: number | null;
  canAutoUpdate: boolean;
  checkedAt: string | null;
  errorMessage: string | null;
  silent: boolean;
};

const SEMVER_TAG_PATTERN = /^\d+\.\d+\.\d+(?:-[0-9A-Za-z.-]+)?$/;
const HTML_TAG_PATTERN = /<[^>]+>/g;

export function createInitialUpdateState(currentVersion: string, canAutoUpdate: boolean): AppUpdateState {
  return {
    phase: "idle",
    currentVersion,
    latestVersion: null,
    releaseNotes: "",
    releaseUrl: GITHUB_LATEST_RELEASE_URL,
    progressPercent: null,
    transferredBytes: null,
    totalBytes: null,
    bytesPerSecond: null,
    canAutoUpdate,
    checkedAt: null,
    errorMessage: null,
    silent: true
  };
}

/** 根据版本号构造 GitHub Release 标签页地址；无效版本号回退 latest 页面 */
export function buildReleaseTagUrl(version: string | null | undefined): string {
  const clean = typeof version === "string" ? version.trim().replace(/^v/i, "") : "";
  if (!clean || !SEMVER_TAG_PATTERN.test(clean)) {
    return GITHUB_LATEST_RELEASE_URL;
  }
  return `${GITHUB_RELEASES_URL}/tag/v${clean}`;
}

function decodeBasicHtmlEntities(text: string): string {
  return text
    .replace(/&nbsp;/gi, " ")
    .replace(/&amp;/gi, "&")
    .replace(/&lt;/gi, "<")
    .replace(/&gt;/gi, ">")
    .replace(/&quot;/gi, '"')
    .replace(/&#39;/g, "'");
}

function stripReleaseHtml(raw: string): string {
  return decodeBasicHtmlEntities(
    raw
      .replace(/\r\n/g, "\n")
      .replace(/<br\s*\/?>/gi, "\n")
      .replace(/<li[^>]*>/gi, "\n• ")
      .replace(/<\/(?:p|div|h[1-6]|ul|ol)>/gi, "\n")
      .replace(HTML_TAG_PATTERN, "")
  )
    .replace(/[ \t]+\n/g, "\n")
    .replace(/\n{3,}/g, "\n\n")
    .trim();
}

/** 把 GitHub / electron-updater 返回的字符串或分版本数组整理为干净纯文本 */
export function normalizeReleaseNotes(raw: unknown): string {
  if (!raw) return "";
  if (typeof raw === "string") {
    return stripReleaseHtml(raw).slice(0, 4000);
  }
  if (Array.isArray(raw)) {
    const sections = raw
      .map((entry) => {
        if (!entry || typeof entry !== "object") return "";
        const item = entry as { version?: unknown; note?: unknown };
        const note = typeof item.note === "string" ? stripReleaseHtml(item.note) : "";
        if (!note) return "";
        const version = typeof item.version === "string" ? item.version.trim() : "";
        return version ? `v${version.replace(/^v/i, "")}\n${note}` : note;
      })
      .filter(Boolean);
    return sections.join("\n\n").slice(0, 4000);
  }
  return "";
}

/** 把网络、校验和与 Release 元数据错误转成清晰中文提示 */
export function formatUpdateError(error: unknown): string {
  const raw = error instanceof Error ? error.message : String(error ?? "");
  const lower = raw.toLowerCase();
  if (!lower.trim()) {
    return "更新检查失败，可稍后重试或前往 GitHub 手动下载。";
  }
  if (lower.includes("404") || lower.includes("no published versions") || lower.includes("cannot find latest")) {
    return "尚未在 GitHub Releases 找到可用的更新清单，请确认已公开发布 Release。";
  }
  if (
    lower.includes("timed out") ||
    lower.includes("etimedout") ||
    lower.includes("timeout") ||
    lower.includes("err_timed_out")
  ) {
    return "连接 GitHub 超时，可稍后重试或直接前往 GitHub Release 下载。";
  }
  if (
    lower.includes("enotfound") ||
    lower.includes("econnrefused") ||
    lower.includes("econnreset") ||
    lower.includes("err_internet_disconnected") ||
    lower.includes("err_connection") ||
    lower.includes("network")
  ) {
    return "无法连接 GitHub 更新服务，请检查网络或代理设置。";
  }
  if (lower.includes("sha512") || lower.includes("checksum") || lower.includes("integrity")) {
    return "安装包校验失败，请重试下载或前往 GitHub 手动安装。";
  }
  return `更新失败：${raw.slice(0, 160)}`;
}
