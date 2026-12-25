// Cloudflare Pages Function: Serve store.html directly at /store/<slug> with HTTP 200
// (avoids Cloudflare Pages' default 308 redirect from /store/* -> /store when store.html exists).
export async function onRequest(context) {
  const { request, env } = context;
  const assetUrl = new URL("/store.html", request.url);
  const res = await env.ASSETS.fetch(new Request(assetUrl.toString(), { method: "GET" }));
  const headers = new Headers(res.headers);
  headers.set("Cache-Control", "public, max-age=0, must-revalidate");
  headers.set("X-MallMaze-Edge", "cloudflare-pages-store");
  return new Response(res.body, { status: 200, headers });
}
