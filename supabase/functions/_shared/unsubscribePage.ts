// Request handling for email-unsubscribe, kept free of remote imports so the
// test suites can drive it. A GET never records anything: mail security
// scanners and link previewers open every link in a message.
import { verifyUnsubscribeToken } from "./commercialEmail.ts";

const page = (title: string, body: string, status: number) =>
  new Response(
    `<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><meta name="robots" content="noindex"><title>${title}</title></head>` +
      `<body style="font-family:system-ui,sans-serif;max-width:480px;margin:64px auto;padding:0 20px;color:#0f172a"><h1 style="font-size:20px">${title}</h1>${body}</body></html>`,
    { status, headers: { "Content-Type": "text/html; charset=utf-8", "Cache-Control": "no-store", "Referrer-Policy": "no-referrer" } },
  );

const p = (text: string) => `<p>${text}</p>`;

const confirmForm = (token: string) =>
  p("Select the button to stop marketing email from this sender at this address.") +
  `<form method="post" action="?t=${encodeURIComponent(token).replace(/"/g, "%22")}">` +
  `<input type="hidden" name="List-Unsubscribe" value="One-Click">` +
  `<button type="submit" style="font:inherit;padding:10px 18px;border-radius:8px;border:0;background:#0f172a;color:#fff;cursor:pointer">Unsubscribe</button></form>`;

export const handleUnsubscribe = async (
  req: Request,
  deps: { secret: string | null | undefined; record: (token: string | null) => Promise<{ ok: boolean; status: number }> },
): Promise<Response> => {
  if (req.method !== "GET" && req.method !== "POST") {
    return new Response("Method not allowed", { status: 405 });
  }
  const token = new URL(req.url).searchParams.get("t");

  if (req.method === "GET") {
    const secret = deps.secret;
    if (!secret) return page("Please try again", p("We could not load this page right now. Please try again in a few minutes."), 503);
    if (!(await verifyUnsubscribeToken(token, secret))) {
      return page("Link not valid", p("This unsubscribe link is not valid. Reply to the original email and ask to be removed."), 400);
    }
    return page("Unsubscribe from marketing email", confirmForm(token as string), 200);
  }

  const result = await deps.record(token);
  const wantsHtml = (req.headers.get("accept") ?? "").includes("text/html");
  if (!wantsHtml) {
    return new Response(JSON.stringify({ ok: result.ok }), {
      status: result.status,
      headers: { "Content-Type": "application/json" },
    });
  }
  if (result.ok) {
    return page("You are unsubscribed", p("You will no longer receive marketing email from this sender at this address. Messages about a transaction you requested may still be sent."), 200);
  }
  if (result.status === 400) {
    return page("Link not valid", p("This unsubscribe link is not valid. Reply to the original email and ask to be removed."), 400);
  }
  return page("Please try again", p("We could not record your request right now. Please try again in a few minutes."), 503);
};
