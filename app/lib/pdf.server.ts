import type { CarpetData } from "./carpet-html.server.js";
import { buildCarpetHtml } from "./carpet-html.server.js";
import { InputError } from "./guard.server.js";

// Generates a PDF Buffer from carpet configuration.
// Uses Puppeteer to render HTML (identical SVG rendering to browser).
// Returns raw PDF bytes — caller attaches to email or sends as download.
export async function generateCarpetPdf(data: CarpetData): Promise<Buffer> {
  const release = await acquire();
  try {
    return await render(data);
  } finally {
    release();
  }
}

// Jedes PDF startet einen eigenen Browser. Höchstens zwei gleichzeitig, der Rest wartet kurz –
// sonst legt ein Ansturm den ganzen Server lahm.
const MAX_PARALLEL = 2;
const MAX_WAITING = 20;
let running = 0;
const waiting: (() => void)[] = [];

async function acquire(): Promise<() => void> {
  if (running >= MAX_PARALLEL) {
    if (waiting.length >= MAX_WAITING) throw new InputError("Gerade sehr viele Anfragen. Bitte gleich nochmals versuchen.", 503);
    await new Promise<void>((resolve) => waiting.push(resolve)); // Platz wird direkt übergeben
  } else {
    running++;
  }
  return () => {
    const next = waiting.shift();
    if (next) next();
    else running--;
  };
}

async function render(data: CarpetData): Promise<Buffer> {
  const html = buildCarpetHtml(data);

  // Dynamic import so this only runs server-side
  const puppeteer = await import("puppeteer");
  const browser = await puppeteer.default.launch({
    headless: true,
    args: [
      "--no-sandbox",
      "--disable-setuid-sandbox",
      "--disable-dev-shm-usage",
    ],
  });

  try {
    const page = await browser.newPage();
    // Das PDF braucht weder Skripte noch Netz: beides aus, damit der Browser nie etwas nachlädt.
    await page.setJavaScriptEnabled(false);
    await page.setRequestInterception(true);
    page.on("request", (req) => {
      if (/^(about|data):/.test(req.url())) req.continue();
      else req.abort();
    });
    await page.setContent(html, { waitUntil: "load", timeout: 20_000 });
    const pdfBuffer = await page.pdf({
      format: "A4",
      printBackground: true,
      displayHeaderFooter: true,
      headerTemplate: "<span></span>",
      footerTemplate: "<span></span>",
      margin: { top: "15mm", right: "15mm", bottom: "15mm", left: "15mm" },
    });
    return Buffer.from(pdfBuffer);
  } finally {
    await browser.close();
  }
}
