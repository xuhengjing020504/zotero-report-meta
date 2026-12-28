import type { CategoryTemplate } from "../core/types";

export interface SavedSearchLike {
  name: string;
  libraryID?: number;
  getConditions(): { [id: number]: { condition: string; operator: string; value: string } };
  addCondition(condition: string, operator: string, value: string): number;
  saveTx(): Promise<unknown>;
}

export interface SavedSearchesDeps {
  getLibraryID?: () => number;
  getExistingSearches?: (libraryID: number) => Promise<SavedSearchLike[]> | SavedSearchLike[];
  createSearch?: (params: { name: string; libraryID: number }) => SavedSearchLike;
}

export interface SyncSavedSearchesResult {
  created: number;
  updated: number;
  total: number;
}

const SEARCH_NAME_PREFIX = "研报 · ";

function matchesCategoryCondition(search: SavedSearchLike, categoryId: string): boolean {
  const expected = `Report-Category: ${categoryId}`;
  const conditions = Object.values(search.getConditions?.() ?? {});
  return conditions.some(
    c => c.condition === "extra" && c.operator === "contains" && c.value.trim() === expected,
  );
}

export async function syncCategorySavedSearches(
  templates: readonly CategoryTemplate[],
  deps: SavedSearchesDeps = {},
): Promise<SyncSavedSearchesResult> {
  const libraryID = deps.getLibraryID
    ? deps.getLibraryID()
    : (typeof Zotero !== "undefined" ? Zotero.Libraries.userLibraryID : 1);

  const existing: SavedSearchLike[] = deps.getExistingSearches
    ? await deps.getExistingSearches(libraryID)
    : await (async () => {
        if (typeof Zotero === "undefined") return [];
        const ids = await Zotero.Searches.getAllIDs(libraryID);
        if (!ids.length) return [];
        return (await Zotero.Searches.getAsync(ids)) as unknown as SavedSearchLike[];
      })();

  const createSearch = deps.createSearch
    ?? (params => new Zotero.Search(params) as unknown as SavedSearchLike);

  let created = 0;
  let updated = 0;

  for (const template of templates) {
    const targetName = `${SEARCH_NAME_PREFIX}${template.label}`;
    const conditionValue = `Report-Category: ${template.id}`;

    const matched = existing.find(
      s => matchesCategoryCondition(s, template.id) || s.name === targetName,
    );

    if (matched) {
      let dirty = false;
      if (matched.name !== targetName) {
        matched.name = targetName;
        dirty = true;
      }
      if (!matchesCategoryCondition(matched, template.id)) {
        matched.addCondition("extra", "contains", conditionValue);
        dirty = true;
      }
      if (dirty) {
        await matched.saveTx();
        updated += 1;
      }
      continue;
    }

    const search = createSearch({ name: targetName, libraryID });
    search.addCondition("extra", "contains", conditionValue);
    await search.saveTx();
    created += 1;
  }

  return {
    created,
    updated,
    total: templates.length,
  };
}
