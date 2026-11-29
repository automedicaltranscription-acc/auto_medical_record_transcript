# Project Context Handoff: Medical STT Live (SOAP Reports + ICD-10 Coding)

*Purpose: give a new agent full context on what is already built, before it proposes changes. Snapshot date: 2026-11-12. Repo: `Antigravity Medical STT/` (git, branch master).*

## 1. What the project is
A clinical documentation web app. A doctor-patient consultation (live mic speech or audio) is transcribed, diarized (Doctor vs Patient), and structured into a **SOAP report** by an LLM (Gemini). The SOAP report can then be mapped to an **ICD-10 cardiovascular code** with a confidence score and a human-review flag. The SOAP report part has been tested on **multiple clinical cases across specialties, not just cardiovascular**. Only the ICD-10 mapping (Jev) is cardiovascular-specific for now. The app supports **English and Bahasa Indonesia**.

## 1a. Current focus and status
- **Current focus: the SOAP report part** (transcription, diarization, SOAP extraction, report UI, edit and export). The project is going back to improving it.
- **The ICD-10 mapping (Jev) is on pause.** It is implemented and working, but it is **not being developed now**. Please don't propose changes to it unless they are needed to keep the app working. Treat Section 3.2 as background only.
- Feedback and change requests should therefore target the SOAP pipeline first.

## 2. End-to-end pipeline
```
Doctor-patient speech
  ├─ Live web UI: browser Web Speech API (no server-side Whisper)
  └─ Offline scripts: Whisper (large-v3) transcription of audio files
        ↓ transcript text
Gemini (gemini-3.1-flash-lite): diarization + SOAP extraction (one call, strict JSON)
        ↓ SOAP JSON
Jev ICD-10 mapper (TypeSafe AI "System One"; mock fallback)
        ↓
ICD-10 code + description + calibrated confidence + AUTO_ACCEPT / FLAG_FOR_REVIEW
```

## 3. Implemented features

### 3.1 Web app (FastAPI backend + static HTML/CSS/JS frontend)
Backend: `Source Code/server.py`. Frontend: `Source Code/static/` (`index.html`, `login.html`, `script.js`, `style.css`).

- **Live transcription**: Start/Stop recording buttons use the browser Web Speech API. The transcript is shown live.
- **Diarization and SOAP extraction**: `POST /api/analyze` sends the transcript to Gemini. It returns diarized segments (Doctor/Patient) plus a structured SOAP JSON.
- **SOAP report view**: rendered in the UI with these fields:
  - summary, encounter_type, extraction_confidence, additional_notes
  - subjective: chief_complaint, symptoms, symptom_onset, medical_history, current_medications, allergies
  - objective: physical_exam_findings, vital_signs
  - assessment: diagnosis, differential_diagnosis
  - plan: prescribed_medications, treatment_plan, investigations_ordered, referrals, follow_up
- **Edit mode**: the user can edit SOAP fields in the UI (`enterEditMode`, `exitEditMode`, `syncEditsToData`, `setNestedValue`).
- **CSV export**: `POST /api/download_csv` flattens the SOAP JSON (pandas `json_normalize`, list values pipe-joined) and returns a CSV. The diarized segments are excluded from the CSV.
- **ICD-10 Coding panel**: a "Map ICD-10" button, enabled after a SOAP report exists, calls `POST /api/map-icd10` and renders the code, description, confidence, status and top probabilities (`mapSoapToIcd10`, `renderIcd10Result`).
- **Light/dark theme toggle**, with the preference saved.
- **Auth**:
  - Login page with JWT in an httpOnly cookie (12h expiry) and bcrypt password hashes.
  - Roles `demo` and `premium`. Default users: `demo_user`, `premium_user`.
  - `users.json` is auto-created. On a read-only filesystem such as Vercel it falls back to an in-memory store.
  - Env flags: `ENABLE_LOGIN` (bypass login), `DEMO_EXPIRES_AT` (YYYY-MM-DD demo expiry), `JWT_SECRET_KEY`.
  - Routes: `/login`, `/api/login`, `/api/logout`, `/api/me`, `/app`, `/`.
  - **Note:** the `demo` and `premium` roles are stored in the JWT but are not yet used to gate any features. Only the demo expiry uses the role.
- **Prompt rules (important behavior)**:
  - **Evidence rule**: only facts explicitly said in the transcript are extracted. Empty fields are null or `[]`, never placeholders.
  - `diagnosis` is filled only if the doctor explicitly states one.
  - `differential_diagnosis` allows clinical reasoning grounded in what was said.
  - **Language rule**: the output is in the single dominant language of the dialogue (English or Indonesian). JSON keys stay in English.
  - **Drug-name normalization**: garbled STT drug names are corrected and tagged `[STT-corrected]` when uncertain.
  - A split rule handles segments that cover two speakers' turns.
- **Graceful degradation**: if `stt_pipeline` (Whisper/torch) can't import, `server.py` falls back to a direct Gemini-only implementation, so the lightweight deployment works.

### 3.2 ICD-10 mapping (`Source Code/jev_icd10_mapper.py`, about 700 lines) — PAUSED, cardiovascular-only
*This part is paused. It is documented for context only.*
- **Knowledge base**: `icd10_cardiovascular.csv`, 367 validated PERKI cardiovascular codes (11 blocks, 74 three-character categories, 279 four-character codes).
  - It was extracted by OCR from `PPK Kardiologi.pdf`, pages 364–378, using `extract_icd10_table.py` (pymupdf + rapidocr, with letter/digit repair such as `121.0` → `I21.0`).
  - Raw OCR is in `icd10_ocr_raw.csv`.
- **Bilingual normalization**: a curated Indonesian→English cardiology ontology (heart failure, ACS/MI, angina, hypertension and more) expands SOAP text before matching.
- **Candidate generation**: `get_candidate_criteria` builds a constrained candidate list (default max 30) from the knowledge base.
- **Dual mode engine**:
  - **Live**: calls `https://api.typesafe.ai/v1/systemone`, model `jev-1.13.0`, when `TYPESAFE_API_KEY` is set. Jev is a "System One" classifier that returns calibrated probabilities over choices, not free text.
  - **Mock**: `mock_jev_choice` simulates the Choice primitive locally. This is the default when no key is set.
  - `server.py` also has a fallback stub (R07, 0.50, FALLBACK) if the module fails to import.
- **Confidence gating (selective prediction)**: confidence ≥ 0.60 → `AUTO_ACCEPT`. Below that → `FLAG_FOR_REVIEW`. The threshold is `CONFIDENCE_THRESHOLD`.
- **Evaluated on 5 cardiology cases (CAR0001–CAR0005)**, from `audio_sample/audio_recordings/Clean_Transcripts/`. Output is in `jev_output/car_cases_jev_mapping.csv`.
  - CAR0003 (the doctor states congestive heart failure) → `I50.0`, high confidence, AUTO_ACCEPT.
  - CAR0001, CAR0002, CAR0004 and CAR0005 (incomplete history or workup pending) → low confidence, FLAG_FOR_REVIEW.
- **Design decision**: this is a "clinical working diagnosis with confidence-gating" approach. It does not hallucinate certainty when the notes are incomplete.
- Run it with `python jev_icd10_mapper.py --test-car-cases`, or with `--mock --case CAR0003` or `--soap-file x.json`.

### 3.3 Offline and research pipeline scripts (`Source Code/`)
- `stt_pipeline.py` / `stt_pipeline_gpu.py`: Whisper + Gemini audio→SOAP→CSV. `_gpu` is the CUDA variant.
- `stt_pipeline_phi*.py`: experimental variants (Phi model, 2-step, v3). Outputs are the `car0001_phi*.json` files in the repo root.
- `claude_medical_extraction.py`, `batch_soap_analysis.py`, `build_car_analysis_csv.py`, `run_whisper_car_cases.py`: batch SOAP analysis, Whisper runs on the CAR cases, and analysis CSVs. A presentation, `Cardiology_All_Cases_Presentation.pptx`, covers all cases.
- `evaluate_transcript.py` and `evaluation_report.txt`: transcript/STT quality evaluation.
- Early notebooks: `week1_exploration*.ipynb` (MTS-Dialog dataset, HuggingFace `har1/MTS_Dialogue-Clinical_Note`).
- Research PDFs in the repo root: Jev paper, Jev-Mem paper, PPK Kardiologi, LLM real-time transcription.

### 3.4 Deployment
- `Dockerfile` (HF Spaces, port 7860), `render.yaml` (Render, rootDir `Source Code`, `requirements-demo.txt`), and `vercel.json` (rewrites to `/api/index`, folder `api/`).
- `requirements-demo.txt` is the lightweight set without torch/whisper. `requirements.txt` is the full set.
- Env vars: `GEMINI_API_KEY`, `HF_TOKEN`, `JWT_SECRET_KEY`, `ENABLE_LOGIN`, `DEMO_EXPIRES_AT`, `TYPESAFE_API_KEY` (optional).
- Setup docs: `HANDOFF_WINDOWS.md`, `LINUX_SETUP.md`, `JEV_ICD10_HANDOFF.md`.

## 4. Known limitations and gaps
- ICD-10 mapping (paused) covers **cardiovascular only** (PERKI table). It returns **one code per report**, with no multiple or secondary diagnoses. The SOAP report itself is not limited to cardiology.
- Jev is likely in **mock mode** unless a `jv_live_...` key has been added. Live-API accuracy is not validated.
- The Jev mapper is **not integrated into `batch_soap_analysis.py`**. This was an open action item.
- The ICD-10 evaluation covers only the 5 cardiology cases (CAR0001–CAR0005). SOAP testing has covered more cases and specialties, but there are no ground-truth labels or automated SOAP quality metrics.
- Live UI uses the browser Web Speech API, so quality depends on the browser. Server-side Whisper is used only offline.
- The roles `demo` and `premium` don't gate features.
- No persistence of reports or patient records. Everything is per-session, with only CSV download.
- No PHI/privacy handling is documented. Transcripts go to Gemini.
- Security: `.env` holds API keys and `users.json` holds hashes, so make sure both are git-ignored and rotate keys if they were ever committed.
- Repo hygiene: a venv, `medical-stt-whisper-gemini`, sits inside `Source Code/`. There are duplicate or experimental scripts and a stale `project_summary_new.md`, which describes the early Streamlit plan and not what was built.

## 5. How the next agent should respond
Please reply with **concrete, implementable change requests**, focused on the **SOAP report part** (ICD-10 is paused). Name the affected files or components where possible, give acceptance criteria, and say what to keep unchanged. Changes will be implemented by a separate coding agent that has this repo open.

