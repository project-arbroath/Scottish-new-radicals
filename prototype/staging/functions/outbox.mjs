import hosted from '../hosted-trial.cjs';
// No schedule: POST requires the separate worker token and shared budget.
export const config={path:'/internal/synthetic-worker'};
export default async function outbox(request,context) {
 try {
  const {origin,worker}=hosted.createHostedTrial(process.env,context);
  if(new URL(request.url).origin!==origin)throw Error('Trial origin mismatch');
  return await worker(request);
 } catch {return new Response(null,{status:503,headers:{'Cache-Control':'no-store'}});}
}
