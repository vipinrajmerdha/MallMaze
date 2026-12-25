// Cloudflare Pages Function: Serve scan.html directly at /scan/store/<id> with HTTP 200.
export async function onRequest(context) {
  const { request, env } = context;
  const assetUrl = new URL("/scan.html", request.url);
  const res = await env.ASSETS.fetch(new Request(assetUrl.toString(), { method: "GET" }));
  const headers = new Headers(res.headers);
  headers.set("Cache-Control", "public, max-age=0, must-revalidate");
  headers.set("X-MallMaze-Edge", "cloudflare-pages-scan");
  return new Response(res.body, { status: 200, headers });
}
