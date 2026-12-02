import fsPromises from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { describe, expect, it } from "vitest";
import { formatStorageBytes } from "../src/shared/format";
import {
  ORPHAN_ASSET_GRACE_MS,
  computeStorageStatsFromDisk,
  deleteOrphanAssetFiles,
  listOrphanAttachmentFilesInDir
} from "../src/main/storage-maintenance";

describe("storage maintenance and orphan asset safety", () => {
  it("formats storage sizes across B, KB, and MB", () => {
    expect(formatStorageBytes(512)).toBe("512 B");
    expect(formatStorageBytes(2048)).toBe("2.0 KB");
    expect(formatStorageBytes(1024 * 1024 * 2.5)).toBe("2.50 MB");
  });

  it("protects referenced and grace-window assets while cleaning stale orphans only inside attachmentsDir", async () => {
    const tmpRoot = await fsPromises.mkdtemp(path.join(os.tmpdir(), "suiji-storage-maint-"));
    const attachmentsDir = path.join(tmpRoot, "attachments");
    const backupsDir = path.join(tmpRoot, "backups");
    const externalDir = path.join(tmpRoot, "external");

    try {
      await fsPromises.mkdir(attachmentsDir, { recursive: true });
      await fsPromises.mkdir(backupsDir, { recursive: true });
      await fsPromises.mkdir(externalDir, { recursive: true });

      const now = Date.now();
      const staleTime = new Date(now - ORPHAN_ASSET_GRACE_MS - 60_000);
      const freshTime = new Date(now - 30_000);

      const keptCover = path.join(attachmentsDir, "cover-kept.png");
      const freshOrphan = path.join(attachmentsDir, "fresh-orphan.png");
      const staleOrphan = path.join(attachmentsDir, "stale-orphan.png");
      const backupFile = path.join(backupsDir, "auto-2026-id.json");
      const externalFile = path.join(externalDir, "user-source.md");

      await fsPromises.writeFile(keptCover, "cover-bytes");
      await fsPromises.writeFile(freshOrphan, "fresh-bytes");
      await fsPromises.writeFile(staleOrphan, "stale-orphan-payload");
      await fsPromises.writeFile(backupFile, "{}");
      await fsPromises.writeFile(externalFile, "# user doc");

      await fsPromises.utimes(keptCover, staleTime, staleTime);
      await fsPromises.utimes(staleOrphan, staleTime, staleTime);
      await fsPromises.utimes(freshOrphan, freshTime, freshTime);

      const referenced = new Set(["cover-kept.png"]);

      const scan = await listOrphanAttachmentFilesInDir(attachmentsDir, referenced, now);
      expect(scan.totalCount).toBe(3);
      expect(scan.orphans.map((item) => item.name)).toEqual(["stale-orphan.png"]);

      const statsBefore = await computeStorageStatsFromDisk(
        { total: 10, trashed: 2 },
        attachmentsDir,
        backupsDir,
        referenced,
        now
      );
      expect(statsBefore.noteCount).toBe(10);
      expect(statsBefore.trashedCount).toBe(2);
      expect(statsBefore.attachmentCount).toBe(3);
      expect(statsBefore.orphanAttachmentCount).toBe(1);
      expect(statsBefore.backupCount).toBe(1);
      expect(statsBefore.backupBytes).toBe(2);

      const cleanup = await deleteOrphanAssetFiles(attachmentsDir, referenced, now);
      expect(cleanup.deletedCount).toBe(1);
      expect(cleanup.freedBytes).toBe(Buffer.byteLength("stale-orphan-payload"));

      await expect(fsPromises.stat(keptCover)).resolves.toBeTruthy();
      await expect(fsPromises.stat(freshOrphan)).resolves.toBeTruthy();
      await expect(fsPromises.stat(staleOrphan)).rejects.toThrow();
      await expect(fsPromises.stat(externalFile)).resolves.toBeTruthy();
    } finally {
      await fsPromises.rm(tmpRoot, { recursive: true, force: true });
    }
  });
});
