import { defineConfig, type Plugin } from "vite";
import react from "@vitejs/plugin-react";
import tailwindcss from "@tailwindcss/vite";
import { VitePWA } from "vite-plugin-pwa";

// The app is served from https://jarrettwd.github.io/recipe-book/, so every
// built URL needs that prefix. Changing this one value is enough: the router
// reads it back through import.meta.env.BASE_URL.
const BASE = "/recipe-book/";

/**
 * GitHub Pages has no server-side rewrites, so a refresh of /recipe-book/book
 * asks for a file that does not exist. Pages answers a missing path with
 * 404.html and keeps the address bar unchanged, so shipping a copy of
 * index.html as 404.html makes the app load and the router sees the real URL.
 */
function githubPagesSpaFallback(): Plugin {
  return {
    name: "github-pages-spa-fallback",
    apply: "build",
    // "post" so this runs after Vite has finished generating index.html.
    enforce: "post",
    generateBundle(_options, bundle) {
      const html = bundle["index.html"];
      if (!html || html.type !== "asset") {
        this.warn("index.html was not in the bundle, so no 404.html was written.");
        return;
      }
      this.emitFile({ type: "asset", fileName: "404.html", source: html.source });
    },
  };
}

export default defineConfig({
  base: BASE,
  plugins: [
    react(),
    tailwindcss(),
    VitePWA({
      registerType: "autoUpdate",
      includeAssets: ["icon.svg", "favicon-32.png", "apple-touch-icon.png"],
      manifest: {
        name: "Family Recipe Book",
        short_name: "Recipes",
        description: "Our family cookbook",
        theme_color: "#A4471F",
        background_color: "#FBF6EC",
        display: "standalone",
        // Manifest URLs are not rewritten by Vite's base, so they carry the
        // prefix themselves.
        scope: BASE,
        start_url: `${BASE}book`,
        icons: [
          { src: `${BASE}icon-192.png`, sizes: "192x192", type: "image/png", purpose: "any" },
          { src: `${BASE}icon-512.png`, sizes: "512x512", type: "image/png", purpose: "any" },
          { src: `${BASE}icon-maskable-512.png`, sizes: "512x512", type: "image/png", purpose: "maskable" },
        ],
        // Puts the installed app in Android's Share menu: PDFs, photos and links go to the Import
        // screen. The service worker catches the POST (public/share-target.js).
        share_target: {
          action: `${BASE}share-target`,
          method: "POST",
          enctype: "multipart/form-data",
          params: {
            title: "title",
            text: "text",
            url: "url",
            files: [{ name: "files", accept: ["application/pdf", ".pdf", "image/*", "image/jpeg", "image/png", "image/heic", "image/webp"] }],
          },
        },
      },
      workbox: {
        navigateFallback: `${BASE}index.html`,
        // The share-target POST is caught by our own listener, before Workbox's routes.
        importScripts: [`${BASE}share-target.js`, `${BASE}timer-push.js`],
        globPatterns: ["**/*.{js,css,html,svg,png,woff2}"],
        navigateFallbackDenylist: [/\/share-target$/],
      },
    }),
    githubPagesSpaFallback(),
  ],
});
