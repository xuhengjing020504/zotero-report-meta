function install() {}

function startup(data) {
  if (!globalThis.__addonInstance__) {
    // Zotero's bootstrap sandbox may not expose this DOM constructor.
    if (typeof AbortController === "undefined") {
      Components.utils.importGlobalProperties(["AbortController"]);
    }
    if (typeof TextEncoder === "undefined") {
      Components.utils.importGlobalProperties(["TextEncoder"]);
    }
    Services.scriptloader.loadSubScriptWithOptions(
      `${data.rootURI}content/scripts/__addonRef__.js`,
      {
        target: globalThis,
        ignoreCache: true,
        // Zotero supplies a jar:file: URI for a packaged add-on.
        allowUnsafeURL: true,
      },
    );
  }
  return globalThis.__addonInstance__.hooks.onStartup(data);
}

function onMainWindowLoad({ window }) {
  return globalThis.__addonInstance__?.hooks.onMainWindowLoad(window);
}

function onMainWindowUnload({ window }) {
  return globalThis.__addonInstance__?.hooks.onMainWindowUnload(window);
}

function shutdown() {
  return globalThis.__addonInstance__?.hooks.onShutdown();
}

async function uninstall() {
  try {
    await globalThis.__addonInstance__?.hooks.onUninstall?.();
  } finally {
    globalThis.__addonInstance__ = undefined;
  }
}
