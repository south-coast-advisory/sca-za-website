import { formatDay, formatSeconds, type Report, type Row } from "@/lib/stats";
import { site } from "@/lib/site";

/**
 * The stats email, every Monday and Thursday at 09:00 (as Cabana Mio, CPE and SCA Properties).
 * Email-safe HTML: inline styles and hex, the documented exception to the colour engine (email
 * clients ignore CSS variables). Values computed from SCA-ZA's block-1 inputs in globals.css:
 * brand hsl(230 52%) at 26% (#202b65 navy), 50% (#3d53c2 primary), 97% (#f3f5fb wash), 93% (#e4e7f6),
 * 84% (#c1c8eb line); accent hsl(354 94% 45%) = #df071c red, wash #fceeef.
 * Status colours: #1f7a46 up (better), #c62828 down (worse).
 */
const NAVY = "#202b65", BLUE = "#3d53c2", RED = "#df071c", MIST = "#f3f5fb", LINE = "#c1c8eb", MUTED = "#5b6280", COPY = "#1b2233";
const FONT = "font-family:'IBM Plex Sans','Segoe UI',Helvetica,Arial,sans-serif";
const esc = (s: string) => s.replace(/[&<>"]/g, c => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" })[c]!);

function change(now: number, before: number, label: string): string {
  if (!before) return ""; // nothing counted then: no comparison
  const pct = Math.round(((now - before) / before) * 100);
  return pct === 0 ? `same as ${label}` : `${pct > 0 ? "+" : "-"}${Math.abs(pct)}% on ${label}`;
}

const DAY_WORDS: Record<number, string> = { 3: "three", 4: "four", 7: "seven" };

/** A coloured tile; a note starting with + or - is coloured green or red. */
const figure = (label: string, value: string, note = "", accent = false) => {
  const edge = accent ? RED : BLUE, wash = accent ? "#fceeef" : "#e4e7f6";
  const noteColour = note.startsWith("+") ? "#1f7a46" : note.startsWith("-") ? "#c62828" : MUTED;
  const arrow = note.startsWith("+") ? "▲ " : note.startsWith("-") ? "▼ " : "";
  return `<td width="33%" valign="top" style="padding:4px"><div style="background:${wash};border-top:4px solid ${edge};border-radius:4px;padding:12px 12px 14px">
<div style="${FONT};font-size:11px;letter-spacing:1px;text-transform:uppercase;color:${MUTED}">${esc(label)}</div>
<div style="${FONT};font-weight:700;font-size:28px;color:${accent ? RED : NAVY};padding-top:4px">${esc(value)}</div>
${note ? `<div style="${FONT};font-size:12px;font-weight:700;color:${noteColour};padding-top:2px">${arrow}${esc(note.replace(/^[+-]/, ""))}</div>` : ""}</div></td>`;
};

/** A bar drawn with table cells, so it shows in every email programme. */
const bar = (share: number, colour: string) => {
  const w = Math.max(2, Math.round(share * 100));
  return `<table role="presentation" width="100%" cellpadding="0" cellspacing="0"><tr><td width="${w}%" style="background:${colour};height:8px;font-size:0;line-height:0">&nbsp;</td><td style="background:#e4e7f6;height:8px;font-size:0;line-height:0">&nbsp;</td></tr></table>`;
};

function table(title: string, rows: Row[], head: string, extraHead?: string, max = 8, colour = BLUE): string {
  if (!rows.length) return "";
  const peak = Math.max(1, ...rows.map(r => r.count));
  const cell = `padding:7px 10px;border-bottom:1px solid ${LINE};${FONT};font-size:14px`;
  const body = rows.slice(0, max).map((r, i) =>
    `<tr style="background:${i % 2 ? MIST : "#ffffff"}"><td style="${cell};color:${COPY}">${esc(r.label)}<div style="padding-top:5px">${bar(r.count / peak, colour)}</div></td>`
    + `<td align="right" style="${cell};color:${COPY}">${r.count}</td>`
    + (extraHead ? `<td align="right" style="${cell};color:${MUTED};white-space:nowrap">${esc(r.extra ?? "")}</td>` : "") + `</tr>`).join("");
  const th = `padding:6px 10px;${FONT};font-size:11px;text-transform:uppercase;letter-spacing:1px;color:${MUTED}`;
  return `<p style="margin:26px 0 8px;${FONT};font-size:15px;color:${NAVY}"><strong>${esc(title)}</strong></p>
<table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="border-collapse:collapse">
<tr><td style="${th}">${esc(head)}</td><td align="right" style="${th}">Count</td>${extraHead ? `<td align="right" style="${th}">${esc(extraHead)}</td>` : ""}</tr>
${body}</table>`;
}

export function statsEmail(r: Report) {
  const period = `${formatDay(r.from)} to ${formatDay(r.to)}`;
  const n = r.enquiries;
  const subject = `South Coast Advisory website: ${r.visitors} visitor${r.visitors === 1 ? "" : "s"}, ${n} enquir${n === 1 ? "y" : "ies"} (${period})`;
  const host = site.url.replace(/^https?:\/\/(www\.)?/, "");

  const dayPeak = Math.max(1, ...r.daily.map(d => d.views));
  const firstActive = r.daily.findIndex(d => d.views > 0);
  const daily = firstActive < 0 ? "" : r.daily.slice(firstActive)
    .map(d => `<tr><td width="90" style="padding:5px 10px;${FONT};font-size:14px;color:${MUTED};white-space:nowrap">${esc(formatDay(d.day))}</td><td width="55%" style="padding:5px 10px">${bar(d.views / dayPeak, BLUE)}</td><td align="right" style="padding:5px 10px;${FONT};font-size:14px;color:${COPY};white-space:nowrap">${d.visitors} visitors · ${d.views} pages</td></tr>`).join("");
  const title = `The last ${DAY_WORDS[r.days] ?? r.days} days on ${host}`;

  const html = `<!doctype html><html><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"></head><body style="margin:0;background:${MIST};${FONT}">
<table role="presentation" width="100%" cellpadding="0" cellspacing="0"><tr><td align="center" style="padding:24px">
<table role="presentation" width="600" cellpadding="0" cellspacing="0" style="background:#ffffff;max-width:600px;width:100%">
<tr><td style="background:${NAVY};border-bottom:4px solid ${RED};padding:16px 24px;color:#ffffff;${FONT};font-weight:700;letter-spacing:1px">SOUTH COAST ADVISORY · WEBSITE STATS</td></tr>
<tr><td style="padding:24px">
<p style="margin:0 0 4px;${FONT};font-weight:700;font-size:20px;color:${NAVY}">${esc(title)}</p>
<p style="margin:0 0 18px;font-size:14px;color:${MUTED}">${esc(period)}</p>
<table role="presentation" width="100%" cellpadding="0" cellspacing="0"><tr>
${figure("Visitors", String(r.visitors), change(r.visitors, r.previous.visitors, r.previous.label))}
${figure("Pages viewed", String(r.views), change(r.views, r.previous.views, r.previous.label))}
${figure("Enquiries", String(r.enquiries), r.bookings ? `${r.bookings} booked a call` : "", true)}
</tr><tr>
${figure("Average visit", formatSeconds(r.avgVisitSeconds))}
${figure("Time on a page", formatSeconds(r.avgPageSeconds))}
${figure("All that came in", String(r.cameTotal), "incl. guides & reviews")}
</tr></table>
${r.came.length ? table("What came in", r.came, "Enquiry, booking, guide or review", undefined, 8, RED) : `<p style="margin:26px 0 0;font-size:14px;color:${MUTED}">No enquiries, bookings, guide downloads or reviews through the website in these days. Phone calls and walk-ins are not counted here.</p>`}
${daily ? `<p style="margin:26px 0 8px;font-size:15px;color:${NAVY}"><strong>Day by day</strong></p><table role="presentation" width="100%" cellpadding="0" cellspacing="0">${daily}</table>` : `<p style="margin:26px 0 0;font-size:14px;color:${MUTED}">No visits counted in these days yet.</p>`}
${table("How far visitors got", r.steps, "Step", "Share", 4)}
${table("Pages people read", r.pages, "Page", "Time on page", 10)}
${table("Where visitors came from", r.sources, "Source", undefined, 8, RED)}
${table("Phone or computer", r.devices, "Device", undefined, 3)}
${table("Country", r.countries, "Country", undefined, 5)}
<p style="margin:24px 0 0;font-size:12px;color:${MUTED};line-height:1.5">Counted by the website itself, without cookies. A visitor is one person on one day. "Direct or shared link" means a typed address, a bookmark, or a link shared in WhatsApp or email. Sent every Monday and Thursday at 09:00 by ${esc(host)}.</p>
</td></tr></table></td></tr></table></body></html>`;

  const text = [
    `South Coast Advisory website stats, ${period}`, "",
    `Visitors: ${r.visitors} (${change(r.visitors, r.previous.visitors, r.previous.label) || "-"})`,
    `Pages viewed: ${r.views}`,
    `Enquiries: ${r.enquiries} (${r.bookings} booked a call) · all that came in: ${r.cameTotal}`,
    `Average visit: ${formatSeconds(r.avgVisitSeconds)} · Time on a page: ${formatSeconds(r.avgPageSeconds)}`, "",
    "How far visitors got:", ...r.steps.map(s => `  ${s.label}: ${s.count} (${s.extra})`), "",
    "Top pages:", ...r.pages.slice(0, 8).map(p => `  ${p.label}: ${p.count} (${p.extra})`), "",
    "Where visitors came from:", ...r.sources.slice(0, 8).map(s => `  ${s.label}: ${s.count}`),
  ].join("\n");

  return { subject, html, text };
}
