import { STEPS, clientIp, countryOf, deviceOf, isBot, recordSeconds, recordView, saDay, sourceOf, visitorCode } from "@/lib/stats";

export const runtime = "nodejs";

/**
 * Page-view counter for the site's own statistics (see src/lib/stats.ts).
 * Two calls per page: "view" when it opens, "time" with the seconds it was on screen when the
 * visitor leaves or switches away; "mark" for a step reached. Always answers 204, so a failure
 * never shows on the page.
 */
const ID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const OWN = /(^|\.)sca-za\.(co\.za|com)$|netlify\.app$|^localhost$|^127\.0\.0\.1$/;
const done = () => new Response(null, { status: 204 });

export async function POST(request: Request) {
  try {
    const ua = request.headers.get("user-agent") ?? "";
    if (isBot(ua)) return done();
    const b = (await request.json().catch(() => null)) as { t?: string; id?: string; path?: string; ref?: string; utm?: string; s?: number } | null;
    if (!b || typeof b.id !== "string" || !ID.test(b.id)) return done();

    if (b.t === "time") {
      const s = Math.round(Number(b.s));
      if (Number.isFinite(s) && s > 0) await recordSeconds(b.id.toLowerCase(), Math.min(s, 1800));
      return done();
    }

    // A step reached (see STEPS): only the known names are stored.
    const isMark = b.t === "mark" && typeof b.path === "string" && Object.hasOwn(STEPS, "~" + b.path);
    if (!isMark && (b.t !== "view" || typeof b.path !== "string")) return done();
    const p = isMark ? "~" + b.path : (b.path ?? "").split("?")[0].slice(0, 200) || "/";
    if (!isMark && (!p.startsWith("/") || /^\/(admin|api|_next|og|site-info|book\/cancel)(\/|$)/.test(p))) return done();

    let refHost: string | null = null;
    try { refHost = b.ref ? new URL(b.ref).hostname.toLowerCase() : null; } catch { refHost = null; }
    const own = new URL(request.url).hostname.replace(/^www\./, "");
    if (refHost && (refHost.replace(/^www\./, "") === own || OWN.test(refHost))) refHost = null; // moving between our own pages

    const now = new Date();
    await recordView({
      id: b.id.toLowerCase(), at: now.toISOString(), path: p,
      source: sourceOf(refHost, typeof b.utm === "string" ? b.utm.slice(0, 60) : null),
      ref_host: refHost, device: deviceOf(ua), country: countryOf(request),
      visitor: visitorCode(clientIp(request), ua, saDay(now)), seconds: 0,
    });
  } catch (err) {
    console.error("stats:", String(err).slice(0, 200));
  }
  return done();
}
