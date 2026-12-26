"""
icd10_mapper.py
===============
Grounded Cardiology ICD-10 Mapper using Gemini + PERKI ICD-10 Cardiovascular CSV
(367 entries) + curated WHO symptom R-codes, preserving backward compatibility
with jev_icd10_mapper.py's JSON interface.

Supports backend switching via ICD10_BACKEND=gemini|jev|auto (default: auto).
Never emits unverified / hallucinated ICD-10 codes.
"""

from __future__ import annotations

import argparse
import csv
import json
import os
import re
import sys
from pathlib import Path
from typing import Any

# Ensure UTF-8 output on Windows consoles
if hasattr(sys.stdout, "reconfigure"):
    sys.stdout.reconfigure(encoding="utf-8")

from dotenv import load_dotenv

import jev_icd10_mapper
import soap_extractor

SOURCE_DIR = Path(__file__).parent
load_dotenv(SOURCE_DIR / ".env")

ICD10_CSV = SOURCE_DIR / "icd10_cardiovascular.csv"
BENCHMARK_DIR = SOURCE_DIR / "benchmark_output"
CONFIDENCE_THRESHOLD = float(os.environ.get("ICD10_CONFIDENCE_THRESHOLD", "0.80"))

# Curated WHO ICD-10 symptom codes (R00.2 Palpitations is already in icd10_cardiovascular.csv).
# Note: R07.9 is ICD-10-CM only; WHO ICD-10 (SATUSEHAT / INA-CBG) uses R07.4.
CURATED_SYMPTOM_CODES: list[dict[str, str]] = [
    {
        "code": "R07.1",
        "description": "Chest pain on breathing",
        "level": "code",
        "parent": "R07",
        "source": "CURATED_SYMPTOM",
    },
    {
        "code": "R07.2",
        "description": "Precordial pain",
        "level": "code",
        "parent": "R07",
        "source": "CURATED_SYMPTOM",
    },
    {
        "code": "R07.3",
        "description": "Other chest pain",
        "level": "code",
        "parent": "R07",
        "source": "CURATED_SYMPTOM",
    },
    {
        "code": "R07.4",
        "description": "Chest pain, unspecified",
        "level": "code",
        "parent": "R07",
        "source": "CURATED_SYMPTOM",
    },
    {
        "code": "R06.0",
        "description": "Dyspnoea",
        "level": "code",
        "parent": "R06",
        "source": "CURATED_SYMPTOM",
    },
    {
        "code": "R55",
        "description": "Syncope and collapse",
        "level": "category",
        "parent": "R50-R69",
        "source": "CURATED_SYMPTOM",
    },
]

STAPLE_CODES = [
    "I10",
    "I11.9",
    "I20.0",
    "I20.9",
    "I21.9",
    "I25.1",
    "I25.2",
    "I30.9",
    "I48.91",
    "I50.0",
    "I50.1",
    "I50.9",
]

_DICTIONARY_CACHE: dict[str, dict[str, str]] | None = None

_CODER_SYSTEM_INSTRUCTION = (
    "You are a certified PERKI cardiology clinical coder using WHO ICD-10 (SATUSEHAT / INA-CBG).\n"
    "Given a structured SOAP clinical note and a list of CANDIDATE CODES, select the best primary "
    "ICD-10 code and optional secondary codes.\n\n"
    "STRICT RULES:\n"
    "1. Choose codes ONLY from the CANDIDATE CODES list provided in the user message, copied verbatim.\n"
    "2. Prefer the most specific 4-character code supported by the documentation (e.g., I50.0 over I50 "
    "when congestive heart failure is documented; I20.0 over I20 for unstable angina).\n"
    "3. Use symptom R-codes (e.g., R07.2, R07.4, R06.0, R00.2, R55) ONLY when no definitive or working "
    "cardiology diagnosis is stated in the Assessment.\n"
    "4. Include up to 4 secondary codes ONLY for comorbidities, prior conditions, or distinct documented "
    "findings explicitly present in the SOAP note (e.g., I25.2 Old myocardial infarction, I10 Hypertension).\n"
    "5. Write clinical_rationale in English (1-2 concise sentences referencing documented evidence).\n\n"
    "CONFIDENCE CALIBRATION GUIDE:\n"
    "- 0.85 - 1.00: The doctor explicitly states a working/final diagnosis matching the selected code.\n"
    "- 0.60 - 0.84: The doctor states the diagnosis as likely/suspected, or clinical evidence strongly supports it.\n"
    "- 0.30 - 0.59: Symptoms/history only, rule-out/uncertain without confirmed diagnosis, or no stated diagnosis.\n"
    "- 0.00 - 0.29: Insufficient or ambiguous documentation.\n\n"
    "Return ONLY valid JSON matching this schema:\n"
    "{\n"
    '  "primary": {"code": "I50.0", "confidence": 0.90, "rationale": "..."},\n'
    '  "secondary": [{"code": "I25.2", "confidence": 0.80, "rationale": "..."}],\n'
    '  "alternatives": [{"code": "I50.9", "confidence": 0.45}],\n'
    '  "clinical_rationale": "1-2 sentence summary in English"\n'
    "}"
)


def _normalize_code(code: Any) -> str:
    if code is None:
        return ""
    s = str(code).strip().upper()
    while s.endswith("."):
        s = s[:-1]
    return s


def _clean_csv_description(raw: str, desc: str) -> str:
    cleaned = re.sub(r"^\([^)]*\)\s*", "", (raw or "").strip()).strip()
    if cleaned:
        return cleaned
    return (desc or "").strip()


def load_icd10_dictionary() -> dict[str, dict[str, str]]:
    """Load PERKI cardiology ICD-10 categories/codes + curated WHO symptom codes."""
    global _DICTIONARY_CACHE
    if _DICTIONARY_CACHE is not None:
        return _DICTIONARY_CACHE

    if not ICD10_CSV.exists():
        raise FileNotFoundError(f"Missing ICD-10 knowledge base: {ICD10_CSV}")

    dictionary: dict[str, dict[str, str]] = {}
    with open(ICD10_CSV, encoding="utf-8-sig", newline="") as f:
        reader = csv.DictReader(f)
        for row in reader:
            level = (row.get("level") or "").strip().lower()
            if level not in ("category", "code"):
                continue
            code = _normalize_code(row.get("code"))
            raw_desc = (row.get("description") or "").strip()
            raw_col = (row.get("raw") or "").strip()
            clean_desc = _clean_csv_description(raw_col, raw_desc)
            if not code or not clean_desc:
                continue
            parent = _normalize_code(row.get("parent"))
            search_text = f"{raw_desc} {clean_desc}".strip()
            dictionary[code] = {
                "code": code,
                "description": clean_desc,
                "search_text": search_text,
                "level": level,
                "parent": parent,
                "source": "PERKI_CSV",
            }

    for item in CURATED_SYMPTOM_CODES:
        code = _normalize_code(item["code"])
        if code and code not in dictionary:
            extra_terms = " dyspnea shortness of breath" if code == "R06.0" else ""
            dictionary[code] = {
                "code": code,
                "description": item["description"],
                "search_text": f"{item['description']}{extra_terms}",
                "level": item["level"],
                "parent": _normalize_code(item["parent"]),
                "source": item["source"],
            }

    _DICTIONARY_CACHE = dictionary
    return _DICTIONARY_CACHE


def is_valid_icd10(code: Any) -> bool:
    """Exact match check against the loaded ICD-10 dictionary after normalization."""
    norm = _normalize_code(code)
    if not norm:
        return False
    return norm in load_icd10_dictionary()


def _expand_query_tokens(query: str) -> list[str]:
    q_lower = query.lower().strip()
    expanded = [q_lower]
    for id_term, en_term in jev_icd10_mapper.INDONESIAN_TO_ENGLISH_CARDIOLOGY:
        if id_term in q_lower:
            expanded.append(en_term.lower())
    tokens = re.findall(r"[a-z0-9.]+", " ".join(expanded))
    # Keep distinct tokens of length >= 2
    seen: set[str] = set()
    out: list[str] = []
    for tok in tokens:
        if len(tok) >= 2 and tok not in seen:
            seen.add(tok)
            out.append(tok)
    return out


def search_icd10(query: str, limit: int = 20) -> list[dict[str, str]]:
    """Bilingual (EN/ID) search across the PERKI ICD-10 dictionary + curated symptom codes."""
    if not query or not str(query).strip():
        return []

    dictionary = load_icd10_dictionary()
    q_norm = _normalize_code(query)
    tokens = _expand_query_tokens(str(query))

    scored: list[tuple[int, int, str, dict[str, str]]] = []
    for code, entry in dictionary.items():
        search_lower = entry["search_text"].lower()
        score = 0
        if q_norm and code == q_norm:
            score += 1000
        elif q_norm and code.startswith(q_norm):
            score += 400

        token_hits = 0
        for tok in tokens:
            if tok in search_lower or tok == code.lower():
                token_hits += 1
                score += 25 if len(tok) > 3 else 10
        if q_norm and q_norm.lower() in search_lower:
            score += 80

        if score > 0:
            # Prefer more specific codes slightly on tie, then alphabetical
            specificity = 1 if entry["level"] == "code" else 0
            scored.append((score, token_hits + specificity, code, entry))

    scored.sort(key=lambda x: (-x[0], -x[1], x[2]))
    return [
        {
            "code": entry["code"],
            "description": entry["description"],
            "level": entry["level"],
            "parent": entry["parent"],
            "source": entry["source"],
        }
        for _, _, _, entry in scored[: max(1, int(limit))]
    ]


def retrieve_candidates(soap_data: Any, max_candidates: int = 90) -> dict[str, str]:
    """Retrieve targeted ICD-10 candidates for Gemini selection."""
    dictionary = load_icd10_dictionary()
    norm_state = jev_icd10_mapper.normalize_and_expand_bilingual_soap(soap_data)

    assessment_text = norm_state.get("assessment", "").lower()
    full_text = " ".join(
        [
            assessment_text,
            norm_state.get("objective", "").lower(),
            norm_state.get("subjective", "").lower(),
            " ".join(norm_state.get("clinical_concepts_en", [])).lower(),
        ]
    )

    scored: list[tuple[int, str]] = []
    for code, entry in dictionary.items():
        tokens = [w for w in re.findall(r"\w+", entry["search_text"].lower()) if len(w) > 3]
        score = 0
        for tok in set(tokens):
            if tok in full_text:
                score += 2
            if tok in assessment_text:
                score += 3
        if code.lower() in full_text:
            score += 8
        if score > 0:
            scored.append((score, code))

    scored.sort(key=lambda x: (-x[0], x[1]))
    top_codes = [code for _, code in scored[:40]]

    # Build children map for category expansion
    children_by_parent: dict[str, list[str]] = {}
    for code, entry in dictionary.items():
        parent = entry.get("parent")
        if parent:
            children_by_parent.setdefault(parent, []).append(code)

    selected_order: list[str] = []
    seen: set[str] = set()

    def _add(c: str) -> None:
        if c in dictionary and c not in seen:
            seen.add(c)
            selected_order.append(c)

    # First ensure staples and curated R-codes + R00.2 are reserved
    staples_and_r = list(STAPLE_CODES) + [c["code"] for c in CURATED_SYMPTOM_CODES] + ["R00.2"]

    # Add top scored + children of categories + parents of subcodes
    for code in top_codes:
        _add(code)
        entry = dictionary[code]
        if entry["level"] == "category":
            for child in children_by_parent.get(code, []):
                _add(child)
        elif entry.get("parent"):
            _add(entry["parent"])
        if len(selected_order) >= max(10, max_candidates - len(staples_and_r)):
            break

    for c in staples_and_r:
        _add(c)

    # Trim if needed (preserving top items and staples)
    if len(selected_order) > max_candidates:
        selected_order = selected_order[:max_candidates]

    return {code: dictionary[code]["description"] for code in selected_order}


def _has_stated_diagnosis(soap_data: Any) -> bool:
    if not isinstance(soap_data, dict):
        return bool(str(soap_data or "").strip())
    assessment = soap_data.get("assessment")
    if isinstance(assessment, str):
        return bool(assessment.strip())
    if isinstance(assessment, dict):
        dx = assessment.get("diagnosis")
        if isinstance(dx, list):
            return any(bool(jev_icd10_mapper.flatten_soap_field(x).strip()) for x in dx)
        if isinstance(dx, str):
            return bool(dx.strip())
        return bool(dx)
    return False


def _format_soap_for_prompt(soap_data: Any, norm_state: dict[str, Any]) -> str:
    if not isinstance(soap_data, dict):
        return f"Clinical Summary:\n{norm_state.get('raw_assessment') or str(soap_data or '')}"

    s = soap_data.get("subjective")
    o = soap_data.get("objective")
    a = soap_data.get("assessment")

    parts: list[str] = []
    if isinstance(a, dict):
        parts.append(f"Assessment - Working Diagnosis: {jev_icd10_mapper.flatten_soap_field(a.get('diagnosis')) or '(none stated)'}")
        parts.append(f"Assessment - Differential Diagnosis: {jev_icd10_mapper.flatten_soap_field(a.get('differential_diagnosis')) or '(none)'}")
        parts.append(f"Assessment - Clinical Reasoning: {jev_icd10_mapper.flatten_soap_field(a.get('clinical_reasoning')) or '(none)'}")
    else:
        parts.append(f"Assessment: {jev_icd10_mapper.flatten_soap_field(a) or '(none stated)'}")

    if isinstance(s, dict):
        parts.append(f"Subjective - Chief Complaint: {jev_icd10_mapper.flatten_soap_field(s.get('chief_complaint')) or '(none)'}")
        parts.append(f"Subjective - HPI: {jev_icd10_mapper.flatten_soap_field(s.get('hpi_narrative')) or '(none)'}")
        parts.append(f"Subjective - Symptoms: {jev_icd10_mapper.flatten_soap_field(s.get('symptoms')) or '(none)'}")
        parts.append(f"Subjective - Pertinent Negatives: {jev_icd10_mapper.flatten_soap_field(s.get('pertinent_negatives')) or '(none)'}")
        parts.append(f"Subjective - Medical History: {jev_icd10_mapper.flatten_soap_field(s.get('medical_history')) or '(none)'}")
        parts.append(f"Subjective - Medications: {jev_icd10_mapper.flatten_soap_field(s.get('current_medications')) or '(none)'}")
    else:
        parts.append(f"Subjective: {jev_icd10_mapper.flatten_soap_field(s) or '(none)'}")

    if isinstance(o, dict):
        parts.append(f"Objective - Vitals: {jev_icd10_mapper.flatten_soap_field(o.get('vital_signs')) or '(none)'}")
        parts.append(f"Objective - Physical Exam: {jev_icd10_mapper.flatten_soap_field(o.get('physical_exam_findings')) or '(none)'}")
        parts.append(f"Objective - Labs/Ancillary: {jev_icd10_mapper.flatten_soap_field(o.get('lab_and_ancillary_results')) or '(none)'}")
    else:
        parts.append(f"Objective: {jev_icd10_mapper.flatten_soap_field(o) or '(none)'}")

    concepts = norm_state.get("clinical_concepts_en") or []
    if concepts:
        parts.append(f"Expanded Bilingual Clinical Concepts (EN): {', '.join(concepts)}")

    return "\n".join(parts)


def _deterministic_fallback_code(full_text: str, candidates: dict[str, str]) -> str:
    low = full_text.lower()
    if any(k in low for k in ("chest pain", "precordial", "nyeri dada", "sakit dada", "chest pressure")):
        if "R07.4" in candidates or is_valid_icd10("R07.4"):
            return "R07.4"
    if any(k in low for k in ("dyspnea", "dyspnoea", "shortness of breath", "breathless", "sesak")):
        if "R06.0" in candidates or is_valid_icd10("R06.0"):
            return "R06.0"
    for c in candidates:
        if is_valid_icd10(c):
            return c
    return "R07.4"


def _adapt_jev_result(res: dict[str, Any]) -> dict[str, Any]:
    out = dict(res)
    code = _normalize_code(out.get("code"))
    out["secondary_codes"] = out.get("secondary_codes", [])
    out["clinical_rationale"] = out.get("clinical_rationale", None)
    out["verified_in_dictionary"] = is_valid_icd10(code)
    out["backend"] = "jev"
    return out


def _map_with_gemini(soap_data: Any) -> dict[str, Any]:
    dictionary = load_icd10_dictionary()
    norm_state = jev_icd10_mapper.normalize_and_expand_bilingual_soap(soap_data)
    candidates = retrieve_candidates(soap_data, max_candidates=90)

    soap_summary = _format_soap_for_prompt(soap_data, norm_state)
    candidate_lines = "\n".join(f"{code} | {desc}" for code, desc in candidates.items())
    user_msg = (
        f"SOAP RECORD:\n{soap_summary}\n\n"
        f"CANDIDATE CODES ({len(candidates)} codes — choose ONLY from this list):\n"
        f"{candidate_lines}"
    )

    client = soap_extractor._client()
    try:
        resp = client.models.generate_content(
            model=soap_extractor.GEMINI_MODEL,
            contents=user_msg,
            config={
                "system_instruction": _CODER_SYSTEM_INSTRUCTION,
                "response_mime_type": "application/json",
                "temperature": 0,
            },
        )
    except Exception as exc:
        if soap_extractor.is_quota_error(exc):
            raise soap_extractor.GeminiQuotaError(
                f"Gemini rate limit or quota exceeded for {soap_extractor.GEMINI_MODEL}.",
                model=soap_extractor.GEMINI_MODEL,
                retry_after_seconds=soap_extractor.extract_retry_after_seconds(exc),
                raw_message=str(exc),
            ) from exc
        raise
    parsed = soap_extractor._parse_json(resp.text or "{}")

    rejected_codes: list[str] = []
    outside_candidates: list[str] = []

    primary_raw = parsed.get("primary") or {}
    primary_code = _normalize_code(primary_raw.get("code"))
    try:
        primary_conf = float(primary_raw.get("confidence", 0.0))
    except (TypeError, ValueError):
        primary_conf = 0.0

    # Verify alternatives upfront in case primary needs replacement
    alts_raw = parsed.get("alternatives") or []
    verified_alts: list[tuple[str, float]] = []
    for alt in alts_raw:
        if not isinstance(alt, dict):
            continue
        acode = _normalize_code(alt.get("code"))
        if not acode:
            continue
        try:
            aconf = float(alt.get("confidence", 0.0))
        except (TypeError, ValueError):
            aconf = 0.0
        if is_valid_icd10(acode):
            if acode not in candidates:
                outside_candidates.append(acode)
            verified_alts.append((acode, max(0.0, min(1.0, aconf))))
        else:
            rejected_codes.append(acode)

    # Hard verification of primary code
    if is_valid_icd10(primary_code):
        if primary_code not in candidates:
            outside_candidates.append(primary_code)
    else:
        if primary_code:
            rejected_codes.append(primary_code)
        if verified_alts:
            primary_code, alt_conf = verified_alts[0]
            primary_conf = min(alt_conf, 0.5)
        else:
            full_text = " ".join(
                [
                    norm_state.get("assessment", ""),
                    norm_state.get("subjective", ""),
                    norm_state.get("objective", ""),
                ]
            )
            primary_code = _deterministic_fallback_code(full_text, candidates)
            primary_conf = 0.2

    # Verify secondary codes (max 4, verified only, deduplicated against primary)
    secondary_codes: list[dict[str, Any]] = []
    seen_sec: set[str] = {primary_code}
    for sec in parsed.get("secondary") or []:
        if not isinstance(sec, dict):
            continue
        scode = _normalize_code(sec.get("code"))
        if not scode or scode in seen_sec:
            continue
        if is_valid_icd10(scode):
            seen_sec.add(scode)
            if scode not in candidates:
                outside_candidates.append(scode)
            try:
                sconf = float(sec.get("confidence", 0.5))
            except (TypeError, ValueError):
                sconf = 0.5
            sconf = round(max(0.0, min(1.0, sconf)), 3)
            secondary_codes.append(
                {
                    "code": scode,
                    "description": dictionary[scode]["description"],
                    "confidence": sconf,
                    "rationale": (sec.get("rationale") or "").strip(),
                    "verified_in_dictionary": True,
                }
            )
            if len(secondary_codes) >= 4:
                break
        else:
            rejected_codes.append(scode)

    # Deterministic confidence caps
    if not _has_stated_diagnosis(soap_data):
        primary_conf = min(primary_conf, 0.55)
    if primary_code.startswith("R"):
        primary_conf = min(primary_conf, 0.59)

    primary_conf = round(max(0.0, min(1.0, primary_conf)), 3)
    status = "AUTO_ACCEPT" if primary_conf >= CONFIDENCE_THRESHOLD else "FLAG_FOR_REVIEW"

    # Build top_probabilities (primary, secondaries, alternatives), top 5 descending
    probs: dict[str, float] = {primary_code: primary_conf}
    for sec in secondary_codes:
        probs.setdefault(sec["code"], sec["confidence"])
    for acode, aconf in verified_alts:
        probs.setdefault(acode, round(aconf, 3))
    top_probs = dict(sorted(probs.items(), key=lambda x: x[1], reverse=True)[:5])

    clinical_rationale = (
        (parsed.get("clinical_rationale") or "").strip()
        or (primary_raw.get("rationale") or "").strip()
        or None
    )

    result: dict[str, Any] = {
        "code": primary_code,
        "description": dictionary[primary_code]["description"],
        "confidence": primary_conf,
        "confidence_threshold": CONFIDENCE_THRESHOLD,
        "status": status,
        "mode": "GEMINI_GROUNDED",
        "detected_language": norm_state.get("detected_language", "en"),
        "clinical_concepts": norm_state.get("clinical_concepts_en", []),
        "top_probabilities": top_probs,
        "secondary_codes": secondary_codes,
        "clinical_rationale": clinical_rationale,
        "verified_in_dictionary": True,
        "rejected_codes": rejected_codes,
        "candidate_count": len(candidates),
        "backend": "gemini",
        "model": soap_extractor.GEMINI_MODEL,
    }
    if outside_candidates:
        result["outside_candidate_codes"] = sorted(set(outside_candidates))
    return result


def map_soap_to_icd10(
    soap_data: Any, backend: str | None = None, force_mock: bool = False
) -> dict[str, Any]:
    """
    Map a SOAP dictionary/object to verified ICD-10 codes.

    Args:
        soap_data: Structured SOAP dict or text.
        backend: "gemini", "jev", or "auto" (defaults to ICD10_BACKEND env or "auto").
        force_mock: If True, forces Jev local mock simulation directly.
    """
    if force_mock:
        res = jev_icd10_mapper.map_soap_to_icd10(soap_data, force_mock=True)
        return _adapt_jev_result(res)

    selected = (backend or os.environ.get("ICD10_BACKEND", "auto")).strip().lower()
    if selected not in ("gemini", "jev", "auto"):
        selected = "auto"

    if selected == "jev":
        res = jev_icd10_mapper.map_soap_to_icd10(soap_data, force_mock=False)
        return _adapt_jev_result(res)

    if selected == "auto" and jev_icd10_mapper.load_api_key():
        res = jev_icd10_mapper.map_soap_to_icd10(soap_data, force_mock=False)
        return _adapt_jev_result(res)

    # Gemini grounded backend
    try:
        return _map_with_gemini(soap_data)
    except soap_extractor.GeminiQuotaError:
        raise
    except Exception as exc:
        fallback = _adapt_jev_result(
            jev_icd10_mapper.map_soap_to_icd10(soap_data, force_mock=True)
        )
        fallback["mode"] = "MOCK_SIMULATION (Gemini unavailable)"
        fallback["fallback_reason"] = str(exc)
        return fallback


# ─────────────────────────────────────────────────────────────────────────────
#  CLI & Benchmarks
# ─────────────────────────────────────────────────────────────────────────────
def _run_car_cases() -> int:
    BENCHMARK_DIR.mkdir(exist_ok=True)
    cases = ["CAR0001", "CAR0002", "CAR0003", "CAR0004", "CAR0005"]
    results: list[dict[str, Any]] = []
    checks: list[tuple[str, bool, str]] = []

    print("\n" + "=" * 88)
    print(" GROUNDED ICD-10 MAPPER (GEMINI + PERKI CSV): CAR0001 - CAR0005 BENCHMARK")
    print("=" * 88)

    for cid in cases:
        soap = jev_icd10_mapper.build_car_case_soap(cid)
        res = map_soap_to_icd10(soap, backend="gemini")
        res["case_id"] = cid
        results.append(res)

        sec_str = ", ".join(s["code"] for s in res.get("secondary_codes", [])) or "-"
        print(
            f"{cid:7s} | {res['code']:6s} | {res['status']:15s} | "
            f"conf={res['confidence']:.3f} | verified={res['verified_in_dictionary']} | "
            f"sec=[{sec_str}] | {res['description']}"
        )
        if res.get("clinical_rationale"):
            print(f"        Rationale: {res['clinical_rationale']}")

    by_id = {r["case_id"]: r for r in results}

    c3 = by_id["CAR0003"]
    checks.append(
        (
            "CAR0003 == I50.0 AUTO_ACCEPT",
            c3["code"] == "I50.0" and c3["status"] == "AUTO_ACCEPT",
            f"got {c3['code']} {c3['status']} ({c3['confidence']})",
        )
    )
    for cid in ("CAR0001", "CAR0002"):
        r = by_id[cid]
        checks.append(
            (
                f"{cid} == FLAG_FOR_REVIEW",
                r["status"] == "FLAG_FOR_REVIEW",
                f"got {r['code']} {r['status']} ({r['confidence']})",
            )
        )
    all_verified = all(
        r.get("verified_in_dictionary") is True
        and all(s.get("verified_in_dictionary") is True for s in r.get("secondary_codes", []))
        for r in results
    )
    checks.append(
        (
            "All primary & secondary codes verified in dictionary",
            all_verified,
            "verified" if all_verified else "unverified code found",
        )
    )
    no_fallback = all(r.get("mode") == "GEMINI_GROUNDED" for r in results)
    checks.append(
        (
            "All ran via GEMINI_GROUNDED",
            no_fallback,
            ", ".join(r.get("mode", "") for r in results),
        )
    )

    out_path = BENCHMARK_DIR / "car_icd10_gemini.json"
    with open(out_path, "w", encoding="utf-8") as f:
        json.dump(results, f, indent=2, ensure_ascii=False)

    print("-" * 88)
    failed = 0
    for label, ok, detail in checks:
        tag = "PASS" if ok else "FAIL"
        if not ok:
            failed += 1
        print(f"  [{tag}] {label} ({detail})")
    print(f"Saved results to {out_path}")
    print("=" * 88 + "\n")
    return 1 if failed else 0


def _run_from_transcripts() -> int:
    BENCHMARK_DIR.mkdir(exist_ok=True)
    trans_dir = jev_icd10_mapper.CLEAN_TRANS_DIR
    cases = ["CAR0001", "CAR0002", "CAR0003", "CAR0004", "CAR0005"]
    results: list[dict[str, Any]] = []
    failed = 0

    print("\n" + "=" * 88)
    print(" FULL PIPELINE BENCHMARK: CLEAN TRANSCRIPTS -> SOAP -> GROUNDED ICD-10")
    print("=" * 88)

    for cid in cases:
        tpath = trans_dir / f"{cid}.txt"
        raw_text = tpath.read_text(encoding="utf-8")
        soap = soap_extractor.diarize_and_extract_soap_from_text(raw_text)
        if not soap:
            print(f"{cid:7s} | ERROR: SOAP extraction returned None")
            failed += 1
            continue
        res = map_soap_to_icd10(soap, backend="gemini")
        dx = soap.get("assessment", {}).get("diagnosis", [])
        sec_str = ", ".join(s["code"] for s in res.get("secondary_codes", [])) or "-"
        verified_ok = res.get("verified_in_dictionary") is True and all(
            s.get("verified_in_dictionary") is True for s in res.get("secondary_codes", [])
        )
        if not verified_ok:
            failed += 1
        print(
            f"{cid:7s} | {res['code']:6s} | {res['status']:15s} | "
            f"conf={res['confidence']:.3f} | verified={verified_ok} | "
            f"sec=[{sec_str}] | dx={dx}"
        )
        results.append(
            {
                "case_id": cid,
                "extracted_diagnosis": dx,
                "icd10": res,
            }
        )

    out_path = BENCHMARK_DIR / "car_icd10_from_transcripts.json"
    with open(out_path, "w", encoding="utf-8") as f:
        json.dump(results, f, indent=2, ensure_ascii=False)
    print(f"Saved transcript pipeline results to {out_path}")
    print("=" * 88 + "\n")
    return 1 if failed else 0


def main() -> None:
    parser = argparse.ArgumentParser(description="Grounded Cardiology ICD-10 Mapper (Gemini + PERKI CSV)")
    parser.add_argument("--test-car-cases", action="store_true", help="Run benchmark on CAR0001-CAR0005")
    parser.add_argument("--from-transcripts", action="store_true", help="Extract SOAP from CAR transcripts then map")
    parser.add_argument("--search", type=str, help="Search ICD-10 dictionary")
    parser.add_argument("--soap-file", type=str, help="Map a SOAP JSON file to ICD-10")
    parser.add_argument("--backend", type=str, default=None, help="gemini | jev | auto")
    args = parser.parse_args()

    if args.search:
        hits = search_icd10(args.search)
        print(json.dumps(hits, indent=2, ensure_ascii=False))
        return

    if args.soap_file:
        with open(args.soap_file, encoding="utf-8") as f:
            soap = json.load(f)
        res = map_soap_to_icd10(soap, backend=args.backend)
        print(json.dumps(res, indent=2, ensure_ascii=False))
        return

    if args.from_transcripts:
        sys.exit(_run_from_transcripts())

    if args.test_car_cases:
        sys.exit(_run_car_cases())

    parser.print_help()


if __name__ == "__main__":
    main()
