import { describe, expect, test, vi } from "vitest";
import { PRESET_CUSTOM_TEMPLATES } from "../../src/core/schema/categoryTemplates";
import { syncCategorySavedSearches } from "../../src/zotero/savedSearches";
import type { SavedSearchLike } from "../../src/zotero/savedSearches";

interface MockSearchState {
  name: string;
  libraryID: number;
  conditions: Record<number, { condition: string; operator: string; value: string }>;
}

function makeMockSearch(init: {
  name: string;
  libraryID: number;
  conditions?: Record<number, { condition: string; operator: string; value: string }>;
}): SavedSearchLike & { _state: MockSearchState; saveTx: ReturnType<typeof vi.fn> } {
  const state: MockSearchState = {
    name: init.name,
    libraryID: init.libraryID,
    conditions: { ...(init.conditions ?? {}) },
  };
  let nextId = Object.keys(state.conditions).length + 1;

  return {
    _state: state,
    get name() {
      return state.name;
    },
    set name(value: string) {
      state.name = value;
    },
    get libraryID() {
      return state.libraryID;
    },
    getConditions: () => ({ ...state.conditions }),
    addCondition: (condition, operator, value) => {
      const id = nextId++;
      state.conditions[id] = { condition, operator, value };
      return id;
    },
    saveTx: vi.fn(async () => 1),
  };
}

describe("syncCategorySavedSearches", () => {
  test("creates missing category Saved Searches, updates changed labels, and stays idempotent", async () => {
    const existingStore: Array<ReturnType<typeof makeMockSearch>> = [
      makeMockSearch({
        name: "研报 · 旧专家名字",
        libraryID: 1,
        conditions: {
          1: { condition: "extra", operator: "contains", value: "Report-Category: expert_call" },
        },
      }),
    ];

    const deps = {
      getLibraryID: () => 1,
      getExistingSearches: async () => existingStore,
      createSearch: (params: { name: string; libraryID: number }) => {
        const s = makeMockSearch(params);
        existingStore.push(s);
        return s;
      },
    };

    const first = await syncCategorySavedSearches(PRESET_CUSTOM_TEMPLATES, deps);
    expect(first).toEqual({ created: 1, updated: 1, total: 2 });
    expect(existingStore).toHaveLength(2);
    expect(existingStore[0]?._state.name).toBe("研报 · 专家访谈/调研纪要");
    expect(existingStore[1]?._state.name).toBe("研报 · 一级市场 BP / 项目资料");
    expect(existingStore[1]?._state.conditions[1]?.value).toBe("Report-Category: primary_bp");

    const second = await syncCategorySavedSearches(PRESET_CUSTOM_TEMPLATES, deps);
    expect(second).toEqual({ created: 0, updated: 0, total: 2 });
    expect(existingStore).toHaveLength(2);
  });
});
