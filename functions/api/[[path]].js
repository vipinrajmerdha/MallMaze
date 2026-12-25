// Cloudflare Pages Function: Same-origin edge proxy for /api/* -> backend API origin.
// Preserves cookies, Authorization headers, method, and body with zero CORS issues.
// Set API_ORIGIN in Cloudflare Pages -> Settings -> Environment Variables when moving to GCP Cloud Run.
export async function onRequest(context) {
  const { request, env } = context;
  const origin = String(env.API_ORIGIN || "https://mallmaze-h0nr.onrender.com").replace(/\/+$/, "");
  const incomingUrl = new URL(request.url);
  const targetUrl = `${origin}${incomingUrl.pathname}${incomingUrl.search}`;

  const headers = new Headers(request.headers);
  headers.set("X-Forwarded-Host", incomingUrl.host);
  headers.set("X-Forwarded-Proto", incomingUrl.protocol.replace(":", ""));
  headers.delete("host");

  const init = {
    method: request.method,
    headers,
    redirect: "manual"
  };

  if (!["GET", "HEAD"].includes(request.method.toUpperCase())) {
    init.body = request.body;
  }

  const upstream = await fetch(targetUrl, init);
  const resHeaders = new Headers(upstream.headers);
  resHeaders.set("X-MallMaze-Edge", "cloudflare-pages");

  return new Response(upstream.body, {
    status: upstream.status,
    statusText: upstream.statusText,
    headers: resHeaders
  });
}
