# Smart Hospital Information System (SHIS) — Summaries of Free-to-Read Papers

*Written 2026-11-23. Each paper was downloaded from its open-access page and read. The saved copies are in the `Research_Papers/` folder next to this file. Numbers and quotes come from the papers themselves.*

**Not included:** Rajaei et al. (2024), "Smart hospital definition: Academic and industrial perspective" (*Int J Med Inform*). It is probably paywalled and I could not read it. Get it through the BINUS library if you want it.

**Correction:** the DOI I gave earlier for Tilahun & Fritz was wrong. The correct one is **10.1186/s12911-015-0192-0**.

## Reading order

| Priority | Paper | What it gives you |
|---|---|---|
| 1 | Kwon et al. 2022 | A definition of a smart hospital, and the 8 types of smart hospital service. It matches your Korea video closely. |
| 2 | Kasrineh et al. 2023 | A warning against calling a hospital "smart" because it has one smart device. |
| 3 | Torab-Miandoab et al. 2023 | Why a HIS needs integration, and which standards make it work. |
| 4 | Bae et al. 2022 | A concrete Korean COVID example: wearables, telehealth and the HIS working together. |
| 5 | Tilahun & Fritz 2015 | What makes a hospital-wide EMR succeed or fail. |

---

## 1. Kwon et al. (2022) — Review of Smart Hospital Services in Real Healthcare Environments
*Healthcare Informatics Research 28(1):3–15. Seoul National University Hospital and others. DOI 10.4258/hir.2022.28.1.3. Open access, CC BY-NC.*

**What it does:** The authors note that "smart hospital" has never been rigorously defined. They reviewed the literature, then held a focus group of hospital-information-system experts. The result is one definition and eight service types, each with real examples.

**Background**
- Korea's earlier idea was the "**digital hospital**" (early 2000s). Its goal was "**four 'lesses'**": filmless, chartless, slipless, paperless. That was achieved with order entry (CPOE), PACS, EMR and hospital business systems.
- The paper treats "smart" as the next step after "digital".
- Definitions from different organisations all stress ICT-based **integrated management** of hospital resources (staff, facilities, information, equipment).
- McKinsey Health's key features of a smart hospital:
  1. Interoperability of systems
  2. Mobile integrated solutions
  3. Digitisation of all information
  4. A unified communication system
  5. Stable core infrastructure (fast network, identification, sensors)
  6. System automation

**The paper's definition:** *"Medical institutions that create new value and insights on patient safety, quality of care, cost-effectiveness, and patient-centeredness using ICT, and provide them in a quantitative manner to patients and medical staff."*

**The eight service types**

| # | Service type | Examples in the paper |
|---|---|---|
| 1 | **Location recognition and tracking** (RFID, BLE, Wi-Fi, UWB, QR) | Real-time tracking of medical equipment. A US hospital fitted RFID to infusion pumps and cut staff search time from up to 2 hours to 8–12 minutes. |
| 2 | **High-speed communication networks** (5G, Wi-Fi 6) | Wi-Fi 6 for busy hospital networks. A "5G-Smart Diabetes" monitoring system. |
| 3 | **IoT-based services** | Automated vital-sign sensors, and an ICU patch that alerts nurses and cut bedsores to about one-third. Mobile EMR with NFC tags. |
| 4 | **Mobile health** (phones, tablets, wearables) | Personal health records, hospital mobile EMR apps. Smartwatch heart-rate variability could signal COVID infection days before symptoms. |
| 5 | **AI-based services** | Clinical decision support. Johns Hopkins' capacity command centre dashboard. Smart speakers in wards (privacy is a concern). |
| 6 | **Robot services** | Autonomous transport robots (TUG) for blood, medicine, meals and waste. **Quarantine/UV disinfection robots.** A telepresence robot at SNUH. Companion robots. |
| 7 | **Extended reality** (VR/AR/MR) | Surgical planning, training, PTSD therapy. |
| 8 | **Telehealth** | Tele-ICU: at Johns Hopkins, ICU length of stay fell 30% and cost per case fell 24.6%. |

**Discussion and recommendations**
- The services help with COVID-era problems: tracking and IoT for ward asset management and patient monitoring, and robots, telehealth and XR for safer remote care.
- Needed to make smart hospitals spread: government incentives and policy, redesigning hospital workflows and buildings, close industry-hospital cooperation, and standardisation.
- Idea of a **"virtual expansion of hospitals"**: preventive care in homes and workplaces through wearables.
- Data from smart hospital services can define and measure quantitative indicators of medical value.

**Link to your videos:** your Korea video lines up with this paper:
- Quarantine robot → type 6
- Equipment location tracking → type 1
- Bluetooth thermometers and smart rings → types 3 and 4
- Patient monitoring → type 3
- Online consultation → type 8

I found nothing in it on voice recognition for operative records. Tiga Healthcare's modules are not covered here. They are the integrated-system side, which the Torab paper covers better.

---

## 2. Rasoulian Kasrineh et al. (2023) — Smart hospitals worldwide: a systematic review
*Physiology and Pharmacology 27(3):234–243. DOI 10.61186/phypha.27.3.234. Open access, CC BY-NC.*

**Method:** The authors searched PubMed, ScienceDirect, Embase, Scopus and IEEE. They found 808 studies and included **25**. The abstract says 25, but the discussion section says "18 retrieved articles", so the paper is inconsistent. Cite the abstract's figure with caution.

**Findings**
- 60% of the studies were from Asia. Publications peaked in 2012 and 2020.
- 72% involved a multidisciplinary team.
- 56% came from high-income countries.
- 32% focused on **patient care**. The other main focus was **resource management**.
- **RFID** was the most used technology, in 66.67% of studies. Sensors and IoT followed.
- Most studies were about implementing **one smart tool**, not a whole smart hospital. Only a few discussed architecture components, and one studied stakeholder attitudes.

**Main message (useful for your definition):**
- A smart hospital is more than a smart tool in a hospital. The paper says that deploying a smart device "should not be equated with the implementation of a smart hospital".
- The paper describes a smart hospital as a *"dynamic, digitalized environment at its core, driven by AI and incorporating a multitude of integrated technological innovations, all aimed at delivering maximum and real-time benefits to all connected individuals"*.
- Its history: "digital hospital" (paper to EHR) → HITECH Act (2009) boosts EHR → "digital" evolves into "smart".
- Prerequisite: clinical and administrative processes optimised together with innovative technology, which needs interconnected assets. Big data from the system is a key resource.
- Building a real smart hospital needs big investment, long return on investment and multidisciplinary teams. The authors argue that only large companies (they name Huawei Cloud and Alcatel-Lucent) can realistically do it, and that academic projects usually build smart *tools*.
- WHO is cited for a projected shortage of 18+ million health workers within a decade, which is part of the motivation.

---

## 3. Torab-Miandoab et al. (2023) — Interoperability of heterogeneous health information systems: a systematic literature review
*BMC Medical Informatics and Decision Making 23:18. DOI 10.1186/s12911-023-02115-5. Open access.*

**Problem:** Hospital systems are often proprietary, built for local use and incompatible. Patient data is scattered. Lack of interoperability lowers care quality and wastes money.

**Method:** PRISMA review. Of 5,851 titles retrieved, **36 articles** were analysed. The search terms included Hospital Information System, EMR/EHR and Clinical Information System.

**Findings**
- Most projects were national in scope and aimed at an electronic health record. Most settings were hospitals. Top countries: US, Italy, Portugal, Korea, Spain.
- The most common uses: **medical decision making, reimbursement, telehealth and disease surveillance**.
- Interoperability was mostly at the **semantic** level.
- Standards most used:
  - Transport: **HL7 FHIR**, DICOM
  - Content: **CDA**
  - Terminology: **SNOMED-CT, LOINC, ICD-10**
  - Security: HIPAA
- Architecture: **service-oriented architecture (SOA)** and web-based architectures were the most used. Technologies: XML, Java, SQL.
- The paper lists the levels of interoperability (technical, syntactic, pragmatic, dynamic, conceptual, structural, functional, semantic) and says semantic interoperability is the best choice because the receiving system understands the meaning.

**Benefits listed:**
- Fewer medical errors and no duplicate tests
- Less manual data entry and administrative cost
- Faster decisions
- Easier data sharing among providers, payers and labs

**Barriers listed:**
- Legacy systems and vendor lock-in
- Standards that are too broad and interpreted locally
- Staff resistance and paper records
- Funding and privacy

**Limitation (from the paper):** legal and organisational issues were not covered.

**Link to your videos:** this paper explains why Tiga Healthcare's integration of clinical and administrative modules is hard, and which standards make it work.

---

## 4. Bae et al. (2022) — Building and implementing a contactless clinical trial protocol for patients with COVID-19: A Korean perspective
*Frontiers in Medicine 9. Seoul National University Hospital. DOI 10.3389/fmed.2022.975243. Open access.*

**What it is:** a clinical trial protocol, **not** a description of a whole smart hospital. It is still a concrete example of how Korean hospitals used wearables and telehealth alongside the HIS during COVID.

**Setting:** SNUH ran four government **residential treatment centres (RTCs)** for mild or asymptomatic COVID patients. The Seongnam RTC had 334 beds, and over 34,000 patients were admitted. Only 3 doctors and 9 nurses were on site each day, so contact had to be minimised.

**The system around the trial (from the paper's introduction)**
- Patients self-reported vitals and symptoms through a **mobile app**. The data went **automatically into an EHR template in the hospital information system**.
- Other functions: cloud-based image sharing, remote consultation through apps and wearables, **monitoring dashboards**, and e-prescription.
- Telemedicine was normally not legal in Korea. It was temporarily allowed because of COVID.

**The trial**
- **120 patients** took part.
- Three data modes: **wearables** (Fitbit Charge 4, Garmin Venu sq and a patch thermometer), **video calls** (Zoom) and **online questionnaires** (Google Forms).
- Data collected: heart rate, HRV, respiratory rate, SpO₂, blood pressure, body temperature, activity and sleep. Also voice and video, and mental-health scores (depression, anxiety, stress, insomnia, resilience).
- Clinical records were also pulled from the hospital's clinical data warehouse.
- The goal was a remote patient management system using prediction algorithms.

**Results:** Participants were satisfied overall (video calls 4.33/5, wearables 3.56/5). **Ease of use was the lowest score** (2.85 for wearables, 2.38 for video calls). The authors suggest a "technical coordinator" to help patients, and training adapted to age and digital literacy.

**Link to your videos:** Korea's smart rings, thermometers and patient monitoring are examples of the telehealth modes in this paper. Use it as an example. Don't cite it as the definition of a smart hospital.

---

## 5. Tilahun & Fritz (2015) — Modeling antecedents of EMR system implementation success in low-resource setting hospitals
*BMC Medical Informatics and Decision Making. DOI 10.1186/s12911-015-0192-0. Open access.*

*I read the abstract and background only. I did not read the full methods and discussion.*

**What it does:** It tests the **DeLone & McLean information system success model** on EMR use in **five government hospitals in Ethiopia**. It surveyed **384 health professionals** and used structural equation modelling.

**Findings (from the abstract)**
- **System quality, information quality and service quality** all significantly increase both EMR use and user satisfaction.
- User satisfaction has the **strongest effect on perceived net benefit** (β = 0.60).
- **Computer literacy** mediates the effect of service quality on use and satisfaction.
- Advice for implementers: invest in technical support and infrastructure, give continuous basic computer training, and pay attention to system and information quality.

**Use for your presentation:** a point about **why hospital information systems fail or succeed**. Technology alone is not enough. User training, support and satisfaction decide it. It is older and about a low-resource setting, so use it as a human-factors point, not as a smart hospital reference.

---

## How the papers fit together

1. **What a smart hospital is** → Kwon (definition and 8 services) + Kasrineh (not just smart devices).
2. **Core of the system** → an integrated HIS (clinical, administrative, financial modules). This is the "hospital information system" in SHIS. Torab explains why integration is hard and which standards help.
3. **Smart layer on top** → the eight service types in Kwon. Bae gives a concrete example with wearables and telehealth feeding the HIS.
4. **Success factors** → Tilahun (user training and support) plus Torab (the barriers).

## Gaps you may still want to fill
- **Clinical, administrative and financial module breakdown:** none of these five papers lists it. Your Tiga Healthcare video is a stronger source here. Search for a paper on HIS modules or architecture (the unread Rajaei paper may help).
- **Voice recognition for operative records:** not covered by any of these papers.
- **Indonesian context:** not covered here. The SatuSehat papers I listed earlier would add it, but I have not read them either.
