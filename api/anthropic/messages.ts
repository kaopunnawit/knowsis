import { relay } from '../_proxy.js';

/** Claude's Messages API for Knowsis's Claude, where the AI SDK's baseURL is /api/anthropic. */
export async function POST(request: Request): Promise<Response> {
  const parsed = (await request.json().catch(() => null)) as Record<string, unknown> | null;
  // A fallback or a tool can name a second model that Anthropic runs and bills, and these fields reach past the models
  // Knowsis's Claude allows (MCP servers, containers, faster or priority service); none of them is sent by the Studio.
  const second = [parsed?.fallbacks, parsed?.tools].flat().some((x) => typeof x === 'object' && x !== null && 'model' in x);
  const beyond = ['mcp_servers', 'container', 'speed', 'service_tier'].some((key) => parsed && key in parsed);
  const model = typeof parsed?.model === 'string' && !second && !beyond ? parsed.model : undefined;
  // The parsed body goes on, not the raw text, so Anthropic reads the model the allowlist checked.
  return relay(request, { model, body: JSON.stringify(parsed) });
}
