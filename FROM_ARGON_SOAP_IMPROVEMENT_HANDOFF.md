# Handoff Instructions: SOAP Pipeline & Clinical UX Improvements (SatuSehat & O/A/P Completeness)

*Target repo: `Antigravity Medical STT/` | Focus: SOAP Report Pipeline (`Source Code/stt_pipeline.py`, `Source Code/server.py`, `Source Code/static/`) | Status of ICD-10 (`jev_icd10_mapper.py`): PAUSED — keep working and backwards-compatible, do not modify.*

---

## 1. Context & Diagnosis of Current Issues (Why We Are Making These Changes)

Based on clinical interviews with an Indonesian hospital doctor and a code audit of `server.py`, `stt_pipeline.py`, `index.html`, and `script.js`, there are **5 specific gaps** in the current SOAP implementation:

1. **Empty O/A/P Fields Disappear & Cannot Be Edited (`script.js` bug):**
   - Because of the strict `EVIDENCE RULE` in `SYSTEM_PROMPT`, silent clinical elements (lab results, vital signs, physical exams, and unspoken working diagnoses) return `null` or `[]`.
   - In `Source Code/static/script.js` (`makeRow`, lines 442–446), any field that is `null`, `""`, or `[]` returns `''` (no DOM element rendered).
   - **Result:** When the doctor clicks **"Edit Report"**, they **cannot fill in missing Vitals, Lab Results, Diagnosis, or Plan fields** because those rows do not exist in the DOM.

2. **Subjective Misses "Yes/No" Q&A & Lacks SatuSehat Clinical Findings (`SYSTEM_PROMPT` gap):**
   - In Indonesian consultations, doctors ask leading questions (*"Demam sudah 3 hari?"*, *"Ada mual muntah?"*) and patients answer briefly (*"Iya dok"*, *"Enggak"*). The current prompt only asks for *"symptoms explicitly described by the patient"*, missing symptoms confirmed via short answers and **pertinent negatives** (*keluhan yang disangkal*).
   - Indonesia's **SatuSehat** platform requires the Subjective section to provide both a clinical narrative (*Riwayat Penyakit Sekarang / HPI*) and structured **Clinical Findings (SNOMED-CT concepts)** extracted from the narrative.

3. **Objective (Lab Results/Vitals) & Assessment (Working Diagnosis) Are Silent in Consultations:**
   - Doctors read lab results silently on screen and formulate their working diagnosis (*diagnosa kerja*) internally without always stating it verbatim to the patient.
   - The UI currently only captures the patient conversation transcript, giving the doctor no way to dictate or enter **Supplemental Clinical Notes** (Vitals, Lab/Radiology results, Physical Exam, Working Diagnosis) before or after the consultation.

4. **Diarized Transcript Is Computed by Gemini But Never Shown in UI:**
   - `POST /api/analyze` returns `diarized_segments` (`Doctor` vs `Patient` turns), and `additional_notes`, but `script.js` never renders either in the UI.

5. **Prompt Duplication Between `stt_pipeline.py` and `server.py`:**
   - `SYSTEM_PROMPT` is copy-pasted in both `Source Code/stt_pipeline.py` and the fallback block of `Source Code/server.py`. Updating one without the other breaks parity between local runs and Vercel/Render deployments.

---

## 2. What to Keep Unchanged
- **Do NOT modify `Source Code/jev_icd10_mapper.py`** or break `POST /api/map-icd10`.
- **Keep existing JSON keys in `subjective`, `objective`, `assessment`, `plan` intact** so `jev_icd10_mapper.py` (which reads `subjective.chief_complaint`, `subjective.symptoms`, `objective.physical_exam_findings`, `assessment.diagnosis`, `assessment.differential_diagnosis`, etc.) continues to work without any changes. Only **add** new keys cleanly.
- **Keep authentication (`/login`, JWT cookies, `users.json` fallback) and theme toggling intact.**

---

## 3. Concrete Implementation Tasks

### Task 1: Centralize & Upgrade `SYSTEM_PROMPT` and SOAP Schema (`stt_pipeline.py` & `server.py`)

**Files:** `Source Code/stt_pipeline.py`, `Source Code/server.py`

1. **Single Source of Truth for Prompt & Gemini Call:**
   - Create a lightweight module `Source Code/soap_extractor.py` (no `torch` or `whisper` imports — only `os`, `json`, `google.genai`) that holds `SYSTEM_PROMPT`, `diarize_and_extract_soap(segments)`, `diarize_and_extract_soap_from_text(raw_text, doctor_notes="")`, and `_flatten(df)`.
   - Have both `stt_pipeline.py` and `server.py` import from `soap_extractor.py`. This eliminates the duplicated prompt in `server.py` while keeping Vercel/Render lightweight deployments 100% free of `torch`/`whisper` import errors.
   - Use `config={"response_mime_type": "application/json"}` in `client.models.generate_content(...)` so Gemini is guaranteed to output valid JSON without markdown fence parsing failures.

2. **Expand the SOAP JSON Schema (Backwards-Compatible Additions):**
   Keep all existing fields and add the following fields:
   - Inside `"subjective"`:
     - `"hpi_narrative"`: `""` (1–3 sentence cohesive clinical narrative of the History of Present Illness / *Riwayat Penyakit Sekarang* written in clinical style, or `null` if no history present).
     - `"pertinent_negatives"`: `[]` (Symptoms explicitly denied by the patient, e.g., `"Menyangkal sesak napas"`, `"Denies fever"`).
     - `"clinical_findings_snomed"`: `[{"term": "Fever", "local_term": "Demam", "snomed_code": "386661006", "status": "present|absent"}]` — Structured clinical findings extracted from the Subjective narrative for **SatuSehat** interoperability. (Instruct Gemini to provide standard SNOMED-CT concept names and best-known SNOMED-CT codes when clearly identifiable, or `"snomed_code": null` if uncertain — never hallucinate random digits).
   - Inside `"objective"`:
     - `"lab_and_ancillary_results"`: `[]` (Lab results, ECG, imaging/radiology findings mentioned in conversation OR provided in Doctor's Supplemental Notes).
   - Inside `"assessment"`:
     - `"clinical_reasoning"`: `""` (Brief clinical rationale linking S + O to the working/differential diagnosis, or `null`).

3. **Add New Prompt Rules to `SYSTEM_PROMPT`:**
   - **Q&A Resolution Rule (Critical for Subjective):**
     > *"When the Doctor asks a closed/leading question about a symptom, onset, history, or allergy (e.g., 'Demamnya sudah 3 hari ya?', 'Ada mual?') and the Patient confirms ('Iya dok', 'Betul', 'He-eh') or denies ('Enggak', 'Tidak ada'), you MUST extract the confirmed fact into the appropriate `subjective` field (`symptoms`, `symptom_onset`, etc.) and extract denied symptoms into `subjective.pertinent_negatives`."*
   - **Colloquial & Layman-to-Medical Normalization Rule (S, O, and A):**
     > *"Patients and doctors often speak in everyday/colloquial terms so the patient understands. Keep `subjective.chief_complaint` close to the patient's words, but across `subjective.symptoms`, `subjective.hpi_narrative`, `objective.physical_exam_findings`, and `assessment.diagnosis`, normalize layman expressions into formal clinical terminology paired with the spoken phrase:*
     > *- Patient symptoms: e.g., 'masuk angin' -> 'Malaise / perut kembung (masuk angin)', 'nyeri ulu hati' -> 'Nyeri epigastrium (nyeri ulu hati)', 'keringat dingin' -> 'Diaforesis (keringat dingin)'.*
     > *- Doctor's spoken exam findings (Objective): If the doctor tells the patient a finding in simple words (e.g., 'tenggorokannya merah ya', 'amandelnya bengkak', 'suara napasnya agak grok-grok'), extract it into `objective.physical_exam_findings` normalized to clinical terms (e.g., 'Faring hiperemis (tenggorokan tampak merah)', 'Tonsil membesar / hipertrofi', 'Ronki (+)').*
     > *- Doctor's spoken impression (Assessment): If the doctor explains the condition to the patient in simple terms (e.g., 'Ini mengarah ke radang tenggorokan biasa Pak', 'Ini gejala gagal jantung'), extract it into `assessment.diagnosis` as the formal medical term paired with the spoken term (e.g., 'Faringitis Akut (radang tenggorokan)', 'Gagal Jantung Kongestif (congestive heart failure)'). Do NOT require the doctor to speak Latin/formal medical jargon to the patient in order to populate `diagnosis`."*
   - **Doctor Supplemental Notes Rule:**
     > *"If a `DOCTOR SUPPLEMENTAL NOTES (VITALS / LABS / EXAM / WORKING DIAGNOSIS)` section is provided alongside the transcript, treat it as authoritative clinical input from the examining physician and extract its facts into `objective.vital_signs`, `objective.physical_exam_findings`, `objective.lab_and_ancillary_results`, `assessment.diagnosis`, and `plan`."*

---

### Task 2: Add "Doctor's Clinical Input (O / A / Labs)" Panel to Frontend & API (`index.html`, `script.js`, `server.py`)

**Why:** Solves the core hospital pain point where Objective (vitals, physical exam, lab results) and Assessment (working diagnosis) are not spoken aloud during the patient conversation.

**Files:** `Source Code/server.py`, `Source Code/static/index.html`, `Source Code/static/script.js`, `Source Code/static/style.css`

1. **Backend (`Source Code/server.py`):**
   - Update `AnalyzeRequest` in `server.py`:
     ```python
     class AnalyzeRequest(BaseModel):
         text: str
         doctor_notes: str | None = ""
     ```
   - Allow `/api/analyze` to proceed if **either** `request.text.strip()` **or** `request.doctor_notes.strip()` is non-empty.
   - Pass `doctor_notes=request.doctor_notes or ""` into `diarize_and_extract_soap_from_text(request.text, doctor_notes=...)`.

2. **Frontend (`Source Code/static/index.html` & `script.js`):**
   - Inside the left column (below or inside `.transcript-panel`), add a collapsible/compact **"Doctor's Clinical Notes (Vitals, Labs, Exam, Working Dx)"** box:
     - A `<textarea id="doctor-notes-input">` with placeholder: *"Optional: Type or dictate silent findings not spoken to patient (e.g., TD 130/80, HR 88x/m, Lab Hb 11.2, Leukosit 12.400, Diagnosa kerja: Faringitis Akut)..."*
     - A small **"Dictate Notes"** mic toggle button (`#btn-dictate-notes`) that lets the doctor use Web Speech API to dictate directly into `#doctor-notes-input` after the consultation, plus a **"Re-Analyze with Notes"** button (`#btn-reanalyze`) so the doctor can run/re-run Gemini analysis anytime without having to start/stop the main consultation mic.
   - Also make `#final-text` editable or allow pasting a transcript directly so doctors/testers can test or fix STT errors before clicking Analyze.

---

### Task 3: Fix Empty Field Rendering & Edit Mode in SOAP Report (`script.js` & `style.css`)

**Why:** Currently, `makeRow()` hides any `null` or `[]` field. If a doctor didn't speak the Vitals, Lab Results, or Diagnosis out loud, those fields vanish from the UI and **cannot be edited** in Edit Mode.

**Files:** `Source Code/static/script.js`, `Source Code/static/style.css`

1. **Always Render Core SOAP Rows (`makeRow` in `script.js`):**
   - Modify `makeRow(label, value, path)` so that instead of returning `''` when `value` is `null`, `undefined`, `''`, or `[]`, it renders the row with a muted badge/placeholder:
     ```javascript
     function makeRow(label, value, path) {
         let isEmpty = false;
         let displayVal = value;
         if (value === null || value === undefined || value === '') {
             isEmpty = true;
             displayVal = '';
         } else if (Array.isArray(value)) {
             if (value.length === 0) {
                 isEmpty = true;
                 displayVal = '';
             } else {
                 displayVal = value.join(', ');
             }
         }
         return `
             <div class="soap-row ${isEmpty ? 'soap-row-empty' : ''}">
                 <div class="soap-label">${label}</div>
                 <div class="soap-value ${isEmpty ? 'empty-field' : ''}" data-field-path="${path}" data-placeholder="Not stated in transcript — click Edit to add">${escapeHtml(String(displayVal))}</div>
             </div>
         `;
     }
     ```
   - Use CSS `.soap-value.empty-field:empty::before { content: attr(data-placeholder); color: var(--text-muted); font-style: italic; }` so empty fields clearly show *"Not stated in transcript — click Edit to add"* without polluting `.innerText` when `syncEditsToData()` runs!
2. **Render New SOAP Fields & SatuSehat SNOMED-CT Chips:**
   - In `renderSoapReport(data)`:
     - **Overview:** Summary, Encounter Type, Confidence, Additional Notes (`additional_notes`).
     - **Subjective:** Chief Complaint, HPI Narrative (`subjective.hpi_narrative`), Symptoms (`subjective.symptoms`), Pertinent Negatives (`subjective.pertinent_negatives`), Onset (`subjective.symptom_onset`), Medical History (`subjective.medical_history`), Medications (`subjective.current_medications`), Allergies (`subjective.allergies`), plus a **SatuSehat Clinical Findings (SNOMED-CT)** row that renders `subjective.clinical_findings_snomed` as visual badges/chips showing `Local Term / Term [SNOMED Code]` (present in green/blue, absent/negated in gray/red).
     - **Objective:** Vitals (`objective.vital_signs`), Physical Exam (`objective.physical_exam_findings`), Lab & Ancillary Results (`objective.lab_and_ancillary_results`).
     - **Assessment & Plan:** Working Diagnosis (`assessment.diagnosis`), Differentials (`assessment.differential_diagnosis`), Clinical Reasoning (`assessment.clinical_reasoning`), Prescriptions (`plan.prescribed_medications`), Treatment Plan (`plan.treatment_plan`), Investigations (`plan.investigations_ordered`), Referrals (`plan.referrals`), Follow up (`plan.follow_up`).
3. **1-Click Promote Differential Diagnosis to Working Diagnosis (`assessment.diagnosis`):**
   - When the doctor does not explicitly announce a diagnosis out loud during the consultation, `assessment.diagnosis` is `[]`, while `assessment.differential_diagnosis` contains Gemini's clinically reasoned candidates.
   - Render each item in `assessment.differential_diagnosis` with a small clickable **`+ Set as Working Dx`** pill/button (or make the differential chips clickable).
   - Clicking a differential item appends it to `currentSoapData.assessment.diagnosis` (avoiding duplicates) and re-renders the `Diagnosis` row immediately (so the doctor can confirm their Working Diagnosis with 1 click without typing or speaking it out loud to the patient).

---

### Task 4: Render Diarized Conversation Bubbles (`Doctor` vs `Patient`) in the Transcript Panel (`script.js` & `style.css`)

**Why:** Gemini already returns `data.diarized_segments` (`[{id, speaker: "Doctor"|"Patient", start, end, text}]`), but `script.js` ignores it and leaves the raw un-diarized wall of text in `#transcript-box`.

**Files:** `Source Code/static/script.js`, `Source Code/static/style.css`

1. After `POST /api/analyze` succeeds in `analyzeText()`, if `data.diarized_segments && data.diarized_segments.length > 0`, render a clean diarized view (speaker badges for **Doctor** vs **Patient** with distinct visual styling) inside `#transcript-box` (while preserving `finalTranscript` in memory if re-analysis is triggered).

---

## 4. Acceptance Criteria for Verification

1. **Zero Regression on ICD-10 & Auth:**
   - `POST /api/map-icd10` still works with the updated SOAP JSON structure on both mock and live modes (and promoting a differential to `assessment.diagnosis` via 1-click immediately improves ICD-10 mapping confidence when `Map to ICD-10` is clicked).
   - `POST /api/download_csv` exports all new SOAP fields cleanly into CSV columns (with `clinical_findings_snomed` formatted cleanly as `term (snomed_code: status)` strings before pipe-joining).
2. **Subjective & SatuSehat Completeness:**
   - When given an Indonesian dialogue where the doctor asks *"Ada demam?"* and the patient replies *"Iya, sudah 3 hari, tapi tidak ada sesak napas"*, the resulting SOAP JSON populates:
     - `subjective.symptoms` with fever/demam
     - `subjective.pertinent_negatives` with denies dyspnea/menyangkal sesak napas
     - `subjective.hpi_narrative` with a clinical narrative
     - `subjective.clinical_findings_snomed` with structured SNOMED-CT candidate entries.
3. **Layman-to-Medical Normalization & Silent O/A/P Workflow:**
   - If the doctor tells the patient in everyday terms *"Tenggorokannya merah ya, ini mengarah ke radang tenggorokan"*, Gemini populates `objective.physical_exam_findings` with `"Faring hiperemis (tenggorokan tampak merah)"` and `assessment.diagnosis` with `"Faringitis Akut (radang tenggorokan)"`.
   - If the doctor states no diagnosis aloud, the doctor can **1-click** any item in `Differentials` (`+ Set as Working Dx`) to promote it into `assessment.diagnosis`.
   - A doctor can type or dictate `"TD 120/80, Lab Leukosit 13.000, Diagnosa kerja: Tonsilitis Akut"` into the **Doctor's Clinical Notes** box and click **Analyze / Re-Analyze**, and those findings populate `objective.vital_signs`, `objective.lab_and_ancillary_results`, and `assessment.diagnosis`.
   - Any remaining empty fields in the SOAP report remain visible with placeholder styling and **can be clicked and edited** when **Edit Report** is active.
