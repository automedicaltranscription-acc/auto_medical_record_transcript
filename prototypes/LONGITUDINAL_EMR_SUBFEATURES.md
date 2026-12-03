# Longitudinal EMR Patient Chart — Sub-Features Breakdown

This document explains every sub-feature included in the **Longitudinal EMR Patient Chart** UI prototype ([emr_patient_chart_prototype.html](file:///d:/Users/justi/OneDrive/Documents/Binus%20aso/Antigravity%20Medical%20STT/prototypes/emr_patient_chart_prototype.html)) and how it extends your existing **SOAP Transcription software** into a real Electronic Medical Record.

---

## 1. Navigation & Multi-Role Shell (Smart Hospital Context)
* **Hamburger Menu (`☰`) & Slide-Over SHIS Drawer:** Shows that the Patient Chart is one module inside a larger unified **Smart Hospital Information System (SHIS)** with Role-Based Access Control (RBAC). It groups modules by role:
  * **Clinical Workspace (Doctor):** Longitudinal EMR Chart *(Active)*, SOAP Transcription (STT) *(Built)*, Electronic Orders (CPOE), Lab & Imaging Results, CDSS Alerts.
  * **Administrative Workspace (Admin):** Patient Registration (ADT) & Queue, SatuSehat FHIR Sync.
  * **Financial Workspace (Finance):** Insurance Modelling *(Next)*, ICD-10 & Billing Claims.
* **Patient Switcher & Role Badge:** Lets the doctor switch between patient charts via MRN (`MRN-2026-0482`) while clearly displaying the active logged-in role (`Role: Doctor`).
* **Floating Bottom Quick-Switch Dock:** Provides 1-click switching between the doctor's two most frequent screens (**EMR Chart** ↔ **SOAP STT**), plus quick links to **Insurance Model** and **All Modules**.
* **Light / Dark Mode Toggle:** Matches your existing SOAP web app's theme preference.

---

## 2. Sticky Patient Identity & Safety Banner
Always stays visible at the top of the chart so clinicians never chart on the wrong patient or miss critical safety risks:
* **Patient Demographics & MRN:** Full name, unique Medical Record Number (`MRN`), age/sex, date of birth, and blood type.
* **Insurance Coverage Pill:** Displays active payer status (e.g., `BPJS Kesehatan — Kelas 1` or private insurer), linking administrative/financial context into the clinical view.
* **High-Visibility Allergy Alerts:** Prominent red warning badges (e.g., `⚠ Penicillin (Rash)`, `⚠ Aspirin (GI Bleeding)`) for immediate patient safety before prescribing.
* **Primary CTA (`+ New Consultation (SOAP STT)`):** Launches your existing SOAP transcription workflow pre-bound to the active patient's MRN.

---

## 3. Longitudinal Clinical Sidebar (Left Column)
This is what turns a one-off consultation note into a **longitudinal** EMR:
* **Chronological Visit Timeline:** Lists all past hospital encounters (ER admissions, outpatient follow-ups) with date, visit type, working diagnosis, and blood pressure snapshot. Clicking any visit loads that encounter's SOAP report on the right.
* **Longitudinal Vitals Trend Chart:** Line graph plotting **Systolic and Diastolic Blood Pressure** across visits over time, allowing doctors to see treatment progress (e.g., `158/96 → 142/88 → 128/82`) at a glance.
* **Active Problem List:** Persistent list of ongoing diagnoses (e.g., Congestive Heart Failure, Essential Hypertension) tagged with **ICD-10 codes** and onset dates.
* **Active Medications List:** Tracks the patient's current ongoing prescriptions with dosages and frequency (`sig`).

---

## 4. Encounter Detail & Structured SOAP Viewer (Right Column)
Connects your existing **SOAP Report** directly to each historical encounter:
* **Encounter Metadata & ICD-10 Coding Tag:** Displays visit date, encounter type, attending doctor, AI extraction source/confidence, and the mapped **ICD-10 code + confidence gate** (`AUTO_ACCEPT` / `FLAG_FOR_REVIEW`).
* **Encounter Action Toolbar:**
  * **Edit SOAP:** Toggles inline editing for all SOAP fields and saves updates back to the patient's chart.
  * **Export CSV:** Downloads the structured encounter report as a CSV file (matching your existing `/api/download_csv` feature).
  * **Send to Finance →:** Demonstrates the downstream handoff of verified SOAP + ICD-10 data to the Finance Workspace for **Insurance Modelling**.
* **Per-Visit Vitals Snapshot Strip:** Displays the vitals recorded during that specific visit (Blood Pressure, Heart Rate, SpO₂, Temperature).
* **4-Quadrant Structured SOAP Report:**
  * **S (Subjective):** Chief complaint, medical history, and **Extracted Symptom Chips** (color-coded for *present* vs. *denied* symptoms, tying into your symptom extraction work).
  * **O (Objective):** Physical exam findings.
  * **A (Assessment):** Working diagnosis and differential diagnosis.
  * **P (Plan):** Prescribed medications, treatment plan, investigations ordered, and follow-up schedule.
* **Archived Diarized Transcript:** Collapsible accordion storing the original **Doctor / Patient speaker-diarized dialogue** underneath the SOAP summary for traceability and auditing.

---

## 5. Integrated SOAP Consultation Modal (Live Capture Loop)
* Triggered from **`+ New Consultation (SOAP STT)`** or the bottom dock's **SOAP STT** button.
* Shows how the doctor records a new consultation inside the patient's chart—when finished, the generated SOAP report is automatically persisted at the top of the **Visit Timeline** and updates the **Blood Pressure Trend Chart**, closing the loop between your existing transcription tool and the EMR database.
