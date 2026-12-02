import fs from "node:fs/promises";
import path from "node:path";
import { collectAssetFileNames } from "../shared/note-assets.js";
import type { BackupAttachment, CleanupAssetsResult, NoteRecord, StorageStats } from "../shared/types.js";

/** 刚保存或粘贴的附件保留至少 5 分钟保护期，避免误删尚未写入正文的资源 */
export const ORPHAN_ASSET_GRACE_MS = 5 * 60_000;

export type OrphanAssetFile = {
  name: string;
  filePath: string;
  size: number;
};

export async function collectBackupAttachmentsFromDir(
  notes: NoteRecord[],
  attachmentsDir: string
): Promise<BackupAttachment[] | undefined> {
  const assetNames = new Set<string>();
  for (const note of notes) {
    for (const name of collectAssetFileNames(note.content)) assetNames.add(name);
  }
  if (assetNames.size === 0) return undefined;

  const attachments: BackupAttachment[] = [];
  for (const name of assetNames) {
    try {
      const data = await fs.readFile(path.join(attachmentsDir, name));
      attachments.push({ name, data: data.toString("base64") });
    } catch {
      // 附件文件已丢失时不阻塞导出。
    }
  }
  return attachments.length > 0 ? attachments : undefined;
}

export async function listOrphanAttachmentFilesInDir(
  attachmentsDir: string,
  referenced: Set<string>,
  nowMs = Date.now()
): Promise<{ totalCount: number; totalBytes: number; orphans: OrphanAssetFile[] }> {
  const entries = await fs.readdir(attachmentsDir, { withFileTypes: true }).catch(() => []);
  const cutoff = nowMs - ORPHAN_ASSET_GRACE_MS;
  let totalCount = 0;
  let totalBytes = 0;
  const orphans: OrphanAssetFile[] = [];

  for (const entry of entries) {
    if (!entry.isFile()) continue;
    const filePath = path.join(attachmentsDir, entry.name);
    const stat = await fs.stat(filePath).catch(() => null);
    if (!stat) continue;
    totalCount += 1;
    totalBytes += stat.size;
    if (!referenced.has(entry.name) && stat.mtimeMs < cutoff) {
      orphans.push({ name: entry.name, filePath, size: stat.size });
    }
  }

  return { totalCount, totalBytes, orphans };
}

export async function computeStorageStatsFromDisk(
  counts: { total: number; trashed: number },
  attachmentsDir: string,
  backupsDir: string,
  referenced: Set<string>,
  nowMs = Date.now()
): Promise<StorageStats> {
  const { totalCount, totalBytes, orphans } = await listOrphanAttachmentFilesInDir(
    attachmentsDir,
    referenced,
    nowMs
  );
  const backupEntries = await fs.readdir(backupsDir, { withFileTypes: true }).catch(() => []);
  let backupCount = 0;
  let backupBytes = 0;
  for (const entry of backupEntries) {
    if (!entry.isFile()) continue;
    const stat = await fs.stat(path.join(backupsDir, entry.name)).catch(() => null);
    if (!stat) continue;
    backupCount += 1;
    backupBytes += stat.size;
  }

  return {
    noteCount: counts.total,
    trashedCount: counts.trashed,
    attachmentCount: totalCount,
    attachmentBytes: totalBytes,
    orphanAttachmentCount: orphans.length,
    orphanAttachmentBytes: orphans.reduce((sum, item) => sum + item.size, 0),
    backupCount,
    backupBytes
  };
}

export async function deleteOrphanAssetFiles(
  attachmentsDir: string,
  referenced: Set<string>,
  nowMs = Date.now()
): Promise<CleanupAssetsResult> {
  const { orphans } = await listOrphanAttachmentFilesInDir(attachmentsDir, referenced, nowMs);
  let deletedCount = 0;
  let freedBytes = 0;
  for (const item of orphans) {
    try {
      await fs.rm(item.filePath, { force: true });
      deletedCount += 1;
      freedBytes += item.size;
    } catch {
      // 忽略单文件占用失败
    }
  }
  return { deletedCount, freedBytes };
}
