import { renderMemoryMirrorFiles } from "../../core/memory/memoryMirror";
import type { MemoryMirrorSnapshot } from "../../core/memory/memoryMirror";
import { resolveCategoryTemplates } from "../../core/schema/categoryTemplates";
import type { MemoryRepository, PluginSettings } from "../../core/types";

export interface MirrorFsDeps {
  getDefaultBaseDir?: () => string | undefined;
  joinPath?: (...parts: string[]) => string;
  ensureDir?: (dirPath: string) => Promise<void>;
  writeUtf8File?: (filePath: string, content: string) => Promise<void>;
}

function defaultJoinPath(...parts: string[]): string {
  if (typeof PathUtils !== "undefined" && typeof PathUtils.join === "function") {
    return PathUtils.join(...parts);
  }
  return parts
    .map((p, idx) => (idx === 0 ? p.replace(/[\\/]+$/, "") : p.replace(/^[\\/]+|[\\/]+$/g, "")))
    .filter(Boolean)
    .join("/");
}

async function defaultEnsureDir(dirPath: string): Promise<void> {
  if (typeof IOUtils !== "undefined" && typeof IOUtils.makeDirectory === "function") {
    await IOUtils.makeDirectory(dirPath, { createAncestors: true, ignoreExisting: true });
  }
}

async function defaultWriteUtf8File(filePath: string, content: string): Promise<void> {
  if (typeof IOUtils !== "undefined" && typeof IOUtils.writeUTF8 === "function") {
    const parentDir = typeof PathUtils !== "undefined" && typeof PathUtils.parent === "function"
      ? PathUtils.parent(filePath)
      : filePath.replace(/[\\/][^\\/]+$/, "");
    if (parentDir) {
      await defaultEnsureDir(parentDir);
    }
    await IOUtils.writeUTF8(filePath, content);
  }
}

export class MemoryMirrorWriter {
  private readonly getDefaultBaseDir: () => string | undefined;
  private readonly joinPath: (...parts: string[]) => string;
  private readonly ensureDir: (dirPath: string) => Promise<void>;
  private readonly writeUtf8File: (filePath: string, content: string) => Promise<void>;

  constructor(deps: MirrorFsDeps = {}) {
    this.getDefaultBaseDir = deps.getDefaultBaseDir
      ?? (() => {
        if (typeof Zotero !== "undefined" && Zotero.DataDirectory?.dir) {
          return this.joinPath(Zotero.DataDirectory.dir, "report-meta");
        }
        return undefined;
      });
    this.joinPath = deps.joinPath ?? defaultJoinPath;
    this.ensureDir = deps.ensureDir ?? defaultEnsureDir;
    this.writeUtf8File = deps.writeUtf8File ?? defaultWriteUtf8File;
  }

  async syncMirror(
    repo: MemoryRepository,
    settings: PluginSettings,
    nowIso: () => string = () => new Date().toISOString(),
  ): Promise<{ dirsWritten: string[]; filesWritten: number }> {
    const [templates, extractions, corrections, memoryNotes, proposals] = await Promise.all([
      Promise.resolve(resolveCategoryTemplates(settings.customCategoryTemplatesJson)),
      repo.getRecentExtractions(50),
      repo.getRecentCorrections(100),
      repo.getAllMemoryNotes(),
      repo.listProposals(),
    ]);

    const snapshot: MemoryMirrorSnapshot = {
      generatedAt: nowIso(),
      templates,
      extractions,
      corrections,
      memoryNotes,
      proposals,
    };

    const files = renderMemoryMirrorFiles(snapshot);
    const targetDirs = new Set<string>();
    const defaultDir = this.getDefaultBaseDir();
    if (defaultDir?.trim()) {
      targetDirs.add(defaultDir.trim());
    }
    const customDir = settings.memoryCustomExportDir.trim();
    if (customDir) {
      targetDirs.add(customDir);
    }

    const dirsWritten: string[] = [];
    let filesWritten = 0;

    for (const baseDir of targetDirs) {
      await this.ensureDir(baseDir);
      await this.ensureDir(this.joinPath(baseDir, "memory"));
      for (const [relPath, content] of Object.entries(files)) {
        const segments = relPath.split("/");
        const fullPath = this.joinPath(baseDir, ...segments);
        await this.writeUtf8File(fullPath, content);
        filesWritten += 1;
      }
      dirsWritten.push(baseDir);
    }

    return {
      dirsWritten,
      filesWritten,
    };
  }
}
