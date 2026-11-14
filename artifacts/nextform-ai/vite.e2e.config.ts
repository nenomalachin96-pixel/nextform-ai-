import { mergeConfig } from "vite";
import baseConfig from "./vite.config";

const apiOrigin = process.env.NEXTFORM_E2E_API_ORIGIN;
if (!apiOrigin) {
  throw new Error("NEXTFORM_E2E_API_ORIGIN is required for the isolated browser smoke suite.");
}

export default mergeConfig(baseConfig, {
  plugins: process.env.NEXTFORM_OPENCLAW_STATUS_ONLY === "1" ? [{
    name: "offline-openclaw-status-fonts",
    enforce: "pre" as const,
    transform(source: string, id: string) {
      // Decorative font import only, removed before the browser receives CSS.
      // Keep the browser's zero-external-request assertion strict.
      if (id.split("?")[0].endsWith("/src/index.css")) {
        return source.replace(/^@import url\('https:\/\/fonts\.googleapis\.com\/[^']*'\);\s*/m, "");
      }
      return null;
    },
  }] : [],
  server: {
    proxy: {
      "/api/": {
        target: apiOrigin,
        changeOrigin: false,
      },
    },
  },
});
