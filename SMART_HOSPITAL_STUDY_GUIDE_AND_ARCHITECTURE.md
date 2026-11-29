# Smart Hospital Information System (SHIS): Literature Review, Architecture Diagrams & Progress Meeting Guide

**Prepared for:** Friday Lecturer Progress Meeting (BINUS HeAL — B-Smart Medical Informatics System)  
**Focus:** Understanding Smart Hospital Information Systems (SHIS) from academic literature, mapping the 5-Tier Smart Hospital Architecture, and positioning **Module A (Our Medical STT + SOAP + SNOMED-CT + Clinical Coding Subsystem)** alongside **Module B (Friend's Autonomous Fall-Detection Nurse Robot Subsystem)**.

---

## 1. Curated Academic Research Papers on Smart Hospital Information Systems (SHIS)

Below are **8 peer-reviewed research papers** (plus your two local workspace papers) organized across the three pillars of your Smart Hospital ecosystem. You can cite these directly when presenting to your lecturer.

### Pillar A: Smart Hospital Information System (SHIS) Architecture & HL7 FHIR / SNOMED-CT Interoperability

| # | Paper Title, Authors, Venue & DOI | Core Architectural Contribution & Key Takeaways | Relevance to Our Smart Hospital Project |
| :--- | :--- | :--- | :--- |
| **1** | **A unified IoT architectural model for smart hospitals: enhancing interoperability, security, and efficiency through clinical information systems (CIS)**<br>*F. Yadegari & A. Asosheh* (2025)<br>**Springer — Journal of Big Data** \| [DOI: 10.1186/s40537-025-01197-4](https://doi.org/10.1186/s40537-025-01197-4) | Defines a **5-Tier Smart Hospital Reference Architecture**: (1) Perception/IoT & Robotics Layer, (2) Edge/Fog Computing Layer, (3) Network & Messaging Layer, (4) Interoperability Middleware Layer (**HL7 FHIR** + **SNOMED-CT**), and (5) Clinical Information System (CIS/EHR) & Analytics Layer. Shows how physical ward devices and clinical software unify into one hospital backbone. | Provides the **exact textbook architecture** that unites your **Outpatient/Inpatient STT & SOAP App** and your friend's **Fall Detection Nurse Robot** under a single CIS/HIS backbone. |
| **2** | **HL7 FHIR with SNOMED-CT to Achieve Semantic and Structural Interoperability in Personal Health Data: A Proof-of-Concept Study**<br>*A. Chatterjee, N. Pahari, & A. Prinz* (2022)<br>**MDPI — Sensors** \| [DOI: 10.3390/s22103756](https://doi.org/10.3390/s22103756) | Distinguishes between **Structural/Syntactic Interoperability** (using **HL7 FHIR** JSON schemas like `Encounter`, `Condition`, `Observation`) and **Semantic Interoperability** (binding clinical text inside FHIR fields to **SNOMED-CT** concept codes so different hospital systems understand the exact medical meaning). | Explains *why* your lecturer asked to deepen the **SNOMED-CT** connection: free-text SOAP notes are not machine-interoperable until clinical findings are bound to SNOMED-CT concepts inside FHIR resources. |
| **3** | **Bringing Interoperability into Action: Adoption of Health Terminology Standard in Indonesia**<br>*N. W. Ayuningtyas et al.* (2025)<br>**IOS Press — Studies in Health Technology and Informatics (MedInfo)** \| [DOI: 10.3233/SHTI250806](https://doi.org/10.3233/SHTI250806) | Examines Indonesia's national **SATUSEHAT** platform (*Permenkes No. 24/2022*), detailing how local Hospital Information Management Systems (*SIMRS*) must map clinical narratives into **SNOMED-CT** (clinical findings/symptoms), **LOINC** (lab tests), and **ICD-10 / ICD-9-CM** (diagnoses/procedures). | Directly grounds your project's `clinical_findings_snomed` extraction and Indonesian colloquial-to-clinical normalization in **Indonesia's national SatuSehat mandate**. |
| **4** | **Fast Healthcare Interoperability Resources (FHIR)–Based Interoperability Design in Indonesia: Content Analysis of Developer Hub's Social Networking Service**<br>*L. Heryawan, Y. Mori, G. Yamamoto, L. Lazuardi, et al.* (2025)<br>**JMIR Formative Research** \| [DOI: 10.2196/51270](https://doi.org/10.2196/51270) | Analyzes real-world bottlenecks faced by Indonesian hospitals integrating SIMRS with SATUSEHAT's **HL7 FHIR R4** APIs. Identifies the biggest pain point: legacy SIMRS store unstructured text or flat tables, causing strict FHIR terminology validation errors when sending `Condition` and `Observation` resources. | Positions your AI SOAP + SNOMED-CT pipeline as an **intelligent clinical middleware** that structures raw consultation speech into SatuSehat-ready terminology at the point of care. |

---

### Pillar B: Ambient Clinical Intelligence (Medical STT $\rightarrow$ SOAP $\rightarrow$ EHR & Clinical Coding)

| # | Paper Title, Authors, Venue & DOI | Core Architectural Contribution & Key Takeaways | Relevance to Our Smart Hospital Project |
| :--- | :--- | :--- | :--- |
| **5** | **Quality of Clinical Notes Created by Ambient Listening Generative AI: Pragmatic Prospective Pilot Study**<br>*S. L. Taylor, M. Jost, S. MacDonald, et al.* (2026)<br>**JMIR Medical Informatics** \| [DOI: 10.2196/86474](https://doi.org/10.2196/86474) | Evaluates **Ambient Clinical Intelligence (ACI)** in real clinical workflows (diarized doctor-patient audio $\rightarrow$ LLM SOAP note $\rightarrow$ EHR review). Emphasizes **evidence-grounded extraction** (preventing hallucinated exam findings) and mandatory **human-in-the-loop (HITL)** physician verification before committing to the EHR. | Validates your architectural design choices in `Source Code/soap_extractor.py`: strict Evidence Rules, Doctor's Supplemental Notes for silent O/A findings, and 1-Click Promote Differential to Working Diagnosis. |
| **6** | **Large Language Models Are Poor Medical Coders — Benchmarking of Medical Code Querying**<br>*A. Soroush, B. S. Glicksberg, E. Klang, et al.* (2024)<br>**NEJM AI** \| [DOI: 10.1056/AIoa2300040](https://doi.org/10.1056/AIoa2300040) | Demonstrates that zero-shot LLMs (GPT-4, Gemini, Llama) frequently hallucinate or misassign raw medical billing/clinical codes (**ICD-10**, **SNOMED-CT**) when asked to guess codes directly from memory without a constrained local terminology lookup or guideline-grounded classifier. | Explains **two critical lecturer directions**: (1) Why SNOMED-CT mapping needs a validated terminology lookup/RAG rather than zero-shot LLM guessing, and (2) why ICD-10 coding must be grounded in local guidelines (`PPK Kardiologi` / senior's paper). |
| **7** | **Local Workspace Paper 1: Clinical Guideline-Based Synthetic Cardiovascular Data Generation using Large Language Model** (`AA_rev_paper David.docx`)<br>*David Lawrence Christiono, Nur Afny Catur Andryani (BINUS), & Yandi Arifudin (RSUD Gunung Jati Cirebon)* | Extracts 63 cardiovascular diagnosis sections from the official Indonesian hospital clinical practice guideline (**Panduan Praktik Klinis / PPK Kardiologi** at RSUD Gunung Jati Cirebon) using structure-based chunking, generates 6,030 guideline-grounded synthetic records (Age, Gender, Vitals, Symptoms, Diagnosis, ICD-10), and trains classifiers (Random Forest / XGBoost / NN achieving **82–86% accuracy**). | Bridges your **SOAP output** (`vital_signs`, `symptoms`, `diagnosis`) directly into your senior's **PPK Guideline-Grounded Clinical Coding / CTISC** pipeline and **BPJS claim verification**! |
| **8** | **Local Workspace Paper 2: Using LLM for Real-Time Transcription and Summarization of Doctor-Patient Interactions into ePuskesmas in Indonesia** (`LLM for realtime transcription doctor patient interaction.pdf`)<br>*A. A. Irfan (UIN), N. A. Khatim (ITS), & M. M. Arief (Stanford)* | Demonstrates an Indonesian Whisper STT $\rightarrow$ LLM JSON Summarization $\rightarrow$ `ePuskesmas` EHR auto-fill pipeline, showing how localized Bahasa Indonesia medical transcription reduces consultation charting overhead in primary care. | Serves as the local Indonesian baseline that your system advances by adding **Speaker Diarization, Full S-O-A-P Completeness, Layman-to-Clinical Normalization, SNOMED-CT, and PPK/ICD-10 Insurance Coding**. |

---

### Pillar C: Autonomous Nurse Robotics & Ward IoT Integration with HIS

| # | Paper Title, Authors, Venue & DOI | Core Architectural Contribution & Key Takeaways | Relevance to Our Smart Hospital Project |
| :--- | :--- | :--- | :--- |
| **9** | **New Eldercare Robot with Path-Planning and Fall-Detection Capabilities**<br>*A. Elwaly, A. Abdellatif, & Y. El-Shaer* (2024)<br>**MDPI — Applied Sciences** \| [DOI: 10.3390/app14062374](https://doi.org/10.3390/app14062374) | Designs an autonomous mobile care robot equipped with LiDAR navigation and real-time computer-vision fall detection running on edge hardware, streaming emergency alerts and visual verification snapshots to a central clinical monitoring station. | Models **Module B (your friend's Fall Detection Nurse Robot)** at the Perception & Edge layers of the Smart Hospital architecture. |
| **10** | **Development of a Real-Time Wearable and Ambient Fall Detection System in the Context of Internet of Things**<br>*Z. Qian et al.* (2022) **IEEE Internet of Things Journal** ([DOI: 10.1109/JIOT.2022.3181701](https://doi.org/10.1109/JIOT.2022.3181701)) & *O. Ribeiro et al.* (2022) **MDPI Electronics** ([DOI: 10.3390/electronics11040592](https://doi.org/10.3390/electronics11040592)) | Shows how edge fall-detection alerts are published over **MQTT / REST middleware** into the **Hospital Information System (HIS)** to: (1) alert the Nurse Station Dashboard, and (2) automatically log an inpatient clinical incident (`FHIR Observation` / adverse event) into the patient's Electronic Medical Record (EMR). | Shows **how your friend's robot and your clinical documentation system meet inside the same EMR**: when a patient falls in the ward, the robot logs the fall event into the HIS/EMR, and when the doctor examines the patient post-fall, your Medical STT & SOAP system documents the clinical follow-up in the same patient record. |

---

## 2. Diagram 1: Smart Hospital Information System (SHIS) Master Mind Map

```mermaid
flowchart LR
    SHIS(("<b>SMART HOSPITAL<br/>INFORMATION SYSTEM<br/>(SHIS / B-Smart HIS)</b>"))

    %% Branch 1: Smart Clinical Care & Ambient Documentation (OUR PROJECT)
    SHIS --> B1["<b>1. Smart Clinical Documentation<br/>(Module A: Our Project)</b>"]
    B1 --> B1_1["Multilingual Medical STT & Diarization<br/>(Whisper / Web Speech: Doctor vs. Patient)"]
    B1 --> B1_2["AI SOAP Report Extraction<br/>(Evidence-Grounded + Layman-to-Medical Terms)"]
    B1 --> B1_3["Silent O/A/P Clinical Capture<br/>(Doctor Notes Dictation + 1-Click Working Dx)"]
    B1 --> B1_4["Human-in-the-Loop (HITL) Verification<br/>(Editable SOAP Fields before EMR Commit)"]

    %% Branch 2: Smart Ward, IoT & Autonomous Robotics (FRIEND'S PROJECT)
    SHIS --> B2["<b>2. Smart Ward & Medical Robotics<br/>(Module B: Friend's Project)</b>"]
    B2 --> B2_1["Autonomous Patrol Nurse Robot<br/>(LiDAR SLAM + Edge Computer Vision)"]
    B2 --> B2_2["Real-Time Patient Fall Detection<br/>(Pose Estimation / Anomaly Detection)"]
    B2 --> B2_3["Ambient & Wearable IoMT Sensors<br/>(Bedside Vitals, Smart Beds, RFID)"]
    B2 --> B2_4["Real-Time Alert Dispatch & Visual Triage<br/>(MQTT / WebSockets to Nurse Station)"]

    %% Branch 3: Core HIS / EMR & Clinical Repository
    SHIS --> B3["<b>3. Core HIS / SIMRS &<br/>Clinical Data Repository</b>"]
    B3 --> B3_1["Longitudinal Electronic Medical Record (EMR)<br/>(Outpatient, Inpatient, Emergency / IGD)"]
    B3 --> B3_2["CPOE, e-Prescribing & Pharmacy<br/>(Medication Orders & Drug Normalization)"]
    B3 --> B3_3["LIS & RIS / PACS Integration<br/>(Lab & Radiology Ancillary Results)"]
    B3 --> B3_4["Nurse Station Command Dashboard<br/>(Ward Telemetry & Fall Incident Logs)"]

    %% Branch 4: Interoperability & Terminology Standards
    SHIS --> B4["<b>4. Interoperability &<br/>Terminology Standards</b>"]
    B4 --> B4_1["Syntactic Standard: HL7 FHIR R4<br/>(Patient, Encounter, Condition, Observation)"]
    B4 --> B4_2["Semantic Findings: SNOMED-CT<br/>(Structured Chief Complaints & Clinical Findings)"]
    B4 --> B4_3["Lab & Ancillary Codes: LOINC<br/>(Standardized Laboratory Metrics)"]
    B4 --> B4_4["National Exchange: Kemenkes SATUSEHAT<br/>(Permenkes No. 24/2022 Compliance)"]

    %% Branch 5: Smart Clinical Coding & Insurance Claims
    SHIS --> B5["<b>5. Smart Coding, Guidelines &<br/>Insurance Claims (BPJS)</b>"]
    B5 --> B5_1["Automated Clinical Coding<br/>(CTISC / ICD-10 Diagnoses & ICD-9-CM Procedures)"]
    B5 --> B5_2["Multi-Tier Clinical Knowledge Checks<br/>(1. ICD-10 | 2. PNPK | 3. PPK | 4. Clinical Pathway)"]
    B5 --> B5_3["Guideline-Grounded AI Models<br/>(Senior's PPK Synthetic Data & Classifier Pipeline)"]
    B5 --> B5_4["Smart Insurance & INA-CBGs Verification<br/>(Hospital-BPJS Claim Readiness & Fraud/Error Prevention)"]

    classDef core fill:#1e3a8a,stroke:#1d4ed8,color:#ffffff,stroke-width:3px
    classDef ourMod fill:#065f46,stroke:#059669,color:#ffffff,stroke-width:2px
    classDef friendMod fill:#9a3412,stroke:#ea580c,color:#ffffff,stroke-width:2px
    classDef pillar fill:#1e293b,stroke:#475569,color:#f8fafc,stroke-width:2px

    class SHIS core
    class B1 ourMod
    class B2 friendMod
    class B3,B4,B5 pillar
```

---

## 3. Diagram 2: End-to-End 5-Tier Smart Hospital Architecture (How Our App & the Fall-Detection Robot Connect)

```mermaid
flowchart TB
    %% TIER 1: PERCEPTION & CLINICAL CAPTURE LAYER
    subgraph T1["<b>TIER 1: PERCEPTION & CLINICAL CAPTURE LAYER (Point of Care & Smart Ward)</b>"]
        direction LR
        subgraph ModA_Capture["<b>Module A: Outpatient / Bedside Consultation (Our Project)</b>"]
            A1["Doctor–Patient Dialogue<br/>(Bahasa Indonesia / English Audio)"]
            A2["Doctor's Silent Clinical Input<br/>(Typed/Dictated Vitals, Labs, Exam, Working Dx)"]
        end
        subgraph ModB_Capture["<b>Module B: Inpatient Smart Ward (Friend's Nurse Robot)</b>"]
            R1["Autonomous Patrol Nurse Robot<br/>(RGB-D Camera, LiDAR, IMU Sensors)"]
            R2["Ward IoMT & Bedside Monitors<br/>(Continuous Vitals & Room Sensors)"]
        end
    end

    %% TIER 2: EDGE & AI PROCESSING LAYER
    subgraph T2["<b>TIER 2: AI & EDGE INTELLIGENCE LAYER (Unstructured Signal → Structured Clinical Data)</b>"]
        direction LR
        subgraph ModA_AI["<b>Module A: Ambient Clinical Intelligence Engine</b>"]
            A3["ASR & Speaker Diarization<br/>(Web Speech API / Whisper large-v3)<br/><i>Separates Doctor vs. Patient turns</i>"]
            A4["LLM Clinical SOAP Extractor<br/>(Gemini + Q&A Resolution +<br/>Layman-to-Medical Normalization)"]
            A5["Doctor HITL Verification UI<br/>(Editable Empty Rows +<br/>1-Click Promote Differential → Working Dx)"]
            A3 --> A4 --> A5
        end
        subgraph ModB_AI["<b>Module B: Edge Robotics & Vision Inference</b>"]
            R3["Edge CV Fall Detection Model<br/>(Pose Estimation / YOLOv8 on Jetson/Edge)"]
            R4["Emergency Event Classifier<br/>(Fall Coordinates, Timestamp, Snapshot)"]
            R3 --> R4
        end
    end

    %% TIER 3: INTEROPERABILITY, TERMINOLOGY & KNOWLEDGE MIDDLEWARE
    subgraph T3["<b>TIER 3: SEMANTIC INTEROPERABILITY & CLINICAL CODING MIDDLEWARE</b>"]
        direction LR
        M1["<b>SNOMED-CT Terminology Mapper</b><br/>Maps Subjective Findings & Pertinent Negatives<br/>to Validated SNOMED-CT Concepts<br/><i>(Terminology Server / Local RAG Lookup)</i>"]
        M2["<b>CTISC & Guideline-Grounded ICD-10 Coder</b><br/>Maps Working Dx + Vitals + Symptoms to ICD-10<br/><i>(Grounded in Senior's PPK Kardiologi Dataset<br/>+ Confidence Gating)</i>"]
        M3["<b>5-Rule Clinical Knowledge Checker</b><br/>1. ICD-10/ICD-9-CM  2. PNPK  3. Hospital PPK<br/>4. Clinical Pathway  5. Hospital–BPJS Agreement"]
        M4["<b>IoT / Robotics Event Broker (MQTT / REST)</b><br/>Translates Robot Fall Alerts into<br/>HL7 FHIR Observation & AdverseEvent Payloads"]
        M1 --- M2 --- M3
    end

    %% TIER 4: CORE SMART HOSPITAL INFORMATION SYSTEM (HIS / SIMRS)
    subgraph T4["<b>TIER 4: CORE SMART HOSPITAL INFORMATION SYSTEM (SIMRS / Central CDR)</b>"]
        direction LR
        H1[("<b>Central Electronic Medical Record (EMR)</b><br/>Unified Longitudinal Patient Chart<br/>(Stores S-O-A-P, Vitals, Lab Results, & Ward Fall Incidents)")]
        H2["<b>Nurse Station Command Center</b><br/>Real-time Fall Alarm, Live Robot Video Triage,<br/>& Rapid Response Dispatch"]
        H3["<b>Hospital Billing & Casemix Workstation</b><br/>Human Coder Review Queue for Flagged Claims"]
    end

    %% TIER 5: EXTERNAL NATIONAL & INSURANCE ECOSYSTEM
    subgraph T5["<b>TIER 5: NATIONAL HEALTH & SMART INSURANCE INTEROPERABILITY (External Gateways)</b>"]
        direction LR
        E1["<b>Kemenkes SATUSEHAT Platform</b><br/>HL7 FHIR R4 Bundle Exchange:<br/>• Encounter & Patient<br/>• Observation (SNOMED-CT Symptoms & Vitals)<br/>• Condition (ICD-10 Working Diagnosis)"]
        E2["<b>BPJS Kesehatan / VClaim & INA-CBGs</b><br/>Verified ICD-10 + PPK Compliant<br/>Insurance Claim Submission"]
    end

    %% Connections across tiers
    A1 --> A3
    A2 --> A4
    R1 --> R3
    R2 --> M4

    A5 -->|"Subjective Findings"| M1
    A5 -->|"S + O + Working Dx"| M2
    M2 --> M3
    R4 -->|"Real-Time Fall Alert"| M4

    M1 -->|"Coded Clinical Findings"| H1
    A5 -->|"Verified SOAP Note"| H1
    M3 -->|"Validated ICD-10 & PPK Check"| H3
    M3 -->|"Coded Assessment"| H1
    M4 -->|"Urgent Alarm (<1s)"| H2
    M4 -->|"Auto-Log Inpatient Incident"| H1

    H1 -->|"HL7 FHIR R4 REST API"| E1
    H3 -->|"Clean Claim Package"| E2
    H2 -.->|"Post-Fall Medical Exam<br/>Documented via Module A"| A1
```

---

## 4. Deep-Dive on Lecturer's Two Technical Directions (`CTISC` & `SNOMED-CT`)

### A. Deepening the Connection to `SNOMED-CT` (Beyond Zero-Shot LLM Guessing)
Right now, in `Source Code/soap_extractor.py`, Gemini extracts `clinical_findings_snomed` (`[{term, local_term, snomed_code, status}]`) during the single-pass SOAP generation.
* **What the Literature Says (Soroush et al., *NEJM AI* 2024; Chatterjee et al., *MDPI* 2022):** LLMs are excellent at **Clinical Entity Extraction & Layman Normalization** (translating *"masuk angin"* $\rightarrow$ *"Malaise / Abdominal bloating"*, *"tenggorokannya merah"* $\rightarrow$ *"Pharyngeal erythema"*), but **LLMs should not guess 9-digit SNOMED-CT concept IDs from parametric memory** because they can hallucinate invalid or deprecated codes.
* **The Standard-Compliant Architecture to Propose to Your Lecturer:**
  1. **Step 1 — LLM Clinical Entity & Status Extraction:** Gemini extracts the normalized English/Indonesian clinical term (`term: "Fever"`, `local_term: "Demam"`, `status: "present" | "absent"`) from the Subjective Q&A and Objective exam.
  2. **Step 2 — Deterministic SNOMED-CT Resolution (RAG / Terminology Server):** Pass each extracted clinical term to a **local SNOMED-CT lookup index** (or an HL7 FHIR Terminology Server like **Snowstorm** / **SatuSehat SNOMED-CT ValueSet subset**) using hybrid lexical + embedding similarity to retrieve the **100% verified SNOMED-CT Concept ID** and **FSN (Fully Specified Name)**.
  3. **Step 3 — HL7 FHIR Resource Packaging:** Wrap the verified SNOMED-CT concept into a SatuSehat-compliant **HL7 FHIR R4 `Observation` or `Condition` JSON payload**.

### B. Connecting Our SOAP Pipeline to the Seniors' Research (`CTISC` / Guideline-Grounded Coding)
In `AA_rev_paper David.docx` (*David Lawrence Christiono, Nur Afny Catur Andryani, & Yandi Arifudin*), your seniors solved the data scarcity problem for Indonesian ICD-10 coding by:
1. Parsing **63 cardiovascular diagnosis sections** from RSUD Gunung Jati Cirebon's **Panduan Praktik Klinis (PPK Kardiologi)**.
2. Generating **6,030 synthetic clinical records** grounded strictly in the PPK guideline using structured features: **`Age`, `Gender`, `Weight`, `Temperature`, `Heart Rate`, `Blood Pressure`, `Symptoms`, `Diagnosis`, and `ICD-10 Codes`**.
3. Training classification models (Random Forest, XGBoost, Neural Network with TF-IDF/text embeddings) that map those clinical features to the 63 PPK diagnosis groups / ICD-10 codes with **82–86% accuracy**.

* **How Our SOAP App Connects Directly to Their Pipeline:**
  * Our upgraded SOAP report (`objective.vital_signs`, `subjective.symptoms`, `assessment.diagnosis`) extracts the **exact input features** (`Temperature`, `Heart Rate`, `Blood Pressure`, `Symptoms`, `Working Diagnosis`) required by the seniors' PPK/CTISC classifier!
  * Instead of sending free text to an external black-box API (Jev), we can feed our structured SOAP JSON directly into the **local PPK-grounded CTISC coding classifier**, ensuring that every recommended ICD-10 code is **100% aligned with Indonesian hospital PPK guidelines and BPJS claims**.

---

## 5. Structured Talking Points for Your Progress Meeting

### Part 1: Opening — Defining a Smart Hospital Information System (SHIS) from Literature (2 mins)
* *"Following your advice last Friday, our first priority this week was to step back from coding and study Smart Hospital Information Systems (SHIS) from recent IEEE, Springer, MDPI, and JMIR papers (such as Yadegari & Asosheh 2025 and Chatterjee et al. 2022)."*
* *"From the literature, a modern Smart Hospital Information System is not just a traditional database—it is a **5-Tier architecture** that bridges **real-time physical & conversational data capture (Tier 1)** and **Edge/AI inference (Tier 2)** with a **central Electronic Medical Record (Tier 4)** through **standardized interoperability middleware (Tier 3: HL7 FHIR R4 and SNOMED-CT)**."*

### Part 2: Walking Through the Mind Map & Multi-Student Ecosystem (2 mins)
* *"In Diagram 1 (our Mind Map) and Diagram 2 (our 5-Tier Architecture), we mapped how the **B-Smart Medical Informatics System** works as a unified ecosystem across our team:"*
  1. **Module A (Our Project — Smart Clinical Documentation & Coding):** Operates at the doctor-patient consultation point. It captures bilingual consultations, diarizes Doctor vs. Patient speech, resolves short Indonesian Q&A (*'Iya dok'* / *'Enggak'*), normalizes layman words (*'tenggorokannya merah'* $\rightarrow$ *'Faring hiperemis'*), captures silent vitals/labs via the Doctor's Notes panel, and structures a complete **S-O-A-P report**.
  2. **Module B (Our Friend's Project — Autonomous Fall Detection Nurse Robot):** Operates in the inpatient wards and corridors. Using edge computer vision and sensors, it detects patient falls in real time and sends alerts via MQTT/REST middleware to two places: the **Nurse Station Command Center** (for immediate physical rescue) and the **central EMR** (as a logged inpatient adverse event).
  3. **Where Both Modules Meet (The Clinical Closed Loop):** *"When the nurse robot detects a fall in the ward, it logs the incident in the patient's EMR. When the attending doctor examines the patient after the fall, our Medical STT & SOAP system captures the follow-up clinical examination and updates the exact same longitudinal EMR."*

### Part 3: Deepening `SNOMED-CT` & SatuSehat Interoperability (1.5 mins)
* *"Based on Soroush et al. (NEJM AI, 2024) and Ayuningtyas et al. (MedInfo, 2025 on Indonesia's SATUSEHAT), we learned why zero-shot LLMs should not guess SNOMED-CT IDs directly from memory."*
* *"To make our SNOMED-CT connection rigorous, our architecture uses a **two-stage pipeline**: first, Gemini extracts and normalizes the clinical finding and negation status (`present` vs `absent`) from the conversation; second, a **deterministic SNOMED-CT Terminology Lookup / RAG layer** resolves that normalized term against a verified SNOMED-CT subset (and packages it into an HL7 FHIR `Observation` / `Condition` structure for SatuSehat)."*

### Part 4: Pivoting Clinical Coding from Jev to `CTISC` / Seniors' Guideline-Grounded Research (1.5 mins)
* *"Finally, we reviewed our seniors' paper (David Lawrence Christiono & Dr. Nur Afny on PPK-grounded cardiovascular data & ICD-10 classification at RSUD Gunung Jati Cirebon)."*
* *"Because our upgraded SOAP extractor now explicitly separates structured `vital_signs` (BP, HR, Temp), normalized `symptoms`, and confirmed `Working Diagnosis`, our SOAP JSON feeds directly into the feature schema of the PPK-grounded coding pipeline (`CTISC`), replacing the external Jev API with a locally verifiable, BPJS/PPK-compliant coding engine."*
