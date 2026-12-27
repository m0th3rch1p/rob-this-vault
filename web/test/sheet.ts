// Contact sheet of screenshots, so a whole size can be reviewed at once: node --import tsx test/sheet.ts 1440 out.png
import { readdir, readFile } from "node:fs/promises";
import { fileURLToPath } from "node:url";
import { chromium } from "playwright-core";

const dir = fileURLToPath(new URL(`../.shots/${process.env.SHOTS ?? ""}`, import.meta.url));
const [prefix = "1440", name = `sheet-${prefix}.png`, columns = "4", width = "1600", only = ""] = process.argv.slice(2);
const files = (await readdir(dir)).filter((f) => f.startsWith(`${prefix}-`) && !f.endsWith("-full.png") && (!only || new RegExp(only).test(f))).sort();
const cells = await Promise.all(files.map(async (f) => `<figure><figcaption>${f}</figcaption><img src="data:image/png;base64,${(await readFile(dir + f)).toString("base64")}"></figure>`));
const browser = await chromium.launch({ executablePath: process.env.CHROME ?? "/usr/bin/google-chrome" });
try {
  const page = await browser.newPage({ viewport: { width: Number(width), height: 800 } });
  await page.setContent(`<style>body{margin:0;background:#c0c;display:grid;grid-template-columns:repeat(${columns},1fr);gap:8px;font:12px sans-serif}figure{margin:0;background:#fff}img{width:100%;display:block}</style>${cells.join("")}`);
  await page.screenshot({ path: dir + name, fullPage: true });
} finally {
  await browser.close();
}
