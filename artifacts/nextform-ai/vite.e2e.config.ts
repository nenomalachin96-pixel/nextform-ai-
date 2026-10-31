import { mergeConfig } from "vite";
import baseConfig from "./vite.config";

const apiOrigin = process.env.NEXTFORM_E2E_API_ORIGIN;
if (!apiOrigin) {
  throw new Error("NEXTFORM_E2E_API_ORIGIN is required for the isolated browser smoke suite.");
}

export default mergeConfig(baseConfig, {
  server: {
    proxy: {
      "/api/": {
        target: apiOrigin,
        changeOrigin: false,
      },
    },
  },
});
