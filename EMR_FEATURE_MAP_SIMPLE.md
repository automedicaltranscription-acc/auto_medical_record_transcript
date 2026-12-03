# Smart Hospital EMR — Simple Feature Map

| Feature | Short Description | Accessible Roles |
| :--- | :--- | :--- |
| **Staff Login & Role Access (RBAC)** | Single login page that routes each staff member to their workspace based on their role. | Doctor, Admin, Finance |
| **SOAP Consultation Transcription & Report** | Records doctor–patient speech, separates speakers, generates an editable SOAP report, and exports to CSV. | Doctor, Admin |
| **Patient Registration (ADT) & Scheduling** | Registers patient demographics, tracks admissions/discharges/transfers, and manages appointment schedules. | Admin |
| **Interoperability (SatuSehat / HL7 FHIR R4)** | Formats and exports standardized clinical records to Indonesia's national SatuSehat platform. | Admin |
| **Longitudinal EMR Chart** | Stores and displays a patient's full medical history, past visits, allergies, vitals, and SOAP notes over time. | Doctor |
| **SNOMED-CT Clinical Terminology** | Extracts symptoms from SOAP notes and maps them to verified SNOMED-CT medical codes. | Doctor |
| **CPOE (Electronic Orders)** | Lets doctors electronically order prescriptions, lab tests, and radiology scans. | Doctor |
| **Results Management (LIS / PACS)** | Displays incoming lab test results and medical imaging links with abnormal value flags. | Doctor |
| **CDSS (Clinical Decision Support)** | Shows real-time safety alerts for drug interactions, allergies, and clinical guidelines. | Doctor |
| **ICD-10 Diagnosis Coding** | Maps SOAP clinical findings to standardized ICD-10 diagnosis codes with confidence scoring. | Finance |
| **Insurance Modelling Software** | Simulates insurance coverage rules (e.g., BPJS/INA-CBGs or private insurers) to estimate covered vs. out-of-pocket costs. | Finance |
| **Billing, Charge Capture & Claims** | Turns documented procedures, medications, and ICD-10 codes into itemized bills and insurance claims. | Finance |
| **Patient Portal** | Separate external portal for patients to view visit summaries, cost estimates, and book appointments. | Patient |
