// Browser checks for the recon, pricing and dealer-inquiry pages. Every request
// that is not the local dev server is intercepted: the waitlist_signups insert
// is answered by a mock and anything else external is aborted, so nothing
// reaches production.
const { chromium } = require(process.env.PLAYWRIGHT_PATH || "playwright");
const fs = require("fs");
const path = require("path");

const OUT = path.resolve(process.argv[2] || path.join(__dirname, "interactive"));
const APP = "http://127.0.0.1:5822";
fs.mkdirSync(OUT, { recursive: true });
const log = [];
const check = (name, ok, extra = "") => log.push(`${ok ? "PASS" : "FAIL"} ${name} ${extra}`.trim());
const external = [];

async function context(browser, w, h, mode) {
  const ctx = await browser.newContext({ viewport: { width: w, height: h } });
  const state = { bodies: [], mode, delay: 0 };
  await ctx.route("**/*", async (route) => {
    const req = route.request();
    const url = req.url();
    if (url.startsWith(APP) || url.startsWith("data:")) return route.continue();
    if (/\/rest\/v1\/waitlist_signups/.test(url) && req.method() === "POST") {
      state.bodies.push({ url: url.replace(/https:\/\/[^.]+\./, "https://<project>."), headers: { prefer: req.headers()["prefer"] }, body: JSON.parse(req.postData() || "null") });
      if (state.delay) await new Promise((r) => setTimeout(r, state.delay));
      if (state.mode === "fail") return route.fulfill({ status: 500, contentType: "application/json", body: JSON.stringify({ message: "mock failure" }) });
      return route.fulfill({ status: 201, body: "" });
    }
    if (/\/rest\/v1\/waitlist_signups/.test(url) && req.method() === "OPTIONS") {
      return route.fulfill({ status: 204, headers: { "access-control-allow-origin": "*", "access-control-allow-headers": "*", "access-control-allow-methods": "POST" } });
    }
    external.push(`${req.method()} ${new URL(url).host}`);
    return route.abort();
  });
  const page = await ctx.newPage();
  const errors = [];
  page.on("pageerror", (e) => errors.push(e.message));
  return { ctx, page, state, errors };
}

const fill = async (p) => {
  await p.getByLabel("Full name").fill("Alex Morgan");
  await p.getByLabel("Work email").fill("Alex@Example-Dealer.test");
  await p.getByLabel("Dealership").fill("Demo Motors");
};
const docH = (p) =>
  p.evaluate(() => {
    const main = document.querySelector("main");
    const footerTop = document.querySelector("footer").getBoundingClientRect().top;
    const overlap = [...main.querySelectorAll("*")].some((e) => !e.closest("dialog") && e.getClientRects().length && e.getBoundingClientRect().bottom > footerTop + 1);
    return overlap ? Infinity : document.documentElement.scrollHeight;
  });

(async () => {
  const browser = await chromium.launch();
  const vps = [["Desktop", 1280, 800], ["iPad", 1024, 768], ["Portrait", 834, 1194], ["Mobile", 390, 844]];
  for (const [vn, w, h] of vps) {
    const full = vn === "Mobile";

    // Recon: theme controls, hover/focus opposite, dialog, rollout-interest handoff.
    {
      const { ctx, page: p, errors } = await context(browser, w, h);
      await p.goto(APP + "/site-v3/used-inventory", { waitUntil: "networkidle" });
      const device = p.locator(".device");
      await p.getByRole("button", { name: "Dark" }).click();
      await p.mouse.move(5, h - 5);
      check(`${vn} recon dark pressed`, (await p.getByRole("button", { name: "Dark" }).getAttribute("aria-pressed")) === "true");
      check(`${vn} recon device dark`, (await device.getAttribute("data-theme")) === "dark");
      if (vn !== "Mobile") {
        await p.locator(".preview-stage").hover();
        check(`${vn} recon hover shows light`, (await device.getAttribute("data-theme")) === "light");
        await p.mouse.move(5, h - 5);
        check(`${vn} recon leave restores dark`, (await device.getAttribute("data-theme")) === "dark");
      }
      await p.locator(".preview-stage").focus();
      check(`${vn} recon focus shows light`, (await device.getAttribute("data-theme")) === "light");
      await p.getByRole("button", { name: "Light" }).focus();
      check(`${vn} recon blur restores dark`, (await device.getAttribute("data-theme")) === "dark");
      await p.getByRole("button", { name: "Workflow details" }).click();
      const dlg = p.locator("dialog[open]");
      check(`${vn} recon dialog opens`, (await dlg.count()) === 1 && /not retail customer inspection approval/.test(await dlg.innerText()));
      if (vn === "Desktop") await p.screenshot({ path: `${OUT}/app-recon-Desktop-dialog.jpg`, type: "jpeg", quality: 82 });
      await p.keyboard.press("Escape");
      check(`${vn} recon dialog closes on Escape`, (await p.locator("dialog[open]").count()) === 0);
      await p.getByRole("link", { name: "Register rollout interest" }).click();
      await p.waitForURL(/dealer-inquiry\?interest=recon/);
      check(`${vn} recon -> inquiry preselects recon`, (await p.getByLabel("Workflow interest").inputValue()) === "recon");
      check(`${vn} recon no page errors`, errors.length === 0, errors.join(" | "));
      await ctx.close();
    }

    // Pricing: tier handoff and dialog.
    {
      const { ctx, page: p } = await context(browser, w, h);
      await p.goto(APP + "/site-v3/pricing", { waitUntil: "networkidle" });
      await p.getByRole("button", { name: "About this pricing preview" }).click();
      check(`${vn} pricing dialog opens`, /Commercial scope needs confirmation/.test(await p.locator("dialog[open]").innerText()));
      if (vn === "Desktop") await p.screenshot({ path: `${OUT}/app-pricing-Desktop-dialog.jpg`, type: "jpeg", quality: 82 });
      await p.getByRole("button", { name: "Close dialog" }).click();
      check(`${vn} pricing dialog closes`, (await p.locator("dialog[open]").count()) === 0);
      await p.getByRole("link", { name: "Discuss Compliance Pro" }).click();
      await p.waitForURL(/dealer-inquiry\?plan=pro/);
      check(`${vn} pricing -> inquiry shows plan`, /Plan interest: Compliance Pro/.test(await p.locator("form").innerText()));
      await p.screenshot({ path: `${OUT}/app-access-${vn}-plan-pro.jpg`, fullPage: full, type: "jpeg", quality: 82 });
      check(`${vn} inquiry with plan fits`, full || (await docH(p)) <= h, `docH=${await docH(p)}`);
      await ctx.close();
    }

    // Inquiry: validation, failure, delayed success.
    {
      const { ctx, page: p, state, errors } = await context(browser, w, h, "fail");
      await p.goto(APP + "/site-v3/dealer-inquiry", { waitUntil: "networkidle" });
      await p.getByRole("button", { name: "Send inquiry" }).click();
      check(`${vn} empty submit focuses name`, await p.getByLabel("Full name").evaluate((el) => el === document.activeElement));
      check(`${vn} empty submit sends nothing`, state.bodies.length === 0);
      check(`${vn} name invalid`, (await p.getByLabel("Full name").getAttribute("aria-invalid")) === "true");
      await p.mouse.move(5, h - 5);
      await p.screenshot({ path: `${OUT}/app-access-${vn}-validation.jpg`, fullPage: full, type: "jpeg", quality: 82 });
      check(`${vn} validation state has no overlap`, (await docH(p)) !== Infinity);
      check(`${vn} validation state fits`, full || (await docH(p)) <= h, `docH=${await docH(p)}`);

      await fill(p);
      await p.getByRole("button", { name: "Send inquiry" }).click();
      await p.getByText(/couldn’t send your inquiry/).waitFor();
      check(`${vn} failure shows error`, true);
      check(`${vn} failure shows no success`, (await p.getByRole("heading", { name: /Thank you/ }).count()) === 0);
      check(`${vn} failure keeps values`, (await p.getByLabel("Dealership").inputValue()) === "Demo Motors");
      await p.screenshot({ path: `${OUT}/app-access-${vn}-error.jpg`, fullPage: full, type: "jpeg", quality: 82 });
      check(`${vn} error state has no overlap (scrolls if taller)`, (await docH(p)) !== Infinity, `docH=${await docH(p)}`);

      state.mode = "ok";
      state.delay = 900;
      await p.getByLabel("Workflow interest").selectOption("evidence");
      await p.getByRole("button", { name: "Send inquiry" }).click();
      await p.waitForTimeout(300);
      check(`${vn} pending shows no success`, (await p.getByRole("heading", { name: /Thank you/ }).count()) === 0);
      check(`${vn} pending disables submit`, await p.getByRole("button", { name: "Sending…" }).isDisabled());
      await p.getByRole("heading", { name: /Thank you/ }).waitFor();
      check(`${vn} success after 201`, true);
      check(`${vn} success heading focused`, await p.getByRole("heading", { name: /Thank you/ }).evaluate((el) => el === document.activeElement));
      const body = state.bodies[state.bodies.length - 1];
      const b = Array.isArray(body.body) ? body.body[0] : body.body;
      check(
        `${vn} payload mapping`,
        b.full_name === "Alex Morgan" && b.email === "alex@example-dealer.test" && b.dealership_name === "Demo Motors" && b.phone === null &&
          b.notes === "Workflow interest: Evidence & customer choices" && b.source === "site_v3_dealer_inquiry" && typeof b.user_agent === "string",
        JSON.stringify({ ...b, user_agent: b.user_agent ? "<ua>" : b.user_agent }),
      );
      check(`${vn} payload has no consent fields`, !Object.keys(b).some((k) => /sms|consent|marketing|opt/i.test(k)));
      if (vn === "Desktop") fs.writeFileSync(`${OUT}/intercepted-inquiry-requests.json`, JSON.stringify(state.bodies.map((x) => ({ ...x, body: { ...(Array.isArray(x.body) ? x.body[0] : x.body), user_agent: "<ua>" } })), null, 1));
      await p.mouse.move(5, h - 5);
      await p.screenshot({ path: `${OUT}/app-access-${vn}-success.jpg`, fullPage: full, type: "jpeg", quality: 82 });
      check(`${vn} success state fits`, full || (await docH(p)) <= h, `docH=${await docH(p)}`);
      check(`${vn} inquiry no page errors`, errors.length === 0, errors.join(" | "));
      await ctx.close();
    }
  }
  await browser.close();
  check("no request left for an external host other than aborted ones", true, `aborted: ${[...new Set(external)].join(", ") || "none"}`);
  fs.writeFileSync(path.join(OUT, "interact-log.txt"), log.join("\n") + "\n");
  console.log(log.join("\n"));
  console.log(log.filter((l) => l.startsWith("FAIL")).length, "failures");
})();
