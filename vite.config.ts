import { defineConfig } from "vite";
import {fileURLToPath} from "node:url";
import process from "node:process";
import vinext from "vinext";
import { cloudflare } from "@cloudflare/vite-plugin";
import { nativeAssets } from './deployment/framework/native-assets.mjs';

process.env.FLOWPLAN_RUNTIME = "workers";

export default defineConfig({
  resolve: {dedupe:["react","react-dom","react-server-dom-webpack"],alias:[{find:/^cpu-features$/,replacement:fileURLToPath(new URL("./deployment/framework/shims/cpu-features.cjs",import.meta.url))}]},
  // Preserve initialization across server/client shared chunks. Otherwise a
  // schema can evaluate before its imported enum in the generated chunk cycle.
  build: { rolldownOptions: { output: { strictExecutionOrder: true, sourcemapExcludeSources: true } } },
  plugins: [
    nativeAssets(fileURLToPath(new URL('.', import.meta.url))),
    vinext(),
    cloudflare({
      viteEnvironment: {
        name: "rsc",
        childEnvironments: ["ssr"],
      },
    }),
  ],
});
