import path from 'node:path';
import { fileURLToPath } from 'node:url';
import express from 'express';
import helmet from 'helmet';
import { apiRouter } from './routes/api-routes.js';
import { config } from './config.js';
import { errorMiddleware } from './errors.js';
import { requestContext } from './middleware/request-context.js';

const here = path.dirname(fileURLToPath(import.meta.url));
const frontendDist = path.resolve(here, '..', '..', 'prototype', 'dist');
const backendPublic = path.resolve(here, '..', 'public');

export function createApp() {
  const app = express();
  app.disable('x-powered-by');
  app.use(helmet({ contentSecurityPolicy: false }));
  app.use(express.json({ limit: '128kb', strict: true }));
  app.use(requestContext);
  app.use('/api', apiRouter);
  if (config.env !== 'production') app.use('/admin', express.static(backendPublic, { index: 'admin.html', maxAge: 0 }));
  app.use(express.static(frontendDist, { index: false, maxAge: 0 }));
  app.get('*path', (_request, response, next) => {
    response.sendFile(path.join(frontendDist, 'index.html'), (error) => error ? next(error) : undefined);
  });
  app.use(errorMiddleware);
  return app;
}
