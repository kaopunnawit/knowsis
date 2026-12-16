/** Whether this site runs every Role on Claude through Knowsis's key. The Studio asks first (apps/web/src/hosted.ts). */
export function GET(): Response {
  return process.env.ANTHROPIC_API_KEY
    ? Response.json({ provider: 'anthropic' })
    : Response.json({ error: 'Knowsis’s Claude is not set up on this site yet.' }, { status: 503 });
}
