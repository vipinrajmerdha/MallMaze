// Cloudflare Pages Function: Edge-cached proxy for legacy /uploads/* until R2 is enabled.
export async function onRequest(context) {
  const { request, env } = context;
  const origin = String(env.API_ORIGIN || "https://mallmaze-h0nr.onrender.com").replace(/\/+$/, "");
  const incomingUrl = new URL(request.url);
  const targetUrl = `${origin}${incomingUrl.pathname}${incomingUrl.search}`;

  const upstream = await fetch(targetUrl, {
    method: request.method,
    redirect: "follow"
  });

  const resHeaders = new Headers(upstream.headers);
  if (upstream.ok) {
    resHeaders.set("Cache-Control", "public, max-age=86400, stale-while-revalidate=604800");
  }
  resHeaders.set("X-MallMaze-Edge", "cloudflare-pages-uploads");

  return new Response(upstream.body, {
    status: upstream.status,
    statusText: upstream.statusText,
    headers: resHeaders
  });
}
