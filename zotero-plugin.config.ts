import { defineConfig } from "zotero-plugin-scaffold";
import pkg from "./package.json";

export default defineConfig({
  source: ["src", "addon"],
  id: pkg.config.addonID,
  xpiDownloadLink: "https://github.com/xuhengjing020504/zotero-report-meta/releases/download/v{{version}}/{{xpiName}}.xpi",
  build: {
    assets: ["addon/**/*.*"],
    define: {
      ...pkg.config,
      buildVersion: pkg.version,
    },
    makeManifest: { enable: false },
    fluent: { dts: false, prefixLocaleFiles: false },
    prefs: { prefix: pkg.config.prefsPrefix, dts: false },
    esbuildOptions: [
      {
        entryPoints: ["src/index.ts"],
        bundle: true,
        format: "iife",
        globalName: pkg.config.addonInstance,
        target: "firefox140",
        outfile: `addon/content/scripts/${pkg.config.addonRef}.js`,
      },
    ],
  },
});
