import type { ActionFunctionArgs } from "@remix-run/node";
import { json } from "@remix-run/node";
import { generateCarpetPdf } from "../lib/pdf.server.js";
import { InputError, limitPdf, parseCarpet, readJson } from "../lib/guard.server.js";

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
  if (request.method === "OPTIONS") {
    return new Response(null, { status: 204, headers: corsHeaders() });
  }

  if (request.method !== "POST") {
    return json({ success: false, error: "Method not allowed" }, { status: 405, headers: corsHeaders() });
  }

  try {
    const carpet = parseCarpet(await readJson(request));
    limitPdf(request);
    const pdfBuffer = await generateCarpetPdf(carpet);

    // Return PDF as base64 so the browser can open it as a download
    return json(
      {
        success: true,
        pdf: pdfBuffer.toString("base64"),
        filename: `tessanda-teppich-${new Date().toISOString().slice(0, 10)}.pdf`,
      },
      { headers: corsHeaders() }
    );
  } catch (err) {
    if (err instanceof InputError) {
      return json({ success: false, error: err.message }, { status: err.status, headers: corsHeaders() });
    }
    console.error("generate-pdf error:", err);
    return json(
      { success: false, error: "PDF konnte nicht erstellt werden" },
      { status: 500, headers: corsHeaders() }
    );
  }
}
