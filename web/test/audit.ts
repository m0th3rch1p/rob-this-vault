/**
 * Can everybody use this screen? Two checks that run in the page: ours, for names, headings, ids, target sizes, contrast and
 * overflow, and axe-core, the checker that most accessibility tools are built on, for WCAG 2.2 A and AA and its own best practices.
 */
import { readFileSync } from "node:fs";
import { createRequire } from "node:module";
import type { Page } from "playwright-core";

const AXE = readFileSync(createRequire(import.meta.url).resolve("axe-core/axe.min.js"), "utf8");
const RULES = ["wcag2a", "wcag2aa", "wcag21a", "wcag21aa", "wcag22aa", "best-practice"];

export const audit = async (page: Page, touch: boolean): Promise<string[]> => [...await ours(page, touch), ...await axes(page)];

/** Once nothing fades in any more: until then its contrast is too low. The banner that only the test build has is left out. */
async function axes(page: Page): Promise<string[]> {
  await page.waitForFunction(() => document.getAnimations().every((one) => one.playState !== "running" || one.effect?.getComputedTiming().iterations === Infinity));
  if (!await page.evaluate("Boolean(window.axe)")) await page.evaluate(AXE);
  return page.evaluate(`axe.run({ exclude: [[".devbanner"]] }, { runOnly: ${JSON.stringify(RULES)}, resultTypes: ["violations"] }).then((found) =>
    found.violations.flatMap((rule) => rule.nodes.map((node) => rule.id + ": " + rule.help + ": " + node.html.slice(0, 120))))`);
}

function ours(page: Page, touch: boolean): Promise<string[]> {
  return page.evaluate((touch) => {
    const found: string[] = [];
    const visible = (el: Element) => {
      const box = el.getBoundingClientRect();
      const style = getComputedStyle(el);
      return box.width > 1 && box.height > 1 && style.visibility !== "hidden" && !el.closest(".sr, [aria-hidden=true], .skip, details:not([open]) > :not(summary)");
    };
    // Counted as a screen reader meets them: on a phone the heading is visually hidden once a result is up.
    const h1 = [...document.querySelectorAll("h1")];
    if (h1.length !== 1) found.push(`expected one h1, found ${h1.length}`);
    if (!document.documentElement.lang) found.push("no page language");
    // The test build hides a leftover note: its banner takes over that element. The noscript next to it stays in both.
    if (document.querySelector("#app > noscript, .stuck")) found.push("index.html left something beside the page");
    const ids = [...document.querySelectorAll("[id]")].map((el) => el.id);
    for (const id of ids.filter((one, i) => ids.indexOf(one) !== i)) found.push(`duplicate id ${id}`);
    if (document.documentElement.scrollWidth > innerWidth) found.push(`horizontal scroll by ${document.documentElement.scrollWidth - innerWidth}px`);
    if (document.querySelectorAll(".btn.primary:not([aria-disabled])").length > 1) found.push("more than one filled button");

    for (const el of document.querySelectorAll<HTMLElement>("button, a[href], textarea, summary")) {
      if (!visible(el)) continue;
      const name = el.getAttribute("aria-label") || el.textContent?.trim() || (el as HTMLTextAreaElement).labels?.[0]?.textContent;
      if (!name) found.push(`unnamed ${el.tagName}`);
      const box = el.getBoundingClientRect();
      const min = touch && el.tagName === "BUTTON" ? 44 : 24;
      // Links inside a sentence are exempt from the target-size rule.
      if (el.tagName !== "A" && (box.height < min || box.width < min)) found.push(`small target ${Math.round(box.width)}x${Math.round(box.height)}: ${name}`);
    }

    const rgb = (value: string) => value.match(/[\d.]+/g)!.map(Number);
    const light = ([r, g, b]: number[]) => {
      const [x, y, z] = [r!, g!, b!].map((c) => (c / 255 <= 0.03928 ? c / 255 / 12.92 : ((c / 255 + 0.055) / 1.055) ** 2.4));
      return 0.2126 * x! + 0.7152 * y! + 0.0722 * z!;
    };
    const behind = (el: Element | null): number[] => {
      for (; el; el = el.parentElement) {
        const colour = rgb(getComputedStyle(el).backgroundColor);
        if ((colour[3] ?? 1) > 0.5) return colour;
      }
      return [255, 255, 255];
    };
    const walker = document.createTreeWalker(document.body, NodeFilter.SHOW_TEXT);
    for (let node = walker.nextNode(); node; node = walker.nextNode()) {
      const el = node.parentElement!;
      if (!node.textContent!.trim() || !visible(el) || el.closest("progress, option")) continue;
      const style = getComputedStyle(el);
      const [a, b] = [light(rgb(style.color)), light(behind(el))].sort((m, n) => n - m);
      const ratio = (a! + 0.05) / (b! + 0.05);
      const size = parseFloat(style.fontSize);
      const need = size >= 24 || (size >= 18.66 && Number(style.fontWeight) >= 700) ? 3 : 4.5;
      if (ratio < need) found.push(`contrast ${ratio.toFixed(2)}: "${node.textContent!.trim().slice(0, 40)}"`);
    }
    return found;
  }, touch);
}
