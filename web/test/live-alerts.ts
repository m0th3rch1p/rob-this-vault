/** For the live tests: the alerts that a real browser is showing. `at`: the page's address. */
import type { BrowserContext } from "playwright-core";

/** What the browser is showing, asked from a page of the site that is not the watch page. */
export async function shown(context: BrowserContext, at: string): Promise<Array<{ title: string; body: string }>> {
  const page = await context.newPage();
  try {
    await page.goto(`${at}/favicon.svg`);
    return await page.evaluate(async () => {
      const worker = await navigator.serviceWorker.getRegistration("/");
      return ((await worker?.getNotifications()) ?? []).map((n) => ({ title: n.title, body: n.body }));
    });
  } finally {
    await page.close();
  }
}

export async function until(context: BrowserContext, at: string, title: string, seconds: number) {
  for (const end = Date.now() + seconds * 1000; Date.now() < end; await new Promise((r) => setTimeout(r, 2_000))) {
    const found = (await shown(context, at)).find((n) => n.title === title);
    if (found) return found;
  }
  throw new Error(`"${title}" did not arrive in ${seconds} seconds; showing ${JSON.stringify(await shown(context, at))}`);
}
