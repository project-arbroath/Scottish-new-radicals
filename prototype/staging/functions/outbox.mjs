import runtime from '../runtime.cjs';

export const config = { schedule: '* * * * *' };
let service;

export default async function outbox(_request, context) {
  try {
    const origin = runtime.stagingOrigin(process.env, context);
    service ??= runtime.createStagingRuntime(process.env, origin);
    await service.retryQueued();
    return new Response(null, { status: 204 });
  } catch {
    return new Response(null, { status: 503 });
  }
}
