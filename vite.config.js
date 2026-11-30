const { defineConfig } = require('vite');

module.exports = defineConfig({
  publicDir: false,
  build: {
    outDir: 'public/js',
    emptyOutDir: true,
    // A manifest mapping src/js/main-entry.js -> its hashed output filename
    // (read by server.js, which exposes it to every page as `bundleSrc`) —
    // see views/layouts/main.hbs's <script> tag. Hashing the filename
    // means the URL itself changes whenever the JS does, so browsers/CDNs
    // caching the old file by URL can never serve stale JS after a deploy.
    manifest: true,
    rollupOptions: {
      input: 'src/js/main-entry.js',
      output: {
        format: 'es',
        entryFileNames: 'bundle-[hash].js',
      },
    },
  },
});
