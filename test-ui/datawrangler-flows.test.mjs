// Browser test of the DataWrangler import wizard with real data: the four steps, a column named like an
// HTML tag, mapping edits, import into a new sheet, mapping templates (saved, then applied to a file whose
// columns moved), incremental import with its preview, replacing a sheet after a confirmation, and undo from
// the sidebar. The generic ui.test.mjs starts every page on an empty spreadsheet and clicks buttons only.
//
// Requires Playwright with Chromium: npx playwright install chromium
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { fileURLToPath } from 'node:url';
import { createAddonRuntime } from '../tools/gas-mock/index.mjs';
import { loadPlaywright, bridgeScript } from '../tools/ui-harness.mjs';

const SRC = fileURLToPath(new URL('../src/', import.meta.url));
const pw = loadPlaywright();
const CHICAGO = 'America/Chicago';

const ORDERS = [
  'Order ID,Placed,Total,<img src=x onerror=alert(1)>',
  'A-1,15/01/2024,"1,250.00",x',
  'A-2,03/02/2024,980,y',
  'A-3,20/03/2024,N/A,=1+1',
].join('\n');

async function openUi(browser, rt, ui, { width = 300, height = 2600 } = {}) {
  const page = await browser.newPage({ viewport: { width, height } });
  const errors = [];
  page.on('pageerror', e => errors.push(`page error: ${e.message}`));
  page.on('console', m => m.type() === 'error' && !/Failed to load resource|net::ERR/.test(m.text()) && errors.push(`console.error: ${m.text()}`));
  page.on('dialog', d => {
    errors.push(`unexpected browser dialog: ${d.message()}`);
    d.dismiss();
  });
  await page.route('**/*', route => (/^(data|blob|about):/.test(route.request().url()) ? route.continue() : route.abort()));
  let inflight = 0;
  await page.exposeBinding('__gasCall', async (_source, name, argsJson) => {
    inflight++;
    try {
      const value = rt.callFromClient(name, ...JSON.parse(argsJson));
      for (const p of rt.state.clientProblems.splice(0)) errors.push(`unsendable: ${p.problems.join('; ')}`);
      return JSON.stringify({ ok: true, value: value === undefined ? null : value });
    } catch (e) {
      if (/TypeError|ReferenceError|is not a function|is not defined/.test(`${e.name} ${e.message}`)) errors.push(`server bug: ${name}: ${e.message}`);
      return JSON.stringify({ ok: false, error: e.message });
    } finally {
      inflight--;
    }
  });
  const host = [];
  await page.exposeBinding('__gasHost', async (_source, action) => {
    host.push(action);
  });
  const names = rt.functionNames().filter(n => !n.endsWith('_'));
  await page.setContent(ui.html.replace(/<head[^>]*>/i, m => `${m}<script>${bridgeScript(names)}</script>`), { waitUntil: 'load' });
  const settle = async () => {
    await page.waitForTimeout(150);
    for (let i = 0; i < 100 && inflight > 0; i++) await page.waitForTimeout(50);
    await page.waitForTimeout(250);
  };
  await settle();
  return { page, errors, host, settle };
}

async function analyzePasted(page, settle, text, format = 'csv') {
  await page.click('.source-option[data-source="paste"]');
  await page.click(`.format-option[data-format="${format}"]`);
  await page.fill('#data-input', text);
  await page.click('#next-btn');
  await settle();
}

test('the wizard analyzes, maps, imports into a new sheet and shows the undo hint; markup in a column name stays text', { skip: !pw && 'playwright is not installed', timeout: 240000 }, async () => {
  const rt = createAddonRuntime(SRC, { spreadsheet: { name: 'Shop', sheets: { Sheet1: [['My notes'], ['keep']] } }, timeZone: CHICAGO });
  rt.call('showSidebar');
  const browser = await pw.chromium.launch();
  try {
    const { page, errors, settle } = await openUi(browser, rt, rt.lastUi());
    assert.equal(await page.evaluate(() => document.documentElement.scrollWidth <= 300), true, 'fits the 300 px sidebar');

    await page.click('#next-btn');
    await settle();
    assert.match(await page.textContent('#status-message'), /Paste|Enter|data/i, 'an empty source is explained');

    await analyzePasted(page, settle, ORDERS);
    assert.equal(await page.textContent('#total-rows'), '3');
    assert.equal(await page.textContent('#total-columns'), '4');
    assert.equal(await page.locator('#columns-analysis img').count(), 0, 'the column name is shown as text');
    assert.match(await page.textContent('#columns-analysis'), /<img src=x onerror=alert\(1\)>/);
    await page.click('#next-btn');
    await page.fill('#target-1', 'Order');
    await page.selectOption('#type-3', 'number');
    await page.selectOption('#order-2', 'dmy');
    await page.click('#next-btn');
    await settle();

    await page.fill('#new-sheet-name', 'Orders');
    await page.selectOption('#value-error-handling', 'skip_row');
    await page.click('#import-btn');
    await settle();
    assert.match(await page.textContent('#import-success'), /Imported 2 rows into "Orders"/);
    assert.match(await page.textContent('#import-errors'), /Row 4, Total/);
    assert.match(await page.textContent('#import-undo'), /To reverse this import/);
    const values = rt.values('Orders');
    assert.deepEqual(values[0], ['Order', 'Placed', 'Total', '<img src=x onerror=alert(1)>']);
    assert.deepEqual(values.slice(1).map(r => [r[0], r[2], r[3]]), [['A-1', 1250, 'x'], ['A-2', 980, 'y']]);
    assert.equal(rt.formulas('Orders').length, 0);
    assert.deepEqual(rt.values('Sheet1'), [['My notes'], ['keep']], 'other sheets are untouched');

    // Undo from the sidebar removes the sheet the import created.
    assert.match(await page.textContent('#undo-list'), /Import into "Orders"/);
    await page.click('#undo-list >> text=Undo this');
    await settle();
    assert.match(await page.textContent('#undo-status'), /Restored|Removed|Deleted|deleted|removed|Undone/i);
    assert.ok(!rt.sheetNames().includes('Orders'));
    assert.deepEqual(errors, []);
  } finally {
    await browser.close();
  }
});

test('a mapping template is saved, then applied to a file whose columns moved; unknown columns are excluded and reported', { skip: !pw && 'playwright is not installed', timeout: 240000 }, async () => {
  const rt = createAddonRuntime(SRC, { spreadsheet: { name: 'Shop', sheets: { Sheet1: [['x']] } }, timeZone: CHICAGO });
  rt.call('showSidebar');
  const browser = await pw.chromium.launch();
  try {
    const { page, errors, settle } = await openUi(browser, rt, rt.lastUi());
    await analyzePasted(page, settle, 'Order ID,Customer,Total\nA-1,ann,10\nA-2,bob,20');
    await page.click('#next-btn');
    await page.fill('#target-2', 'Buyer');
    await page.selectOption('#type-3', 'number');
    await page.fill('#template-name', 'Shop export <b>v1</b>');
    await page.fill('#template-description', 'Order export');
    await page.click('#template-save-btn');
    await settle();
    assert.match(await page.textContent('#template-status'), /Saved mapping template "Shop export <b>v1<\/b>"/);
    assert.equal(await page.locator('#template-status b').count(), 0, 'the name is shown as text');
    assert.match(await page.textContent('#template-picker'), /Shop export <b>v1<\/b> \(3 columns\)/);

    // A new file: Total first, Customer renamed in case, a new column, Order ID last.
    await page.click('#prev-btn');
    await page.click('#prev-btn');
    await analyzePasted(page, settle, 'total,CUSTOMER,Region,order id\n30,cy,west,A-3\n40,dee,east,A-4');
    await page.click('#next-btn');
    await page.click('#template-load-btn');
    await settle();
    const mappings = await page.evaluate(() => columnMappings.map(m => [m.sourceName, m.targetName, m.dataType, m.include]));
    assert.deepEqual(mappings, [
      ['total', 'Total', 'number', true],
      ['CUSTOMER', 'Buyer', 'text', true],
      ['Region', 'Region', 'text', false],
      ['order id', 'Order ID', 'text', true],
    ]);
    assert.match(await page.textContent('#template-status'), /3 of 3 saved columns matched this file\. 1 column of the file is not in the template and is excluded/);
    await page.click('#next-btn');
    await page.fill('#new-sheet-name', 'Orders');
    await page.click('#import-btn');
    await settle();
    assert.deepEqual(rt.values('Orders'), [['Total', 'Buyer', 'Order ID'], [30, 'cy', 'A-3'], [40, 'dee', 'A-4']]);

    await page.click('#template-delete-btn').catch(() => {});
    assert.deepEqual(errors, []);
  } finally {
    await browser.close();
  }
});

test('an incremental import previews what it would add, adds only new rows and says when there is nothing new', { skip: !pw && 'playwright is not installed', timeout: 240000 }, async () => {
  const rt = createAddonRuntime(SRC, { spreadsheet: { name: 'Shop', sheets: { Sheet1: [['x']] } }, timeZone: CHICAGO });
  rt.call('showSidebar');
  const browser = await pw.chromium.launch();
  try {
    const { page, errors, settle } = await openUi(browser, rt, rt.lastUi());
    const first = 'Order ID,Customer\nA-1,ann\nA-2,bob';
    await analyzePasted(page, settle, first);
    await page.click('#next-btn');
    await page.click('#next-btn');
    await page.fill('#new-sheet-name', 'Orders');
    await page.check('#incremental-enabled');
    await page.fill('#incremental-key', 'Order ID');
    await page.click('#import-btn');
    await settle();
    assert.match(await page.textContent('#import-success'), /Imported 2 rows into "Orders"/);
    await page.click('#import-results >> text=Start a New Import');

    await analyzePasted(page, settle, 'Order ID,Customer\nA-2,bob\nA-3,cy\nA-3,cy again\nA-4,dee');
    await page.click('#next-btn');
    await page.click('#next-btn');
    await page.selectOption('#target-sheet', 'Orders');
    await page.check('#incremental-enabled');
    assert.equal(await page.isVisible('#existing-sheet-group'), false, 'write modes are hidden: an incremental import always adds below');
    await page.fill('#incremental-key', 'Order ID');
    await page.click('#incremental-preview-btn');
    await settle();
    assert.match(await page.textContent('#incremental-status'), /2 of 4 incoming rows would be added\. 1 already in "Orders" and 1 repeated within the source would be skipped\. Key: Order ID\./);
    assert.match(await page.textContent('#incremental-result'), /A-3 \| cy/);
    assert.equal(rt.values('Orders').length, 3, 'the preview wrote nothing');

    await page.click('#import-btn');
    await settle();
    assert.match(await page.textContent('#import-success'), /Imported 2 rows .* Skipped 1 already present and 1 repeated within the source/);
    assert.deepEqual(rt.values('Orders').map(r => r[0]), ['Order ID', 'A-1', 'A-2', 'A-3', 'A-4']);

    await page.click('#import-results >> text=Start a New Import');
    await analyzePasted(page, settle, 'Order ID,Customer\nA-1,ann');
    await page.click('#next-btn');
    await page.click('#next-btn');
    await page.selectOption('#target-sheet', 'Orders');
    await page.check('#incremental-enabled');
    await page.fill('#incremental-key', 'Nope');
    await page.click('#incremental-preview-btn');
    await settle();
    assert.match(await page.textContent('#incremental-status'), /No imported column is named "Nope"/);
    await page.fill('#incremental-key', 'Order ID');
    await page.click('#import-btn');
    await settle();
    assert.match(await page.textContent('#import-success'), /Nothing new to import: all 1 incoming row already exists in "Orders"/);
    assert.deepEqual(errors, []);
  } finally {
    await browser.close();
  }
});

test('replacing a sheet asks first; undo from the sidebar brings the old values and formulas back', { skip: !pw && 'playwright is not installed', timeout: 240000 }, async () => {
  const rt = createAddonRuntime(SRC, { spreadsheet: { name: 'Shop', sheets: { Sheet1: [['Name', 'Qty', 'Total'], ['Pens', 3, '=B2*2']] } }, timeZone: CHICAGO });
  rt.call('showSidebar');
  const browser = await pw.chromium.launch();
  try {
    const { page, errors, settle } = await openUi(browser, rt, rt.lastUi());
    await analyzePasted(page, settle, 'a,b\n1,2');
    await page.click('#next-btn');
    await page.click('#next-btn');
    await page.selectOption('#target-sheet', 'Sheet1');
    await page.check('input[name="write-mode"][value="replace"]');
    await page.click('#import-btn');
    await settle();
    assert.match(rt.state.alerts.at(-1).prompt, /Sheet1 — 2 rows/);
    assert.deepEqual(rt.values('Sheet1'), [['a', 'b'], [1, 2]]);
    await page.click('#undo-list >> text=Undo this');
    await settle();
    assert.deepEqual(rt.values('Sheet1')[1].slice(0, 2), ['Pens', 3]);
    assert.equal(rt.formulas('Sheet1')[0].formula, '=B2*2');
    await page.click('#undo-panel >> text=Clear undo history');
    await settle();
    assert.match(await page.textContent('#undo-status'), /Undo history cleared/);
    assert.match(await page.textContent('#undo-list'), /No undo points/);
    assert.deepEqual(errors, []);
  } finally {
    await browser.close();
  }
});
