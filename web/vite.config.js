import { defineConfig } from "vite";

// The app is served from https://plutodev1.github.io/ajo-stellar/, so assets need
// the repo name as a base path. `npm run dev` stays at the root.
export default defineConfig(({ command }) => ({
  base: command === "build" ? "/ajo-stellar/" : "/",
}));
