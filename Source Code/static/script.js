// ── Auth: redirect to login on 401 ──────────────────────────────────────────
const _originalFetch = window.fetch.bind(window);
window.fetch = async function(...args) {
    const response = await _originalFetch(...args);
    if (response.status === 401) {
        window.location.href = '/login';
        return response;
    }
    return response;
};

// ── Logout button ─────────────────────────────────────────────────────────────
document.addEventListener('DOMContentLoaded', () => {
    const btnLogout = document.getElementById('btn-logout');
    const themeToggleButton = document.getElementById('theme-toggle');

    if (btnLogout) {
        btnLogout.addEventListener('click', async () => {
            await fetch('/api/logout', { method: 'POST', credentials: 'include' });
            window.location.href = '/login';
        });
    }

    if (themeToggleButton) {
        themeToggleButton.addEventListener('click', toggleTheme);
    }

    loadThemePreference();
});

// Check for browser support
const SpeechRecognition = window.SpeechRecognition || window.webkitSpeechRecognition;

let recognition = null;
if (!SpeechRecognition) {
    console.warn("Web Speech API not supported. Recording disabled.");
} else {
    recognition = new SpeechRecognition();
    recognition.continuous = true;
    recognition.interimResults = true;
}

// DOM Elements
const btnStart = document.getElementById('btn-start');
const btnStop = document.getElementById('btn-stop');
const langSelect = document.getElementById('lang-select');
const statusDot = document.getElementById('status-dot');
const statusText = document.getElementById('status-text');
const finalTextEl = document.getElementById('final-text');
const interimTextEl = document.getElementById('interim-text');
const transcriptBox = document.getElementById('transcript-box');
const loadingOverlay = document.getElementById('loading-overlay');
const reportContent = document.getElementById('report-content');
const btnDownload = document.getElementById('btn-download');
const btnExportFhir = document.getElementById('btn-export-fhir');
const btnEdit = document.getElementById('btn-edit');
const reportActions = document.getElementById('report-actions');
const btnMapIcd10 = document.getElementById('btn-map-icd10');
const icd10Loading = document.getElementById('icd10-loading');
const icd10Content = document.getElementById('icd10-content');
const fhirModal = document.getElementById('fhir-modal');
const fhirModalClose = document.getElementById('fhir-modal-close');
const fhirModalBody = document.getElementById('fhir-modal-body');
const btnFhirCopy = document.getElementById('btn-fhir-copy');
const btnFhirDownload = document.getElementById('btn-fhir-download');
const diarizedView = document.getElementById('diarized-view');
const btnToggleRaw = document.getElementById('btn-toggle-raw');
const doctorNotesInput = document.getElementById('doctor-notes-input');
const doctorNotesPanel = document.getElementById('doctor-notes-panel');
const btnDictateNotes = document.getElementById('btn-dictate-notes');
const btnReanalyze = document.getElementById('btn-reanalyze');

const THEME_STORAGE_KEY = 'medical-stt-theme';
const DEFAULT_THEME = 'dark';

function updateThemeToggleLabel(theme) {
    const themeToggle = document.getElementById('theme-toggle');
    if (!themeToggle) return;
    themeToggle.innerHTML = theme === 'light'
        ? '<i class="fa-solid fa-moon"></i> Dark Mode'
        : '<i class="fa-solid fa-sun"></i> Light Mode';
}

function applyTheme(theme) {
    document.body.setAttribute('data-theme', theme);
    updateThemeToggleLabel(theme);
}

function loadThemePreference() {
    const savedTheme = window.localStorage.getItem(THEME_STORAGE_KEY);
    const theme = savedTheme === 'light' ? 'light' : DEFAULT_THEME;
    applyTheme(theme);
}

function saveThemePreference(theme) {
    window.localStorage.setItem(THEME_STORAGE_KEY, theme);
}

function toggleTheme() {
    const current = document.body.getAttribute('data-theme') === 'light' ? 'light' : DEFAULT_THEME;
    const nextTheme = current === 'light' ? 'dark' : 'light';
    applyTheme(nextTheme);
    saveThemePreference(nextTheme);
}

let finalTranscript = '';
let currentSoapData = null;
let currentIcd10 = null;
let icd10SearchOpen = false;
let icd10SearchQuery = '';
let icd10SearchResults = [];
let lastFhirBundle = null;
let isRecording = false;
let isEditMode = false;
let soapDirty = false;   // true once the doctor edited a field or promoted a differential

// Speech Recognition Events
if (recognition) {
    recognition.onstart = function() {
        isRecording = true;
        statusDot.classList.add('recording');
        statusText.textContent = 'Recording...';
        btnStart.disabled = true;
        btnStop.disabled = false;
        
        // Clear previous if any
        finalTranscript = '';
        finalTextEl.textContent = '';
        interimTextEl.textContent = '';
        showRawTranscriptView();
        if (btnToggleRaw) btnToggleRaw.style.display = 'none';
        
        // Remove placeholder
        updateTranscriptPlaceholder();
    };

    recognition.onresult = function(event) {
        let interimTranscript = '';
        
        for (let i = event.resultIndex; i < event.results.length; ++i) {
            if (event.results[i].isFinal) {
                finalTranscript += event.results[i][0].transcript + ' ';
            } else {
                interimTranscript += event.results[i][0].transcript;
            }
        }
        
        finalTextEl.textContent = finalTranscript;
        interimTextEl.textContent = interimTranscript;
        updateTranscriptPlaceholder();
        
        // Auto-scroll to bottom
        transcriptBox.scrollTop = transcriptBox.scrollHeight;
    };

    recognition.onerror = function(event) {
        console.error("Speech recognition error", event.error);
        statusText.textContent = 'Error: ' + event.error;
        stopRecording();
    };

    recognition.onend = function() {
        if (isRecording) {
            recognition.start();
        }
    };
}

function stopRecording() {
    isRecording = false;
    if (recognition) recognition.stop();
    statusDot.classList.remove('recording');
    statusText.textContent = 'Analysis mode';
    btnStart.disabled = false;
    btnStop.disabled = true;
}

// Button Listeners
btnStart.addEventListener('click', () => {
    if (!recognition) {
        alert('Speech recognition is not supported in this browser. Please use Chrome or Edge.');
        return;
    }
    stopDictation();
    recognition.lang = langSelect.value;
    // Reset ICD-10 panel for new recording
    currentIcd10 = null;
    icd10SearchOpen = false;
    icd10SearchQuery = '';
    icd10SearchResults = [];
    if (btnMapIcd10) {
        btnMapIcd10.disabled = true;
        btnMapIcd10.innerHTML = '<i class="fa-solid fa-wand-magic-sparkles"></i> Map to ICD-10';
        btnMapIcd10.title = "Generate SOAP report first";
    }
    if (icd10Content) {
        icd10Content.innerHTML = '<p class="placeholder icd10-placeholder"><i class="fa-solid fa-stethoscope"></i> Complete consultation and analyze SOAP report, then click "Map to ICD-10".</p>';
    }
    try {
        recognition.start();
    } catch (e) {
        console.error(e);
    }
});

btnStop.addEventListener('click', () => {
    stopRecording();
    
    // Flush any remaining interim text to final
    if (interimTextEl.textContent.trim() !== '') {
        finalTranscript += interimTextEl.textContent + ' ';
        finalTextEl.textContent = finalTranscript;
        interimTextEl.textContent = '';
    }
    
    const textToAnalyze = finalTranscript.trim();
    if (textToAnalyze || getDoctorNotes()) {
        analyzeText(textToAnalyze);
    } else {
        alert("No text was recorded.");
        statusText.textContent = 'Ready';
    }
});

// ── Transcript view helpers (raw editable text vs diarized bubbles) ─────────

function updateTranscriptPlaceholder() {
    const placeholder = transcriptBox.querySelector('.placeholder');
    if (!placeholder) return;
    const hasText = finalTextEl.textContent.trim() !== '' || interimTextEl.textContent.trim() !== ''
        || diarizedView.style.display !== 'none';
    placeholder.style.display = hasText ? 'none' : '';
}

function showRawTranscriptView() {
    diarizedView.style.display = 'none';
    finalTextEl.style.display = '';
    if (btnToggleRaw) btnToggleRaw.innerHTML = '<i class="fa-solid fa-comments"></i> Show Diarized';
    updateTranscriptPlaceholder();
}

function showDiarizedView() {
    finalTextEl.style.display = 'none';
    diarizedView.style.display = 'flex';
    if (btnToggleRaw) btnToggleRaw.innerHTML = '<i class="fa-solid fa-pen"></i> Edit Raw';
    updateTranscriptPlaceholder();
}

function renderDiarizedTranscript(segments) {
    diarizedView.innerHTML = segments.map(seg => {
        const isDoctor = String(seg.speaker || '').toLowerCase().startsWith('doc')
            || String(seg.speaker || '').toLowerCase().startsWith('dok');
        return `<div class="bubble ${isDoctor ? 'bubble-doctor' : 'bubble-patient'}">
            <span class="bubble-speaker">${isDoctor ? 'Doctor' : 'Patient'}</span>${escapeHtml(String(seg.text || ''))}
        </div>`;
    }).join('');
    showDiarizedView();
    if (btnToggleRaw) btnToggleRaw.style.display = '';
}

// Raw transcript is editable / pasteable: keep finalTranscript in sync (not while recording)
finalTextEl.addEventListener('input', () => {
    if (!isRecording) finalTranscript = finalTextEl.innerText;
    updateTranscriptPlaceholder();
});
finalTextEl.addEventListener('paste', (e) => {
    e.preventDefault();
    const text = (e.clipboardData || window.clipboardData).getData('text/plain');
    document.execCommand('insertText', false, text);
});
finalTextEl.addEventListener('focus', () => {
    const placeholder = transcriptBox.querySelector('.placeholder');
    if (placeholder) placeholder.style.display = 'none';
});
finalTextEl.addEventListener('blur', updateTranscriptPlaceholder);

if (btnToggleRaw) {
    btnToggleRaw.addEventListener('click', () => {
        if (diarizedView.style.display === 'none') showDiarizedView();
        else showRawTranscriptView();
    });
}

// ── Doctor's clinical notes (silent O / A / labs) ───────────────────────────

function getDoctorNotes() {
    return doctorNotesInput ? doctorNotesInput.value.trim() : '';
}

if (btnReanalyze) {
    btnReanalyze.addEventListener('click', () => {
        if (isRecording) {
            alert('Stop the consultation recording first.');
            return;
        }
        const text = (finalTextEl.style.display === 'none' ? finalTranscript : finalTextEl.innerText).trim();
        finalTranscript = text;
        if (!text && !getDoctorNotes()) {
            alert('Enter or paste a transcript, or type some doctor notes first.');
            return;
        }
        if (currentSoapData && soapDirty &&
            !confirm('Re-analyzing will replace your manual edits and promoted diagnoses in the SOAP report. Continue?')) {
            return;
        }
        analyzeText(text);
    });
}

// Dictation uses its own recognizer (never runs together with the consultation mic)
let notesRecognition = null;
let isDictatingNotes = false;
if (SpeechRecognition && btnDictateNotes) {
    notesRecognition = new SpeechRecognition();
    notesRecognition.continuous = true;
    notesRecognition.interimResults = false;
    notesRecognition.onresult = (event) => {
        for (let i = event.resultIndex; i < event.results.length; ++i) {
            if (event.results[i].isFinal) {
                const sep = doctorNotesInput.value && !/\s$/.test(doctorNotesInput.value) ? ' ' : '';
                doctorNotesInput.value += sep + event.results[i][0].transcript.trim();
            }
        }
    };
    notesRecognition.onerror = (e) => { console.error('Dictation error', e.error); stopDictation(); };
    notesRecognition.onend = () => { if (isDictatingNotes) { try { notesRecognition.start(); } catch (e) {} } };
}

function stopDictation() {
    isDictatingNotes = false;
    if (notesRecognition) { try { notesRecognition.stop(); } catch (e) {} }
    if (btnDictateNotes) {
        btnDictateNotes.classList.remove('dictating');
        btnDictateNotes.innerHTML = '<i class="fa-solid fa-microphone"></i> Dictate Notes';
    }
}

if (btnDictateNotes) {
    btnDictateNotes.addEventListener('click', () => {
        if (!notesRecognition) {
            alert('Speech recognition is not supported in this browser. Please use Chrome or Edge.');
            return;
        }
        if (isDictatingNotes) { stopDictation(); return; }
        if (isRecording) { alert('Stop the consultation recording before dictating notes.'); return; }
        notesRecognition.lang = langSelect.value;
        isDictatingNotes = true;
        btnDictateNotes.classList.add('dictating');
        btnDictateNotes.innerHTML = '<i class="fa-solid fa-stop"></i> Stop Dictation';
        try { notesRecognition.start(); } catch (e) { console.error(e); }
    });
}

btnDownload.addEventListener('click', () => {
    if (!currentSoapData) return;
    // If in edit mode, sync edits to currentSoapData first
    if (isEditMode) {
        syncEditsToData();
    }
    downloadCsv(currentSoapData);
});

// Edit / Done Editing toggle
btnEdit.addEventListener('click', () => {
    if (!isEditMode) {
        enterEditMode();
    } else {
        exitEditMode();
    }
});

// ── Edit Mode Logic ──────────────────────────────────────────────────────────

function enterEditMode() {
    isEditMode = true;
    btnEdit.innerHTML = '<i class="fa-solid fa-check"></i> Done Editing';
    btnEdit.classList.remove('secondary');
    btnEdit.classList.add('edit-active');

    // Make all soap-value elements contenteditable
    reportContent.querySelectorAll('.soap-value').forEach(el => {
        el.contentEditable = 'true';
        el.classList.add('editable');
        el.setAttribute('spellcheck', 'false');
        if (!el.dataset.listening) {
            el.dataset.listening = '1';
            el.addEventListener('input', () => { el.dataset.dirty = '1'; });
        }
    });

    // Show the edit hint banner
    let hint = reportContent.querySelector('.edit-hint');
    if (!hint) {
        hint = document.createElement('div');
        hint.className = 'edit-hint';
        hint.innerHTML = '<i class="fa-solid fa-circle-info"></i> Click any field to edit. Changes will be included in the CSV export.';
        reportContent.prepend(hint);
    }
    hint.style.display = 'flex';
}

function exitEditMode() {
    isEditMode = false;
    btnEdit.innerHTML = '<i class="fa-solid fa-pen-to-square"></i> Edit Report';
    btnEdit.classList.add('secondary');
    btnEdit.classList.remove('edit-active');

    // Remove contenteditable
    reportContent.querySelectorAll('.soap-value').forEach(el => {
        el.contentEditable = 'false';
        el.classList.remove('editable');
    });

    // Sync edits back into the data object
    syncEditsToData();

    // Hide the hint
    const hint = reportContent.querySelector('.edit-hint');
    if (hint) hint.style.display = 'none';
}

/**
 * Reads the current text content of each EDITED soap-value element in the DOM and
 * writes it back to currentSoapData using the data-field-path attribute.
 * Only elements the doctor actually touched are synced, so untouched structured
 * values (e.g. prescription objects) are never flattened into text by accident.
 */
function syncEditsToData() {
    if (!currentSoapData) return;

    reportContent.querySelectorAll('.soap-value[data-field-path][data-dirty="1"]').forEach(el => {
        const path = el.getAttribute('data-field-path');
        const newValue = el.innerText.trim();
        setNestedValue(currentSoapData, path, newValue);
        soapDirty = true;
    });
}

// Paths whose value is a list in the SOAP JSON (kept as arrays after editing)
const ARRAY_PATHS = new Set([
    'subjective.symptoms', 'subjective.pertinent_negatives', 'subjective.medical_history',
    'subjective.current_medications', 'subjective.allergies',
    'objective.physical_exam_findings', 'objective.lab_and_ancillary_results',
    'assessment.diagnosis', 'assessment.differential_diagnosis',
    'plan.prescribed_medications', 'plan.treatment_plan', 'plan.investigations_ordered', 'plan.referrals'
]);

/**
 * Sets a value in a nested object using a dot-separated path string.
 * e.g. setNestedValue(obj, "subjective.chief_complaint", "headache")
 */
function setNestedValue(obj, path, value) {
    const keys = path.split('.');
    let current = obj;
    for (let i = 0; i < keys.length - 1; i++) {
        if (current[keys[i]] === undefined || current[keys[i]] === null) current[keys[i]] = {};
        current = current[keys[i]];
    }
    const lastKey = keys[keys.length - 1];
    if (ARRAY_PATHS.has(path) || Array.isArray(current[lastKey])) {
        // Split on comma / semicolon / newline, but not on commas inside (parentheses)
        current[lastKey] = value.split(/[,;\n](?![^(]*\))/).map(s => s.trim()).filter(s => s !== '');
    } else {
        current[lastKey] = value === '' ? null : value;
    }
}

// ── API Calls ────────────────────────────────────────────────────────────────

async function analyzeText(text) {
    loadingOverlay.style.display = 'flex';
    reportActions.style.display = 'none';

    // Exit edit mode if we're re-analyzing
    if (isEditMode) {
        isEditMode = false;
        btnEdit.innerHTML = '<i class="fa-solid fa-pen-to-square"></i> Edit Report';
        btnEdit.classList.add('secondary');
        btnEdit.classList.remove('edit-active');
    }
    
    try {
        const response = await fetch('/api/analyze', {
            method: 'POST',
            headers: {
                'Content-Type': 'application/json'
            },
            body: JSON.stringify({ text: text || '', doctor_notes: getDoctorNotes() })
        });
        
        if (!response.ok) {
            throw new Error(`Server error: ${response.statusText}`);
        }
        
        const data = await response.json();
        currentSoapData = data;
        currentIcd10 = null;
        icd10SearchOpen = false;
        icd10SearchQuery = '';
        icd10SearchResults = [];
        soapDirty = false;
        closeSnomedPopover();
        renderSoapReport(data);
        if (Array.isArray(data.diarized_segments) && data.diarized_segments.length > 0) {
            renderDiarizedTranscript(data.diarized_segments);
        }
        reportActions.style.display = 'flex';
        statusText.textContent = 'Analysis Complete';

        // Enable ICD-10 mapping button
        if (btnMapIcd10) {
            btnMapIcd10.disabled = false;
            btnMapIcd10.innerHTML = '<i class="fa-solid fa-wand-magic-sparkles"></i> Map to ICD-10';
            btnMapIcd10.title = "Click to map SOAP report to grounded ICD-10 codes";
        }
        if (icd10Content) {
            icd10Content.innerHTML = '<p class="placeholder icd10-placeholder" style="color: var(--primary);"><i class="fa-solid fa-wand-magic-sparkles"></i> SOAP report ready! Click "Map to ICD-10" above to predict diagnostic code.</p>';
        }
    } catch (error) {
        console.error("Analysis failed", error);
        reportContent.innerHTML = `<p style="color: var(--danger)">Error during analysis: ${error.message}</p>`;
        statusText.textContent = 'Error';
    } finally {
        loadingOverlay.style.display = 'none';
    }
}

async function downloadCsv(soapData) {
    try {
        const response = await fetch('/api/download_csv', {
            method: 'POST',
            headers: {
                'Content-Type': 'application/json'
            },
            body: JSON.stringify({ soap_data: soapData })
        });
        
        if (!response.ok) {
            throw new Error(`Server error generating CSV`);
        }
        
        const csvText = await response.text();
        
        // Create a blob and trigger download
        const blob = new Blob([csvText], { type: 'text/csv;charset=utf-8;' });
        const link = document.createElement("a");
        const url = URL.createObjectURL(blob);
        link.setAttribute("href", url);
        
        const date = new Date();
        const ts = `${date.getDate()}_${date.getMonth()+1}_${date.getFullYear()}_${date.getHours()}_${date.getMinutes()}`;
        link.setAttribute("download", `medical_report_live_${ts}.csv`);
        
        link.style.visibility = 'hidden';
        document.body.appendChild(link);
        link.click();
        document.body.removeChild(link);
        
    } catch (error) {
        console.error("Download failed", error);
        alert("Failed to generate CSV.");
    }
}

// ── Render Logic ─────────────────────────────────────────────────────────────

function renderSoapReport(data) {
    const s = data.subjective || {};
    const o = data.objective || {};
    const a = data.assessment || {};
    const p = data.plan || {};

    const html = `
        <div class="soap-section">
            <div class="soap-header">Overview</div>
            <div class="soap-content">
                ${makeRow('Summary', data.summary, 'summary')}
                ${makeRow('Encounter Type', data.encounter_type, 'encounter_type')}
                ${makeRow('Confidence', data.extraction_confidence, 'extraction_confidence')}
                ${makeRow('Additional Notes', data.additional_notes, 'additional_notes')}
            </div>
        </div>
        
        <div class="soap-section">
            <div class="soap-header">Subjective</div>
            <div class="soap-content">
                ${makeRow('Chief Complaint', s.chief_complaint, 'subjective.chief_complaint')}
                ${makeRow('HPI Narrative', s.hpi_narrative, 'subjective.hpi_narrative')}
                ${makeRow('Symptoms', s.symptoms, 'subjective.symptoms')}
                ${makeRow('Pertinent Negatives', s.pertinent_negatives, 'subjective.pertinent_negatives')}
                ${makeRow('Onset', s.symptom_onset, 'subjective.symptom_onset')}
                ${makeRow('Medical History', s.medical_history, 'subjective.medical_history')}
                ${makeRow('Medications', s.current_medications, 'subjective.current_medications')}
                ${makeRow('Allergies', s.allergies, 'subjective.allergies')}
                ${makeSnomedRow(s.clinical_findings_snomed)}
            </div>
        </div>
        
        <div class="soap-section">
            <div class="soap-header">Objective</div>
            <div class="soap-content">
                ${makeRow('Vitals', o.vital_signs, 'objective.vital_signs')}
                ${makeRow('Physical Exam', o.physical_exam_findings, 'objective.physical_exam_findings')}
                ${makeRow('Lab & Ancillary Results', o.lab_and_ancillary_results, 'objective.lab_and_ancillary_results')}
            </div>
        </div>
        
        <div class="soap-section">
            <div class="soap-header">Assessment &amp; Plan</div>
            <div class="soap-content">
                ${makeRow('Working Diagnosis', a.diagnosis, 'assessment.diagnosis')}
                ${makeRow('Differentials', a.differential_diagnosis, 'assessment.differential_diagnosis', makePromoteChips(a))}
                ${makeRow('Clinical Reasoning', a.clinical_reasoning, 'assessment.clinical_reasoning')}
                ${makeRow('Prescriptions', p.prescribed_medications, 'plan.prescribed_medications')}
                ${makeRow('Treatment Plan', p.treatment_plan, 'plan.treatment_plan')}
                ${makeRow('Investigations', p.investigations_ordered, 'plan.investigations_ordered')}
                ${makeRow('Referrals', p.referrals, 'plan.referrals')}
                ${makeRow('Follow up', p.follow_up, 'plan.follow_up')}
            </div>
        </div>
    `;
    
    reportContent.innerHTML = html;
}

/** Readable text for one list item (strings pass through; objects become "a b c"). */
function formatItem(x) {
    if (x === null || x === undefined) return '';
    if (typeof x === 'object') {
        return Object.values(x).filter(v => v !== null && v !== undefined && v !== '').join(' ');
    }
    return String(x);
}

/** Display text for any SOAP value (string, array, object, null). */
function formatValue(value) {
    if (value === null || value === undefined) return '';
    if (Array.isArray(value)) return value.map(formatItem).filter(v => v !== '').join(', ');
    return formatItem(value);
}

/**
 * Renders a single label/value row. Rows are ALWAYS rendered, even when empty, so the
 * doctor can click "Edit Report" and fill in anything the conversation did not cover.
 * @param {string} label   - Display label
 * @param {*}      value   - The data value (string, array, or null)
 * @param {string} path    - Dot-separated path used to write back edits (e.g. "subjective.chief_complaint")
 * @param {string} extra   - Optional trusted HTML shown under the value (e.g. promote chips)
 */
function makeRow(label, value, path, extra = '') {
    const displayVal = formatValue(value);
    const isEmpty = displayVal.trim() === '';
    return `
        <div class="soap-row ${isEmpty ? 'soap-row-empty' : ''}">
            <div class="soap-label">${label}</div>
            <div class="soap-cell">
                <div class="soap-value ${isEmpty ? 'empty-field' : ''}" data-field-path="${path}" data-placeholder="Not stated in transcript — click Edit to add">${escapeHtml(displayVal)}</div>
                ${extra}
            </div>
        </div>
    `;
}

/** SatuSehat clinical findings (SNOMED-CT) as clickable editable chips. */
function makeSnomedRow(findings) {
    const raw = Array.isArray(findings) ? findings : [];
    const chips = raw.map((f, idx) => {
        if (!f || (!f.term && !f.local_term && !f.display)) return '';
        const absent = String(f.status || '').toLowerCase() === 'absent';
        const verified = Boolean(f.verified && f.snomed_code);
        const label = f.local_term && f.term && f.local_term.toLowerCase() !== f.term.toLowerCase()
            ? `${f.local_term} / ${f.term}`
            : (f.display || f.term || f.local_term);
        const badge = verified
            ? '<span class="chip-badge-verified" title="Verified SNOMED-CT concept">&#10003;</span>'
            : `<span class="chip-badge-unverified" title="${escapeHtml(f.ai_suggested_code ? `Unverified (AI suggested: ${f.ai_suggested_code})` : 'Unverified — excluded from FHIR export')}">?</span>`;
        const codeHtml = verified ? `<span class="chip-code">[${escapeHtml(String(f.snomed_code))}]</span>` : '';
        const cls = [
            'chip',
            'chip-snomed',
            absent ? 'chip-snomed-absent' : 'chip-snomed-present',
            verified ? '' : 'chip-snomed-unverified',
        ].filter(Boolean).join(' ');
        const title = `${absent ? 'Absent (denied)' : 'Present'} | ${verified ? `Verified (${f.source || 'SNOMED-CT'})` : (f.ai_suggested_code ? `Unverified (AI suggested: ${f.ai_suggested_code})` : 'Unverified')} — click to edit`;
        return `<button type="button" class="${cls}" data-snomed-index="${idx}" title="${escapeHtml(title)}">${badge}${escapeHtml(label)} ${codeHtml}</button>`;
    }).filter(Boolean);

    const addBtn = '<button type="button" class="chip chip-add" data-snomed-add="1" title="Add clinical finding (SNOMED-CT)">+ Add symptom</button>';
    const listHtml = `<div class="chip-list">${chips.join('')}${addBtn}</div>`;
    const noteHtml = '<div class="soap-note-inline">&#10003; verified against local SNOMED-CT cache / tx.fhir.org; ? unverified codes are excluded from FHIR export.</div>';

    return `
        <div class="soap-row ${chips.length === 0 ? 'soap-row-empty' : ''}">
            <div class="soap-label">SatuSehat Clinical Findings (SNOMED-CT)</div>
            <div class="soap-cell">${listHtml}${noteHtml}</div>
        </div>
    `;
}

/** "+ Set as Working Dx" pills under the Differentials row. */
function makePromoteChips(assessment) {
    const diffs = Array.isArray(assessment.differential_diagnosis) ? assessment.differential_diagnosis : [];
    if (diffs.length === 0) return '';
    const current = (Array.isArray(assessment.diagnosis) ? assessment.diagnosis : [assessment.diagnosis])
        .map(d => formatItem(d).trim().toLowerCase());
    return '<div class="chip-list promote-list">' + diffs.map((d, i) => {
        const text = formatItem(d);
        const already = current.includes(text.trim().toLowerCase());
        return `<span class="chip chip-dx">${escapeHtml(text)}
            <button type="button" class="chip-promote ${already ? 'active' : ''}" data-dx-index="${i}" data-promoted="${already ? '1' : '0'}"
                title="${already ? 'Click to remove from Working Diagnosis' : 'Add to Working Diagnosis'}">${already ? '✓ Working Dx (click to undo)' : '+ Set as Working Dx'}</button></span>`;
    }).join('') + '</div>';
}

/** Re-render the report from currentSoapData, preserving edit mode. */
function refreshReport() {
    if (!currentSoapData) return;
    const wasEditing = isEditMode;
    if (wasEditing) syncEditsToData();
    renderSoapReport(currentSoapData);
    if (wasEditing) {
        isEditMode = false;
        enterEditMode();
    }
}

// Event delegation inside SOAP report: promote differential OR open SNOMED chip popover
reportContent.addEventListener('click', (e) => {
    const snomedChip = e.target.closest('[data-snomed-index]');
    if (snomedChip && currentSoapData) {
        const idx = parseInt(snomedChip.getAttribute('data-snomed-index'), 10);
        openSnomedPopover(idx, snomedChip);
        return;
    }
    const addChip = e.target.closest('[data-snomed-add]');
    if (addChip && currentSoapData) {
        openSnomedPopover(-1, addChip);
        return;
    }

    const btn = e.target.closest('.chip-promote');
    if (!btn || !currentSoapData) return;
    if (isEditMode) syncEditsToData();   // keep any in-progress edits before reading data
    const idx = parseInt(btn.getAttribute('data-dx-index'), 10);
    const diffs = (currentSoapData.assessment && currentSoapData.assessment.differential_diagnosis) || [];
    const item = formatItem(diffs[idx]).trim();
    if (!item) return;
    if (!currentSoapData.assessment) currentSoapData.assessment = {};
    let dx = currentSoapData.assessment.diagnosis;
    dx = Array.isArray(dx) ? dx : (dx ? [dx] : []);
    const key = item.toLowerCase();
    const isPromoted = dx.some(d => formatItem(d).trim().toLowerCase() === key);
    if (isPromoted) {
        // second click: undo, remove it from the working diagnosis
        dx = dx.filter(d => formatItem(d).trim().toLowerCase() !== key);
    } else {
        dx.push(item);
    }
    currentSoapData.assessment.diagnosis = dx;
    soapDirty = true;
    refreshReport();
});

// ── SNOMED-CT Chip Popover Editor ────────────────────────────────────────────

let snomedPopoverEl = null;
let snomedEditingIndex = null;
let snomedSearchTimer = null;
let snomedSearchResults = [];

function ensureSnomedPopover() {
    if (snomedPopoverEl) return snomedPopoverEl;
    snomedPopoverEl = document.createElement('div');
    snomedPopoverEl.id = 'snomed-popover';
    snomedPopoverEl.className = 'snomed-popover';
    snomedPopoverEl.style.display = 'none';
    document.body.appendChild(snomedPopoverEl);

    snomedPopoverEl.addEventListener('click', (e) => {
        if (!currentSoapData) return;
        if (!currentSoapData.subjective) currentSoapData.subjective = {};
        if (!Array.isArray(currentSoapData.subjective.clinical_findings_snomed)) {
            currentSoapData.subjective.clinical_findings_snomed = [];
        }
        const list = currentSoapData.subjective.clinical_findings_snomed;

        if (e.target.closest('#snomed-pop-close')) {
            closeSnomedPopover();
            return;
        }
        if (e.target.closest('#snomed-pop-toggle-status') && snomedEditingIndex >= 0 && list[snomedEditingIndex]) {
            const cur = list[snomedEditingIndex];
            cur.status = String(cur.status || '').toLowerCase() === 'absent' ? 'present' : 'absent';
            soapDirty = true;
            refreshReport();
            renderSnomedPopoverBody();
            return;
        }
        if (e.target.closest('#snomed-pop-remove') && snomedEditingIndex >= 0) {
            list.splice(snomedEditingIndex, 1);
            soapDirty = true;
            closeSnomedPopover();
            refreshReport();
            return;
        }
        const pick = e.target.closest('[data-snomed-pick-index]');
        if (pick) {
            const rIdx = parseInt(pick.getAttribute('data-snomed-pick-index'), 10);
            const hit = snomedSearchResults[rIdx];
            if (!hit) return;
            const searchInput = snomedPopoverEl.querySelector('#snomed-pop-search');
            const queryText = searchInput ? searchInput.value.trim() : '';
            if (snomedEditingIndex >= 0 && list[snomedEditingIndex]) {
                const cur = list[snomedEditingIndex];
                list[snomedEditingIndex] = {
                    ...cur,
                    snomed_code: hit.snomed_code,
                    display: hit.display,
                    term: hit.display,
                    verified: true,
                    source: hit.source,
                    match_type: 'doctor',
                };
            } else {
                list.push({
                    term: hit.display,
                    local_term: queryText || hit.display,
                    snomed_code: hit.snomed_code,
                    display: hit.display,
                    status: 'present',
                    verified: true,
                    source: hit.source,
                    match_type: 'doctor',
                });
            }
            soapDirty = true;
            closeSnomedPopover();
            refreshReport();
        }
    });

    snomedPopoverEl.addEventListener('input', (e) => {
        if (e.target && e.target.id === 'snomed-pop-search') {
            const q = e.target.value.trim();
            clearTimeout(snomedSearchTimer);
            snomedSearchTimer = setTimeout(() => runSnomedSearch(q), 250);
        }
    });

    return snomedPopoverEl;
}

function openSnomedPopover(index, anchorEl) {
    const pop = ensureSnomedPopover();
    snomedEditingIndex = index;
    snomedSearchResults = [];
    renderSnomedPopoverBody();
    pop.style.display = 'block';

    const rect = anchorEl.getBoundingClientRect();
    const popWidth = Math.min(340, window.innerWidth - 24);
    const left = Math.max(12, Math.min(rect.left + window.scrollX, window.scrollX + window.innerWidth - popWidth - 12));
    const top = rect.bottom + window.scrollY + 6;
    pop.style.left = `${left}px`;
    pop.style.top = `${top}px`;

    const input = pop.querySelector('#snomed-pop-search');
    if (input) {
        input.focus();
        if (input.value.trim()) {
            runSnomedSearch(input.value.trim());
        }
    }
}

function closeSnomedPopover() {
    if (snomedPopoverEl) {
        snomedPopoverEl.style.display = 'none';
    }
    snomedEditingIndex = null;
    clearTimeout(snomedSearchTimer);
}

function renderSnomedPopoverBody() {
    if (!snomedPopoverEl || !currentSoapData) return;
    const list = (currentSoapData.subjective && currentSoapData.subjective.clinical_findings_snomed) || [];
    const isAdd = snomedEditingIndex === -1;
    const item = (!isAdd && snomedEditingIndex >= 0) ? list[snomedEditingIndex] : null;
    const absent = item && String(item.status || '').toLowerCase() === 'absent';
    const verified = item && Boolean(item.verified && item.snomed_code);
    const initialQuery = item ? (item.term || item.local_term || '') : '';

    const headerHtml = isAdd
        ? `<div class="snomed-pop-header">
               <strong>Add Clinical Finding (SNOMED-CT)</strong>
               <button type="button" id="snomed-pop-close" class="pop-close-btn" title="Close">&times;</button>
           </div>`
        : `<div class="snomed-pop-header">
               <div>
                   <strong>${escapeHtml((item && (item.local_term || item.term)) || 'Finding')}</strong>
                   <div class="snomed-pop-sub">
                       ${verified
                           ? `<span class="chip-badge-verified">&#10003; Verified</span> [${escapeHtml(String(item.snomed_code))}] (${escapeHtml(item.source || 'SNOMED-CT')})`
                           : `<span class="chip-badge-unverified">? Unverified</span> ${item && item.ai_suggested_code ? `(AI suggested: ${escapeHtml(String(item.ai_suggested_code))})` : '(No verified code)'}`}
                   </div>
               </div>
               <button type="button" id="snomed-pop-close" class="pop-close-btn" title="Close">&times;</button>
           </div>
           <div class="snomed-pop-controls">
               <button type="button" id="snomed-pop-toggle-status" class="btn secondary btn-sm">
                   Status: <strong>${absent ? 'Absent (Denied)' : 'Present'}</strong> (Toggle)
               </button>
               <button type="button" id="snomed-pop-remove" class="btn danger btn-sm" title="Remove finding">
                   <i class="fa-solid fa-trash"></i> Remove
               </button>
           </div>`;

    snomedPopoverEl.innerHTML = `
        ${headerHtml}
        <div class="snomed-pop-search-wrap">
            <input id="snomed-pop-search" type="text" class="search-input" placeholder="Search SNOMED-CT (local CSV + tx.fhir.org)..." value="${escapeHtml(initialQuery)}">
        </div>
        <div id="snomed-pop-results" class="search-results">
            <div class="search-hint">Type to search verified SNOMED-CT concepts</div>
        </div>
    `;
}

async function runSnomedSearch(query) {
    if (!snomedPopoverEl) return;
    const resultsEl = snomedPopoverEl.querySelector('#snomed-pop-results');
    if (!resultsEl) return;
    if (!query) {
        snomedSearchResults = [];
        resultsEl.innerHTML = '<div class="search-hint">Type to search verified SNOMED-CT concepts</div>';
        return;
    }
    resultsEl.innerHTML = '<div class="search-hint">Searching SNOMED-CT...</div>';
    try {
        const resp = await fetch(`/api/snomed/search?q=${encodeURIComponent(query)}&remote=true&limit=10`);
        if (!resp.ok) throw new Error(`HTTP ${resp.status}`);
        const payload = await resp.json();
        snomedSearchResults = payload.results || [];
        if (snomedSearchResults.length === 0) {
            resultsEl.innerHTML = '<div class="search-hint">No matching SNOMED-CT concepts found.</div>';
            return;
        }
        resultsEl.innerHTML = snomedSearchResults.map((hit, idx) => `
            <button type="button" class="search-result-item" data-snomed-pick-index="${idx}">
                <span class="sr-main">
                    <strong>${escapeHtml(hit.display)}</strong>
                    <span class="sr-code">${escapeHtml(hit.snomed_code)}</span>
                </span>
                <span class="sr-source">${escapeHtml(hit.source || 'local_csv')}</span>
            </button>
        `).join('');
    } catch (err) {
        resultsEl.innerHTML = `<div class="search-hint" style="color: var(--danger);">Search failed: ${escapeHtml(err.message)}</div>`;
    }
}

document.addEventListener('click', (e) => {
    if (!snomedPopoverEl || snomedPopoverEl.style.display === 'none') return;
    if (e.target.closest('#snomed-popover') || e.target.closest('[data-snomed-index],[data-snomed-add]')) return;
    closeSnomedPopover();
});

// ── ICD-10 Mapping Logic ─────────────────────────────────────────────────────

if (btnMapIcd10) {
    btnMapIcd10.addEventListener('click', async () => {
        if (!currentSoapData) {
            alert('Please generate a SOAP report first.');
            return;
        }
        if (isEditMode) {
            syncEditsToData();
        }
        await mapSoapToIcd10(currentSoapData);
    });
}

async function mapSoapToIcd10(soapData) {
    if (!icd10Loading || !icd10Content) return;
    icd10Loading.style.display = 'flex';
    icd10Content.style.display = 'none';
    if (btnMapIcd10) btnMapIcd10.disabled = true;

    try {
        const response = await fetch('/api/map-icd10', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ soap_data: soapData })
        });

        if (!response.ok) {
            const errJson = await response.json().catch(() => ({}));
            throw new Error(errJson.error || `Server error: ${response.statusText}`);
        }

        const data = await response.json();
        renderIcd10Result(data);
        if (btnMapIcd10) {
            btnMapIcd10.innerHTML = '<i class="fa-solid fa-rotate-right"></i> Re-Map';
        }
    } catch (err) {
        console.error("ICD-10 mapping error", err);
        icd10Content.innerHTML = `<p style="color: var(--danger); text-align: center; font-size: 0.85rem;"><i class="fa-solid fa-triangle-exclamation"></i> ${escapeHtml(err.message)}</p>`;
        icd10Content.style.display = 'block';
        if (btnMapIcd10) {
            btnMapIcd10.innerHTML = '<i class="fa-solid fa-rotate-right"></i> Retry';
        }
    } finally {
        icd10Loading.style.display = 'none';
        if (btnMapIcd10) btnMapIcd10.disabled = false;
    }
}

let icd10SearchTimer = null;

function renderIcd10Result(data) {
    currentIcd10 = {
        ...data,
        approved: false,
        secondary_codes: Array.isArray(data.secondary_codes) ? [...data.secondary_codes] : [],
    };
    icd10SearchOpen = false;
    icd10SearchQuery = '';
    icd10SearchResults = [];
    renderIcd10Panel();
}

function renderIcd10Panel() {
    if (!icd10Content || !currentIcd10) return;
    const data = currentIcd10;
    const status = String(data.status || '');
    const isAccepted = status === 'AUTO_ACCEPT';
    const isDoctorSelected = status === 'DOCTOR_SELECTED';
    const hasConf = typeof data.confidence === 'number';
    const confVal = hasConf ? data.confidence : 0.0;
    const confPct = Math.round(confVal * 100);
    const confDisplay = (confVal * 100).toFixed(1);
    const isVerified = Boolean(data.verified_in_dictionary);
    const secondaries = Array.isArray(data.secondary_codes) ? data.secondary_codes : [];

    let pillClass = 'decision-review';
    let pillIcon = 'fa-triangle-exclamation';
    let pillLabel = 'Flagged for Review';
    if (isDoctorSelected) {
        pillClass = 'decision-doctor';
        pillIcon = 'fa-user-doctor';
        pillLabel = 'Doctor-selected';
    } else if (isAccepted) {
        pillClass = 'decision-accept';
        pillIcon = 'fa-circle-check';
        pillLabel = 'Auto-Accepted';
    }

    const confBlock = hasConf
        ? `<div class="icd10-confidence-wrap">
               <div class="confidence-labels">
                   <span>Model Confidence (Calibrated)</span>
                   <span class="confidence-val">${confDisplay}%</span>
               </div>
               <div class="confidence-bar-bg">
                   <div class="confidence-bar-fill ${isAccepted ? '' : 'bar-warning'}" style="width: ${Math.max(6, confPct)}%"></div>
               </div>
           </div>`
        : `<div class="icd10-confidence-wrap">
               <div class="confidence-labels">
                   <span>Coding Source</span>
                   <span class="confidence-val">Doctor-selected</span>
               </div>
           </div>`;

    const rationaleHtml = data.clinical_rationale
        ? `<details class="icd10-rationale">
               <summary>Clinical Rationale</summary>
               <p>${escapeHtml(data.clinical_rationale)}</p>
           </details>`
        : '';

    const secHtml = secondaries.length > 0
        ? `<div class="icd10-secondary-list">
               ${secondaries.map((sec, i) => {
                   const scode = typeof sec === 'string' ? sec : sec.code;
                   const sdesc = typeof sec === 'string' ? '' : (sec.description || '');
                   const sconf = (typeof sec === 'object' && typeof sec.confidence === 'number')
                       ? ` (${Math.round(sec.confidence * 100)}%)` : '';
                   return `<span class="chip icd10-secondary-chip" title="${escapeHtml(sdesc)}">
                       <strong>${escapeHtml(scode)}</strong>
                       ${sdesc ? `<span>${escapeHtml(sdesc)}</span>` : ''}
                       <span class="chip-code">${escapeHtml(sconf)}</span>
                       <button type="button" class="chip-remove-btn" data-remove-sec-index="${i}" title="Remove secondary code">&times;</button>
                   </span>`;
               }).join('')}
           </div>`
        : '';

    const searchHtml = icd10SearchOpen
        ? `<div class="icd10-search">
               <input id="icd10-search-input" type="text" class="search-input" placeholder="Search ICD-10 code or EN/ID term (e.g. I25.2, gagal jantung)..." value="${escapeHtml(icd10SearchQuery)}">
               <div id="icd10-search-results" class="search-results">${renderIcd10SearchResultsHtml()}</div>
           </div>`
        : '';

    const html = `
        <div class="icd10-result-card">
            <div class="icd10-header-row">
                <div class="icd10-badges-left">
                    <span class="icd10-code-badge">${escapeHtml(data.code || 'N/A')}</span>
                    <span class="icd10-verified-badge ${isVerified ? 'verified-ok' : 'verified-no'}">
                        ${isVerified ? '&#10003; In PERKI/WHO dictionary' : '&#10007; Not verified'}
                    </span>
                </div>
                <span class="icd10-decision-pill ${pillClass}">
                    <i class="fa-solid ${pillIcon}"></i>
                    ${pillLabel}
                </span>
            </div>
            <div class="icd10-desc-title">${escapeHtml(data.description || 'Unspecified Condition')}</div>
            ${confBlock}
            ${rationaleHtml}
            ${secHtml}
            <div class="icd10-actions">
                <button type="button" id="btn-approve-icd10" class="btn secondary btn-sm btn-approve ${data.approved ? 'active' : ''}">
                    <i class="fa-solid ${data.approved ? 'fa-circle-check' : 'fa-check'}"></i>
                    ${data.approved ? 'Approved' : 'Approve coding'}
                </button>
                <button type="button" id="btn-toggle-icd10-search" class="btn secondary btn-sm">
                    <i class="fa-solid fa-magnifying-glass"></i> ${icd10SearchOpen ? 'Close Search' : 'Edit / Search ICD-10'}
                </button>
            </div>
            ${searchHtml}
            <div class="icd10-footer-meta">
                <span><i class="fa-solid fa-brain"></i> ${escapeHtml(data.mode || data.backend || 'Gemini Grounded')}</span>
                ${data.detected_language === 'id' ? '<span title="Indonesian clinical concepts normalized to canonical English ICD-10 ontology"><i class="fa-solid fa-language"></i> ID &rarr; EN Normalized</span>' : '<span><i class="fa-solid fa-globe"></i> English</span>'}
                <span>Threshold &ge;60%</span>
            </div>
        </div>
    `;
    icd10Content.innerHTML = html;
    icd10Content.style.display = 'block';
}

function renderIcd10SearchResultsHtml() {
    if (!icd10SearchQuery.trim()) {
        return '<div class="search-hint">Type a code or symptom/diagnosis to search</div>';
    }
    if (!icd10SearchResults.length) {
        return '<div class="search-hint">No matching ICD-10 codes found.</div>';
    }
    return icd10SearchResults.map((hit, idx) => `
        <div class="search-result-row">
            <div class="sr-main">
                <span class="sr-code">${escapeHtml(hit.code)}</span>
                <span>${escapeHtml(hit.description)}</span>
            </div>
            <div class="sr-row-actions">
                <button type="button" class="btn secondary btn-xs" data-icd10-set-primary="${idx}">Set primary</button>
                <button type="button" class="btn secondary btn-xs" data-icd10-add-sec="${idx}">+ Secondary</button>
            </div>
        </div>
    `).join('');
}

async function runIcd10Search(query) {
    icd10SearchQuery = query;
    const container = document.getElementById('icd10-search-results');
    if (!query.trim()) {
        icd10SearchResults = [];
        if (container) container.innerHTML = renderIcd10SearchResultsHtml();
        return;
    }
    if (container) container.innerHTML = '<div class="search-hint">Searching PERKI/WHO ICD-10...</div>';
    try {
        const resp = await fetch(`/api/icd10/search?q=${encodeURIComponent(query)}&limit=15`);
        if (!resp.ok) throw new Error(`HTTP ${resp.status}`);
        const payload = await resp.json();
        icd10SearchResults = payload.results || [];
        const target = document.getElementById('icd10-search-results');
        if (target) target.innerHTML = renderIcd10SearchResultsHtml();
    } catch (err) {
        const target = document.getElementById('icd10-search-results');
        if (target) target.innerHTML = `<div class="search-hint" style="color: var(--danger);">Search failed: ${escapeHtml(err.message)}</div>`;
    }
}

if (icd10Content) {
    icd10Content.addEventListener('click', (e) => {
        if (!currentIcd10) return;

        if (e.target.closest('#btn-approve-icd10')) {
            currentIcd10.approved = !currentIcd10.approved;
            renderIcd10Panel();
            return;
        }
        if (e.target.closest('#btn-toggle-icd10-search')) {
            icd10SearchOpen = !icd10SearchOpen;
            renderIcd10Panel();
            if (icd10SearchOpen) {
                const inp = document.getElementById('icd10-search-input');
                if (inp) inp.focus();
            }
            return;
        }
        const remBtn = e.target.closest('[data-remove-sec-index]');
        if (remBtn) {
            const idx = parseInt(remBtn.getAttribute('data-remove-sec-index'), 10);
            if (Array.isArray(currentIcd10.secondary_codes)) {
                currentIcd10.secondary_codes.splice(idx, 1);
                renderIcd10Panel();
            }
            return;
        }
        const primBtn = e.target.closest('[data-icd10-set-primary]');
        if (primBtn) {
            const idx = parseInt(primBtn.getAttribute('data-icd10-set-primary'), 10);
            const hit = icd10SearchResults[idx];
            if (!hit) return;
            const prevCode = currentIcd10.code;
            const prevDesc = currentIcd10.description;
            const prevVer = currentIcd10.verified_in_dictionary;
            const secList = Array.isArray(currentIcd10.secondary_codes) ? [...currentIcd10.secondary_codes] : [];
            if (prevCode && prevVer && prevCode !== hit.code && !secList.some(s => (s.code || s) === prevCode)) {
                secList.unshift({
                    code: prevCode,
                    description: prevDesc,
                    confidence: currentIcd10.confidence,
                    rationale: 'Previous primary selection',
                    verified_in_dictionary: true,
                });
            }
            currentIcd10 = {
                ...currentIcd10,
                code: hit.code,
                description: hit.description,
                confidence: null,
                status: 'DOCTOR_SELECTED',
                verified_in_dictionary: true,
                approved: true,
                secondary_codes: secList.filter(s => (s.code || s) !== hit.code),
            };
            icd10SearchOpen = false;
            renderIcd10Panel();
            return;
        }
        const secBtn = e.target.closest('[data-icd10-add-sec]');
        if (secBtn) {
            const idx = parseInt(secBtn.getAttribute('data-icd10-add-sec'), 10);
            const hit = icd10SearchResults[idx];
            if (!hit) return;
            if (!Array.isArray(currentIcd10.secondary_codes)) currentIcd10.secondary_codes = [];
            const already = currentIcd10.code === hit.code || currentIcd10.secondary_codes.some(s => (s.code || s) === hit.code);
            if (!already) {
                currentIcd10.secondary_codes.push({
                    code: hit.code,
                    description: hit.description,
                    confidence: null,
                    rationale: 'Added by clinician',
                    verified_in_dictionary: true,
                });
                renderIcd10Panel();
            }
        }
    });

    icd10Content.addEventListener('input', (e) => {
        if (e.target && e.target.id === 'icd10-search-input') {
            const val = e.target.value;
            clearTimeout(icd10SearchTimer);
            icd10SearchTimer = setTimeout(() => runIcd10Search(val), 250);
        }
    });
}

// ── Export FHIR (SATUSEHAT) Modal ────────────────────────────────────────────

if (btnExportFhir) {
    btnExportFhir.addEventListener('click', async () => {
        if (!currentSoapData) return;
        if (isEditMode) syncEditsToData();
        openFhirModal();
        btnExportFhir.disabled = true;
        if (fhirModalBody) {
            fhirModalBody.innerHTML = '<div class="fhir-loading"><div class="spinner spinner-sm"></div><p>Building &amp; validating SATUSEHAT HL7 FHIR R4 Bundle...</p></div>';
        }
        lastFhirBundle = null;
        try {
            const response = await fetch('/api/build-fhir', {
                method: 'POST',
                headers: { 'Content-Type': 'application/json' },
                body: JSON.stringify({
                    soap_data: currentSoapData,
                    icd10: currentIcd10,
                    snomed_findings: (currentSoapData.subjective && currentSoapData.subjective.clinical_findings_snomed) || [],
                }),
            });
            if (!response.ok) {
                const errJson = await response.json().catch(() => ({}));
                throw new Error(errJson.error || `Server error: ${response.statusText}`);
            }
            const data = await response.json();
            lastFhirBundle = data.bundle || null;
            renderFhirModalResult(data);
        } catch (err) {
            if (fhirModalBody) {
                fhirModalBody.innerHTML = `<p style="color: var(--danger);"><i class="fa-solid fa-triangle-exclamation"></i> ${escapeHtml(err.message)}</p>`;
            }
        } finally {
            btnExportFhir.disabled = false;
        }
    });
}

function openFhirModal() {
    if (fhirModal) fhirModal.style.display = 'flex';
}

function closeFhirModal() {
    if (fhirModal) fhirModal.style.display = 'none';
}

if (fhirModalClose) {
    fhirModalClose.addEventListener('click', closeFhirModal);
}
if (fhirModal) {
    fhirModal.addEventListener('click', (e) => {
        if (e.target === fhirModal) closeFhirModal();
    });
}

document.addEventListener('keydown', (e) => {
    if (e.key === 'Escape') {
        closeSnomedPopover();
        closeFhirModal();
    }
});

if (btnFhirCopy) {
    btnFhirCopy.addEventListener('click', async () => {
        if (!lastFhirBundle) return;
        try {
            await navigator.clipboard.writeText(JSON.stringify(lastFhirBundle, null, 2));
            const prev = btnFhirCopy.innerHTML;
            btnFhirCopy.innerHTML = '<i class="fa-solid fa-check"></i> Copied!';
            setTimeout(() => { btnFhirCopy.innerHTML = prev; }, 1600);
        } catch (err) {
            alert('Clipboard copy failed: ' + err.message);
        }
    });
}

if (btnFhirDownload) {
    btnFhirDownload.addEventListener('click', () => {
        if (!lastFhirBundle) return;
        const jsonStr = JSON.stringify(lastFhirBundle, null, 2);
        const blob = new Blob([jsonStr], { type: 'application/fhir+json;charset=utf-8;' });
        const url = URL.createObjectURL(blob);
        const link = document.createElement('a');
        const d = new Date();
        const ts = `${d.getFullYear()}${String(d.getMonth() + 1).padStart(2, '0')}${String(d.getDate()).padStart(2, '0')}_${String(d.getHours()).padStart(2, '0')}${String(d.getMinutes()).padStart(2, '0')}`;
        link.setAttribute('href', url);
        link.setAttribute('download', `satusehat_bundle_${ts}.fhir.json`);
        link.style.visibility = 'hidden';
        document.body.appendChild(link);
        link.click();
        document.body.removeChild(link);
        URL.revokeObjectURL(url);
    });
}

function renderFhirModalResult(data) {
    if (!fhirModalBody) return;
    const isValid = Boolean(data.valid);
    const errors = Array.isArray(data.errors) ? data.errors : [];
    const warnings = Array.isArray(data.warnings) ? data.warnings : [];
    const summary = data.resource_summary || {};
    const cr = data.claim_readiness || {};
    const crWarnings = Array.isArray(cr.completeness_warnings) ? cr.completeness_warnings : [];

    const badgeHtml = isValid
        ? '<span class="fhir-badge-valid">&#10003; Valid HL7 FHIR R4 Bundle: 0 errors</span>'
        : `<span class="fhir-badge-invalid">&#10007; ${errors.length} validation error(s)</span>`;

    const pillsHtml = Object.entries(summary)
        .map(([rt, cnt]) => `<span class="resource-pill"><strong>${escapeHtml(rt)}</strong>: ${cnt}</span>`)
        .join('');

    const errorsHtml = errors.length > 0
        ? `<div class="fhir-section fhir-errors">
               <h4>Validation Errors</h4>
               <ul>${errors.map(er => `<li><code>${escapeHtml(er.resource || '')}.${escapeHtml(er.path || '')}</code>: ${escapeHtml(er.message || '')}</li>`).join('')}</ul>
           </div>`
        : '';

    const warningsHtml = warnings.length > 0
        ? `<div class="fhir-section fhir-warnings">
               <h4>Build &amp; Terminology Warnings</h4>
               <ul>${warnings.map(w => `<li>${escapeHtml(w)}</li>`).join('')}</ul>
           </div>`
        : '';

    const primaryStr = cr.primary_icd10
        ? `${cr.primary_icd10.code} - ${cr.primary_icd10.display || ''}`
        : 'None mapped';

    const crHtml = `
        <div class="fhir-section fhir-claim-box">
            <h4>Claim Readiness (E-Klaim Bridge)</h4>
            <div class="claim-grid">
                <div><span>Primary ICD-10:</span> <strong>${escapeHtml(primaryStr)}</strong></div>
                <div><span>Confirmed Diagnosis:</span> <strong>${cr.has_confirmed_diagnosis ? 'Yes' : 'No'}</strong></div>
                <div><span>Ready for Claim:</span> <strong>${cr.ready_for_claim ? 'Ready' : 'Incomplete'}</strong></div>
                <div><span>Verified SNOMED / Vitals / Meds:</span> <strong>${cr.verified_snomed_count ?? 0} / ${(cr.vitals_captured || []).length} / ${cr.medication_count ?? 0}</strong></div>
            </div>
            ${crWarnings.length > 0
                ? `<ul class="claim-warnings">${crWarnings.map(w => `<li>${escapeHtml(w)}</li>`).join('')}</ul>`
                : ''}
        </div>
    `;

    const prettyJson = JSON.stringify(data.bundle || {}, null, 2);

    fhirModalBody.innerHTML = `
        <div class="fhir-status-row">
            ${badgeHtml}
            <span class="fhir-validator-label">${escapeHtml(data.validator || '')}</span>
        </div>
        <div class="resource-pills">${pillsHtml}</div>
        ${errorsHtml}
        ${warningsHtml}
        ${crHtml}
        <div class="fhir-section">
            <h4>Bundle JSON Preview</h4>
            <pre class="fhir-json-preview">${escapeHtml(prettyJson)}</pre>
        </div>
    `;
}

function escapeHtml(text) {
    if (!text) return '';
    const div = document.createElement('div');
    div.textContent = text;
    return div.innerHTML;
}

