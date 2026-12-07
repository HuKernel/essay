export const GITHUB_REPO_OWNER = "HuKernel";
export const GITHUB_REPO_NAME = "essay";
export const GITHUB_BASE_URL = "https://github.com";
export const GITHUB_RELEASES_URL = `${GITHUB_BASE_URL}/${GITHUB_REPO_OWNER}/${GITHUB_REPO_NAME}/releases`;
export const GITHUB_LATEST_RELEASE_URL = `${GITHUB_RELEASES_URL}/latest`;

export type UpdateMirrorSource = {
  id: string;
  label: string;
  proxyPrefix: string;
  supportsAtom: boolean;
  supportsLatestJson: boolean;
};

/**
 * 经过实测可用于 GitHub Releases 更新检查与安装包 Range 下载的默认国内加速镜像。
 * 每次更新都会在镜像不可用或校验失败时自动切换到下一镜像，并始终保留 GitHub 官方直连作为最终兜底。
 */
export const DOMESTIC_UPDATE_MIRRORS: readonly UpdateMirrorSource[] = [
  {
    id: "ghfast",
    label: "国内加速 (ghfast.top)",
    proxyPrefix: "https://ghfast.top/",
    supportsAtom: false,
    supportsLatestJson: true
  },
  {
    id: "gh-proxy-org",
    label: "国内加速 (gh-proxy.org)",
    proxyPrefix: "https://gh-proxy.org/",
    supportsAtom: true,
    supportsLatestJson: false
  },
  {
    id: "gh-proxy-com",
    label: "国内加速 (gh-proxy.com)",
    proxyPrefix: "https://gh-proxy.com/",
    supportsAtom: true,
    supportsLatestJson: false
  },
  {
    id: "cdn-gh-proxy",
    label: "国内加速 (cdn.gh-proxy.com)",
    proxyPrefix: "https://cdn.gh-proxy.com/",
    supportsAtom: true,
    supportsLatestJson: false
  },
  {
    id: "hk-gh-proxy",
    label: "国内加速 (hk.gh-proxy.com)",
    proxyPrefix: "https://hk.gh-proxy.com/",
    supportsAtom: true,
    supportsLatestJson: false
  }
];

export const DIRECT_GITHUB_SOURCE: UpdateMirrorSource = {
  id: "direct",
  label: "GitHub 官方直连",
  proxyPrefix: "",
  supportsAtom: true,
  supportsLatestJson: true
};

export type UpdatePhase =
  "idle" | "checking" | "available" | "not-available" | "downloading" | "downloaded" | "error" | "unsupported";

export type AppUpdateState = {
  phase: UpdatePhase;
  currentVersion: string;
  latestVersion: string | null;
  releaseNotes: string;
  releaseUrl: string;
  activeMirrorLabel: string | null;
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
const STABLE_SEMVER_TAG_PATTERN = /^v?(\d+\.\d+\.\d+)$/i;
const VALID_TAG_PATTERN = /^v?(\d+\.\d+\.\d+(?:-[0-9A-Za-z.-]+)?)$/i;
const HTML_TAG_PATTERN = /<[^>]+>/g;
const ENTRY_BLOCK_PATTERN = /<entry\b[^>]*>([\s\S]*?)<\/entry>/gi;

export function createInitialUpdateState(currentVersion: string, canAutoUpdate: boolean): AppUpdateState {
  return {
    phase: "idle",
    currentVersion,
    latestVersion: null,
    releaseNotes: "",
    releaseUrl: GITHUB_LATEST_RELEASE_URL,
    activeMirrorLabel: null,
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

/** 规范化用户填写的自定义 GitHub 加速代理前缀；仅允许 http(s) URL，非法时返回空串 */
export function normalizeCustomProxyPrefix(raw: unknown): string {
  if (typeof raw !== "string") return "";
  const trimmed = raw.trim();
  if (!trimmed) return "";
  try {
    const parsed = new URL(trimmed);
    if (parsed.protocol !== "https:" && parsed.protocol !== "http:") return "";
    const href = parsed.toString().replace(/\/+$/, "");
    return `${href}/`;
  } catch {
    return "";
  }
}

function buildCustomMirrorSource(customProxyPrefix: string): UpdateMirrorSource | null {
  const normalized = normalizeCustomProxyPrefix(customProxyPrefix);
  if (!normalized) return null;
  let hostLabel = normalized;
  try {
    hostLabel = new URL(normalized).host || normalized;
  } catch {
    // keep normalized fallback
  }
  return {
    id: "custom",
    label: `自定义加速 (${hostLabel})`,
    proxyPrefix: normalized,
    supportsAtom: true,
    supportsLatestJson: true
  };
}

/** 更新检查优先级：若配置自定义代理则置顶，其次优先支持 releases.atom 的国内镜像（可同时取回中文更新日志），最后直连兜底 */
export function getUpdateCheckSources(proxyEnabled: boolean, customProxyPrefix = ""): UpdateMirrorSource[] {
  if (!proxyEnabled) return [DIRECT_GITHUB_SOURCE];
  const custom = buildCustomMirrorSource(customProxyPrefix);
  const atomFirst = DOMESTIC_UPDATE_MIRRORS.filter((item) => item.supportsAtom);
  const rest = DOMESTIC_UPDATE_MIRRORS.filter((item) => !item.supportsAtom);
  return [...(custom ? [custom] : []), ...atomFirst, ...rest, DIRECT_GITHUB_SOURCE];
}

/** 安装包下载优先级：若配置自定义代理则置顶，其次按国内节点下载速度与断点续传能力依次尝试，全部异常时回退 GitHub 直连 */
export function getUpdateDownloadSources(proxyEnabled: boolean, customProxyPrefix = ""): UpdateMirrorSource[] {
  if (!proxyEnabled) return [DIRECT_GITHUB_SOURCE];
  const custom = buildCustomMirrorSource(customProxyPrefix);
  return [...(custom ? [custom] : []), ...DOMESTIC_UPDATE_MIRRORS, DIRECT_GITHUB_SOURCE];
}

/** 为 GitHub 相对路径构造直连或经国内代理转发的完整请求地址 */
export function buildGitHubTargetUrl(source: UpdateMirrorSource, targetPath: string): string {
  const cleanPath = targetPath.replace(/^\/+/, "");
  const githubUrl = `${GITHUB_BASE_URL}/${cleanPath}`;
  if (!source.proxyPrefix) return githubUrl;
  const prefix = source.proxyPrefix.endsWith("/") ? source.proxyPrefix : `${source.proxyPrefix}/`;
  return `${prefix}${githubUrl}`;
}

/** 根据仓库与标签页版本构造安装包 / latest.yml / blockmap 下载地址 */
export function buildGitHubReleaseFileUrl(
  source: UpdateMirrorSource,
  owner: string,
  repo: string,
  tag: string,
  fileName: string
): string {
  const cleanFile = fileName.trim().replace(/^\/+/, "");
  const encodedFile = cleanFile
    .split("/")
    .map((segment) => encodeURIComponent(decodeSafeUriComponent(segment)))
    .join("/");
  return buildGitHubTargetUrl(source, `${owner}/${repo}/releases/download/${encodeURIComponent(tag)}/${encodedFile}`);
}

function decodeSafeUriComponent(value: string): string {
  try {
    return decodeURIComponent(value);
  } catch {
    return value;
  }
}

/** 从 GitHub releases.atom XML 中提取最新正式版标签与 Release Notes */
export function parseAtomLatestRelease(
  xmlText: string,
  options?: { allowPrerelease?: boolean }
): { tag: string; releaseNotes: string } | null {
  if (!xmlText || typeof xmlText !== "string") return null;
  const allowPrerelease = options?.allowPrerelease === true;
  ENTRY_BLOCK_PATTERN.lastIndex = 0;

  let match: RegExpExecArray | null;
  while ((match = ENTRY_BLOCK_PATTERN.exec(xmlText)) !== null) {
    const entry = match[1];
    const linkMatch = entry.match(/<link[^>]*href=["'][^"']*\/releases\/tag\/([^"/?#]+)["']/i);
    const idMatch = entry.match(/<id>[^<]*\/([^/<]+)<\/id>/i);
    const titleMatch = entry.match(/<title[^>]*>([^<]+)<\/title>/i);
    const rawTag = decodeSafeUriComponent((linkMatch?.[1] || idMatch?.[1] || titleMatch?.[1] || "").trim());
    if (!rawTag) continue;
    const isValid = allowPrerelease ? VALID_TAG_PATTERN.test(rawTag) : STABLE_SEMVER_TAG_PATTERN.test(rawTag);
    if (!isValid) continue;

    const contentMatch = entry.match(/<content[^>]*>([\s\S]*?)<\/content>/i);
    const decodedHtml = contentMatch?.[1] ? decodeBasicHtmlEntities(contentMatch[1]) : "";
    return {
      tag: rawTag,
      releaseNotes: normalizeReleaseNotes(decodedHtml)
    };
  }
  return null;
}

/** 从 GitHub /releases/latest JSON 响应中提取 tag_name 与 Markdown 正文 */
export function parseLatestReleaseJson(
  jsonText: string,
  options?: { allowPrerelease?: boolean }
): { tag: string; releaseNotes: string } | null {
  if (!jsonText || typeof jsonText !== "string") return null;
  try {
    const parsed = JSON.parse(jsonText) as { tag_name?: unknown; prerelease?: unknown; body?: unknown };
    if (typeof parsed.tag_name !== "string") return null;
    const allowPrerelease = options?.allowPrerelease === true;
    if (!allowPrerelease && parsed.prerelease === true) return null;
    const tag = parsed.tag_name.trim();
    const isValid = allowPrerelease ? VALID_TAG_PATTERN.test(tag) : STABLE_SEMVER_TAG_PATTERN.test(tag);
    if (!isValid) return null;
    return {
      tag,
      releaseNotes: normalizeReleaseNotes(typeof parsed.body === "string" ? parsed.body : "")
    };
  } catch {
    return null;
  }
}

/** 从 GitHub /releases/latest JSON 响应中提取 tag_name */
export function parseLatestReleaseTagJson(jsonText: string): string | null {
  if (!jsonText || typeof jsonText !== "string") return null;
  try {
    const parsed = JSON.parse(jsonText) as { tag_name?: unknown; prerelease?: unknown };
    if (typeof parsed.tag_name !== "string") return null;
    const tag = parsed.tag_name.trim();
    return VALID_TAG_PATTERN.test(tag) ? tag : null;
  } catch {
    return null;
  }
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
