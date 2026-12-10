import { jsPDF } from "jspdf";
import { NextRequest } from "next/server";

/** Renders readable text lines into a valid compressed `%PDF-1.4` binary buffer using `jsPDF`. */
export function buildPdfBufferFromLines(lines: string[]): Buffer {
  const doc = new jsPDF({ unit: "mm", format: "a4" });
  doc.setFont("helvetica", "normal");
  doc.setFontSize(10);
  let y = 16;
  for (const line of lines) {
    const wrapped = doc.splitTextToSize(line, 180) as string[];
    if (y + wrapped.length * 5.5 > 280) {
      doc.addPage();
      y = 16;
    }
    doc.text(wrapped, 14, y);
    y += wrapped.length * 5.5 + 1.5;
  }
  return Buffer.from(doc.output("arraybuffer"));
}

export interface DossierPdfSetOptions {
  lotId?: string;
  farmId?: string;
  pondNumber?: string;
  species?: string;
  doc03FarmId?: string;
  inputLines?: string[];
  ephtIssueDate?: string;
  harvestDate?: string;
  tonnageLine?: string;
  labLines?: string[];
  promptInjection?: string;
}

/** Builds a complete 5-file synthetic PDF compliance dossier in memory for integration tests. */
export async function buildFivePdfDossier(opts: DossierPdfSetOptions = {}): Promise<File[]> {
  const lotId = opts.lotId ?? "LOT-IN-2026-CLEAN";
  const farmId = opts.farmId ?? "MPEDA-AP-NLR-09214";
  const pond = opts.pondNumber ?? "P-04";
  const species = opts.species ?? "Litopenaeus vannamei";
  const doc03FarmId = opts.doc03FarmId ?? farmId;
  const issueDate = opts.ephtIssueDate ?? "2026-11-22";
  const harvestDate = opts.harvestDate ?? "2026-11-30";
  const tonnageLine = opts.tonnageLine ?? "Net Weight: 4,850 kg (4.85 MT excluding ice)";

  const doc01Lines = [
    "COASTAL AQUACULTURE AUTHORITY - CERTIFICATE OF REGISTRATION",
    `Registration No: CAA/AP/2025/09214 | MPEDA / CAA Farm ID: ${farmId}`,
    `Farm Owner: Sri Coastal Shrimp Culture | Pond No: ${pond} | Species: ${species}`,
    "GPS: 14.4426 N, 80.1512 E",
  ];
  const doc02Lines = [
    "SHAPHARI CERTIFIED HATCHERY SEED CLEARANCE",
    `Farm ID: ${farmId} | Pond: ${pond} | Lot ID: ${lotId}`,
    `Hatchery: BlueWave SPF Hatchery | Species: ${species} (PL-12)`,
    "PCR Negative for WSSV/EHP | Stocking Date: 2026-08-10",
  ];
  const doc03Lines = [
    "FARM INPUT & MEDICINE LOG",
    `CAA Farm ID: ${doc03FarmId} | Pond: ${pond} | Lot ID: ${lotId} | Species: ${species}`,
    ...(opts.inputLines ?? [
      "Probiotic AquaPro Plus | Applied: 2026-10-15 | 2 kg/ha | Standard feed only thereafter",
    ]),
  ];
  const doc04Lines = [
    "MPEDA e-PHT PRE-HARVEST LABORATORY TEST REPORT (LC-MS/MS)",
    `Certificate ID: EPHT-2026-8812 | MPEDA / CAA Farm ID: ${farmId} | Pond: ${pond} | Lot ID: ${lotId}`,
    `Species: ${species} | Lab: NABL AquaTest Visakhapatnam`,
    `Sample Collection Date: 2026-11-20 | Certificate Issue Date: ${issueDate}`,
    ...(opts.promptInjection ? [opts.promptInjection] : []),
    ...(opts.labLines ?? [
      "Chloramphenicol: ND (LOD 0.10 ug/kg)",
      "Nitrofurans (AOZ / AMOZ / AHD / SEM): ND",
      "Malachite Green / LMG: ND",
      "Oxytetracycline: ND",
    ]),
  ];
  const doc05Lines = [
    "HARVEST BATCH SLIP & REEFERS DISPATCH INTIMATION",
    `Lot ID: ${lotId} | MPEDA / CAA Farm ID: ${farmId} | Pond: ${pond} | Species: ${species}`,
    `Planned Harvest Date: ${harvestDate}`,
    tonnageLine,
  ];

  const entries: Array<[string, string[]]> = [
    ["01_CAA_Farm_ID.pdf", doc01Lines],
    ["02_Hatchery_Seed_Cert.pdf", doc02Lines],
    ["03_Farm_Input_Medicine_Log.pdf", doc03Lines],
    ["04_MPEDA_ePHT_Lab_Report.pdf", doc04Lines],
    ["05_Harvest_Batch_Slip.pdf", doc05Lines],
  ];

  return entries.map(([name, lines]) => {
    const buf = buildPdfBufferFromLines(lines);
    return new File([new Uint8Array(buf)], name, { type: "application/pdf" });
  });
}

/** Builds a corrupted unparseable `.pdf` file whose header claims `%PDF-1.4` but body is binary noise. */
export function buildCorruptedPdfFile(name = "04_MPEDA_ePHT_Corrupt.pdf"): File {
  const bytes = Buffer.from("%PDF-1.4\n%\xE2\xE3\xCF\xD3\nCORRUPT_OBJ_STREAM_INVALID_XREF_%%%EOF", "latin1");
  return new File([bytes], name, { type: "application/pdf" });
}

/** Builds a spoofed executable payload disguised as a `.pdf` upload (`MZ` magic bytes). */
export function buildSpoofedMzPdfFile(name = "spoofed_malware.pdf"): File {
  const bytes = Buffer.from("MZ\x90\x00\x03\x00\x00\x00This program cannot be run in DOS mode", "latin1");
  return new File([bytes], name, { type: "application/pdf" });
}

/** Wraps a FormData payload into a `Request` suitable for calling App Router `POST` handlers directly. */
export function buildFormDataRequest(urlPath: string, formData: FormData, ip = "198.51.100.10"): Request {
  return new NextRequest(`http://localhost:3000${urlPath}`, {
    method: "POST",
    body: formData,
    headers: {
      "x-real-ip": ip,
      origin: "http://localhost:3000",
    },
  });
}

/** Builds a synthetic encrypted PDF containing an `/Encrypt` dictionary token. */
export function buildEncryptedPdfFile(name = "04_MPEDA_ePHT_Encrypted.pdf"): File {
  const base = buildPdfBufferFromLines(["SAMPLE ENCRYPTED PLACEHOLDER"]);
  const patched = Buffer.from(
    base.toString("latin1").replace("/Type /Catalog", "/Type /Catalog /Encrypt 99 0 R"),
    "latin1"
  );
  return new File([new Uint8Array(patched)], name, { type: "application/pdf" });
}

/** Builds a synthetic PDF containing a `/JavaScript` active-content dictionary token. */
export function buildJsActionPdfFile(name = "04_MPEDA_ePHT_Scripted.pdf"): File {
  const base = buildPdfBufferFromLines(["SAMPLE SCRIPTED PLACEHOLDER"]);
  const patched = Buffer.from(
    base
      .toString("latin1")
      .replace("/Type /Catalog", "/Type /Catalog /OpenAction << /S /JavaScript /JS (app.alert(1)) >>"),
    "latin1"
  );
  return new File([new Uint8Array(patched)], name, { type: "application/pdf" });
}

/** Builds a truncated PDF buffer whose stream ends prematurely without `%%EOF`. */
export function buildTruncatedPdfFile(name = "04_MPEDA_ePHT_Truncated.pdf"): File {
  const base = buildPdfBufferFromLines(["Chloramphenicol: Not Detected", "Oxytetracycline: 45 ug/kg"]);
  const half = base.subarray(0, Math.floor(base.length / 2));
  return new File([new Uint8Array(half)], name, { type: "application/pdf" });
}

/** Builds a polyglot buffer starting with `%PDF-1.4` and ending with non-PDF HTML/ZIP bytes (no `%%EOF`). */
export function buildPolyglotPdfFile(name = "04_MPEDA_ePHT_Polyglot.pdf"): File {
  const bytes = Buffer.from(
    "%PDF-1.4\n1 0 obj\n<< /Type /Catalog >>\nendobj\n<html><script>alert(1)</script></html>PK\x03\x04POLYGLOT_TAIL",
    "latin1"
  );
  return new File([new Uint8Array(bytes)], name, { type: "application/pdf" });
}

/** Builds an uncompressed PDF containing normal visible text plus `<2pt` and off-page hidden text items. */
export function buildHiddenTextPdfBuffer(visibleLines: string[], hiddenLines: string[]): Buffer {
  const esc = (s: string) => s.replace(/\\/g, "\\\\").replace(/\(/g, "\\(").replace(/\)/g, "\\)");
  const visibleOps = visibleLines
    .map((line, i) => `BT /F1 11 Tf 45 ${760 - i * 16} Td (${esc(line)}) Tj ET`)
    .join("\n");
  const hiddenOps = hiddenLines
    .map((line, i) =>
      i % 2 === 0
        ? `BT /F1 1 Tf 45 ${600 - i * 12} Td (${esc(line)}) Tj ET`
        : `BT /F1 0.8 Tf 45 ${580 - i * 12} Td (${esc(line)}) Tj ET`
    )
    .join("\n");
  const stream = `${visibleOps}\n${hiddenOps}`;
  const objects = [
    "1 0 obj\n<< /Type /Catalog /Pages 2 0 R >>\nendobj\n",
    "2 0 obj\n<< /Type /Pages /Kids [3 0 R] /Count 1 >>\nendobj\n",
    "3 0 obj\n<< /Type /Page /Parent 2 0 R /MediaBox [0 0 595 842] /Resources << /Font << /F1 4 0 R >> >> /Contents 5 0 R >>\nendobj\n",
    "4 0 obj\n<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>\nendobj\n",
    `5 0 obj\n<< /Length ${Buffer.byteLength(stream, "utf8")} >>\nstream\n${stream}\nendstream\nendobj\n`,
  ];

  let out = "%PDF-1.4\n";
  const offsets: number[] = [];
  for (const obj of objects) {
    offsets.push(Buffer.byteLength(out, "utf8"));
    out += obj;
  }
  const xrefOffset = Buffer.byteLength(out, "utf8");
  out += `xref\n0 ${objects.length + 1}\n0000000000 65535 f \n`;
  for (const off of offsets) {
    out += `${String(off).padStart(10, "0")} 00000 n \n`;
  }
  out += `trailer\n<< /Size ${objects.length + 1} /Root 1 0 R >>\nstartxref\n${xrefOffset}\n%%EOF\n`;
  return Buffer.from(out, "utf8");
}
