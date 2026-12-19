"""
e2e_smoke_test.py
=================
End-to-end FastAPI TestClient verification of the Smart EHR Interoperability
Pipeline on both an English cardiology transcript (CAR0003) and a synthetic
Bahasa Indonesia cardiology dialogue + doctor notes.
"""

from __future__ import annotations

import json
import os
import sys
from pathlib import Path

# Disable login gate BEFORE importing server (load_dotenv preserves existing env vars)
os.environ["ENABLE_LOGIN"] = "false"

if hasattr(sys.stdout, "reconfigure"):
    sys.stdout.reconfigure(encoding="utf-8")

from fastapi.testclient import TestClient

import server

SOURCE_DIR = Path(__file__).parent
CAR0003_PATH = SOURCE_DIR.parent / "audio_sample" / "audio_recordings" / "Clean_Transcripts" / "CAR0003.txt"


def main() -> int:
    client = TestClient(server.app)
    checks: list[tuple[str, bool, str]] = []

    print("\n" + "=" * 80)
    print(" E2E SMOKE TEST: ENGLISH (CAR0003) & BAHASA INDONESIA INTEROPERABILITY FLOW")
    print("=" * 80)

    # ── 1. English Cardiology Flow (CAR0003) ──────────────────────────────────
    car3_text = CAR0003_PATH.read_text(encoding="utf-8")
    r_analyze = client.post("/api/analyze", json={"text": car3_text, "doctor_notes": ""})
    assert r_analyze.status_code == 200, f"/api/analyze EN failed: {r_analyze.text}"
    soap_en = r_analyze.json()
    findings_en = (soap_en.get("subjective") or {}).get("clinical_findings_snomed") or []
    has_verified_keys = len(findings_en) > 0 and all("verified" in f for f in findings_en)
    checks.append(
        (
            "EN /api/analyze returns SNOMED findings with 'verified' keys",
            has_verified_keys,
            f"count={len(findings_en)}, verified={sum(1 for f in findings_en if f.get('verified'))}",
        )
    )

    r_icd = client.post("/api/map-icd10", json={"soap_data": soap_en})
    assert r_icd.status_code == 200, f"/api/map-icd10 EN failed: {r_icd.text}"
    icd_en = r_icd.json()
    checks.append(
        (
            "EN /api/map-icd10 verified in dictionary",
            icd_en.get("verified_in_dictionary") is True and bool(icd_en.get("code")),
            f"code={icd_en.get('code')}, status={icd_en.get('status')}, conf={icd_en.get('confidence')}",
        )
    )

    r_icd_search = client.get("/api/icd10/search", params={"q": "gagal jantung"})
    assert r_icd_search.status_code == 200
    icd_hits = r_icd_search.json().get("results") or []
    checks.append(
        (
            "GET /api/icd10/search?q=gagal jantung returns I50.x",
            any(h["code"].startswith("I50") for h in icd_hits),
            f"top={[h['code'] for h in icd_hits[:5]]}",
        )
    )

    r_snomed_search = client.get("/api/snomed/search", params={"q": "nyeri dada"})
    assert r_snomed_search.status_code == 200
    snomed_hits = r_snomed_search.json().get("results") or []
    checks.append(
        (
            "GET /api/snomed/search?q=nyeri dada returns 29857009",
            any(h["snomed_code"] == "29857009" for h in snomed_hits),
            f"top={[(h['snomed_code'], h['display']) for h in snomed_hits[:3]]}",
        )
    )

    r_fhir_en = client.post(
        "/api/build-fhir",
        json={
            "soap_data": soap_en,
            "icd10": icd_en,
            "snomed_findings": findings_en,
        },
    )
    assert r_fhir_en.status_code == 200, f"/api/build-fhir EN failed: {r_fhir_en.text}"
    fhir_en = r_fhir_en.json()
    checks.append(
        (
            "EN /api/build-fhir valid HL7 FHIR R4 Bundle",
            fhir_en.get("valid") is True and len(fhir_en.get("errors") or []) == 0,
            f"summary={fhir_en.get('resource_summary')}, claim_ready={fhir_en.get('claim_readiness', {}).get('ready_for_claim')}",
        )
    )
    print("\n[EN Resource Summary]:", json.dumps(fhir_en.get("resource_summary")))
    print("[EN Claim Readiness]:", json.dumps(fhir_en.get("claim_readiness"), ensure_ascii=False))

    # ── 2. Bahasa Indonesia Cardiology Flow ───────────────────────────────────
    id_dialogue = (
        "Dokter: Selamat pagi, ada keluhan apa hari ini?\n"
        "Pasien: Saya sesak napas sudah seminggu dok, terutama kalau tidur telentang, kaki juga bengkak, "
        "dan kadang nyeri dada sebelah kiri.\n"
        "Dokter: Apakah ada demam atau batuk darah?\n"
        "Pasien: Tidak ada demam dan tidak batuk darah dok.\n"
        "Dokter: Dari pemeriksaan dan riwayat ini mengarah ke gagal jantung kongestif. "
        "Kita berikan obat diuretik Furosemid untuk mengurangi cairan."
    )
    id_notes = (
        "TD 160/100 mmHg, Nadi 96x/menit, RR 24x/menit, Suhu 36,8 C, SpO2 93%. "
        "Diagnosa kerja: Gagal jantung kongestif. Terapi: Furosemid 40 mg 1x1"
    )
    r_analyze_id = client.post("/api/analyze", json={"text": id_dialogue, "doctor_notes": id_notes})
    assert r_analyze_id.status_code == 200, f"/api/analyze ID failed: {r_analyze_id.text}"
    soap_id = r_analyze_id.json()
    findings_id = (soap_id.get("subjective") or {}).get("clinical_findings_snomed") or []

    r_icd_id = client.post("/api/map-icd10", json={"soap_data": soap_id})
    assert r_icd_id.status_code == 200, f"/api/map-icd10 ID failed: {r_icd_id.text}"
    icd_id = r_icd_id.json()
    checks.append(
        (
            "ID /api/map-icd10 verified in dictionary",
            icd_id.get("verified_in_dictionary") is True and bool(icd_id.get("code")),
            f"code={icd_id.get('code')}, status={icd_id.get('status')}, conf={icd_id.get('confidence')}",
        )
    )

    r_fhir_id = client.post(
        "/api/build-fhir",
        json={
            "soap_data": soap_id,
            "icd10": icd_id,
            "snomed_findings": findings_id,
        },
    )
    assert r_fhir_id.status_code == 200, f"/api/build-fhir ID failed: {r_fhir_id.text}"
    fhir_id = r_fhir_id.json()
    vitals_count = len((fhir_id.get("claim_readiness") or {}).get("vitals_captured") or [])
    checks.append(
        (
            "ID /api/build-fhir valid + 6 LOINC vital Observations",
            fhir_id.get("valid") is True and vitals_count == 6,
            f"summary={fhir_id.get('resource_summary')}, vitals={vitals_count}",
        )
    )
    print("\n[ID Resource Summary]:", json.dumps(fhir_id.get("resource_summary")))
    print("[ID Claim Readiness]:", json.dumps(fhir_id.get("claim_readiness"), ensure_ascii=False))

    print("\n" + "-" * 80)
    failed = 0
    for label, ok, detail in checks:
        tag = "PASS" if ok else "FAIL"
        if not ok:
            failed += 1
        print(f"  [{tag}] {label} ({detail})")
    print("=" * 80 + "\n")
    return 1 if failed else 0


if __name__ == "__main__":
    sys.exit(main())
