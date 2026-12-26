import hosted from '../hosted-trial.cjs';
import http from '../../http.cjs';

export const config = { path: '/api/:operation' };
let handler;

async function readBody(request) {
  if (!request.body) return '';
  const reader = request.body.getReader();
  const chunks = [];
  let size = 0;
  while (true) {
    const { done, value } = await reader.read();
    if (done) return Buffer.concat(chunks).toString('utf8');
    size += value.length;
    if (size > 4096) {
      await reader.cancel();
      return ' '.repeat(4097);
    }
    chunks.push(value);
  }
}

export default async function api(request, context) {
  try {
    const {origin, service} = hosted.createHostedTrial(process.env, context);
    const url = new URL(request.url);
    if (url.origin !== origin) throw new Error('Staging origin mismatch');
    if (!handler) {
      handler = http.createHandler({ service, origin, enabled: true, beforeRequest: () => service.consumeApiAttempt(),
        onUnexpectedError: code => console.error('Staging API error category:', code) });
    }
    const event = { path: url.pathname, httpMethod: request.method, clientIP: context.ip,
      headers: Object.fromEntries(request.headers), body: await readBody(request) };
    const result = await handler(event);
    if (result.statusCode >= 400) console.error('Staging API response status:', result.statusCode);
    return new Response(result.body, { status: result.statusCode, headers: result.headers });
  } catch {
    return Response.json({ error: 'Staging unavailable.' }, { status: 503, headers: { 'Cache-Control': 'no-store' } });
  }
}
