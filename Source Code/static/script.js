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
const btnEdit = document.getElementById('btn-edit');
const reportActions = document.getElementById('report-actions');
const btnMapIcd10 = document.getElementById('btn-map-icd10');
const icd10Loading = document.getElementById('icd10-loading');
const icd10Content = document.getElementById('icd10-content');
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
        soapDirty = false;
        renderSoapReport(data);
        if (Array.isArray(data.diarized_segments) && data.diarized_segments.length > 0) {
            renderDiarizedTranscript(data.diarized_segments);
        }
        reportActions.style.display = 'flex';
        statusText.textContent = 'Analysis Complete';

        // Enable ICD-10 mapping button
        if (btnMapIcd10) {
            btnMapIcd10.disabled = false;
            btnMapIcd10.title = "Click to map SOAP report to ICD-10 using Jev System One";
        }
        if (icd10Content && !icd10Content.querySelector('.icd10-result-card')) {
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

/** SatuSehat clinical findings (SNOMED-CT) as read-only chips. Codes are candidates for clinician review. */
function makeSnomedRow(findings) {
    const items = Array.isArray(findings) ? findings.filter(f => f && (f.term || f.local_term)) : [];
    let inner;
    if (items.length === 0) {
        inner = '<span class="empty-field-text" style="color: var(--text-muted); font-style: italic;">No structured findings extracted</span>';
    } else {
        inner = '<div class="chip-list">' + items.map(f => {
            const absent = String(f.status || '').toLowerCase() === 'absent';
            const label = f.local_term && f.term && f.local_term !== f.term
                ? `${f.local_term} / ${f.term}` : (f.term || f.local_term);
            const code = f.snomed_code ? `<span class="chip-code">[${escapeHtml(String(f.snomed_code))}]</span>` : '';
            const title = `${absent ? 'Absent (denied)' : 'Present'}${f.snomed_code ? '' : ' - no SNOMED code assigned'}`;
            return `<span class="chip ${absent ? 'chip-snomed-absent' : 'chip-snomed-present'}" title="${escapeHtml(title)}">${escapeHtml(label)} ${code}</span>`;
        }).join('') + '</div>' +
        '<div class="soap-note-inline">AI-suggested SNOMED-CT codes. Verify before sending to SatuSehat.</div>';
    }
    return `
        <div class="soap-row ${items.length === 0 ? 'soap-row-empty' : ''}">
            <div class="soap-label">SatuSehat Clinical Findings (SNOMED-CT)</div>
            <div class="soap-cell">${inner}</div>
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

// 1-click promote / undo: differential <-> working diagnosis (event delegation, survives re-render)
reportContent.addEventListener('click', (e) => {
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

function renderIcd10Result(data) {
    if (!icd10Content) return;
    const isAccepted = data.status === 'AUTO_ACCEPT';
    const confVal = typeof data.confidence === 'number' ? data.confidence : 0.0;
    const confPct = Math.round(confVal * 100);
    const confDisplay = (confVal * 100).toFixed(1);

    const html = `
        <div class="icd10-result-card">
            <div class="icd10-header-row">
                <span class="icd10-code-badge">${escapeHtml(data.code || 'N/A')}</span>
                <span class="icd10-decision-pill ${isAccepted ? 'decision-accept' : 'decision-review'}">
                    <i class="fa-solid ${isAccepted ? 'fa-circle-check' : 'fa-triangle-exclamation'}"></i>
                    ${isAccepted ? 'Auto-Accepted' : 'Flagged for Review'}
                </span>
            </div>
            <div class="icd10-desc-title">${escapeHtml(data.description || 'Unspecified Condition')}</div>
            <div class="icd10-confidence-wrap">
                <div class="confidence-labels">
                    <span>Model Confidence (Calibrated)</span>
                    <span class="confidence-val">${confDisplay}%</span>
                </div>
                <div class="confidence-bar-bg">
                    <div class="confidence-bar-fill ${isAccepted ? '' : 'bar-warning'}" style="width: ${Math.max(6, confPct)}%"></div>
                </div>
            </div>
            <div class="icd10-footer-meta">
                <span><i class="fa-solid fa-brain"></i> ${escapeHtml(data.mode || 'Jev System One')}</span>
                ${data.detected_language === 'id' ? '<span title="Indonesian clinical concepts normalized to canonical English ICD-10 ontology"><i class="fa-solid fa-language"></i> ID → EN Normalized</span>' : '<span><i class="fa-solid fa-globe"></i> English</span>'}
                <span>Threshold: ≥60%</span>
            </div>
        </div>
    `;
    icd10Content.innerHTML = html;
    icd10Content.style.display = 'block';
}

function escapeHtml(text) {
    if (!text) return '';
    const div = document.createElement('div');
    div.textContent = text;
    return div.innerHTML;
}

