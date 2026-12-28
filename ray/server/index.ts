import './load-env.ts';
import express from 'express';
import { createServer as createHttpServer } from 'node:http';
import { resolve } from 'node:path';
import { createApp } from './app.ts';
const { app, db, closeProviders } = createApp(process.env.OMNIS_DATABASE_PATH || 'data/omnis.sqlite');
const dev = process.argv.includes('--dev');
const server = createHttpServer(app);
let vite: Awaited<ReturnType<typeof import('vite')['createServer']>> | undefined;
if (dev) { const { createServer } = await import('vite'); vite = await createServer({ server: { middlewareMode: true,hmr:{server} }, appType: 'spa' }); app.use(vite.middlewares); }
else { app.use(express.static(resolve('dist'))); app.get('/{*path}', (_req, res) => res.sendFile(resolve('dist/index.html'))); }
app.use((error: unknown, _req: express.Request, res: express.Response, next: express.NextFunction) => {
  if (res.headersSent) return void next(error);
  const badAddress = error instanceof URIError;
  res.status(badAddress ? 400 : 500).type('text').send(badAddress ? 'This address is not valid.' : 'Ray could not open this page. If it was never built, run "npm run setup" first.');
});
const port = Number(process.env.PORT || 4173);
server.listen(port, '127.0.0.1', () => console.log(`OMNIS ready: http://127.0.0.1:${port}`));
async function shutdown() { server.close(); closeProviders(); await vite?.close(); db.close(); process.exit(0); }
process.on('SIGINT', shutdown); process.on('SIGTERM', shutdown);
