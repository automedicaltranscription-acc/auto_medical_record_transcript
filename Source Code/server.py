from typing_extensions import Type
import json, os, io, sys
from datetime import datetime, timedelta, timezone
from pathlib import Path

# Ensure UTF-8 output on Windows consoles
if hasattr(sys.stdout, "reconfigure"):
    sys.stdout.reconfigure(encoding="utf-8")

import bcrypt
import jwt
import pandas as pd
from fastapi import FastAPI, Request, Depends, HTTPException
from fastapi.responses import JSONResponse, PlainTextResponse, HTMLResponse, RedirectResponse, Response
from fastapi.staticfiles import StaticFiles
from pydantic import BaseModel
from dotenv import load_dotenv
from openpyxl import Workbook, load_workbook

# SOAP extraction lives in soap_extractor.py (no torch/whisper), so it imports cleanly
# on lightweight Vercel/Render deployments as well as locally.
from soap_extractor import (
    GEMINI_MODEL,
    GeminiQuotaError,
    diarize_and_extract_soap_from_text,
    merge_soap_with_doctor_notes,
    _flatten,
    _format_item,
    _cell_value,
    _ensure_schema,
)


def _quota_error_response(exc: GeminiQuotaError) -> JSONResponse:
    """Return a structured HTTP 429 response so the frontend can show a warning modal."""
    payload = {
        "error": f"AI model rate limit or quota reached ({exc.model}).",
        "error_code": "LLM_RATE_LIMIT",
        "model": exc.model,
        "retry_after_seconds": exc.retry_after_seconds,
        "detail": exc.raw_message,
    }
    headers = (
        {"Retry-After": str(exc.retry_after_seconds)}
        if exc.retry_after_seconds
        else {}
    )
    return JSONResponse(status_code=429, content=payload, headers=headers)

# ─────────────────────────────────────────────
#  Configuration
# ─────────────────────────────────────────────
load_dotenv()
JWT_SECRET   = os.environ.get("JWT_SECRET_KEY", "change-me-in-env")
JWT_ALGO     = "HS256"
JWT_EXPIRY   = timedelta(hours=12)       # re-login every 12 hours
USERS_FILE   = Path(__file__).parent / "users.json"
COOKIE_NAME  = "stt_session"

# ── Login toggle ──────────────────────────────────────────────────────────────
# Set ENABLE_LOGIN=false in .env to bypass the login page entirely.
# Set ENABLE_LOGIN=true  to enforce login with demo/premium accounts.
ENABLE_LOGIN = os.environ.get("ENABLE_LOGIN", "true").strip().lower() == "true"
print(f"[Config] Login required : {ENABLE_LOGIN}")

# Optional fixed expiry date for demo accounts (Vercel-compatible — no disk writes).
# Format: YYYY-MM-DD  e.g. "2026-08-21"
# Leave unset or empty for no expiry.
DEMO_EXPIRES_AT = os.environ.get("DEMO_EXPIRES_AT", "").strip()
if DEMO_EXPIRES_AT:
    print(f"[Config] Demo expires at : {DEMO_EXPIRES_AT}")
else:
    print("[Config] Demo expires at : (no expiry set)")

app = FastAPI(title="Medical STT Live API")

# Serve the static files (HTML, CSS, JS)
_STATIC_DIR = Path(__file__).parent / "static"
app.mount("/static", StaticFiles(directory=_STATIC_DIR), name="static")


# ─────────────────────────────────────────────
#  User store helpers
# ─────────────────────────────────────────────

# Default users — pre-hashed with bcrypt.
# These are the credentials used if users.json does not exist yet
# (e.g. on a fresh Render deployment where the file isn't committed to git).
_DEFAULT_USERS = {
    "demo_user": {
        "password_hash": "$2b$12$vgZZk6.95gQ1EFre3e65b.7gr7I3ymTqNWoiSMh.tn3fwkVLfg0ki",
        "role": "demo",
        "first_login": None,
        "expires_days": 7,
    },
    "premium_user": {
        "password_hash": "$2b$12$JTgyms30l69cPe38qwT/XeehkOp9rzGg6BGeWx.I3Qm5k/ht2OlNu",
        "role": "premium",
        "first_login": None,
        "expires_days": None,
    },
}

# ── In-memory fallback for read-only filesystems (e.g. Vercel) ───────────────
# When users.json cannot be written to disk, we keep users in this dict.
# Login still works; state just doesn't persist across serverless cold starts.
_USERS_IN_MEMORY: bool = False
_users_cache: dict = {}

def _ensure_users_file() -> None:
    """Create users.json with default credentials if it doesn't exist.
    On read-only filesystems (Vercel), falls back to an in-memory store.
    """
    global _USERS_IN_MEMORY, _users_cache
    if not USERS_FILE.exists():
        print(f"[Auth] users.json not found — creating with default accounts at {USERS_FILE}")
        try:
            with open(USERS_FILE, "w", encoding="utf-8") as f:
                json.dump(_DEFAULT_USERS, f, indent=2)
            print("[Auth] users.json created [OK]")
        except OSError:
            # Read-only filesystem (Vercel) — use in-memory store instead
            print("[Auth] Read-only filesystem — using in-memory user store (Vercel mode).")
            _USERS_IN_MEMORY = True
            _users_cache = json.loads(json.dumps(_DEFAULT_USERS))  # deep copy
    else:
        print(f"[Auth] users.json found at {USERS_FILE}")

_ensure_users_file()  # Run at import time


def _load_users() -> dict:
    if _USERS_IN_MEMORY:
        return dict(_users_cache)  # return a copy
    with open(USERS_FILE, "r", encoding="utf-8") as f:
        return json.load(f)


def _save_users(users: dict) -> None:
    global _users_cache
    if _USERS_IN_MEMORY:
        _users_cache = users  # update in-memory (won't persist across cold starts)
        return
    with open(USERS_FILE, "w", encoding="utf-8") as f:
        json.dump(users, f, indent=2)


# ─────────────────────────────────────────────
#  Auth helpers
# ─────────────────────────────────────────────
def _issue_token(username: str, role: str) -> str:
    payload = {
        "sub": username,
        "role": role,
        "exp": datetime.now(timezone.utc) + JWT_EXPIRY,
        "iat": datetime.now(timezone.utc),
    }
    return jwt.encode(payload, JWT_SECRET, algorithm=JWT_ALGO)


def _verify_token(token: str) -> dict | None:
    try:
        return jwt.decode(token, JWT_SECRET, algorithms=[JWT_ALGO])
    except jwt.PyJWTError:
        return None


def get_current_user(request: Request) -> dict:
    """FastAPI dependency — returns the decoded JWT payload or raises 401.
    When ENABLE_LOGIN is False, always passes through as a guest user.
    """
    if not ENABLE_LOGIN:
        return {"sub": "guest", "role": "premium"}
    token = request.cookies.get(COOKIE_NAME)
    if not token:
        raise HTTPException(status_code=401, detail="Not authenticated")
    payload = _verify_token(token)
    if payload is None:
        raise HTTPException(status_code=401, detail="Session expired")
    return payload


# ─────────────────────────────────────────────
#  Pydantic models
# ─────────────────────────────────────────────
class LoginRequest(BaseModel):
    username: str
    password: str


class AnalyzeRequest(BaseModel):
    text: str = ""
    doctor_notes: str | None = ""


class CSVRequest(BaseModel):
    soap_data: dict

class ExcelExportRequest(BaseModel):
    soap_data: dict
    raw_transcript: str | None = ""
    doctor_notes: str | None = ""
    icd10: dict | None = None
    source_name: str | None = "live_recording"


class UpdateSoapNotesRequest(BaseModel):
    soap_data: dict | None = None
    doctor_notes: str = ""
    raw_transcript: str | None = ""


# ─────────────────────────────────────────────
#  Auth routes
# ─────────────────────────────────────────────
@app.get("/login")
async def login_page():
    with open(Path(__file__).parent / "static" / "login.html", "r", encoding="utf-8") as f:
        return HTMLResponse(content=f.read())


@app.post("/api/login")
async def api_login(body: LoginRequest):
    users = _load_users()
    user_data = users.get(body.username)

    # --- Validate credentials ---
    if user_data is None:
        raise HTTPException(status_code=401, detail="Invalid username or password.")

    pw_bytes = body.password.encode("utf-8")
    stored_hash = user_data["password_hash"].encode("utf-8")
    if not bcrypt.checkpw(pw_bytes, stored_hash):
        raise HTTPException(status_code=401, detail="Invalid username or password.")

    # --- Check demo account expiry ---
    # Expiry is controlled by the DEMO_EXPIRES_AT environment variable (YYYY-MM-DD).
    # This avoids writing to disk, which is not possible on Vercel's read-only filesystem.
    # Leave DEMO_EXPIRES_AT unset for no expiry.
    role = user_data["role"]
    if role == "demo" and DEMO_EXPIRES_AT:
        try:
            expiry_dt = datetime.fromisoformat(DEMO_EXPIRES_AT).replace(tzinfo=timezone.utc)
            if datetime.now(timezone.utc) >= expiry_dt:
                # Return a generic 401 — indistinguishable from wrong credentials
                raise HTTPException(status_code=401, detail="Invalid username or password.")
        except ValueError:
            # Invalid date format in env var — ignore, no expiry enforced
            print(f"[Auth] WARNING: DEMO_EXPIRES_AT='{DEMO_EXPIRES_AT}' is not a valid date (expected YYYY-MM-DD). Expiry skipped.")

    # --- Issue token ---
    token = _issue_token(body.username, role)
    response = JSONResponse({"message": "Login successful", "role": role})
    response.set_cookie(
        key=COOKIE_NAME,
        value=token,
        httponly=True,
        secure=True,        # Vercel always serves over HTTPS
        samesite="lax",
        max_age=int(JWT_EXPIRY.total_seconds()),
    )
    return response


@app.post("/api/logout")
async def api_logout():
    response = JSONResponse({"message": "Logged out"})
    response.delete_cookie(COOKIE_NAME)
    return response


# ─────────────────────────────────────────────
#  Protected routes
# ─────────────────────────────────────────────
@app.get("/")
async def root(request: Request):
    """Redirect root → login if not authenticated, else → /app.
    When ENABLE_LOGIN is False, serves the app directly.
    """
    if not ENABLE_LOGIN:
        with open(Path(__file__).parent / "static" / "index.html", "r", encoding="utf-8") as f:
            return HTMLResponse(content=f.read())
    token = request.cookies.get(COOKIE_NAME)
    if token and _verify_token(token):
        return RedirectResponse(url="/app")
    return RedirectResponse(url="/login")


@app.get("/app")
async def main_app(_user: dict = Depends(get_current_user)):
    with open(Path(__file__).parent / "static" / "index.html", "r", encoding="utf-8") as f:
        return HTMLResponse(content=f.read())


@app.post("/api/analyze")
async def analyze_text(request: AnalyzeRequest, _user: dict = Depends(get_current_user)):
    """
    Takes the raw transcript text from the frontend, sends it to Gemini for
    Diarization and SOAP extraction, verifies SNOMED-CT findings, and returns JSON.
    """
    doctor_notes = (request.doctor_notes or "").strip()
    if not request.text.strip() and not doctor_notes:
        return JSONResponse(status_code=400, content={"error": "Empty text provided"})

    try:
        result = diarize_and_extract_soap_from_text(request.text, doctor_notes=doctor_notes)
    except GeminiQuotaError as exc:
        return _quota_error_response(exc)

    if result is None:
        return JSONResponse(status_code=500, content={"error": "Failed to extract SOAP report."})

    try:
        subj = result.get("subjective")
        if isinstance(subj, dict):
            raw_snomed = subj.get("clinical_findings_snomed") or []
            subj["clinical_findings_snomed"] = verify_findings(raw_snomed)
    except Exception as _se:
        print(f"[SNOMED] Verification skipped due to error: {_se}")

    return result


@app.post("/api/download_csv")
async def download_csv(request: CSVRequest, _user: dict = Depends(get_current_user)):
    """
    Takes the structured SOAP JSON, flattens it using our existing pipeline logic,
    and returns a raw CSV string for the frontend to download.
    """
    soap_dict = request.soap_data
    # Remove diarized_segments for the flat CSV report
    soap_clean = {k: v for k, v in soap_dict.items() if k != "diarized_segments"}

    # Flatten using pandas (same logic as in save_results)
    flat = pd.json_normalize(soap_clean, sep=".")
    flat = _flatten(flat)

    # We don't have an audio file name for live STT, so use 'live_recording'
    flat.insert(0, "audio_file", "live_recording")

    # Convert to CSV string
    output = io.StringIO()
    flat.to_csv(output, index=False)

    return PlainTextResponse(content=output.getvalue(), media_type="text/csv")


#New feature code by hand. Move from csv to xlsx as output file
#Feature 1
@app.post ("/api/download_excel")
def download_excel(request: ExcelExportRequest, _user:dict = Depends(get_current_user)):
    
    wb = Workbook()
    ws_soap = wb.active
    ws_soap.title = "SOAP_Report" #makes 1st page (soap report)

    ws_dialogue = wb.create_sheet(title="Consultation_Dialogue") #makes 2nd page (consulation dialogue)
    ws_coding = wb.create_sheet(title="Terminology_Coding") #makes 3rd page (icd 10 code result)

    #Sheet 1 (SOAP Report)
    ws_soap.append(["Section", "Field", "Value"])

    source_name = (request.source_name or "live_recording").strip() or "live_recording"
    ws_soap.append(["Metadata", "source_name", source_name])
    ws_soap.append(["Metadata", "saved_at", datetime.now(timezone.utc).isoformat(timespec="seconds")])
    ws_soap.append(["Metadata", "doctor_notes", _cell_value(request.doctor_notes or "").strip()])

    soap_dict = request.soap_data

    subj = soap_dict.get("subjective") or {} #what does this output? maybe {chief_complaint: "blablabla", hpi_narrative: "blablabla"} ?
    obj = soap_dict.get("objective") or {}
    asmt = soap_dict.get("assessment") or {}
    plan = soap_dict.get("plan") or {}

    sections = [
        ("Overview", soap_dict, [
            "summary",
            "encounter_type",
            "extraction_confidence",
            "additional_notes",
        ]),
        ("Subjective", subj, [
            "chief_complaint",
            "hpi_narrative",
            "symptoms",
            "pertinent_negatives",
            "symptom_onset",
            "medical_history",
            "current_medications",
            "allergies",
        ]),
        ("Objective", obj, [
            "vital_signs",
            "physical_exam_findings",
            "lab_and_ancillary_results",
        ]),
        ("Assessment", asmt, [
            "diagnosis",
            "differential_diagnosis",
            "clinical_reasoning",
        ]),
        ("Plan", plan, [
            "prescribed_medications",
            "treatment_plan",
            "investigations_ordered",
            "referrals",
            "follow_up",
        ]),
    ]

    for section_title, section_dict, fields in sections:
        for field in fields:
            raw_value = section_dict.get(field)
            ws_soap.append([section_title, field, _cell_value(raw_value)])

    #Sheet 2. Transcript
    ws_dialogue.append(["Turn", "Speaker", "Start_Sec", "End_Sec", "Text"])
    segments = soap_dict.get("diarized_segments") or []

    if segments:
        for i, segment in enumerate(segments, start=1):
            turn = i
            speaker = segment.get("speaker")
            start = segment.get("start")
            end = segment.get("end")
            text = segment.get("text")
            ws_dialogue.append([turn, speaker, start, end, text])
    elif request.raw_transcript:
        turn = 0
        for raw_line in request.raw_transcript.splitlines():
            line = raw_line.strip()
            if not line:
                continue
            turn += 1
            speaker = "Transcript"
            text = line
            if ":" in line:
                prefix, rest = line.split(":", 1)
                p = prefix.strip().lower()
                if p in ("doctor", "d", "dokter"):
                    speaker, text = "Doctor", rest.strip()
                elif p in ("patient", "p", "pasien"):
                    speaker, text = "Patient", rest.strip()
            ws_dialogue.append([turn, speaker, "", "", text])

    #Sheet 3. Codes (ICD-10, Secondary ICD-10 Codes, SNOMED CT)
    def add_coding_row(
        system, role, code="", display="", local_term="", status="",
        confidence="", verified="", approved="", source="", rationale=""
    ):
        ws_coding.append([
            system, role, code, display, local_term, status,
            confidence, verified, approved, source, rationale,
        ])

    ws_coding.append(["System", "Role", "Code", "Display", "Local_Term", "Status", "Confidence", "Verified", "Approved", "Source", "Rationale"])

    #Block 1
    icd10 = request.icd10
    if isinstance(icd10, dict) and icd10.get("code"):
        add_coding_row(
            system="ICD-10",
            role="primary",
            code=icd10.get("code") or "",
            display=icd10.get("description") or "",
            status=icd10.get("status") or "",
            confidence="" if icd10.get("confidence") is None else icd10.get("confidence"),
            verified=bool(icd10.get("verified_in_dictionary")),
            approved=bool(icd10.get("approved")),
            source=icd10.get("mode") or icd10.get("backend") or "",
            rationale=icd10.get("clinical_rationale") or "",
        )
        #Block 2
        for sec in icd10.get("secondary_codes") or []:
            if not isinstance(sec, dict):
                continue
            sec_code = sec.get("code")
            sec_description = sec.get("description")
            sec_confidence = sec.get("confidence")
            sec_verified = sec.get("verified_in_dictionary")
            sec_rationale = sec.get("rationale")

            add_coding_row(
                system="ICD-10",
                role="secondary",
                code=sec_code or "",
                display=sec_description or "",
                confidence="" if sec_confidence is None else sec_confidence,
                verified=bool(sec_verified),
                rationale=sec_rationale or "",
            )
        
    #Block 3
    for finding in subj.get("clinical_findings_snomed") or []:
        if not isinstance(finding, dict):
            continue
        add_coding_row(
            system="SNOMED-CT",
            role="finding",
            code=finding.get("snomed_code") or "",
            display=finding.get("display") or finding.get("term") or "",
            local_term=finding.get("local_term") or "",
            status=finding.get("status") or "present",
            verified=bool(finding.get("verified")),
            source=finding.get("source") or "",
        )

    buf = io.BytesIO()
    wb.save(buf)
    return Response(
        content=buf.getvalue(),
        media_type="application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
        headers={"Content-Disposition": 'attachment; filename="consultation_report.xlsx"'},
    )

# ─────────────────────────────────────────────
#  ICD-10 Mapping, SNOMED-CT Verification & HL7 FHIR R4 Export
# ─────────────────────────────────────────────
try:
    from icd10_mapper import map_soap_to_icd10, search_icd10, is_valid_icd10
except ImportError as _ie:
    print(f"[Config] icd10_mapper unavailable ({_ie}) — using fallback stub.")
    def map_soap_to_icd10(soap_data, backend=None, force_mock=False):
        return {
            "code": "R07.4",
            "description": "Chest pain, unspecified",
            "confidence": 0.50,
            "status": "FLAG_FOR_REVIEW",
            "mode": "FALLBACK",
            "top_probabilities": {"R07.4": 0.50},
            "secondary_codes": [],
            "clinical_rationale": None,
            "verified_in_dictionary": False,
        }
    def search_icd10(query, limit=20):
        return []
    def is_valid_icd10(code):
        return False

try:
    from terminology_verifier import verify_findings, search_snomed, reverify_for_export
except ImportError as _te:
    print(f"[Config] terminology_verifier unavailable ({_te}) — using passthrough stub.")
    def verify_findings(findings):
        return findings or []
    def search_snomed(query, limit=10, remote=True):
        return []
    def reverify_for_export(findings):
        return findings or []

from fhir_builder import build_and_validate


class ICD10Request(BaseModel):
    soap_data: dict


class VerifySnomedRequest(BaseModel):
    findings: list[dict] = []


class BuildFhirRequest(BaseModel):
    soap_data: dict
    icd10: dict | None = None
    snomed_findings: list | None = None
    patient: dict | None = None


@app.post("/api/map-icd10")
async def api_map_icd10(request: ICD10Request, _user: dict = Depends(get_current_user)):
    """
    Takes the structured SOAP JSON, evaluates diagnostic criteria against
    the PERKI ICD-10 cardiovascular table using the configured backend
    (Gemini grounded or Jev System One), and returns verified ICD-10 coding.
    """
    if not request.soap_data:
        return JSONResponse(status_code=400, content={"error": "Empty SOAP data provided."})

    try:
        result = map_soap_to_icd10(request.soap_data)
        return JSONResponse(content=result)
    except GeminiQuotaError as exc:
        return _quota_error_response(exc)
    except Exception as e:
        return JSONResponse(status_code=500, content={"error": f"ICD-10 mapping failed: {str(e)}"})


@app.get("/api/icd10/search")
async def api_search_icd10(
    q: str = "",
    limit: int = 20,
    _user: dict = Depends(get_current_user),
):
    """Search the PERKI cardiovascular ICD-10 dictionary + curated symptom codes."""
    results = search_icd10(q, limit=min(max(1, limit), 50))
    return JSONResponse(content={"query": q, "results": results})


@app.post("/api/verify-snomed")
async def api_verify_snomed(
    request: VerifySnomedRequest,
    _user: dict = Depends(get_current_user),
):
    """Verify a list of SNOMED-CT findings against local CSV + tx.fhir.org/r4."""
    verified = verify_findings(request.findings)
    return JSONResponse(content={"findings": verified})


@app.get("/api/snomed/search")
async def api_search_snomed(
    q: str = "",
    remote: bool = True,
    limit: int = 10,
    _user: dict = Depends(get_current_user),
):
    """Search SNOMED-CT terms in local CSV and optionally tx.fhir.org/r4."""
    results = search_snomed(q, limit=min(max(1, limit), 25), remote=remote)
    return JSONResponse(content={"query": q, "results": results})


@app.post("/api/build-fhir")
async def api_build_fhir(
    request: BuildFhirRequest,
    _user: dict = Depends(get_current_user),
):
    """
    Deterministically build & validate a SATUSEHAT-aligned HL7 FHIR R4 Bundle
    and lightweight claim_readiness JSON.
    """
    if not request.soap_data:
        return JSONResponse(status_code=400, content={"error": "Empty SOAP data provided."})

    try:
        raw_findings = request.snomed_findings
        if raw_findings is None:
            subj = request.soap_data.get("subjective") or {}
            raw_findings = subj.get("clinical_findings_snomed") if isinstance(subj, dict) else []
        verified_findings = reverify_for_export(raw_findings or [])
        result = build_and_validate(
            soap_data=request.soap_data,
            icd10=request.icd10,
            snomed_findings=verified_findings,
            patient=request.patient,
        )
        return JSONResponse(content=result)
    except Exception as e:
        return JSONResponse(status_code=500, content={"error": f"FHIR build failed: {str(e)}"})


# ─────────────────────────────────────────────
#  Feature 2: 3-Sheet Excel Consultation Import
# ─────────────────────────────────────────────
_SOAP_LIST_FIELDS = {
    "symptoms",
    "pertinent_negatives",
    "medical_history",
    "current_medications",
    "allergies",
    "physical_exam_findings",
    "lab_and_ancillary_results",
    "diagnosis",
    "differential_diagnosis",
    "prescribed_medications",
    "treatment_plan",
    "investigations_ordered",
    "referrals",
}


def _to_bool(val) -> bool:
    """Convert an Excel cell value (bool, str, int, None) to bool."""
    if isinstance(val, bool):
        return val
    if val is None:
        return False
    if isinstance(val, (int, float)):
        return val != 0
    return str(val).strip().lower() in ("true", "yes", "1")


def _to_float_or_none(val) -> float | None:
    """Convert an Excel cell value (int, float, numeric str) to float, or None if blank/invalid."""
    if val is None or isinstance(val, bool) or (isinstance(val, str) and val.strip() == ""):
        return None
    try:
        return float(val)
    except (ValueError, TypeError):
        return None

# Part B — Parse Sheet 1: SOAP_Report
def _parse_soap_sheet(ws) -> tuple[dict, dict]:
    metadata = {"source_name": "", "saved_at": "", "doctor_notes": ""}
    soap_data = {"subjective": {}, "objective": {}, "assessment": {}, "plan": {}}

    for row in ws.iter_rows(min_row=2, values_only=True):
        if not row or len(row) < 2 or row[0] is None or row[1] is None:
            continue
        section = str(row[0]).strip()
        field = str(row[1]).strip()
        if not section or not field:
            continue

        raw_val = row[2] if len(row) > 2 else None
        val_str = "" if raw_val is None else str(raw_val).strip()

        if section == "Metadata":
            metadata[field] = val_str
        elif section == "Overview":
            soap_data[field] = val_str if val_str else None
        elif section.lower() in ("subjective", "objective", "assessment", "plan"):
            sec_key = section.lower()
            if field in _SOAP_LIST_FIELDS:
                soap_data[sec_key][field] = (
                    [p.strip() for p in val_str.split(" | ") if p.strip()]
                    if val_str
                    else []
                )
            else:
                soap_data[sec_key][field] = val_str if val_str else None

    return metadata, soap_data


# Part C — Parse Sheet 2: Consultation_Dialogue
def _parse_dialogue_sheet(ws) -> tuple[list[dict], str]:
    segments: list[dict] = []
    transcript_lines: list[str] = []

    for row in ws.iter_rows(min_row=2, values_only=True):
        if not row:
            continue
        padded = list(row) + [None] * max(0, 5 - len(row))
        turn, speaker, start, end, text = padded[:5]
        if text is None or not str(text).strip():
            continue

        speaker_str = "" if speaker is None else str(speaker).strip()
        text_str = str(text).strip()
        start_val = _to_float_or_none(start)
        end_val = _to_float_or_none(end)

        if isinstance(turn, (int, float)):
            seg_id = int(turn)
        elif turn is not None and str(turn).strip().isdigit():
            seg_id = int(str(turn).strip())
        else:
            seg_id = len(segments) + 1

        segments.append({
            "id": seg_id,
            "speaker": speaker_str or "Transcript",
            "start": start_val if start_val is not None else 0.0,
            "end": end_val if end_val is not None else 0.0,
            "text": text_str,
        })

        if speaker_str and speaker_str.lower() != "transcript":
            transcript_lines.append(f"{speaker_str}: {text_str}")
        else:
            transcript_lines.append(text_str)

    return segments, "\n".join(transcript_lines)


# Part D — Parse Sheet 3: Terminology_Coding
def _parse_coding_sheet(ws) -> tuple[dict | None, list[dict]]:
    icd10: dict | None = None
    secondary_codes: list[dict] = []
    snomed_findings: list[dict] = []

    for row in ws.iter_rows(min_row=2, values_only=True):
        if not row:
            continue
        padded = list(row) + [None] * max(0, 11 - len(row))
        (
            system, role, code, display, local_term, status,
            confidence, verified, approved, source, rationale,
        ) = padded[:11]

        sys_name = str(system or "").strip().upper()
        role_name = str(role or "").strip().lower()
        code_str = str(code or "").strip()
        display_str = str(display or "").strip()
        local_term_str = str(local_term or "").strip()
        status_str = str(status or "").strip()
        source_str = str(source or "").strip()
        rationale_str = str(rationale or "").strip()

        if sys_name == "ICD-10" and role_name == "primary" and code_str:
            icd10 = {
                "code": code_str,
                "description": display_str,
                "status": status_str or "FLAG_FOR_REVIEW",
                "confidence": _to_float_or_none(confidence),
                "verified_in_dictionary": _to_bool(verified),
                "approved": _to_bool(approved),
                "mode": source_str or "IMPORTED",
                "clinical_rationale": rationale_str or None,
                "secondary_codes": [],
            }
        elif sys_name == "ICD-10" and role_name == "secondary" and code_str:
            secondary_codes.append({
                "code": code_str,
                "description": display_str,
                "confidence": _to_float_or_none(confidence),
                "verified_in_dictionary": _to_bool(verified),
                "rationale": rationale_str or "",
            })
        elif (
            sys_name == "SNOMED-CT"
            and role_name == "finding"
            and (code_str or display_str or local_term_str)
        ):
            label = display_str or local_term_str
            snomed_findings.append({
                "snomed_code": code_str or None,
                "display": label,
                "term": label,
                "local_term": local_term_str,
                "status": (status_str or "present").lower(),
                "verified": _to_bool(verified),
                "source": source_str or "",
            })

    if icd10 is not None:
        icd10["secondary_codes"] = secondary_codes

    return icd10, snomed_findings


# Part A — Route Shell & Re-Verification
@app.post("/api/import_excel")
async def import_excel(request: Request, _user: dict = Depends(get_current_user)):
    """Import a 3-sheet .xlsx consultation record created by /api/download_excel."""
    # 1. Read & validate workbook
    raw_bytes = await request.body()
    if not raw_bytes:
        raise HTTPException(status_code=400, detail="Empty file uploaded")

    try:
        wb = load_workbook(io.BytesIO(raw_bytes), data_only=True)
    except Exception:
        raise HTTPException(status_code=400, detail="Invalid xlsx file")

    if "SOAP_Report" not in wb.sheetnames:
        raise HTTPException(status_code=400, detail="Missing 'SOAP_Report' sheet in workbook.")

    # 2. Parse sheets
    metadata, soap_data = _parse_soap_sheet(wb["SOAP_Report"])

    if "Consultation_Dialogue" in wb.sheetnames:
        segments, raw_transcript = _parse_dialogue_sheet(wb["Consultation_Dialogue"])
        soap_data["diarized_segments"] = segments
    else:
        raw_transcript = ""

    if "Terminology_Coding" in wb.sheetnames:
        icd10, snomed_findings = _parse_coding_sheet(wb["Terminology_Coding"])
    else:
        icd10, snomed_findings = None, []

    # 3. Normalize & re-verify
    soap_data = _ensure_schema(soap_data)
    try:
        soap_data["subjective"]["clinical_findings_snomed"] = verify_findings(snomed_findings)
    except Exception as e:
        print(f"[Import Excel] SNOMED verification skipped ({e})")
        soap_data["subjective"]["clinical_findings_snomed"] = snomed_findings

    if icd10 is not None:
        icd10["verified_in_dictionary"] = is_valid_icd10(icd10["code"])
        for sec in icd10["secondary_codes"]:
            sec["verified_in_dictionary"] = is_valid_icd10(sec["code"])

    return {
        "format": "excel_v1",
        "source_name": metadata.get("source_name") or "imported_excel",
        "saved_at": metadata.get("saved_at") or "",
        "doctor_notes": metadata.get("doctor_notes") or "",
        "raw_transcript": raw_transcript,
        "soap_data": soap_data,
        "icd10": icd10,
    }


# ─────────────────────────────────────────────
#  Feature 3: Incremental SOAP Merge (Doctor Notes / Lab Follow-Up)
# ─────────────────────────────────────────────
@app.post("/api/update-soap-notes")
async def update_soap_notes(
    request: UpdateSoapNotesRequest,
    _user: dict = Depends(get_current_user),
):
    """Merge authoritative doctor clinical/lab notes into an existing SOAP record,
    or extract a standalone SOAP record when soap_data is omitted/empty.
    """
    notes = (request.doctor_notes or "").strip()
    if not notes:
        return JSONResponse(
            status_code=400,
            content={"error": "Doctor clinical notes cannot be empty."},
        )

    try:
        if isinstance(request.soap_data, dict) and request.soap_data:
            result = merge_soap_with_doctor_notes(
                request.soap_data,
                notes,
                raw_transcript=request.raw_transcript or "",
            )
        else:
            result = diarize_and_extract_soap_from_text("", doctor_notes=notes)
    except GeminiQuotaError as exc:
        return _quota_error_response(exc)

    if result is None:
        return JSONResponse(
            status_code=500,
            content={"error": "Failed to update SOAP report with clinical notes."},
        )

    try:
        subj = result.get("subjective")
        if isinstance(subj, dict):
            raw_snomed = subj.get("clinical_findings_snomed") or []
            subj["clinical_findings_snomed"] = verify_findings(raw_snomed)
    except Exception as _se:
        print(f"[SNOMED] Verification skipped after notes merge: {_se}")

    return result


# ─────────────────────────────────────────────
#  API: return current user info (for the frontend)
# ─────────────────────────────────────────────
@app.get("/api/me")
async def me(user: dict = Depends(get_current_user)):
    return {"username": user["sub"], "role": user["role"], "login_enabled": ENABLE_LOGIN}


if __name__ == "__main__":
    import uvicorn
    print("Starting Medical STT Live Server on http://localhost:8000")
    uvicorn.run(app, host="0.0.0.0", port=8000)
