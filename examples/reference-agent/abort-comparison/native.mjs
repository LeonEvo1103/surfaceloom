import { resolveBrowserLaunchOptions } from "../adapter/browser-launch.mjs";
import { chromium } from "playwright-core";
import { exercise } from "./fixture.mjs";
import { startInbox } from "./native-inbox.mjs";
import { checkNative } from "./native-checks.mjs";

export async function nativeAttempt(variant, uiOnly) {
  const { executablePath } = await resolveBrowserLaunchOptions();
  const browser = await chromium.launch({ executablePath, headless: true, timeout: 10000 });
  try {
    const page = await browser.newPage();
    page.setDefaultTimeout(5000);
    const inbox = await startInbox(variant === "truncated" ? 2 : 0);
    let facts, ledger;
    try {
      facts = await exercise(variant, inbox, {
        open: (url) => page.goto(url),
        stop: () => page.getByTestId("stop").click(),
        state: async () => {
          const output = page.getByTestId("state");
          await output.waitFor({ state: "visible" });
          return output.textContent();
        },
      });
    } finally {
      ledger = await inbox.finish();
    }
    const idle = facts.state === "idle" ? "pass" : "violation";
    if (uiOnly) return { checks: [idle] };
    const observed = variant.startsWith("missing-")
      ? null
      : variant === "read-error"
        ? { error: true }
        : ledger;
    return { checks: [idle, ...checkNative(facts, observed, variant)], facts, ledger, observed };
  } finally {
    await browser.close();
  }
}
