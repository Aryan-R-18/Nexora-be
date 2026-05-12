import type { IncomingMessage, ServerResponse } from 'http';
import { buildApp } from '../src/app';

export default async function handler(req: IncomingMessage, res: ServerResponse) {
  const app = await buildApp();

  await app.inject({
    method: (req.method ?? 'GET') as any,
    url: req.url ?? '/',
    headers: req.headers as Record<string, string>,
    payload: await readBody(req),
  }).then((response) => {
    res.statusCode = response.statusCode;

    const skip = new Set(['transfer-encoding', 'connection']);
    Object.entries(response.headers).forEach(([key, value]) => {
      if (!skip.has(key.toLowerCase()) && value !== undefined) {
        res.setHeader(key, value as string | string[]);
      }
    });

    res.end(response.body);
  });
}

function readBody(req: IncomingMessage): Promise<string | undefined> {
  return new Promise((resolve) => {
    const chunks: Buffer[] = [];
    req.on('data', (chunk) => chunks.push(chunk));
    req.on('end', () => {
      const body = Buffer.concat(chunks).toString();
      resolve(body || undefined);
    });
    req.on('error', () => resolve(undefined));
  });
}
