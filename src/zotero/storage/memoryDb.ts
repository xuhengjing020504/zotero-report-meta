import type {
  ExtractionMemoryRecord,
  MemoryNoteRecord,
  MemoryNoteScope,
  MemoryNoteSource,
  MemoryRepository,
  RecognitionMethod,
  RecognitionStatus,
  TemplateProposalKind,
  TemplateProposalRecord,
  TemplateProposalStatus,
  TemplateVersionRecord,
  TemplateVersionSource,
  UserCorrectionRecord,
} from "../../core/types";

type QueryParams = (string | number | null)[];

export interface DBConnectionLike {
  queryAsync(
    sql: string,
    params?: QueryParams,
    options?: { noParseParams?: boolean; debugParams?: boolean },
  ): Promise<object[] | undefined>;
  rowQueryAsync(sql: string, params?: QueryParams): Promise<object | boolean | null | undefined>;
  valueQueryAsync(sql: string, params?: QueryParams): Promise<unknown>;
  closeDatabase(permanent: boolean): Promise<void>;
}

interface ExtractionRow {
  id: number;
  item_key: string;
  file_sha256: string | null;
  filename: string;
  category: string;
  subtype: string;
  institution: string;
  confidence: number;
  method: RecognitionMethod;
  status: RecognitionStatus;
  l1_hints_json: string;
  raw_llm_json: string;
  normalized_json: string;
  display_json?: string | null;
  cache_key?: string | null;
  suggestions_json: string;
  created_at: string;
}

interface CorrectionRow {
  id: number;
  item_key: string;
  category: string;
  field_key: string;
  ai_value: string;
  user_value: string;
  created_at: string;
}

interface MemoryNoteRow {
  id: number;
  scope: MemoryNoteScope;
  scope_key: string;
  rule_text: string;
  source: MemoryNoteSource;
  weight: number;
  updated_at: string;
}

interface TemplateVersionRow {
  id: number;
  template_id: string;
  version: number;
  schema_json: string;
  source: TemplateVersionSource;
  is_active: number;
  created_at: string;
}

interface ProposalRow {
  id: number;
  proposal_key: string;
  kind: TemplateProposalKind;
  target_category_id: string | null;
  title: string;
  rationale: string;
  payload_json: string;
  evidence_keys_json: string;
  evidence_count: number;
  status: TemplateProposalStatus;
  created_at: string;
  resolved_at: string | null;
}

const SCHEMA_STATEMENTS = [
  `CREATE TABLE IF NOT EXISTS template_registry (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    template_id TEXT NOT NULL,
    version INTEGER NOT NULL,
    schema_json TEXT NOT NULL,
    source TEXT NOT NULL CHECK(source IN ('builtin', 'user', 'ai_proposal')),
    is_active INTEGER NOT NULL DEFAULT 1,
    created_at TEXT NOT NULL,
    UNIQUE(template_id, version)
  )`,
  `CREATE INDEX IF NOT EXISTS idx_template_registry_active
    ON template_registry(template_id, is_active, version)`,
  `CREATE TABLE IF NOT EXISTS extraction_memories (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    item_key TEXT NOT NULL,
    file_sha256 TEXT,
    filename TEXT NOT NULL,
    category TEXT NOT NULL,
    subtype TEXT NOT NULL,
    institution TEXT NOT NULL,
    confidence REAL NOT NULL,
    method TEXT NOT NULL,
    status TEXT NOT NULL,
    l1_hints_json TEXT NOT NULL,
    raw_llm_json TEXT NOT NULL,
    normalized_json TEXT NOT NULL,
    display_json TEXT,
    cache_key TEXT,
    suggestions_json TEXT NOT NULL,
    created_at TEXT NOT NULL
  )`,
  `CREATE INDEX IF NOT EXISTS idx_extraction_memories_item
    ON extraction_memories(item_key, id)`,
  `CREATE TABLE IF NOT EXISTS user_corrections (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    item_key TEXT NOT NULL,
    category TEXT NOT NULL,
    field_key TEXT NOT NULL,
    ai_value TEXT NOT NULL,
    user_value TEXT NOT NULL,
    created_at TEXT NOT NULL
  )`,
  `CREATE INDEX IF NOT EXISTS idx_user_corrections_created
    ON user_corrections(created_at, id)`,
  `CREATE TABLE IF NOT EXISTS memory_notes (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    scope TEXT NOT NULL CHECK(scope IN ('global', 'category', 'institution')),
    scope_key TEXT NOT NULL,
    rule_text TEXT NOT NULL,
    source TEXT NOT NULL CHECK(source IN ('auto_distilled', 'user', 'rejected_proposal')),
    weight INTEGER NOT NULL DEFAULT 5,
    updated_at TEXT NOT NULL,
    UNIQUE(scope, scope_key, rule_text)
  )`,
  `CREATE TABLE IF NOT EXISTS template_proposals (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    proposal_key TEXT NOT NULL UNIQUE,
    kind TEXT NOT NULL,
    target_category_id TEXT,
    title TEXT NOT NULL,
    rationale TEXT NOT NULL,
    payload_json TEXT NOT NULL,
    evidence_keys_json TEXT NOT NULL,
    evidence_count INTEGER NOT NULL DEFAULT 1,
    status TEXT NOT NULL CHECK(status IN ('pending', 'approved', 'rejected')),
    created_at TEXT NOT NULL,
    resolved_at TEXT
  )`,
];

function mapExtractionRow(row: ExtractionRow): ExtractionMemoryRecord {
  return {
    id: row.id,
    itemKey: row.item_key,
    ...(row.file_sha256 ? { fileSha256: row.file_sha256 } : {}),
    filename: row.filename,
    category: row.category,
    subtype: row.subtype,
    institution: row.institution,
    confidence: row.confidence,
    method: row.method,
    status: row.status,
    l1HintsJson: row.l1_hints_json,
    rawLlmJson: row.raw_llm_json,
    normalizedJson: row.normalized_json,
    ...(row.display_json ? { displayJson: row.display_json } : {}),
    ...(row.cache_key ? { cacheKey: row.cache_key } : {}),
    suggestionsJson: row.suggestions_json,
    createdAt: row.created_at,
  };
}

function mapProposalRow(row: ProposalRow): TemplateProposalRecord {
  let evidenceKeys: string[] = [];
  try {
    const parsed: unknown = JSON.parse(row.evidence_keys_json);
    if (Array.isArray(parsed)) {
      evidenceKeys = parsed.filter((v): v is string => typeof v === "string");
    }
  } catch {
    evidenceKeys = [];
  }

  return {
    id: row.id,
    proposalKey: row.proposal_key,
    kind: row.kind,
    ...(row.target_category_id ? { targetCategoryId: row.target_category_id } : {}),
    title: row.title,
    rationale: row.rationale,
    payloadJson: row.payload_json,
    evidenceKeys,
    evidenceCount: row.evidence_count,
    status: row.status,
    createdAt: row.created_at,
    ...(row.resolved_at ? { resolvedAt: row.resolved_at } : {}),
  };
}

export class ReportMetaDatabase implements MemoryRepository {
  private readonly createConnection: () => DBConnectionLike;
  private db?: DBConnectionLike;
  private initialized = false;
  private operationTail: Promise<unknown> = Promise.resolve();

  constructor(
    dbOrFactory: DBConnectionLike | (() => DBConnectionLike) = () => new Zotero.DBConnection("report-meta"),
  ) {
    this.createConnection = typeof dbOrFactory === "function" ? dbOrFactory : () => dbOrFactory;
  }

  initialize(): Promise<void> {
    return this.withConnection(() => undefined);
  }

  recordExtraction(record: Omit<ExtractionMemoryRecord, "id">): Promise<number> {
    return this.withConnection(async db => {
      await db.queryAsync(
        `INSERT INTO extraction_memories (
          item_key, file_sha256, filename, category, subtype, institution,
          confidence, method, status, l1_hints_json, raw_llm_json,
          normalized_json, suggestions_json, created_at, display_json, cache_key
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
        [
          record.itemKey,
          record.fileSha256 ?? null,
          record.filename,
          record.category,
          record.subtype,
          record.institution,
          record.confidence,
          record.method,
          record.status,
          record.l1HintsJson,
          record.rawLlmJson,
          record.normalizedJson,
          record.suggestionsJson,
          record.createdAt,
          record.displayJson ?? null,
          record.cacheKey ?? null,
        ],
      );
      const idVal = await db.valueQueryAsync("SELECT last_insert_rowid()");
      return typeof idVal === "number" ? idVal : Number(idVal ?? 0);
    });
  }

  getRecentExtractions(limit = 30): Promise<ExtractionMemoryRecord[]> {
    return this.withConnection(async db => {
      const rows = await db.queryAsync(
        `SELECT id, item_key, file_sha256, filename, category, subtype, institution,
          confidence, method, status, l1_hints_json, raw_llm_json, normalized_json,
          suggestions_json, created_at, display_json, cache_key
        FROM extraction_memories
        ORDER BY id DESC
        LIMIT ?`,
        [Math.max(1, limit)],
      ) as ExtractionRow[] | undefined;
      return (rows ?? []).map(mapExtractionRow);
    });
  }

  getLatestExtractionForItem(itemKey: string): Promise<ExtractionMemoryRecord | null> {
    return this.withConnection(async db => {
      const row = await db.rowQueryAsync(
        `SELECT id, item_key, file_sha256, filename, category, subtype, institution,
          confidence, method, status, l1_hints_json, raw_llm_json, normalized_json,
          suggestions_json, created_at, display_json, cache_key
        FROM extraction_memories
        WHERE item_key = ?
        ORDER BY id DESC
        LIMIT 1`,
        [itemKey],
      ) as ExtractionRow | false | null | undefined;
      if (!row) return null;
      return mapExtractionRow(row);
    });
  }

  recordCorrection(record: Omit<UserCorrectionRecord, "id">): Promise<number> {
    return this.withConnection(async db => {
      await db.queryAsync(
        `INSERT INTO user_corrections (
          item_key, category, field_key, ai_value, user_value, created_at
        ) VALUES (?, ?, ?, ?, ?, ?)`,
        [
          record.itemKey,
          record.category,
          record.fieldKey,
          record.aiValue,
          record.userValue,
          record.createdAt,
        ],
      );
      const idVal = await db.valueQueryAsync("SELECT last_insert_rowid()");
      return typeof idVal === "number" ? idVal : Number(idVal ?? 0);
    });
  }

  getRecentCorrections(limit = 50): Promise<UserCorrectionRecord[]> {
    return this.withConnection(async db => {
      const rows = await db.queryAsync(
        `SELECT id, item_key, category, field_key, ai_value, user_value, created_at
        FROM user_corrections
        ORDER BY id DESC
        LIMIT ?`,
        [Math.max(1, limit)],
      ) as CorrectionRow[] | undefined;
      return (rows ?? []).map(row => ({
        id: row.id,
        itemKey: row.item_key,
        category: row.category,
        fieldKey: row.field_key,
        aiValue: row.ai_value,
        userValue: row.user_value,
        createdAt: row.created_at,
      }));
    });
  }

  upsertMemoryNote(note: Omit<MemoryNoteRecord, "id">): Promise<void> {
    return this.withConnection(async db => {
      await db.queryAsync(
        `INSERT INTO memory_notes (scope, scope_key, rule_text, source, weight, updated_at)
        VALUES (?, ?, ?, ?, ?, ?)
        ON CONFLICT(scope, scope_key, rule_text) DO UPDATE SET
          source = excluded.source,
          weight = MAX(memory_notes.weight, excluded.weight),
          updated_at = excluded.updated_at`,
        [
          note.scope,
          note.scopeKey,
          note.ruleText,
          note.source,
          note.weight,
          note.updatedAt,
        ],
      );
    });
  }

  getRelevantMemoryNotes(query: {
    category?: string;
    institutions?: string[];
    limit?: number;
  }): Promise<MemoryNoteRecord[]> {
    return this.withConnection(async db => {
      const rows = await db.queryAsync(
        `SELECT id, scope, scope_key, rule_text, source, weight, updated_at
        FROM memory_notes
        WHERE source != 'rejected_proposal'
        ORDER BY weight DESC, updated_at DESC`,
      ) as MemoryNoteRow[] | undefined;

      const limit = Math.max(1, query.limit ?? 6);
      const instSet = new Set(
        (query.institutions ?? []).map(i => i.trim().toLowerCase()).filter(Boolean),
      );
      const cat = query.category?.trim().toLowerCase();

      const mapped: MemoryNoteRecord[] = (rows ?? []).map(row => ({
        id: row.id,
        scope: row.scope,
        scopeKey: row.scope_key,
        ruleText: row.rule_text,
        source: row.source,
        weight: row.weight,
        updatedAt: row.updated_at,
      }));

      const matched = mapped.filter(note => {
        if (note.scope === "global") return true;
        if (note.scope === "category") return !cat || note.scopeKey.toLowerCase() === cat;
        if (note.scope === "institution") return instSet.has(note.scopeKey.toLowerCase());
        return false;
      });

      const scopeRank = (scope: MemoryNoteScope): number => {
        if (scope === "institution") return 3;
        if (scope === "category") return 2;
        return 1;
      };

      return matched
        .sort((a, b) => {
          const rankDiff = scopeRank(b.scope) - scopeRank(a.scope);
          if (rankDiff !== 0) return rankDiff;
          if (b.weight !== a.weight) return b.weight - a.weight;
          return b.updatedAt.localeCompare(a.updatedAt);
        })
        .slice(0, limit);
    });
  }

  getAllMemoryNotes(): Promise<MemoryNoteRecord[]> {
    return this.withConnection(async db => {
      const rows = await db.queryAsync(
        `SELECT id, scope, scope_key, rule_text, source, weight, updated_at
        FROM memory_notes
        ORDER BY weight DESC, updated_at DESC`,
      ) as MemoryNoteRow[] | undefined;
      return (rows ?? []).map(row => ({
        id: row.id,
        scope: row.scope,
        scopeKey: row.scope_key,
        ruleText: row.rule_text,
        source: row.source,
        weight: row.weight,
        updatedAt: row.updated_at,
      }));
    });
  }

  saveTemplateVersion(record: {
    templateId: string;
    schemaJson: string;
    source: TemplateVersionSource;
    createdAt: string;
    activate?: boolean;
  }): Promise<number> {
    return this.withConnection(async db => {
      const activate = record.activate ?? true;
      const maxVal = await db.valueQueryAsync(
        "SELECT COALESCE(MAX(version), 0) FROM template_registry WHERE template_id = ?",
        [record.templateId],
      );
      const nextVersion = (typeof maxVal === "number" ? maxVal : Number(maxVal ?? 0)) + 1;

      if (activate) {
        await db.queryAsync(
          "UPDATE template_registry SET is_active = 0 WHERE template_id = ?",
          [record.templateId],
        );
      }

      await db.queryAsync(
        `INSERT INTO template_registry (template_id, version, schema_json, source, is_active, created_at)
        VALUES (?, ?, ?, ?, ?, ?)`,
        [
          record.templateId,
          nextVersion,
          record.schemaJson,
          record.source,
          activate ? 1 : 0,
          record.createdAt,
        ],
      );
      return nextVersion;
    });
  }

  getTemplateHistory(templateId: string): Promise<TemplateVersionRecord[]> {
    return this.withConnection(async db => {
      const rows = await db.queryAsync(
        `SELECT id, template_id, version, schema_json, source, is_active, created_at
        FROM template_registry
        WHERE template_id = ?
        ORDER BY version DESC`,
        [templateId],
      ) as TemplateVersionRow[] | undefined;
      return (rows ?? []).map(row => ({
        id: row.id,
        templateId: row.template_id,
        version: row.version,
        schemaJson: row.schema_json,
        source: row.source,
        isActive: row.is_active === 1,
        createdAt: row.created_at,
      }));
    });
  }

  getAllTemplateVersions(): Promise<TemplateVersionRecord[]> {
    return this.withConnection(async db => {
      const rows = await db.queryAsync(
        `SELECT id, template_id, version, schema_json, source, is_active, created_at
        FROM template_registry
        ORDER BY template_id ASC, version DESC`,
      ) as TemplateVersionRow[] | undefined;
      return (rows ?? []).map(row => ({
        id: row.id,
        templateId: row.template_id,
        version: row.version,
        schemaJson: row.schema_json,
        source: row.source,
        isActive: row.is_active === 1,
        createdAt: row.created_at,
      }));
    });
  }

  upsertProposal(
    proposal: Omit<TemplateProposalRecord, "id" | "status" | "resolvedAt"> & {
      status?: TemplateProposalStatus;
    },
  ): Promise<number> {
    return this.withConnection(async db => {
      const existing = await db.rowQueryAsync(
        `SELECT id, proposal_key, kind, target_category_id, title, rationale, payload_json,
          evidence_keys_json, evidence_count, status, created_at, resolved_at
        FROM template_proposals WHERE proposal_key = ?`,
        [proposal.proposalKey],
      ) as ProposalRow | false | null | undefined;

      if (existing) {
        if (existing.status === "rejected") {
          return existing.id;
        }
        const prev = mapProposalRow(existing);
        const mergedKeys = Array.from(new Set([...prev.evidenceKeys, ...proposal.evidenceKeys]));
        const nextCount = Math.max(prev.evidenceCount, proposal.evidenceCount, mergedKeys.length);
        await db.queryAsync(
          `UPDATE template_proposals SET
            target_category_id = ?,
            title = ?,
            rationale = ?,
            payload_json = ?,
            evidence_keys_json = ?,
            evidence_count = ?
          WHERE id = ?`,
          [
            proposal.targetCategoryId ?? null,
            proposal.title,
            proposal.rationale,
            proposal.payloadJson,
            JSON.stringify(mergedKeys),
            nextCount,
            existing.id,
          ],
        );
        return existing.id;
      }

      await db.queryAsync(
        `INSERT INTO template_proposals (
          proposal_key, kind, target_category_id, title, rationale,
          payload_json, evidence_keys_json, evidence_count, status, created_at
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
        [
          proposal.proposalKey,
          proposal.kind,
          proposal.targetCategoryId ?? null,
          proposal.title,
          proposal.rationale,
          proposal.payloadJson,
          JSON.stringify(proposal.evidenceKeys),
          Math.max(1, proposal.evidenceCount),
          proposal.status ?? "pending",
          proposal.createdAt,
        ],
      );
      const idVal = await db.valueQueryAsync("SELECT last_insert_rowid()");
      return typeof idVal === "number" ? idVal : Number(idVal ?? 0);
    });
  }

  listProposals(status?: TemplateProposalStatus): Promise<TemplateProposalRecord[]> {
    return this.withConnection(async db => {
      const rows = (status
        ? await db.queryAsync(
            `SELECT id, proposal_key, kind, target_category_id, title, rationale,
              payload_json, evidence_keys_json, evidence_count, status, created_at, resolved_at
            FROM template_proposals
            WHERE status = ?
            ORDER BY id DESC`,
            [status],
          )
        : await db.queryAsync(
            `SELECT id, proposal_key, kind, target_category_id, title, rationale,
              payload_json, evidence_keys_json, evidence_count, status, created_at, resolved_at
            FROM template_proposals
            ORDER BY id DESC`,
          )) as ProposalRow[] | undefined;
      return (rows ?? []).map(mapProposalRow);
    });
  }

  updateProposalStatus(
    id: number,
    status: TemplateProposalStatus,
    resolvedAt = new Date().toISOString(),
  ): Promise<TemplateProposalRecord | null> {
    return this.withConnection(async db => {
      await db.queryAsync(
        "UPDATE template_proposals SET status = ?, resolved_at = ? WHERE id = ?",
        [status, resolvedAt, id],
      );
      const row = await db.rowQueryAsync(
        `SELECT id, proposal_key, kind, target_category_id, title, rationale,
          payload_json, evidence_keys_json, evidence_count, status, created_at, resolved_at
        FROM template_proposals WHERE id = ?`,
        [id],
      ) as ProposalRow | false | null | undefined;
      return row ? mapProposalRow(row) : null;
    });
  }

  close(): Promise<void> {
    return this.serialize(async () => {
      const db = this.db;
      this.db = undefined;
      this.initialized = false;
      if (db) {
        await db.closeDatabase(true);
      }
    });
  }

  private withConnection<T>(operation: (db: DBConnectionLike) => Promise<T> | T): Promise<T> {
    return this.serialize(async () => {
      const db = await this.ensureInitialized();
      return await operation(db);
    });
  }

  private serialize<T>(operation: () => Promise<T>): Promise<T> {
    const run = this.operationTail.then(operation, operation);
    this.operationTail = run.then(() => undefined, () => undefined);
    return run;
  }

  private async ensureInitialized(): Promise<DBConnectionLike> {
    if (!this.db) {
      this.db = this.createConnection();
    }
    if (!this.initialized) {
      for (const statement of SCHEMA_STATEMENTS) {
        await this.db.queryAsync(statement);
      }
      // Existing 0.1.x databases keep their extraction history. Legacy rows have no cache key.
      const columns = await this.db.queryAsync("PRAGMA table_info(extraction_memories)") as { name: string }[];
      for (const column of ["display_json", "cache_key"]) {
        if (!columns.some(row => row.name === column)) {
          await this.db.queryAsync(`ALTER TABLE extraction_memories ADD COLUMN ${column} TEXT`);
        }
      }
      this.initialized = true;
    }
    return this.db;
  }
}
