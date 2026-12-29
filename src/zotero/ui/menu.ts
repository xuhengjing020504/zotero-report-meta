import { BUILT_IN_CATEGORY_TEMPLATES } from "../../core/schema/categoryTemplates";
import type { CategoryTemplate } from "../../core/types";

export interface MenuCollectionRef {
  key: string;
  name: string;
}

export interface ReportMenuCallbacks {
  getSelectedItems: () => Zotero.Item[];
  getSelectedCollections: () => MenuCollectionRef[];
  getCategoryTemplates?: () => CategoryTemplate[];
  onRecognizeItems: (items: Zotero.Item[], options?: { forceVlm?: boolean }) => void | Promise<void>;
  onRecognizeItemsWithCategory?: (items: Zotero.Item[], categoryId: string) => void | Promise<void>;
  onApplyNamingRules: (items: Zotero.Item[], replay?: boolean) => void | Promise<void>;
  onUndoNamingRules: (items: Zotero.Item[]) => void | Promise<void>;
  onToggleLockItems: (items: Zotero.Item[]) => void | Promise<void>;
  onRecognizeCollection: (
    collections: MenuCollectionRef[],
    options?: { onlyUnprocessed?: boolean },
  ) => void | Promise<void>;
}

export interface MenuManagerLike {
  registerMenu<T extends _ZoteroTypes.MenuManager.ValidTarget>(
    options: _ZoteroTypes.MenuManager.MenuOptions<T>,
  ): string | false;
  unregisterMenu(id: string): boolean;
}

interface CollectionMenuRow {
  isCollection(): boolean;
  ref: MenuCollectionRef;
}

type LibraryContext = _ZoteroTypes.MenuManager.LibraryMenuContext;

const ITEM_MENU_ID = "zotero-report-meta-item-menu";
const COLLECTION_MENU_ID = "zotero-report-meta-collection-menu";
const ROOT_L10N_ID = "zotero-report-meta-menu-root";
const ADDON_FTL = "zotero-report-meta-addon.ftl";
const MAX_CATEGORY_MENU_SLOTS = 16;

function isEligibleItem(item: Zotero.Item): boolean {
  if (!item || item.deleted) return false;
  if (item.isNote?.() || item.isAnnotation?.()) return false;
  if (item.isAttachment?.()) {
    return item.isPDFAttachment?.() ?? false;
  }
  return true;
}

export class ReportMenuController {
  private readonly pluginID: string;
  private readonly callbacks: ReportMenuCallbacks;
  private readonly menuManager: MenuManagerLike;
  private readonly localization = typeof Localization === "undefined"
    ? undefined
    : new Localization([ADDON_FTL], true);
  private readonly localizedDocuments = new Map<Document, () => void>();

  private itemMenuRegisteredID?: string;
  private collectionMenuRegisteredID?: string;
  private activeItems: Zotero.Item[] = [];
  private activeCollections: MenuCollectionRef[] = [];
  private itemCommandTargets = new WeakMap<XULElement, Zotero.Item[]>();
  private categoryCommandTargets = new WeakMap<XULElement, { items: Zotero.Item[]; categoryId: string }>();
  private collectionCommandTargets = new WeakMap<XULElement, MenuCollectionRef[]>();

  constructor(options: {
    pluginID: string;
    callbacks: ReportMenuCallbacks;
    menuManager?: MenuManagerLike;
  }) {
    this.pluginID = options.pluginID;
    this.callbacks = options.callbacks;
    this.menuManager = options.menuManager ?? Zotero.MenuManager;
  }

  register(): void {
    if (!this.itemMenuRegisteredID) {
      const id = this.menuManager.registerMenu({
        menuID: ITEM_MENU_ID,
        pluginID: this.pluginID,
        target: "main/library/item",
        menus: [
          {
            menuType: "submenu",
            l10nID: ROOT_L10N_ID,
            onShowing: (_event, context) => this.showItemRoot(context),
            onHiding: () => {
              this.activeItems = [];
            },
            menus: [
              this.itemAction(
                "zotero-report-meta-menu-recognize-items",
                "Recognize Report Metadata",
                items => this.callbacks.onRecognizeItems(items),
              ),
              this.itemAction(
                "zotero-report-meta-menu-force-recognize-items",
                "Visual VLM Re-recognize",
                items => this.callbacks.onRecognizeItems(items, { forceVlm: true }),
              ),
              {
                menuType: "submenu",
                l10nID: "zotero-report-meta-menu-recognize-as-category",
                onShowing: (_event, context) => {
                  const visible = Boolean(this.callbacks.onRecognizeItemsWithCategory)
                    && this.activeItems.length > 0;
                  context.setVisible(visible);
                  if (visible) {
                    this.setLabel(
                      context,
                      "zotero-report-meta-menu-recognize-as-category",
                      "Recognize as Category",
                    );
                  }
                },
                menus: Array.from({ length: MAX_CATEGORY_MENU_SLOTS }, (_, slotIndex) =>
                  this.categorySlotAction(slotIndex),
                ),
              },
              {
                menuType: "separator",
                onShowing: (_event, context) => {
                  context.setVisible(this.activeItems.length > 0);
                },
              },
              this.itemAction(
                "zotero-report-meta-menu-rename-attachments",
                "Preview Title and PDF Naming Rules…",
                items => this.callbacks.onApplyNamingRules(items),
              ),
              this.itemAction(
                "zotero-report-meta-menu-replay",
                "Preview Local Rules from Extraction History…",
                items => this.callbacks.onApplyNamingRules(items, true),
              ),
              this.itemAction(
                "zotero-report-meta-menu-undo-naming",
                "Undo Last Local Batch in This Library…",
                items => this.callbacks.onUndoNamingRules(items),
              ),
              this.itemAction(
                "zotero-report-meta-menu-toggle-lock",
                "Toggle Metadata Lock",
                items => this.callbacks.onToggleLockItems(items),
              ),
            ],
          },
        ],
      });
      if (id) this.itemMenuRegisteredID = id;
    }

    if (!this.collectionMenuRegisteredID) {
      const id = this.menuManager.registerMenu({
        menuID: COLLECTION_MENU_ID,
        pluginID: this.pluginID,
        target: "main/library/collection",
        menus: [
          {
            menuType: "submenu",
            l10nID: ROOT_L10N_ID,
            onShowing: (_event, context) => this.showCollectionRoot(context),
            onHiding: () => {
              this.activeCollections = [];
            },
            menus: [
              this.collectionAction(
                "zotero-report-meta-menu-recognize-collection",
                "Recognize All PDFs in Collection",
                collections => this.callbacks.onRecognizeCollection(collections, { onlyUnprocessed: false }),
              ),
              this.collectionAction(
                "zotero-report-meta-menu-recognize-collection-unprocessed",
                "Recognize Unprocessed PDFs Only",
                collections => this.callbacks.onRecognizeCollection(collections, { onlyUnprocessed: true }),
              ),
            ],
          },
        ],
      });
      if (id) this.collectionMenuRegisteredID = id;
    }
  }

  unregister(): void {
    const itemMenuID = this.itemMenuRegisteredID;
    const collectionMenuID = this.collectionMenuRegisteredID;
    this.itemMenuRegisteredID = undefined;
    this.collectionMenuRegisteredID = undefined;
    this.activeItems = [];
    this.activeCollections = [];
    this.itemCommandTargets = new WeakMap();
    this.categoryCommandTargets = new WeakMap();
    this.collectionCommandTargets = new WeakMap();

    if (itemMenuID) this.menuManager.unregisterMenu(itemMenuID);
    if (collectionMenuID) this.menuManager.unregisterMenu(collectionMenuID);
    for (const release of this.localizedDocuments.values()) release();
  }

  private showItemRoot(context: LibraryContext): void {
    this.ensureDocumentL10n(context.menuElem.ownerDocument);
    const candidateItems = context.items?.length ? context.items : this.callbacks.getSelectedItems();
    const eligible = candidateItems.filter(isEligibleItem);
    this.activeItems = eligible;
    this.setLabel(context, ROOT_L10N_ID, "Report Metadata");
    context.setVisible(eligible.length > 0);
  }

  private showCollectionRoot(context: LibraryContext): void {
    this.ensureDocumentL10n(context.menuElem.ownerDocument);
    const { collectionTreeRows, collectionTreeRow } = context as LibraryContext & {
      collectionTreeRows?: readonly CollectionMenuRow[];
      collectionTreeRow?: CollectionMenuRow;
    };
    let collections: MenuCollectionRef[];
    if (collectionTreeRows) {
      collections = collectionTreeRows
        .filter(row => row.isCollection())
        .map(({ ref }) => ({ key: ref.key, name: ref.name }));
    } else if (collectionTreeRow && typeof collectionTreeRow.isCollection === "function") {
      collections = collectionTreeRow.isCollection()
        ? [{ key: collectionTreeRow.ref.key, name: collectionTreeRow.ref.name }]
        : [];
    } else {
      collections = [...this.callbacks.getSelectedCollections()];
    }

    this.activeCollections = collections;
    this.setLabel(context, ROOT_L10N_ID, "Report Metadata");
    context.setVisible(collections.length > 0);
  }

  private itemAction(
    l10nID: string,
    fallback: string,
    handler: (items: Zotero.Item[]) => void | Promise<void>,
  ): _ZoteroTypes.MenuManager.MenuData<LibraryContext> {
    return {
      menuType: "menuitem",
      l10nID,
      onShowing: (_event, context) => {
        const items = this.activeItems;
        context.setVisible(items.length > 0);
        if (items.length > 0) {
          this.itemCommandTargets.set(context.menuElem, [...items]);
          this.setLabel(context, l10nID, fallback);
        }
      },
      onCommand: (_event, context) => {
        const items = this.itemCommandTargets.get(context.menuElem);
        if (items?.length) {
          void this.runCommand(() => handler([...items]));
        }
      },
    };
  }

  private categorySlotAction(slotIndex: number): _ZoteroTypes.MenuManager.MenuData<LibraryContext> {
    return {
      menuType: "menuitem",
      onShowing: (_event, context) => {
        const templates = this.callbacks.getCategoryTemplates?.() ?? [...BUILT_IN_CATEGORY_TEMPLATES];
        const template = templates[slotIndex];
        const items = this.activeItems;
        const visible = Boolean(
          template && items.length > 0 && this.callbacks.onRecognizeItemsWithCategory,
        );
        context.setVisible(visible);
        if (visible && template) {
          this.categoryCommandTargets.set(context.menuElem, {
            items: [...items],
            categoryId: template.id,
          });
          context.menuElem.removeAttribute("data-l10n-id");
          context.menuElem.removeAttribute("data-l10n-args");
          context.menuElem.setAttribute("label", `${template.label} (${template.id})`);
        }
      },
      onCommand: (_event, context) => {
        const target = this.categoryCommandTargets.get(context.menuElem);
        if (target && target.items.length > 0 && this.callbacks.onRecognizeItemsWithCategory) {
          void this.runCommand(() =>
            this.callbacks.onRecognizeItemsWithCategory!(
              [...target.items],
              target.categoryId,
            ),
          );
        }
      },
    };
  }

  private collectionAction(
    l10nID: string,
    fallback: string,
    handler: (collections: MenuCollectionRef[]) => void | Promise<void>,
  ): _ZoteroTypes.MenuManager.MenuData<LibraryContext> {
    return {
      menuType: "menuitem",
      l10nID,
      onShowing: (_event, context) => {
        const collections = this.activeCollections;
        context.setVisible(collections.length > 0);
        if (collections.length > 0) {
          this.collectionCommandTargets.set(context.menuElem, [...collections]);
          this.setLabel(context, l10nID, fallback);
        }
      },
      onCommand: (_event, context) => {
        const collections = this.collectionCommandTargets.get(context.menuElem);
        if (collections?.length) {
          void this.runCommand(() => handler([...collections]));
        }
      },
    };
  }

  private ensureDocumentL10n(document: Document | null | undefined): void {
    const l10n = document?.l10n;
    if (!document || !l10n || this.localizedDocuments.has(document)) return;

    l10n.addResourceIds([ADDON_FTL]);
    const win = document.defaultView;
    const forgetDocument = () => this.localizedDocuments.delete(document);
    win?.addEventListener("unload", forgetDocument, { once: true });
    this.localizedDocuments.set(document, () => {
      win?.removeEventListener("unload", forgetDocument);
      this.localizedDocuments.delete(document);
      l10n.removeResourceIds([ADDON_FTL]);
    });
  }

  private setLabel(context: LibraryContext, id: string, fallback: string, args?: L10nArgs): void {
    const menu = context.menuElem;
    let label: string | undefined;
    try {
      const [message] = this.localization?.formatMessagesSync([{ id, args }]) ?? [];
      label = message?.attributes?.find(attribute => attribute.name === "label")?.value;
    } catch {
      label = undefined;
    }

    if (label) {
      menu.setAttribute("data-l10n-id", id);
      if (args) menu.setAttribute("data-l10n-args", JSON.stringify(args));
      else menu.removeAttribute("data-l10n-args");
      menu.setAttribute("label", label);
    } else {
      menu.removeAttribute("data-l10n-id");
      menu.removeAttribute("data-l10n-args");
      menu.setAttribute("label", fallback);
    }
  }

  private async runCommand(command: () => void | Promise<void>): Promise<void> {
    try {
      await command();
    } catch (error) {
      if (typeof Zotero !== "undefined") {
        Zotero.logError(error instanceof Error ? error : new Error(String(error)));
      }
    }
  }
}
