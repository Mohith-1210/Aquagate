/** Supported severity levels for AquaGate structured operational JSON logs. */
type LogLevel = "info" | "warn" | "error";

const SENSITIVE_KEY_RX =
  /^(api[_-]?key|gemini[_-]?api[_-]?key|authorization|token|bearer|secret|password|aadhaar|phone|mobile|email|farmer[_-]?name|owner[_-]?name|proprietor[_-]?name|gps|gps[_-]?coordinates|latitude|longitude)$/i;

/**
 * Redacts PII (API keys, Bearer tokens, emails, Aadhaar numbers, Indian mobile
 * numbers, and farm GPS coordinates) from log strings before serialization.
 */
export function redactSensitiveString(input: string): string {
  return (
    input
      // Google / Gemini API keys (AIza...)
      .replace(/\bAIza[0-9A-Za-z_-]{20,}\b/g, "[REDACTED]")
      // Generic OpenAI/Sk keys
      .replace(/\bsk-[A-Za-z0-9_-]{16,}\b/g, "[REDACTED]")
      // Bearer tokens
      .replace(/\bBearer\s+[A-Za-z0-9._~+/=-]{10,}/gi, "Bearer [REDACTED]")
      // Email addresses
      .replace(/\b[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,}\b/g, "[REDACTED]")
      // 12-digit Aadhaar numbers (with optional spaces or hyphens)
      .replace(/\b\d{4}[\s-]?\d{4}[\s-]?\d{4}\b/g, "[REDACTED]")
      // 10-digit Indian mobile numbers (with optional +91 prefix)
      .replace(/\+91[ -]?[6-9]\d{9}\b|\b[6-9]\d{9}\b/g, "[REDACTED]")
      // Decimal GPS coordinate pairs (e.g. 16.9891° N, 82.2475° E or 16.9891, 82.2475)
      .replace(
        /\b\d{1,2}\.\d{3,6}\s*°?\s*[NS]?\s*[,;/]\s*\d{1,3}\.\d{3,6}\s*°?\s*[EW]?\b/gi,
        "[REDACTED_GPS]"
      )
  );
}

/** Recursively masks sensitive keys and strings inside structured log payloads. */
export function redactSensitiveData(value: unknown, depth = 0): unknown {
  if (depth > 6) return "[MAX_DEPTH]";
  if (value === null || value === undefined) return value;
  if (typeof value === "string") {
    return redactSensitiveString(value);
  }
  if (typeof value === "number" || typeof value === "boolean") {
    return value;
  }
  if (Array.isArray(value)) {
    return value.map((item) => redactSensitiveData(item, depth + 1));
  }
  if (typeof value === "object") {
    const entries: Array<[string, unknown]> = [];
    for (const [k, v] of Object.entries(value as Record<string, unknown>)) {
      if (SENSITIVE_KEY_RX.test(k)) {
        entries.push([k, "[REDACTED]"]);
      } else {
        entries.push([k, redactSensitiveData(v, depth + 1)]);
      }
    }
    return Object.fromEntries(entries);
  }
  return String(value);
}

/** Writes a single-line JSON structured log entry after PII redaction. */
function writeStructuredLog(
  level: LogLevel,
  params: {
    route: string;
    event: string;
    requestId: string;
    meta?: Record<string, unknown>;
  }
): void {
  const entry = {
    level,
    timestamp: new Date().toISOString(),
    route: params.route,
    event: params.event,
    requestId: params.requestId,
    ...(params.meta ? { meta: redactSensitiveData(params.meta) as Record<string, unknown> } : {}),
  };

  const line = JSON.stringify(entry);
  if (level === "error") {
    console.error(line);
  } else if (level === "warn") {
    console.warn(line);
  } else {
    console.info(line);
  }
}

/** Request-scoped logger facade emitting redacted structured JSON telemetry. */
export const logger = {
  info: (route: string, event: string, requestId: string, meta?: Record<string, unknown>) =>
    writeStructuredLog("info", { route, event, requestId, meta }),
  warn: (route: string, event: string, requestId: string, meta?: Record<string, unknown>) =>
    writeStructuredLog("warn", { route, event, requestId, meta }),
  error: (route: string, event: string, requestId: string, meta?: Record<string, unknown>) =>
    writeStructuredLog("error", { route, event, requestId, meta }),
};
