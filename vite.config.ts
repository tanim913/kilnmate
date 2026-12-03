import { defineConfig } from 'vite';
import { handleCmsRequest } from './server/cms.mjs';

function kilnCmsPlugin() {
  return {
    name: 'kiln-headless-cms',
    configureServer(server) {
      server.middlewares.use(async (req, res, next) => {
        if (await handleCmsRequest(req, res)) return;
        next();
      });
    },
    configurePreviewServer(server) {
      server.middlewares.use(async (req, res, next) => {
        if (await handleCmsRequest(req, res)) return;
        next();
      });
    },
  };
}

export default defineConfig({
  plugins: [kilnCmsPlugin()],
  build: {
    target: 'es2022',
  },
});
