/**
 * What Knowsis's Claude may spend Knowsis's key on: the Claude models that the Roles and fallbacks of Automatic on
 * Anthropic use. A test derives this list from packages/ai, so a model added there must be added here.
 */
export const HOSTED_MODELS = ['claude-sonnet-5-5', 'claude-haiku-5-5'] as const;

// The only browser headers Anthropic needs. The Origin, the cookie and the browser's placeholder key stay behind.
const PASSED = ['content-type', 'anthropic-version', 'anthropic-beta'];
const RETURNED = ['content-type', 'retry-after'];

const refuse = (status: number, message: string) => Response.json({ error: { message } }, { status });

/**
 * Sends a model request on as a new request with Knowsis's key, and streams the reply back. Anthropic asks a server that
 * passes on a browser's call to build a new request: a forwarded Origin marks it as a browser's.
 */
export async function relay(request: Request, upstream: { model: string | undefined; body: string }): Promise<Response> {
  const started = Date.now();
  const { model, body } = upstream;
  if (!model || !(HOSTED_MODELS as readonly string[]).includes(model)) return refuse(400, `Knowsis’s Claude does not run ${model ?? 'that model'}.`);
  const key = process.env.ANTHROPIC_API_KEY;
  if (!key) return refuse(503, 'Knowsis’s Claude is not set up on this site yet.');

  const headers = new Headers({ 'x-api-key': key });
  for (const name of PASSED) {
    const value = request.headers.get(name);
    if (value) headers.set(name, value);
  }
  const reply = await fetch('https://api.anthropic.com/v1/messages', { method: 'POST', headers, body }).catch(() => undefined);
  // Never the body: it holds the person's lecture.
  console.log(JSON.stringify({ model, status: reply?.status ?? 'unreachable', ms: Date.now() - started }));
  if (!reply) return refuse(502, 'Knowsis could not reach Anthropic. Try again in a minute.');
  const returned = new Headers();
  for (const name of RETURNED) {
    const value = reply.headers.get(name);
    if (value) returned.set(name, value);
  }
  return new Response(reply.body, { status: reply.status, headers: returned });
}
