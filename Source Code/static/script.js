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
        fetch('/api/me')
            .then(r => (r.ok ? r.json() : null))
            .then(me => {
                if (me && me.login_enabled === false) {
                    btnLogout.style.display = 'none';
                }
            })
            .catch(() => {});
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
const quotaModal = document.getElementById('quota-modal');
const quotaModalClose = document.getElementById('quota-modal-close');
const btnQuotaDismiss = document.getElementById('btn-quota-dismiss');
const quotaModalMessage = document.getElementById('quota-modal-message');
const quotaModalDetail = document.getElementById('quota-modal-detail');
const diarizedView = document.getElementById('diarized-view');
const btnToggleRaw = document.getElementById('btn-toggle-raw');
const doctorNotesInput = document.getElementById('doctor-notes-input');
const btnDictateNotes = document.getElementById('btn-dictate-notes');

// Three-Tab Workspace DOM Elements
const tabBtnLive = document.getElementById('tab-btn-live');
const tabBtnNotes = document.getElementById('tab-btn-notes');
const tabBtnFhir = document.getElementById('tab-btn-fhir');
const tabLive = document.getElementById('tab-live');
const tabNotes = document.getElementById('tab-notes');
const tabFhir = document.getElementById('tab-fhir');
const btnAnalyzeTranscript = document.getElementById('btn-analyze-transcript');
const btnGotoNotes = document.getElementById('btn-goto-notes');
const btnGotoFhir = document.getElementById('btn-goto-fhir');
const btnClearSession = document.getElementById('btn-clear-session');
const excelDropzone = document.getElementById('excel-dropzone');
const excelFileInput = document.getElementById('excel-file-input');
const sessionModeBadge = document.getElementById('session-mode-badge');
const sessionStatusBanner = document.getElementById('session-status-banner');
const btnUpdateSoapNotes = document.getElementById('btn-update-soap-notes');
const btnFhirImportExcel = document.getElementById('btn-fhir-import-excel');
const btnFhirClearSession = document.getElementById('btn-fhir-clear-session');
const fhirReadinessPill = document.getElementById('fhir-readiness-pill');
const fhirEmptyDropzone = document.getElementById('fhir-empty-dropzone');
const fhirChecklist = document.getElementById('fhir-checklist');
const btnTabBuildFhir = document.getElementById('btn-tab-build-fhir');
const btnTabFhirCopy = document.getElementById('btn-tab-fhir-copy');
const btnTabFhirDownload = document.getElementById('btn-tab-fhir-download');
const tabFhirOutput = document.getElementById('tab-fhir-output');
const fhirStalePill = document.getElementById('fhir-stale-pill');
const loadingMessageEl = loadingOverlay ? loadingOverlay.querySelector('p') : null;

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
let activeTab = 'live';
let currentSourceName = 'live_recording';
let currentSavedAt = '';
let sessionOrigin = 'none'; // 'none' | 'live' | 'excel' | 'notes_only'
let icd10Stale = false;
let fhirOutputStale = false;

// ── Three-Tab Workspace Switching & Session Status ──────────────────────────

function switchTab(tabName) {
    if (tabName === 'notes' || tabName === 'fhir') {
        activeTab = tabName;
    } else {
        activeTab = 'live';
    }
    const isLive = activeTab === 'live';
    const isNotes = activeTab === 'notes';
    const isFhir = activeTab === 'fhir';

    if (tabBtnLive) {
        tabBtnLive.classList.toggle('active', isLive);
        tabBtnLive.setAttribute('aria-selected', String(isLive));
    }
    if (tabBtnNotes) {
        tabBtnNotes.classList.toggle('active', isNotes);
        tabBtnNotes.setAttribute('aria-selected', String(isNotes));
    }
    if (tabBtnFhir) {
        tabBtnFhir.classList.toggle('active', isFhir);
        tabBtnFhir.setAttribute('aria-selected', String(isFhir));
    }
    if (tabLive) tabLive.style.display = isLive ? '' : 'none';
    if (tabNotes) tabNotes.style.display = isNotes ? '' : 'none';
    if (tabFhir) tabFhir.style.display = isFhir ? '' : 'none';

    if (isNotes) updateSessionBanner();
    if (isFhir) updateFhirChecklistUI();
}

function setLoadingState(show, message = 'Gemini is analyzing the consultation...') {
    if (loadingMessageEl) loadingMessageEl.textContent = message;
    if (loadingOverlay) loadingOverlay.style.display = show ? 'flex' : 'none';
}

function getChiefComplaintPreview() {
    const cc = currentSoapData && currentSoapData.subjective && currentSoapData.subjective.chief_complaint;
    const text = cc ? String(cc).trim() : '';
    if (!text) return '';
    return text.length > 90 ? `${text.slice(0, 90)}…` : text;
}

function formatSavedTimestamp(isoStr) {
    if (!isoStr) return '';
    const d = new Date(isoStr);
    if (Number.isNaN(d.getTime())) return isoStr;
    return d.toLocaleString();
}

function updateSessionBanner() {
    if (!sessionModeBadge || !sessionStatusBanner) return;
    const cc = getChiefComplaintPreview();
    const ccHtml = cc ? `<div class="session-cc-preview"><strong>Chief Complaint:</strong> ${escapeHtml(cc)}</div>` : '';

    sessionModeBadge.className = 'session-mode-badge';
    if (sessionOrigin === 'excel' && currentSoapData) {
        sessionModeBadge.classList.add('mode-excel');
        sessionModeBadge.textContent = 'Loaded from Excel';
        const savedText = currentSavedAt ? ` &bull; Saved ${escapeHtml(formatSavedTimestamp(currentSavedAt))}` : '';
        sessionStatusBanner.innerHTML = `
            <i class="fa-solid fa-file-excel"></i>
            <div>
                <div><strong>${escapeHtml(currentSourceName)}</strong>${savedText}</div>
                ${ccHtml}
            </div>
        `;
    } else if (sessionOrigin === 'live' && currentSoapData) {
        sessionModeBadge.classList.add('mode-live');
        sessionModeBadge.textContent = 'Active Tab 1 Session';
        sessionStatusBanner.innerHTML = `
            <i class="fa-solid fa-microphone-lines"></i>
            <div>
                <div>Continuing active consultation from <strong>Tab 1</strong>. New notes will merge into this SOAP record.</div>
                ${ccHtml}
            </div>
        `;
    } else if (sessionOrigin === 'notes_only' && currentSoapData) {
        sessionModeBadge.classList.add('mode-notes');
        sessionModeBadge.textContent = 'Standalone Notes-Only';
        sessionStatusBanner.innerHTML = `
            <i class="fa-solid fa-notes-medical"></i>
            <div>
                <div>Working on a <strong>notes-only SOAP record</strong> (no audio transcript). Add follow-up notes below to refine it.</div>
                ${ccHtml}
            </div>
        `;
    } else {
        sessionModeBadge.classList.add('mode-none');
        sessionModeBadge.textContent = 'Standalone Notes-Only';
        sessionStatusBanner.innerHTML = `
            <i class="fa-solid fa-circle-info"></i>
            <span>No saved record loaded. Type notes below to start a standalone notes-only SOAP report, or import a saved <strong>.xlsx</strong> file.</span>
        `;
    }
}

if (tabBtnLive) tabBtnLive.addEventListener('click', () => switchTab('live'));
if (tabBtnNotes) tabBtnNotes.addEventListener('click', () => switchTab('notes'));
if (tabBtnFhir) tabBtnFhir.addEventListener('click', () => switchTab('fhir'));
if (btnGotoNotes) btnGotoNotes.addEventListener('click', () => switchTab('notes'));
if (btnGotoFhir) btnGotoFhir.addEventListener('click', () => switchTab('fhir'));

// Initialize banner and checklist state on load
updateSessionBanner();
updateFhirChecklistUI();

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
    icd10Stale = false;
    icd10SearchOpen = false;
    icd10SearchQuery = '';
    icd10SearchResults = [];
    currentSourceName = 'live_recording';
    currentSavedAt = '';
    sessionOrigin = 'none';
    updateSessionBanner();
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

// ── Doctor's clinical notes & Tab 1 / Tab 2 actions ─────────────────────────

function getDoctorNotes() {
    return doctorNotesInput ? doctorNotesInput.value.trim() : '';
}

if (btnAnalyzeTranscript) {
    btnAnalyzeTranscript.addEventListener('click', () => {
        if (isRecording) {
            alert('Stop the consultation recording first.');
            return;
        }
        const text = (finalTextEl.style.display === 'none' ? finalTranscript : finalTextEl.innerText).trim();
        finalTranscript = text;
        if (!text) {
            alert('Record or paste a transcript first — or switch to Tab 2 for standalone clinical notes.');
            return;
        }
        if (currentSoapData && soapDirty &&
            !confirm('Re-analyzing will replace your manual edits and promoted diagnoses in the SOAP report. Continue?')) {
            return;
        }
        analyzeText(text);
    });
}

// Quick-insert clinical note template chips
document.querySelectorAll('.chip-template').forEach(btn => {
    btn.addEventListener('click', () => {
        if (!doctorNotesInput) return;
        const snippet = btn.getAttribute('data-template') || '';
        if (!snippet) return;
        const cur = doctorNotesInput.value;
        const prefix = cur.trim().length > 0 && !cur.endsWith('\n') ? '\n' : '';
        doctorNotesInput.value = cur + prefix + snippet;
        doctorNotesInput.focus();
        doctorNotesInput.setSelectionRange(doctorNotesInput.value.length, doctorNotesInput.value.length);
    });
});

// Excel drag-and-drop & file picker import
if (excelDropzone && excelFileInput) {
    excelDropzone.addEventListener('click', () => excelFileInput.click());
    excelDropzone.addEventListener('keydown', (e) => {
        if (e.key === 'Enter' || e.key === ' ') {
            e.preventDefault();
            excelFileInput.click();
        }
    });
    excelDropzone.addEventListener('dragover', (e) => {
        e.preventDefault();
        excelDropzone.classList.add('drag-over');
    });
    excelDropzone.addEventListener('dragleave', () => {
        excelDropzone.classList.remove('drag-over');
    });
    excelDropzone.addEventListener('drop', (e) => {
        e.preventDefault();
        excelDropzone.classList.remove('drag-over');
        const file = e.dataTransfer && e.dataTransfer.files && e.dataTransfer.files[0];
        if (file) importExcelFile(file);
    });
    excelFileInput.addEventListener('change', () => {
        const file = excelFileInput.files && excelFileInput.files[0];
        if (file) importExcelFile(file);
        excelFileInput.value = '';
    });
}

if (btnUpdateSoapNotes) {
    btnUpdateSoapNotes.addEventListener('click', () => updateSoapWithNotes());
}

if (btnClearSession) {
    btnClearSession.addEventListener('click', () => clearSession());
}

function clearSession() {
    if ((currentSoapData || finalTranscript.trim() || getDoctorNotes()) &&
        !confirm('Clear the loaded record, transcript, SOAP report, and clinical notes?')) {
        return;
    }
    if (isRecording) stopRecording();
    stopDictation();
    if (isEditMode) exitEditMode();
    closeSnomedPopover();

    currentSoapData = null;
    currentIcd10 = null;
    icd10Stale = false;
    fhirOutputStale = false;
    icd10SearchOpen = false;
    icd10SearchQuery = '';
    icd10SearchResults = [];
    finalTranscript = '';
    currentSourceName = 'live_recording';
    currentSavedAt = '';
    sessionOrigin = 'none';
    soapDirty = false;
    lastFhirBundle = null;

    finalTextEl.textContent = '';
    interimTextEl.textContent = '';
    diarizedView.innerHTML = '';
    showRawTranscriptView();
    if (btnToggleRaw) btnToggleRaw.style.display = 'none';
    if (doctorNotesInput) doctorNotesInput.value = '';
    if (excelFileInput) excelFileInput.value = '';

    reportContent.innerHTML = '<p class="placeholder">The medical report will appear here after analysis.</p>';
    reportActions.style.display = 'none';

    if (btnMapIcd10) {
        btnMapIcd10.disabled = true;
        btnMapIcd10.innerHTML = '<i class="fa-solid fa-wand-magic-sparkles"></i> Map to ICD-10';
        btnMapIcd10.title = 'Generate SOAP report first';
    }
    if (icd10Content) {
        icd10Content.innerHTML = '<p class="placeholder icd10-placeholder"><i class="fa-solid fa-stethoscope"></i> Complete consultation and analyze SOAP report, then click "Map to ICD-10".</p>';
    }
    if (tabFhirOutput) {
        tabFhirOutput.innerHTML = '<p class="placeholder">Review the checklist above, then click &ldquo;Build &amp; Validate FHIR Bundle&rdquo; to generate a SATUSEHAT-compatible record.</p>';
    }
    if (fhirStalePill) fhirStalePill.style.display = 'none';

    updateSessionBanner();
    updateFhirChecklistUI();
    statusText.textContent = 'Ready';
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
    downloadExcel();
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
        hint.innerHTML = '<i class="fa-solid fa-circle-info"></i> Click any field to edit. Changes will be included in the Excel &amp; FHIR export.';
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
    setLoadingState(true, 'Gemini is analyzing the consultation...');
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
            const errJson = await response.json().catch(() => ({}));
            if (isQuotaLimitResponse(response, errJson)) {
                showQuotaLimitModal(errJson, 'SOAP Analysis');
                statusText.textContent = 'Rate Limit Reached';
                if (!currentSoapData) {
                    reportContent.innerHTML = '<p class="placeholder">AI model limit reached — wait and try again, or switch models in <code>.env</code>.</p>';
                }
                return;
            }
            throw new Error(errJson.error || `Server error: ${response.statusText}`);
        }
        
        const data = await response.json();
        currentSoapData = data;
        currentIcd10 = null;
        icd10Stale = false;
        icd10SearchOpen = false;
        icd10SearchQuery = '';
        icd10SearchResults = [];
        currentSourceName = 'live_recording';
        currentSavedAt = '';
        sessionOrigin = 'live';
        soapDirty = false;
        closeSnomedPopover();
        renderSoapReport(data);
        if (Array.isArray(data.diarized_segments) && data.diarized_segments.length > 0) {
            renderDiarizedTranscript(data.diarized_segments);
        }
        reportActions.style.display = 'flex';
        statusText.textContent = 'Analysis Complete';
        lastFhirBundle = null;
        fhirOutputStale = false;
        if (fhirStalePill) fhirStalePill.style.display = 'none';
        if (tabFhirOutput) {
            tabFhirOutput.innerHTML = '<p class="placeholder">Review the checklist above, then click &ldquo;Build Draft FHIR Bundle&rdquo; or approve ICD-10 to finalize.</p>';
        }
        updateSessionBanner();
        updateFhirChecklistUI();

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
        setLoadingState(false);
    }
}

async function importExcelFile(file) {
    if (!/\.xlsx$/i.test(file.name)) {
        alert('Please select a valid .xlsx consultation file.');
        return;
    }
    if (isRecording) {
        alert('Stop the consultation recording before importing a saved file.');
        return;
    }
    stopDictation();
    if (isEditMode) {
        isEditMode = false;
        btnEdit.innerHTML = '<i class="fa-solid fa-pen-to-square"></i> Edit Report';
        btnEdit.classList.add('secondary');
        btnEdit.classList.remove('edit-active');
    }

    setLoadingState(true, 'Importing saved consultation Excel file...');
    statusText.textContent = 'Importing Excel...';

    try {
        const response = await fetch('/api/import_excel', {
            method: 'POST',
            headers: {
                'Content-Type': 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
            },
            body: file,
        });

        if (!response.ok) {
            const errJson = await response.json().catch(() => ({}));
            throw new Error(errJson.detail || errJson.error || `HTTP ${response.status}`);
        }

        const data = await response.json();
        currentSoapData = data.soap_data || {};
        finalTranscript = data.raw_transcript || '';
        finalTextEl.textContent = finalTranscript;
        interimTextEl.textContent = '';
        if (doctorNotesInput) doctorNotesInput.value = data.doctor_notes || '';

        const fallbackName = file.name.replace(/\.xlsx$/i, '') || 'imported_excel';
        currentSourceName = data.source_name || fallbackName;
        currentSavedAt = data.saved_at || '';
        sessionOrigin = 'excel';
        soapDirty = false;
        icd10Stale = false;
        closeSnomedPopover();

        renderSoapReport(currentSoapData);
        if (Array.isArray(currentSoapData.diarized_segments) && currentSoapData.diarized_segments.length > 0) {
            renderDiarizedTranscript(currentSoapData.diarized_segments);
        } else {
            diarizedView.innerHTML = '';
            showRawTranscriptView();
            if (btnToggleRaw) btnToggleRaw.style.display = 'none';
        }
        reportActions.style.display = 'flex';

        if (btnMapIcd10) {
            btnMapIcd10.disabled = false;
            btnMapIcd10.title = 'Click to map SOAP report to grounded ICD-10 codes';
        }

        if (data.icd10 && data.icd10.code) {
            currentIcd10 = {
                ...data.icd10,
                secondary_codes: Array.isArray(data.icd10.secondary_codes) ? [...data.icd10.secondary_codes] : [],
            };
            icd10SearchOpen = false;
            icd10SearchQuery = '';
            icd10SearchResults = [];
            renderIcd10Panel();
            if (btnMapIcd10) {
                btnMapIcd10.innerHTML = '<i class="fa-solid fa-rotate-right"></i> Re-Map';
            }
        } else {
            currentIcd10 = null;
            if (btnMapIcd10) {
                btnMapIcd10.innerHTML = '<i class="fa-solid fa-wand-magic-sparkles"></i> Map to ICD-10';
            }
            if (icd10Content) {
                icd10Content.innerHTML = '<p class="placeholder icd10-placeholder" style="color: var(--primary);"><i class="fa-solid fa-wand-magic-sparkles"></i> SOAP report imported! Click "Map to ICD-10" above to predict diagnostic code.</p>';
            }
        }

        lastFhirBundle = null;
        fhirOutputStale = false;
        if (fhirStalePill) fhirStalePill.style.display = 'none';
        if (tabFhirOutput) {
            tabFhirOutput.innerHTML = '<p class="placeholder">Excel record loaded. Review the checklist above and click &ldquo;Build &amp; Validate FHIR Bundle&rdquo;.</p>';
        }
        updateSessionBanner();
        updateFhirChecklistUI();
        statusText.textContent = 'Excel Imported';
    } catch (err) {
        console.error('Excel import failed', err);
        alert(`Failed to import Excel file: ${err.message}`);
        statusText.textContent = 'Import Error';
    } finally {
        setLoadingState(false);
    }
}

async function updateSoapWithNotes() {
    if (isRecording) {
        alert('Stop the consultation recording first.');
        return;
    }
    stopDictation();
    if (isEditMode) {
        exitEditMode();
    }
    const notes = getDoctorNotes();
    if (!notes) {
        alert("Please enter or dictate doctor's clinical / lab notes first.");
        if (doctorNotesInput) doctorNotesInput.focus();
        return;
    }

    setLoadingState(true, 'Gemini is merging clinical notes into SOAP...');
    if (btnUpdateSoapNotes) btnUpdateSoapNotes.disabled = true;
    statusText.textContent = 'Updating SOAP...';

    try {
        const response = await fetch('/api/update-soap-notes', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({
                soap_data: currentSoapData,
                doctor_notes: notes,
                raw_transcript: finalTranscript,
            }),
        });

        if (!response.ok) {
            const errJson = await response.json().catch(() => ({}));
            if (isQuotaLimitResponse(response, errJson)) {
                showQuotaLimitModal(errJson, 'Clinical Notes Merge');
                statusText.textContent = 'Rate Limit Reached';
                return;
            }
            throw new Error(errJson.error || errJson.detail || `Server error: ${response.statusText}`);
        }

        const data = await response.json();
        currentSoapData = data;
        soapDirty = false;
        closeSnomedPopover();
        renderSoapReport(data);
        reportActions.style.display = 'flex';

        if (sessionOrigin === 'none') {
            sessionOrigin = 'notes_only';
            currentSourceName = 'clinical_notes';
        }

        if (btnMapIcd10) {
            btnMapIcd10.disabled = false;
            btnMapIcd10.title = 'Click to map SOAP report to grounded ICD-10 codes';
        }

        if (currentIcd10 && currentIcd10.code) {
            icd10Stale = true;
            renderIcd10Panel();
            if (btnMapIcd10) {
                btnMapIcd10.innerHTML = '<i class="fa-solid fa-rotate-right"></i> Re-Map';
            }
        } else if (icd10Content) {
            icd10Content.innerHTML = '<p class="placeholder icd10-placeholder" style="color: var(--primary);"><i class="fa-solid fa-wand-magic-sparkles"></i> SOAP report updated! Click "Map to ICD-10" above to predict diagnostic code.</p>';
        }

        markFhirOutputStale();
        updateSessionBanner();
        updateFhirChecklistUI();
        statusText.textContent = 'SOAP Updated';
    } catch (err) {
        console.error('SOAP merge failed', err);
        alert(`Failed to update SOAP with clinical notes: ${err.message}`);
        statusText.textContent = 'Error';
    } finally {
        setLoadingState(false);
        if (btnUpdateSoapNotes) btnUpdateSoapNotes.disabled = false;
    }
}

async function downloadExcel() {
    try {
        const response = await fetch('/api/download_excel', {
            method: 'POST',
            headers: {
                'Content-Type': 'application/json'
            },
            body: JSON.stringify({
                soap_data: currentSoapData,
                raw_transcript: finalTranscript,
                doctor_notes: getDoctorNotes(),
                icd10: currentIcd10,
                source_name: currentSourceName,
            })
        });

        if (!response.ok) {
            throw new Error(`Server error generating Excel file`);
        }

        const blob = await response.blob();
        const link = document.createElement('a');
        const url = URL.createObjectURL(blob);
        link.setAttribute('href', url);

        const date = new Date();
        const ts = `${date.getFullYear()}${String(date.getMonth() + 1).padStart(2, '0')}${String(date.getDate()).padStart(2, '0')}_${String(date.getHours()).padStart(2, '0')}${String(date.getMinutes()).padStart(2, '0')}`;
        const safeName = (currentSourceName || 'consultation').replace(/[^a-zA-Z0-9_-]+/g, '_');
        link.setAttribute('download', `${safeName}_${ts}.xlsx`);

        link.style.visibility = 'hidden';
        document.body.appendChild(link);
        link.click();
        document.body.removeChild(link);
        URL.revokeObjectURL(url);
    } catch (error) {
        console.error('Excel download failed', error);
        alert('Failed to generate Excel file.');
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
                ${makeRow('Encounter Type', formatEnumLabel(data.encounter_type), 'encounter_type')}
                ${makeRow('Confidence', formatEnumLabel(data.extraction_confidence), 'extraction_confidence')}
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

/** Formats snake_case / lowercase enum values for display without mutating data. */
function formatEnumLabel(val) {
    if (val === null || val === undefined) return val;
    const str = String(val).trim();
    if (!str) return '';
    return str
        .split('_')
        .filter(Boolean)
        .map(part => part.charAt(0).toUpperCase() + part.slice(1).toLowerCase())
        .join(' ');
}

const VITAL_ACRONYMS = {
    bp: 'BP',
    hr: 'HR',
    rr: 'RR',
    spo2: 'SpO2',
    td: 'TD',
    temp: 'Temp',
};

/** Readable text for one list item (prescriptions stay space-joined; key-value dicts keep labels). */
function formatItem(x) {
    if (x === null || x === undefined) return '';
    if (typeof x === 'object') {
        if ('name' in x) {
            return Object.values(x).filter(v => v !== null && v !== undefined && v !== '').join(' ');
        }
        return Object.entries(x)
            .filter(([, v]) => v !== null && v !== undefined && v !== '')
            .map(([k, v]) => {
                const rawKey = String(k).trim();
                const label = VITAL_ACRONYMS[rawKey.toLowerCase()]
                    || rawKey.replace(/_/g, ' ').replace(/\b\w/g, c => c.toUpperCase());
                return `${label}: ${v}`;
            })
            .join(', ');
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
            <div class="soap-label">SatuSehat Clinical Findings (<span class="nowrap">SNOMED-CT</span>)</div>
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
    markFhirOutputStale();
    updateFhirChecklistUI();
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
            if (isQuotaLimitResponse(response, errJson)) {
                showQuotaLimitModal(errJson, 'ICD-10 Mapping');
                icd10Content.innerHTML = `<p style="color: #f59e0b; text-align: center; font-size: 0.85rem;"><i class="fa-solid fa-triangle-exclamation"></i> AI model limit reached. Wait and click Retry.</p>`;
                icd10Content.style.display = 'block';
                statusText.textContent = 'Rate Limit Reached';
                if (btnMapIcd10) {
                    btnMapIcd10.innerHTML = '<i class="fa-solid fa-rotate-right"></i> Retry';
                }
                return;
            }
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
    icd10Stale = false;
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

    const staleBannerHtml = icd10Stale
        ? `<div class="icd10-stale-banner"><i class="fa-solid fa-clock-rotate-left"></i> SOAP updated with new clinical notes — click <strong>Re-Map</strong> to refresh ICD-10 coding.</div>`
        : '';

    const html = `
        <div class="icd10-result-card">
            ${staleBannerHtml}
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
                <span>Threshold &ge;${Math.round((data.confidence_threshold ?? 0.80) * 100)}%</span>
            </div>
        </div>
    `;
    icd10Content.innerHTML = html;
    icd10Content.style.display = 'block';
    updateFhirChecklistUI();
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

// ── Tab 3: Final Review & FHIR Export (SATUSEHAT) ───────────────────────────

function markFhirOutputStale() {
    if (!lastFhirBundle) return;
    fhirOutputStale = true;
    if (fhirStalePill) fhirStalePill.style.display = 'inline-flex';
}

function hasVitalSigns(soap) {
    const v = soap && soap.objective && soap.objective.vital_signs;
    if (!v) return false;
    if (Array.isArray(v)) return v.length > 0;
    if (typeof v === 'object') return Object.values(v).some(val => val !== null && val !== undefined && String(val).trim() !== '');
    return String(v).trim().length > 0;
}

function getIcd10ConfirmationState() {
    if (!currentIcd10 || !currentIcd10.code) return 'missing';
    if (icd10Stale) return 'stale';
    const status = String(currentIcd10.status || '').trim().toUpperCase();
    if (currentIcd10.approved || status === 'AUTO_ACCEPT' || status === 'DOCTOR_SELECTED') {
        return 'confirmed';
    }
    return 'unapproved';
}

function updateFhirChecklistUI() {
    if (!fhirChecklist) return;

    const hasSoap = Boolean(currentSoapData);
    if (fhirEmptyDropzone) fhirEmptyDropzone.style.display = hasSoap ? 'none' : '';

    const icdState = getIcd10ConfirmationState();
    const isFinalReady = hasSoap && icdState === 'confirmed';

    if (fhirReadinessPill) {
        fhirReadinessPill.className = 'session-mode-badge';
        if (!hasSoap) {
            fhirReadinessPill.classList.add('mode-none');
            fhirReadinessPill.textContent = 'Waiting for SOAP';
        } else if (isFinalReady) {
            fhirReadinessPill.classList.add('mode-excel');
            fhirReadinessPill.textContent = 'Ready for Final Export';
        } else {
            fhirReadinessPill.classList.add('mode-notes');
            fhirReadinessPill.textContent = 'Draft Export Only';
        }
    }

    // Build checklist rows
    const rows = [];

    // 1. SOAP Report
    if (hasSoap) {
        const cc = getChiefComplaintPreview();
        const detail = cc ? `${currentSourceName} • ${cc}` : `${currentSourceName} loaded`;
        rows.push({ cls: 'status-ok', icon: 'fa-circle-check', title: 'SOAP Report Loaded', detail });
    } else {
        rows.push({
            cls: 'status-missing',
            icon: 'fa-circle-info',
            title: 'SOAP Report Not Loaded',
            detail: 'Record a consultation in Tab 1, add notes in Tab 2, or drop a saved .xlsx file above.',
        });
    }

    // 2. ICD-10 Diagnosis
    if (!hasSoap) {
        rows.push({
            cls: 'status-missing',
            icon: 'fa-circle-info',
            title: 'ICD-10 Diagnosis',
            detail: 'Waiting for SOAP report before diagnosis coding.',
        });
    } else if (icdState === 'confirmed') {
        const desc = currentIcd10.description || 'Verified cardiology code';
        const badgeTxt = currentIcd10.approved ? 'Approved by doctor' : (currentIcd10.status === 'DOCTOR_SELECTED' ? 'Doctor-selected' : 'High confidence (≥80%)');
        rows.push({
            cls: 'status-ok',
            icon: 'fa-circle-check',
            title: `ICD-10 Confirmed: ${currentIcd10.code}`,
            detail: `${desc} — ${badgeTxt}`,
        });
    } else if (icdState === 'stale') {
        rows.push({
            cls: 'status-warn',
            icon: 'fa-clock-rotate-left',
            title: `ICD-10 Outdated (${currentIcd10.code})`,
            detail: 'SOAP was updated with new notes. Re-map before final claim export.',
            action: '<button type="button" class="btn secondary btn-sm fhir-check-action" data-fhir-action="remap-icd10"><i class="fa-solid fa-rotate-right"></i> Re-Map ICD-10</button>',
        });
    } else if (icdState === 'unapproved') {
        const pct = typeof currentIcd10.confidence === 'number' ? `${Math.round(currentIcd10.confidence * 100)}%` : 'review needed';
        rows.push({
            cls: 'status-warn',
            icon: 'fa-triangle-exclamation',
            title: `ICD-10 Needs Approval: ${currentIcd10.code} (${pct})`,
            detail: 'Below the 80% threshold. Approve to finalize, or export as a Draft FHIR bundle.',
            action: '<button type="button" class="btn secondary btn-sm fhir-check-action" data-fhir-action="approve-icd10"><i class="fa-solid fa-check"></i> Approve ICD-10</button>',
        });
    } else {
        rows.push({
            cls: 'status-warn',
            icon: 'fa-triangle-exclamation',
            title: 'ICD-10 Not Mapped Yet',
            detail: 'Map a diagnosis code before final claim export, or build a Draft FHIR bundle.',
            action: '<button type="button" class="btn secondary btn-sm fhir-check-action" data-fhir-action="remap-icd10"><i class="fa-solid fa-wand-magic-sparkles"></i> Map ICD-10</button>',
        });
    }

    // 3. SNOMED-CT Symptoms
    const snomedList = (currentSoapData && currentSoapData.subjective && Array.isArray(currentSoapData.subjective.clinical_findings_snomed))
        ? currentSoapData.subjective.clinical_findings_snomed
        : [];
    const verifiedSnomed = snomedList.filter(f => f && f.verified && f.snomed_code).length;
    const unverifiedSnomed = snomedList.length - verifiedSnomed;
    if (!hasSoap) {
        rows.push({
            cls: 'status-missing',
            icon: 'fa-circle-info',
            title: 'SNOMED-CT Symptoms',
            detail: 'Will check verified symptom codes once a SOAP report is loaded.',
        });
    } else if (unverifiedSnomed > 0) {
        rows.push({
            cls: 'status-warn',
            icon: 'fa-triangle-exclamation',
            title: `SNOMED-CT Symptoms: ${verifiedSnomed} verified, ${unverifiedSnomed} unverified`,
            detail: 'Unverified (?) items will be excluded from the exported FHIR bundle.',
        });
    } else if (verifiedSnomed > 0) {
        rows.push({
            cls: 'status-ok',
            icon: 'fa-circle-check',
            title: `SNOMED-CT Symptoms: ${verifiedSnomed} verified`,
            detail: 'All recorded symptom concepts are verified for FHIR export.',
        });
    } else {
        rows.push({
            cls: 'status-missing',
            icon: 'fa-circle-info',
            title: 'SNOMED-CT Symptoms: None recorded',
            detail: 'You can add symptoms in the SOAP Report if needed.',
        });
    }

    // 4. Vital Signs
    if (!hasSoap) {
        rows.push({
            cls: 'status-missing',
            icon: 'fa-circle-info',
            title: 'Vital Signs (LOINC)',
            detail: 'Will check blood pressure, heart rate, temperature, and oxygen once loaded.',
        });
    } else if (hasVitalSigns(currentSoapData)) {
        rows.push({
            cls: 'status-ok',
            icon: 'fa-circle-check',
            title: 'Vital Signs Captured',
            detail: 'Ready to convert to standard LOINC Observation records.',
        });
    } else {
        rows.push({
            cls: 'status-warn',
            icon: 'fa-triangle-exclamation',
            title: 'No Vital Signs Recorded',
            detail: 'Optional for draft export — add vitals in Tab 2 for complete outpatient records.',
        });
    }

    fhirChecklist.innerHTML = rows.map(r => `
        <div class="fhir-check-item ${r.cls}">
            <div class="fhir-check-left">
                <i class="fa-solid ${r.icon}"></i>
                <div>
                    <div class="fhir-check-title">${escapeHtml(r.title)}</div>
                    <div class="fhir-check-detail">${escapeHtml(r.detail)}</div>
                </div>
            </div>
            ${r.action || ''}
        </div>
    `).join('');

    if (btnTabBuildFhir) {
        btnTabBuildFhir.disabled = !hasSoap;
        btnTabBuildFhir.innerHTML = isFinalReady
            ? '<i class="fa-solid fa-file-export"></i> Build &amp; Validate FHIR Bundle'
            : '<i class="fa-solid fa-file-export"></i> Build Draft FHIR Bundle';
    }
    if (btnTabFhirCopy) btnTabFhirCopy.disabled = !lastFhirBundle;
    if (btnTabFhirDownload) btnTabFhirDownload.disabled = !lastFhirBundle;
    if (fhirStalePill) {
        fhirStalePill.style.display = (lastFhirBundle && fhirOutputStale) ? 'inline-flex' : 'none';
    }
}

if (fhirChecklist) {
    fhirChecklist.addEventListener('click', (e) => {
        const btn = e.target.closest('[data-fhir-action]');
        if (!btn) return;
        const action = btn.getAttribute('data-fhir-action');
        if (action === 'approve-icd10' && currentIcd10) {
            currentIcd10.approved = true;
            markFhirOutputStale();
            renderIcd10Panel();
        } else if (action === 'remap-icd10' && currentSoapData) {
            mapSoapToIcd10(currentSoapData);
        }
    });
}

if (btnFhirImportExcel && excelFileInput) {
    btnFhirImportExcel.addEventListener('click', () => excelFileInput.click());
}
if (btnFhirClearSession) {
    btnFhirClearSession.addEventListener('click', () => clearSession());
}
if (fhirEmptyDropzone && excelFileInput) {
    fhirEmptyDropzone.addEventListener('click', () => excelFileInput.click());
    fhirEmptyDropzone.addEventListener('keydown', (e) => {
        if (e.key === 'Enter' || e.key === ' ') {
            e.preventDefault();
            excelFileInput.click();
        }
    });
    fhirEmptyDropzone.addEventListener('dragover', (e) => {
        e.preventDefault();
        fhirEmptyDropzone.classList.add('drag-over');
    });
    fhirEmptyDropzone.addEventListener('dragleave', () => {
        fhirEmptyDropzone.classList.remove('drag-over');
    });
    fhirEmptyDropzone.addEventListener('drop', (e) => {
        e.preventDefault();
        fhirEmptyDropzone.classList.remove('drag-over');
        const file = e.dataTransfer && e.dataTransfer.files && e.dataTransfer.files[0];
        if (file) importExcelFile(file);
    });
}

async function runFhirBuildAndRender() {
    if (!currentSoapData) return;
    if (isEditMode) syncEditsToData();
    if (btnTabBuildFhir) btnTabBuildFhir.disabled = true;
    if (btnExportFhir) btnExportFhir.disabled = true;
    if (tabFhirOutput) {
        tabFhirOutput.innerHTML = '<div class="fhir-loading"><div class="spinner spinner-sm"></div><p>Building &amp; validating SATUSEHAT HL7 FHIR R4 Bundle...</p></div>';
    }
    lastFhirBundle = null;
    fhirOutputStale = false;
    updateFhirChecklistUI();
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
        fhirOutputStale = false;
        renderFhirResult(data);
        statusText.textContent = data.claim_readiness && data.claim_readiness.ready_for_claim
            ? 'FHIR Ready'
            : 'Draft FHIR Built';
    } catch (err) {
        if (tabFhirOutput) {
            tabFhirOutput.innerHTML = `<p style="color: var(--danger);"><i class="fa-solid fa-triangle-exclamation"></i> ${escapeHtml(err.message)}</p>`;
        }
        statusText.textContent = 'FHIR Error';
    } finally {
        if (btnExportFhir) btnExportFhir.disabled = false;
        updateFhirChecklistUI();
    }
}

if (btnExportFhir) {
    btnExportFhir.addEventListener('click', () => {
        if (!currentSoapData) return;
        switchTab('fhir');
        runFhirBuildAndRender();
    });
}

if (btnTabBuildFhir) {
    btnTabBuildFhir.addEventListener('click', () => runFhirBuildAndRender());
}

document.addEventListener('keydown', (e) => {
    if (e.key === 'Escape') {
        closeSnomedPopover();
        closeQuotaModal();
    }
});

function isQuotaLimitResponse(response, errJson) {
    return response.status === 429 || Boolean(errJson && errJson.error_code === 'LLM_RATE_LIMIT');
}

function showQuotaLimitModal(errJson, actionLabel = 'AI request') {
    if (!quotaModal) {
        alert((errJson && errJson.error) || 'AI model rate limit or quota reached.');
        return;
    }
    const model = (errJson && errJson.model) || 'Gemini';
    const retrySec = errJson && Number(errJson.retry_after_seconds);
    const retryText = retrySec > 0 ? ` Please wait about ${retrySec} seconds before retrying.` : '';
    if (quotaModalMessage) {
        quotaModalMessage.textContent =
            `${actionLabel} paused because ${model} reached its rate limit or quota.${retryText}`;
    }
    if (quotaModalDetail) {
        quotaModalDetail.textContent = (errJson && (errJson.detail || errJson.error)) || 'HTTP 429 Too Many Requests';
    }
    quotaModal.style.display = 'flex';
}

function closeQuotaModal() {
    if (quotaModal) quotaModal.style.display = 'none';
}

if (quotaModalClose) {
    quotaModalClose.addEventListener('click', closeQuotaModal);
}
if (btnQuotaDismiss) {
    btnQuotaDismiss.addEventListener('click', closeQuotaModal);
}
if (quotaModal) {
    quotaModal.addEventListener('click', (e) => {
        if (e.target === quotaModal) closeQuotaModal();
    });
}

if (btnTabFhirCopy) {
    btnTabFhirCopy.addEventListener('click', async () => {
        if (!lastFhirBundle) return;
        try {
            await navigator.clipboard.writeText(JSON.stringify(lastFhirBundle, null, 2));
            const prev = btnTabFhirCopy.innerHTML;
            btnTabFhirCopy.innerHTML = '<i class="fa-solid fa-check"></i> Copied!';
            setTimeout(() => { btnTabFhirCopy.innerHTML = prev; }, 1600);
        } catch (err) {
            alert('Clipboard copy failed: ' + err.message);
        }
    });
}

if (btnTabFhirDownload) {
    btnTabFhirDownload.addEventListener('click', () => {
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

function renderFhirResult(data) {
    if (!tabFhirOutput) return;
    const isValid = Boolean(data.valid);
    const errors = Array.isArray(data.errors) ? data.errors : [];
    const warnings = Array.isArray(data.warnings) ? data.warnings : [];
    const summary = data.resource_summary || {};
    const cr = data.claim_readiness || {};
    const crWarnings = Array.isArray(cr.completeness_warnings) ? cr.completeness_warnings : [];

    const badgeHtml = isValid
        ? '<span class="fhir-badge-valid">&#10003; Valid HL7 FHIR R4 Bundle: 0 errors</span>'
        : `<span class="fhir-badge-invalid">&#10007; ${errors.length} validation error(s)</span>`;

    const draftNoteHtml = (isValid && !cr.ready_for_claim)
        ? '<div class="fhir-draft-note"><i class="fa-solid fa-triangle-exclamation"></i> Draft FHIR bundle — confirm ICD-10 diagnosis above to finalize this hospital record.</div>'
        : '';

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

    const prettyJson = JSON.stringify(data.bundle || {}, null, 2);

    tabFhirOutput.innerHTML = `
        <div class="fhir-status-row">
            ${badgeHtml}
            <span class="fhir-validator-label">${escapeHtml(data.validator || '')}</span>
        </div>
        ${draftNoteHtml}
        <div class="resource-pills">${pillsHtml}</div>
        ${errorsHtml}
        ${warningsHtml}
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

