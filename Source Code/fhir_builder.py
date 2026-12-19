"""
fhir_builder.py
===============
Deterministic SATUSEHAT-aligned Outpatient HL7 FHIR R4 Bundle Builder,
Schema & Semantic Validator (using fhir.resources R4B models), and
Lightweight Claim Readiness Bridge (NO LLM calls).
"""

from __future__ import annotations

import argparse
import hashlib
import importlib
import json
import os
import re
import sys
import uuid
from datetime import datetime, timedelta, timezone
from pathlib import Path
from typing import Any

if hasattr(sys.stdout, "reconfigure"):
    sys.stdout.reconfigure(encoding="utf-8")

import icd10_mapper
import terminology_verifier

SOURCE_DIR = Path(__file__).parent
BENCHMARK_DIR = SOURCE_DIR / "benchmark_output"

ICD10_SYSTEM = "http://hl7.org/fhir/sid/icd-10"
SNOMED_SYSTEM = "http://snomed.info/sct"
LOINC_SYSTEM = "http://loinc.org"
UCUM_SYSTEM = "http://unitsofmeasure.org"
KFA_SYSTEM = "http://sys-ids.kemkes.go.id/kfa"

# Placeholder lookup for Indonesian KFA medication codes (lowercase drug name -> (code, display)).
# Intentionally empty — never invent KFA codes.
KFA_CODES: dict[str, tuple[str, str]] = {}

ORG_ID = os.environ.get("SATUSEHAT_ORG_ID", "10000004")
PRACTITIONER_REF = "Practitioner/N10000001"
PRACTITIONER_DISPLAY = "Dokter Demo"

JAKARTA_TZ = timezone(timedelta(hours=7))


def _deterministic_uuid(soap_hash: str, resource_type: str, index: int) -> str:
    seed = f"satusehat-ehr:{soap_hash}:{resource_type}:{index}"
    return str(uuid.uuid5(uuid.NAMESPACE_URL, seed))


def _make_entry(
    full_url: str,
    resource: dict[str, Any],
    url: str,
    if_none_exist: str | None = None,
) -> dict[str, Any]:
    req: dict[str, Any] = {"method": "POST", "url": url}
    if if_none_exist:
        req["ifNoneExist"] = if_none_exist
    return {
        "fullUrl": full_url,
        "resource": resource,
        "request": req,
    }


def _collect_icd10_items(icd10: dict[str, Any] | None, warnings: list[str]) -> list[dict[str, Any]]:
    if not icd10 or not isinstance(icd10, dict):
        return []

    dictionary = icd10_mapper.load_icd10_dictionary()
    approved = bool(icd10.get("approved"))
    status = str(icd10.get("status") or "").strip().upper()
    is_confirmed_primary = approved or status in ("AUTO_ACCEPT", "DOCTOR_SELECTED")

    raw_items: list[tuple[str, bool, bool]] = []
    p_code = icd10_mapper._normalize_code(icd10.get("code"))
    if p_code:
        raw_items.append((p_code, True, is_confirmed_primary))

    for sec in icd10.get("secondary_codes") or []:
        if isinstance(sec, dict):
            scode = icd10_mapper._normalize_code(sec.get("code"))
        else:
            scode = icd10_mapper._normalize_code(sec)
        if scode:
            raw_items.append((scode, False, approved or status == "AUTO_ACCEPT"))

    items: list[dict[str, Any]] = []
    seen: set[str] = set()
    for code, is_primary, confirmed in raw_items:
        if code in seen:
            continue
        if not icd10_mapper.is_valid_icd10(code):
            warnings.append(f"Excluded unverified/invalid ICD-10 code '{code}' from FHIR Bundle.")
            continue
        seen.add(code)
        items.append(
            {
                "code": code,
                "description": dictionary[code]["description"],
                "is_primary": is_primary,
                "confirmed": confirmed,
            }
        )
    return items


def _parse_medications(plan: dict[str, Any]) -> list[dict[str, Any]]:
    meds_raw = plan.get("prescribed_medications") or []
    if not isinstance(meds_raw, list):
        meds_raw = [meds_raw]

    parsed: list[dict[str, Any]] = []
    for item in meds_raw:
        if isinstance(item, dict):
            raw_name = str(item.get("name") or "").strip()
            dosage = str(item.get("dosage") or "").strip()
            freq = str(item.get("frequency") or "").strip()
            dur = str(item.get("duration") or "").strip()
        elif isinstance(item, str):
            raw_name = item.strip()
            dosage = freq = dur = ""
        else:
            continue

        if not raw_name:
            continue

        stt_corrected = "[STT-corrected]" in raw_name
        clean_name = re.sub(r"\s*\[STT-corrected\]\s*", " ", raw_name).strip()
        if not clean_name:
            continue

        dosage_parts = [p for p in (dosage, freq, dur) if p]
        parsed.append(
            {
                "name": clean_name,
                "dosage_text": ", ".join(dosage_parts),
                "stt_corrected": stt_corrected,
            }
        )
    return parsed


def build_fhir_bundle(
    soap_data: dict[str, Any],
    icd10: dict[str, Any] | None = None,
    snomed_findings: list[dict[str, Any]] | None = None,
    patient: dict[str, Any] | None = None,
    now: datetime | None = None,
) -> tuple[dict[str, Any], list[str]]:
    """
    Deterministically construct a SATUSEHAT-aligned Outpatient HL7 FHIR R4 Bundle.
    Returns (bundle_dict, build_warnings).
    """
    soap = soap_data if isinstance(soap_data, dict) else {}
    warnings: list[str] = []

    if now is None:
        now_dt = datetime.now(JAKARTA_TZ)
    elif now.tzinfo is None:
        now_dt = now.replace(tzinfo=JAKARTA_TZ)
    else:
        now_dt = now.astimezone(JAKARTA_TZ)

    start_dt = now_dt - timedelta(minutes=30)
    now_iso = now_dt.isoformat(timespec="seconds")
    start_iso = start_dt.isoformat(timespec="seconds")

    soap_hash = hashlib.sha256(
        json.dumps(soap, sort_keys=True, ensure_ascii=False, default=str).encode("utf-8")
    ).hexdigest()

    patient_info = patient if isinstance(patient, dict) else {}
    patient_nik = str(patient_info.get("nik") or "0000000000000000").strip()
    patient_ihs = str(patient_info.get("ihs_number") or patient_info.get("ihs") or "").strip()
    patient_name = str(patient_info.get("name") or "Pasien Demo").strip()

    patient_uuid = _deterministic_uuid(soap_hash, "Patient", 0)
    patient_full_url = f"urn:uuid:{patient_uuid}"
    encounter_uuid = _deterministic_uuid(soap_hash, "Encounter", 0)
    encounter_full_url = f"urn:uuid:{encounter_uuid}"

    # 1. Patient stub
    patient_identifiers: list[dict[str, Any]] = [
        {
            "use": "official",
            "system": "https://fhir.kemkes.go.id/id/nik",
            "value": patient_nik,
        }
    ]
    if patient_ihs:
        patient_identifiers.append(
            {
                "use": "official",
                "system": "https://fhir.kemkes.go.id/id/ihs-number",
                "value": patient_ihs,
            }
        )

    patient_resource: dict[str, Any] = {
        "resourceType": "Patient",
        "meta": {
            "tag": [
                {
                    "system": "http://terminology.hl7.org/CodeSystem/v3-ActReason",
                    "code": "HTEST",
                    "display": "test health data",
                }
            ]
        },
        "identifier": patient_identifiers,
        "name": [{"use": "official", "text": patient_name}],
    }
    if patient_info.get("gender") in ("male", "female", "other", "unknown"):
        patient_resource["gender"] = patient_info["gender"]
    if patient_info.get("birthDate"):
        patient_resource["birthDate"] = str(patient_info["birthDate"])

    entries: list[dict[str, Any]] = [
        _make_entry(
            patient_full_url,
            patient_resource,
            "Patient",
            if_none_exist=f"identifier=https://fhir.kemkes.go.id/id/nik|{patient_nik}",
        )
    ]

    # 2. ICD-10 Condition resources (created before Encounter so Encounter can reference them)
    icd10_items = _collect_icd10_items(icd10, warnings)
    icd10_condition_entries: list[dict[str, Any]] = []
    encounter_diagnoses: list[dict[str, Any]] = []

    for idx, item in enumerate(icd10_items):
        cond_uuid = _deterministic_uuid(soap_hash, "ConditionICD10", idx)
        cond_full_url = f"urn:uuid:{cond_uuid}"
        ver_code = "confirmed" if item["confirmed"] else "provisional"
        cond_resource: dict[str, Any] = {
            "resourceType": "Condition",
            "clinicalStatus": {
                "coding": [
                    {
                        "system": "http://terminology.hl7.org/CodeSystem/condition-clinical",
                        "code": "active",
                        "display": "Active",
                    }
                ]
            },
            "verificationStatus": {
                "coding": [
                    {
                        "system": "http://terminology.hl7.org/CodeSystem/condition-ver-status",
                        "code": ver_code,
                        "display": ver_code.capitalize(),
                    }
                ]
            },
            "category": [
                {
                    "coding": [
                        {
                            "system": "http://terminology.hl7.org/CodeSystem/condition-category",
                            "code": "encounter-diagnosis",
                            "display": "Encounter Diagnosis",
                        }
                    ]
                }
            ],
            "code": {
                "coding": [
                    {
                        "system": ICD10_SYSTEM,
                        "code": item["code"],
                        "display": item["description"],
                    }
                ],
                "text": item["description"],
            },
            "subject": {"reference": patient_full_url, "display": patient_name},
            "encounter": {"reference": encounter_full_url},
            "recordedDate": now_iso,
        }
        icd10_condition_entries.append(_make_entry(cond_full_url, cond_resource, "Condition"))
        encounter_diagnoses.append(
            {
                "condition": {
                    "reference": cond_full_url,
                    "display": f"{item['code']} - {item['description']}",
                },
                "use": {
                    "coding": [
                        {
                            "system": "http://terminology.hl7.org/CodeSystem/diagnosis-role",
                            "code": "DD",
                            "display": "Discharge diagnosis",
                        }
                    ]
                },
                "rank": idx + 1,
            }
        )

    # 3. Encounter (Ambulatory)
    encounter_resource: dict[str, Any] = {
        "resourceType": "Encounter",
        "identifier": [
            {
                "system": f"http://sys-ids.kemkes.go.id/encounter/{ORG_ID}",
                "value": f"ENC-{soap_hash[:12].upper()}",
            }
        ],
        "status": "finished",
        "class": {
            "system": "http://terminology.hl7.org/CodeSystem/v3-ActCode",
            "code": "AMB",
            "display": "ambulatory",
        },
        "subject": {"reference": patient_full_url, "display": patient_name},
        "participant": [
            {
                "type": [
                    {
                        "coding": [
                            {
                                "system": "http://terminology.hl7.org/CodeSystem/v3-ParticipationType",
                                "code": "ATND",
                                "display": "attender",
                            }
                        ]
                    }
                ],
                "individual": {"reference": PRACTITIONER_REF, "display": PRACTITIONER_DISPLAY},
            }
        ],
        "period": {"start": start_iso, "end": now_iso},
        "statusHistory": [
            {"status": "arrived", "period": {"start": start_iso, "end": start_iso}},
            {"status": "in-progress", "period": {"start": start_iso, "end": now_iso}},
            {"status": "finished", "period": {"start": now_iso, "end": now_iso}},
        ],
        "serviceProvider": {"reference": f"Organization/{ORG_ID}"},
    }
    if encounter_diagnoses:
        encounter_resource["diagnosis"] = encounter_diagnoses

    entries.append(_make_entry(encounter_full_url, encounter_resource, "Encounter"))
    entries.extend(icd10_condition_entries)

    # 4. Verified SNOMED-CT Findings
    subj = soap.get("subjective") if isinstance(soap.get("subjective"), dict) else {}
    raw_findings = (
        snomed_findings
        if snomed_findings is not None
        else (subj.get("clinical_findings_snomed") or [])
    )
    if not isinstance(raw_findings, list):
        raw_findings = []

    verified_snomed_count = 0
    unverified_snomed_count = 0
    cond_idx = 0
    obs_snomed_idx = 0

    for f in raw_findings:
        if not isinstance(f, dict):
            continue
        scode = terminology_verifier._clean_code(f.get("snomed_code"))
        is_verified = bool(f.get("verified")) and bool(scode) and terminology_verifier.is_verified_snomed_code(scode)
        if not is_verified or not scode:
            unverified_snomed_count += 1
            continue

        verified_snomed_count += 1
        sdisplay = str(f.get("display") or f.get("term") or scode).strip()
        text_label = str(f.get("local_term") or f.get("term") or sdisplay).strip()
        status = terminology_verifier._normalize_status(f.get("status", "present"))

        if status == "absent":
            obs_uuid = _deterministic_uuid(soap_hash, "ObservationSnomedAbsent", obs_snomed_idx)
            obs_snomed_idx += 1
            obs_res = {
                "resourceType": "Observation",
                "status": "final",
                "category": [
                    {
                        "coding": [
                            {
                                "system": "http://terminology.hl7.org/CodeSystem/observation-category",
                                "code": "exam",
                                "display": "Exam",
                            }
                        ]
                    }
                ],
                "code": {
                    "coding": [
                        {
                            "system": SNOMED_SYSTEM,
                            "code": scode,
                            "display": sdisplay,
                        }
                    ],
                    "text": text_label,
                },
                "subject": {"reference": patient_full_url, "display": patient_name},
                "encounter": {"reference": encounter_full_url},
                "effectiveDateTime": now_iso,
                "valueCodeableConcept": {
                    "coding": [
                        {
                            "system": SNOMED_SYSTEM,
                            "code": "2667000",
                            "display": "Absent",
                        }
                    ],
                    "text": "Absent",
                },
            }
            entries.append(_make_entry(f"urn:uuid:{obs_uuid}", obs_res, "Observation"))
        else:
            sc_uuid = _deterministic_uuid(soap_hash, "ConditionSnomed", cond_idx)
            cond_idx += 1
            sc_res = {
                "resourceType": "Condition",
                "clinicalStatus": {
                    "coding": [
                        {
                            "system": "http://terminology.hl7.org/CodeSystem/condition-clinical",
                            "code": "active",
                            "display": "Active",
                        }
                    ]
                },
                "category": [
                    {
                        "coding": [
                            {
                                "system": "http://terminology.hl7.org/CodeSystem/condition-category",
                                "code": "problem-list-item",
                                "display": "Problem List Item",
                            }
                        ]
                    }
                ],
                "code": {
                    "coding": [
                        {
                            "system": SNOMED_SYSTEM,
                            "code": scode,
                            "display": sdisplay,
                        }
                    ],
                    "text": text_label,
                },
                "subject": {"reference": patient_full_url, "display": patient_name},
                "encounter": {"reference": encounter_full_url},
                "recordedDate": now_iso,
            }
            entries.append(_make_entry(f"urn:uuid:{sc_uuid}", sc_res, "Condition"))

    if unverified_snomed_count > 0:
        warnings.append(
            f"Excluded {unverified_snomed_count} unverified SNOMED-CT finding(s) from FHIR Bundle."
        )

    # 5. LOINC Vital Signs Observations
    obj = soap.get("objective") if isinstance(soap.get("objective"), dict) else {}
    vitals = terminology_verifier.parse_vitals_to_loinc(obj.get("vital_signs"), warnings=warnings)
    if not vitals and obj.get("physical_exam_findings"):
        vitals = terminology_verifier.parse_vitals_to_loinc(
            obj.get("physical_exam_findings"), warnings=warnings
        )

    for idx, v in enumerate(vitals):
        v_uuid = _deterministic_uuid(soap_hash, "ObservationVital", idx)
        v_res = {
            "resourceType": "Observation",
            "identifier": [
                {
                    "system": f"http://sys-ids.kemkes.go.id/observation/{ORG_ID}",
                    "value": f"OBS-{soap_hash[:8].upper()}-{idx + 1}",
                }
            ],
            "status": "final",
            "category": [
                {
                    "coding": [
                        {
                            "system": "http://terminology.hl7.org/CodeSystem/observation-category",
                            "code": "vital-signs",
                            "display": "Vital Signs",
                        }
                    ]
                }
            ],
            "code": {
                "coding": [
                    {
                        "system": LOINC_SYSTEM,
                        "code": v["loinc"],
                        "display": v["display"],
                    }
                ],
                "text": v["display"],
            },
            "subject": {"reference": patient_full_url, "display": patient_name},
            "encounter": {"reference": encounter_full_url},
            "effectiveDateTime": now_iso,
            "valueQuantity": {
                "value": v["value"],
                "unit": v["unit_display"],
                "system": UCUM_SYSTEM,
                "code": v["unit"],
            },
        }
        entries.append(_make_entry(f"urn:uuid:{v_uuid}", v_res, "Observation"))

    # 6. MedicationRequest resources from Plan
    plan = soap.get("plan") if isinstance(soap.get("plan"), dict) else {}
    meds = _parse_medications(plan)
    for idx, med in enumerate(meds):
        m_uuid = _deterministic_uuid(soap_hash, "MedicationRequest", idx)
        med_concept: dict[str, Any] = {"text": med["name"]}
        kfa_hit = KFA_CODES.get(med["name"].lower())
        if kfa_hit:
            med_concept["coding"] = [
                {
                    "system": KFA_SYSTEM,
                    "code": kfa_hit[0],
                    "display": kfa_hit[1],
                }
            ]

        med_res: dict[str, Any] = {
            "resourceType": "MedicationRequest",
            "identifier": [
                {
                    "system": f"http://sys-ids.kemkes.go.id/prescription/{ORG_ID}",
                    "value": f"RX-{soap_hash[:8].upper()}-{idx + 1}",
                }
            ],
            "status": "active",
            "intent": "order",
            "medicationCodeableConcept": med_concept,
            "subject": {"reference": patient_full_url, "display": patient_name},
            "encounter": {"reference": encounter_full_url},
            "authoredOn": now_iso,
            "requester": {"reference": PRACTITIONER_REF, "display": PRACTITIONER_DISPLAY},
        }
        if med["dosage_text"]:
            med_res["dosageInstruction"] = [{"text": med["dosage_text"]}]
        if med["stt_corrected"]:
            med_res["note"] = [{"text": "Drug name STT-corrected; verify"}]

        entries.append(_make_entry(f"urn:uuid:{m_uuid}", med_res, "MedicationRequest"))

    bundle = {
        "resourceType": "Bundle",
        "type": "transaction",
        "timestamp": now_iso,
        "entry": entries,
    }
    return bundle, warnings


# ─────────────────────────────────────────────────────────────────────────────
#  Schema & Semantic Validation
# ─────────────────────────────────────────────────────────────────────────────
def _get_r4b_model_class(resource_type: str) -> Any:
    import fhir.resources.R4B as r4b  # lazy import

    if hasattr(r4b, "get_fhir_model_class"):
        return r4b.get_fhir_model_class(resource_type)
    mod = importlib.import_module(f"fhir.resources.R4B.{resource_type.lower()}")
    return getattr(mod, resource_type)


def _walk_semantic_checks(
    obj: Any,
    path: str,
    resource_type: str,
    entry_index: int,
    known_full_urls: set[str],
    errors: list[dict[str, Any]],
) -> None:
    if isinstance(obj, list):
        for i, item in enumerate(obj):
            _walk_semantic_checks(item, f"{path}[{i}]", resource_type, entry_index, known_full_urls, errors)
        return

    if not isinstance(obj, dict):
        return

    # Check urn:uuid references resolve
    ref = obj.get("reference")
    if isinstance(ref, str) and ref.startswith("urn:uuid:") and ref not in known_full_urls:
        errors.append(
            {
                "resource": resource_type,
                "index": entry_index,
                "path": f"{path}.reference" if path else "reference",
                "message": f"Unresolved urn:uuid reference '{ref}'",
            }
        )

    # Check coding objects inside 'coding' lists
    if "coding" in obj and isinstance(obj["coding"], list):
        for i, c in enumerate(obj["coding"]):
            cpath = f"{path}.coding[{i}]" if path else f"coding[{i}]"
            if not isinstance(c, dict) or not c.get("system") or not c.get("code"):
                errors.append(
                    {
                        "resource": resource_type,
                        "index": entry_index,
                        "path": cpath,
                        "message": "Coding must include non-empty 'system' and 'code'",
                    }
                )
                continue
            csys = str(c["system"])
            ccode = str(c["code"])
            if csys == ICD10_SYSTEM and not icd10_mapper.is_valid_icd10(ccode):
                errors.append(
                    {
                        "resource": resource_type,
                        "index": entry_index,
                        "path": cpath,
                        "message": f"ICD-10 code '{ccode}' is not in verified dictionary",
                    }
                )
            elif csys == SNOMED_SYSTEM and not terminology_verifier.is_verified_snomed_code(ccode):
                errors.append(
                    {
                        "resource": resource_type,
                        "index": entry_index,
                        "path": cpath,
                        "message": f"SNOMED-CT code '{ccode}' is not verified",
                    }
                )

    # Check valueQuantity UCUM unit code
    if "valueQuantity" in obj and isinstance(obj["valueQuantity"], dict):
        vq = obj["valueQuantity"]
        if vq.get("system") != UCUM_SYSTEM or not vq.get("code"):
            errors.append(
                {
                    "resource": resource_type,
                    "index": entry_index,
                    "path": f"{path}.valueQuantity" if path else "valueQuantity",
                    "message": "valueQuantity must include UCUM system and non-empty code",
                }
            )

    for k, v in obj.items():
        if k == "coding":
            continue
        sub_path = f"{path}.{k}" if path else k
        _walk_semantic_checks(v, sub_path, resource_type, entry_index, known_full_urls, errors)


def validate_bundle(bundle: dict[str, Any]) -> dict[str, Any]:
    """
    Validate a FHIR R4 Bundle against fhir.resources R4B Pydantic models + semantic checks.
    """
    errors: list[dict[str, Any]] = []
    warnings: list[str] = []
    schema_validated = False
    validator_label = "semantic-only"

    try:
        import fhir.resources
        from fhir.resources.R4B.bundle import Bundle
        from pydantic import ValidationError

        validator_label = f"fhir.resources {fhir.resources.__version__} (R4B models)"
        try:
            Bundle.model_validate(bundle)
        except ValidationError as ve:
            for err in ve.errors():
                errors.append(
                    {
                        "resource": "Bundle",
                        "index": -1,
                        "path": ".".join(str(p) for p in err.get("loc", [])),
                        "message": err.get("msg", "Validation error"),
                    }
                )

        for idx, entry in enumerate(bundle.get("entry") or []):
            res = entry.get("resource") if isinstance(entry, dict) else None
            if not isinstance(res, dict) or not res.get("resourceType"):
                errors.append(
                    {
                        "resource": "Unknown",
                        "index": idx,
                        "path": "resourceType",
                        "message": "Entry resource missing resourceType",
                    }
                )
                continue
            rt = str(res["resourceType"])
            try:
                model_cls = _get_r4b_model_class(rt)
                model_cls.model_validate(res)
            except ValidationError as ve:
                for err in ve.errors():
                    errors.append(
                        {
                            "resource": rt,
                            "index": idx,
                            "path": ".".join(str(p) for p in err.get("loc", [])),
                            "message": err.get("msg", "Validation error"),
                        }
                    )
            except Exception as exc:
                errors.append(
                    {
                        "resource": rt,
                        "index": idx,
                        "path": "",
                        "message": f"Failed to load R4B model for {rt}: {exc}",
                    }
                )

        schema_validated = True
    except ImportError as exc:
        warnings.append(f"fhir.resources unavailable ({exc}); ran semantic checks only.")

    # Semantic checks
    entries = bundle.get("entry") or []
    known_full_urls = {
        e["fullUrl"] for e in entries if isinstance(e, dict) and isinstance(e.get("fullUrl"), str)
    }
    for idx, entry in enumerate(entries):
        res = entry.get("resource") if isinstance(entry, dict) else None
        if isinstance(res, dict):
            rt = str(res.get("resourceType") or "Unknown")
            _walk_semantic_checks(res, "", rt, idx, known_full_urls, errors)

    return {
        "valid": len(errors) == 0,
        "schema_validated": schema_validated,
        "validator": validator_label,
        "errors": errors,
        "warnings": warnings,
    }


# ─────────────────────────────────────────────────────────────────────────────
#  Claim Readiness Bridge (Lightweight E-Klaim / Insurance Modelling Input)
# ─────────────────────────────────────────────────────────────────────────────
def build_claim_readiness(
    soap_data: dict[str, Any],
    icd10: dict[str, Any] | None,
    vitals: list[dict[str, Any]],
    findings: list[dict[str, Any]],
    meds: list[dict[str, Any]],
    patient: dict[str, Any] | None,
) -> dict[str, Any]:
    soap = soap_data if isinstance(soap_data, dict) else {}
    obj = soap.get("objective") if isinstance(soap.get("objective"), dict) else {}
    assess = soap.get("assessment") if isinstance(soap.get("assessment"), dict) else {}
    completeness_warnings: list[str] = []

    has_stated_dx = icd10_mapper._has_stated_diagnosis(soap)

    primary_obj: dict[str, Any] | None = None
    secondary_list: list[dict[str, Any]] = []
    primary_approved = False
    primary_verified = False
    primary_status = None
    primary_code = None

    if icd10 and isinstance(icd10, dict) and icd10.get("code"):
        dictionary = icd10_mapper.load_icd10_dictionary()
        p_code = icd10_mapper._normalize_code(icd10.get("code"))
        p_ver = icd10_mapper.is_valid_icd10(p_code)
        p_app = bool(icd10.get("approved"))
        p_stat = str(icd10.get("status") or "")
        primary_code = p_code
        primary_verified = p_ver
        primary_approved = p_app
        primary_status = p_stat
        primary_obj = {
            "code": p_code,
            "display": dictionary[p_code]["description"] if p_ver else (icd10.get("description") or ""),
            "verified": p_ver,
            "approved": p_app,
            "status": p_stat,
        }
        for sec in icd10.get("secondary_codes") or []:
            scode = icd10_mapper._normalize_code(sec.get("code") if isinstance(sec, dict) else sec)
            if scode and icd10_mapper.is_valid_icd10(scode):
                secondary_list.append(
                    {
                        "code": scode,
                        "display": dictionary[scode]["description"],
                        "verified": True,
                    }
                )

    has_confirmed_diagnosis = bool(
        has_stated_dx
        and primary_verified
        and (primary_approved or primary_status in ("AUTO_ACCEPT", "DOCTOR_SELECTED"))
    )

    verified_snomed_count = sum(
        1
        for f in findings
        if isinstance(f, dict)
        and f.get("verified") is True
        and terminology_verifier._clean_code(f.get("snomed_code"))
        and terminology_verifier.is_verified_snomed_code(f.get("snomed_code"))
    )
    unverified_snomed_count = sum(
        1
        for f in findings
        if isinstance(f, dict)
        and not (
            f.get("verified") is True
            and terminology_verifier._clean_code(f.get("snomed_code"))
            and terminology_verifier.is_verified_snomed_code(f.get("snomed_code"))
        )
    )

    if not vitals:
        completeness_warnings.append("No vital signs documented / parsed into LOINC.")
    if not (obj.get("physical_exam_findings") or []):
        completeness_warnings.append("No physical examination findings documented.")
    if not has_stated_dx:
        completeness_warnings.append("No definitive or working diagnosis stated in Assessment.")
    if not primary_obj:
        completeness_warnings.append("No ICD-10 diagnosis mapped.")
    else:
        if primary_status == "FLAG_FOR_REVIEW" and not primary_approved:
            completeness_warnings.append(
                f"Primary ICD-10 ({primary_code}) is FLAG_FOR_REVIEW and not yet clinician-approved."
            )
        if primary_code and primary_code.startswith("R"):
            completeness_warnings.append(
                f"Primary ICD-10 ({primary_code}) is an R-chapter symptom code; INA-CBG claim may require a definitive diagnosis."
            )
    if unverified_snomed_count > 0:
        completeness_warnings.append(
            f"{unverified_snomed_count} unverified SNOMED-CT finding(s) excluded from FHIR export."
        )
    p_info = patient if isinstance(patient, dict) else {}
    if not p_info.get("nik") and not p_info.get("ihs_number"):
        completeness_warnings.append("Patient identity uses demo NIK placeholder (0000000000000000).")

    return {
        "primary_icd10": primary_obj,
        "secondary_icd10": secondary_list,
        "has_confirmed_diagnosis": has_confirmed_diagnosis,
        "vitals_captured": [v["name"] for v in vitals],
        "verified_snomed_count": verified_snomed_count,
        "unverified_snomed_count": unverified_snomed_count,
        "medication_count": len(meds),
        "completeness_warnings": completeness_warnings,
        "ready_for_claim": bool(has_confirmed_diagnosis and primary_verified),
    }


def build_and_validate(
    soap_data: dict[str, Any],
    icd10: dict[str, Any] | None = None,
    snomed_findings: list[dict[str, Any]] | None = None,
    patient: dict[str, Any] | None = None,
    now: datetime | None = None,
) -> dict[str, Any]:
    """Build SATUSEHAT FHIR R4 Bundle, validate it, and compute claim_readiness."""
    bundle, build_warnings = build_fhir_bundle(
        soap_data=soap_data,
        icd10=icd10,
        snomed_findings=snomed_findings,
        patient=patient,
        now=now,
    )
    validation = validate_bundle(bundle)
    all_warnings = build_warnings + validation.get("warnings", [])

    resource_summary: dict[str, int] = {}
    for entry in bundle.get("entry") or []:
        rt = (entry.get("resource") or {}).get("resourceType")
        if rt:
            resource_summary[rt] = resource_summary.get(rt, 0) + 1

    soap = soap_data if isinstance(soap_data, dict) else {}
    obj = soap.get("objective") if isinstance(soap.get("objective"), dict) else {}
    subj = soap.get("subjective") if isinstance(soap.get("subjective"), dict) else {}
    plan = soap.get("plan") if isinstance(soap.get("plan"), dict) else {}

    vitals = terminology_verifier.parse_vitals_to_loinc(obj.get("vital_signs"))
    if not vitals and obj.get("physical_exam_findings"):
        vitals = terminology_verifier.parse_vitals_to_loinc(obj.get("physical_exam_findings"))
    findings = (
        snomed_findings
        if snomed_findings is not None
        else (subj.get("clinical_findings_snomed") or [])
    )
    if not isinstance(findings, list):
        findings = []
    meds = _parse_medications(plan)

    claim_readiness = build_claim_readiness(
        soap_data=soap,
        icd10=icd10,
        vitals=vitals,
        findings=findings,
        meds=meds,
        patient=patient,
    )

    return {
        "valid": validation["valid"],
        "schema_validated": validation["schema_validated"],
        "validator": validation["validator"],
        "errors": validation["errors"],
        "warnings": all_warnings,
        "resource_summary": resource_summary,
        "bundle": bundle,
        "claim_readiness": claim_readiness,
    }


# ─────────────────────────────────────────────────────────────────────────────
#  Self-Tests
# ─────────────────────────────────────────────────────────────────────────────
def run_self_tests() -> int:
    print("\n" + "=" * 78)
    print(" FHIR BUILDER & VALIDATOR: OFFLINE SELF-TESTS")
    print("=" * 78)

    prev_remote = os.environ.get("SNOMED_REMOTE_ENABLED")
    os.environ["SNOMED_REMOTE_ENABLED"] = "false"
    BENCHMARK_DIR.mkdir(exist_ok=True)
    checks: list[tuple[str, bool, str]] = []

    try:
        # (a) Full English CAR0003-like case
        soap_en = {
            "summary": "62yo male with progressive exertional dyspnea, orthopnea, bilateral leg swelling, history of MI.",
            "subjective": {
                "chief_complaint": "Shortness of breath for 2 months",
                "symptoms": ["Dyspnea on exertion", "Orthopnea", "Bilateral leg swelling"],
                "pertinent_negatives": ["Denies fever"],
                "clinical_findings_snomed": [
                    {"term": "Dyspnea on exertion", "local_term": "Dyspnea on exertion", "snomed_code": "60845006", "status": "present", "verified": True},
                    {"term": "Orthopnea", "local_term": "Orthopnea", "snomed_code": "62744007", "status": "present", "verified": True},
                    {"term": "Fever", "local_term": "Denies fever", "snomed_code": "386661006", "status": "absent", "verified": True},
                    {"term": "Mystery unverified finding", "local_term": "Mystery", "snomed_code": None, "status": "present", "verified": False},
                ],
            },
            "objective": {
                "vital_signs": "BP 150/95 mmHg, HR 102 bpm, RR 24/min, Temp 98.6 F, SpO2 91% on room air",
                "physical_exam_findings": ["Bilateral lower extremity edema"],
            },
            "assessment": {
                "diagnosis": ["Congestive heart failure"],
                "differential_diagnosis": ["Post-infarction cardiomyopathy"],
            },
            "plan": {
                "prescribed_medications": [
                    {"name": "Furosemide", "dosage": "40 mg", "frequency": "once daily", "duration": "30 days"}
                ],
            },
        }
        icd_en = {
            "code": "I50.0",
            "status": "AUTO_ACCEPT",
            "secondary_codes": [{"code": "I25.2"}],
        }
        res_en = build_and_validate(soap_en, icd10=icd_en)
        rs_en = res_en["resource_summary"]
        # 2 ICD-10 Conditions + 2 present SNOMED Conditions = 4 Conditions; 6 vitals + 1 absent SNOMED = 7 Observations
        cond_ok = rs_en.get("Condition") == 4
        obs_ok = rs_en.get("Observation") == 7
        med_ok = rs_en.get("MedicationRequest") == 1
        cr_en = res_en["claim_readiness"]
        checks.append(
            (
                "(a) Full EN case valid + counts + unverified excluded",
                res_en["valid"]
                and res_en["schema_validated"]
                and len(res_en["errors"]) == 0
                and cond_ok
                and obs_ok
                and med_ok
                and cr_en["ready_for_claim"] is True
                and cr_en["unverified_snomed_count"] == 1,
                f"valid={res_en['valid']}, summary={rs_en}, ready={cr_en['ready_for_claim']}, errors={res_en['errors']}",
            )
        )
        out_sample = BENCHMARK_DIR / "sample_bundle_en.fhir.json"
        with open(out_sample, "w", encoding="utf-8") as f:
            json.dump(res_en["bundle"], f, indent=2, ensure_ascii=False)

        # (b) Sparse case: chief complaint only, no ICD-10
        soap_sparse = {
            "subjective": {"chief_complaint": "Chest pain"},
            "objective": {"vital_signs": None, "physical_exam_findings": []},
            "assessment": {"diagnosis": []},
            "plan": {"prescribed_medications": []},
        }
        res_sp = build_and_validate(soap_sparse, icd10=None)
        rs_sp = res_sp["resource_summary"]
        checks.append(
            (
                "(b) Sparse case valid (Patient+Encounter only + warnings)",
                res_sp["valid"]
                and len(res_sp["errors"]) == 0
                and rs_sp == {"Patient": 1, "Encounter": 1}
                and res_sp["claim_readiness"]["ready_for_claim"] is False
                and len(res_sp["claim_readiness"]["completeness_warnings"]) >= 3,
                f"valid={res_sp['valid']}, summary={rs_sp}, warnings={res_sp['claim_readiness']['completeness_warnings']}",
            )
        )

        # (c) Bahasa Indonesia case with FLAG_FOR_REVIEW + approved=True
        soap_id = {
            "subjective": {
                "chief_complaint": "Pusing dan tekanan darah tinggi",
                "clinical_findings_snomed": [
                    {"term": "Dizziness", "local_term": "Pusing", "snomed_code": "404640003", "status": "present", "verified": True}
                ],
            },
            "objective": {
                "vital_signs": "TD 160/100 mmHg, Nadi 88x/menit, RR 20x/menit, Suhu 36,7°C, SpO2 98%",
                "physical_exam_findings": ["Akral hangat"],
            },
            "assessment": {"diagnosis": ["Hipertensi esensial"]},
            "plan": {"prescribed_medications": ["Amlodipin 5 mg 1x1"]},
        }
        icd_id = {"code": "I10", "status": "FLAG_FOR_REVIEW", "approved": True}
        res_id = build_and_validate(soap_id, icd10=icd_id)
        rs_id = res_id["resource_summary"]
        checks.append(
            (
                "(c) Bahasa Indonesia case valid + 6 vitals + 1 MedReq + ready_for_claim",
                res_id["valid"]
                and len(res_id["errors"]) == 0
                and rs_id.get("Observation") == 6
                and rs_id.get("MedicationRequest") == 1
                and res_id["claim_readiness"]["ready_for_claim"] is True,
                f"valid={res_id['valid']}, summary={rs_id}, ready={res_id['claim_readiness']['ready_for_claim']}",
            )
        )

        # (d) Negative test: invalid ICD-10 "I99.99X" excluded by builder AND rejected if injected
        res_neg_build = build_and_validate(soap_sparse, icd10={"code": "I99.99X", "status": "FLAG_FOR_REVIEW"})
        excluded_ok = res_neg_build["resource_summary"].get("Condition", 0) == 0 and any(
            "I99.99X" in w for w in res_neg_build["warnings"]
        )
        # Also inject directly into a bundle and assert validate_bundle catches it
        bad_bundle = json.loads(json.dumps(res_id["bundle"]))
        for e in bad_bundle["entry"]:
            if e["resource"]["resourceType"] == "Condition":
                for c in e["resource"]["code"]["coding"]:
                    if c["system"] == ICD10_SYSTEM:
                        c["code"] = "I99.99X"
                        break
        val_bad = validate_bundle(bad_bundle)
        rejected_ok = (val_bad["valid"] is False) and any("I99.99X" in er["message"] for er in val_bad["errors"])
        checks.append(
            (
                "(d) Negative test: invalid ICD-10 'I99.99X' excluded & caught by validator",
                excluded_ok and rejected_ok,
                f"excluded={excluded_ok}, caught_by_validator={rejected_ok}",
            )
        )
    finally:
        if prev_remote is None:
            os.environ.pop("SNOMED_REMOTE_ENABLED", None)
        else:
            os.environ["SNOMED_REMOTE_ENABLED"] = prev_remote

    failed = 0
    for name, ok, detail in checks:
        tag = "PASS" if ok else "FAIL"
        if not ok:
            failed += 1
        print(f"  [{tag}] {name}\n         {detail}")
    print("=" * 78 + "\n")
    return 1 if failed else 0


def main() -> None:
    parser = argparse.ArgumentParser(description="SATUSEHAT HL7 FHIR R4 Bundle Builder & Validator")
    parser.add_argument("--self-test", action="store_true", help="Run offline FHIR validation self-tests")
    args = parser.parse_args()

    if args.self_test:
        sys.exit(run_self_tests())
    parser.print_help()


if __name__ == "__main__":
    main()
