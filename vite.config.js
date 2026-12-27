import { Readable } from 'node:stream';
import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';
import worker from './worker/src/index.js';

/**
 * 로컬에서 `npm run dev` 하나만 실행해도
 * Cloudflare Worker 코드(worker/src/index.js)의 /api/post, /api/proxy를
 * Node.js 네이티브 fetch로 바로 처리해 주는 Vite 개발용 플러그인입니다.
 * (Windows에서 miniflare/workerd의 TLS HandshakeFailure 문제도 우회합니다.)
 */
function localWorkerApiPlugin() {
  return {
    name: 'local-worker-api',
    configureServer(server) {
      server.middlewares.use(async (req, res, next) => {
        if (!req.url?.startsWith('/api/')) {
          return next();
        }

        try {
          const fullUrl = `http://${req.headers.host || 'localhost:5173'}${req.url}`;
          const webReq = new Request(fullUrl, {
            method: req.method,
            headers: Object.entries(req.headers).reduce((acc, [k, v]) => {
              if (typeof v === 'string') acc[k] = v;
              else if (Array.isArray(v)) acc[k] = v.join(', ');
              return acc;
            }, {}),
          });

          const webRes = await worker.fetch(webReq, { ALLOWED_ORIGINS: '*' });
          res.statusCode = webRes.status;
          webRes.headers.forEach((value, key) => {
            res.setHeader(key, value);
          });

          if (!webRes.body) {
            res.end();
            return;
          }

          Readable.fromWeb(webRes.body).pipe(res);
        } catch (err) {
          res.statusCode = 502;
          res.setHeader('Content-Type', 'application/json; charset=utf-8');
          res.end(JSON.stringify({ detail: err.message || '로컬 프록시 오류' }));
        }
      });
    },
  };
}

export default defineConfig({
  base: './',
  plugins: [react(), localWorkerApiPlugin()],
  optimizeDeps: {
    exclude: ['@ffmpeg/ffmpeg', '@ffmpeg/util'],
  },
});
