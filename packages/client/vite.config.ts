import { defineConfig } from "vite";
import { svelte } from "@sveltejs/vite-plugin-svelte";
import { expandMedia } from "./src/hud/breakpoints.js";

export default defineConfig({
  plugins: [svelte()],
  resolve: {
    conditions: ["source", "module", "browser", "default"],
  },
  css: {
    postcss: {
      plugins: [
        {
          // Lets stylesheets name the HUD breakpoints, `@media (--narrow)`,
          // instead of repeating the numbers. See src/hud/breakpoints.ts.
          postcssPlugin: "hud-breakpoints",
          AtRule: {
            media(rule) {
              rule.params = expandMedia(rule.params);
            },
          },
        },
      ],
    },
  },
  server: {
    port: 5173,
    host: true,
    // In dev the Vite host (5173) and the game server (2567) run on
    // separate origins, so client-side fetches to `/build-info` must
    // be proxied to the game server. Production has both behind one
    // origin (the server statically serves the built bundle), so no
    // proxy config is needed there.
    proxy: {
      "/build-info": "http://localhost:2567",
    },
  },
  build: {
    target: "es2022",
    sourcemap: true,
  },
});
