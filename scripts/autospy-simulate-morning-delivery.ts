// Simulated AutoSpy morning report delivery. Builds the exact Resend request
// the deliver job would send for a stored report and writes it to disk, with
// the recipient masked and no API key. Sends nothing and needs no network.
//   bun scripts/autospy-simulate-morning-delivery.ts <report.json> <out-dir> [recipient@example.com]
// report.json: { "report": <autospy_reports.report>, "dealerNames": { "<dealerId>": "<name>" } }
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { digestText } from "../src/lib/autospy/delivery.ts";
import type { MorningReport } from "../src/lib/autospy/contracts.ts";

const [file, out, recipient = "recipient@example.com"] = process.argv.slice(2);
if (!file || !out) { console.error("usage: autospy-simulate-morning-delivery.ts <report.json> <out-dir> [recipient]"); process.exit(2); }
const input = JSON.parse(readFileSync(file, "utf8")) as { report: MorningReport & { allClear?: boolean }; dealerNames?: Record<string, string> };
const names = input.dealerNames ?? {};
const { subject, text } = digestText(input.report, (id) => names[id] ?? names[id.replace(/^mc-rooftop-/, "")] ?? "Selected dealer");
const masked = recipient.replace(/^(.).*(@.*)$/, "$1***$2");
const from = process.env.AUTOSPY_DIGEST_FROM || "AutoLabels <reports@autolabels.io>";
const request = {
  simulated: true,
  method: "POST",
  url: "https://api.resend.com/emails",
  headers: { Authorization: "Bearer <RESEND_API_KEY not used>", "Content-Type": "application/json", "Idempotency-Key": `sim:${input.report.id}` },
  body: { from, to: masked, subject, text },
};
mkdirSync(out, { recursive: true });
const base = input.report.id.split(":").slice(-2).join("-");
writeFileSync(join(out, `${base}.request.json`), JSON.stringify(request, null, 2));
writeFileSync(join(out, `${base}.txt`), `From: ${from}\nTo: ${masked}\nSubject: ${subject}\n\n${text}\n`);
console.log(JSON.stringify({ simulated: true, sent: false, subject, lines: text.split("\n").length, files: [`${base}.request.json`, `${base}.txt`] }));
