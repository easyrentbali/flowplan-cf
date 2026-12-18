import { defineConfig } from "vite";
import {fileURLToPath} from "node:url";
import process from "node:process";
import vinext from "vinext";
import { cloudflare } from "@cloudflare/vite-plugin";

process.env.FLOWPLAN_RUNTIME = "workers";

export default defineConfig({
  resolve: {dedupe:["react","react-dom","react-server-dom-webpack"],alias:[{find:/^cpu-features$/,replacement:fileURLToPath(new URL("./deployment/framework/shims/cpu-features.cjs",import.meta.url))}]},
  plugins: [
    vinext(),
    cloudflare({
      viteEnvironment: {
        name: "rsc",
        childEnvironments: ["ssr"],
      },
    }),
  ],
});
