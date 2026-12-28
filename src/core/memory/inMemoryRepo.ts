import type {
  ExtractionMemoryRecord,
  MemoryNoteRecord,
  MemoryRepository,
  TemplateProposalRecord,
  TemplateProposalStatus,
  TemplateVersionRecord,
  TemplateVersionSource,
  UserCorrectionRecord,
} from "../types";

export class InMemoryReportMemoryRepository implements MemoryRepository {
  private nextExtractionId = 1;
  private nextCorrectionId = 1;
  private nextNoteId = 1;
  private nextTemplateVersionId = 1;
  private nextProposalId = 1;

  private extractions: ExtractionMemoryRecord[] = [];
  private corrections: UserCorrectionRecord[] = [];
  private notes: MemoryNoteRecord[] = [];
  private templateVersions: TemplateVersionRecord[] = [];
  private proposals: TemplateProposalRecord[] = [];

  async initialize(): Promise<void> {
    // No-op for in-memory storage.
  }

  async close(): Promise<void> {
    // No-op for in-memory storage.
  }

  async recordExtraction(record: Omit<ExtractionMemoryRecord, "id">): Promise<number> {
    const id = this.nextExtractionId++;
    this.extractions.push({ ...record, id });
    return id;
  }

  async getRecentExtractions(limit = 30): Promise<ExtractionMemoryRecord[]> {
    return this.extractions
      .slice()
      .sort((a, b) => (b.id ?? 0) - (a.id ?? 0))
      .slice(0, Math.max(1, limit))
      .map(r => ({ ...r }));
  }

  async getLatestExtractionForItem(itemKey: string): Promise<ExtractionMemoryRecord | null> {
    for (let i = this.extractions.length - 1; i >= 0; i -= 1) {
      const rec = this.extractions[i];
      if (rec && rec.itemKey === itemKey) {
        return { ...rec };
      }
    }
    return null;
  }

  async recordCorrection(record: Omit<UserCorrectionRecord, "id">): Promise<number> {
    const id = this.nextCorrectionId++;
    this.corrections.push({ ...record, id });
    return id;
  }

  async getRecentCorrections(limit = 50): Promise<UserCorrectionRecord[]> {
    return this.corrections
      .slice()
      .sort((a, b) => (b.id ?? 0) - (a.id ?? 0))
      .slice(0, Math.max(1, limit))
      .map(r => ({ ...r }));
  }

  async upsertMemoryNote(note: Omit<MemoryNoteRecord, "id">): Promise<void> {
    const existing = this.notes.find(
      n => n.scope === note.scope && n.scopeKey === note.scopeKey && n.ruleText === note.ruleText,
    );
    if (existing) {
      existing.source = note.source;
      existing.weight = Math.max(existing.weight, note.weight);
      existing.updatedAt = note.updatedAt;
      return;
    }
    this.notes.push({
      ...note,
      id: this.nextNoteId++,
    });
  }

  async getRelevantMemoryNotes(query: {
    category?: string;
    institutions?: string[];
    limit?: number;
  }): Promise<MemoryNoteRecord[]> {
    const limit = Math.max(1, query.limit ?? 6);
    const instSet = new Set(
      (query.institutions ?? []).map(i => i.trim().toLowerCase()).filter(Boolean),
    );
    const cat = query.category?.trim().toLowerCase();

    const matched = this.notes.filter(note => {
      if (note.source === "rejected_proposal") return false;
      if (note.scope === "global") return true;
      if (note.scope === "category") {
        return !cat || note.scopeKey.toLowerCase() === cat;
      }
      if (note.scope === "institution") {
        return instSet.has(note.scopeKey.toLowerCase());
      }
      return false;
    });

    const scopeRank = (scope: MemoryNoteRecord["scope"]): number => {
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
      .slice(0, limit)
      .map(n => ({ ...n }));
  }

  async getAllMemoryNotes(): Promise<MemoryNoteRecord[]> {
    return this.notes
      .slice()
      .sort((a, b) => b.weight - a.weight || b.updatedAt.localeCompare(a.updatedAt))
      .map(n => ({ ...n }));
  }

  async saveTemplateVersion(record: {
    templateId: string;
    schemaJson: string;
    source: TemplateVersionSource;
    createdAt: string;
    activate?: boolean;
  }): Promise<number> {
    const activate = record.activate ?? true;
    const history = this.templateVersions.filter(v => v.templateId === record.templateId);
    const maxVersion = history.reduce((max, cur) => Math.max(max, cur.version), 0);
    const nextVersion = maxVersion + 1;

    if (activate) {
      for (const item of history) {
        item.isActive = false;
      }
    }

    this.templateVersions.push({
      id: this.nextTemplateVersionId++,
      templateId: record.templateId,
      version: nextVersion,
      schemaJson: record.schemaJson,
      source: record.source,
      isActive: activate,
      createdAt: record.createdAt,
    });

    return nextVersion;
  }

  async getTemplateHistory(templateId: string): Promise<TemplateVersionRecord[]> {
    return this.templateVersions
      .filter(v => v.templateId === templateId)
      .sort((a, b) => b.version - a.version)
      .map(v => ({ ...v }));
  }

  async getAllTemplateVersions(): Promise<TemplateVersionRecord[]> {
    return this.templateVersions
      .slice()
      .sort((a, b) => a.templateId.localeCompare(b.templateId) || b.version - a.version)
      .map(v => ({ ...v }));
  }

  async upsertProposal(
    proposal: Omit<TemplateProposalRecord, "id" | "status" | "resolvedAt"> & {
      status?: TemplateProposalStatus;
    },
  ): Promise<number> {
    const existing = this.proposals.find(p => p.proposalKey === proposal.proposalKey);
    if (existing) {
      if (existing.status === "rejected") {
        return existing.id!;
      }
      const mergedKeys = Array.from(
        new Set([...existing.evidenceKeys, ...proposal.evidenceKeys]),
      );
      existing.title = proposal.title;
      existing.rationale = proposal.rationale;
      existing.payloadJson = proposal.payloadJson;
      existing.targetCategoryId = proposal.targetCategoryId;
      existing.evidenceKeys = mergedKeys;
      existing.evidenceCount = Math.max(existing.evidenceCount, proposal.evidenceCount, mergedKeys.length);
      return existing.id!;
    }

    const id = this.nextProposalId++;
    this.proposals.push({
      ...proposal,
      id,
      status: proposal.status ?? "pending",
      evidenceKeys: [...proposal.evidenceKeys],
    });
    return id;
  }

  async listProposals(status?: TemplateProposalStatus): Promise<TemplateProposalRecord[]> {
    const filtered = status
      ? this.proposals.filter(p => p.status === status)
      : this.proposals;
    return filtered
      .slice()
      .sort((a, b) => (b.id ?? 0) - (a.id ?? 0))
      .map(p => ({ ...p, evidenceKeys: [...p.evidenceKeys] }));
  }

  async updateProposalStatus(
    id: number,
    status: TemplateProposalStatus,
    resolvedAt?: string,
  ): Promise<TemplateProposalRecord | null> {
    const target = this.proposals.find(p => p.id === id);
    if (!target) return null;
    target.status = status;
    target.resolvedAt = resolvedAt ?? new Date().toISOString();
    return { ...target, evidenceKeys: [...target.evidenceKeys] };
  }
}
