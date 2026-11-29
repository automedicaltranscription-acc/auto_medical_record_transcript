# Project Context & Research Handoff: Smart Hospital Information System (SHIS) & Medical STT Integration

**Date:** 2026-11-23  
**Project Workspace:** `d:\Users\justi\OneDrive\Documents\Binus aso\Antigravity Medical STT`  
**Purpose of this Handoff:** Provide full context on our Medical STT / SOAP / Clinical Coding software, recent lecturer feedback, and the broader Smart Hospital ecosystem so the receiving agent can **find research papers, synthesize a study guide, and design an architecture diagram / mind map of a Smart Hospital Information System (SHIS)** for the next lecturer progress meeting.

---

## 1. Where Our Project Stands Today (What We Have Built)

We have built an AI-powered **Automatic Medical Record Transcription & Clinical Documentation Web Application** (`Source Code/server.py`, `Source Code/soap_extractor.py`, `Source Code/static/`) supporting **Bahasa Indonesia and English**:

1. **Live & Offline Consultation Transcription + Diarization:**
   - Captures doctor–patient consultations via the browser Web Speech API (live mode) or OpenAI Whisper `large-v3` / `medium` (offline batch pipeline in `stt_pipeline.py`).
   - Separates dialogue into **Doctor** vs. **Patient** conversational turns (`diarized_segments`) rendered as chat bubbles in the UI.
2. **Complete SOAP Report Generation (`soap_extractor.py` + Gemini):**
   - **Subjective (S):** Chief complaint, clinical HPI narrative (`hpi_narrative` / *Riwayat Penyakit Sekarang*), Q&A resolution (captures short *"Iya dok"* / *"Enggak"* confirmations and pertinent negatives / *keluhan yang disangkal*), and candidate **SNOMED-CT clinical findings** (`clinical_findings_snomed`) for Indonesia's **SatuSehat** platform.
   - **Objective (O) & Assessment (A) Completeness:**
     - **Layman-to-Medical Normalization:** Automatically translates everyday spoken terms into formal clinical terminology paired with the spoken phrase (e.g., *"tenggorokannya merah"* $\rightarrow$ *"Faring hiperemis"*, *"radang tenggorokan"* $\rightarrow$ *"Faringitis Akut"*).
     - **Doctor's Clinical Notes Panel (Type or Dictate):** Dedicated input for silent clinical findings not spoken to the patient (vital signs, physical exam, lab/radiology results in `lab_and_ancillary_results`, and working diagnosis).
     - **1-Click Promote Differential to Working Diagnosis (*Diagnosa Kerja*):** Keeps AI-reasoned differentials separate from the official Working Diagnosis until the doctor confirms one with a single click.
     - **Always-Visible Editable SOAP Fields & CSV Export:** Empty fields remain visible with placeholders so doctors can edit any S/O/A/P row directly in the UI and export to CSV.
3. **Clinical Coding Module (`jev_icd10_mapper.py` — Currently Being Pivoted):**
   - Previously implemented a prototype ICD-10 cardiovascular mapper using TypeSafe AI's Jev ("System One" model) + 367 PERKI cardiology ICD-10 codes with confidence-gating ($\ge 0.60$ auto-accept vs. flag for review).

> [!IMPORTANT]
> **Personal Reminder / Pending Action Item (Web App Testing):**
> The latest SOAP UI and prompt upgrades have only been tested via backend scripts so far—**I still need to do a live hands-on walkthrough in the browser web app** to test:
> - **Layman-to-Medical Term Normalization** (speaking/pasting everyday Indonesian terms like *"masuk angin"*, *"tenggorokannya merah"*, *"radang tenggorokan"* and checking the S, O, and A output).
> - **Doctor's Clinical Notes Panel** (typing and voice-dictating silent vitals, lab results, and working diagnosis, then clicking **Analyze / Re-Analyze with Notes**).
> - **1-Click Promote Differential (`+ Set as Working Dx`)** when no diagnosis is spoken aloud.
> - **Diarized Doctor vs. Patient Chat Bubbles**, **SatuSehat SNOMED-CT Chips**, and **Editing Empty SOAP Fields**.

---

## 2. Latest Lecturer Feedback (Friday Progress Meeting)

During the latest progress meeting, the lecturer provided three key directions:

1. **MAIN PRIORITY RIGHT NOW — Study Smart Hospital Information Systems (SHIS):**
   - Before writing more application code, the top priority for the next progress meeting is to **study Smart Hospital Information Systems from academic research papers** and **create a clear diagram / mind map** to explain how a Smart Hospital Information System works and where our subsystems plug in.
2. **Pivot Clinical Coding from Jev ICD-10 to `CTISC` (Based on Seniors' Research Paper):**
   - We will replace/update the current ICD-10 mapping approach with **CTISC** (referencing a research paper written by the user's seniors who worked on a related clinical coding/medical informatics project).
3. **Deepen the Connection to `SNOMED-CT` (SatuSehat Interoperability):**
   - Explore a more rigorous, standard-compliant connection between our SOAP Subjective/Clinical Findings extraction and **SNOMED-CT** terminology (beyond raw LLM zero-shot code guessing, e.g., terminology servers, FHIR Condition/Observation mapping, or local SNOMED-CT lookup/RAG).

---

## 3. The Bigger Picture: Multi-Student Smart Hospital Ecosystem

Our Medical STT & SOAP application is **not a standalone product**—it is one module inside a larger **Smart Hospital Information System (SHIS)** being developed collaboratively:

* **Module A (Our Project — Smart Outpatient/Clinical Documentation & Coding Subsystem):**
  - Doctor–patient speech-to-text, SOAP report generation, SNOMED-CT clinical finding extraction (SatuSehat readiness), and CTISC / clinical coding for EMR & insurance claims (BPJS / hospital knowledge checks: PNPK, PPK, Clinical Pathways).
* **Module B (Friend's Project — Autonomous Nurse / Fall Detection Robot Subsystem):**
  - An IoT / robotics / computer-vision **Fall Detection Nurse Robot** monitoring patients in wards/corridors, detecting falls or emergencies, and sending real-time alerts/telemetry into the hospital system.
* **Core Backbone (The Smart Hospital Information System — HIS / EMR / IoT Middleware):**
  - Connects clinical documentation (doctors/outpatient/inpatient EMR), intelligent ward robotics (fall detection nurse robot), interoperability standards (HL7 FHIR / SatuSehat, SNOMED-CT, ICD-10 / CTISC), clinical decision support, and hospital administrative/claim workflows.

---

## 4. Actionable Instructions for the Receiving Agent (Your Tasks in This New Chat)

Please help the user prepare for their upcoming lecturer progress meeting by completing the following steps:

### Task 1: Find & Summarize Research Papers on Smart Hospital Information Systems (SHIS)
Search for and curate **5–8 credible, recent academic research papers** (IEEE, Elsevier, Springer, MDPI, PubMed/PMC, etc.) covering:
1. **Smart Hospital Information System (SHIS) Architectures:** Core layers (Perception/IoT & Robotics Layer, Network/Middleware Layer, Data/HIS/EMR & Interoperability Layer using HL7 FHIR / SNOMED-CT, and Application/Clinical Decision Support Layer).
2. **AI Clinical Documentation + EHR/Terminology Integration:** Ambient clinical intelligence (STT $\rightarrow$ SOAP $\rightarrow$ SNOMED-CT / clinical coding) inside an HIS.
3. **Medical Robotics / Fall Detection Integration with HIS:** How autonomous nurse robots and patient monitoring IoT devices integrate with central hospital information systems and nursing stations.

*( Note: Also check if any local reference files in the workspace like `Smart Medical Informatics System.docx` or `AA_rev_paper David.docx` are relevant if the user asks to inspect local files.)*

### Task 2: Create a Clear Architecture Diagram & Mind Map for the Lecturer
Design **two visual diagrams** (using Mermaid flowcharts/mindmaps and/or an interactive HTML visual guide) that the user can present to their lecturer:
1. **Mind Map of a Smart Hospital Information System:** Breaking down the core domains of a Smart Hospital (Clinical Care & EMR, Smart Ward & Nurse Robotics, Interoperability & Standards [SNOMED-CT / FHIR / SatuSehat], Clinical Coding & Insurance Claims [CTISC / BPJS / PPK], Data & AI Layer).
2. **End-to-End System Architecture Diagram:** Explicitly showing how **Our Medical STT + SOAP + SNOMED-CT/CTISC App** and **The Friend's Fall Detection Nurse Robot** both connect into the central **Smart Hospital Information System (EMR / Notification Bus / SatuSehat & Claim Engine)**.

### Task 3: Prepare Talking Points for the Progress Meeting
Provide a concise, structured explanation the user can use to walk their lecturer through the mind map, explain what a Smart Hospital Information System is based on the literature, and show how the team's projects fit together.
