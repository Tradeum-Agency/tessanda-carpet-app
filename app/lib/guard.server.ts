import type { CarpetColors, CarpetData } from "./carpet-html.server.js";

// Der PDF- und Mail-Dienst ist öffentlich (der Konfigurator im Shop ruft ihn ohne
// Anmeldung auf). Darum gelangt hier nur durch, was der Konfigurator selbst schickt.

const MAX_BODY_BYTES = 100_000;
const MAX_WIDTH = 300; // Konfigurator: 70–175 cm
const MAX_HEIGHT = 600; // Konfigurator: 90–380 cm

export class InputError extends Error {
  constructor(message: string, public status = 400) {
    super(message);
  }
}

/** JSON lesen, aber nie mehr als MAX_BODY_BYTES in den Speicher nehmen. */
export async function readJson(request: Request): Promise<Record<string, unknown>> {
  if (Number(request.headers.get("content-length") ?? 0) > MAX_BODY_BYTES) throw new InputError("Anfrage zu gross", 413);
  const reader = request.body?.getReader();
  if (!reader) throw new InputError("Invalid JSON");
  const chunks: Uint8Array[] = [];
  let size = 0;
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    size += value.byteLength;
    if (size > MAX_BODY_BYTES) {
      await reader.cancel().catch(() => {});
      throw new InputError("Anfrage zu gross", 413);
    }
    chunks.push(value);
  }
  try {
    const data = JSON.parse(Buffer.concat(chunks).toString("utf8"));
    if (data && typeof data === "object" && !Array.isArray(data)) return data;
  } catch {
    // fällt unten durch
  }
  throw new InputError("Invalid JSON");
}

function size(value: unknown, max: number): number {
  const n = Math.trunc(Number(value));
  if (!Number.isFinite(n) || n < 1 || n > max) throw new InputError("Ungültige Grösse");
  return n;
}

/** Nur echte Farbwerte (#hex, rgb(…), Farbname). Alles andere → Standardfarbe. */
function color(value: unknown): string {
  const v = typeof value === "string" ? value.trim() : "";
  return /^(#[0-9a-f]{3,8}|[a-z]{3,20}|rgba?\([\d\s.,%]{5,40}\))$/i.test(v) ? v : "";
}

export function parseCarpet(body: Record<string, unknown>): CarpetData {
  const width = size(body.width, MAX_WIDTH);
  const height = size(body.height, MAX_HEIGHT);
  if (body.pattern !== "Halbraute" && body.pattern !== "Zickzack") throw new InputError("Ungültiges Muster");

  const colors: CarpetColors = {};
  const raw = body.colors && typeof body.colors === "object" ? (body.colors as Record<string, unknown>) : {};
  for (const [row, entry] of Object.entries(raw)) {
    if (!/^\d{1,3}-(top|bottom)$/.test(row) || !entry || typeof entry !== "object") continue;
    const e = entry as Record<string, unknown>;
    colors[row] = { row, color1: color(e.color1), color2: color(e.color2) };
  }
  return { width, height, pattern: body.pattern, colors };
}

function line(value: unknown, max: number): string {
  // Steuerzeichen und Zeilenumbrüche haben in Namen, Adresse und Telefon nichts verloren
  return String(value ?? "").replace(/[\u0000-\u001f\u007f<>"]/g, " ").replace(/\s+/g, " ").trim().slice(0, max);
}

export function parseContact(body: Record<string, unknown>) {
  const firstname = line(body.firstname, 80);
  const lastname = line(body.lastname, 80);
  const phone = line(body.phone, 40);
  const mail = String(body.mail ?? "").trim();
  const message = String(body.message ?? "").slice(0, 5000);
  if (!firstname || !lastname || !mail || !phone) throw new InputError("Pflichtfelder fehlen");
  if (mail.length > 200 || !/^[^\s@<>",;:()[\]\\]+@[^\s@<>",;:()[\]\\]+\.[a-z0-9-]{2,}$/i.test(mail)) {
    throw new InputError("Ungültige E-Mail-Adresse");
  }
  // Die Bestätigung geht mit diesem Namen an die angegebene Adresse – keine Links für Spam-Versand.
  if (/https?:|www\.|\/\/|\.[a-z]{2,}\//i.test(`${firstname} ${lastname}`)) throw new InputError("Ungültiger Name");
  return { firstname, lastname, phone, mail, message };
}

// ── Limiten ──────────────────────────────────────────────────────────────────
// Im Speicher: die App läuft als ein Prozess.
const hits = new Map<string, number[]>();

function hit(key: string, max: number, windowMs: number): boolean {
  const now = Date.now();
  if (hits.size > 10_000) hits.forEach((v, k) => { if (now - v[v.length - 1] > 3_600_000) hits.delete(k); });
  const list = (hits.get(key) ?? []).filter((t) => now - t < windowMs);
  if (list.length >= max) { hits.set(key, list); return false; }
  list.push(now);
  hits.set(key, list);
  return true;
}

function clientIp(request: Request): string {
  const h = request.headers;
  return h.get("cf-connecting-ip") || (h.get("x-forwarded-for") ?? "").split(",").pop()?.trim() || "unbekannt";
}

export function limitPdf(request: Request) {
  if (!hit(`pdf|${clientIp(request)}`, 30, 10 * 60_000) || !hit("pdf", 300, 10 * 60_000)) {
    throw new InputError("Zu viele Anfragen. Bitte in ein paar Minuten nochmals versuchen.", 429);
  }
}

export function limitQuote(request: Request) {
  if (!hit(`mail|${clientIp(request)}`, 5, 60 * 60_000) || !hit("mail", 60, 60 * 60_000)) {
    throw new InputError("Zu viele Anfragen. Bitte später nochmals versuchen.", 429);
  }
}
