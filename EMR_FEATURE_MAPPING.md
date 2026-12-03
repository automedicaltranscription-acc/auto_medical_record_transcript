# Smart Hospital EMR — Feature Mapping & Architecture Overview

## 1. System Architecture Summary
* **Unified Staff Web App (with RBAC):** One web application and one `/login` screen, where user roles (`doctor`, `admin`, `finance`) determine which workspace and API endpoints are accessible.
* **Patient Portal (Future Separate App):** External-facing portal for patients, isolated from the internal hospital staff app.
* **External Systems (Integrations Only):** Third-party/national systems (`LIS`, `PACS`, `SatuSehat`, `BPJS / Insurers`) that connect to our EMR via APIs/standards—not software we build ourselves.

---

## 2. Smart Hospital EMR Feature Mapping Table

| Category | Module / Feature | Portal / Role | What It Does | Current Status | Role in Your Smart Hospital |
| :--- | :--- | :--- | :--- | :--- | :--- |
| **Administrative** | **SOAP Consultation Transcription & Report** | Staff App (`Doctor` & `Admin`) | Captures doctor–patient speech, performs speaker diarization (Doctor/Patient), generates editable structured SOAP JSON, and exports to CSV. | **Built (Current Focus)** | Automates consultation summarization and reduces clinician documentation burden. |
| **Administrative** | **User Auth & Role Access Control (RBAC)** | Staff App (`Doctor`, `Admin`, `Finance`) | Login authentication (`JWT`), separating user roles (`demo`, `premium` — expandable to `doctor`, `admin`, `finance`). | **Built (Basic)** | Protects patient data access and routes each staff member to their workspace. |
| **Administrative** | **Patient Registration (ADT) & Scheduling** | Staff App (`Admin`) | Manages patient demographics, Admission/Discharge/Transfer (ADT), queues, and doctor appointments. | **Planned (Future)** | Creates the core patient profile that links consultations to a persistent hospital ID. |
| **Administrative** | **Interoperability (SatuSehat / HL7 FHIR R4)** | Staff App (`Admin`) | Formats clinical findings (`Condition`, `Observation`) into standardized HL7 FHIR R4 JSON for national health exchange. | **Planned (Future)** | Prevents data silos by connecting the hospital EMR to external networks (e.g., SatuSehat). |
| **Administrative** | **Patient Portal** | Separate App (`Patient`) | External web/mobile view for patients to access visit summaries, lab results, cost estimates, and book appointments. | **Future Scope** | Improves patient engagement and reduces front-desk follow-up inquiries. |
| **Clinical** | **Longitudinal EMR Chart & Persistence** | Staff App (`Doctor`) | Central database storing a patient's full visit history, past diagnoses, allergies, vitals, and SOAP reports over time. | **Planned (Near-Term)** | Bridges the current session-only SOAP tool into a true persistent EMR. |
| **Clinical** | **SNOMED-CT Clinical Terminology** | Staff App (`Doctor`) | Extracts present/denied symptoms and maps them to verified SNOMED-CT concept codes. | **Prototype (Paused)** | Standardizes clinical terms inside SOAP notes so data is machine-readable. |
| **Clinical** | **CPOE (Electronic Orders)** | Staff App (`Doctor`) | Allows doctors to digitally order prescriptions (e-prescribing), lab tests, and radiology scans. | **Future Scope** | Connects the SOAP *Plan* section directly to Pharmacy, Lab (LIS), and Radiology workflows. |
| **Clinical** | **Results Management (LIS / PACS Integration)** | Staff App (`Doctor`) | Receives, displays, and trends lab test results and medical imaging links from external LIS/PACS, flagging abnormal values. | **Future Scope** | Feeds objective diagnostic data back into the doctor's EMR view. |
| **Clinical** | **CDSS (Clinical Decision Support)** | Staff App (`Doctor`) | Provides point-of-care alerts for drug interactions, allergies, red-flag symptoms, and clinical guidelines. | **Future Scope** | Improves patient safety using structured data from the EMR and SOAP notes. |
| **Financial** | **ICD-10 Diagnosis Coding** | Staff App (`Finance`) | Maps SOAP clinical findings to standardized ICD-10 diagnosis codes with confidence scoring (`AUTO_ACCEPT` / `FLAG_FOR_REVIEW`). | **Built (Paused, Cardio-only)** | Bridges clinical documentation to standardized codes needed for billing and claims. |
| **Financial** | **Insurance Modelling Software** | Staff App (`Finance`) | Simulates insurance coverage rules, estimates out-of-pocket vs. covered costs, and models claim outcomes (e.g., BPJS/INA-CBGs or private insurers). | **Planned (Next Major Financial Module)** | Helps hospitals and patients forecast coverage, optimize coding accuracy, and prevent claim denials. |
| **Financial** | **Billing, Charge Capture & Claims** | Staff App (`Finance`) | Automatically converts documented procedures, medications, and ICD-10 codes into itemized bills and insurance claims. | **Future Scope** | Automates the hospital revenue cycle and prevents unbilled services. |

---

## 3. External Systems (Connected via API / Standards — Not Built by Us)

| External System | Full Name / Owner | How Our EMR Connects to It |
| :--- | :--- | :--- |
| **LIS** | Laboratory Information System (Hospital Lab) | Sends lab orders (from CPOE) and receives structured test results. |
| **PACS** | Picture Archiving and Communication System (Radiology) | Retrieves DICOM imaging links/studies for doctors to view alongside the chart. |
| **SatuSehat** | Indonesian Ministry of Health (*Kemenkes*) Platform | Exports standardized clinical resources (`Condition`, `Observation`) using **HL7 FHIR R4**. |
| **BPJS / Insurers** | BPJS Kesehatan (*V-Claim* / INA-CBGs) & Private Insurers | Models coverage rules and submits electronic eligibility/claims data. |

---

## 4. Phased Project Roadmap
1. **Stage 1 (Current — Administrative Entry Point):** SOAP Consultation Transcription, Diarization, Editing, and CSV Export (`Built`), plus basic JWT Auth (`Built`).
2. **Stage 2 (Bridge — Clinical & Coding Standardization):** Persistent Longitudinal EMR Chart (`Planned`), Verified SNOMED-CT lookup (`Paused`), and expanded ICD-10 Coding (`Built / Paused`).
3. **Stage 3 (Expansion — Financial & Smart Hospital Ecosystem):** Insurance Modelling Software (`Planned`), Role-Based Workspaces (`Doctor`, `Admin`, `Finance`), CPOE/CDSS, External Integrations (`LIS`, `PACS`, `SatuSehat`, `BPJS`), and separate `Patient Portal` (`Future`).

*Related diagram: `smart_hospital_use_case.svg`*
