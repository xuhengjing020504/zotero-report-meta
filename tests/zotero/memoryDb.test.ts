import { DatabaseSync } from "node:sqlite";
import { describe, expect, test, vi } from "vitest";
import { ReportMetaDatabase } from "../../src/zotero/storage/memoryDb";
import type { DBConnectionLike } from "../../src/zotero/storage/memoryDb";
import { MemoryMirrorWriter } from "../../src/zotero/storage/memoryMirrorFs";
import { DEFAULT_SETTINGS } from "../../src/zotero/storage/prefs";

function createMockDbConnection(): {
  conn: DBConnectionLike;
  executedSql: string[];
  closeSpy: ReturnType<typeof vi.fn>;
} {
  const executedSql: string[] = [];
  let rowIdCounter = 0;
  const notes: Array<Record<string, unknown>> = [];
  const templateVersions: Array<Record<string, unknown>> = [];
  const proposals: Array<Record<string, unknown>> = [];
  const extractions: Array<Record<string, unknown>> = [];
  const corrections: Array<Record<string, unknown>> = [];

  const closeSpy = vi.fn(async () => undefined);

  const conn: DBConnectionLike = {
    queryAsync: vi.fn(async (sql: string, params = []) => {
      executedSql.push(sql);
      const upper = sql.trim().toUpperCase();

      if (upper.startsWith("INSERT INTO EXTRACTION_MEMORIES")) {
        rowIdCounter += 1;
        extractions.push({
          id: rowIdCounter,
          item_key: params[0],
          file_sha256: params[1],
          filename: params[2],
          category: params[3],
          subtype: params[4],
          institution: params[5],
          confidence: params[6],
          method: params[7],
          status: params[8],
          l1_hints_json: params[9],
          raw_llm_json: params[10],
          normalized_json: params[11],
          suggestions_json: params[12],
          created_at: params[13],
          display_json: params[14],
          cache_key: params[15],
        });
      } else if (upper.startsWith("SELECT") && upper.includes("FROM EXTRACTION_MEMORIES")) {
        return [...extractions].reverse();
      } else if (upper.startsWith("INSERT INTO USER_CORRECTIONS")) {
        rowIdCounter += 1;
        corrections.push({
          id: rowIdCounter,
          item_key: params[0],
          category: params[1],
          field_key: params[2],
          ai_value: params[3],
          user_value: params[4],
          created_at: params[5],
        });
      } else if (upper.startsWith("SELECT") && upper.includes("FROM USER_CORRECTIONS")) {
        return [...corrections].reverse();
      } else if (upper.startsWith("INSERT INTO MEMORY_NOTES")) {
        const existing = notes.find(
          n => n.scope === params[0] && n.scope_key === params[1] && n.rule_text === params[2],
        );
        if (existing) {
          existing.source = params[3];
          existing.weight = Math.max(Number(existing.weight), Number(params[4]));
          existing.updated_at = params[5];
        } else {
          rowIdCounter += 1;
          notes.push({
            id: rowIdCounter,
            scope: params[0],
            scope_key: params[1],
            rule_text: params[2],
            source: params[3],
            weight: params[4],
            updated_at: params[5],
          });
        }
      } else if (upper.startsWith("SELECT") && upper.includes("FROM MEMORY_NOTES")) {
        if (upper.includes("REJECTED_PROPOSAL")) {
          return notes.filter(n => n.source !== "rejected_proposal");
        }
        return [...notes];
      } else if (upper.startsWith("UPDATE TEMPLATE_REGISTRY SET IS_ACTIVE = 0")) {
        for (const t of templateVersions) {
          if (t.template_id === params[0]) t.is_active = 0;
        }
      } else if (upper.startsWith("INSERT INTO TEMPLATE_REGISTRY")) {
        rowIdCounter += 1;
        templateVersions.push({
          id: rowIdCounter,
          template_id: params[0],
          version: params[1],
          schema_json: params[2],
          source: params[3],
          is_active: params[4],
          created_at: params[5],
        });
      } else if (upper.startsWith("SELECT") && upper.includes("FROM TEMPLATE_REGISTRY")) {
        if (params[0]) {
          return templateVersions.filter(t => t.template_id === params[0]).reverse();
        }
        return [...templateVersions];
      } else if (upper.startsWith("INSERT INTO TEMPLATE_PROPOSALS")) {
        rowIdCounter += 1;
        proposals.push({
          id: rowIdCounter,
          proposal_key: params[0],
          kind: params[1],
          target_category_id: params[2],
          title: params[3],
          rationale: params[4],
          payload_json: params[5],
          evidence_keys_json: params[6],
          evidence_count: params[7],
          status: params[8],
          created_at: params[9],
          resolved_at: null,
        });
      } else if (upper.startsWith("UPDATE TEMPLATE_PROPOSALS SET STATUS =")) {
        const p = proposals.find(item => item.id === params[2]);
        if (p) {
          p.status = params[0];
          p.resolved_at = params[1];
        }
      } else if (upper.startsWith("SELECT") && upper.includes("FROM TEMPLATE_PROPOSALS")) {
        if (params[0]) {
          return proposals.filter(p => p.status === params[0]);
        }
        return [...proposals].reverse();
      }
      return [];
    }),
    rowQueryAsync: vi.fn(async (sql: string, params = []) => {
      const upper = sql.trim().toUpperCase();
      if (upper.includes("FROM TEMPLATE_PROPOSALS WHERE PROPOSAL_KEY =")) {
        return proposals.find(p => p.proposal_key === params[0]) ?? false;
      }
      if (upper.includes("FROM TEMPLATE_PROPOSALS WHERE ID =")) {
        return proposals.find(p => p.id === params[0]) ?? false;
      }
      if (upper.includes("FROM EXTRACTION_MEMORIES")) {
        const match = [...extractions].reverse().find(e => e.item_key === params[0]);
        return match ?? false;
      }
      return false;
    }),
    valueQueryAsync: vi.fn(async (sql: string, params = []) => {
      if (sql.includes("MAX(version)")) {
        return templateVersions
          .filter(t => t.template_id === params[0])
          .reduce((max, t) => Math.max(max, Number(t.version)), 0);
      }
      return rowIdCounter;
    }),
    closeDatabase: closeSpy,
  };

  return { conn, executedSql, closeSpy };
}

describe("ReportMetaDatabase & MemoryMirrorWriter", () => {
  test("upgrades the SQLite 0.1.x table twice without losing history and saves distinct snapshots", async () => {
    const sqlite = new DatabaseSync(":memory:");
    sqlite.exec(`CREATE TABLE extraction_memories (
      id INTEGER PRIMARY KEY AUTOINCREMENT, item_key TEXT, file_sha256 TEXT, filename TEXT,
      category TEXT, subtype TEXT, institution TEXT, confidence REAL, method TEXT, status TEXT,
      l1_hints_json TEXT, raw_llm_json TEXT, normalized_json TEXT, suggestions_json TEXT, created_at TEXT);
      INSERT INTO extraction_memories (item_key, filename, raw_llm_json) VALUES ('old', 'old.pdf', '{"title":"晨报"}');`);
    const connection: DBConnectionLike = {
      queryAsync: async (sql, params = []) => sqlite.prepare(sql).all(...params),
      rowQueryAsync: async (sql, params = []) => sqlite.prepare(sql).get(...params),
      valueQueryAsync: async (sql, params = []) => Object.values(sqlite.prepare(sql).get(...params) ?? {})[0],
      closeDatabase: async () => undefined,
    };
    try {
      const db = new ReportMetaDatabase(connection);
      await db.initialize();
      await db.close();
      await db.initialize();
      const old = await db.getLatestExtractionForItem("old");
      expect(old?.rawLlmJson).toBe('{"title":"晨报"}');
      expect(old?.cacheKey).toBeUndefined();
      const record = {
        itemKey: "new", fileSha256: "1234", filename: "file.pdf", category: "sellside_cn",
        subtype: "morning_note", institution: "中信证券", confidence: 0.99,
        method: "text-llm" as const, status: "ok" as const,
        l1HintsJson: "{}", rawLlmJson: '{"title":"晨报.pdf"}', normalizedJson: '{"title":"晨报"}',
        displayJson: '{"title":"中信证券晨报 12-25"}', cacheKey: "abc123", suggestionsJson: "[]",
        createdAt: "2026-12-25",
      };
      const id = await db.recordExtraction(record);
      expect(await db.getLatestExtractionForItem("new")).toEqual({ id, ...record });
      expect((await db.getRecentExtractions())[0]).toEqual({ id, ...record });
    } finally {
      sqlite.close();
    }
  });

  test("creates 5 sub-tables, persists all memory records, and closes cleanly", async () => {
    const { conn, executedSql, closeSpy } = createMockDbConnection();
    const db = new ReportMetaDatabase(conn);

    await db.initialize();
    expect(executedSql.some(s => s.includes("CREATE TABLE IF NOT EXISTS template_registry"))).toBe(true);
    expect(executedSql.some(s => s.includes("CREATE TABLE IF NOT EXISTS extraction_memories"))).toBe(true);
    expect(executedSql.some(s => s.includes("CREATE TABLE IF NOT EXISTS user_corrections"))).toBe(true);
    expect(executedSql.some(s => s.includes("CREATE TABLE IF NOT EXISTS memory_notes"))).toBe(true);
    expect(executedSql.some(s => s.includes("CREATE TABLE IF NOT EXISTS template_proposals"))).toBe(true);

    await db.recordExtraction({
      itemKey: "K1",
      filename: "a.pdf",
      category: "sellside_cn",
      subtype: "company_update",
      institution: "中信证券",
      confidence: 0.9,
      method: "text-llm",
      status: "ok",
      l1HintsJson: "{}",
      rawLlmJson: "{}",
      normalizedJson: "{}",
      suggestionsJson: "[]",
      createdAt: "2026-12-17T00:00:00Z",
    });
    const exts = await db.getRecentExtractions(10);
    expect(exts).toHaveLength(1);
    expect(exts[0]?.institution).toBe("中信证券");

    await db.recordCorrection({
      itemKey: "K1",
      category: "sellside_cn",
      fieldKey: "rating",
      aiValue: "买入",
      userValue: "强烈推荐",
      createdAt: "2026-12-17T00:01:00Z",
    });
    expect(await db.getRecentCorrections(10)).toHaveLength(1);

    await db.upsertMemoryNote({
      scope: "category",
      scopeKey: "sellside_cn",
      ruleText: "优先识别封面机构",
      source: "auto_distilled",
      weight: 8,
      updatedAt: "2026-12-17T00:02:00Z",
    });
    const relNotes = await db.getRelevantMemoryNotes({ category: "sellside_cn", limit: 5 });
    expect(relNotes).toHaveLength(1);

    const v1 = await db.saveTemplateVersion({
      templateId: "sellside_cn",
      schemaJson: JSON.stringify({ id: "sellside_cn" }),
      source: "builtin",
      createdAt: "2026-12-17T00:03:00Z",
    });
    expect(v1).toBe(1);

    const pid = await db.upsertProposal({
      proposalKey: "p1",
      kind: "add_field",
      targetCategoryId: "sellside_cn",
      title: "Add PE",
      rationale: "Recurring valuation metric",
      payloadJson: "{}",
      evidenceKeys: ["K1"],
      evidenceCount: 1,
      createdAt: "2026-12-17T00:04:00Z",
    });
    expect(pid).toBeGreaterThan(0);
    await db.updateProposalStatus(pid, "approved", "2026-12-17T00:05:00Z");
    expect(await db.listProposals("approved")).toHaveLength(1);

    // Mirror writer writes to BOTH default Zotero dir and custom Obsidian export dir
    const writtenFiles = new Map<string, string>();
    const mirrorWriter = new MemoryMirrorWriter({
      getDefaultBaseDir: () => "/zotero-data/report-meta",
      joinPath: (...parts) => parts.join("/"),
      ensureDir: async () => undefined,
      writeUtf8File: async (filePath, content) => {
        writtenFiles.set(filePath, content);
      },
    });

    const syncRes = await mirrorWriter.syncMirror(db, {
      ...DEFAULT_SETTINGS,
      memoryCustomExportDir: "/obsidian-vault/ZoteroReports",
    });
    expect(syncRes.dirsWritten).toEqual([
      "/zotero-data/report-meta",
      "/obsidian-vault/ZoteroReports",
    ]);
    expect(writtenFiles.get("/zotero-data/report-meta/memory/MEMORY.md")).toContain("优先识别封面机构");
    expect(writtenFiles.get("/obsidian-vault/ZoteroReports/templates.json")).toContain("sellside_cn");
    expect(writtenFiles.get("/obsidian-vault/ZoteroReports/memory/PROPOSALS.md")).toContain("Add PE");

    await db.close();
    expect(closeSpy).toHaveBeenCalledWith(true);
  });
});
