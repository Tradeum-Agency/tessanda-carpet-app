import type { ActionFunctionArgs } from "@remix-run/node";
import { json } from "@remix-run/node";
import { generateCarpetPdf } from "../lib/pdf.server.js";
import { sendQuoteEmails } from "../lib/email.server.js";
import { InputError, limitQuote, parseCarpet, parseContact, readJson } from "../lib/guard.server.js";

// CORS headers — TAE runs on *.myshopify.com, needs cross-origin access
function corsHeaders() {
  return {
    "Access-Control-Allow-Origin": "*",
    "Access-Control-Allow-Methods": "POST, OPTIONS",
    "Access-Control-Allow-Headers": "Content-Type",
  };
}

export async function loader() {
  return new Response(null, { status: 204, headers: corsHeaders() });
}

export async function action({ request }: ActionFunctionArgs) {
  // Handle preflight
  if (request.method === "OPTIONS") {
    return new Response(null, { status: 204, headers: corsHeaders() });
  }

  if (request.method !== "POST") {
    return json({ success: false, error: "Method not allowed" }, { status: 405, headers: corsHeaders() });
  }

  try {
    const body = await readJson(request);
    const contact = parseContact(body);
    const carpet = parseCarpet(body);
    limitQuote(request);

    const pdfBuffer = await generateCarpetPdf(carpet);
    await sendQuoteEmails(
      { ...contact, width: carpet.width, height: carpet.height, pattern: carpet.pattern },
      pdfBuffer
    );

    return json({ success: true }, { headers: corsHeaders() });
  } catch (err) {
    if (err instanceof InputError) {
      return json({ success: false, error: err.message }, { status: err.status, headers: corsHeaders() });
    }
    console.error("send-quote error:", err);
    return json(
      { success: false, error: "Interner Fehler beim Versenden" },
      { status: 500, headers: corsHeaders() }
    );
  }
}
