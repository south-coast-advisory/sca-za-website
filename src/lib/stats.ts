import { createHash } from "node:crypto";
import { appendFile, mkdir, readFile } from "node:fs/promises";
import path from "node:path";
import { getServiceClient, supabaseConfigured } from "@/lib/supabase";

/**
 * Website statistics, counted by the site itself (ported from Cabana Mio / CPE / SCA Properties,
 * 28 Nov 2026): no cookies, nothing sent to a third party.
 *
 * One row per page view: when, which page, where the visit came from, phone or computer,
 * country, and how long the page was on screen. No IP address is stored. "visitor" is a
 * scrambled code made from the IP address, the browser and the date with a secret; it changes
 * every day and cannot be turned back into an IP address. It only lets us say "12 people"
 * rather than "40 pages".
 *
 * Store: the site_events table in SCA-ZA's Supabase (supabase/migrations/20261128_site_events.sql)
 * when Supabase is configured; otherwise (localhost) .data/site-events.jsonl, so testing never
 * adds to the real figures.
 */

export type StatEvent = { id: string; at: string; path: string; source: string; ref_host: string | null; device: string; country: string | null; visitor: string; seconds: number };

const FILE = path.join(process.cwd(), ".data", "site-events.jsonl");
const usingSupabase = () => supabaseConfigured();
const db = () => getServiceClient()!;

/** Secret used for the visitor code and the report key: STATS_KEY if set, else the site's existing DOWNLOAD_SECRET. */
export const statsSecret = () => process.env.STATS_KEY || process.env.DOWNLOAD_SECRET || "";

/** South African date (UTC+2, no daylight saving) as YYYY-MM-DD. */
export const saDay = (iso: string | Date) => new Date(new Date(iso).getTime() + 2 * 36e5).toISOString().slice(0, 10);

// ── Counting rules ───────────────────────────────────────────────────
const BOT = /bot|crawl|spider|slurp|headless|lighthouse|pagespeed|preview|facebookexternalhit|whatsapp|monitor|uptime|curl|wget|python|axios|node-fetch|go-http|java\//i;
export const isBot = (ua: string) => !ua || BOT.test(ua);

export function deviceOf(ua: string): string {
  if (/iPad|Tablet|Android(?!.*Mobile)/i.test(ua)) return "Tablet";
  if (/Mobi|iPhone|Android/i.test(ua)) return "Phone";
  return "Computer";
}

const SOURCES: [RegExp, string][] = [
  [/(^|\.)google\./, "Google search"],
  [/(^|\.)bing\.com$/, "Bing search"],
  [/duckduckgo|yahoo\.|ecosia|brave\.com/, "Other search engine"],
  [/chatgpt\.com|openai\.com|perplexity|copilot|gemini\.google|claude\.ai/, "AI assistant (ChatGPT etc.)"],
  [/whatsapp|wa\.me/, "WhatsApp"],
  [/facebook|fb\.com|fb\.me|messenger/, "Facebook"],
  [/instagram/, "Instagram"],
  [/linkedin|lnkd\.in/, "LinkedIn"],
  [/tiktok/, "TikTok"],
  [/(^|\.)t\.co$|twitter|x\.com/, "X (Twitter)"],
  [/mail\.|outlook|gmail/, "Email"],
  [/sca-properties/, "SCA Properties website"],
  [/cabanamio/, "Cabana Mio website"],
  [/coastalpreferredescapes|cpe-za\.co\.za/, "CPE website"],
  [/xero\.com/, "Xero (advisor directory)"],
];

/** Where a visit came from, in words the office understands. */
export function sourceOf(refHost: string | null, utm: string | null): string {
  const u = (utm ?? "").toLowerCase();
  if (u) {
    if (u.includes("whatsapp")) return "WhatsApp";
    if (u.includes("facebook") || u === "fb") return "Facebook";
    if (u.includes("instagram")) return "Instagram";
    if (u.includes("linkedin")) return "LinkedIn";
    if (u.includes("mail") || u.includes("newsletter")) return "Email";
    if (u.includes("google")) return "Google search";
    if (u.includes("flyer") || u.includes("qr") || u.includes("brochure")) return "Flyer or QR code";
    if (u.includes("xero")) return "Xero (advisor directory)";
    if (u.includes("gbp") || u.includes("business")) return "Google Business Profile";
  }
  const h = (refHost ?? "").toLowerCase();
  if (!h) return "Direct or shared link";
  for (const [re, name] of SOURCES) if (re.test(h)) return name;
  return `Other website (${h.replace(/^www\./, "")})`;
}

/** The daily scrambled visitor code. Raw IP and browser are never stored. */
export function visitorCode(ip: string | null, ua: string, day: string): string {
  const salt = statsSecret() || "local-development-only";
  return createHash("sha256").update(`${salt}|${day}|${ip ?? "?"}|${ua}`).digest("base64url").slice(0, 16);
}

export const clientIp = (req: Request) =>
  req.headers.get("x-nf-client-connection-ip") ?? req.headers.get("x-forwarded-for")?.split(",")[0].trim() ?? null;

/** Netlify passes the visitor's country in x-nf-geo (base64 JSON). */
export function countryOf(req: Request): string | null {
  const geo = req.headers.get("x-nf-geo");
  if (geo) {
    try {
      const code = JSON.parse(Buffer.from(geo, "base64").toString("utf8"))?.country?.code;
      if (typeof code === "string" && /^[A-Z]{2}$/.test(code)) return code;
    } catch { /* ignore */ }
  }
  const c = req.headers.get("x-country");
  return c && /^[A-Z]{2}$/i.test(c) ? c.toUpperCase() : null;
}

// ── Writing ──────────────────────────────────────────────────────────
export async function recordView(e: StatEvent) {
  if (usingSupabase()) {
    const r = await db().from("site_events").upsert(e, { onConflict: "id", ignoreDuplicates: true });
    if (r.error) throw new Error(r.error.message);
    return;
  }
  await mkdir(path.dirname(FILE), { recursive: true });
  await appendFile(FILE, `${JSON.stringify({ t: "view", ...e })}\n`, "utf8");
}

/** Time on page only ever grows; the page sends its running total. */
export async function recordSeconds(id: string, seconds: number) {
  if (usingSupabase()) {
    const r = await db().from("site_events").update({ seconds }).eq("id", id).lt("seconds", seconds);
    if (r.error) throw new Error(r.error.message);
    return;
  }
  await mkdir(path.dirname(FILE), { recursive: true });
  await appendFile(FILE, `${JSON.stringify({ t: "time", id, seconds })}\n`, "utf8");
}

// ── Reading ──────────────────────────────────────────────────────────
async function eventsBetween(from: Date, to: Date): Promise<StatEvent[]> {
  if (usingSupabase()) {
    const out: StatEvent[] = [];
    for (let offset = 0; offset < 200_000; offset += 1000) {
      const r = await db().from("site_events").select("id,at,path,source,ref_host,device,country,visitor,seconds")
        .gte("at", from.toISOString()).lt("at", to.toISOString()).order("at").range(offset, offset + 999);
      if (r.error) throw new Error(r.error.message);
      out.push(...(r.data as StatEvent[]));
      if (r.data.length < 1000) break;
    }
    return out;
  }
  let text = "";
  try { text = await readFile(FILE, "utf8"); } catch { return []; }
  const views = new Map<string, StatEvent>();
  for (const line of text.split("\n")) {
    if (!line.trim()) continue;
    try {
      const r = JSON.parse(line);
      if (r.t === "view") { const { t: _t, ...e } = r; void _t; views.set(e.id, e as StatEvent); }
      else if (r.t === "time" && views.has(r.id)) { const v = views.get(r.id)!; v.seconds = Math.max(v.seconds, r.seconds); }
    } catch { /* skip a torn line */ }
  }
  return [...views.values()].filter(e => e.at >= from.toISOString() && e.at < to.toISOString());
}

/** Rows created in the period from one table; an unreachable or missing table counts as none. */
async function createdIn(table: string, cols: string, from: Date, to: Date): Promise<Record<string, unknown>[]> {
  if (!usingSupabase()) return [];
  const r = await db().from(table).select(cols).gte("created_at", from.toISOString()).lt("created_at", to.toISOString()).limit(1000);
  if (r.error) { console.error(`stats ${table}:`, r.error.message.slice(0, 120)); return []; }
  return (r.data ?? []) as unknown as Record<string, unknown>[];
}

/** What came in through the site: enquiries, booked consultations, guide downloads and reviews. */
async function cameIn(from: Date, to: Date) {
  const [leads, bookings, downloads, reviews] = await Promise.all([
    createdIn("leads", "id", from, to),
    createdIn("consultation_bookings", "id,status", from, to),
    createdIn("downloads", "id,document_title", from, to),
    createdIn("testimonials", "id", from, to),
  ]);
  const labels = [
    ...leads.map(() => "Enquiries (contact form)"),
    ...bookings.map(b => b.status === "cancelled" ? "Consultations booked (later cancelled)" : "Consultations booked"),
    ...downloads.map(() => "Free guides downloaded (name and email left)"),
    ...reviews.map(() => "Client reviews written"),
  ];
  const enquiries = leads.length + bookings.filter(b => b.status !== "cancelled").length;
  return { rows: tally(labels), total: labels.length, enquiries, bookings: bookings.length };
}

// ── The report ───────────────────────────────────────────────────────
export type Row = { label: string; count: number; extra?: string };
export type Report = {
  from: string; to: string; days: number;
  visitors: number; views: number; avgVisitSeconds: number; avgPageSeconds: number; pagesPerVisit: number;
  came: Row[]; cameTotal: number; enquiries: number; bookings: number;
  pages: Row[]; sources: Row[]; devices: Row[]; countries: Row[];
  /** How far visitors got: each step counted once per visit, with the share of all visits. */
  steps: Row[];
  daily: { day: string; visitors: number; views: number }[];
  /** Same days a week earlier when days < 7, else the period before. */
  previous: { visitors: number; views: number; came: number; label: string };
};

/** Readable names for the main pages; everything else shows its address. */
const PAGE_LABEL: Record<string, string> = {
  "/": "Home", "/xero": "Xero partner", "/xero/pricing": "Xero pricing", "/services": "Services",
  "/services/accounting-bookkeeping": "Bookkeeping & accounting", "/services/tax": "Tax practitioner",
  "/services/payroll": "Payroll", "/services/company-secretarial": "CIPC & secretarial",
  "/services/advisory-cfo": "Virtual CFO & advisory", "/services/business-valuations": "Business valuations",
  "/services/hr": "HR support", "/services/property-management": "Body corporate management",
  "/pricing": "What it costs", "/book": "Book a consultation", "/contact": "Contact", "/about": "About",
  "/faq": "FAQ", "/glossary": "Glossary", "/resources": "Resources", "/resources/library": "Free guides",
  "/resources/sars-deadlines": "SARS deadlines", "/resources/ai": "AI tutorials", "/review": "Write a review",
  "/privacy": "Privacy notice", "/terms": "Terms of use",
};
export const pageLabel = (p: string) =>
  PAGE_LABEL[p] ?? PAGE_LABEL[p.replace(/\/$/, "")] ?? (/^\/resources\/library\/[^/]+\/thanks\/?$/.test(p) ? "Guide downloaded (thank-you page)" : p);

/** Steps a visitor can reach, stored as rows whose path starts with "~" (no extra table needed).
 *  They are not page views: kept out of the visitor, page and time figures. */
export const STEPS: Record<string, string> = {
  "~pricing": "Looked at what it costs (pricing pages)",
  "~book": "Clicked through to book a consultation",
  "~call": "Tapped the phone, WhatsApp or email link",
  "~guide": "Downloaded a free guide",
};
const isStep = (e: StatEvent) => e.path.startsWith("~");

const countryName = (code: string) => { try { return new Intl.DisplayNames(["en-ZA"], { type: "region" }).of(code) ?? code; } catch { return code; } };

const tally = (items: string[]): Row[] => {
  const m = new Map<string, number>();
  for (const i of items) m.set(i, (m.get(i) ?? 0) + 1);
  return [...m.entries()].map(([label, count]) => ({ label, count })).sort((a, b) => b.count - a.count);
};

const saMidnight = (day: string) => new Date(`${day}T00:00:00+02:00`);
const addDays = (day: string, n: number) => saDay(new Date(saMidnight(day).getTime() + n * 864e5 + 36e5));

/** Figures for `days` whole SA days ending with `lastDay` (default: today, so far). */
export async function buildReport(days: number, lastDay = saDay(new Date())): Promise<Report> {
  const firstDay = addDays(lastDay, -(days - 1));
  const from = saMidnight(firstDay);
  const to = saMidnight(addDays(lastDay, 1));
  const back = (days < 7 ? 7 : days) * 864e5;
  const prevFrom = new Date(from.getTime() - back), prevTo = new Date(to.getTime() - back);

  const [all, prevAll, came, prevCame] = await Promise.all([eventsBetween(from, to), eventsBetween(prevFrom, prevTo), cameIn(from, to), cameIn(prevFrom, prevTo)]);
  const events = all.filter(e => !isStep(e)), prevEvents = prevAll.filter(e => !isStep(e));
  const marks = all.filter(isStep);

  // A visit = one visitor on one day.
  const visits = new Map<string, StatEvent[]>();
  for (const e of events) { const k = `${saDay(e.at)}|${e.visitor}`; if (!visits.has(k)) visits.set(k, []); visits.get(k)!.push(e); }
  const visitList = [...visits.values()];
  const timed = events.filter(e => e.seconds > 0);

  const byPage = new Map<string, StatEvent[]>();
  for (const e of events) { const k = pageLabel(e.path); if (!byPage.has(k)) byPage.set(k, []); byPage.get(k)!.push(e); }
  const pages: Row[] = [...byPage.entries()].map(([label, list]) => {
    const t = list.filter(e => e.seconds > 0);
    return { label, count: list.length, extra: formatSeconds(t.length ? Math.round(t.reduce((s, e) => s + e.seconds, 0) / t.length) : 0) };
  }).sort((a, b) => b.count - a.count);

  const steps: Row[] = Object.entries(STEPS).map(([p, label]) => {
    const n = new Set(marks.filter(m => m.path === p).map(m => `${saDay(m.at)}|${m.visitor}`)).size;
    return { label, count: n, extra: visitList.length ? `${Math.round((n / visitList.length) * 100)}% of visits` : "-" };
  });

  const daily: Report["daily"] = [];
  for (let d = firstDay; d <= lastDay; d = addDays(d, 1)) {
    const de = events.filter(e => saDay(e.at) === d);
    daily.push({ day: d, visitors: new Set(de.map(e => e.visitor)).size, views: de.length });
  }

  return {
    from: firstDay, to: lastDay, days,
    visitors: visitList.length, views: events.length,
    avgVisitSeconds: visitList.length ? Math.round(events.reduce((s, e) => s + e.seconds, 0) / visitList.length) : 0,
    avgPageSeconds: timed.length ? Math.round(timed.reduce((s, e) => s + e.seconds, 0) / timed.length) : 0,
    pagesPerVisit: visitList.length ? Math.round((events.length / visitList.length) * 10) / 10 : 0,
    came: came.rows, cameTotal: came.total, enquiries: came.enquiries, bookings: came.bookings,
    pages, steps,
    sources: tally(visitList.map(v => v[0].source)),
    devices: tally(visitList.map(v => v[0].device)),
    countries: tally(visitList.map(v => (v[0].country ? countryName(v[0].country) : "Unknown"))),
    daily,
    previous: {
      visitors: new Set(prevEvents.map(e => `${saDay(e.at)}|${e.visitor}`)).size, views: prevEvents.length, came: prevCame.total,
      label: days < 7 ? "the same days last week" : `the ${days} days before`,
    },
  };
}

export function formatSeconds(s: number): string {
  if (!s) return "-";
  if (s < 60) return `${s} s`;
  const m = Math.floor(s / 60), r = s % 60;
  return r ? `${m} min ${r} s` : `${m} min`;
}

export const formatDay = (day: string, opts: Intl.DateTimeFormatOptions = { weekday: "short", day: "numeric", month: "short" }) =>
  new Date(`${day}T12:00:00+02:00`).toLocaleDateString("en-ZA", { ...opts, timeZone: "Africa/Johannesburg" });

/** Rows older than 13 months are deleted (privacy notice promise). */
export async function pruneOld() {
  if (!usingSupabase()) return;
  await db().from("site_events").delete().lt("at", new Date(Date.now() - 396 * 864e5).toISOString());
}
