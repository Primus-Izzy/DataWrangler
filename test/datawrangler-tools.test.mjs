// Unit tests for the DataWrangler mapping templates, incremental import and undo (Templates.gs,
// DataOps.gs and the matching parts of Code.gs), run against the in-memory Apps Script mock.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { fileURLToPath } from 'node:url';
import { createAddonRuntime } from '../tools/gas-mock/index.mjs';

const SRC = fileURLToPath(new URL('../src/', import.meta.url));
const plain = value => JSON.parse(JSON.stringify(value));

function newRuntime(options = {}) {
  const rt = createAddonRuntime(SRC, { spreadsheet: { name: 'Data', sheets: { Sheet1: [['My notes'], ['keep']] } }, ...options });
  assert.equal(rt.loadError, null);
  rt.open('FULL');
  return rt;
}

const csv = (...lines) => lines.join('\n');
const source = rawData => ({ source: 'paste', rawData, dataType: 'csv', delimiter: ',', hasHeaders: true, decimalSeparator: '.' });
const mapping = (index, name, extra = {}) => ({ sourceIndex: index, sourceName: name, targetName: name, dataType: 'text', include: true, ...extra });

function run(rt, rawData, target, extra = {}) {
  return rt.callFromClient('processAndImportData', {
    ...source(rawData),
    columnMappings: [mapping(0, 'Order ID'), mapping(1, 'Customer'), mapping(2, 'Total', { dataType: 'number' })],
    onValueError: 'use_original', includeHeaders: true, formatHeaders: true,
    target, ...extra,
  });
}

const ORDERS = csv('Order ID,Customer,Total', 'A-1,Ann,10', 'A-2,Bob,20', 'A-3,Cy,30');

test('mapping templates are saved one per property with every column option, replaced by name and deleted', () => {
  const rt = newRuntime();
  const mappings = [
    mapping(0, 'Order ID', { targetName: 'ID', trim: true, textCase: 'upper' }),
    mapping(1, 'Placed', { dataType: 'date', dateOrder: 'dmy', dateFormat: 'dd/mm/yyyy' }),
    mapping(2, 'Notes', { include: false }),
    mapping(-1, '', { targetName: 'Source', defaultValue: 'web' }),
  ];
  const saved = plain(rt.callFromClient('saveColumnTemplate', { name: 'Monthly orders', description: 'Export from the shop', mappings }));
  assert.equal(saved.success, true, saved.error);
  assert.equal(saved.replaced, false);
  const properties = [...rt.state.properties.document].filter(([key]) => key.startsWith('DW_TPL_'));
  assert.equal(properties.length, 1, 'one property per template');
  const stored = JSON.parse(properties[0][1]);
  assert.equal(stored.mappings[1].dateOrder, 'dmy');
  assert.equal(stored.mappings[0].textCase, 'upper');
  assert.equal(stored.mappings[2].include, false);

  const again = plain(rt.callFromClient('saveColumnTemplate', { name: 'MONTHLY orders', mappings: mappings.slice(0, 1) }));
  assert.equal(again.replaced, true, 'the same name (any case) replaces the template');
  assert.equal(again.templateId, saved.templateId);
  const listed = plain(rt.callFromClient('getColumnTemplates'));
  assert.deepEqual(listed.templates.map(t => [t.name, t.columns]), [['MONTHLY orders', 1]]);
  assert.match(listed.templates[0].updatedText, /^\d{4}-\d{2}-\d{2} \d{2}:\d{2}$/);

  assert.match(rt.callFromClient('saveColumnTemplate', { name: '  ', mappings }).error, /Give the template a name/);
  assert.match(rt.callFromClient('saveColumnTemplate', { name: 'x', mappings: [] }).error, /no column mappings/);
  assert.match(rt.callFromClient('saveColumnTemplate', { name: 'x'.repeat(61), mappings }).error, /at most 60 characters/);
  assert.equal(rt.callFromClient('deleteColumnTemplate', saved.templateId).success, true);
  assert.match(rt.callFromClient('deleteColumnTemplate', saved.templateId).error, /no longer exists/);
  assert.equal(rt.callFromClient('getColumnTemplates').templates.length, 0);
});

test('templates keep working past 9 KB of mappings and stop at 50 with a clear message', () => {
  const rt = newRuntime();
  const wide = Array.from({ length: 60 }, (_, i) => mapping(i, `Column number ${i}`, { findText: 'x'.repeat(40), replaceText: 'y'.repeat(40) }));
  const tooBig = plain(rt.callFromClient('saveColumnTemplate', { name: 'Too wide', mappings: wide }));
  assert.equal(tooBig.success, false);
  assert.match(tooBig.error, /too many columns or options to be saved as a template/);

  for (let i = 0; i < 50; i++) assert.equal(rt.callFromClient('saveColumnTemplate', { name: `T${i}`, mappings: [mapping(0, 'a'.repeat(150))] }).success, true);
  assert.match(plain(rt.callFromClient('saveColumnTemplate', { name: 'One too many', mappings: [mapping(0, 'a')] })).error, /at most 50 templates/);
  assert.equal(plain(rt.callFromClient('saveColumnTemplate', { name: 't7', mappings: [mapping(0, 'b')] })).replaced, true, 'replacing still works at the limit');
});

test('applying a template matches columns by name, whatever their position, and says what did not line up', () => {
  const rt = newRuntime();
  rt.callFromClient('saveColumnTemplate', {
    name: 'Orders',
    mappings: [
      mapping(0, 'Order ID', { targetName: 'ID', textCase: 'upper' }),
      mapping(1, 'Customer', { trim: true }),
      mapping(2, 'Discount code'),
      mapping(-1, '', { targetName: 'Channel', defaultValue: 'web' }),
    ],
  });
  const id = plain(rt.callFromClient('getColumnTemplates')).templates[0].id;
  const applied = plain(rt.callFromClient('applyColumnTemplate', {
    templateId: id,
    sourceColumns: [{ name: 'Region', index: 0 }, { name: '  customer ', index: 1 }, { name: 'order  id', index: 2 }],
  }));
  assert.equal(applied.success, true, applied.error);
  assert.deepEqual(applied.mappings.map(m => [m.sourceName, m.sourceIndex, m.targetName, m.include]), [
    ['Region', 0, 'Region', false],
    ['  customer ', 1, 'Customer', true],
    ['order  id', 2, 'ID', true],
    ['', -1, 'Channel', true],
  ]);
  assert.equal(applied.mappings[2].textCase, 'upper');
  assert.deepEqual(applied.missingFromFile, ['Discount code']);
  assert.deepEqual(applied.unmappedInFile, ['Region']);
  assert.match(applied.message, /2 of 3 saved columns matched/);

  assert.match(rt.callFromClient('applyColumnTemplate', { templateId: 'nope', sourceColumns: [] }).error, /no longer exists/);
  assert.match(rt.callFromClient('applyColumnTemplate', {}).error, /Choose a template/);
});

test('an incremental import adds only new rows, so running it twice duplicates nothing', () => {
  const rt = newRuntime();
  const first = rt.callFromClient('processAndImportData', {
    ...source(ORDERS),
    columnMappings: [mapping(0, 'Order ID'), mapping(1, 'Customer'), mapping(2, 'Total', { dataType: 'number' })],
    includeHeaders: true, formatHeaders: true, incremental: { enabled: true, keyColumn: 'order id' },
    target: { sheetName: '', newSheetName: 'Orders', mode: 'replace' },
  });
  assert.equal(first.success, true, first.error);
  assert.equal(first.rowsImported, 3);
  assert.deepEqual(rt.values('Orders'), [['Order ID', 'Customer', 'Total'], ['A-1', 'Ann', 10], ['A-2', 'Bob', 20], ['A-3', 'Cy', 30]]);

  const incremental = { enabled: true, keyColumn: 'Order ID' };
  const again = run(rt, ORDERS, { sheetName: 'Orders', mode: 'replace' }, { incremental });
  assert.equal(again.success, true);
  assert.equal(again.rowsImported, 0);
  assert.equal(again.skippedExisting, 3);
  assert.match(again.message, /Nothing new to import: all 3 incoming rows already exist in "Orders"/);
  assert.equal(rt.values('Orders').length, 4, 'nothing was added and nothing was cleared');

  const more = run(rt, csv('Order ID,Customer,Total', 'A-3,Cy,30', ' a-4 ,Dee,40', 'A-5,Eve,50', 'A-5,Eve again,55', ',No key,1', ',No key,1'), { sheetName: 'Orders', mode: 'replace' }, { incremental });
  assert.equal(more.rowsImported, 4);
  assert.equal(more.skippedExisting, 1);
  assert.equal(more.skippedDuplicate, 1);
  assert.deepEqual(rt.values('Orders').slice(4).map(r => r[0]), [' a-4 ', 'A-5', '', ''], 'rows with an empty key are always imported; the key is compared trimmed and the value is kept as it was');
  assert.equal(rt.values('Orders')[0][0], 'Order ID', 'no second header row');
  assert.match(more.message, /Imported 4 rows .*Skipped 1 already present and 1 repeated within the source/);
});

test('incremental keys: by position, text with leading zeros, renamed columns, and clear errors', () => {
  const rt = newRuntime();
  const target = { sheetName: '', newSheetName: 'Parts', mode: 'replace' };
  const data = csv('Code,Name', '007,Bolt', '008,Nut');
  const config = key => ({ incremental: { enabled: true, keyColumn: key }, columnMappings: [mapping(0, 'Code', { targetName: 'Part code' }), mapping(1, 'Name')] });
  const first = rt.callFromClient('processAndImportData', { ...source(data), ...config('1'), includeHeaders: true, target });
  assert.equal(first.success, true, first.error);
  assert.deepEqual(rt.values('Parts').slice(1), [['007', 'Bolt'], ['008', 'Nut']], 'the key keeps its zeros');
  const second = rt.callFromClient('processAndImportData', { ...source(csv('Code,Name', '007,Bolt', '009,Washer')), ...config('part CODE'), includeHeaders: true, target: { sheetName: 'Parts', mode: 'append' } });
  assert.equal(second.rowsImported, 1, 'the key is found by its renamed header');
  assert.deepEqual(rt.values('Parts').map(r => r[0]), ['Part code', '007', '008', '009']);

  const base = { ...source(data), includeHeaders: true, target: { sheetName: 'Parts', mode: 'append' } };
  assert.match(rt.callFromClient('processAndImportData', { ...base, ...config('Nope') }).error, /No imported column is named "Nope"/);
  assert.match(rt.callFromClient('processAndImportData', { ...base, ...config('5') }).error, /Key column 5 is beyond the 2 columns/);
  assert.match(rt.callFromClient('processAndImportData', { ...base, ...config('') }).error, /Choose the key column/);
});

test('the incremental preview runs the same mapping as the import and changes nothing', () => {
  const rt = newRuntime();
  rt.callFromClient('processAndImportData', {
    ...source(ORDERS),
    columnMappings: [mapping(2, 'Total', { dataType: 'number' }), mapping(0, 'Order ID', { targetName: 'Order' }), mapping(1, 'Customer', { include: false })].filter(m => m.include),
    includeHeaders: true, target: { sheetName: '', newSheetName: 'Orders', mode: 'replace' },
  });
  const before = plain(rt.values('Orders'));
  const config = {
    ...source(csv('Order ID,Customer,Total', 'A-3,Cy,30', 'A-9,Zed,99', 'A-10,Yan,100', 'A-9,Dup,1')),
    columnMappings: [mapping(2, 'Total', { dataType: 'number' }), mapping(0, 'Order ID', { targetName: 'Order' })],
    includeHeaders: true, incremental: { enabled: true, keyColumn: 'Order' }, target: { sheetName: 'Orders', mode: 'append' },
  };
  const preview = plain(rt.callFromClient('previewIncrementalImport', config));
  assert.equal(preview.success, true, preview.error);
  assert.deepEqual([preview.incomingRows, preview.newRows, preview.skippedExisting, preview.skippedDuplicate, preview.existingKeys], [4, 2, 1, 1, 3]);
  assert.deepEqual(preview.headers, ['Total', 'Order']);
  assert.deepEqual(preview.sample, [['99', 'A-9'], ['100', 'A-10']]);
  assert.deepEqual(plain(rt.values('Orders')), before, 'a preview writes nothing');

  const applied = plain(rt.callFromClient('processAndImportData', config));
  assert.equal(applied.rowsImported, preview.newRows, 'the import adds exactly what the preview said');
  assert.equal(applied.skippedExisting, preview.skippedExisting);
  assert.match(rt.callFromClient('previewIncrementalImport', { ...config, incremental: { enabled: false } }).error, /Turn on/);
});

test('a saved job remembers that it is incremental, and a scheduled run adds only new rows', () => {
  let body = csv('Order ID,Customer,Total', 'A-1,Ann,10', 'A-2,Bob,20');
  const rt = newRuntime({ fetch: () => ({ code: 200, body }) });
  const saved = rt.callFromClient('processAndImportData', {
    source: 'url', url: 'https://example.com/orders.csv', dataType: 'csv', delimiter: ',', hasHeaders: true,
    columnMappings: [mapping(0, 'Order ID'), mapping(1, 'Customer'), mapping(2, 'Total', { dataType: 'number' })],
    includeHeaders: true, incremental: { enabled: true, keyColumn: 'Order ID' },
    target: { sheetName: '', newSheetName: 'Orders', mode: 'replace' }, saveJob: { name: 'Orders feed' },
  });
  assert.equal(saved.success, true, saved.error);
  const job = rt.callFromClient('getImportJobs').jobs[0];
  const stored = JSON.parse([...rt.state.properties.document].find(([key]) => key.startsWith('DW_JOB_'))[1]);
  assert.equal(stored.target.mode, 'append', 'a new-sheet job that is incremental keeps adding, never replaces');
  assert.deepEqual(stored.incremental, { enabled: true, keyColumn: 'Order ID' });

  body = csv('Order ID,Customer,Total', 'A-1,Ann,10', 'A-2,Bob,20', 'A-3,Cy,30');
  const ran = rt.callFromClient('runImportJob', job.id);
  assert.equal(ran.rowsImported, 1);
  assert.equal(ran.skippedExisting, 2);
  assert.deepEqual(rt.values('Orders').map(r => r[0]), ['Order ID', 'A-1', 'A-2', 'A-3']);
});

test('replacing a sheet asks first, stores an undo point, and undo writes back values and formulas', () => {
  const rt = newRuntime();
  rt.setValues('Sheet1', [['Name', 'Qty', 'Total'], ['Pens', 3, '=B2*2'], ["'007", 4, '=B3*2']]);
  const result = run(rt, 'Order ID,Customer,Total\nA-1,Ann,10', { sheetName: 'Sheet1', mode: 'replace' });
  assert.equal(result.success, true, result.error);
  assert.equal(result.undoAvailable, true);
  assert.match(rt.state.alerts.at(-1).prompt, /Sheet1 — 3 rows/);
  assert.deepEqual(rt.values('Sheet1'), [['Order ID', 'Customer', 'Total'], ['A-1', 'Ann', 10]]);

  const undone = plain(rt.callFromClient('undoLastOperation'));
  assert.equal(undone.success, true, undone.error);
  assert.deepEqual(rt.values('Sheet1').slice(0, 3).map(r => r.slice(0, 2)), [['Name', 'Qty'], ['Pens', 3], ['007', 4]], 'text with leading zeros comes back as text');
  assert.deepEqual(plain(rt.formulas('Sheet1')).map(f => f.formula), ['=B2*2', '=B3*2']);
  assert.match(plain(rt.callFromClient('undoLastOperation')).error, /nothing left to undo/);
  assert.equal(rt.spreadsheet._activeSheet._name, 'Sheet1');
});

test('declining the confirmation leaves the sheet alone and records no failed import', () => {
  const rt = newRuntime({ uiResponses: { alert: 'NO' } });
  const result = run(rt, ORDERS, { sheetName: 'Sheet1', mode: 'replace' });
  assert.equal(result.success, false);
  assert.equal(result.cancelled, true);
  assert.match(result.error, /No data was changed/);
  assert.deepEqual(rt.values('Sheet1'), [['My notes'], ['keep']]);
  assert.equal(rt.callFromClient('getImportHistory').entries.length, 0);
  assert.equal(rt.callFromClient('getUndoHistory').snapshots.length, 0);
});

test('adding rows is undone by removing exactly those rows; a new sheet is deleted again; an overwritten block is restored', () => {
  const rt = newRuntime();
  assert.equal(run(rt, ORDERS, { sheetName: '', newSheetName: 'Orders', mode: 'replace' }).undoAvailable, true);
  assert.deepEqual(rt.sheetNames(), ['Sheet1', 'Orders', '__DataWrangler_Undo']);
  assert.equal(rt.callFromClient('undoLastOperation').success, true);
  assert.deepEqual(rt.sheetNames(), ['Sheet1', '__DataWrangler_Undo'], 'the sheet the import created is gone');

  rt.setValues('Sheet1', [['Order ID', 'Customer', 'Total'], ['A-0', 'Zed', 5]]);
  const added = run(rt, csv('Order ID,Customer,Total', 'A-1,Ann,10', 'A-2,Bob,20'), { sheetName: 'Sheet1', mode: 'append' });
  assert.equal(added.rowsImported, 2);
  assert.equal(rt.values('Sheet1').length, 4);
  assert.equal(rt.callFromClient('undoLastOperation').success, true);
  assert.deepEqual(rt.values('Sheet1'), [['Order ID', 'Customer', 'Total'], ['A-0', 'Zed', 5]]);

  rt.setValues('Sheet1', [['k1', 'k2', 'k3', 'k4'], ['a', 'b', 'c', 'd'], ['e', 'f', 'g', 'h']]);
  const over = run(rt, csv('Order ID,Customer,Total', 'A-1,Ann,10'), { sheetName: 'Sheet1', mode: 'cell', startRow: 2, startCol: 2 }, { includeHeaders: false });
  assert.equal(over.success, true, over.error);
  assert.deepEqual(rt.values('Sheet1')[1], ['a', 'A-1', 'Ann', 10]);
  assert.equal(rt.callFromClient('undoLastOperation').success, true);
  assert.deepEqual(rt.values('Sheet1')[1], ['a', 'b', 'c', 'd'], 'the cells the import overwrote are back');
});

test('Undo Last Import in the menu reverses the last import and says so; scheduled runs store no undo point', () => {
  const rt = newRuntime({ fetch: () => ({ code: 200, body: 'k,v\nx,1\n' }) });
  run(rt, ORDERS, { sheetName: '', newSheetName: 'Orders', mode: 'replace' });
  rt.call('undoLastImportFromMenu');
  assert.match(rt.state.alerts.at(-1).prompt, /Restored|removed|deleted|Undo/i);
  assert.ok(!rt.sheetNames().includes('Orders'));
  rt.call('undoLastImportFromMenu');
  assert.match(rt.state.alerts.at(-1).prompt, /nothing left to undo/);

  const saved = rt.callFromClient('processAndImportData', {
    source: 'url', url: 'https://example.com/kv.csv', dataType: 'csv', delimiter: ',', hasHeaders: true,
    columnMappings: [mapping(0, 'k'), mapping(1, 'v', { dataType: 'integer' })], includeHeaders: true,
    target: { sheetName: '', newSheetName: 'KV', mode: 'replace' }, saveJob: { name: 'kv' },
  });
  assert.equal(saved.success, true, saved.error);
  const before = rt.callFromClient('getUndoHistory').snapshots.length;
  const job = rt.callFromClient('getImportJobs').jobs[0];
  rt.callFromClient('setupScheduledImport', job.id, { frequency: 'hourly', everyHours: 1 });
  const stored = [...rt.state.properties.document].find(([key]) => key.startsWith('DW_JOB_'));
  const record = JSON.parse(stored[1]);
  record.lastRun = new Date(Date.now() - 3 * 3600 * 1000).toISOString();
  record.schedule.since = record.lastRun;
  rt.state.properties.document.set(stored[0], JSON.stringify(record));
  const alertsBefore = rt.state.alerts.length;
  rt.call('scheduledImport', {});
  assert.equal(rt.callFromClient('getImportHistory').entries[0].trigger, 'scheduled');
  assert.equal(rt.callFromClient('getUndoHistory').snapshots.length, before, 'a scheduled run stores no undo point');
  assert.equal(rt.state.alerts.length, alertsBefore, 'and asks nothing: there is no window');
});

test('the undo sheet is hidden, never offered as a destination, and refused by name', () => {
  const rt = newRuntime();
  run(rt, ORDERS, { sheetName: '', newSheetName: 'Orders', mode: 'replace' });
  assert.equal(rt.eval(`SpreadsheetApp.getActive().getSheetByName('__DataWrangler_Undo').isSheetHidden()`), true);
  const targets = plain(rt.callFromClient('getImportTargets'));
  assert.deepEqual(targets.sheets, ['Sheet1', 'Orders']);
  assert.match(run(rt, ORDERS, { sheetName: '__DataWrangler_Undo', mode: 'replace' }).error, /kept by DataWrangler for undo/);
  assert.match(run(rt, ORDERS, { sheetName: '', newSheetName: '__mine', mode: 'replace' }).error, /kept by DataWrangler for undo/);
});

test('undo times are in the spreadsheet time zone', () => {
  const rt = newRuntime({ timeZone: 'Asia/Tokyo' });
  run(rt, ORDERS, { sheetName: '', newSheetName: 'Orders', mode: 'replace' });
  const snapshot = plain(rt.callFromClient('getUndoHistory')).snapshots[0];
  const tokyo = new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Tokyo', year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', hourCycle: 'h23' }).format(new Date());
  assert.equal(snapshot.created, tokyo.replace(', ', ' '));
  assert.equal(snapshot.label, 'Import into "Orders"');
});
