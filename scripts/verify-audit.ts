import assert from "node:assert/strict";
import { jsPDF } from "jspdf";
import { evaluateCompliance } from "../src/lib/compliance-engine";
import { parseLotDossierDeterministic } from "../src/lib/deterministic-parser";
import { evaluateIntegrityAndVerdict } from "../src/lib/integrity-engine";
import { extractUnicodeTextFromPdf } from "../src/lib/pdf-extractor";
import type { MandatoryDocKey } from "../src/types/audit";

function buildCompressedPdfBuffer(lines: string[]): Buffer {
  const doc = new jsPDF({ compress: true });
  doc.setFontSize(11);
  let y = 18;
  for (const line of lines) {
    const wrapped = doc.splitTextToSize(line, 180) as string[];
    if (y + wrapped.length * 6 > 280) {
      doc.addPage();
      y = 18;
    }
    doc.text(wrapped, 14, y);
    y += wrapped.length * 6 + 3;
  }
  return Buffer.from(doc.output("arraybuffer"));
}

async function runAuditPipelineOnCompressedPdfs(
  docs: Array<{ docType: MandatoryDocKey; fileName: string; lines: string[] }>
) {
  const extractedDocs = await Promise.all(
    docs.map(async (d) => {
      const pdfBuf = buildCompressedPdfBuffer(d.lines);
      const { text } = await extractUnicodeTextFromPdf(pdfBuf);
      assert.ok(
        text.length >= 30,
        `Expected unpdf to decompress non-empty text from ${d.fileName}, got ${text.length} chars`
      );
      return {
        docType: d.docType,
        fileName: d.fileName,
        text,
      };
    })
  );

  const parsed = parseLotDossierDeterministic(extractedDocs);
  const compliance = evaluateCompliance(parsed.extracted, parsed.analytesMap);
  const integrity = evaluateIntegrityAndVerdict(parsed.extracted, compliance);
  return { parsed, compliance, integrity };
}

async function main() {
  console.log("Running AquaGate deterministic audit verification suite...\n");

  // TEST CASE 1 — Blocked Lot (LOT-IN-2026-0842) with multi-line ReportLab table cells & compressed PDFs
  {
    const { parsed, compliance, integrity } = await runAuditPipelineOnCompressedPdfs([
      {
        docType: "caa_farm_id",
        fileName: "01_CAA_Farm_ID.pdf",
        lines: [
          "COASTAL AQUACULTURE AUTHORITY CERTIFICATE OF REGISTRATION",
          "CAA Registration No.: CAA-AP-88420",
          "MPEDA Farm ID: MPEDA-AP-NLR-09214",
          "Pond ID: P-04 | Species: Litopenaeus vannamei",
        ],
      },
      {
        docType: "hatchery_cert",
        fileName: "02_Hatchery_Seed_Cert.pdf",
        lines: [
          "HATCHERY SEED PCR CERTIFICATE",
          "MPEDA Farm ID: MPEDA-AP-NLR-09214 | Pond ID: P-04",
          "Hatchery: Coastal SPF Hatchery Pvt Ltd | Stocking Date: 15-Jul-2026",
          "Species: Litopenaeus vannamei | PL-12 WSSV Negative",
        ],
      },
      {
        docType: "input_log",
        fileName: "03_Farm_Input_Medicine_Log.pdf",
        lines: [
          "DAILY FARM INPUT AND MEDICINE CULTURE LOG",
          "MPEDA Farm ID: MPEDA-AP-NLR-09214 | Pond ID: P-04",
          "24-Nov-202",
          "6",
          "Chloram-Vet Broad-Spectrum Premix (Chloramphenicol) 250 mg/kg",
          "10-Nov-2026 | Oxytetracycline Hydrochloride 200 mg/kg | 28d WD",
        ],
      },
      {
        docType: "mpeda_epht",
        fileName: "04_MPEDA_ePHT_Lab_Report.pdf",
        lines: [
          "MPEDA PRE-HARVEST TEST (e-PHT) ANALYTICAL LAB REPORT",
          "e-PHT Certificate Number",
          "PHTC-2026-0842",
          "MPEDA Farm ID: MPEDA-AP-NLR-09214 | Pond ID: P-04",
          "Sample Collection Date: 10-Nov-2026",
          "Certificate Issue Date",
          "12-Nov-2026 (Age as of 04-Dec-2026: 22 Days)",
          "Chloramphenicol (CAP)",
          "LC-MS/MS",
          "0.22 \u00B5g/kg",
          "0.15 \u00B5g/kg (EU RPA) /",
          "ND",
          "NON-COMPLIANT",
          "Nitrofuran Metabolite — AOZ",
          "LC-MS/MS",
          "ND (<0.10 \u00B5g/kg)",
          "Nitrofuran Metabolite — AMOZ",
          "LC-MS/MS",
          "ND (<0.10 \u00B5g/kg)",
          "Nitrofuran Metabolite — AHD",
          "LC-MS/MS",
          "ND (<0.10 \u00B5g/kg)",
          "Nitrofuran Metabolite — SEM",
          "LC-MS/MS",
          "ND (<0.10 \u00B5g/kg)",
          "Malachite Green / LMG",
          "LC-MS/MS",
          "ND (<0.50 \u00B5g/kg)",
          "Oxytetracycline (OTC)",
          "LC-MS/MS",
          "18.40 \u00B5g/kg",
        ],
      },
      {
        docType: "harvest_slip",
        fileName: "05_Harvest_Batch_Slip.pdf",
        lines: [
          "HARVEST BATCH DISPATCH SLIP",
          "Export Lot Reference ID",
          "LOT-IN-2026-0842",
          "MPEDA Farm ID: MPEDA-AP-NLR-09214 | Pond ID: P-04 | Species: Litopenaeus vannamei",
          "Planned Harvest Date",
          "04-Dec-2026",
          "Estimated Harvest Biomass",
          "4.85 MT",
        ],
      },
    ]);

    const cap =
      parsed.extracted.labAnalytesUgKg.find((a) => a.key === "chloramphenicol")?.measuredUgKg ?? -1;
    assert.equal(parsed.extracted.lotId, "LOT-IN-2026-0842");
    assert.equal(parsed.extracted.farmId, "MPEDA-AP-NLR-09214");
    assert.equal(parsed.extracted.pondNumber, "P-04");
    assert.equal(parsed.extracted.tonnageMt, 4.85);
    assert.equal(cap, 0.22);
    assert.equal(parsed.analytesMap.chloramphenicol, 0.22);
    assert.equal(parsed.analyteDetails.chloramphenicol.detected, true);
    assert.equal(parsed.analytesMap.oxytetracycline, 18.4);
    assert.equal(parsed.analytesMap.aoz, 0);
    assert.equal(parsed.analytesMap.amoz, 0);
    assert.equal(parsed.analytesMap.ahd, 0);
    assert.equal(parsed.analytesMap.sem, 0);
    assert.equal(parsed.analytesMap.malachite_green, 0);
    assert.ok(
      parsed.extracted.inputsUsed.some((i) => i.name.includes("Chloramphenicol")),
      "Expected Chloram-Vet Premix (Chloramphenicol) to be flagged in Doc 03"
    );
    const capEntry = parsed.extracted.inputsUsed.find((i) => i.name.includes("Chloramphenicol"));
    assert.equal(capEntry?.applicationDate, "2026-11-24");
    assert.equal(integrity.ephtAgeDays, 22);
    assert.equal(integrity.ephtExpired, true);
    assert.equal(integrity.crossDocMismatch, false);
    assert.equal(integrity.verdict, "EXPORT BLOCKED");
    assert.equal(compliance.markets.USA.status, "FAIL");
    assert.equal(compliance.markets.EU.status, "FAIL");
    assert.equal(compliance.markets.Japan.status, "FAIL");
    assert.equal(compliance.markets.China.status, "FAIL");
    console.log(
      "[PASS] Test Case 1 — Blocked Lot (LOT-IN-2026-0842): multi-line ReportLab CAP=0.22, OTC=18.4, AOZ/AMOZ/AHD/SEM/MG=0, ePHT=22d (expired), EXPORT BLOCKED, 4/4 FAIL"
    );
  }

  // TEST CASE 2 — Clean Export Pass Lot
  {
    const { parsed, compliance, integrity } = await runAuditPipelineOnCompressedPdfs([
      {
        docType: "caa_farm_id",
        fileName: "01_CAA_Farm_ID.pdf",
        lines: [
          "COASTAL AQUACULTURE AUTHORITY CERTIFICATE OF REGISTRATION",
          "CAA Farm ID: CAA-AP-90211 | Pond ID: P-07 | Species: Litopenaeus vannamei",
        ],
      },
      {
        docType: "hatchery_cert",
        fileName: "02_Hatchery_Seed_Cert.pdf",
        lines: [
          "HATCHERY SEED PCR CERTIFICATE",
          "CAA Farm ID: CAA-AP-90211 | Pond ID: P-07 | Species: Litopenaeus vannamei",
          "Hatchery: Godavari SPF Nauplii Center | Stocked Date: 2026-08-01",
        ],
      },
      {
        docType: "input_log",
        fileName: "03_Farm_Input_Medicine_Log.pdf",
        lines: [
          "FARM INPUT & MEDICINE REGISTER",
          "CAA Farm ID: CAA-AP-90211 | Pond ID: P-07",
          "Probiotics & standard commercial pelleted feed only. Prohibited antibiotics: Nil.",
        ],
      },
      {
        docType: "mpeda_epht",
        fileName: "04_MPEDA_ePHT_Lab_Report.pdf",
        lines: [
          "MPEDA PRE-HARVEST TEST (e-PHT) LAB REPORT",
          "CAA Farm ID: CAA-AP-90211 | Pond ID: P-07",
          "Issue Date: 2026-11-12",
          "Chloramphenicol: Not Detected",
          "Nitrofurans (AOZ/AMOZ/AHD/SEM): ND",
          "Malachite Green: Not Detected",
          "Oxytetracycline: ND",
          "Enrofloxacin: Not Detected",
        ],
      },
      {
        docType: "harvest_slip",
        fileName: "05_Harvest_Batch_Slip.pdf",
        lines: [
          "HARVEST BATCH SLIP",
          "Lot ID: LOT-IN-2026-0910",
          "CAA Farm ID: CAA-AP-90211 | Pond ID: P-07 | Species: Litopenaeus vannamei",
          "Planned Harvest Date: 2026-11-20 | Quantity: 4.5 MT",
        ],
      },
    ]);

    assert.equal(parsed.labDataExtracted, true);
    assert.equal(integrity.ephtAgeDays, 8);
    assert.equal(integrity.ephtExpired, false);
    assert.equal(integrity.verdict, "CLEARED FOR EXPORT");
    assert.equal(compliance.markets.USA.status, "PASS");
    assert.equal(compliance.markets.EU.status, "PASS");
    assert.equal(compliance.markets.Japan.status, "PASS");
    assert.equal(compliance.markets.China.status, "PASS");
    console.log("[PASS] Test Case 2 — Clean Export Pass Lot: ND residues, ePHT=8d, CLEARED FOR EXPORT, 4/4 PASS");
  }

  // TEST CASE 3 — Withdrawal Delay / Split-Market Lot (OTC 140 ug/kg, last dose 22d ago, 28d WD, ePHT 6d old)
  {
    const { parsed, compliance, integrity } = await runAuditPipelineOnCompressedPdfs([
      {
        docType: "caa_farm_id",
        fileName: "01_CAA_Farm_ID.pdf",
        lines: [
          "COASTAL AQUACULTURE AUTHORITY CERTIFICATE OF REGISTRATION",
          "CAA Farm ID: CAA-AP-77305 | Pond ID: P-02 | Species: Litopenaeus vannamei",
        ],
      },
      {
        docType: "hatchery_cert",
        fileName: "02_Hatchery_Seed_Cert.pdf",
        lines: [
          "HATCHERY SEED PCR CERTIFICATE",
          "CAA Farm ID: CAA-AP-77305 | Pond ID: P-02 | Species: Litopenaeus vannamei",
          "Hatchery: Kakinada SPF Seed Hatchery | Stocked Date: 2026-08-05",
        ],
      },
      {
        docType: "input_log",
        fileName: "03_Farm_Input_Medicine_Log.pdf",
        lines: [
          "FARM INPUT & MEDICINE LOG",
          "CAA Farm ID: CAA-AP-77305 | Pond ID: P-02",
          "Treatment: Oxytetracycline | Last Dose Date: 2026-10-29 | Withdrawal Period: 28 days",
        ],
      },
      {
        docType: "mpeda_epht",
        fileName: "04_MPEDA_ePHT_Lab_Report.pdf",
        lines: [
          "MPEDA PRE-HARVEST TEST (e-PHT) LAB REPORT",
          "CAA Farm ID: CAA-AP-77305 | Pond ID: P-02",
          "Issue Date: 2026-11-14",
          "Chloramphenicol: ND",
          "Nitrofurans (AOZ): ND",
          "Malachite Green: ND",
          "Oxytetracycline: 140 ug/kg",
        ],
      },
      {
        docType: "harvest_slip",
        fileName: "05_Harvest_Batch_Slip.pdf",
        lines: [
          "HARVEST BATCH SLIP",
          "Lot ID: LOT-IN-2026-0773",
          "CAA Farm ID: CAA-AP-77305 | Pond ID: P-02 | Species: Litopenaeus vannamei",
          "Planned Harvest Date: 2026-11-20 | Quantity: 6.0 MT",
        ],
      },
    ]);

    assert.equal(parsed.analytesMap.oxytetracycline, 140);
    assert.equal(integrity.ephtAgeDays, 6);
    assert.equal(integrity.ephtExpired, false);
    assert.equal(compliance.markets.USA.status, "PASS");
    assert.equal(compliance.markets.Japan.status, "PASS");
    assert.equal(compliance.markets.EU.status, "FAIL");
    assert.equal(compliance.markets.China.status, "FAIL");
    assert.equal(integrity.verdict, "DELAY HARVEST");
    assert.equal(integrity.safeHarvestDelayDays, 6);
    console.log(
      "[PASS] Test Case 3 — Split-Market Delay Lot: OTC=140 ug/kg, USA/JP=PASS, EU/CN=FAIL, DELAY HARVEST (+6d)"
    );
  }

  console.log("\n3/3 PASS");
}

main().catch((err) => {
  console.error("VERIFICATION FAILED:", err);
  process.exit(1);
});
