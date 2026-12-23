"""
terminology_verifier.py
=======================
Hybrid SNOMED-CT Verifier (local snomed_cardiology.csv + tx.fhir.org/r4 fallback
with 3s timeout, session cache, and 60s circuit breaker) + deterministic LOINC
vital-signs parser (EN & Bahasa Indonesia).

Never emits unverified AI-guessed SNOMED-CT codes.
"""

from __future__ import annotations

import argparse
import csv
import json
import os
import re
import sys
import time
from pathlib import Path
from typing import Any

import httpx

if hasattr(sys.stdout, "reconfigure"):
    sys.stdout.reconfigure(encoding="utf-8")

SOURCE_DIR = Path(__file__).parent
SNOMED_CSV = SOURCE_DIR / "snomed_cardiology.csv"

SNOMED_SYSTEM = "http://snomed.info/sct"
LOINC_SYSTEM = "http://loinc.org"
UCUM_SYSTEM = "http://unitsofmeasure.org"

_DEFAULT_TX_BASE = "https://tx.fhir.org/r4"
_TIMEOUT_SECONDS = 3.0
_CIRCUIT_COOLDOWN_SECONDS = 60.0

_CSV_CACHE: dict[str, Any] | None = None
_REMOTE_LOOKUP_CACHE: dict[str, dict[str, str] | None] = {}
_REMOTE_SEARCH_CACHE: dict[str, list[dict[str, Any]]] = {}
_REMOTE_VERIFIED_CODES: dict[str, str] = {}  # code -> display confirmed from tx.fhir.org
_CIRCUIT_OPEN_UNTIL: float = 0.0


def _get_tx_base() -> str:
    return (os.environ.get("SNOMED_TX_BASE") or _DEFAULT_TX_BASE).strip().rstrip("/")


def _is_remote_enabled() -> bool:
    val = os.environ.get("SNOMED_REMOTE_ENABLED", "true").strip().lower()
    return val not in ("false", "0", "no", "off")


def _reset_remote_state() -> None:
    """Reset caches and circuit breaker (intended for tests)."""
    global _CIRCUIT_OPEN_UNTIL
    _REMOTE_LOOKUP_CACHE.clear()
    _REMOTE_SEARCH_CACHE.clear()
    _REMOTE_VERIFIED_CODES.clear()
    _CIRCUIT_OPEN_UNTIL = 0.0


def _circuit_is_open() -> bool:
    return time.monotonic() < _CIRCUIT_OPEN_UNTIL


def _trip_circuit() -> None:
    global _CIRCUIT_OPEN_UNTIL
    _CIRCUIT_OPEN_UNTIL = time.monotonic() + _CIRCUIT_COOLDOWN_SECONDS


def _normalize_text(text: Any) -> str:
    if text is None:
        return ""
    s = str(text).lower().strip()
    s = re.sub(r"[^\w\s]", " ", s, flags=re.UNICODE)
    s = re.sub(r"\s+", " ", s).strip()
    return s


def _clean_code(code: Any) -> str | None:
    if code is None:
        return None
    s = str(code).strip()
    if not s or s.lower() in ("null", "none", "n/a", "na"):
        return None
    if re.fullmatch(r"\d{5,18}", s):
        return s
    return None


def reload_snomed_csv() -> dict[str, Any]:
    global _CSV_CACHE
    _CSV_CACHE = None
    return load_snomed_csv()


def load_snomed_csv() -> dict[str, Any]:
    """Load snomed_cardiology.csv and build normalized lookup + alias indices."""
    global _CSV_CACHE
    if _CSV_CACHE is not None:
        return _CSV_CACHE

    if not SNOMED_CSV.exists():
        raise FileNotFoundError(f"Missing SNOMED dictionary: {SNOMED_CSV}")

    rows_by_code: dict[str, dict[str, Any]] = {}
    finding_codes: dict[str, dict[str, Any]] = {}
    alias_index: dict[str, list[dict[str, Any]]] = {}

    with open(SNOMED_CSV, encoding="utf-8-sig", newline="") as f:
        reader = csv.DictReader(f)
        for row in reader:
            code = (row.get("snomed_code") or "").strip()
            pref = (row.get("preferred_term") or "").strip()
            cat = (row.get("category") or "").strip().lower()
            syns = [x.strip() for x in (row.get("synonyms") or "").split("|") if x.strip()]
            id_aliases = [x.strip() for x in (row.get("id_aliases") or "").split("|") if x.strip()]
            audited = (row.get("audited") or "false").strip().lower() == "true"

            if not code or not pref:
                continue

            entry = {
                "snomed_code": code,
                "preferred_term": pref,
                "category": cat,
                "synonyms": syns,
                "id_aliases": id_aliases,
                "audited": audited,
            }
            rows_by_code[code] = entry

            if cat == "qualifier":
                continue

            finding_codes[code] = entry
            all_terms = [(pref, "exact")] + [(s, "alias") for s in syns] + [(a, "alias") for a in id_aliases]
            for term_str, kind in all_terms:
                norm = _normalize_text(term_str)
                if not norm:
                    continue
                alias_index.setdefault(norm, []).append(
                    {
                        "code": code,
                        "preferred_term": pref,
                        "kind": kind,
                        "alias_norm": norm,
                    }
                )

    _CSV_CACHE = {
        "rows_by_code": rows_by_code,
        "finding_codes": finding_codes,
        "alias_index": alias_index,
    }
    return _CSV_CACHE


# ─────────────────────────────────────────────────────────────────────────────
#  Remote HL7 FHIR Terminology Server (tx.fhir.org/r4)
# ─────────────────────────────────────────────────────────────────────────────
def _parse_lookup_parameters(data: dict[str, Any]) -> tuple[str | None, bool]:
    display: str | None = None
    inactive = False
    for param in data.get("parameter") or []:
        name = param.get("name")
        if name == "display" and param.get("valueString"):
            display = str(param["valueString"]).strip()
        elif name == "property":
            sub = {p.get("name"): p for p in (param.get("part") or [])}
            prop_code = (sub.get("code") or {}).get("valueCode")
            if prop_code == "inactive":
                val_bool = (sub.get("value") or {}).get("valueBoolean")
                if val_bool is True:
                    inactive = True
    return display, inactive


def lookup_snomed_remote(code: str) -> dict[str, str] | None:
    """Lookup a SNOMED-CT concept via tx.fhir.org/r4 CodeSystem/$lookup (3s timeout)."""
    cleaned = _clean_code(code)
    if not cleaned:
        return None
    if cleaned in _REMOTE_LOOKUP_CACHE:
        return _REMOTE_LOOKUP_CACHE[cleaned]
    if not _is_remote_enabled() or _circuit_is_open():
        return None

    url = f"{_get_tx_base()}/CodeSystem/$lookup"
    params = {"system": SNOMED_SYSTEM, "code": cleaned}
    headers = {"Accept": "application/fhir+json"}

    try:
        with httpx.Client(timeout=_TIMEOUT_SECONDS) as client:
            resp = client.get(url, params=params, headers=headers)
        if resp.status_code == 404:
            _REMOTE_LOOKUP_CACHE[cleaned] = None
            return None
        if resp.status_code >= 500:
            _trip_circuit()
            return None
        if resp.status_code != 200:
            return None
        data = resp.json()
        display, inactive = _parse_lookup_parameters(data)
        if not display or inactive:
            _REMOTE_LOOKUP_CACHE[cleaned] = None
            return None
        hit = {"code": cleaned, "display": display}
        _REMOTE_LOOKUP_CACHE[cleaned] = hit
        _REMOTE_VERIFIED_CODES[cleaned] = display
        return hit
    except (httpx.TimeoutException, httpx.RequestError, ValueError):
        _trip_circuit()
        return None
    except Exception:
        _trip_circuit()
        return None


def _expand_snomed_remote(
    query: str,
    limit: int = 10,
    fhir_vs: str = "http://snomed.info/sct?fhir_vs=isa/404684003",
) -> list[dict[str, Any]]:
    q_clean = (query or "").strip()
    if not q_clean:
        return []
    cache_key = f"{fhir_vs}|{q_clean.lower()}|{limit}"
    if cache_key in _REMOTE_SEARCH_CACHE:
        return list(_REMOTE_SEARCH_CACHE[cache_key])
    if not _is_remote_enabled() or _circuit_is_open():
        return []

    url = f"{_get_tx_base()}/ValueSet/$expand"
    params = {"url": fhir_vs, "filter": q_clean, "count": str(max(1, min(limit, 25)))}
    headers = {"Accept": "application/fhir+json"}

    try:
        with httpx.Client(timeout=_TIMEOUT_SECONDS) as client:
            resp = client.get(url, params=params, headers=headers)
        if resp.status_code >= 500:
            _trip_circuit()
            return []
        if resp.status_code != 200:
            return []
        data = resp.json()
        contains = (data.get("expansion") or {}).get("contains") or []
        results: list[dict[str, Any]] = []
        for item in contains:
            code = _clean_code(item.get("code"))
            display = (item.get("display") or "").strip()
            if code and display:
                _REMOTE_VERIFIED_CODES[code] = display
                results.append(
                    {
                        "snomed_code": code,
                        "display": display,
                        "source": "tx.fhir.org",
                        "verified": True,
                    }
                )
        _REMOTE_SEARCH_CACHE[cache_key] = results
        return list(results)
    except (httpx.TimeoutException, httpx.RequestError, ValueError):
        _trip_circuit()
        return []
    except Exception:
        _trip_circuit()
        return []


def search_snomed(query: str, limit: int = 10, remote: bool = True) -> list[dict[str, Any]]:
    """Search local snomed_cardiology.csv first, then tx.fhir.org/r4 (deduplicated)."""
    if not query or not str(query).strip():
        return []

    data = load_snomed_csv()
    finding_codes = data["finding_codes"]
    q_raw = str(query).strip()
    q_norm = _normalize_text(q_raw)
    q_tokens = [t for t in q_norm.split() if len(t) >= 2]

    scored: list[tuple[int, str, dict[str, Any]]] = []
    for code, entry in finding_codes.items():
        pref_norm = _normalize_text(entry["preferred_term"])
        all_norms = [pref_norm] + [_normalize_text(s) for s in entry["synonyms"] + entry["id_aliases"]]
        score = 0
        if code == q_raw:
            score += 1000
        if q_norm and any(a == q_norm for a in all_norms):
            score += 500
        elif q_norm and any(a.startswith(q_norm) for a in all_norms):
            score += 200
        elif q_norm and any(q_norm in a for a in all_norms):
            score += 100
        if q_tokens:
            joined = " ".join(all_norms)
            hits = sum(1 for t in q_tokens if t in joined)
            if hits == len(q_tokens):
                score += 80
            elif hits > 0:
                score += hits * 20

        if score > 0:
            scored.append((score, entry["preferred_term"], entry))

    scored.sort(key=lambda x: (-x[0], x[1]))

    results: list[dict[str, Any]] = []
    seen_codes: set[str] = set()
    for _, _, entry in scored[:limit]:
        code = entry["snomed_code"]
        seen_codes.add(code)
        results.append(
            {
                "snomed_code": code,
                "display": entry["preferred_term"],
                "source": "local_csv",
                "verified": True,
            }
        )

    if remote and len(results) < limit and _is_remote_enabled() and not _circuit_is_open():
        rem_hits = _expand_snomed_remote(q_raw, limit=limit)
        for item in rem_hits:
            if item["snomed_code"] not in seen_codes:
                seen_codes.add(item["snomed_code"])
                results.append(item)
                if len(results) >= limit:
                    break

    return results[:limit]


# ─────────────────────────────────────────────────────────────────────────────
#  Finding Verification
# ─────────────────────────────────────────────────────────────────────────────
def _normalize_status(status: Any) -> str:
    s = _normalize_text(status)
    if s in ("absent", "denied", "negative", "tidak", "tidak ada", "menyangkal", "no"):
        return "absent"
    return "present"


def _match_local_aliases(term: str, local_term: str) -> tuple[str, str, str] | None:
    """Return (code, preferred_term, match_type) or None."""
    data = load_snomed_csv()
    alias_index = data["alias_index"]

    candidates = [_normalize_text(term), _normalize_text(local_term)]
    candidates = [c for c in candidates if c]
    if not candidates:
        return None

    # 1. Exact preferred_term or alias match
    for cand in candidates:
        hits = alias_index.get(cand)
        if hits:
            exact_hits = [h for h in hits if h["kind"] == "exact"]
            chosen = exact_hits[0] if exact_hits else hits[0]
            return chosen["code"], chosen["preferred_term"], chosen["kind"]

    # 2. Whole-word containment match: longest alias >= 4 chars wins
    best: tuple[int, str, str] | None = None
    for cand in candidates:
        for alias_norm, hits in alias_index.items():
            if len(alias_norm) < 4:
                continue
            if re.search(rf"\b{re.escape(alias_norm)}\b", cand):
                chosen = hits[0]
                if best is None or len(alias_norm) > best[0]:
                    best = (len(alias_norm), chosen["code"], chosen["preferred_term"])
    if best is not None:
        return best[1], best[2], "partial"

    return None


def verify_finding(finding: Any) -> dict[str, Any]:
    """
    Verify a clinical finding against snomed_cardiology.csv and tx.fhir.org/r4.
    Never emits unverified AI-guessed SNOMED-CT codes.
    """
    if isinstance(finding, str):
        raw_term = finding.strip()
        raw_local = raw_term
        raw_code = None
        raw_status = "present"
    elif isinstance(finding, dict):
        raw_term = str(finding.get("term") or "").strip()
        raw_local = str(finding.get("local_term") or "").strip()
        raw_code = finding.get("snomed_code")
        raw_status = finding.get("status", "present")
    else:
        raw_term = ""
        raw_local = ""
        raw_code = None
        raw_status = "present"

    ai_code = _clean_code(raw_code)
    status = _normalize_status(raw_status)
    data = load_snomed_csv()
    finding_codes = data["finding_codes"]

    # 1. Provided snomed_code exists in local CSV
    if ai_code and ai_code in finding_codes:
        entry = finding_codes[ai_code]
        return {
            "term": entry["preferred_term"],
            "local_term": raw_local or raw_term or entry["preferred_term"],
            "snomed_code": ai_code,
            "status": status,
            "display": entry["preferred_term"],
            "verified": True,
            "source": "local_csv",
            "match_type": "code",
            "ai_suggested_code": ai_code,
        }

    # 2. Provided snomed_code verified remotely via tx.fhir.org $lookup
    if ai_code:
        rem = lookup_snomed_remote(ai_code)
        if rem:
            return {
                "term": rem["display"],
                "local_term": raw_local or raw_term or rem["display"],
                "snomed_code": rem["code"],
                "status": status,
                "display": rem["display"],
                "verified": True,
                "source": "tx.fhir.org",
                "match_type": "remote_lookup",
                "ai_suggested_code": ai_code,
            }

    # 3. Match term / local_term against local CSV aliases
    local_match = _match_local_aliases(raw_term, raw_local)
    if local_match:
        m_code, m_pref, m_type = local_match
        return {
            "term": m_pref,
            "local_term": raw_local or raw_term or m_pref,
            "snomed_code": m_code,
            "status": status,
            "display": m_pref,
            "verified": True,
            "source": "local_csv",
            "match_type": m_type,
            "ai_suggested_code": ai_code,
        }

    # 4. Remote search on English term (exact normalized display match only)
    term_norm = _normalize_text(raw_term)
    if term_norm and _is_remote_enabled() and not _circuit_is_open():
        rem_hits = _expand_snomed_remote(raw_term, limit=10)
        for hit in rem_hits:
            if _normalize_text(hit["display"]) == term_norm:
                return {
                    "term": hit["display"],
                    "local_term": raw_local or raw_term,
                    "snomed_code": hit["snomed_code"],
                    "status": status,
                    "display": hit["display"],
                    "verified": True,
                    "source": "tx.fhir.org",
                    "match_type": "remote_search",
                    "ai_suggested_code": ai_code,
                }

    # 5. Clean unverified fallback — never emit unverified AI digits
    return {
        "term": raw_term or raw_local,
        "local_term": raw_local or raw_term,
        "snomed_code": None,
        "status": status,
        "display": None,
        "verified": False,
        "source": None,
        "match_type": "unverified",
        "ai_suggested_code": ai_code,
    }


def verify_findings(findings: Any) -> list[dict[str, Any]]:
    """Verify a list of clinical findings. Never raises."""
    if not findings or not isinstance(findings, list):
        return []
    verified_list: list[dict[str, Any]] = []
    for item in findings:
        try:
            verified_list.append(verify_finding(item))
        except Exception:
            if isinstance(item, dict):
                verified_list.append(
                    {
                        "term": str(item.get("term") or ""),
                        "local_term": str(item.get("local_term") or ""),
                        "snomed_code": None,
                        "status": _normalize_status(item.get("status", "present")),
                        "display": None,
                        "verified": False,
                        "source": None,
                        "match_type": "unverified",
                        "ai_suggested_code": _clean_code(item.get("snomed_code")),
                    }
                )
    return verified_list


def is_verified_snomed_code(code: Any, allow_remote: bool = False) -> bool:
    """Check whether a SNOMED code is in local CSV or remote verified caches (or remote lookup)."""
    cleaned = _clean_code(code)
    if not cleaned:
        return False
    data = load_snomed_csv()
    if cleaned in data["rows_by_code"]:
        return True
    if cleaned in _REMOTE_VERIFIED_CODES:
        return True
    cached = _REMOTE_LOOKUP_CACHE.get(cleaned)
    if cached is not None:
        return True
    if allow_remote:
        return lookup_snomed_remote(cleaned) is not None
    return False


def reverify_for_export(findings: Any) -> list[dict[str, Any]]:
    """
    Re-verify client-supplied SNOMED findings before FHIR export so client-side
    `verified` flags cannot be spoofed.
    """
    if not findings or not isinstance(findings, list):
        return []

    data = load_snomed_csv()
    rows_by_code = data["rows_by_code"]
    out: list[dict[str, Any]] = []

    for item in findings:
        if not isinstance(item, dict):
            continue
        code = _clean_code(item.get("snomed_code"))
        status = _normalize_status(item.get("status", "present"))
        raw_term = str(item.get("term") or "").strip()
        raw_local = str(item.get("local_term") or "").strip()

        verified_display: str | None = None
        source: str | None = None
        if code:
            if code in rows_by_code and rows_by_code[code]["category"] != "qualifier":
                verified_display = rows_by_code[code]["preferred_term"]
                source = "local_csv"
            elif code in _REMOTE_VERIFIED_CODES:
                verified_display = _REMOTE_VERIFIED_CODES[code]
                source = "tx.fhir.org"
            else:
                rem = lookup_snomed_remote(code)
                if rem:
                    verified_display = rem["display"]
                    source = "tx.fhir.org"

        if verified_display and code:
            out.append(
                {
                    "term": verified_display,
                    "local_term": raw_local or raw_term or verified_display,
                    "snomed_code": code,
                    "status": status,
                    "display": verified_display,
                    "verified": True,
                    "source": source,
                    "match_type": item.get("match_type") or "verified",
                    "ai_suggested_code": _clean_code(item.get("ai_suggested_code")),
                }
            )
        else:
            out.append(
                {
                    "term": raw_term or raw_local,
                    "local_term": raw_local or raw_term,
                    "snomed_code": None,
                    "status": status,
                    "display": None,
                    "verified": False,
                    "source": None,
                    "match_type": "unverified",
                    "ai_suggested_code": code or _clean_code(item.get("ai_suggested_code")),
                }
            )

    return out


# ─────────────────────────────────────────────────────────────────────────────
#  Deterministic LOINC Vitals Parser (EN & Bahasa Indonesia)
# ─────────────────────────────────────────────────────────────────────────────
_LOINC_VITALS_META = {
    "systolic_bp": ("8480-6", "Systolic blood pressure", "mm[Hg]", "mmHg"),
    "diastolic_bp": ("8462-4", "Diastolic blood pressure", "mm[Hg]", "mmHg"),
    "heart_rate": ("8867-4", "Heart rate", "/min", "beats/min"),
    "respiratory_rate": ("9279-1", "Respiratory rate", "/min", "breaths/min"),
    "body_temperature": ("8310-5", "Body temperature", "Cel", "°C"),
    "oxygen_saturation": (
        "59408-5",
        "Oxygen saturation in Arterial blood by Pulse oximetry",
        "%",
        "%",
    ),
}


def _vital_row(name: str, value: float | int, source_text: str) -> dict[str, Any]:
    loinc, display, ucum, unit_disp = _LOINC_VITALS_META[name]
    return {
        "name": name,
        "loinc": loinc,
        "display": display,
        "value": value,
        "unit": ucum,
        "unit_display": unit_disp,
        "source_text": source_text.strip(),
    }


def _flatten_vitals_input(vital_signs: Any) -> str:
    if vital_signs is None:
        return ""
    if isinstance(vital_signs, str):
        return vital_signs.strip()
    if isinstance(vital_signs, dict):
        parts = [
            f"{str(k).replace('_', ' ').strip()}: {v}"
            for k, v in vital_signs.items()
            if v not in (None, "")
        ]
        return ", ".join(parts)
    if isinstance(vital_signs, list):
        return ", ".join(_flatten_vitals_input(x) for x in vital_signs if x not in (None, ""))
    return str(vital_signs).strip()


def parse_vitals_to_loinc(
    vital_signs: Any, warnings: list[str] | None = None
) -> list[dict[str, Any]]:
    """
    Deterministically parse vital signs (EN or Bahasa Indonesia) into LOINC + UCUM rows.
    """
    text = _flatten_vitals_input(vital_signs)
    if not text:
        return []

    rows: list[dict[str, Any]] = []

    def _warn(msg: str) -> None:
        if warnings is not None:
            warnings.append(msg)

    # 1. Blood Pressure (Systolic / Diastolic)
    bp_match = re.search(
        r"\b(?:BP|TD|T\.D\.|tekanan\s+darah|blood\s+pressure)\s*[:=]?\s*(\d{2,3})\s*/\s*(\d{2,3})(?:\s*mm\s*hg)?",
        text,
        flags=re.IGNORECASE,
    )
    if not bp_match:
        bp_match = re.search(
            r"\b(\d{2,3})\s*/\s*(\d{2,3})\s*mm\s*hg\b",
            text,
            flags=re.IGNORECASE,
        )
    if bp_match:
        sbp = int(bp_match.group(1))
        dbp = int(bp_match.group(2))
        if 50 <= sbp <= 300 and 20 <= dbp <= 200 and sbp > dbp:
            rows.append(_vital_row("systolic_bp", sbp, bp_match.group(0)))
            rows.append(_vital_row("diastolic_bp", dbp, bp_match.group(0)))
        else:
            _warn(f"Dropped implausible BP reading '{bp_match.group(0).strip()}' ({sbp}/{dbp}).")

    # 2. Heart Rate
    hr_match = re.search(
        r"(?:\bHR\b|\bheart\s+rate\b|\bpulse\b|\bdenyut\s+nadi\b|\bfrekuensi\s+nadi\b|\bnadi\b|\bN\s*[:=])\s*[:=]?\s*(\d{2,3})(?:\s*(?:x/menit|x/m|x|bpm|/min|kali(?:/menit)?))?",
        text,
        flags=re.IGNORECASE,
    )
    if hr_match:
        hr = int(hr_match.group(1))
        if 20 <= hr <= 250:
            rows.append(_vital_row("heart_rate", hr, hr_match.group(0)))
        else:
            _warn(f"Dropped implausible HR reading '{hr_match.group(0).strip()}' ({hr}).")

    # 3. Respiratory Rate
    rr_match = re.search(
        r"(?:\bRR\b|\brespiratory\s+rate\b|\bresp(?:iration)?\b|\bfrekuensi\s+napas\b|\blaju\s+napas\b|\bpernapasan\b)\s*[:=]?\s*(\d{1,3})(?:\s*(?:x/menit|x/m|x|/min|bpm|kali(?:/menit)?))?",
        text,
        flags=re.IGNORECASE,
    )
    if rr_match:
        rr = int(rr_match.group(1))
        if 4 <= rr <= 80:
            rows.append(_vital_row("respiratory_rate", rr, rr_match.group(0)))
        else:
            _warn(f"Dropped implausible RR reading '{rr_match.group(0).strip()}' ({rr}).")

    # 4. Body Temperature
    temp_match = re.search(
        r"(?:(?:\btemperature\b|\btemp\b|\bsuhu\b)\s*[:=]?|(?:\bT|\bS)\s*[:=])\s*(\d{2,3}(?:[.,]\d{1,2})?)\s*(?:°\s*([CF])|deg\s*([CF])|\b([CF])\b)?",
        text,
        flags=re.IGNORECASE,
    )
    if temp_match:
        raw_num = temp_match.group(1).replace(",", ".")
        temp_val = float(raw_num)
        unit_char = (temp_match.group(2) or temp_match.group(3) or temp_match.group(4) or "").upper()
        if unit_char == "F" or temp_val > 45.0:
            temp_c = round((temp_val - 32.0) * 5.0 / 9.0, 1)
        else:
            temp_c = round(temp_val, 1)
        if 30.0 <= temp_c <= 45.0:
            rows.append(_vital_row("body_temperature", temp_c, temp_match.group(0)))
        else:
            _warn(f"Dropped implausible temperature '{temp_match.group(0).strip()}' ({temp_c} C).")

    # 5. Oxygen Saturation (SpO2)
    spo2_match = re.search(
        r"(?:\bSpO2\b|\bSpO₂\b|\bO2\s*sat(?:uration)?\b|\boxygen\s+saturation\b|\bsaturasi(?:\s+oksigen)?\b)\s*[:=]?\s*(\d{2,3}(?:[.,]\d+)?)\s*%?",
        text,
        flags=re.IGNORECASE,
    )
    if spo2_match:
        raw_spo2 = spo2_match.group(1).replace(",", ".")
        spo2_f = float(raw_spo2)
        spo2: int | float = int(spo2_f) if spo2_f.is_integer() else round(spo2_f, 1)
        if 50 <= spo2 <= 100:
            rows.append(_vital_row("oxygen_saturation", spo2, spo2_match.group(0)))
        else:
            _warn(f"Dropped implausible SpO2 reading '{spo2_match.group(0).strip()}' ({spo2}%).")

    return rows


# ─────────────────────────────────────────────────────────────────────────────
#  CSV Audit against tx.fhir.org/r4
# ─────────────────────────────────────────────────────────────────────────────
def _cosmetic_or_same_concept(expected: str, server_display: str, synonyms: list[str]) -> bool:
    exp_tokens = {w for w in _normalize_text(expected).split() if len(w) > 2}
    for syn in synonyms:
        exp_tokens |= {w for w in _normalize_text(syn).split() if len(w) > 2}
    srv_tokens = {w for w in _normalize_text(server_display).split() if len(w) > 2}
    if not exp_tokens or not srv_tokens:
        return True
    if exp_tokens & srv_tokens:
        return True
    # Common UK/US spelling variants (edema/oedema, dyspnea/dyspnoea, ischemia/ischaemia)
    exp_norm = _normalize_text(expected).replace("oe", "e").replace("ae", "e")
    srv_norm = _normalize_text(server_display).replace("oe", "e").replace("ae", "e")
    e_tok = {w for w in exp_norm.split() if len(w) > 2}
    s_tok = {w for w in srv_norm.split() if len(w) > 2}
    return bool(e_tok & s_tok)


def audit_csv() -> int:
    """Audit every row of snomed_cardiology.csv against tx.fhir.org/r4."""
    if not SNOMED_CSV.exists():
        print(f"ERROR: Missing {SNOMED_CSV}")
        return 1

    with open(SNOMED_CSV, encoding="utf-8-sig", newline="") as f:
        rows = list(csv.DictReader(f))

    tx_base = _get_tx_base()
    print(f"\nAuditing {len(rows)} SNOMED-CT rows against {tx_base} ...")

    # Probe connectivity first
    try:
        with httpx.Client(timeout=5.0) as client:
            probe = client.get(
                f"{tx_base}/CodeSystem/$lookup",
                params={"system": SNOMED_SYSTEM, "code": "29857009"},
                headers={"Accept": "application/fhir+json"},
            )
            if probe.status_code >= 500:
                raise RuntimeError(f"HTTP {probe.status_code}")
    except Exception as exc:
        print("\n" + "!" * 78)
        print(f"WARNING: Cannot reach {tx_base} ({exc}).")
        print("Keeping CSV rows with audited=false. Re-run --audit-csv when online.")
        print("!" * 78 + "\n")
        return 0

    audited_rows: list[dict[str, str]] = []
    passed = 0
    cosmetic_updated = 0
    replaced = 0
    dropped = 0
    network_errors = 0

    with httpx.Client(timeout=5.0) as client:
        for row in rows:
            code = (row.get("snomed_code") or "").strip()
            pref = (row.get("preferred_term") or "").strip()
            cat = (row.get("category") or "").strip().lower()
            syns = [x.strip() for x in (row.get("synonyms") or "").split("|") if x.strip()]
            id_aliases = (row.get("id_aliases") or "").strip()

            ok = False
            server_display: str | None = None
            inactive = False

            try:
                resp = client.get(
                    f"{tx_base}/CodeSystem/$lookup",
                    params={"system": SNOMED_SYSTEM, "code": code},
                    headers={"Accept": "application/fhir+json"},
                )
                if resp.status_code == 200:
                    server_display, inactive = _parse_lookup_parameters(resp.json())
                    if server_display and not inactive:
                        ok = True
            except Exception:
                network_errors += 1
                row["audited"] = "false"
                audited_rows.append(row)
                continue

            if ok and server_display and _cosmetic_or_same_concept(pref, server_display, syns):
                if server_display.strip() != pref:
                    if pref not in syns:
                        syns.append(pref)
                    row["preferred_term"] = server_display.strip()
                    row["synonyms"] = "|".join(syns)
                    cosmetic_updated += 1
                row["audited"] = "true"
                audited_rows.append(row)
                passed += 1
                continue

            # Code missing, inactive, or concept mismatch -> search ValueSet/$expand
            fhir_vs = (
                "http://snomed.info/sct?fhir_vs=isa/362981000"
                if cat == "qualifier"
                else "http://snomed.info/sct?fhir_vs=isa/404684003"
            )
            found_replacement: tuple[str, str] | None = None
            try:
                exp_resp = client.get(
                    f"{tx_base}/ValueSet/$expand",
                    params={"url": fhir_vs, "filter": pref, "count": "10"},
                    headers={"Accept": "application/fhir+json"},
                )
                if exp_resp.status_code == 200:
                    contains = (exp_resp.json().get("expansion") or {}).get("contains") or []
                    # Prefer exact case-insensitive match first, else concept-overlap match
                    for item in contains:
                        c = _clean_code(item.get("code"))
                        d = (item.get("display") or "").strip()
                        if c and d and _normalize_text(d) == _normalize_text(pref):
                            found_replacement = (c, d)
                            break
                    if not found_replacement:
                        for item in contains:
                            c = _clean_code(item.get("code"))
                            d = (item.get("display") or "").strip()
                            if c and d and _cosmetic_or_same_concept(pref, d, syns):
                                found_replacement = (c, d)
                                break
            except Exception:
                network_errors += 1

            if found_replacement:
                new_code, new_disp = found_replacement
                if pref != new_disp and pref not in syns:
                    syns.append(pref)
                print(f"  [REPLACED] {code} ({pref}) -> {new_code} ({new_disp})")
                row["snomed_code"] = new_code
                row["preferred_term"] = new_disp
                row["synonyms"] = "|".join(syns)
                row["id_aliases"] = id_aliases
                row["audited"] = "true"
                audited_rows.append(row)
                replaced += 1
                passed += 1
            else:
                print(f"  [DROPPED]  {code} ({pref}) — server_display={server_display!r}, inactive={inactive}")
                dropped += 1

    # Write updated CSV
    fieldnames = ["snomed_code", "preferred_term", "category", "synonyms", "id_aliases", "audited"]
    with open(SNOMED_CSV, "w", encoding="utf-8", newline="") as f:
        writer = csv.DictWriter(f, fieldnames=fieldnames)
        writer.writeheader()
        for r in audited_rows:
            writer.writerow({k: r.get(k, "") for k in fieldnames})

    reload_snomed_csv()
    print("\n" + "=" * 72)
    print(f"SNOMED CSV AUDIT SUMMARY:")
    print(f"  Total remaining : {len(audited_rows)}")
    print(f"  Audited true    : {passed}")
    print(f"  Cosmetic updates: {cosmetic_updated}")
    print(f"  Replaced codes  : {replaced}")
    print(f"  Dropped rows    : {dropped}")
    print(f"  Network errors  : {network_errors}")
    print("=" * 72 + "\n")
    return 0 if passed >= 80 else 1


# ─────────────────────────────────────────────────────────────────────────────
#  Offline Self-Tests
# ─────────────────────────────────────────────────────────────────────────────
def run_self_tests() -> int:
    print("\n" + "=" * 78)
    print(" TERMINOLOGY VERIFIER: OFFLINE SELF-TESTS")
    print("=" * 78)

    prev_remote = os.environ.get("SNOMED_REMOTE_ENABLED")
    prev_base = os.environ.get("SNOMED_TX_BASE")
    os.environ["SNOMED_REMOTE_ENABLED"] = "false"
    _reset_remote_state()

    checks: list[tuple[str, bool, str]] = []
    try:
        # 1. Code lookup
        r1 = verify_finding({"term": "chest pain", "local_term": "chest pain", "snomed_code": "29857009", "status": "present"})
        checks.append(("Code lookup 29857009", r1["verified"] is True and r1["snomed_code"] == "29857009" and r1["match_type"] == "code", str(r1)))

        # 2. English alias
        r2 = verify_finding({"term": "shortness of breath", "local_term": "shortness of breath", "snomed_code": None, "status": "present"})
        checks.append(("EN alias 'shortness of breath' -> 267036007", r2["verified"] is True and r2["snomed_code"] == "267036007", str(r2)))

        # 3. Indonesian aliases
        r3a = verify_finding({"term": "", "local_term": "sesak napas saat berbaring", "snomed_code": None, "status": "present"})
        checks.append(("ID alias 'sesak napas saat berbaring' -> 62744007", r3a["verified"] is True and r3a["snomed_code"] == "62744007", str(r3a)))

        r3b = verify_finding({"term": "", "local_term": "nyeri dada", "snomed_code": None, "status": "present"})
        checks.append(("ID alias 'nyeri dada' -> 29857009", r3b["verified"] is True and r3b["snomed_code"] == "29857009", str(r3b)))

        # 4. Partial match
        r4 = verify_finding({"term": "sharp left-sided chest pain", "local_term": "sharp left-sided chest pain", "snomed_code": None, "status": "present"})
        checks.append(("Partial match 'sharp left-sided chest pain'", r4["verified"] is True and r4["snomed_code"] in ("29857009", "71884009") and r4["match_type"] in ("alias", "partial"), str(r4)))

        # 5. Unknown term with fake AI code
        r5 = verify_finding({"term": "xylophone syndrome xyzzy", "local_term": "xylophone syndrome xyzzy", "snomed_code": "999999999", "status": "present"})
        checks.append(("Unknown term rejects fake code", r5["verified"] is False and r5["snomed_code"] is None and r5["ai_suggested_code"] == "999999999", str(r5)))

        # 6. Status normalization
        r6 = verify_finding({"term": "Fever", "local_term": "Tidak demam", "snomed_code": "386661006", "status": "menyangkal"})
        checks.append(("Status normalization 'menyangkal' -> absent", r6["status"] == "absent", str(r6)))

        # 7. Vitals EN (including F -> C conversion)
        w_en: list[str] = []
        v_en = parse_vitals_to_loinc("BP 150/95 mmHg, HR 102 bpm, RR 24/min, Temp 98.6 F, SpO2 91% on room air", warnings=w_en)
        temp_rows = [v for v in v_en if v["name"] == "body_temperature"]
        temp_ok = bool(temp_rows and abs(float(temp_rows[0]["value"]) - 37.0) <= 0.1 and temp_rows[0]["unit"] == "Cel")
        checks.append(("EN vitals (6 rows + F->C 37.0 Cel)", len(v_en) == 6 and temp_ok, f"count={len(v_en)}, temp={temp_rows}"))

        # 8. Vitals ID (comma decimal)
        v_id = parse_vitals_to_loinc("TD 130/80 mmHg, Nadi 88x/menit, RR 20x/menit, Suhu 37,5°C, SpO2 98%")
        checks.append(("ID vitals (6 rows)", len(v_id) == 6, f"count={len(v_id)}"))

        # 9. Implausible BP
        w_bad: list[str] = []
        v_bad = parse_vitals_to_loinc("BP 400/20 mmHg", warnings=w_bad)
        checks.append(("Implausible BP dropped with warning", len(v_bad) == 0 and len(w_bad) == 1, f"rows={len(v_bad)}, warnings={w_bad}"))

        # 10. None & dict inputs
        v_none = parse_vitals_to_loinc(None)
        v_dict = parse_vitals_to_loinc({"BP": "120/80", "HR": "72 bpm"})
        checks.append(("None->[] and dict->3 rows", v_none == [] and len(v_dict) == 3, f"none={v_none}, dict_count={len(v_dict)}"))

        # 10b. snake_case dict -> all 6 LOINC rows
        v_snake = parse_vitals_to_loinc({
            "blood_pressure": "124/78 mmHg",
            "heart_rate": "96 bpm",
            "respiratory_rate": "18/min",
            "temperature": "37.9 C",
            "oxygen_saturation": "98%",
        })
        snake_names = {r["name"] for r in v_snake}
        expected_names = {
            "systolic_bp", "diastolic_bp", "heart_rate",
            "respiratory_rate", "body_temperature", "oxygen_saturation",
        }
        checks.append((
            "snake_case dict->6 LOINC rows",
            len(v_snake) == 6 and snake_names == expected_names,
            f"count={len(v_snake)}, names={sorted(snake_names)}",
        ))

        # 11. Timeout + circuit breaker test (unroutable IP 10.255.255.1)
        os.environ["SNOMED_TX_BASE"] = "http://10.255.255.1"
        os.environ["SNOMED_REMOTE_ENABLED"] = "true"
        _reset_remote_state()
        t0 = time.monotonic()
        rem_res = lookup_snomed_remote("29857009")
        elapsed = time.monotonic() - t0
        checks.append(
            ("Timeout <= 3.6s & circuit breaker opens", rem_res is None and elapsed <= 3.6 and _circuit_is_open(), f"res={rem_res}, elapsed={elapsed:.2f}s, open={_circuit_is_open()}")
        )
    finally:
        if prev_remote is None:
            os.environ.pop("SNOMED_REMOTE_ENABLED", None)
        else:
            os.environ["SNOMED_REMOTE_ENABLED"] = prev_remote
        if prev_base is None:
            os.environ.pop("SNOMED_TX_BASE", None)
        else:
            os.environ["SNOMED_TX_BASE"] = prev_base
        _reset_remote_state()

    failed = 0
    for name, ok, detail in checks:
        tag = "PASS" if ok else "FAIL"
        if not ok:
            failed += 1
        print(f"  [{tag}] {name} -> {detail}")
    print("=" * 78 + "\n")
    return 1 if failed else 0


def main() -> None:
    parser = argparse.ArgumentParser(description="SNOMED-CT & LOINC Terminology Verifier")
    parser.add_argument("--self-test", action="store_true", help="Run offline unit tests")
    parser.add_argument("--audit-csv", action="store_true", help="Audit snomed_cardiology.csv against tx.fhir.org")
    parser.add_argument("--search", type=str, help="Search SNOMED-CT terms")
    args = parser.parse_args()

    if args.audit_csv:
        sys.exit(audit_csv())
    if args.self_test:
        sys.exit(run_self_tests())
    if args.search:
        print(json.dumps(search_snomed(args.search), indent=2, ensure_ascii=False))
        return

    parser.print_help()


if __name__ == "__main__":
    main()
