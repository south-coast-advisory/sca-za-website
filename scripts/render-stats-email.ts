/**
 * Renders the stats email from local figures, to check it before a push:
 *   npx tsx scripts/render-stats-email.ts [days] [outFile]
 * On localhost (no Supabase keys) it reads .data/site-events.jsonl. Sends nothing.
 */
import { writeFileSync } from "node:fs";
import { buildReport } from "../src/lib/stats";
import { statsEmail } from "../src/lib/stats-email";

const days = Number(process.argv[2] ?? 3);
const out = process.argv[3] ?? "stats-email-preview.html";
buildReport(days).then((report) => {
  const email = statsEmail(report);
  writeFileSync(out, email.html, "utf8");
  console.log(email.subject);
  console.log(email.text);
});
