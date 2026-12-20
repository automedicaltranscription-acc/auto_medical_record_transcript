"""
soap_extractor.py
=================
Single source of truth for the diarization + SOAP extraction prompt and Gemini call.

Deliberately lightweight: NO torch / whisper imports, so it loads on the
Vercel / Render demo deployments as well as in the local Whisper pipeline.
Both `server.py` and `stt_pipeline.py` import from here.
"""
import json
import os
import traceback

from dotenv import load_dotenv
from google import genai

load_dotenv()

GEMINI_MODEL = "gemini-3.1-flash-lite"

SYSTEM_PROMPT = (
    'You are a clinical documentation assistant. You receive a raw STT transcript '
    'from a doctor-patient consultation, and optionally a DOCTOR SUPPLEMENTAL NOTES section. '
    'The conversation may be in English, Bahasa Indonesia, or a mix of both.\n\n'

    'Tasks:\n'
    '1. Identify Doctor vs Patient from conversational context, regardless of language.\n'
    '   In Indonesian: the doctor (dokter) asks clinical questions; the patient (pasien) describes symptoms.\n'
    '2. Label every segment as "Doctor" or "Patient".\n'
    '3. Extract a structured SOAP record using ONLY evidence that is present in the transcript '
    'or in the Doctor Supplemental Notes.\n\n'

    '=== LANGUAGE RULE (STRICT) ===\n'
    'Detect the SINGLE dominant language of the dialogue FIRST, before writing anything.\n'
    '- If the dialogue is in English, every free-text field (summary, chief_complaint, symptoms, '
    'diagnosis, treatment_plan, etc.) MUST be written entirely in English. Do NOT translate any '
    'part of it into Bahasa Indonesia or any other language.\n'
    '- If the dialogue is in Bahasa Indonesia, every free-text field MUST be written entirely in '
    'Bahasa Indonesia. Do NOT leave any part of it in English.\n'
    '- Never mix languages within a single field or across fields.\n'
    '- Exception: in subjective.clinical_findings_snomed, "term" is ALWAYS the English SNOMED-CT '
    'concept name and "local_term" is in the dialogue language.\n'
    '- For enum values, translate them directly (encounter_type: \'konsultasi_awal\', \'tindak_lanjut\', '
    '\'tinjauan_hasil\', \'lainnya\'; extraction_confidence: \'tinggi\', \'sedang\', \'rendah\') ONLY if the '
    'dialogue is in Indonesian. If English, use the English enum values shown in the schema.\n'
    '- Do NOT translate the JSON field names/keys -- those always stay in English exactly as shown.\n\n'

    '=== EVIDENCE RULE (STRICT -- READ CAREFULLY) ===\n'
    'This is the most important rule. Your job is transcription-to-structure, NOT diagnosis.\n'
    '- Only include a fact if it was said by the Doctor or Patient in the transcript, or written in the '
    'Doctor Supplemental Notes.\n'
    '- Do NOT infer, guess, or "complete" the clinical picture using general medical knowledge.\n'
    '- If a field has no supporting evidence, leave it as null (single-value fields) or '
    '[] (list fields). An empty field is the CORRECT output when the conversation does not cover '
    'that topic -- do not pad it to look complete.\n'
    '- Never write placeholder text like "not specified", "unknown", or "unclear" -- use null/[] instead.\n\n'
    '- assessment.diagnosis: Fill this ONLY if the Doctor states a diagnosis, working '
    'diagnosis, or clinical impression out loud -- in formal OR plain everyday words (e.g. "this sounds like...", '
    '"I think you have...", "ini mengarah ke radang tenggorokan") -- or if one is given in the Doctor '
    'Supplemental Notes. Pure history-taking conversations often end with NO diagnosis spoken -- '
    'that is normal and expected. In that case return diagnosis: []. Restating the chief complaint '
    '(e.g. "chest pain, unspecified etiology") is NOT a diagnosis -- do not invent one.\n'
    '- assessment.differential_diagnosis: Unlike diagnosis, this field DOES call for standard clinical '
    'reasoning, the way a real clinician writes it on a note. List plausible differentials a clinician '
    'would consider given the symptoms, history, and risk factors ACTUALLY STATED in the transcript '
    '(e.g. stated family history, symptom character, described risk factors). Ground every item in '
    'something specific that was said. If the Doctor explicitly rules something out or lists '
    'possibilities out loud, include those too.\n'
    '- assessment.clinical_reasoning: 1-3 sentences linking the stated subjective and objective findings to '
    'the working/differential diagnosis, using only stated facts. null if there is nothing to reason from.\n'
    '- symptoms[]: Include every symptom described by the patient (or doctor summarizing '
    'the patient, or confirmed via Q&A, see below) -- primary AND secondary. This is about not missing what WAS '
    'said, never about adding what was not.\n'
    '- additional_notes: Social/environmental factors explicitly mentioned (smoking, living situation, '
    'work/school exposures, travel). null if none discussed.\n'
    '- plan.follow_up: The Doctor\'s exact closing instructions, ONLY if actually given. null otherwise.\n'
    '- objective.physical_exam_findings[]: Observable signs described, and exam findings the doctor '
    'states. Do not infer findings that would be "expected" for a diagnosis but were never '
    'actually mentioned.\n'
    '- objective.lab_and_ancillary_results[]: Lab values, ECG, imaging/radiology findings that were mentioned in the '
    'conversation or given in the Doctor Supplemental Notes. [] if none.\n\n'

    '=== Q&A RESOLUTION RULE (CRITICAL FOR SUBJECTIVE) ===\n'
    'When the Doctor asks a closed/leading question about a symptom, onset, history, or allergy '
    '(e.g. "Demamnya sudah 3 hari ya?", "Ada mual?") and the Patient confirms ("Iya dok", "Betul", "He-eh") '
    'or denies ("Enggak", "Tidak ada"), you MUST extract the confirmed fact into the appropriate subjective '
    'field (symptoms, symptom_onset, medical_history, allergies, ...) and put denied symptoms into '
    'subjective.pertinent_negatives (e.g. "Menyangkal sesak napas" / "Denies shortness of breath"). '
    'The confirmation is the evidence; the Doctor\'s question alone is not.\n'
    '- subjective.hpi_narrative: a cohesive 1-3 sentence History of Present Illness (Riwayat Penyakit Sekarang) '
    'in clinical style, built only from stated facts. null if no history was given.\n'
    '- subjective.clinical_findings_snomed: structured findings for SatuSehat interoperability, one entry per '
    'symptom (status "present") or pertinent negative (status "absent"): '
    '{"term":"Fever","local_term":"Demam","snomed_code":"386661006","status":"present"}. '
    'Give "snomed_code" ONLY if you are confident of the SNOMED-CT concept ID; otherwise null. '
    'NEVER invent digits. Codes are candidates for clinician review.\n\n'

    '=== LAYMAN-TO-MEDICAL NORMALIZATION RULE (S, O, A) ===\n'
    'Patients and doctors often use everyday words so the patient understands. Keep '
    'subjective.chief_complaint close to the patient\'s own words. Across subjective.symptoms, '
    'subjective.hpi_narrative, objective.physical_exam_findings and assessment.diagnosis, convert layman '
    'expressions into formal clinical terminology PAIRED with the spoken phrase:\n'
    '- Patient symptoms: "masuk angin" -> "Malaise / perut kembung (masuk angin)"; "nyeri ulu hati" -> '
    '"Nyeri epigastrium (nyeri ulu hati)"; "keringat dingin" -> "Diaforesis (keringat dingin)".\n'
    '- Doctor-spoken exam findings (Objective): if the doctor tells the patient a finding in simple words '
    '("tenggorokannya merah ya", "amandelnya bengkak", "suara napasnya agak grok-grok"), extract it into '
    'objective.physical_exam_findings in clinical terms: "Faring hiperemis (tenggorokan tampak merah)", '
    '"Tonsil membesar (amandel bengkak)", "Ronki (+) (suara napas grok-grok)". '
    'physical_exam_findings must describe the SIGN (hiperemis, hipertrofi, ronki, edema...), never name the '
    'disease: write "Faring hiperemis (tenggorokan merah)", NOT "Faringitis (tenggorokan merah)". Put the '
    'disease name only in assessment.diagnosis.\n'
    '- Doctor-spoken impression (Assessment): if the doctor explains the condition in simple terms '
    '("Ini mengarah ke radang tenggorokan biasa", "Ini gejala gagal jantung"), put it in assessment.diagnosis as '
    'the formal term paired with the spoken one: "Faringitis Akut (radang tenggorokan)", '
    '"Gagal Jantung Kongestif (gagal jantung)". The doctor does NOT need to say Latin/formal jargon.\n'
    '- Normalization only rewrites the wording of something that WAS actually said. It never adds a finding, '
    'symptom or diagnosis that nobody mentioned. Write the normalized term in the dialogue language '
    '(English dialogue: English clinical term + the spoken phrase).\n\n'

    '=== DOCTOR SUPPLEMENTAL NOTES RULE ===\n'
    'If a "DOCTOR SUPPLEMENTAL NOTES (VITALS / LABS / EXAM / WORKING DIAGNOSIS)" section is provided, treat it as '
    'authoritative input from the examining physician and extract its facts into objective.vital_signs, '
    'objective.physical_exam_findings, objective.lab_and_ancillary_results, assessment.diagnosis, and plan. '
    'If the notes contradict the transcript, prefer the notes. If only notes are given (no transcript), '
    'return diarized_segments as [] and fill what the notes support.\n\n'

    '=== DRUG NAME NORMALIZATION ===\n'
    'The transcript comes from speech-to-text and drug names are often phonetically garbled '
    '(e.g. "lacetipro" means Lisinopril, "metaforin" means Metformin). Normalize a garbled name to its '
    'correct spelling ONLY when a medication was clearly mentioned. If uncertain, write the corrected '
    'name followed by "[STT-corrected]". Never add a medication that was not mentioned at all.\n\n'

    '=== SELF-CHECK BEFORE RESPONDING ===\n'
    'Before outputting JSON, silently re-check each non-empty field against the transcript and notes: "Can I '
    'point to the exact line that supports this?" If not, set it back to null/[]. Confirm every '
    'free-text field is in the single dominant language, and that diagnosis was not invented in a '
    'conversation that never stated one.\n\n'

    '=== OTHERS ===\n'
    "If a segment's text appears to end one speaker's turn and begin another's, split it into two "
    "diarized_segments entries and estimate a reasonable time split.\n"
    'Return ONLY valid JSON (no markdown fences, no explanation). Schema:\n'
    '{\n'
    '  "diarized_segments": [{"id":0,"speaker":"Doctor","start":0.0,"end":5.0,"text":"..."}],\n'
    '  "summary": "2-3 sentence clinical summary using only stated facts (in conversation language)",\n'
    '  "encounter_type": "initial_consultation|follow_up|results_review|other",\n'
    '  "additional_notes": "social/environmental context, or null if none",\n'
    '  "extraction_confidence": "high|medium|low",\n'
    '  "subjective": {"chief_complaint":"","hpi_narrative":null,"symptoms":[],"pertinent_negatives":[],'
    '"clinical_findings_snomed":[{"term":"","local_term":"","snomed_code":null,"status":"present"}],'
    '"symptom_onset":"","medical_history":[],"current_medications":[],"allergies":[]},\n'
    '  "objective": {"physical_exam_findings":[],"vital_signs":null,"lab_and_ancillary_results":[]},\n'
    '  "assessment": {"diagnosis":[],"differential_diagnosis":[],"clinical_reasoning":null},\n'
    '  "plan": {"prescribed_medications":[{"name":"","dosage":"","frequency":"","duration":""}],'
    '"treatment_plan":[],"investigations_ordered":[],"referrals":[],"follow_up":"closing instructions or null"}\n'
    '}'
)

NOTES_HEADER = 'DOCTOR SUPPLEMENTAL NOTES (VITALS / LABS / EXAM / WORKING DIAGNOSIS):'


# ─────────────────────────────────────────────
#  Helpers
# ─────────────────────────────────────────────
def _client():
    key = os.environ.get("GEMINI_API_KEY")
    if not key:
        raise ValueError("GEMINI_API_KEY not found in environment / .env")
    return genai.Client(api_key=key)


def _fmt(segments):
    return '\n'.join(
        f'[{s["id"]}] ({s["start"]:.1f}s->{s["end"]:.1f}s) {s["text"].strip()}' for s in segments
    )


def _parse_json(raw):
    """Parse model output; tolerate stray markdown fences even in JSON mode."""
    raw = (raw or '').strip()
    if raw.startswith('```'):
        raw = '\n'.join(raw.split('\n')[1:])
        raw = raw.rsplit('```', 1)[0].strip()
    return json.loads(raw)


def _as_list(v):
    if v is None or v == '':
        return []
    return v if isinstance(v, list) else [v]


def _ensure_schema(result):
    """Guarantee every key the UI / CSV / ICD-10 mapper reads exists with the right type."""
    if not isinstance(result, dict):
        return result
    for sec in ('subjective', 'objective', 'assessment', 'plan'):
        if not isinstance(result.get(sec), dict):
            result[sec] = {}
    s, o, a, p = result['subjective'], result['objective'], result['assessment'], result['plan']
    for k in ('symptoms', 'pertinent_negatives', 'clinical_findings_snomed', 'medical_history',
              'current_medications', 'allergies'):
        s[k] = _as_list(s.get(k))
    s.setdefault('chief_complaint', None)
    s.setdefault('hpi_narrative', None)
    s.setdefault('symptom_onset', None)
    for k in ('physical_exam_findings', 'lab_and_ancillary_results'):
        o[k] = _as_list(o.get(k))
    o.setdefault('vital_signs', None)
    for k in ('diagnosis', 'differential_diagnosis'):
        a[k] = _as_list(a.get(k))
    a.setdefault('clinical_reasoning', None)
    for k in ('prescribed_medications', 'treatment_plan', 'investigations_ordered', 'referrals'):
        p[k] = _as_list(p.get(k))
    p.setdefault('follow_up', None)
    result.setdefault('diarized_segments', [])
    result.setdefault('additional_notes', None)
    return result


def _generate(user_msg):
    client = _client()  # keep a reference: a temporary Client is GC'd and closes its HTTP session
    resp = client.models.generate_content(
        model=GEMINI_MODEL,
        contents=user_msg,
        config={
            'system_instruction': SYSTEM_PROMPT,
            'response_mime_type': 'application/json',
        },
    )
    raw = (resp.text or '').strip()
    print(f'  RAW (first 200 chars): {raw[:200]}')
    return _ensure_schema(_parse_json(raw))


def _notes_block(doctor_notes):
    doctor_notes = (doctor_notes or '').strip()
    return f'\n\n{NOTES_HEADER}\n{doctor_notes}' if doctor_notes else ''


# ─────────────────────────────────────────────
#  Public API
# ─────────────────────────────────────────────
def diarize_and_extract_soap(segments, doctor_notes=""):
    """Whisper/Gemini-STT segments -> diarized segments + SOAP dict (None on failure)."""
    print('\n[3/3] Sending to Gemini for diarization + SOAP extraction...')
    user_msg = ('Label each segment as Doctor or Patient and extract SOAP.\n\nTRANSCRIPT:\n'
                + _fmt(segments) + _notes_block(doctor_notes))
    try:
        return _generate(user_msg)
    except Exception as e:
        print(f'[ERROR] {e}')
        traceback.print_exc()
        return None


def diarize_and_extract_soap_from_text(raw_text, doctor_notes=""):
    """Raw live transcript text (+ optional doctor notes) -> diarized segments + SOAP dict."""
    print('\n[Live] Sending raw text to Gemini for diarization + SOAP extraction...')
    raw_text = (raw_text or '').strip()
    if raw_text:
        user_msg = ('Diarize the following raw text transcript (split it into logical Doctor and Patient '
                    'turns) and extract SOAP.\n\nRAW TRANSCRIPT:\n' + raw_text)
    else:
        user_msg = ('There is no conversation transcript. Extract SOAP only from the doctor notes below; '
                    'return diarized_segments as [].')
    user_msg += _notes_block(doctor_notes)
    try:
        return _generate(user_msg)
    except Exception as e:
        print(f'[ERROR] {e}')
        traceback.print_exc()
        return None


def _format_item(x):
    """Readable string for list items that are dicts (SNOMED findings, prescriptions)."""
    if isinstance(x, dict):
        if 'snomed_code' in x or 'term' in x:
            term = x.get('term') or x.get('local_term') or ''
            return f"{term} ({x.get('snomed_code')}: {x.get('status')})"
        return ' '.join(str(v) for v in x.values() if v)
    return str(x)

def _cell_value(val):
    if val is None:
        return ""
    if isinstance(val, list):
        formatted_items = []
        for item in val:
            if item is not None and item != "":
                text = _format_item(item)
                if text.strip():
                    formatted_items.append(text.strip())
                # formatted_items.append(text)
        return " | ".join(formatted_items)
    return _format_item(val)





def  _flatten(df):
    """Join list columns with ' | ', formatting dict items readably (CSV-safe)."""
    for col in df.columns:
        if df[col].apply(lambda x: isinstance(x, list)).any():
            df[col] = df[col].apply(
                lambda x: ' | '.join(_format_item(i) for i in x) if isinstance(x, list) else x
            )
    return df
