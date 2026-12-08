import { isIP } from 'node:net';

export function json(res, status, data) {
  res.writeHead(status, { 'Content-Type': 'application/json', 'Cache-Control': 'no-store' });
  res.end(JSON.stringify(data));
}

export async function body(req) {
  if (!req.headers['content-type']?.startsWith('application/json')) return null;
  let size = 0;
  const chunks = [];
  for await (const chunk of req) {
    size += chunk.length;
    if (size > 16384) return null;
    chunks.push(chunk);
  }
  try { return JSON.parse(Buffer.concat(chunks)); } catch { return null; }
}


export function clientAddress(req, env = process.env) {
  if (env.RENDER === 'true') {
    const forwarded = req.headers['cf-connecting-ip'];
    if (typeof forwarded === 'string' && isIP(forwarded.trim())) return forwarded.trim();
  }
  return req.socket.remoteAddress || 'unknown';
}
