import { createHmac } from "node:crypto";

/**
 * Emails the website stats every Monday and Thursday at 09:00 SA time (as Cabana Mio, CPE and
 * SCA Properties). Monday's email covers Thursday to Sunday, Thursday's covers Monday to Wednesday.
 * The work is done by /api/stats/report; this only triggers it, with a key signed by STATS_KEY,
 * or the site's existing DOWNLOAD_SECRET when STATS_KEY is not set.
 */
export default async () => {
  const secret = process.env.STATS_KEY || process.env.DOWNLOAD_SECRET;
  if (!secret) {
    console.error("stats-report: neither STATS_KEY nor DOWNLOAD_SECRET is set");
    return new Response("no secret", { status: 500 });
  }
  const key = createHmac("sha256", secret).update("stats-report").digest("base64url");
  const base = process.env.SITE_URL ?? process.env.URL ?? "https://www.sca-za.co.za";
  const res = await fetch(`${base}/api/stats/report`, { headers: { "x-stats-key": key, "User-Agent": "sca-za-stats-report" } });
  const body = await res.text();
  console.log(`stats-report: ${res.status} ${body.slice(0, 300)}`);
  return new Response(body, { status: res.ok ? 200 : 502 });
};

// 07:00 UTC = 09:00 South African time, Mondays (1) and Thursdays (4).
export const config = { schedule: "0 7 * * 1,4" };
