# SNOMED-CT Implementation Plan

## Stage 1: Current State (Built)
- Gemini extracts symptoms (present and denied) from the Subjective section and guesses their SNOMED-CT codes.
- Shown as color-coded chips in the UI (green = present, red = denied) and exported to CSV.
- **Limitation:** Codes are AI-guessed (can be wrong), chips are read-only, and output is not in SatuSehat format yet.

## Stage 2: Verified Lookup (Next)
- Let Gemini extract only the clinical terms, then look up official SNOMED-CT codes from a real source:
  - **Public API** (e.g., `tx.fhir.org`) — easy, needs internet.
  - **Local CSV** — fast, works offline.
  - **Hybrid** — check local CSV first, then API.
- Show "no code" if no match is found instead of guessing.
- Make UI chips editable so doctors can search or fix codes.

## Stage 3: SatuSehat Export (Future)
- Format verified findings into SatuSehat-compliant **HL7 FHIR R4** JSON (`Condition` / `Observation`) with a preview button in the UI.

## Things to Check First
- **Seniors' CTISC paper:** See if CTISC overlaps with or affects SNOMED-CT.
- **Test Stage 1 in the browser:** Check how accurate Gemini's current codes are.
- **Licensing & offline needs:** Confirm SNOMED-CT license rules and whether the hospital needs offline lookup.
- **Working Diagnosis:** Decide if we also want to map diagnoses to SNOMED-CT later (currently symptoms only).
