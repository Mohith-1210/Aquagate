import { NextResponse } from "next/server";
import pkg from "../../../../package.json";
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

  const res = NextResponse.json(
    {
      status: maintenanceMode ? "maintenance" : "ok",
      version: pkg.version,
    },
    { status: maintenanceMode ? 503 : 200 }
  );

  return withCorsHeaders(res, request);
}
