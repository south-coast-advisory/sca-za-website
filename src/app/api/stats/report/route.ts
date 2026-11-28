import { createHmac, timingSafeEqual } from "node:crypto";
import { sendRaw } from "@/lib/notify";
import { buildReport, pruneOld, saDay, statsSecret } from "@/lib/stats";
import { statsEmail } from "@/lib/stats-email";

/** Neil (who reads the CPE, SCA Properties and Cabana Mio stats here too) and Ignatius (28 Nov 2026). */
const DEFAULT_TO = ["neil@sca-za.com", "ignatius@crmsolutions.app"];

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/**
 * The stats email, Mondays and Thursdays at 09:00: the days since the last one. Monday covers
 * Thursday to Sunday (4 days), Thursday covers Monday to Wednesday (3 days), so every day is in
 * exactly one email. Called by netlify/functions/stats-report.mts with the x-stats-key header,
 * a signature made with STATS_KEY (or the existing DOWNLOAD_SECRET).
 *
 * Recipients: STATS_REPORT_TO (comma-separated) if set in Netlify, else DEFAULT_TO.
 */
const reportKey = (secret: string) => createHmac("sha256", secret).update("stats-report").digest("base64url");

export async function GET(request: Request) {
  const secret = statsSecret();
  const got = Buffer.from(request.headers.get("x-stats-key") ?? ""), want = Buffer.from(secret ? reportKey(secret) : "");
  if (!secret || got.length !== want.length || !timingSafeEqual(got, want)) return Response.json({ ok: false }, { status: 404 });

  const yesterday = saDay(new Date(Date.now() - 864e5));
  const monday = new Date(`${saDay(new Date())}T12:00:00+02:00`).getUTCDay() === 1;
  const report = await buildReport(monday ? 4 : 3, yesterday);
  const email = statsEmail(report);
  const to = (process.env.STATS_REPORT_TO ?? "").split(",").map(x => x.trim()).filter(Boolean);
  let sent = true;
  for (const addr of to.length ? to : DEFAULT_TO) sent = (await sendRaw({ to: addr, ...email })) && sent;
  await pruneOld().catch(err => console.error("stats prune:", String(err).slice(0, 200)));
  return Response.json({ ok: sent, visitors: report.visitors, views: report.views, from: report.from, to: report.to });
}
