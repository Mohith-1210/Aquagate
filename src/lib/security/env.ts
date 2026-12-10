import { z } from "zod";

const ServerEnvSchema = z.object({
  NODE_ENV: z.enum(["development", "production", "test"]).default("development"),
  GEMINI_API_KEY: z.string().optional(),
  FDA_DASHBOARD_USER: z.string().optional(),
  FDA_DASHBOARD_KEY: z.string().optional(),
  DAILY_GEMINI_CAP: z.string().optional(),
  MAX_DAILY_AUDITS: z.string().optional(),
  VERCEL: z.string().optional(),
  VERCEL_URL: z.string().optional(),
  VERCEL_PROJECT_PRODUCTION_URL: z.string().optional(),
  TRUST_PROXY: z.string().optional(),
  ALLOWED_ORIGIN: z.string().optional(),
  NEXT_PUBLIC_MAINTENANCE_MODE: z.string().optional(),
  CERT_SIGNING_KEY: z.string().optional(),
});

const CertSigningKeySchema = z.string().trim().min(32);

/** Validated, typed view over AquaGate's server runtime environment variables. */
export interface ServerRuntimeEnv {
  isProduction: boolean;
  geminiApiKey: string;
  fdaDashboardUser: string;
  fdaDashboardKey: string;
  dailyGeminiCap: number;
  isVercel: boolean;
  trustProxy: boolean;
  allowedOrigins: string[];
  vercelHosts: string[];
  maintenanceMode: boolean;
  certSigningKey: string;
}

/**
 * Parses and normalizes server environment configuration dynamically via Zod on each call
 * so runtime overrides and isolated test environment stubs take effect cleanly.
 */
export function getServerEnv(): ServerRuntimeEnv {
  const parsed = ServerEnvSchema.safeParse(process.env);
  const raw: Partial<z.infer<typeof ServerEnvSchema>> = parsed.success ? parsed.data : {};
  const rawCap = Number(raw.DAILY_GEMINI_CAP ?? raw.MAX_DAILY_AUDITS ?? 500);
  const dailyGeminiCap = Number.isFinite(rawCap) && rawCap > 0 ? Math.floor(rawCap) : 500;

  const keyParsed = CertSigningKeySchema.safeParse(raw.CERT_SIGNING_KEY);

  return {
    isProduction: raw.NODE_ENV === "production",
    geminiApiKey: raw.GEMINI_API_KEY?.trim() ?? "",
    fdaDashboardUser: raw.FDA_DASHBOARD_USER?.trim() ?? "",
    fdaDashboardKey: raw.FDA_DASHBOARD_KEY?.trim() ?? "",
    dailyGeminiCap,
    isVercel: raw.VERCEL === "1" || raw.VERCEL === "true",
    trustProxy: raw.TRUST_PROXY === "true",
    allowedOrigins: (raw.ALLOWED_ORIGIN ?? "")
      .split(",")
      .map((s) => s.trim())
      .filter(Boolean),
    vercelHosts: [raw.VERCEL_URL, raw.VERCEL_PROJECT_PRODUCTION_URL]
      .map((s) => s?.trim() ?? "")
      .filter(Boolean),
    maintenanceMode: raw.NEXT_PUBLIC_MAINTENANCE_MODE === "true",
    certSigningKey: keyParsed.success ? keyParsed.data : "",
  };
}
