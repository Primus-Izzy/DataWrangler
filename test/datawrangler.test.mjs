// Unit tests for DataWrangler's server code, run against the in-memory Apps Script mock.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { fileURLToPath } from 'node:url';
import { createAddonRuntime } from '../tools/gas-mock/index.mjs';

const SRC = fileURLToPath(new URL('../src/', import.meta.url));

function newRuntime(options = {}) {
  const rt = createAddonRuntime(SRC, { spreadsheet: { name: 'Data', sheets: { Sheet1: [['My notes'], ['keep']] } }, ...options });
  assert.equal(rt.loadError, null);
  rt.open('FULL');
  return rt;
}

/** Source options as the sidebar sends them for pasted data. */
const pasted = (rawData, extra = {}) => ({ source: 'paste', rawData, dataType: 'auto', delimiter: 'auto', hasHeaders: true, decimalSeparator: '.', ...extra });

/** Mappings that keep every analyzed column with its detected type, like the wizard's defaults. */
const defaultMappings = analysis => analysis.columns.map(column => ({
  sourceIndex: column.index, sourceName: column.name, targetName: column.name, dataType: column.dataType,
  include: true, trim: column.dataType === 'text', dateOrder: column.dateOrder, dateFormat: 'yyyy-mm-dd',
}));

function importPasted(rt, rawData, extra = {}) {
  const analysis = rt.callFromClient('analyzeData', pasted(rawData, extra.source));
  assert.equal(analysis.success, true, analysis.error);
  return rt.callFromClient('processAndImportData', {
    ...pasted(rawData, extra.source), dataType: analysis.format, delimiter: analysis.delimiter || 'auto',
    columnMappings: extra.mappings ? extra.mappings(analysis) : defaultMappings(analysis),
    onValueError: 'use_original', includeHeaders: true, formatHeaders: true,
    target: { sheetName: '', newSheetName: 'Imported data', mode: 'replace' }, ...extra.config,
  });
}

const jobProperty = (rt, name) => [...rt.state.properties.document].find(([key, value]) => key.startsWith('DW_JOB_') && JSON.parse(value).name === name);

test('onOpen builds the add-on menu in AuthMode.NONE, and every item opens a real page', () => {
  const rt = createAddonRuntime(SRC);
  const items = rt.open('NONE');
  assert.deepEqual(items.map(i => i.caption), ['Open Import Wizard', 'Import CSV', 'Import JSON', 'Saved Jobs', 'Import History', 'Undo Last Import', 'About DataWrangler']);
  assert.ok(rt.state.menus.at(-1).isAddon);
  for (const item of items) assert.ok(rt.hasFunction(item.functionName), item.functionName);

  rt.call('showSidebar');
  assert.equal(rt.lastUi().type, 'sidebar');
  assert.match(rt.lastUi().html, /\.wizard-steps/, 'shared styles are included');
  assert.doesNotMatch(rt.lastUi().html, /<\?/, 'no raw scriptlets');
  for (const [fn, title] of [['showSavedJobs', 'Saved Import Jobs'], ['showImportHistory', 'Import History'], ['quickImportJSON', 'Quick Import: JSON']]) {
    rt.call(fn);
    assert.equal(rt.lastUi().type, 'modal');
    assert.equal(rt.lastUi().title, title);
  }
  assert.match(rt.lastUi().html, /data-format="json"/);
  rt.call('showAbout');
  assert.match(rt.state.alerts.at(-1).prompt, /DataWrangler 1\.1/);
});

test('analyzeData detects column types without counting the header as data', () => {
  const rt = newRuntime();
  const csv = 'id,name,zip,joined,amount,active,email,site,room\n' +
    '1,Ann,02134,2024-06-15,"1,234.50",yes,ann@example.com,https://example.com,Room 5\n' +
    '2,Bob,10001,06/20/2024,$99,no,bob@example.com,https://b.example.com,Room 6\n' +
    '3,Cy,90210,2024-07-01,12,y,cy@example.com,http://c.example.com,Building 12\n' +
    '4,Dee,30301,2024-07-02,N/A,n,dee@example.com,https://d.example.com,Room 7\n';
  const analysis = rt.callFromClient('analyzeData', pasted(csv));
  assert.notEqual(analysis, null, 'google.script.run can deliver the result');
  assert.equal(analysis.success, true);
  assert.equal(analysis.totalRows, 4, 'the header row is not a data row');
  assert.equal(analysis.format, 'csv');
  assert.equal(analysis.delimiter, ',');
  const types = Object.fromEntries(analysis.columns.map(c => [c.name, c.dataType]));
  assert.deepEqual(types, { id: 'number', name: 'text', zip: 'text', joined: 'date', amount: 'number', active: 'boolean', email: 'email', site: 'url', room: 'text' });
  const amount = analysis.columns.find(c => c.name === 'amount');
  assert.deepEqual(amount.issues, ['1 value does not look like numbers, for example "N/A".']);
  assert.deepEqual(analysis.preview[0].slice(0, 3), ['1', 'Ann', '02134']);
  assert.ok(rt.sheetNames().length === 1, 'analysis writes nothing');
});

test('CSV variants: tab and semicolon delimiters, decimal commas, no header row, BOM, blank lines and ragged rows', () => {
  const rt = newRuntime();
  const tsv = rt.callFromClient('analyzeData', pasted('﻿name\tqty\tprice\nA\t1\t2.5\n\nB\t2\nC\t3\t4\t9\n'));
  assert.equal(tsv.delimiter, 'tab', 'cells copied from a spreadsheet are tab-separated');
  assert.deepEqual(tsv.headers, ['name', 'qty', 'price', 'Column D'], 'BOM removed, extra cells get a generated name');
  assert.equal(tsv.totalRows, 3, 'blank lines are ignored');
  assert.deepEqual(tsv.preview[1], ['B', '2', '', ''], 'short rows are padded');

  const european = 'name;price;day\nA;12,5;15/06/2024\nB;1.234,75;20/06/2024\n';
  const analysis = rt.callFromClient('analyzeData', pasted(european, { decimalSeparator: ',' }));
  assert.equal(analysis.delimiter, ';');
  assert.deepEqual(analysis.columns.map(c => [c.dataType, c.dateOrder]), [['text', 'mdy'], ['number', 'mdy'], ['date', 'dmy']]);
  const result = importPasted(rt, european, { source: { decimalSeparator: ',' } });
  assert.equal(result.success, true);
  const rows = rt.values('Imported data');
  assert.equal(rows[1][1], 12.5);
  assert.equal(rows[2][1], 1234.75);
  assert.equal(rows[1][2].toISOString(), '2024-06-15T04:00:00.000Z', 'day-first date, midnight in New York');

  const headerless = rt.callFromClient('analyzeData', pasted('1,2\n3,4\n5,6', { hasHeaders: false }));
  assert.deepEqual(headerless.headers, ['Column A', 'Column B']);
  assert.equal(headerless.totalRows, 3, 'the last row is analyzed too');
  assert.match(rt.callFromClient('analyzeData', pasted('a,b,c')).error, /Only a header row was found/);
  assert.match(rt.callFromClient('analyzeData', pasted('   ')).error, /Paste your data/);
});

test('JSON: wrapper objects, nested fields, lists, 0 and false, tables of arrays and friendly errors', () => {
  const rt = newRuntime();
  const json = JSON.stringify({ items: [
    { id: 1, name: 'Ann', score: 0, active: false, address: { city: 'Paris', geo: { lat: 48.85 } }, tags: ['a', 'b'] },
    { id: 2, name: 'Bob', score: 7, active: true, address: { city: 'Rome' }, extra: 'only here' },
  ] });
  const analysis = rt.callFromClient('analyzeData', pasted(json));
  assert.equal(analysis.format, 'json', 'an object starting with { is detected as JSON');
  assert.equal(analysis.jsonStructure, 'items');
  assert.deepEqual(analysis.headers, ['id', 'name', 'score', 'active', 'address.city', 'address.geo.lat', 'tags', 'extra']);
  assert.equal(importPasted(rt, json).success, true);
  assert.deepEqual(rt.values('Imported data').slice(1), [
    [1, 'Ann', 0, false, 'Paris', 48.85, 'a, b', ''],
    [2, 'Bob', 7, true, 'Rome', '', '', 'only here'],
  ], '0 and false are kept, nested objects become columns, lists become text');

  const table = rt.callFromClient('analyzeData', pasted('[["name","age"],["Ann",31],["Bob",0]]'));
  assert.deepEqual([table.headers, table.totalRows], [['name', 'age'], 2]);
  assert.deepEqual(rt.callFromClient('analyzeData', pasted('[1,2]')).headers, ['value']);
  assert.match(rt.callFromClient('analyzeData', pasted('{oops', { dataType: 'json' })).error, /not valid JSON/);
  assert.match(rt.callFromClient('analyzeData', pasted('[]')).error, /No records found/);
});

test('import writes typed values to a new sheet; dates use the spreadsheet time zone and text stays text', () => {
  const rt = newRuntime({ timeZone: 'America/Los_Angeles' });
  const csv = 'id,joined,amount,active,zip,note\n1,2024-06-15,"1,250.00",yes,02134,=SUM(1;2)\n2,06/20/2024,99,no,10001,TRUE\n3,2024-07-01 14:30,5%,y,90210,Room 5\n';
  const result = importPasted(rt, csv, { config: { autoResize: true } });
  assert.equal(result.success, true, result.error);
  assert.equal(result.rowsImported, 3, 'the header is not counted as an imported row');
  assert.equal(result.sheetName, 'Imported data');
  assert.equal(result.range, 'A1:F4');
  const rows = rt.values('Imported data');
  assert.deepEqual(rows[0], ['id', 'joined', 'amount', 'active', 'zip', 'note']);
  assert.equal(rows[1][1].toISOString(), '2024-06-15T07:00:00.000Z', 'midnight in Los Angeles, not UTC');
  assert.equal(rows[2][1].toISOString(), '2024-06-20T07:00:00.000Z');
  assert.equal(rows[3][1].toISOString(), '2024-07-01T21:30:00.000Z');
  assert.deepEqual(rows.slice(1).map(r => r[2]), [1250, 99, 0.05], '"1,250.00" is 1250, not 1');
  assert.deepEqual(rows.slice(1).map(r => r[3]), [true, false, true]);
  assert.deepEqual(rows.slice(1).map(r => r[4]), ['02134', '10001', '90210'], 'leading zeros are kept');
  assert.deepEqual(rows.slice(1).map(r => r[5]), ['=SUM(1;2)', 'TRUE', 'Room 5'], 'formula-like and TRUE text stays text');
  assert.deepEqual(rt.formulas('Imported data'), [], 'no formula was created from the data');
  const sheet = rt.sheet('Imported data');
  assert.equal(sheet._fmt(2, 2).numberFormat, 'yyyy-mm-dd');
  assert.equal(sheet._fmt(1, 1).fontWeight, 'bold');
  assert.equal(sheet.getFrozenRows(), 1);
  assert.deepEqual(rt.values('Sheet1'), [['My notes'], ['keep']], 'existing sheets are untouched');
});

test('values that do not match the type: skip the row, keep the original or use the default; every problem is reported', () => {
  const csv = 'name,amount,when,count,flag\nAnn,10,2024-01-02,3,yes\nBob,12abc,2024-01-03,4,no\nCy,30,not a date,2.5,maybe\nDee,,2024-01-05,6,y\n';
  const mappings = () => [
    { sourceIndex: 0, sourceName: 'name', targetName: 'name', dataType: 'text', include: true },
    { sourceIndex: 1, sourceName: 'amount', targetName: 'amount', dataType: 'number', include: true, defaultValue: '0' },
    { sourceIndex: 2, sourceName: 'when', targetName: 'when', dataType: 'date', include: true },
    { sourceIndex: 3, sourceName: 'count', targetName: 'count', dataType: 'integer', include: true },
    { sourceIndex: 4, sourceName: 'flag', targetName: 'flag', dataType: 'boolean', include: true },
  ];
  const run = (onValueError, extra = {}) => {
    const rt = newRuntime();
    const result = importPasted(rt, csv, { mappings: () => mappings().map(m => ({ ...m, ...(extra[m.sourceName] || {}) })), config: { onValueError } });
    return { rt, result, rows: result.success ? rt.values('Imported data').slice(1) : [] };
  };

  const skipped = run('skip_row');
  assert.equal(skipped.result.skippedRows, 2);
  assert.deepEqual(skipped.result.errors, ['Row 3, amount: "12abc" is not a number', 'Row 4, when: "not a date" is not a recognized date']);
  assert.deepEqual(skipped.rows.map(r => r[0]), ['Ann', 'Dee'], 'whole rows are skipped, never single cells');
  assert.ok(skipped.rows.every(r => r.length === 5));
  assert.equal(skipped.rows[1][1], 0, 'an empty value gets the default');

  const kept = run('use_original');
  assert.equal(kept.result.errorCount, 4);
  assert.deepEqual(kept.rows.map(r => [r[1], r[3], r[4]]), [[10, 3, true], ['12abc', 4, false], [30, '2.5', 'maybe'], [0, 6, true]]);
  assert.equal(kept.rows[2][2], 'not a date');

  const defaults = run('use_default');
  assert.deepEqual(defaults.rows.map(r => r[1]), [10, 0, 30, 0]);
  assert.equal(defaults.rows[2][2], '', 'no default: the cell is left empty');

  const required = run('skip_row', { amount: { required: true } });
  assert.match(required.result.errors.at(-1), /Row 5, amount: a value is required but the cell is empty/);

  const rt = newRuntime();
  const none = importPasted(rt, 'n\nx\ny', { mappings: () => [{ sourceIndex: 0, sourceName: 'n', targetName: 'n', dataType: 'number', include: true }], config: { onValueError: 'skip_row' } });
  assert.match(none.error, /No rows were imported: all 2 rows/);
  assert.deepEqual(rt.sheetNames(), ['Sheet1'], 'nothing is written when every row fails');
});

test('mappings: excluded and renamed columns, fixed values, text options, date order and format, lookup by column name', () => {
  const rt = newRuntime();
  const csv = 'first,last,joined,secret\n  ann  ,LEE,05/06/2024,x\nbob,CHAN,07/08/2024,y\n';
  const result = importPasted(rt, csv, {
    mappings: () => [
      { sourceIndex: 1, sourceName: 'last', targetName: 'Surname', dataType: 'text', include: true, textCase: 'lower', findText: 'ch', replaceText: 'Ch' },
      { sourceIndex: 0, sourceName: 'first', targetName: 'Given name', dataType: 'text', include: true, trim: true, textCase: 'upper' },
      { sourceIndex: 2, sourceName: 'joined', targetName: 'Joined', dataType: 'date', include: true, dateOrder: 'dmy', dateFormat: 'mmm d, yyyy' },
      { sourceIndex: 3, sourceName: 'secret', targetName: 'secret', dataType: 'text', include: false },
      { sourceIndex: -1, sourceName: '', targetName: 'Source', dataType: 'text', include: true, defaultValue: 'CRM export' },
      { sourceIndex: 9, sourceName: 'gone', targetName: 'Gone', dataType: 'text', include: true },
    ],
  });
  assert.equal(result.success, true, result.error);
  assert.deepEqual(result.warnings, ['Column "gone" was not found in the data, so "Gone" is empty.']);
  const rows = rt.values('Imported data');
  assert.deepEqual(rows[0], ['Surname', 'Given name', 'Joined', 'Source', 'Gone']);
  assert.deepEqual(rows[1].slice(0, 2), ['lee', 'ANN']);
  assert.equal(rows[2][0], 'chan', 'find and replace runs before the letter case');
  assert.equal(rows[1][2].toISOString(), '2024-06-05T04:00:00.000Z', '05/06/2024 read day-first');
  assert.deepEqual(rows.slice(1).map(r => r[3]), ['CRM export', 'CRM export']);
  assert.equal(rt.sheet('Imported data')._fmt(2, 3).numberFormat, 'mmm d, yyyy');

  // A saved mapping finds its column by name when the source columns move.
  const moved = importPasted(rt, 'joined,first\n2024-01-01,Zoe\n', {
    mappings: () => [{ sourceIndex: 0, sourceName: 'first', targetName: 'first', dataType: 'text', include: true }],
  });
  assert.equal(moved.success, true);
  assert.deepEqual(rt.values(moved.sheetName), [['first'], ['Zoe']]);
});

test('destinations: replace, append below the data, start cell, unique sheet names, and big imports grow the sheet', () => {
  const rt = newRuntime({ spreadsheet: { name: 'Data', sheets: { Sheet1: [['keep']], Orders: [['Name', 'Qty'], ['Old', 1]] } } });
  const two = () => [
    { sourceIndex: 0, sourceName: 'name', targetName: 'Name', dataType: 'text', include: true },
    { sourceIndex: 1, sourceName: 'qty', targetName: 'Qty', dataType: 'number', include: true },
  ];
  const into = (csv, target) => importPasted(rt, csv, { mappings: two, config: { target } });

  assert.equal(into('name,qty\nNew,2\n', { sheetName: 'Orders', mode: 'append' }).range, 'A3:B3');
  assert.deepEqual(rt.values('Orders'), [['Name', 'Qty'], ['Old', 1], ['New', 2]], 'no second header row');
  assert.equal(into('name,qty\nCell,3\n', { sheetName: 'Orders', mode: 'cell', startRow: 6, startCol: 4 }).range, 'D6:E7');
  assert.deepEqual(rt.values('Orders')[6], ['', '', '', 'Cell', 3]);
  into('name,qty\nFresh,4\n', { sheetName: 'Orders', mode: 'replace' });
  assert.deepEqual(rt.values('Orders'), [['Name', 'Qty'], ['Fresh', 4]]);
  assert.match(into('name,qty\nX,1\n', { sheetName: 'Orders', mode: 'cell', startRow: 0, startCol: 1 }).error, /Start row must be a whole number/);
  assert.equal(into('name,qty\nX,1\n', { sheetName: '', newSheetName: 'Orders', mode: 'replace' }).sheetName, 'Orders (2)');
  assert.deepEqual(rt.values('Sheet1'), [['keep']]);

  let big = 'name,qty\n';
  for (let i = 0; i < 1500; i++) big += `item ${i},${i}\n`;
  const result = into(big, { sheetName: '', newSheetName: 'Big', mode: 'replace' });
  assert.equal(result.rowsImported, 1500);
  assert.equal(rt.values('Big').length, 1501, 'rows beyond the 1,000-row default sheet are added');
  const wide = Array.from({ length: 30 }, (_, i) => `c${i}`).join(',') + '\n' + Array.from({ length: 30 }, (_, i) => i).join(',');
  assert.equal(importPasted(rt, wide).range, 'A1:AD2', 'columns beyond Z are added');
});

test('URL import fetches every record with the request headers and explains HTTP errors', () => {
  let response = { code: 200, body: JSON.stringify({ results: Array.from({ length: 25 }, (_, i) => ({ id: i + 1, city: `City ${i + 1}` })) }) };
  const rt = newRuntime({ fetch: () => response });
  const source = { source: 'url', url: 'https://api.example.com/cities', headers: { Authorization: 'Bearer test-token' }, dataType: 'auto', delimiter: 'auto', hasHeaders: true };
  const analysis = rt.callFromClient('analyzeData', source);
  assert.deepEqual([analysis.format, analysis.totalRows, analysis.sourceLabel], ['json', 25, 'https://api.example.com/cities']);
  assert.deepEqual(JSON.parse(JSON.stringify(rt.state.fetches[0].headers)), { Authorization: 'Bearer test-token' });
  const result = rt.callFromClient('processAndImportData', { ...source, dataType: 'json', columnMappings: defaultMappings(analysis), target: { sheetName: '', newSheetName: 'Cities' } });
  assert.equal(result.rowsImported, 25, 'all records are imported, not only the preview');
  assert.equal(rt.values('Cities').length, 26);

  response = { code: 404, body: '<html><body><h1>Not found</h1></body></html>' };
  assert.equal(rt.callFromClient('analyzeData', source).error, 'The URL returned HTTP 404: Not found');
  assert.match(rt.callFromClient('analyzeData', { ...source, url: 'ftp://example.com/file.csv' }).error, /starts with http/);
  assert.match(rt.callFromClient('analyzeData', { ...source, headers: '{not json' }).error, /Request headers must be JSON/);
});

test('saved jobs keep request headers on the server, fetch fresh data when run, and record failures', () => {
  let response = { code: 200, body: 'sku,price\nA-1,19.99\nB-2,5\n' };
  const rt = newRuntime({ fetch: () => response });
  const config = {
    source: 'url', url: 'https://example.com/products.csv', headers: { 'X-Api-Key': 'test-key' }, dataType: 'csv', delimiter: ',', hasHeaders: true,
    columnMappings: [
      { sourceIndex: 0, sourceName: 'sku', targetName: 'SKU', dataType: 'text', include: true },
      { sourceIndex: 1, sourceName: 'price', targetName: 'Price', dataType: 'number', include: true },
    ],
    target: { sheetName: '', newSheetName: 'Products', mode: 'replace' }, saveJob: { name: 'Products feed', description: 'Nightly prices' },
  };
  const saved = rt.callFromClient('processAndImportData', config);
  assert.match(saved.message, /Saved as job "Products feed"/);
  const stored = JSON.parse(jobProperty(rt, 'Products feed')[1]);
  assert.deepEqual(stored.headers, { 'X-Api-Key': 'test-key' }, 'kept with the job for scheduled runs');
  assert.equal(stored.target.sheetName, 'Products');

  const listed = rt.callFromClient('getImportJobs');
  assert.notEqual(listed, null);
  assert.equal(listed.jobs.length, 1);
  assert.doesNotMatch(JSON.stringify(listed), /test-key/, 'header values never reach the page');
  assert.equal(listed.jobs[0].requestHeaderCount, 1);
  assert.equal(listed.jobs[0].lastStatus, 'success');

  response = { code: 200, body: 'sku,price\nC-3,7\n' };
  const run = rt.callFromClient('runImportJob', listed.jobs[0].id);
  assert.equal(run.success, true);
  assert.deepEqual(rt.values('Products'), [['SKU', 'Price'], ['C-3', 7]], 'the job replaces the sheet with fresh data');
  assert.deepEqual(JSON.parse(JSON.stringify(rt.state.fetches.at(-1).headers)), { 'X-Api-Key': 'test-key' });

  response = { code: 500, body: 'Server exploded' };
  assert.equal(rt.callFromClient('runImportJob', listed.jobs[0].id).error, 'The URL returned HTTP 500: Server exploded');
  const failed = rt.callFromClient('getImportJobs').jobs[0];
  assert.equal(failed.lastStatus, 'error');
  assert.match(failed.lastMessage, /HTTP 500/);
  assert.deepEqual(rt.values('Products'), [['SKU', 'Price'], ['C-3', 7]], 'a failed run leaves the sheet as it was');

  response = { code: 200, body: 'sku,price\nD-4,1\n' };
  assert.match(rt.callFromClient('processAndImportData', config).message, /Job "Products feed" updated/);
  assert.equal(rt.callFromClient('getImportJobs').jobs.length, 1, 'saving under the same name updates the job');
  assert.match(rt.callFromClient('processAndImportData', { ...pasted('a\n1'), columnMappings: config.columnMappings.slice(0, 1), saveJob: { name: 'Pasted' } }).error, /only be saved for imports from a URL/);
  assert.match(rt.callFromClient('runImportJob', 'missing-id').error, /no longer exists/);
});

test('schedules share one hourly trigger per spreadsheet, which is removed with the last schedule', () => {
  const rt = newRuntime({ fetch: () => ({ code: 200, body: 'a\n1\n' }) });
  for (const name of ['Alpha', 'Beta']) {
    rt.callFromClient('processAndImportData', { source: 'url', url: `https://example.com/${name}.csv`, dataType: 'csv', delimiter: ',', columnMappings: [{ sourceIndex: 0, sourceName: 'a', targetName: 'a', dataType: 'number', include: true }], target: { sheetName: '', newSheetName: name }, saveJob: { name } });
  }
  const [alpha, beta] = rt.callFromClient('getImportJobs').jobs;
  const daily = rt.callFromClient('setupScheduledImport', alpha.id, { frequency: 'daily', hour: 6 });
  assert.equal(daily.message, 'Job "Alpha" scheduled: Daily at 06:00.');
  assert.match(daily.job.nextRunText, /^after \d{4}-\d{2}-\d{2} 06:00$/);
  assert.equal(rt.callFromClient('setupScheduledImport', beta.id, { frequency: 'weekly', hour: 9, weekDay: 5 }).job.scheduleText, 'Weekly on Friday at 09:00');
  assert.equal(rt.state.triggers.length, 1, 'add-ons may have one time-driven trigger per user and document');
  assert.equal(rt.state.triggers[0].getHandlerFunction(), 'scheduledImport');
  assert.equal(rt.state.triggers[0]._spec.everyHours, 1);
  assert.equal(rt.state.properties.user.get('DW_TRIGGER_mock-active-spreadsheet'), rt.state.triggers[0].getUniqueId());

  assert.match(rt.callFromClient('setupScheduledImport', alpha.id, { frequency: 'hourly', everyHours: 3 }).error, /every 1, 2, 4, 6, 8 or 12 hours/);
  assert.match(rt.callFromClient('setupScheduledImport', alpha.id, { frequency: 'daily', hour: 24 }).error, /hour of the day/);
  assert.match(rt.callFromClient('setupScheduledImport', alpha.id, { frequency: 'monthly', hour: 1 }).error, /Unknown schedule/);

  assert.match(rt.callFromClient('setupScheduledImport', alpha.id, { frequency: 'none' }).message, /Schedule removed/);
  assert.equal(rt.state.triggers.length, 1, 'Beta is still scheduled');
  assert.equal(rt.callFromClient('deleteImportJob', beta.id).success, true);
  assert.equal(rt.state.triggers.length, 0, 'no scheduled job is left, so the trigger is deleted');
  assert.equal(rt.state.properties.user.size, 0);
});

test('scheduled runs start only due jobs, judged in the spreadsheet time zone', () => {
  const zone = 'America/New_York';
  const runs = {};
  const rt = newRuntime({ timeZone: zone, fetch: url => {
    const name = url.split('/').pop();
    runs[name] = (runs[name] || 0) + 1;
    return { code: 200, body: `name\n${name} run ${runs[name]}\n` };
  } });
  const due = (schedule, lastRun, now) => rt.call('isJobDue_', { schedule: { since: '2024-06-01T00:00:00Z', ...schedule }, lastRun }, new Date(now), zone);
  // Daily at 06:00 New York (10:00 UTC in June).
  assert.equal(due({ frequency: 'daily', hour: 6 }, '2024-06-14T10:30:00Z', '2024-06-15T09:30:00Z'), false, 'before 06:00');
  assert.equal(due({ frequency: 'daily', hour: 6 }, '2024-06-14T10:30:00Z', '2024-06-15T10:10:00Z'), true, 'after 06:00');
  assert.equal(due({ frequency: 'daily', hour: 6 }, '2024-06-15T10:05:00Z', '2024-06-15T15:00:00Z'), false, 'already ran today');
  assert.equal(due({ frequency: 'daily', hour: 6, since: '2024-06-15T14:00:00Z' }, null, '2024-06-15T15:00:00Z'), false, 'scheduled after 06:00: first run tomorrow');
  // Weekly on Monday (2024-06-17) at 09:00.
  assert.equal(due({ frequency: 'weekly', hour: 9, weekDay: 1 }, '2024-06-10T13:30:00Z', '2024-06-16T14:00:00Z'), false, 'Sunday');
  assert.equal(due({ frequency: 'weekly', hour: 9, weekDay: 1 }, '2024-06-10T13:30:00Z', '2024-06-17T13:20:00Z'), true, 'Monday 09:20');
  assert.equal(due({ frequency: 'weekly', hour: 9, weekDay: 1 }, '2024-06-10T13:30:00Z', '2024-06-18T02:00:00Z'), true, 'a missed run catches up');
  assert.equal(due({ frequency: 'hourly', everyHours: 4 }, '2024-06-15T10:00:00Z', '2024-06-15T13:50:00Z'), true);
  assert.equal(due({ frequency: 'hourly', everyHours: 4 }, '2024-06-15T10:00:00Z', '2024-06-15T13:30:00Z'), false);

  for (const name of ['Due', 'Later']) {
    rt.callFromClient('processAndImportData', { source: 'url', url: `https://example.com/${name}`, dataType: 'csv', delimiter: ',', columnMappings: [{ sourceIndex: 0, sourceName: 'name', targetName: 'name', dataType: 'text', include: true }], target: { sheetName: '', newSheetName: name }, saveJob: { name } });
    rt.callFromClient('setupScheduledImport', rt.callFromClient('getImportJobs').jobs.find(j => j.name === name).id, { frequency: 'daily', hour: 6 });
  }
  const [key, value] = jobProperty(rt, 'Due');
  rt.state.properties.document.set(key, JSON.stringify({ ...JSON.parse(value), lastRun: '2020-01-01T00:00:00Z', schedule: { frequency: 'daily', hour: 6, since: '2020-01-01T00:00:00Z' } }));
  rt.call('scheduledImport', { triggerUid: rt.state.triggers[0].getUniqueId() });
  assert.deepEqual(rt.values('Due'), [['name'], ['Due run 2']], 'the due job fetched fresh data');
  assert.deepEqual(rt.values('Later'), [['name'], ['Later run 1']], 'a job that is not due is not run');
  rt.call('scheduledImport', { triggerUid: rt.state.triggers[0].getUniqueId() });
  assert.deepEqual(rt.values('Due'), [['name'], ['Due run 2']], 'a job runs once per scheduled time');
  const [latest] = rt.callFromClient('getImportHistory').entries;
  assert.deepEqual([latest.trigger, latest.jobName, latest.success], ['scheduled', 'Due', true]);

  // A trigger left over after every schedule was removed deletes itself.
  for (const job of rt.callFromClient('getImportJobs').jobs) rt.callFromClient('setupScheduledImport', job.id, { frequency: 'none' });
  const orphan = rt.eval("ScriptApp.newTrigger('scheduledImport').timeBased().everyHours(1).create()");
  rt.call('scheduledImport', { triggerUid: orphan.getUniqueId() });
  assert.equal(rt.state.triggers.length, 0);
});

test('import history: newest first, times in the spreadsheet time zone, the last 50 kept, failures included', () => {
  const rt = newRuntime({ timeZone: 'Asia/Tokyo' });
  assert.deepEqual(rt.callFromClient('getImportHistory').entries, []);
  rt.callFromClient('processAndImportData', { ...pasted('a\n1'), columnMappings: [] });
  for (let i = 1; i <= 55; i++) rt.callFromClient('quickImport', { dataType: 'csv', rawData: `n\n${i}` });
  const history = rt.callFromClient('getImportHistory');
  assert.notEqual(history, null);
  assert.equal(history.entries.length, 50);
  assert.equal(history.timeZone, 'Asia/Tokyo');
  assert.match(history.entries[0].message, /CSV import \(55\)/, 'newest first');
  const entry = history.entries[0];
  assert.deepEqual([entry.trigger, entry.success, entry.rowsImported, entry.sourceLabel], ['quick', true, 1, 'Pasted data']);
  const expected = new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Tokyo', year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', hourCycle: 'h23' }).format(new Date(entry.time)).replace(', ', ' ');
  assert.equal(entry.timeText, expected);
  assert.equal([...rt.state.properties.document.keys()].filter(k => k.startsWith('DW_LOG_')).length, 50, 'older entries are deleted');

  const failing = newRuntime();
  failing.callFromClient('processAndImportData', { ...pasted('a\n1'), columnMappings: [] });
  const [failure] = failing.callFromClient('getImportHistory').entries;
  assert.deepEqual([failure.success, failure.message], [false, 'Choose at least one column to import.']);
  assert.equal(failing.callFromClient('clearImportHistory').message, '1 entry deleted.');
  assert.deepEqual(failing.callFromClient('getImportHistory').entries, []);
});

test('quick import: a new sheet named after the file, detected types, mismatches kept as they are', () => {
  const rt = newRuntime();
  const result = rt.callFromClient('quickImport', { dataType: 'csv', fileName: 'leads.csv', rawData: 'Lead,Value,Next call\nAcme,"2,500",2024-08-01\nGlobex,n/a,2024-08-03\nInitech,800,2024-08-05\nUmbrella,1200,2024-08-07\n' });
  assert.equal(result.success, true, result.error);
  assert.equal(result.sheetName, 'leads');
  assert.deepEqual(result.errors, ['Row 3, Value: "n/a" is not a number']);
  const rows = rt.values('leads');
  assert.deepEqual(rows.slice(1).map(r => r[1]), [2500, 'n/a', 800, 1200]);
  assert.equal(rows[1][2].toISOString(), '2024-08-01T04:00:00.000Z');
  const json = rt.callFromClient('quickImport', { dataType: 'json', rawData: '[{"a":1},{"a":2}]' });
  assert.equal(json.sheetName, 'JSON import');
  assert.match(rt.callFromClient('quickImport', { dataType: 'csv', rawData: '' }).error, /Paste your data/);
});
