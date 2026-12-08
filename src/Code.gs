/**
 * DataWrangler - Smart Data Import for Google Sheets
 * Import and transform CSV and JSON data with intelligent mapping and error handling
 */

const JOB_PREFIX_ = 'DW_JOB_';
const LOG_PREFIX_ = 'DW_LOG_';
const TRIGGER_KEY_PREFIX_ = 'DW_TRIGGER_';
const SCHEDULE_HANDLER_ = 'scheduledImport';
const MAX_HISTORY_ENTRIES_ = 50;
const MAX_REPORTED_ERRORS_ = 20;
const MAX_STORED_BYTES_ = 8500; // a property value may hold 9 KB
const MAX_CELL_CHARACTERS_ = 50000;
const ANALYSIS_SAMPLE_ROWS_ = 1000;
const DATA_TYPES_ = ['text', 'number', 'integer', 'date', 'boolean', 'email', 'url'];
const DATE_FORMATS_ = ['yyyy-mm-dd', 'mm/dd/yyyy', 'dd/mm/yyyy', 'dd.mm.yyyy', 'mmm d, yyyy', 'yyyy-mm-dd hh:mm', 'mm/dd/yyyy hh:mm', 'dd/mm/yyyy hh:mm'];
const ERROR_POLICIES_ = ['use_original', 'skip_row', 'use_default'];
const WRITE_MODES_ = ['replace', 'append', 'cell'];
const EVERY_HOURS_ = [1, 2, 4, 6, 8, 12];
const WEEK_DAYS_ = ['Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday', 'Sunday'];
const MONTH_NAMES_ = ['january', 'february', 'march', 'april', 'may', 'june', 'july', 'august', 'september', 'october', 'november', 'december'];
const TRUE_WORDS_ = ['true', 'yes', 'y', '1', 'on'];
const FALSE_WORDS_ = ['false', 'no', 'n', '0', 'off'];
const BOOLEAN_DETECT_WORDS_ = ['true', 'false', 'yes', 'no', 'y', 'n'];
const DELIMITER_LABELS_ = { ',': 'Comma', ';': 'Semicolon', '\t': 'Tab', '|': 'Pipe' };
const EMAIL_PATTERN_ = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
const URL_PATTERN_ = /^https?:\/\/[^\s]+$/i;

/**
 * Creates the add-on menu when the spreadsheet opens. Only builds the menu, so it is safe in
 * AuthMode.NONE (add-on installed but not used in this file yet).
 */
function onOpen(e) {
  const ui = SpreadsheetApp.getUi();
  ui.createAddonMenu()
    .addItem('Open Import Wizard', 'showSidebar')
    .addSeparator()
    .addSubMenu(ui.createMenu('Quick Import')
      .addItem('Import CSV', 'quickImportCSV')
      .addItem('Import JSON', 'quickImportJSON'))
    .addSeparator()
    .addItem('Saved Jobs', 'showSavedJobs')
    .addItem('Import History', 'showImportHistory')
    .addItem('Undo Last Import', 'undoLastImportFromMenu')
    .addItem('About DataWrangler', 'showAbout')
    .addToUi();
}

/**
 * Shows the main sidebar interface
 */
function showSidebar() {
  const html = HtmlService.createTemplateFromFile('Sidebar')
    .evaluate()
    .setTitle('DataWrangler - Import Wizard');
  SpreadsheetApp.getUi().showSidebar(html);
}

/**
 * Shows information about the add-on
 */
function showAbout() {
  const ui = SpreadsheetApp.getUi();
  ui.alert('DataWrangler',
    'DataWrangler 1.1\n\n' +
    'Import CSV and JSON data into Google Sheets from pasted text, a file or a URL.\n\n' +
    'Open Import Wizard: step-by-step import with type detection, column mapping and error handling.\n' +
    'Quick Import: import a CSV or JSON file into a new sheet in one step.\n' +
    'Saved Jobs: run saved URL imports again or on a schedule.\n' +
    'Import History: the results of recent imports.\n\n' +
    'Author: Isreal Oyarinde\n' +
    'https://github.com/Primus-Izzy/DataWrangler',
    ui.ButtonSet.OK);
}

/**
 * Shows saved jobs dialog
 */
function showSavedJobs() {
  showDialog_('SavedJobs', 'Saved Import Jobs', 680, 560);
}

/**
 * Shows import history dialog
 */
function showImportHistory() {
  showDialog_('ImportHistory', 'Import History', 760, 540);
}

/**
 * Quick import functions: a one-step import of a CSV or JSON file into a new sheet.
 */
function quickImportCSV() {
  showQuickImport_('csv');
}

function quickImportJSON() {
  showQuickImport_('json');
}

function showQuickImport_(format) {
  const template = HtmlService.createTemplateFromFile('QuickImport');
  template.format = format;
  const html = template.evaluate().setWidth(520).setHeight(500);
  SpreadsheetApp.getUi().showModalDialog(html, format === 'json' ? 'Quick Import: JSON' : 'Quick Import: CSV');
}

function showDialog_(file, title, width, height) {
  const html = HtmlService.createTemplateFromFile(file)
    .evaluate()
    .setWidth(width)
    .setHeight(height);
  SpreadsheetApp.getUi().showModalDialog(html, title);
}

// ---------------------------------------------------------------------------
// Functions called from the sidebar and dialogs (google.script.run)
// ---------------------------------------------------------------------------

/**
 * Gets sample data for trying the wizard (shown as sample data in the sidebar)
 */
function getSampleData() {
  return {
    csv: 'name,email,signup_date,plan,monthly_fee,active\n' +
      'John Doe,john@example.com,2024-01-15,Pro,29.00,yes\n' +
      'Jane Smith,jane@example.com,2024-02-03,Basic,9.50,yes\n' +
      'Bob Johnson,bob@example.com,2024-03-22,Pro,29.00,no\n' +
      'Alice Brown,alice@example.com,2024-04-08,Team,99.00,yes',
    json: JSON.stringify([
      { name: 'John Doe', email: 'john@example.com', signup_date: '2024-01-15', plan: { name: 'Pro', monthly_fee: 29 }, active: true },
      { name: 'Jane Smith', email: 'jane@example.com', signup_date: '2024-02-03', plan: { name: 'Basic', monthly_fee: 9.5 }, active: true },
      { name: 'Bob Johnson', email: 'bob@example.com', signup_date: '2024-03-22', plan: { name: 'Pro', monthly_fee: 29 }, active: false },
      { name: 'Alice Brown', email: 'alice@example.com', signup_date: '2024-04-08', plan: { name: 'Team', monthly_fee: 99 }, active: true }
    ], null, 2)
  };
}

/**
 * Reads the data (pasted text, file contents or a URL), detects its format and the type of each
 * column, and returns a summary with a preview. Nothing is written to the spreadsheet.
 */
function analyzeData(config) {
  return respond_(() => {
    const options = normalizeSourceOptions_(config);
    const table = loadSourceTable_(config, options);
    const defaultOrder = defaultDateOrder_();
    const columns = table.headers.map((name, index) => analyzeColumn_(table, index, options.decimalSeparator, defaultOrder));
    return {
      success: true,
      format: table.format,
      delimiter: table.delimiter ? delimiterKey_(table.delimiter) : null,
      delimiterLabel: table.delimiter ? DELIMITER_LABELS_[table.delimiter] : null,
      hasHeaders: table.hasHeaders,
      jsonStructure: table.jsonStructure || null,
      totalRows: table.rows.length,
      headers: table.headers.slice(),
      columns: columns,
      preview: table.rows.slice(0, 5).map(row => row.map(previewText_)),
      sourceLabel: sourceLabel_(options)
    };
  });
}

/**
 * Sheets the import can be written to (step 4 of the wizard).
 */
function getImportTargets() {
  const ss = SpreadsheetApp.getActive();
  const own = ss.getSheets().map(sheet => sheet.getName()).filter(name => !dataOpsIsInternalSheet_(name));
  const active = ss.getActiveSheet().getName();
  return {
    success: true,
    sheets: own,
    activeSheet: own.indexOf(active) >= 0 ? active : ''
  };
}

/**
 * Processes and imports the final data to sheet. Optionally saves the import as a job.
 */
function processAndImportData(config) {
  return runAndLog_(config, { trigger: 'manual', interactive: true });
}

/**
 * Quick import: detected column types, every row kept, written to a new sheet.
 */
function quickImport(config) {
  config = config || {};
  const format = ['csv', 'json'].indexOf(config.dataType) >= 0 ? config.dataType : 'auto';
  const fileName = String(config.fileName || '').trim();
  const baseName = fileName.replace(/\.[^.]+$/, '').trim();
  return runAndLog_({
    source: fileName ? 'file' : 'paste',
    rawData: config.rawData,
    fileName: fileName,
    dataType: format,
    delimiter: 'auto',
    hasHeaders: true,
    decimalSeparator: config.decimalSeparator === ',' ? ',' : '.',
    autoMap: true,
    onValueError: 'use_original',
    target: { sheetName: '', newSheetName: baseName || (format === 'json' ? 'JSON import' : 'CSV import'), mode: 'replace' },
    includeHeaders: true,
    formatHeaders: true,
    autoResize: true
  }, { trigger: 'quick', interactive: true });
}

/**
 * Gets saved import jobs (request headers are never sent to the page)
 */
function getImportJobs() {
  const timeZone = spreadsheetTimeZone_();
  const now = new Date();
  return {
    success: true,
    timeZone: timeZone,
    jobs: listJobs_().map(job => publicJob_(job, timeZone, now))
  };
}

/**
 * Runs a saved import job now
 */
function runImportJob(jobId) {
  const job = readJob_(jobId);
  if (!job) return { success: false, error: 'This job no longer exists. Close and reopen Saved Jobs.' };
  return runAndLog_(jobToConfig_(job), { trigger: 'manual', interactive: true, job: job });
}

/**
 * Deletes an import job (and the hourly trigger when no scheduled job is left)
 */
function deleteImportJob(jobId) {
  return respond_(() => withDocumentLock_(() => {
    const job = readJob_(jobId);
    if (!job) throw userError_('This job no longer exists.');
    PropertiesService.getDocumentProperties().deleteProperty(JOB_PREFIX_ + job.id);
    syncScheduleTrigger_();
    return { success: true, message: 'Job "' + job.name + '" deleted.' };
  }));
}

/**
 * Sets (or removes, with frequency 'none') the schedule of a saved job.
 * schedule: { frequency: 'none'|'hourly'|'daily'|'weekly', everyHours, hour, weekDay (1 = Monday) }
 */
function setupScheduledImport(jobId, schedule) {
  return respond_(() => withDocumentLock_(() => {
    const job = readJob_(jobId);
    if (!job) throw userError_('This job no longer exists.');
    const previous = job.schedule || null;
    job.schedule = normalizeSchedule_(schedule, previous);
    job.lastModified = new Date().toISOString();
    writeJob_(job);
    try {
      syncScheduleTrigger_();
    } catch (error) {
      job.schedule = previous;
      writeJob_(job);
      throw userError_('The schedule could not be turned on because the hourly trigger could not be created (' + error.message + ').');
    }
    const timeZone = spreadsheetTimeZone_();
    return {
      success: true,
      job: publicJob_(job, timeZone, new Date()),
      message: job.schedule ? 'Job "' + job.name + '" scheduled: ' + scheduleText_(job.schedule) + '.' : 'Schedule removed from "' + job.name + '".'
    };
  }));
}

/**
 * Scheduled import function (called hourly by the time-driven trigger): runs every scheduled job
 * of this spreadsheet that is due.
 */
function scheduledImport(e) {
  const ss = SpreadsheetApp.getActive();
  if (!ss) {
    console.error('DataWrangler: the scheduled import ran without a spreadsheet.');
    return;
  }
  const lock = documentLock_();
  if (!lock.tryLock(30000)) return; // another import is running; the next hourly run catches up
  try {
    const scheduled = listJobs_().filter(job => job.schedule);
    if (!scheduled.length) {
      removeTriggerById_(e && e.triggerUid);
      return;
    }
    const now = new Date();
    const timeZone = spreadsheetTimeZone_();
    scheduled.filter(job => isJobDue_(job, now, timeZone)).forEach(job => {
      runJobUnlocked_(job, { trigger: 'scheduled', interactive: false });
    });
  } finally {
    lock.releaseLock();
  }
}

/**
 * Gets import history, most recent first
 */
function getImportHistory() {
  const timeZone = spreadsheetTimeZone_();
  const properties = PropertiesService.getDocumentProperties().getProperties();
  const entries = historyKeys_(properties).map(key => {
    const entry = parseJson_(properties[key]);
    if (!entry) return null;
    entry.id = key;
    entry.timeText = entry.time ? Utilities.formatDate(new Date(entry.time), timeZone, 'yyyy-MM-dd HH:mm') : '';
    return entry;
  }).filter(Boolean);
  return { success: true, timeZone: timeZone, entries: entries };
}

/**
 * Deletes the import history of this spreadsheet
 */
function clearImportHistory() {
  return respond_(() => withDocumentLock_(() => {
    const store = PropertiesService.getDocumentProperties();
    const keys = historyKeys_(store.getProperties());
    keys.forEach(key => store.deleteProperty(key));
    return { success: true, message: keys.length === 1 ? '1 entry deleted.' : keys.length + ' entries deleted.' };
  }));
}

// ---------------------------------------------------------------------------
// Import pipeline
// ---------------------------------------------------------------------------

/** Runs an import under the document lock, records it in the history and returns the result. */
function runAndLog_(config, options) {
  return respond_(() => withDocumentLock_(() => runUnlocked_(config, options)));
}

/**
 * Runs an import (the caller holds the lock), stores the outcome of a saved job and records the
 * import in the history, whether it succeeded or failed.
 */
function runUnlocked_(config, options) {
  let result;
  try {
    result = executeImport_(config, options);
  } catch (error) {
    if (!error || !error.userFacing) {
      finishRun_(config, { success: false, error: 'Unexpected error: ' + errorMessage_(error) }, options);
      throw error;
    }
    result = { success: false, error: error.message, cancelled: error.cancelled === true };
  }
  finishRun_(config, result, options);
  return result;
}

/** Runs a saved job from the hourly trigger; errors are recorded, never thrown. */
function runJobUnlocked_(job, options) {
  try {
    return runUnlocked_(jobToConfig_(job), Object.assign({ job: job }, options));
  } catch (error) {
    console.error('DataWrangler: scheduled job "' + job.name + '" failed: ' + errorMessage_(error));
    return { success: false, error: errorMessage_(error) };
  }
}

function finishRun_(config, result, options) {
  // A refused confirmation is the user's own answer, not a failed import.
  if (result.cancelled) return;
  if (options.job) {
    try {
      updateJobRun_(options.job.id, result);
    } catch (error) {
      console.error('DataWrangler: could not store the job run: ' + errorMessage_(error));
    }
  }
  logImport_(config, result, options);
}

/**
 * Reads the source and converts every row with the column mappings, without touching the
 * spreadsheet. Used by the import itself and by the incremental preview.
 */
function prepareImport_(config, options) {
  config = config || {};
  const sourceOptions = normalizeSourceOptions_(config);
  const settings = normalizeImportSettings_(config);
  const saveJob = options.job ? null : normalizeJobRequest_(config, sourceOptions);
  const table = loadSourceTable_(config, sourceOptions);
  const context = {
    timeZone: spreadsheetTimeZone_(),
    decimalSeparator: sourceOptions.decimalSeparator,
    dateCache: {}
  };
  const mappings = config.autoMap ?
    normalizeMappings_(autoMappings_(table, sourceOptions.decimalSeparator)) :
    normalizeMappings_(config.columnMappings);
  const warnings = resolveColumns_(mappings, table);
  let jobToSave = null;
  if (saveJob) {
    jobToSave = buildJob_(saveJob, sourceOptions, table, mappings, settings);
    checkStoredSize_(jobToSave, 'This job has too many columns or options to be saved. Remove the job name to import without saving it.');
  }

  const converted = convertRows_(table, mappings, settings.onValueError, context);
  if (!converted.rows.length) {
    throw userError_('No rows were imported: all ' + table.rows.length + ' rows had values that could not be converted. ' +
      'Change the column types or choose "Keep the original value". First problem: ' + (converted.errors[0] || 'unknown'));
  }
  return { settings: settings, table: table, mappings: mappings, warnings: warnings, jobToSave: jobToSave, converted: converted };
}

/**
 * Reads the source, converts every row with the column mappings and writes the result.
 * Nothing in the spreadsheet changes when the configuration or the data is invalid.
 */
function executeImport_(config, options) {
  const prepared = prepareImport_(config, options);
  const settings = prepared.settings;
  const mappings = prepared.mappings;
  const converted = prepared.converted;
  const jobToSave = prepared.jobToSave;

  let rows = converted.rows;
  let incrementalSummary = null;
  if (settings.incremental.enabled) {
    const existing = settings.target.sheetName ? SpreadsheetApp.getActive().getSheetByName(settings.target.sheetName) : null;
    incrementalSummary = filterNewRows_(existing, rows, mappings, settings);
    rows = incrementalSummary.rows;
    if (!rows.length) {
      return {
        success: true,
        rowsImported: 0,
        skippedRows: converted.skippedRows,
        errorCount: converted.errorCount,
        errors: converted.errors,
        warnings: prepared.warnings,
        sheetName: existing ? existing.getName() : '',
        range: '',
        incremental: true,
        skippedExisting: incrementalSummary.skippedExisting,
        skippedDuplicate: incrementalSummary.skippedDuplicate,
        undoAvailable: false,
        message: 'Nothing new to import: all ' + plural_(incrementalSummary.skippedExisting + incrementalSummary.skippedDuplicate, 'incoming row') +
          (incrementalSummary.skippedExisting + incrementalSummary.skippedDuplicate === 1 ? ' already exists' : ' already exist') +
          (existing ? ' in "' + existing.getName() + '"' : '') + '.'
      };
    }
  }

  const written = writeToSheet_(rows, mappings, settings, options);
  const parts = ['Imported ' + plural_(rows.length, 'row') + ' into "' + written.sheetName + '" (' + written.range + ').'];
  if (incrementalSummary) {
    parts.push('Skipped ' + incrementalSummary.skippedExisting + ' already present and ' + incrementalSummary.skippedDuplicate + ' repeated within the source.');
  }
  if (converted.skippedRows) {
    parts.push(plural_(converted.skippedRows, 'row') + ' skipped because of errors.');
  } else if (converted.errorCount) {
    parts.push(plural_(converted.errorCount, 'value') + ' could not be converted and ' + (converted.errorCount === 1 ? 'was' : 'were') +
      (settings.onValueError === 'use_default' ? ' replaced with the default value.' : ' kept as ' + (converted.errorCount === 1 ? 'it was.' : 'they were.')));
  }
  const result = {
    success: true,
    rowsImported: rows.length,
    skippedRows: converted.skippedRows,
    errorCount: converted.errorCount,
    errors: converted.errors,
    warnings: prepared.warnings,
    sheetName: written.sheetName,
    range: written.range,
    headerWritten: written.headerWritten,
    incremental: !!incrementalSummary,
    skippedExisting: incrementalSummary ? incrementalSummary.skippedExisting : 0,
    skippedDuplicate: incrementalSummary ? incrementalSummary.skippedDuplicate : 0,
    undoId: written.undoId,
    undoAvailable: written.undoAvailable,
    undoUnavailableReason: written.undoUnavailableReason,
    message: parts.join(' ')
  };

  if (jobToSave) {
    jobToSave.target.sheetName = written.sheetName;
    jobToSave.lastRun = new Date().toISOString();
    jobToSave.lastStatus = 'success';
    jobToSave.lastMessage = truncate_(result.message, 300);
    const existingJob = listJobs_().filter(job => job.name.toLowerCase() === jobToSave.name.toLowerCase())[0];
    if (existingJob) {
      jobToSave.id = existingJob.id;
      jobToSave.created = existingJob.created;
      jobToSave.schedule = existingJob.schedule || null;
    }
    writeJob_(jobToSave);
    result.job = { id: jobToSave.id, name: jobToSave.name, updated: !!existingJob };
    result.message += existingJob ? ' Job "' + jobToSave.name + '" updated.' : ' Saved as job "' + jobToSave.name + '".';
  }
  return result;
}

/**
 * Drops the rows whose key is already in the destination sheet, and any repeat of a key inside the
 * incoming batch itself. The key is a column of the imported table, named by its header (after
 * renaming) or by its position among the imported columns. Keys are compared ignoring case and
 * leading and trailing spaces; a row with an empty key is always kept, because there is nothing to
 * compare. The destination is read once, never one lookup per row.
 *
 * @param {Sheet|null} sheet - The destination (null when it does not exist yet)
 * @return {{rows, skippedExisting, skippedDuplicate, keyIndex, keyHeader, existingKeys}}
 */
function filterNewRows_(sheet, rows, mappings, settings) {
  const key = settings.incremental.keyColumn;
  let keyIndex = -1;
  if (/^\d+$/.test(key)) {
    keyIndex = Number(key) - 1;
    if (keyIndex < 0 || keyIndex >= mappings.length) {
      throw userError_('Key column ' + key + ' is beyond the ' + mappings.length + ' columns being imported.');
    }
  } else {
    const wanted = normalizeKey_(key);
    keyIndex = mappings.findIndex(mapping => normalizeKey_(mapping.targetName) === wanted);
    if (keyIndex < 0) throw userError_('No imported column is named "' + key + '". Type the name as it is written in the destination sheet, or its position among the imported columns.');
  }

  const existing = {};
  let existingKeys = 0;
  if (sheet && sheet.getLastRow() > 0 && sheet.getLastColumn() >= keyIndex + 1) {
    const firstRow = settings.includeHeaders ? 2 : 1;
    if (sheet.getLastRow() >= firstRow) {
      sheet.getRange(firstRow, keyIndex + 1, sheet.getLastRow() - firstRow + 1, 1).getValues().forEach(cell => {
        const text = keyText_(cell[0]);
        if (text && !existing[text]) {
          existing[text] = true;
          existingKeys++;
        }
      });
    }
  }

  const seen = {};
  const kept = [];
  let skippedExisting = 0;
  let skippedDuplicate = 0;
  rows.forEach(row => {
    const text = keyText_(row[keyIndex]);
    if (!text) {
      kept.push(row);
    } else if (existing[text]) {
      skippedExisting++;
    } else if (seen[text]) {
      skippedDuplicate++;
    } else {
      seen[text] = true;
      kept.push(row);
    }
  });
  return {
    rows: kept,
    skippedExisting: skippedExisting,
    skippedDuplicate: skippedDuplicate,
    keyIndex: keyIndex,
    keyHeader: mappings[keyIndex].targetName,
    existingKeys: existingKeys
  };
}

function normalizeKey_(name) {
  return String(name === undefined || name === null ? '' : name).trim().toLowerCase().replace(/\s+/g, ' ');
}

function keyText_(value) {
  if (value === null || value === undefined) return '';
  if (Object.prototype.toString.call(value) === '[object Date]') return String(value.getTime());
  return String(value).trim().toLowerCase();
}

/**
 * What an incremental import would do, without importing anything: how many incoming rows are new,
 * how many are already in the destination, and a sample of the new ones. It runs the same mapping
 * and conversion as the import, so the key is looked up in the same columns the import writes.
 */
function previewIncrementalImport(config) {
  return respond_(() => {
    config = Object.assign({}, config || {}, { saveJob: null });
    const prepared = prepareImport_(config, { interactive: true });
    if (!prepared.settings.incremental.enabled) {
      throw userError_('Turn on "Append only rows that are not already there" and choose the key column first.');
    }
    const name = prepared.settings.target.sheetName;
    const existing = name ? SpreadsheetApp.getActive().getSheetByName(name) : null;
    const filtered = filterNewRows_(existing, prepared.converted.rows, prepared.mappings, prepared.settings);
    return {
      success: true,
      sheetName: existing ? existing.getName() : '',
      destinationExists: !!existing,
      keyHeader: filtered.keyHeader,
      existingKeys: filtered.existingKeys,
      incomingRows: prepared.converted.rows.length,
      newRows: filtered.rows.length,
      skippedExisting: filtered.skippedExisting,
      skippedDuplicate: filtered.skippedDuplicate,
      headers: prepared.mappings.map(mapping => mapping.targetName),
      shown: Math.min(20, filtered.rows.length),
      sample: filtered.rows.slice(0, 20).map(row => row.map(previewText_))
    };
  });
}

/** Validated source options: where the data comes from and how to read it. */
function normalizeSourceOptions_(config) {
  config = config || {};
  const source = ['paste', 'file', 'url'].indexOf(config.source) >= 0 ? config.source : 'paste';
  const options = {
    source: source,
    dataType: ['csv', 'json'].indexOf(config.dataType) >= 0 ? config.dataType : 'auto',
    delimiter: normalizeDelimiter_(config.delimiter),
    hasHeaders: config.hasHeaders !== false,
    decimalSeparator: config.decimalSeparator === ',' ? ',' : '.',
    fileName: source === 'file' ? truncate_(String(config.fileName || '').trim(), 200) : ''
  };
  if (source === 'url') {
    options.url = String(config.url || '').trim();
    if (!URL_PATTERN_.test(options.url)) throw userError_('Enter a URL that starts with http:// or https://.');
    options.requestHeaders = normalizeRequestHeaders_(config.headers);
  }
  return options;
}

function normalizeDelimiter_(value) {
  if (value === 'tab' || value === '\t' || value === '\\t') return '\t';
  return [',', ';', '|'].indexOf(value) >= 0 ? value : 'auto';
}

function delimiterKey_(delimiter) {
  return delimiter === '\t' ? 'tab' : delimiter;
}

function normalizeRequestHeaders_(headers) {
  if (headers === undefined || headers === null || headers === '') return {};
  if (typeof headers === 'string') {
    try {
      headers = JSON.parse(headers);
    } catch (error) {
      throw userError_('Request headers must be JSON, for example {"Authorization": "Bearer your-token"}.');
    }
  }
  if (typeof headers !== 'object' || Array.isArray(headers)) {
    throw userError_('Request headers must be a JSON object, for example {"Authorization": "Bearer your-token"}.');
  }
  const result = {};
  Object.keys(headers).forEach(name => {
    const key = String(name).trim();
    if (!key) return;
    if (!/^[A-Za-z0-9!#$%&'*+.^_`|~-]+$/.test(key)) throw userError_('"' + key + '" is not a valid request header name.');
    result[key] = String(headers[name]);
  });
  return result;
}

/** Validated destination and options for writing the converted data. */
function normalizeImportSettings_(config) {
  const target = config.target || {};
  const sheetName = String(target.sheetName || '').trim();
  const newSheetName = String(target.newSheetName || '').trim() || 'Imported data';
  if (newSheetName.length > 100 || sheetName.length > 100) throw userError_('Sheet names can be at most 100 characters long.');
  if (dataOpsIsInternalSheet_(sheetName) || dataOpsIsInternalSheet_(newSheetName)) {
    throw userError_('Sheets whose names start with two underscores are kept by DataWrangler for undo. Choose another sheet.');
  }
  const mode = WRITE_MODES_.indexOf(target.mode) >= 0 ? target.mode : 'replace';
  const settings = {
    target: {
      sheetName: sheetName,
      newSheetName: newSheetName,
      mode: mode,
      startRow: 1,
      startCol: 1
    },
    incremental: { enabled: false, keyColumn: '' },
    onValueError: ERROR_POLICIES_.indexOf(config.onValueError) >= 0 ? config.onValueError : 'use_original',
    includeHeaders: config.includeHeaders !== false,
    formatHeaders: config.formatHeaders !== false,
    autoResize: config.autoResize === true
  };
  if (mode === 'cell') {
    settings.target.startRow = positiveInteger_(target.startRow, 'Start row', 10000000);
    settings.target.startCol = positiveInteger_(target.startCol, 'Start column', 18278);
  }
  // Incremental import: append only the rows whose key is not already in the destination, so
  // running the same import twice does not duplicate anything. It always adds below the data.
  const incremental = config.incremental && typeof config.incremental === 'object' ? config.incremental : {};
  if (incremental.enabled === true) {
    const keyColumn = String(incremental.keyColumn === undefined || incremental.keyColumn === null ? '' : incremental.keyColumn).trim();
    if (!keyColumn) throw userError_('Choose the key column that identifies a row before running an incremental import.');
    settings.incremental = { enabled: true, keyColumn: truncate_(keyColumn, 200) };
    settings.target.mode = 'append';
  }
  return settings;
}

function positiveInteger_(value, label, max) {
  const number = Number(value);
  if (!Number.isInteger(number) || number < 1 || number > max) throw userError_(label + ' must be a whole number from 1 to ' + max + '.');
  return number;
}

/** The optional "save as job" request; jobs are only saved for URL imports. */
function normalizeJobRequest_(config, sourceOptions) {
  const request = config.saveJob;
  if (!request || !String(request.name || '').trim()) return null;
  if (sourceOptions.source !== 'url') {
    throw userError_('Jobs can only be saved for imports from a URL, so they can fetch fresh data when they run again. Remove the job name to import this data.');
  }
  const name = String(request.name).trim();
  if (name.length > 100) throw userError_('Job names can be at most 100 characters long.');
  return { name: name, description: truncate_(String(request.description || '').trim(), 300) };
}

/** Column mappings from the page, validated. Excluded columns are dropped. */
function normalizeMappings_(input) {
  if (!Array.isArray(input)) throw userError_('Choose at least one column to import.');
  const mappings = input.filter(mapping => mapping && mapping.include !== false).map(mapping => {
    const sourceIndex = Number(mapping.sourceIndex);
    if (!Number.isInteger(sourceIndex) || sourceIndex < -1) throw userError_('A column mapping is invalid. Analyze the data again.');
    const sourceName = String(mapping.sourceName === undefined || mapping.sourceName === null ? '' : mapping.sourceName);
    const targetName = String(mapping.targetName === undefined || mapping.targetName === null ? '' : mapping.targetName).trim() ||
      sourceName.trim() || (sourceIndex >= 0 ? 'Column ' + columnLetter_(sourceIndex + 1) : 'New column');
    return {
      sourceIndex: sourceIndex,
      sourceName: sourceName,
      targetName: truncate_(targetName, 1000),
      dataType: DATA_TYPES_.indexOf(mapping.dataType) >= 0 ? mapping.dataType : 'text',
      required: mapping.required === true,
      defaultValue: mapping.defaultValue === undefined || mapping.defaultValue === null ? '' : String(mapping.defaultValue),
      trim: mapping.trim === true,
      textCase: ['lower', 'upper'].indexOf(mapping.textCase) >= 0 ? mapping.textCase : 'none',
      findText: mapping.findText ? String(mapping.findText) : '',
      replaceText: mapping.replaceText ? String(mapping.replaceText) : '',
      dateOrder: mapping.dateOrder === 'dmy' ? 'dmy' : 'mdy',
      dateFormat: DATE_FORMATS_.indexOf(mapping.dateFormat) >= 0 ? mapping.dateFormat : 'yyyy-mm-dd'
    };
  });
  if (!mappings.length) throw userError_('Choose at least one column to import.');
  return mappings;
}

/**
 * Finds each mapped column in the data, by name first (so saved jobs keep working when the
 * source adds or reorders columns), then by position. Returns warnings for missing columns.
 */
function resolveColumns_(mappings, table) {
  const warnings = [];
  mappings.forEach(mapping => {
    mapping.fixed = mapping.sourceIndex < 0;
    mapping.columnIndex = -1;
    if (mapping.fixed) return;
    if (table.headers[mapping.sourceIndex] === mapping.sourceName) {
      mapping.columnIndex = mapping.sourceIndex;
    } else if (mapping.sourceName && table.headers.indexOf(mapping.sourceName) >= 0) {
      mapping.columnIndex = table.headers.indexOf(mapping.sourceName);
    } else if (!mapping.sourceName && mapping.sourceIndex < table.headers.length) {
      mapping.columnIndex = mapping.sourceIndex;
    }
    if (mapping.columnIndex < 0) {
      warnings.push('Column "' + (mapping.sourceName || mapping.targetName) + '" was not found in the data, so "' + mapping.targetName + '" is empty.');
    }
  });
  return warnings;
}

/** Mappings for a quick import: every column with its detected type. */
function autoMappings_(table, decimalSeparator) {
  const defaultOrder = defaultDateOrder_();
  return table.headers.map((name, index) => {
    const column = analyzeColumn_(table, index, decimalSeparator, defaultOrder);
    return {
      sourceIndex: index,
      sourceName: name,
      targetName: name,
      dataType: column.dataType,
      include: true,
      trim: column.dataType === 'text',
      dateOrder: column.dateOrder,
      dateFormat: 'yyyy-mm-dd'
    };
  });
}

/** Converts every data row. Returns the rows to write, the errors and the number of skipped rows. */
function convertRows_(table, mappings, policy, context) {
  const rows = [];
  const errors = [];
  let errorCount = 0;
  let skippedRows = 0;
  const label = table.format === 'json' ? 'Record ' : 'Row ';
  table.rows.forEach((row, index) => {
    const output = new Array(mappings.length);
    let skip = false;
    for (let i = 0; i < mappings.length; i++) {
      const mapping = mappings[i];
      const raw = mapping.columnIndex >= 0 ? row[mapping.columnIndex] : '';
      try {
        output[i] = convertValue_(raw, mapping, context);
      } catch (error) {
        if (!error.conversion) throw error;
        errorCount++;
        if (errors.length < MAX_REPORTED_ERRORS_) {
          errors.push(label + table.rowNumbers[index] + ', ' + mapping.targetName + ': ' + error.message);
        }
        if (policy === 'skip_row') {
          skip = true;
          break;
        }
        output[i] = policy === 'use_default' ? fallbackDefault_(mapping, context) : fallbackOriginal_(raw);
      }
    }
    if (skip) {
      skippedRows++;
    } else {
      rows.push(output);
    }
  });
  return { rows: rows, errors: errors, errorCount: errorCount, skippedRows: skippedRows };
}

/**
 * Writes the rows (and header) to the destination sheet in one batch. For an import the user
 * starts, an existing sheet that would be cleared is confirmed first, and an undo point is stored
 * before anything changes: a new sheet is deleted again, appended rows are removed again, and
 * replaced or overwritten cells are written back. Scheduled runs have no window to ask in and
 * store no undo point (the user chose that mode when scheduling the job).
 */
function writeToSheet_(rows, mappings, settings, options) {
  const ss = SpreadsheetApp.getActive();
  const target = settings.target;
  const keepUndo = options.interactive === true;
  let sheet = target.sheetName ? ss.getSheetByName(target.sheetName) : null;
  let created = false;
  if (!sheet) {
    sheet = ss.insertSheet(uniqueSheetName_(ss, target.sheetName || target.newSheetName));
    created = true;
  }

  const width = mappings.length;
  let startRow = 1;
  let startCol = 1;
  let writeHeader = settings.includeHeaders;
  if (!created) {
    if (target.mode === 'append') {
      const lastRow = sheet.getLastRow();
      startRow = lastRow + 1;
      if (lastRow > 0) writeHeader = false;
    } else if (target.mode === 'cell') {
      startRow = target.startRow;
      startCol = target.startCol;
    }
  }
  const values = (writeHeader ? [mappings.map(mapping => mapping.targetName)] : []).concat(rows).map(row => row.map(cellValue_));

  // The undo point is stored before anything is changed.
  let snapshot = null;
  if (keepUndo) {
    let block = null;
    if (created) {
      block = { kind: 'createdSheet', sheetName: sheet.getName() };
    } else if (target.mode === 'replace') {
      const existingRows = sheet.getLastRow();
      const existingColumns = sheet.getLastColumn();
      if (existingRows > 0 && existingColumns > 0) {
        const confirmation = dataOpsConfirmDestructive_(
          'Replace sheet contents',
          'This import clears the sheet before writing ' + plural_(values.length, 'row') + ':',
          [{ name: sheet.getName(), rows: existingRows }]
        );
        if (!confirmation.proceed) {
          const cancelled = userError_(confirmation.message);
          cancelled.cancelled = true;
          throw cancelled;
        }
        const everything = sheet.getRange(1, 1, existingRows, existingColumns);
        block = { kind: 'grid', sheetName: sheet.getName(), row: 1, column: 1, values: dataOpsSnapshotGrid_(everything.getValues(), everything.getFormulas()) };
      }
    } else if (target.mode === 'append') {
      if (startRow > 1) block = { kind: 'insertedRows', sheetName: sheet.getName(), at: startRow, count: values.length };
    } else {
      // Overwriting a block of an existing sheet: store what is there now.
      const lastRow = Math.max(sheet.getLastRow(), 0);
      const lastColumn = Math.max(sheet.getLastColumn(), 0);
      const rowsBelow = Math.min(values.length, lastRow - startRow + 1);
      const columnsAcross = Math.min(width, lastColumn - startCol + 1);
      if (rowsBelow > 0 && columnsAcross > 0) {
        const current = sheet.getRange(startRow, startCol, rowsBelow, columnsAcross);
        block = { kind: 'values', sheetName: sheet.getName(), row: startRow, column: startCol, values: dataOpsSnapshotGrid_(current.getValues(), current.getFormulas()) };
      }
    }
    if (block) snapshot = dataOpsSaveSnapshot_('Import into "' + sheet.getName() + '"', [block]);
  }

  if (!created && target.mode === 'replace') sheet.clear();

  ensureSheetSize_(sheet, startRow + values.length - 1, startCol + width - 1);
  const range = sheet.getRange(startRow, startCol, values.length, width);
  range.setValues(values);

  const firstDataRow = startRow + (writeHeader ? 1 : 0);
  mappings.forEach((mapping, i) => {
    if (mapping.dataType === 'date') sheet.getRange(firstDataRow, startCol + i, rows.length, 1).setNumberFormat(mapping.dateFormat);
  });
  if (writeHeader && settings.formatHeaders) {
    sheet.getRange(startRow, startCol, 1, width)
      .setFontWeight('bold')
      .setBackground('#4285f4')
      .setFontColor('#ffffff');
    if (startRow === 1 && (created || target.mode === 'replace')) sheet.setFrozenRows(1);
  }
  if (settings.autoResize) sheet.autoResizeColumns(startCol, width);
  if (options.interactive && !created) sheet.activate();

  return {
    sheetName: sheet.getName(),
    range: range.getA1Notation(),
    headerWritten: writeHeader,
    created: created,
    undoId: snapshot && snapshot.saved ? snapshot.id : '',
    undoAvailable: !!(snapshot && snapshot.saved),
    undoUnavailableReason: snapshot && !snapshot.saved ? snapshot.reason : ''
  };
}

/** Grows the sheet so the range fits (getRange beyond the last row or column fails). */
function ensureSheetSize_(sheet, lastRow, lastCol) {
  const maxRows = sheet.getMaxRows();
  if (lastRow > maxRows) sheet.insertRowsAfter(maxRows, lastRow - maxRows);
  const maxCols = sheet.getMaxColumns();
  if (lastCol > maxCols) sheet.insertColumnsAfter(maxCols, lastCol - maxCols);
}

function uniqueSheetName_(ss, wanted) {
  const base = truncate_(String(wanted || 'Imported data').trim() || 'Imported data', 90);
  let name = base;
  let counter = 2;
  while (ss.getSheetByName(name)) {
    name = base + ' (' + counter + ')';
    counter++;
  }
  return name;
}

/**
 * Text is written so Google Sheets keeps it exactly as it is: a leading apostrophe stops "02134"
 * becoming a number, "TRUE" a checkbox value or "=..." a formula. Plain words are left alone.
 */
function cellValue_(value) {
  if (typeof value !== 'string' || value === '') return value;
  const text = value.length > MAX_CELL_CHARACTERS_ ? value.slice(0, MAX_CELL_CHARACTERS_) : value;
  const plainWords = /^[A-Za-zÀ-￿][^0-9]*$/.test(text) && !/^(true|false)$/i.test(text);
  return plainWords ? text : "'" + text;
}

// ---------------------------------------------------------------------------
// Reading CSV and JSON
// ---------------------------------------------------------------------------

/**
 * Loads the data and returns { format, headers, rows, rowNumbers, hasHeaders, delimiter, jsonStructure }.
 * Rows are padded to the header width; blank lines are ignored.
 */
function loadSourceTable_(config, options) {
  let content;
  if (options.source === 'url') {
    content = fetchUrl_(options.url, options.requestHeaders);
  } else {
    content = config.rawData === undefined || config.rawData === null ? '' : String(config.rawData);
  }
  content = content.replace(/^﻿/, '');
  if (!content.trim()) {
    throw userError_(options.source === 'url' ? 'The URL returned no data.' :
      options.source === 'file' ? 'The file is empty. Choose another file.' : 'Paste your data (CSV or JSON) first.');
  }
  const format = options.dataType === 'auto' ? detectFormat_(content) : options.dataType;
  const table = format === 'json' ? parseJsonTable_(content) : parseCsvTable_(content, options);
  table.format = format;
  if (!table.rows.length) throw userError_('Only a header row was found. There are no data rows to import.');
  return table;
}

function fetchUrl_(url, requestHeaders) {
  let response;
  try {
    response = UrlFetchApp.fetch(url, {
      method: 'get',
      headers: requestHeaders || {},
      muteHttpExceptions: true,
      followRedirects: true
    });
  } catch (error) {
    throw userError_('Could not fetch the URL: ' + errorMessage_(error));
  }
  const code = response.getResponseCode();
  if (code < 200 || code >= 300) {
    const body = truncate_(response.getContentText().replace(/<[^>]*>/g, ' ').replace(/\s+/g, ' ').trim(), 200);
    throw userError_('The URL returned HTTP ' + code + (body ? ': ' + body : '.'));
  }
  return response.getContentText();
}

function detectFormat_(content) {
  const text = content.trim();
  if (text.charAt(0) === '[' || text.charAt(0) === '{') {
    try {
      JSON.parse(text);
      return 'json';
    } catch (error) {
      // not JSON: read it as CSV
    }
  }
  return 'csv';
}

function parseCsvTable_(content, options) {
  const delimiter = options.delimiter === 'auto' ? detectDelimiter_(content) : options.delimiter;
  let records;
  try {
    records = Utilities.parseCsv(content, delimiter);
  } catch (error) {
    throw userError_('The data could not be read as CSV (' + errorMessage_(error) + '). Check the delimiter and the quotes.');
  }
  const rows = [];
  const rowNumbers = [];
  records.forEach((record, index) => {
    if (record.some(cell => String(cell).trim() !== '')) {
      rows.push(record);
      rowNumbers.push(index + 1);
    }
  });
  if (!rows.length) throw userError_('No data found.');
  const width = rows.reduce((max, row) => Math.max(max, row.length), 0);
  let headers = [];
  if (options.hasHeaders) {
    headers = rows.shift();
    rowNumbers.shift();
  }
  return {
    headers: normalizeHeaders_(headers, width),
    rows: rows.map(row => padRow_(row, width)),
    rowNumbers: rowNumbers,
    hasHeaders: options.hasHeaders,
    delimiter: delimiter
  };
}

/** Picks the delimiter that splits the first lines into the same number of columns. */
function detectDelimiter_(content) {
  const lines = content.split(/\r\n|\n|\r/).filter(line => line.trim() !== '').slice(0, 20);
  let best = ',';
  let bestScore = 0;
  [',', '\t', ';', '|'].forEach(candidate => {
    const counts = lines.map(line => countOutsideQuotes_(line, candidate));
    if (!counts.length || !counts[0]) return;
    const consistent = counts.filter(count => count === counts[0]).length / counts.length;
    const score = consistent * 100 + Math.min(counts[0], 50);
    if (score > bestScore) {
      best = candidate;
      bestScore = score;
    }
  });
  return best;
}

function countOutsideQuotes_(line, character) {
  let count = 0;
  let quoted = false;
  for (let i = 0; i < line.length; i++) {
    const c = line.charAt(i);
    if (c === '"') quoted = !quoted;
    else if (c === character && !quoted) count++;
  }
  return count;
}

function parseJsonTable_(content) {
  let data;
  try {
    data = JSON.parse(content);
  } catch (error) {
    throw userError_('The data is not valid JSON (' + errorMessage_(error) + ').');
  }
  const extracted = extractJsonRecords_(data);
  const records = extracted.records;
  if (!records.length) throw userError_('No records found in the JSON data.');

  if (records.every(record => Array.isArray(record))) {
    // A table: [["name", "age"], ["Ann", 31], ...]
    const width = records.reduce((max, record) => Math.max(max, record.length), 0);
    const first = records[0];
    const hasHeaderRow = records.length > 1 && first.length > 0 && first.every(cell => typeof cell === 'string');
    const body = hasHeaderRow ? records.slice(1) : records;
    return {
      headers: normalizeHeaders_(hasHeaderRow ? first : [], width),
      rows: body.map(record => padRow_(record.map(jsonCell_), width)),
      rowNumbers: body.map((record, index) => index + 1),
      hasHeaders: hasHeaderRow,
      jsonStructure: extracted.structure
    };
  }

  const headers = [];
  const seen = {};
  const flatRecords = records.map(record => {
    const flat = flattenRecord_(record);
    Object.keys(flat).forEach(key => {
      if (!Object.prototype.hasOwnProperty.call(seen, key)) {
        seen[key] = true;
        headers.push(key);
      }
    });
    return flat;
  });
  if (!headers.length) throw userError_('The JSON records have no fields to import.');
  return {
    headers: headers,
    rows: flatRecords.map(flat => headers.map(key => (Object.prototype.hasOwnProperty.call(flat, key) ? flat[key] : ''))),
    rowNumbers: flatRecords.map((flat, index) => index + 1),
    hasHeaders: true,
    jsonStructure: extracted.structure
  };
}

/** Finds the list of records: an array, or an array inside data/items/results/records/rows. */
function extractJsonRecords_(data) {
  if (Array.isArray(data)) return { records: data, structure: 'array' };
  if (data && typeof data === 'object') {
    const wrappers = ['data', 'items', 'results', 'records', 'rows'];
    for (let i = 0; i < wrappers.length; i++) {
      if (Array.isArray(data[wrappers[i]])) return { records: data[wrappers[i]], structure: wrappers[i] };
    }
    return { records: [data], structure: 'object' };
  }
  throw userError_('The JSON must be a list of records or an object.');
}

/** Nested objects become columns such as address.city; lists become text. */
function flattenRecord_(record) {
  const flat = {};
  if (record === null || typeof record !== 'object') {
    flat.value = jsonCell_(record);
    return flat;
  }
  const visit = (value, prefix, depth) => {
    Object.keys(value).forEach(key => {
      const path = prefix ? prefix + '.' + key : key;
      const item = value[key];
      if (item && typeof item === 'object' && !Array.isArray(item) && depth < 5 && Object.keys(item).length) {
        visit(item, path, depth + 1);
      } else {
        flat[path] = jsonCell_(item);
      }
    });
  };
  visit(record, '', 0);
  return flat;
}

function jsonCell_(value) {
  if (value === null || value === undefined) return '';
  if (typeof value === 'string' || typeof value === 'number' || typeof value === 'boolean') return value;
  if (Array.isArray(value) && value.every(item => item === null || typeof item !== 'object')) {
    return value.map(item => (item === null ? '' : String(item))).join(', ');
  }
  return JSON.stringify(value);
}

function normalizeHeaders_(headers, width) {
  const result = [];
  for (let i = 0; i < width; i++) {
    const value = i < headers.length && headers[i] !== null && headers[i] !== undefined ? String(headers[i]).trim() : '';
    result.push(value || 'Column ' + columnLetter_(i + 1));
  }
  return result;
}

function padRow_(row, width) {
  const result = row.slice(0, width);
  while (result.length < width) result.push('');
  return result;
}

// ---------------------------------------------------------------------------
// Type detection
// ---------------------------------------------------------------------------

/** Detects a column's type from up to 1,000 rows and lists values that do not fit it. */
function analyzeColumn_(table, index, decimalSeparator, defaultOrder) {
  const limit = Math.min(table.rows.length, ANALYSIS_SAMPLE_ROWS_);
  const values = [];
  let emptyCount = 0;
  for (let r = 0; r < limit; r++) {
    const value = table.rows[r][index];
    if (isBlank_(value)) emptyCount++;
    else values.push(value);
  }
  const dateOrder = detectDateOrder_(values, defaultOrder);
  const types = values.map(value => valueType_(value, decimalSeparator, dateOrder));
  const counts = {};
  types.forEach(type => {
    if (type) counts[type] = (counts[type] || 0) + 1;
  });
  let dataType = 'text';
  ['number', 'date', 'boolean', 'email', 'url'].some(type => {
    if (values.length && (counts[type] || 0) / values.length > 0.7) {
      dataType = type;
      return true;
    }
    return false;
  });
  // Values such as 02134 mean the column holds codes (ZIP codes, IDs): keep it as text so the zeros stay.
  if (dataType === 'number' && values.some(value => typeof value === 'string' && /^[+-]?0\d+$/.test(value.trim()))) {
    dataType = 'text';
  }

  const issues = [];
  if (dataType !== 'text') {
    const misfits = values.filter((value, i) => types[i] !== dataType);
    if (misfits.length) {
      issues.push(plural_(misfits.length, 'value') + ' ' + (misfits.length === 1 ? 'does' : 'do') + ' not look like ' + typeLabel_(dataType) +
        ', for example ' + describeValue_(misfits[0]) + '.');
    }
  }
  const unique = {};
  const samples = [];
  values.forEach(value => {
    const text = String(value);
    if (!Object.prototype.hasOwnProperty.call(unique, text)) {
      unique[text] = true;
      if (samples.length < 3) samples.push(truncate_(text, 40));
    }
  });
  return {
    index: index,
    name: table.headers[index],
    dataType: dataType,
    dateOrder: dateOrder,
    emptyCount: emptyCount,
    nullable: emptyCount > 0,
    uniqueValues: Object.keys(unique).length,
    sampleValues: samples,
    issues: issues,
    sampled: limit < table.rows.length
  };
}

function valueType_(value, decimalSeparator, dateOrder) {
  if (typeof value === 'boolean') return 'boolean';
  if (typeof value === 'number') return 'number';
  const text = String(value).trim();
  if (/^[+-]?0\d+$/.test(text)) return null; // leading zeros (IDs, ZIP codes) stay text
  if (parseNumber_(text, decimalSeparator) !== null) return 'number';
  if (parseDateText_(text, dateOrder, 'UTC') !== null) return 'date';
  if (BOOLEAN_DETECT_WORDS_.indexOf(text.toLowerCase()) >= 0) return 'boolean';
  if (EMAIL_PATTERN_.test(text)) return 'email';
  if (URL_PATTERN_.test(text)) return 'url';
  return null;
}

/** Day/month order for numeric dates such as 05/06/2024: from the data when it is clear, else the spreadsheet locale. */
function detectDateOrder_(values, defaultOrder) {
  let dayFirst = false;
  let monthFirst = false;
  values.forEach(value => {
    const match = /^(\d{1,2})[\/.-](\d{1,2})[\/.-]\d{2,4}\b/.exec(String(value).trim());
    if (!match) return;
    if (Number(match[1]) > 12) dayFirst = true;
    if (Number(match[2]) > 12) monthFirst = true;
  });
  if (dayFirst && !monthFirst) return 'dmy';
  if (monthFirst && !dayFirst) return 'mdy';
  return defaultOrder;
}

function defaultDateOrder_() {
  const locale = String(SpreadsheetApp.getActive().getSpreadsheetLocale() || '');
  return /^(en_US|es_US|en_PH|fil)/.test(locale) ? 'mdy' : 'dmy';
}

function typeLabel_(type) {
  return { number: 'numbers', date: 'dates', boolean: 'yes/no values', email: 'email addresses', url: 'URLs' }[type] || type;
}

// ---------------------------------------------------------------------------
// Value conversion
// ---------------------------------------------------------------------------

/** Converts one value for its column. Throws a conversion error when it does not fit the type. */
function convertValue_(raw, mapping, context) {
  const value = applyTextOptions_(mapping.fixed ? mapping.defaultValue : raw, mapping);
  if (isBlank_(value)) {
    if (mapping.required) throw conversionError_('a value is required but the cell is empty');
    if (mapping.fixed || isBlank_(mapping.defaultValue)) return '';
    return convertTyped_(applyTextOptions_(mapping.defaultValue, mapping), mapping, context, true);
  }
  return convertTyped_(value, mapping, context, false);
}

function convertTyped_(value, mapping, context, isDefault) {
  const shown = (isDefault ? 'the default value ' : '') + describeValue_(value);
  switch (mapping.dataType) {
    case 'number': {
      const number = parseNumber_(value, context.decimalSeparator);
      if (number === null) throw conversionError_(shown + ' is not a number');
      return number;
    }
    case 'integer': {
      const number = parseNumber_(value, context.decimalSeparator);
      if (number === null || !Number.isInteger(number)) throw conversionError_(shown + ' is not a whole number');
      return number;
    }
    case 'date': {
      const date = parseDateText_(value, mapping.dateOrder, context.timeZone, context.dateCache);
      if (!date) throw conversionError_(shown + ' is not a recognized date');
      return date;
    }
    case 'boolean': {
      const flag = parseBoolean_(value);
      if (flag === null) throw conversionError_(shown + ' is not a yes/no value');
      return flag;
    }
    case 'email': {
      const text = String(value);
      if (!EMAIL_PATTERN_.test(text)) throw conversionError_(shown + ' is not a valid email address');
      return text;
    }
    case 'url': {
      const text = String(value);
      if (!URL_PATTERN_.test(text)) throw conversionError_(shown + ' is not a valid URL (http:// or https://)');
      return text;
    }
    default: {
      const text = String(value);
      if (text.length > MAX_CELL_CHARACTERS_) throw conversionError_('is longer than 50,000 characters, the most a cell can hold');
      return text;
    }
  }
}

function applyTextOptions_(value, mapping) {
  if (typeof value !== 'string') return value;
  let text = value;
  if (mapping.findText) text = text.split(mapping.findText).join(mapping.replaceText);
  if (mapping.trim || mapping.dataType !== 'text') text = text.trim();
  if (mapping.textCase === 'lower') text = text.toLowerCase();
  else if (mapping.textCase === 'upper') text = text.toUpperCase();
  return text;
}

function fallbackDefault_(mapping, context) {
  if (isBlank_(mapping.defaultValue)) return '';
  try {
    return convertTyped_(applyTextOptions_(mapping.defaultValue, mapping), mapping, context, true);
  } catch (error) {
    return '';
  }
}

function fallbackOriginal_(raw) {
  if (raw === null || raw === undefined) return '';
  return typeof raw === 'string' ? raw : raw;
}

/**
 * Parses numbers strictly: 1234.5, -12, 1,234.50, $1,234.50, (45.00), 12.5%, 1.5e3.
 * With decimalSeparator ',' it reads 1.234,50 and 12,5. Returns null for anything else
 * (parseFloat would read "1,234" as 1 and "12abc" as 12).
 */
function parseNumber_(value, decimalSeparator) {
  if (typeof value === 'number') return isFinite(value) ? value : null;
  if (typeof value !== 'string') return null;
  let text = value.replace(/[  ]/g, ' ').trim();
  if (!text) return null;
  let negative = false;
  if (/^\(.*\)$/.test(text)) {
    negative = true;
    text = text.slice(1, -1).trim();
  }
  let percent = false;
  if (/%$/.test(text)) {
    percent = true;
    text = text.slice(0, -1).trim();
  }
  if (/^[+-]/.test(text)) {
    if (text.charAt(0) === '-') negative = !negative;
    text = text.slice(1).trim();
  }
  text = text.replace(/^[$€£¥₹₦]\s*/, '').replace(/\s*[$€£¥₹₦]$/, '');
  if (/^-/.test(text)) {
    negative = !negative;
    text = text.slice(1);
  }
  let normalized;
  if (decimalSeparator === ',') {
    if (!/^(\d{1,3}([. ]\d{3})+|\d+)(,\d+)?$/.test(text) && !/^,\d+$/.test(text)) return null;
    normalized = text.replace(/[. ]/g, '').replace(',', '.');
  } else if (/^\d+(\.\d+)?e[+-]?\d+$/i.test(text)) {
    normalized = text;
  } else if (/^(\d{1,3}(,\d{3})+|\d+)(\.\d+)?$/.test(text) || /^\.\d+$/.test(text)) {
    normalized = text.replace(/,/g, '');
  } else {
    return null;
  }
  let number = Number(normalized);
  if (!isFinite(number)) return null;
  if (negative) number = -number;
  if (percent) number = number / 100;
  return number;
}

function parseBoolean_(value) {
  if (typeof value === 'boolean') return value;
  if (typeof value === 'number') return value === 1 ? true : value === 0 ? false : null;
  const text = String(value).trim().toLowerCase();
  if (TRUE_WORDS_.indexOf(text) >= 0) return true;
  if (FALSE_WORDS_.indexOf(text) >= 0) return false;
  return null;
}

/**
 * Parses date text. Dates and times without a time zone are read in the spreadsheet's time zone.
 * Accepts ISO dates and date-times (2024-06-15, 2024-06-15 14:30, 2024-06-15T14:30:00Z),
 * 2024/06/15, numeric dates in the column's day/month order (06/15/2024 or 15/06/2024, also with
 * - or .), and month names (June 15, 2024; 15 Jun 2024; 15-Jun-24). Returns null otherwise.
 */
function parseDateText_(value, order, timeZone, cache) {
  const text = String(value).trim();
  const time = '(?:[T ]+(\\d{1,2}):(\\d{2})(?::(\\d{2})(?:\\.\\d+)?)?\\s*([AaPp][Mm])?)?';
  let match = new RegExp('^(\\d{4})-(\\d{1,2})-(\\d{1,2})' + time + '\\s*(Z|[+-]\\d{2}:?\\d{2})?$', 'i').exec(text);
  if (match) return buildDate_(Number(match[1]), Number(match[2]), Number(match[3]), match, 4, match[8], timeZone, cache);
  match = new RegExp('^(\\d{4})[/.](\\d{1,2})[/.](\\d{1,2})' + time + '$').exec(text);
  if (match) return buildDate_(Number(match[1]), Number(match[2]), Number(match[3]), match, 4, null, timeZone, cache);
  match = new RegExp('^(\\d{1,2})[/.-](\\d{1,2})[/.-](\\d{4}|\\d{2})' + time + '$').exec(text);
  if (match) {
    const first = Number(match[1]);
    const second = Number(match[2]);
    const month = order === 'dmy' ? second : first;
    const day = order === 'dmy' ? first : second;
    return buildDate_(fullYear_(match[3]), month, day, match, 4, null, timeZone, cache);
  }
  const clock = '(?:,?\\s+(\\d{1,2}):(\\d{2})(?::(\\d{2}))?\\s*([AaPp][Mm])?)?';
  match = new RegExp('^([A-Za-z]{3,9})\\.?\\s+(\\d{1,2})(?:st|nd|rd|th)?,?\\s+(\\d{4})' + clock + '$').exec(text);
  if (match) return buildDate_(Number(match[3]), monthNumber_(match[1]), Number(match[2]), match, 4, null, timeZone, cache);
  match = new RegExp('^(\\d{1,2})(?:st|nd|rd|th)?[\\s-]+([A-Za-z]{3,9})\\.?[\\s-]+(\\d{4}|\\d{2})' + clock + '$').exec(text);
  if (match) return buildDate_(fullYear_(match[3]), monthNumber_(match[2]), Number(match[1]), match, 4, null, timeZone, cache);
  return null;
}

/** Builds the Date after validating every part; match[at..at+3] hold hour, minute, second, am/pm. */
function buildDate_(year, month, day, match, at, zone, timeZone, cache) {
  const ampm = match[at + 3];
  let hour = match[at] === undefined ? 0 : Number(match[at]);
  const minute = match[at + 1] === undefined ? 0 : Number(match[at + 1]);
  const second = match[at + 2] === undefined ? 0 : Number(match[at + 2]);
  if (!month || month < 1 || month > 12 || day < 1 || day > daysInMonth_(year, month)) return null;
  if (ampm) {
    if (hour < 1 || hour > 12) return null;
    hour = (hour % 12) + (ampm.toLowerCase() === 'pm' ? 12 : 0);
  }
  if (hour > 23 || minute > 59 || second > 59) return null;
  if (zone) {
    let offsetMinutes = 0;
    if (zone.toUpperCase() !== 'Z') {
      const parts = /^([+-])(\d{2}):?(\d{2})$/.exec(zone);
      offsetMinutes = (parts[1] === '-' ? -1 : 1) * (Number(parts[2]) * 60 + Number(parts[3]));
    }
    return new Date(Date.UTC(year, month - 1, day, hour, minute, second) - offsetMinutes * 60000);
  }
  return zonedDate_(year, month, day, hour, minute, second, timeZone, cache);
}

/** The Date for a wall-clock time in a time zone. */
function zonedDate_(year, month, day, hour, minute, second, timeZone, cache) {
  const utc = Date.UTC(year, month - 1, day, hour, minute, second);
  if (timeZone === 'UTC' || timeZone === 'Etc/UTC') return new Date(utc);
  const key = year + '-' + month + '-' + day + '-' + hour;
  if (cache && Object.prototype.hasOwnProperty.call(cache, key)) return new Date(utc + cache[key]);
  const text = year + '-' + pad2_(month) + '-' + pad2_(day) + ' ' + pad2_(hour) + ':' + pad2_(minute) + ':' + pad2_(second);
  const date = Utilities.parseDate(text, timeZone, 'yyyy-MM-dd HH:mm:ss');
  if (cache) cache[key] = date.getTime() - utc;
  return date;
}

function monthNumber_(name) {
  const lower = String(name).toLowerCase();
  if (lower === 'sept') return 9;
  for (let i = 0; i < MONTH_NAMES_.length; i++) {
    if (lower.length >= 3 && MONTH_NAMES_[i].indexOf(lower) === 0) return i + 1;
  }
  return 0;
}

function fullYear_(text) {
  const year = Number(text);
  if (text.length === 4) return year;
  return year < 70 ? 2000 + year : 1900 + year;
}

function daysInMonth_(year, month) {
  return new Date(Date.UTC(year, month, 0)).getUTCDate();
}

// ---------------------------------------------------------------------------
// Saved jobs and scheduling
// ---------------------------------------------------------------------------

function buildJob_(request, sourceOptions, table, mappings, settings) {
  const now = new Date().toISOString();
  return {
    id: Utilities.getUuid(),
    name: request.name,
    description: request.description,
    created: now,
    lastModified: now,
    source: 'url',
    url: sourceOptions.url,
    headers: sourceOptions.requestHeaders,
    dataType: table.format,
    delimiter: table.delimiter ? delimiterKey_(table.delimiter) : 'auto',
    hasHeaders: sourceOptions.hasHeaders,
    decimalSeparator: sourceOptions.decimalSeparator,
    columnMappings: mappings.map(storedMapping_),
    onValueError: settings.onValueError,
    includeHeaders: settings.includeHeaders,
    formatHeaders: settings.formatHeaders,
    autoResize: settings.autoResize,
    incremental: settings.incremental.enabled ? settings.incremental : null,
    target: {
      sheetName: settings.target.sheetName,
      // An import into a new sheet refreshes that sheet on every run (an incremental one adds to it).
      mode: settings.incremental.enabled ? 'append' : (settings.target.sheetName ? settings.target.mode : 'replace'),
      startRow: settings.target.startRow,
      startCol: settings.target.startCol
    },
    schedule: null,
    lastRun: null,
    lastStatus: null,
    lastMessage: ''
  };
}

/** Only the options that differ from the defaults are stored, to keep jobs small. */
function storedMapping_(mapping) {
  const stored = {
    sourceIndex: mapping.sourceIndex,
    sourceName: mapping.sourceName,
    targetName: mapping.targetName,
    dataType: mapping.dataType
  };
  if (mapping.required) stored.required = true;
  if (mapping.defaultValue !== '') stored.defaultValue = mapping.defaultValue;
  if (mapping.trim) stored.trim = true;
  if (mapping.textCase !== 'none') stored.textCase = mapping.textCase;
  if (mapping.findText) {
    stored.findText = mapping.findText;
    stored.replaceText = mapping.replaceText;
  }
  if (mapping.dataType === 'date') {
    stored.dateOrder = mapping.dateOrder;
    stored.dateFormat = mapping.dateFormat;
  }
  return stored;
}

function jobToConfig_(job) {
  return {
    source: 'url',
    url: job.url,
    headers: job.headers || {},
    dataType: job.dataType,
    delimiter: job.delimiter,
    hasHeaders: job.hasHeaders !== false,
    decimalSeparator: job.decimalSeparator,
    columnMappings: job.columnMappings,
    onValueError: job.onValueError,
    includeHeaders: job.includeHeaders,
    formatHeaders: job.formatHeaders,
    autoResize: job.autoResize,
    incremental: job.incremental || null,
    target: {
      sheetName: job.target.sheetName,
      newSheetName: job.target.sheetName,
      mode: job.target.mode,
      startRow: job.target.startRow,
      startCol: job.target.startCol
    },
    jobId: job.id,
    jobName: job.name
  };
}

function listJobs_() {
  const properties = PropertiesService.getDocumentProperties().getProperties();
  return Object.keys(properties)
    .filter(key => key.indexOf(JOB_PREFIX_) === 0)
    .map(key => parseJson_(properties[key]))
    .filter(job => job && job.id && job.name)
    .sort((a, b) => a.name.toLowerCase() < b.name.toLowerCase() ? -1 : a.name.toLowerCase() > b.name.toLowerCase() ? 1 : 0);
}

function readJob_(jobId) {
  if (!jobId || typeof jobId !== 'string') return null;
  const job = parseJson_(PropertiesService.getDocumentProperties().getProperty(JOB_PREFIX_ + jobId));
  return job && job.id ? job : null;
}

function writeJob_(job) {
  checkStoredSize_(job, 'This job is too large to be saved.');
  PropertiesService.getDocumentProperties().setProperty(JOB_PREFIX_ + job.id, JSON.stringify(job));
}

function checkStoredSize_(value, message) {
  if (utf8Length_(JSON.stringify(value)) > MAX_STORED_BYTES_) throw userError_(message);
}

/** Stores the outcome of a job run (re-read first so a schedule changed meanwhile is kept). */
function updateJobRun_(jobId, result) {
  const job = readJob_(jobId);
  if (!job) return;
  job.lastRun = new Date().toISOString();
  job.lastStatus = result.success ? 'success' : 'error';
  job.lastMessage = truncate_(result.success ? result.message : result.error, 300);
  if (result.success) job.target.sheetName = result.sheetName;
  writeJob_(job);
}

/** The job as shown in the Saved Jobs dialog (request header values are never included). */
function publicJob_(job, timeZone, now) {
  const headerCount = Object.keys(job.headers || {}).length;
  return {
    id: job.id,
    name: job.name,
    description: job.description || '',
    url: job.url,
    dataType: job.dataType,
    sheetName: job.target.sheetName,
    mode: job.target.mode,
    modeText: job.target.mode === 'append' ? 'adds rows below the existing data' :
      job.target.mode === 'cell' ? 'writes from row ' + job.target.startRow + ', column ' + job.target.startCol : 'replaces the sheet contents',
    columnCount: job.columnMappings.length,
    requestHeaderCount: headerCount,
    schedule: job.schedule ? {
      frequency: job.schedule.frequency,
      everyHours: job.schedule.everyHours || 1,
      hour: job.schedule.hour === undefined ? 9 : job.schedule.hour,
      weekDay: job.schedule.weekDay || 1
    } : null,
    scheduleText: scheduleText_(job.schedule),
    nextRunText: job.schedule ? nextRunText_(job, now, timeZone) : '',
    lastRunText: job.lastRun ? Utilities.formatDate(new Date(job.lastRun), timeZone, 'yyyy-MM-dd HH:mm') : 'Never',
    lastStatus: job.lastStatus || '',
    lastMessage: job.lastMessage || ''
  };
}

function normalizeSchedule_(schedule, previous) {
  const input = schedule || {};
  const frequency = String(input.frequency || 'none');
  if (frequency === 'none') return null;
  const since = new Date().toISOString();
  if (frequency === 'hourly') {
    const everyHours = Number(input.everyHours || 1);
    if (EVERY_HOURS_.indexOf(everyHours) < 0) throw userError_('Choose to run every 1, 2, 4, 6, 8 or 12 hours.');
    return { frequency: 'hourly', everyHours: everyHours, since: since };
  }
  const hour = Number(input.hour);
  if (input.hour === '' || input.hour === null || input.hour === undefined || !Number.isInteger(hour) || hour < 0 || hour > 23) {
    throw userError_('Choose the hour of the day (0-23) for the scheduled run.');
  }
  if (frequency === 'daily') return { frequency: 'daily', hour: hour, since: since };
  if (frequency === 'weekly') {
    const weekDay = Number(input.weekDay);
    if (!Number.isInteger(weekDay) || weekDay < 1 || weekDay > 7) throw userError_('Choose the day of the week for the scheduled run.');
    return { frequency: 'weekly', hour: hour, weekDay: weekDay, since: since };
  }
  throw userError_('Unknown schedule "' + frequency + '". Choose hourly, daily, weekly or not scheduled.');
}

function scheduleText_(schedule) {
  if (!schedule) return 'Not scheduled';
  if (schedule.frequency === 'hourly') return schedule.everyHours === 1 ? 'Every hour' : 'Every ' + schedule.everyHours + ' hours';
  const time = pad2_(schedule.hour) + ':00';
  if (schedule.frequency === 'daily') return 'Daily at ' + time;
  return 'Weekly on ' + WEEK_DAYS_[schedule.weekDay - 1] + ' at ' + time;
}

/**
 * A job is due when its scheduled time has passed since it last ran (or since the schedule was
 * set). The hourly trigger checks every job, so a run starts within about an hour of that time.
 */
function isJobDue_(job, now, timeZone) {
  const schedule = job.schedule;
  if (!schedule) return false;
  const reference = Math.max(Date.parse(job.lastRun || '') || 0, Date.parse(schedule.since || '') || 0);
  if (schedule.frequency === 'hourly') {
    // Hourly triggers drift by a few minutes, so allow a run 15 minutes early.
    return now.getTime() - reference >= schedule.everyHours * 3600000 - 15 * 60000;
  }
  const occurrence = scheduledOccurrence_(schedule, now, timeZone, -1);
  return !!occurrence && occurrence.getTime() > reference;
}

function nextRunText_(job, now, timeZone) {
  if (isJobDue_(job, now, timeZone)) return 'within the next hour';
  const schedule = job.schedule;
  let next;
  if (schedule.frequency === 'hourly') {
    const reference = Math.max(Date.parse(job.lastRun || '') || 0, Date.parse(schedule.since || '') || 0);
    next = new Date(reference + schedule.everyHours * 3600000);
  } else {
    next = scheduledOccurrence_(schedule, now, timeZone, 1);
  }
  return next ? 'after ' + Utilities.formatDate(next, timeZone, 'yyyy-MM-dd HH:mm') : '';
}

/**
 * The latest scheduled time at or before now (direction -1), or the first one after now (+1),
 * for a daily or weekly schedule, in the spreadsheet's time zone.
 */
function scheduledOccurrence_(schedule, now, timeZone, direction) {
  const parts = Utilities.formatDate(now, timeZone, 'yyyy-MM-dd-u').split('-').map(Number);
  for (let step = 0; step <= 8; step++) {
    const offset = step * direction;
    const day = new Date(Date.UTC(parts[0], parts[1] - 1, parts[2] + offset));
    const weekDay = ((parts[3] - 1 + offset) % 7 + 7) % 7 + 1;
    if (schedule.frequency === 'weekly' && weekDay !== schedule.weekDay) continue;
    const candidate = zonedDate_(day.getUTCFullYear(), day.getUTCMonth() + 1, day.getUTCDate(), schedule.hour, 0, 0, timeZone);
    if (direction < 0 ? candidate.getTime() <= now.getTime() : candidate.getTime() > now.getTime()) return candidate;
  }
  return null;
}

/**
 * Keeps one hourly trigger per user and spreadsheet while any job here is scheduled (add-ons may
 * have only one time-driven trigger per user and document). Its ID is stored in the user's
 * properties per spreadsheet, so triggers in the user's other spreadsheets are never touched.
 */
function syncScheduleTrigger_() {
  const needed = listJobs_().some(job => job.schedule);
  const userProperties = PropertiesService.getUserProperties();
  const key = TRIGGER_KEY_PREFIX_ + SpreadsheetApp.getActive().getId();
  const storedId = userProperties.getProperty(key);
  const existing = storedId ? ScriptApp.getProjectTriggers().filter(trigger => trigger.getUniqueId() === storedId) : [];
  if (needed && !existing.length) {
    const trigger = ScriptApp.newTrigger(SCHEDULE_HANDLER_).timeBased().everyHours(1).create();
    userProperties.setProperty(key, trigger.getUniqueId());
  } else if (!needed) {
    existing.forEach(trigger => ScriptApp.deleteTrigger(trigger));
    if (storedId) userProperties.deleteProperty(key);
  }
}

function removeTriggerById_(triggerId) {
  if (!triggerId) return;
  ScriptApp.getProjectTriggers()
    .filter(trigger => trigger.getUniqueId() === triggerId)
    .forEach(trigger => ScriptApp.deleteTrigger(trigger));
  const userProperties = PropertiesService.getUserProperties();
  const key = TRIGGER_KEY_PREFIX_ + SpreadsheetApp.getActive().getId();
  if (userProperties.getProperty(key) === triggerId) userProperties.deleteProperty(key);
}

// ---------------------------------------------------------------------------
// Import history
// ---------------------------------------------------------------------------

/** Logs import operations for history tracking (one property per entry, newest 50 kept). */
function logImport_(config, result, options) {
  try {
    config = config || {};
    const job = options.job || null;
    const sourceOptions = { source: config.source, url: String(config.url || ''), fileName: String(config.fileName || '') };
    const entry = {
      time: new Date().toISOString(),
      trigger: options.trigger,
      jobId: job ? job.id : (result.job ? result.job.id : ''),
      jobName: job ? job.name : (result.job ? result.job.name : ''),
      source: ['paste', 'file', 'url'].indexOf(config.source) >= 0 ? config.source : 'paste',
      sourceLabel: truncate_(sourceLabel_(sourceOptions), 300),
      success: !!result.success,
      rowsImported: result.rowsImported || 0,
      skippedRows: result.skippedRows || 0,
      errorCount: result.errorCount || 0,
      sheetName: result.sheetName || '',
      range: result.range || '',
      message: truncate_(result.success ? result.message : result.error, 300),
      errors: (result.errors || []).slice(0, 5).map(message => truncate_(message, 150))
    };
    const store = PropertiesService.getDocumentProperties();
    const keys = historyKeys_(store.getProperties());
    // Keys hold the time in milliseconds and always increase, so they sort newest first.
    let stamp = Date.now();
    if (keys.length) stamp = Math.max(stamp, Number(keys[0].slice(LOG_PREFIX_.length)) + 1);
    store.setProperty(LOG_PREFIX_ + String(stamp), JSON.stringify(entry));
    keys.slice(MAX_HISTORY_ENTRIES_ - 1).forEach(key => store.deleteProperty(key));
  } catch (error) {
    console.error('DataWrangler: could not record the import in the history: ' + errorMessage_(error));
  }
}

/** History property keys, newest first (keys contain the time in milliseconds). */
function historyKeys_(properties) {
  return Object.keys(properties)
    .filter(key => key.indexOf(LOG_PREFIX_) === 0)
    .sort((a, b) => Number(b.slice(LOG_PREFIX_.length)) - Number(a.slice(LOG_PREFIX_.length)));
}

// ---------------------------------------------------------------------------
// Helpers
// ---------------------------------------------------------------------------

function respond_(action) {
  try {
    return action();
  } catch (error) {
    if (error && error.userFacing) return { success: false, error: error.message };
    throw error;
  }
}

function userError_(message) {
  const error = new Error(message);
  error.userFacing = true;
  return error;
}

function conversionError_(message) {
  const error = new Error(message);
  error.conversion = true;
  return error;
}

function errorMessage_(error) {
  return error && error.message ? error.message : String(error);
}

function documentLock_() {
  return LockService.getDocumentLock() || LockService.getUserLock();
}

function withDocumentLock_(action) {
  const lock = documentLock_();
  if (!lock.tryLock(30000)) throw userError_('Another import is running in this spreadsheet. Try again in a moment.');
  try {
    return action();
  } finally {
    lock.releaseLock();
  }
}

function spreadsheetTimeZone_() {
  return SpreadsheetApp.getActive().getSpreadsheetTimeZone();
}

function sourceLabel_(options) {
  if (options.source === 'url') return options.url;
  if (options.source === 'file') return options.fileName ? 'File: ' + options.fileName : 'Uploaded file';
  return 'Pasted data';
}

function previewText_(value) {
  if (value === null || value === undefined) return '';
  return truncate_(String(value), 60);
}

function describeValue_(value) {
  return '"' + truncate_(String(value), 40) + '"';
}

function isBlank_(value) {
  return value === null || value === undefined || (typeof value === 'string' && value.trim() === '');
}

function truncate_(text, length) {
  const value = text === null || text === undefined ? '' : String(text);
  return value.length > length ? value.slice(0, length - 1) + '…' : value;
}

function plural_(count, word) {
  return count + ' ' + word + (count === 1 ? '' : 's');
}

function pad2_(number) {
  return (number < 10 ? '0' : '') + number;
}

function columnLetter_(number) {
  let letters = '';
  let n = number;
  while (n > 0) {
    const remainder = (n - 1) % 26;
    letters = String.fromCharCode(65 + remainder) + letters;
    n = Math.floor((n - 1) / 26);
  }
  return letters;
}

function parseJson_(text) {
  if (!text) return null;
  try {
    return JSON.parse(text);
  } catch (error) {
    return null;
  }
}

function utf8Length_(text) {
  let bytes = 0;
  for (let i = 0; i < text.length; i++) {
    const code = text.charCodeAt(i);
    if (code < 0x80) bytes += 1;
    else if (code < 0x800) bytes += 2;
    else if (code >= 0xd800 && code <= 0xdbff) {
      bytes += 4;
      i++;
    } else bytes += 3;
  }
  return bytes;
}

/**
 * Menu entry for undo, so an import can be reversed without opening the sidebar. Ctrl+Z does not
 * reverse anything an add-on wrote.
 */
function undoLastImportFromMenu() {
  const ui = SpreadsheetApp.getUi();
  let result;
  try {
    result = undoLastOperation();
  } catch (error) {
    ui.alert('Undo Last Import', 'That did not finish: ' + errorMessage_(error), ui.ButtonSet.OK);
    return;
  }
  if (!result || result.success === false) {
    ui.alert('Undo Last Import', String((result && (result.error || result.message)) || 'There is nothing to undo.'), ui.ButtonSet.OK);
    return;
  }
  ui.alert('Undo Last Import', String(result.message || 'The previous data is back.'), ui.ButtonSet.OK);
}

/**
 * Include function for HTML templating
 */
function include(filename) {
  return HtmlService.createHtmlOutputFromFile(filename).getContent();
}

/**
 * Runs when the add-on is installed from the Google Workspace Marketplace, so the menu
 * appears without reloading the spreadsheet.
 * @param {GoogleAppsScript.Events.AddonOnInstall} e
 */
function onInstall(e) {
  onOpen(e);
}
