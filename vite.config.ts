import { defineConfig } from 'vite';
import preact from '@preact/preset-vite';
import fs from 'node:fs';
import path from 'node:path';
import { handleCmsRequest } from './server/cms.mjs';

const ENGINE_FILES = [
  'stockfish-19-lite-single.js',
  'stockfish-19-lite-single.wasm',
  'stockfish-19-lite.js',
  'stockfish-19-lite.wasm',
];

/** Copies the Stockfish lite builds into public/engine so they are served as static worker files. */
function stockfishAssets() {
  return {
    name: 'kilnmate-stockfish-assets',
    buildStart() {
      const src = path.resolve('node_modules/stockfish/bin');
      const dest = path.resolve('public/engine');
      fs.mkdirSync(dest, { recursive: true });
      for (const f of ENGINE_FILES) {
        const from = path.join(src, f);
        const to = path.join(dest, f);
        if (!fs.existsSync(to) || fs.statSync(to).size !== fs.statSync(from).size) fs.copyFileSync(from, to);
      }
    },
  };
}

/** Local Headless CMS REST API (dev + preview). Production reads CMS collections from Supabase. */
function kilnCmsPlugin() {
  const mw = async (req: any, res: any, next: () => void) => {
    if (await handleCmsRequest(req, res)) return;
    next();
  };
  return {
    name: 'kiln-headless-cms',
    configureServer(server: any) {
      server.middlewares.use((_req: any, res: any, next: () => void) => {
        // Cross-origin isolation enables the multi-threaded Stockfish build in dev too.
        res.setHeader('Cross-Origin-Opener-Policy', 'same-origin');
        res.setHeader('Cross-Origin-Embedder-Policy', 'credentialless');
        next();
      });
      server.middlewares.use(mw);
    },
    configurePreviewServer(server: any) {
      server.middlewares.use(mw);
    },
  };
}

export default defineConfig({
  plugins: [preact(), stockfishAssets(), kilnCmsPlugin()],
  build: {
    target: 'es2022',
    chunkSizeWarningLimit: 900,
    rollupOptions: {
      output: {
        manualChunks(id) {
          if (id.includes('node_modules/three')) return 'three';
          if (id.includes('node_modules/@supabase')) return 'supabase';
          if (id.includes('node_modules/@rive-app') || id.includes('node_modules/lottie-web')) return 'motion';
          return undefined;
        },
      },
    },
  },
  worker: { format: 'es' },
  test: {
    environment: 'node',
    include: ['tests/**/*.test.ts', 'tests/**/*.test.mjs'],
  },
} as any);
