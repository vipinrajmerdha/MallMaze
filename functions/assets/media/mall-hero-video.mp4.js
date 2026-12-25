// Cloudflare Pages Function: Serves mall-hero-video.mp4 from backend origin until moved to R2
// (Cloudflare Pages enforces a 25 MiB per-file limit; mall-hero-video.mp4 is ~35.8 MB).
export async function onRequest(context) {
  const { request, env } = context;
  const origin = String(env.API_ORIGIN || "https://mallmaze-h0nr.onrender.com").replace(/\/+$/, "");
  const targetUrl = `${origin}/assets/media/mall-hero-video.mp4`;

  const headers = new Headers();
  const range = request.headers.get("range");
  if (range) headers.set("range", range);

  const upstream = await fetch(targetUrl, {
    method: request.method,
    headers,
    redirect: "follow"
  });

  const resHeaders = new Headers(upstream.headers);
  if (upstream.ok || upstream.status === 206) {
    resHeaders.set("Cache-Control", "public, max-age=86400, stale-while-revalidate=604800");
  }
  resHeaders.set("X-MallMaze-Edge", "cloudflare-pages-video");

  return new Response(upstream.body, {
    status: upstream.status,
    statusText: upstream.statusText,
    headers: resHeaders
  });
}
