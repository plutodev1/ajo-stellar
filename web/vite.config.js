import { defineConfig } from "vite";

// The app is served from https://plutodev1.github.io/ajo-stellar/, so built assets
// need the repo name as a base path.
//
// `preview` runs in "serve" mode, not "build" mode, so keying off `command` alone
// would serve the production bundle at "/" while its HTML asks for "/ajo-stellar/"
// — a 404 that looks exactly like a broken deploy. `isPreview` tells them apart.
export default defineConfig(({ command, isPreview }) => ({
  base: command === "build" || isPreview ? "/ajo-stellar/" : "/",
}));
