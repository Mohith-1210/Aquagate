import { NextResponse } from "next/server";
import pkg from "../../../../package.json";
import { getServerEnv } from "@/lib/security/env";
import { checkCorsOrigin, corsOptionsResponse, withCorsHeaders } from "@/lib/security/security";

/** Handles CORS preflight requests for `/api/health`. */
export function OPTIONS(request: Request) {
  return corsOptionsResponse(request);
}

/** Returns runtime service health status and version (or HTTP 503 during maintenance). */
export async function GET(request: Request) {
  const cors = checkCorsOrigin(request);
  if (!cors.allowed) {
    return NextResponse.json({ error: "Origin not allowed" }, { status: 403 });
  }

  const { maintenanceMode } = getServerEnv();

  const res = NextResponse.json(
    {
      status: maintenanceMode ? "maintenance" : "ok",
      version: pkg.version,
    },
    { status: maintenanceMode ? 503 : 200 }
  );

  return withCorsHeaders(res, request);
}
