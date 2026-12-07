import { NextResponse } from "next/server";
import rules from "@/data/regulatory-rules.json";
import { checkCorsOrigin, corsOptionsResponse, withCorsHeaders } from "@/lib/security/security";

export function OPTIONS(request: Request) {
  return corsOptionsResponse(request);
}

export async function GET(request: Request) {
  const cors = checkCorsOrigin(request);
  if (!cors.allowed) {
    return NextResponse.json({ error: "Origin not allowed" }, { status: 403 });
  }

  const maintenanceMode = process.env.NEXT_PUBLIC_MAINTENANCE_MODE === "true";
  const geminiConfigured = Boolean(process.env.GEMINI_API_KEY?.trim());

  const res = NextResponse.json(
    {
      status: maintenanceMode ? "maintenance" : "ok",
      timestamp: new Date().toISOString(),
      rulebookVersion: rules.schemaVersion,
      geminiConfigured,
    },
    { status: maintenanceMode ? 503 : 200 }
  );

  return withCorsHeaders(res, request);
}
