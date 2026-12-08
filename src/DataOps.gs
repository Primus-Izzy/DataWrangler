/**
 * DataOps — the shared scope / preview / undo layer for the data and cleaning
 * add-ons (CleanSheet, DataCleanse, DataWrangler, FuzzyMerge, MergeFlow,
 * RegexFlow).
 *
 * Three things every one of them needed and none of them had:
 *
 *  1. A target that can be the current selection, one sheet, or every sheet,
 *     resolved in one place so each feature does not reinvent it.
 *  2. Preview: a feature computes what it WOULD write and hands it back before
 *     anything is committed.
 *  3. Undo: the values a destructive step is about to overwrite are copied into
 *     a hidden snapshot sheet first, and can be written back on request.
 *
 * The snapshot sheet holds JSON, split across as many cells as it takes (a cell
 * caps at 50,000 characters, so chunks are 40,000). Reads and writes are whole
 * blocks — never a cell at a time.
 *
 * What undo does NOT restore is stated plainly rather than implied: formatting,
 * notes, data validation and conditional formatting are untouched by a snapshot,
 * so an undo restores VALUES. Operations that only add columns or sheets are
 * undone by removing exactly what they added, which is exact.
 */

// Hidden sheet the snapshots live in.
var DATAOPS_UNDO_SHEET = '__DataWrangler_Undo';
var DATAOPS_UNDO_HEADERS = [
  'Snapshot ID', 'Label', 'Created', 'Kind', 'Sheet', 'Row', 'Column',
  'Rows', 'Columns', 'Chunk', 'Chunks', 'Payload', 'Restored'
];
var DATAOPS_COL_ID = 1;
var DATAOPS_COL_LABEL = 2;
var DATAOPS_COL_CREATED = 3;
var DATAOPS_COL_KIND = 4;
var DATAOPS_COL_SHEET = 5;
var DATAOPS_COL_ROW = 6;
var DATAOPS_COL_COLUMN = 7;
var DATAOPS_COL_ROWS = 8;
var DATAOPS_COL_COLUMNS = 9;
var DATAOPS_COL_CHUNK = 10;
var DATAOPS_COL_CHUNKS = 11;
var DATAOPS_COL_PAYLOAD = 12;
var DATAOPS_COL_RESTORED = 13;

// How many snapshots to keep before the oldest are dropped.
var DATAOPS_MAX_SNAPSHOTS = 10;
// Characters per payload cell. Google Sheets caps a cell at 50,000.
var DATAOPS_CHUNK_CHARS = 40000;
// A snapshot larger than this is refused rather than half-written.
var DATAOPS_MAX_SNAPSHOT_CHARS = 1200000;
// Sheets the add-on owns; never a target for cleaning, never counted as data.
var DATAOPS_INTERNAL_SHEETS = [];

/* ------------------------------------------------------------------ scope */

/**
 * True for a sheet this add-on manages itself.
 */
function dataOpsIsInternalSheet_(name) {
  var sheetName = String(name || '');
  if (sheetName.indexOf('__') === 0) return true;
  for (var i = 0; i < DATAOPS_INTERNAL_SHEETS.length; i++) {
    if (DATAOPS_INTERNAL_SHEETS[i] === sheetName) return true;
  }
  return false;
}

/* --------------------------------------------------------------- snapshots */

function dataOpsUndoSheet_(createIfMissing) {
  var spreadsheet = SpreadsheetApp.getActiveSpreadsheet();
  var sheet = spreadsheet.getSheetByName(DATAOPS_UNDO_SHEET);

  if (!sheet && createIfMissing) {
    // insertSheet makes the new sheet the active one; the user stays on the sheet they were
    // working on, because every tool that follows acts on the active sheet.
    var previous = spreadsheet.getActiveSheet();
    sheet = spreadsheet.insertSheet(DATAOPS_UNDO_SHEET);
    sheet.getRange(1, 1, 1, DATAOPS_UNDO_HEADERS.length).setValues([DATAOPS_UNDO_HEADERS]);
    sheet.setFrozenRows(1);
    sheet.hideSheet();
    if (spreadsheet.getActiveSheet().getSheetId() !== previous.getSheetId()) previous.activate();
  }

  return sheet || null;
}

/**
 * Snapshot IDs come from a document-scoped counter, so an ID is never reissued
 * even after old snapshots are pruned.
 */
function dataOpsNextSnapshotId_() {
  var properties = PropertiesService.getDocumentProperties();
  var next = parseInt(properties.getProperty('DATAOPS_SNAPSHOT_SEQ') || '0', 10) + 1;
  properties.setProperty('DATAOPS_SNAPSHOT_SEQ', String(next));
  return 'UNDO-' + next;
}

/**
 * True for a Date value. Uses the internal class rather than instanceof, which
 * is false for a Date that crossed a realm boundary — the case the mock runner
 * reproduces, and the one that would silently turn a restored date into text.
 */
function dataOpsIsDate_(value) {
  return Object.prototype.toString.call(value) === "[object Date]";
}

/**
 * Wraps Date objects so they survive JSON. A JSON.stringify replacer cannot do
 * this: by the time a replacer runs, Date.prototype.toJSON has already turned
 * the value into a string, and an undone date column would come back as text.
 */
function dataOpsWrapDates_(value) {
  if (dataOpsIsDate_(value)) {
    return { dataOpsDate: value.getTime() };
  }
  if (Array.isArray(value)) {
    var out = [];
    for (var i = 0; i < value.length; i++) out.push(dataOpsWrapDates_(value[i]));
    return out;
  }
  return value;
}

/**
 * JSON that survives a round trip through a cell.
 */
function dataOpsEncode_(value) {
  return JSON.stringify(dataOpsWrapDates_(value));
}

function dataOpsDecode_(text) {
  return JSON.parse(text, function (key, value) {
    if (value && typeof value === 'object' && typeof value.dataOpsDate === 'number') {
      return new Date(value.dataOpsDate);
    }
    return value;
  });
}

/**
 * Records what an operation is about to change.
 *
 * blocks is a list of:
 *   { kind: 'values', sheetName, row, column, values }   overwrite in place
 *   { kind: 'grid',   sheetName, row, column, values }   rows may have been deleted
 *   { kind: 'insertedColumns', sheetName, at, count }    undo deletes them again
 *   { kind: 'insertedRows',    sheetName, at, count }
 *   { kind: 'createdSheet',    sheetName }               undo deletes the sheet
 *
 * Returns { saved: true, id } or { saved: false, reason } — the caller reports
 * the reason to the user rather than claiming an undo point exists.
 */
function dataOpsSaveSnapshot_(label, blocks) {
  try {
    if (!blocks || blocks.length === 0) {
      return { saved: false, reason: 'Nothing to snapshot.' };
    }

    var created = new Date();
    var id = dataOpsNextSnapshotId_();
    var rows = [];
    var totalChars = 0;
    var cellCount = 0;
    var i;

    for (i = 0; i < blocks.length; i++) {
      var block = blocks[i];
      var kind = block.kind || 'values';
      var payload;
      var blockRows = 0;
      var blockColumns = 0;

      if (kind === 'values' || kind === 'grid') {
        if (!block.values || block.values.length === 0) continue;
        payload = dataOpsEncode_(block.values);
        blockRows = block.values.length;
        blockColumns = block.values[0].length;
        cellCount += blockRows * blockColumns;
      } else {
        payload = dataOpsEncode_({ at: block.at || 0, count: block.count || 0 });
      }

      totalChars += payload.length;
      if (totalChars > DATAOPS_MAX_SNAPSHOT_CHARS) {
        return {
          saved: false,
          reason: 'The selected data is larger than the ' + DATAOPS_MAX_SNAPSHOT_CHARS +
            ' character undo limit, so no undo point could be stored. Work on a ' +
            'smaller range, or make a copy of the sheet first.'
        };
      }

      var chunkCount = Math.max(1, Math.ceil(payload.length / DATAOPS_CHUNK_CHARS));
      for (var c = 0; c < chunkCount; c++) {
        rows.push([
          id,
          label || 'Operation',
          created,
          kind,
          block.sheetName || '',
          block.row || 0,
          block.column || 0,
          blockRows,
          blockColumns,
          c + 1,
          chunkCount,
          payload.substring(c * DATAOPS_CHUNK_CHARS, (c + 1) * DATAOPS_CHUNK_CHARS),
          false
        ]);
      }
    }

    if (rows.length === 0) {
      return { saved: false, reason: 'Nothing to snapshot.' };
    }

    var sheet = dataOpsUndoSheet_(true);
    var startRow = Math.max(sheet.getLastRow(), 1) + 1;
    sheet.getRange(startRow, 1, rows.length, DATAOPS_UNDO_HEADERS.length).setValues(rows);
    dataOpsPruneSnapshots_(sheet);

    return { saved: true, id: id, cells: cellCount, blocks: blocks.length };

  } catch (error) {
    return { saved: false, reason: 'Could not store an undo point: ' + error.message };
  }
}

/**
 * Deletes 1-based rows bottom-up, collapsing runs into single deleteRows calls.
 */
function dataOpsDeleteRowsBottomUp_(sheet, rowNumbers) {
  if (!rowNumbers || rowNumbers.length === 0) return 0;

  var sorted = rowNumbers.slice().sort(function (a, b) { return b - a; });
  var deleted = 0;
  var blockEnd = sorted[0];
  var blockStart = sorted[0];

  for (var i = 1; i <= sorted.length; i++) {
    var current = sorted[i];
    if (current === blockStart - 1) {
      blockStart = current;
      continue;
    }
    sheet.deleteRows(blockStart, blockEnd - blockStart + 1);
    deleted += blockEnd - blockStart + 1;
    if (current === undefined) break;
    blockStart = current;
    blockEnd = current;
  }

  return deleted;
}

function dataOpsPruneSnapshots_(sheet) {
  var lastRow = sheet.getLastRow();
  if (lastRow < 2) return;

  var ids = sheet.getRange(2, DATAOPS_COL_ID, lastRow - 1, 1).getValues();
  var order = [];
  var seen = {};
  var i;

  for (i = 0; i < ids.length; i++) {
    var id = String(ids[i][0] || '');
    if (!id || seen[id]) continue;
    seen[id] = true;
    order.push(id);
  }

  if (order.length <= DATAOPS_MAX_SNAPSHOTS) return;

  var doomed = {};
  for (i = 0; i < order.length - DATAOPS_MAX_SNAPSHOTS; i++) doomed[order[i]] = true;

  var rowNumbers = [];
  for (i = 0; i < ids.length; i++) {
    if (doomed[String(ids[i][0] || '')]) rowNumbers.push(i + 2);
  }

  dataOpsDeleteRowsBottomUp_(sheet, rowNumbers);
}

/**
 * Makes sure a sheet is at least this big before values are written back into
 * it — undoing a row deletion needs the rows to exist again.
 */
function dataOpsEnsureSize_(sheet, lastRow, lastColumn) {
  var maxRows = sheet.getMaxRows();
  if (lastRow > maxRows) {
    sheet.insertRowsAfter(maxRows, lastRow - maxRows);
  }
  var maxColumns = sheet.getMaxColumns();
  if (lastColumn > maxColumns) {
    sheet.insertColumnsAfter(maxColumns, lastColumn - maxColumns);
  }
}

/* -------------------------------------------------------------- undo (API) */

/**
 * The snapshots available to undo, most recent first.
 * Zero-argument and never throws, so the sidebar can call it on load.
 */
function getUndoHistory() {
  try {
    var sheet = dataOpsUndoSheet_(false);
    if (!sheet || sheet.getLastRow() < 2) {
      return { success: true, snapshots: [] };
    }

    var data = sheet.getRange(2, 1, sheet.getLastRow() - 1, DATAOPS_UNDO_HEADERS.length).getValues();
    var byId = {};
    var order = [];

    for (var i = 0; i < data.length; i++) {
      var id = String(data[i][DATAOPS_COL_ID - 1] || '');
      if (!id) continue;
      if (!byId[id]) {
        byId[id] = {
          id: id,
          label: String(data[i][DATAOPS_COL_LABEL - 1] || 'Operation'),
          created: dataOpsIsoString_(data[i][DATAOPS_COL_CREATED - 1]),
          sheets: [],
          cells: 0,
          restored: true
        };
        order.push(id);
      }
      var entry = byId[id];
      var sheetName = String(data[i][DATAOPS_COL_SHEET - 1] || '');
      if (sheetName && entry.sheets.indexOf(sheetName) === -1) entry.sheets.push(sheetName);
      if (Number(data[i][DATAOPS_COL_CHUNK - 1]) === 1) {
        entry.cells += Number(data[i][DATAOPS_COL_ROWS - 1] || 0) * Number(data[i][DATAOPS_COL_COLUMNS - 1] || 0);
      }
      var restoredFlag = data[i][DATAOPS_COL_RESTORED - 1];
      if (!(restoredFlag === true || restoredFlag === 'TRUE' || restoredFlag === 'true')) {
        entry.restored = false;
      }
    }

    var snapshots = [];
    for (var j = order.length - 1; j >= 0; j--) snapshots.push(byId[order[j]]);

    return { success: true, snapshots: snapshots };

  } catch (error) {
    return { success: false, error: error.toString(), snapshots: [] };
  }
}

function dataOpsIsoString_(value) {
  // Shown to the user, so it is written in the spreadsheet's own time zone, not UTC.
  try {
    var date = dataOpsIsDate_(value) ? value : (value ? new Date(value) : null);
    if (!date) return '';
    if (isNaN(date.getTime())) return String(value);
    return Utilities.formatDate(date, SpreadsheetApp.getActiveSpreadsheet().getSpreadsheetTimeZone(), 'yyyy-MM-dd HH:mm');
  } catch (error) {
    return '';
  }
}

/**
 * Writes a snapshot's recorded values back into the spreadsheet.
 */
function undoSnapshot(snapshotId) {
  try {
    var sheet = dataOpsUndoSheet_(false);
    if (!sheet || sheet.getLastRow() < 2) {
      return { success: false, error: 'No undo points have been recorded yet.' };
    }

    var lastRow = sheet.getLastRow();
    var data = sheet.getRange(2, 1, lastRow - 1, DATAOPS_UNDO_HEADERS.length).getValues();
    var wanted = String(snapshotId || '');
    var blocks = {};
    var blockOrder = [];
    var matchedRows = [];
    var i;

    for (i = 0; i < data.length; i++) {
      if (String(data[i][DATAOPS_COL_ID - 1] || '') !== wanted) continue;
      matchedRows.push(i);
      var key = [
        data[i][DATAOPS_COL_KIND - 1],
        data[i][DATAOPS_COL_SHEET - 1],
        data[i][DATAOPS_COL_ROW - 1],
        data[i][DATAOPS_COL_COLUMN - 1]
      ].join('');

      if (!blocks[key]) {
        blocks[key] = {
          kind: String(data[i][DATAOPS_COL_KIND - 1] || 'values'),
          sheetName: String(data[i][DATAOPS_COL_SHEET - 1] || ''),
          row: Number(data[i][DATAOPS_COL_ROW - 1] || 0),
          column: Number(data[i][DATAOPS_COL_COLUMN - 1] || 0),
          chunks: []
        };
        blockOrder.push(key);
      }
      blocks[key].chunks.push({
        index: Number(data[i][DATAOPS_COL_CHUNK - 1] || 1),
        text: String(data[i][DATAOPS_COL_PAYLOAD - 1] || '')
      });
    }

    if (matchedRows.length === 0) {
      return { success: false, error: 'That undo point is no longer stored.' };
    }

    var spreadsheet = SpreadsheetApp.getActiveSpreadsheet();
    var restoredCells = 0;
    var touchedSheets = [];
    var problems = [];

    // Newest block first, so an operation that inserted columns and then wrote
    // into them is unwound in the reverse of the order it was applied.
    for (i = blockOrder.length - 1; i >= 0; i--) {
      var block = blocks[blockOrder[i]];
      block.chunks.sort(function (a, b) { return a.index - b.index; });

      var text = '';
      for (var c = 0; c < block.chunks.length; c++) text += block.chunks[c].text;

      var payload;
      try {
        payload = dataOpsDecode_(text);
      } catch (parseError) {
        problems.push('Snapshot data for "' + block.sheetName + '" could not be read.');
        continue;
      }

      if (block.kind === 'createdSheet') {
        var made = spreadsheet.getSheetByName(block.sheetName);
        if (made) {
          spreadsheet.deleteSheet(made);
          touchedSheets.push(block.sheetName);
        }
        continue;
      }

      var target = spreadsheet.getSheetByName(block.sheetName);
      if (!target) {
        problems.push('Sheet "' + block.sheetName + '" no longer exists.');
        continue;
      }

      if (block.kind === 'insertedColumns') {
        if (payload.count > 0) target.deleteColumns(payload.at, payload.count);
        touchedSheets.push(block.sheetName);
        continue;
      }

      if (block.kind === 'insertedRows') {
        if (payload.count > 0) target.deleteRows(payload.at, payload.count);
        touchedSheets.push(block.sheetName);
        continue;
      }

      if (!payload || !payload.length) continue;

      var numRows = payload.length;
      var numColumns = payload[0].length;

      if (block.kind === 'grid') {
        dataOpsEnsureSize_(target, block.row + numRows - 1, block.column + numColumns - 1);
      }

      dataOpsWriteRestore_(target, block.row, block.column, payload);
      restoredCells += numRows * numColumns;
      if (touchedSheets.indexOf(block.sheetName) === -1) touchedSheets.push(block.sheetName);
    }

    // Mark every row of this snapshot restored, in one write.
    var flags = [];
    for (i = 0; i < data.length; i++) {
      var isMatch = String(data[i][DATAOPS_COL_ID - 1] || '') === wanted;
      flags.push([isMatch ? true : data[i][DATAOPS_COL_RESTORED - 1]]);
    }
    sheet.getRange(2, DATAOPS_COL_RESTORED, flags.length, 1).setValues(flags);

    return {
      success: true,
      restoredCells: restoredCells,
      sheets: touchedSheets,
      problems: problems,
      message: 'Restored ' + restoredCells + ' cell value(s) across ' +
        touchedSheets.length + ' sheet(s). Cell formatting, notes and validation ' +
        'rules are not part of a snapshot and were left as they are.'
    };

  } catch (error) {
    return { success: false, error: 'Undo failed: ' + error.message };
  }
}

/**
 * Undoes the most recent snapshot that has not already been restored.
 */
function undoLastOperation() {
  var history = getUndoHistory();
  if (!history.success) {
    return { success: false, error: history.error };
  }
  for (var i = 0; i < history.snapshots.length; i++) {
    if (!history.snapshots[i].restored) {
      return undoSnapshot(history.snapshots[i].id);
    }
  }
  return { success: false, error: 'There is nothing left to undo.' };
}

/**
 * Forgets every stored snapshot. Guarded, because it throws away the only copy
 * of the pre-change values.
 */
function clearUndoHistory() {
  try {
    var sheet = dataOpsUndoSheet_(false);
    if (!sheet || sheet.getLastRow() < 2) {
      return { success: true, message: 'There was no undo history to clear.' };
    }

    var history = getUndoHistory();
    var pending = 0;
    for (var i = 0; i < history.snapshots.length; i++) {
      if (!history.snapshots[i].restored) pending++;
    }

    var confirmation = dataOpsConfirmDestructive_(
      'Clear undo history',
      'This throws away every stored undo point, including ' + pending +
        ' that have not been used. The values they hold cannot be recovered afterwards.',
      [{ name: DATAOPS_UNDO_SHEET, rows: sheet.getLastRow() - 1 }]
    );
    if (!confirmation.proceed) {
      return { success: false, error: confirmation.message };
    }

    sheet.getRange(2, 1, sheet.getLastRow() - 1, DATAOPS_UNDO_HEADERS.length).clearContent();
    return { success: true, message: 'Undo history cleared.' };

  } catch (error) {
    return { success: false, error: error.toString() };
  }
}

/* ------------------------------------------------------------ confirmation */

function dataOpsGetUiSafe_() {
  try {
    return SpreadsheetApp.getUi();
  } catch (error) {
    return null;
  }
}

/**
 * YES/NO guard in front of anything that overwrites or deletes existing data.
 * Names each sheet and how many rows of it are at stake, so the user is
 * confirming something specific. Modelled on ReviewFlow's confirmDestructiveSetup_.
 *
 * targets: [{ name, rows }]
 */
function dataOpsConfirmDestructive_(title, whatWillHappen, targets) {
  var populated = [];

  for (var i = 0; i < (targets || []).length; i++) {
    var rows = Number(targets[i].rows || 0);
    if (rows > 0) {
      populated.push('• ' + targets[i].name + ' — ' + rows + ' row' + (rows === 1 ? '' : 's'));
    }
  }

  if (populated.length === 0) {
    return { proceed: true, message: '' };
  }

  var ui = dataOpsGetUiSafe_();
  if (!ui) {
    return {
      proceed: false,
      message: 'Cancelled: existing data was found and there is no dialog ' +
        'available here to confirm changing it. Run this from the add-on sidebar or menu.'
    };
  }

  var response = ui.alert(
    title,
    whatWillHappen + '\n\n' + populated.join('\n') + '\n\nContinue?',
    ui.ButtonSet.YES_NO
  );

  if (response !== ui.Button.YES) {
    return { proceed: false, message: 'Cancelled. No data was changed.' };
  }

  return { proceed: true, message: '' };
}

/* ----------------------------------------------------------------- helpers */

/* ------------------------------------------------- writing values safely */

/**
 * Formulas that can fill neighbouring cells (array results). Those cells are never written.
 */
var DATAOPS_SPILL_RE = /(^=\s*\{)|\b(ARRAYFORMULA|FILTER|QUERY|SORT|SORTN|UNIQUE|SPLIT|FLATTEN|SEQUENCE|TRANSPOSE|IMPORTRANGE|IMPORTDATA|IMPORTHTML|IMPORTXML|IMPORTFEED|MMULT|MAP|BYROW|BYCOL|MAKEARRAY|SCAN|HSTACK|VSTACK|TOCOL|TOROW|CHOOSECOLS|CHOOSEROWS|WRAPROWS|WRAPCOLS|GOOGLEFINANCE)\s*\(/i;

/**
 * Text Google Sheets would turn into a number, date, boolean or formula when it is written back
 * with setValues. Such text is written with a leading apostrophe, which marks it as text without
 * showing in the cell.
 */
var DATAOPS_TEXT_MARKER_PATTERNS = [
  /^[=+\-@']/,
  /^[(\s]*[+-]?\s*[$\u20ac\u00a3\u00a5\u20b9\u20a6]?\s*[\d.,\s]*\d[\d.,\s]*%?\s*\)?\s*[$\u20ac\u00a3\u00a5\u20b9\u20a6]?$/,
  /^[+-]?\d+(?:\.\d+)?e[+-]?\d+$/i,
  /^\d{1,4}[\/.\-]\d{1,2}(?:[\/.\-]\d{1,4})?(?:[ T]+\d{1,2}:\d{2}(?::\d{2})?\s*(?:[ap]\.?m\.?)?)?$/i,
  /^\d{1,2}:\d{2}(?::\d{2})?\s*(?:[ap]\.?m\.?)?$/i,
  /^(?:true|false)$/i,
  /^#(?:N\/A|REF!|VALUE!|DIV\/0!|NAME\?|NUM!|NULL!|ERROR!)$/i
];
var DATAOPS_MONTH_DATE_RE = /^(?:[a-z]{3,9},?\s+)?(?:\d{1,2}(?:st|nd|rd|th)?[\s\-.]+)?(?:jan|feb|mar|apr|may|jun|jul|aug|sep|oct|nov|dec)[a-z]*\.?(?:[\s\-.]+\d{1,2}(?:st|nd|rd|th)?)?,?(?:[\s\-.]+\d{2,4})?$/i;

function dataOpsNeedsTextMarker_(text) {
  for (var i = 0; i < DATAOPS_TEXT_MARKER_PATTERNS.length; i++) {
    if (DATAOPS_TEXT_MARKER_PATTERNS[i].test(text)) return true;
  }
  return /\d/.test(text) && DATAOPS_MONTH_DATE_RE.test(text);
}

/**
 * The value to hand to setValues. Text that Sheets would reinterpret (a ZIP code "02134", the text
 * "=1+1", "1/2") is kept as text; everything else, and every cell of a text-formatted range, goes
 * through unchanged.
 */
function toCellInput_(value, plainText) {
  if (typeof value !== 'string' || value === '' || plainText) return value;
  return dataOpsNeedsTextMarker_(value) ? "'" + value : value;
}

/**
 * The cells an array formula (ARRAYFORMULA, FILTER, QUERY, SPLIT, IMPORTRANGE...) may fill, as a
 * set of "row:column" keys relative to the range. Writing into one of them replaces the spilled
 * result with a fixed value and breaks the formula (#REF!), so they are left alone.
 */
function dataOpsSpillCells_(formulas) {
  var cells = {};
  for (var r = 0; r < formulas.length; r++) {
    for (var c = 0; c < formulas[r].length; c++) {
      if (!formulas[r][c] || !DATAOPS_SPILL_RE.test(formulas[r][c])) continue;
      for (var below = r + 1; below < formulas.length; below++) {
        if (!formulas[below][c]) cells[below + ':' + c] = true;
      }
      for (var right = c + 1; right < formulas[r].length; right++) {
        if (!formulas[r][right]) cells[r + ':' + right] = true;
      }
    }
  }
  return cells;
}

/**
 * A copy of a block of values for an undo point: a formula cell is stored as { f: formula } so undo
 * puts the formula back, and a cell an array formula fills is stored as { s: 1 } so undo never
 * writes into it.
 */
function dataOpsSnapshotGrid_(values, formulas) {
  var spill = dataOpsSpillCells_(formulas);
  return values.map(function (line, r) {
    return line.map(function (cell, c) {
      if (formulas[r] && formulas[r][c]) return { f: formulas[r][c] };
      if (spill[r + ':' + c]) return { s: 1 };
      return cell;
    });
  });
}

/**
 * Writes recorded cell values back. A recorded formula ({ f: '=...' }) goes back as a formula;
 * text that Sheets would turn into a number, date or formula goes back as text, so undo restores
 * exactly what was there. A cell recorded as { s: 1 } was filled by an array formula and is not
 * written. Runs of cells that are written go back in one call each.
 */
function dataOpsWriteRestore_(sheet, row, column, payload) {
  var numRows = payload.length;
  var numColumns = payload[0].length;
  var formats = sheet.getRange(row, column, numRows, numColumns).getNumberFormats();
  var isSkipped = function (cell) { return !!(cell && typeof cell === 'object' && cell.s); };
  var input = function (cell, r, c) {
    if (cell && typeof cell === 'object' && typeof cell.f === 'string') return cell.f;
    return toCellInput_(cell, formats[r][c] === '@');
  };

  var anySkipped = payload.some(function (line) { return line.some(isSkipped); });
  if (!anySkipped) {
    sheet.getRange(row, column, numRows, numColumns).setValues(payload.map(function (line, r) {
      return line.map(function (cell, c) { return input(cell, r, c); });
    }));
    return;
  }

  for (var r = 0; r < numRows; r++) {
    var start = -1;
    for (var c = 0; c <= numColumns; c++) {
      var write = c < numColumns && !isSkipped(payload[r][c]);
      if (write && start === -1) start = c;
      if (!write && start !== -1) {
        var segment = [];
        for (var k = start; k < c; k++) segment.push(input(payload[r][k], r, k));
        sheet.getRange(row + r, column + start, 1, segment.length).setValues([segment]);
        start = -1;
      }
    }
  }
}

