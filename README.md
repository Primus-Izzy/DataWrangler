# DataWrangler

Import CSV and JSON data into Google Sheets from pasted text, a file or a URL, with automatic type detection, column mapping, error handling, incremental imports, undo and scheduled re-imports.

**Author:** [Isreal Oyarinde](https://github.com/Primus-Izzy) · **Repository:** https://github.com/Primus-Izzy/DataWrangler · **Website:** https://primus-izzy.github.io/DataWrangler/

## Features

- **Import Wizard** (sidebar) in four steps: data source, analysis, column mapping, import.
- **Three sources**: paste CSV or JSON (including cells copied from another spreadsheet), upload a `.csv`, `.tsv`, `.txt` or `.json` file up to 10 MB, or fetch a URL (GET request, with optional request headers such as an API key).
- **Format detection**: CSV or JSON is detected automatically. For CSV the delimiter (comma, semicolon, tab or pipe) is detected, with options for the decimal separator (`1,234.56` or `1.234,56`) and whether the first row holds column names. Blank lines are ignored and short rows are padded.
- **JSON support**: lists of records at the top level or inside `data`, `items`, `results`, `records` or `rows`; nested objects become columns such as `address.city`; lists become text; tables written as arrays of arrays are read row by row.
- **Type detection** for every column from up to 1,000 rows: text, number, date, yes/no, email and URL, with the number of empty and unique values, samples, and values that do not fit (for example `"N/A"` in a number column). Columns with codes such as ZIP codes (`02134`) stay text so leading zeros are kept.
- **Column mapping**: include or exclude columns, rename them, set the type (text, number, whole number, date, yes/no, email, URL), mark them required, give a default for empty cells, trim spaces, change letter case, find and replace text, and add columns with a fixed value.
- **Correct values in the sheet**: numbers such as `$1,234.50`, `(45.00)` or `12.5%` become numbers; dates (ISO such as `2024-06-15` or `2024-06-15 14:30`, `06/15/2024` or `15/06/2024` in the order you choose, `June 15, 2024`, `15-Jun-2024`) become real dates in the spreadsheet's time zone, shown in the format you pick; yes/no values become TRUE/FALSE. Text is stored exactly as it is: `02134` stays `02134`, and text that starts with `=` never becomes a formula.
- **Error handling**: when a value does not match its column type, keep the original value, skip the whole row, or use the column's default value. Every problem is listed after the import with its row number.
- **Destinations**: a new sheet (named by you, never overwriting an existing one), or an existing sheet where the data replaces the contents, is added below the existing data (without a second header row), or is written from a cell you choose. Header row formatting, a frozen header row and automatic column widths are optional. Sheets grow automatically for large imports.
- **Mapping templates**: save the column mapping under a name and load it for next month's export. A template matches the source column *name*, so a file whose columns moved still maps correctly; columns the template does not know are excluded and listed, and template columns missing from the file are reported.
- **Incremental import**: add only the rows whose key (a column you choose) is not already in the destination, so running the same import twice does not duplicate anything. A preview shows how many rows would be added and how many are already there. Works for saved jobs and scheduled runs too.
- **Undo**: an import you start from the sidebar, Saved Jobs or Quick Import stores an undo point. A new sheet is deleted again, added rows are removed again, and a sheet that was replaced or overwritten gets its values and formulas back. **Extensions > DataWrangler > Undo Last Import** does it from the menu. Replacing the contents of an existing sheet asks for confirmation first. Formatting is not part of an undo point, and scheduled runs store none.
- **Saved jobs** for URL imports: give the import a name in step 4. **Extensions > DataWrangler > Saved Jobs** lists the jobs with their last run, runs them again, schedules them (every 1-12 hours, daily at an hour, or weekly on a day and hour, in the spreadsheet's time zone) or deletes them. Request headers are kept on the server and never shown again.
- **Quick Import**: import a CSV or JSON file (or pasted text) into a new sheet in one step, with detected types and every row kept.
- **Import History**: the last 50 imports of the spreadsheet (manual, quick and scheduled) with their result, rows, destination and problems.

## Install

**Google Workspace Marketplace:** coming soon.

### Try it from source

**(a) Without any tools**

1. Create a new Google Sheets spreadsheet.
2. Open **Extensions > Apps Script**.
3. For each file in [`src/`](src/), create a file with the same name in the Apps Script editor and paste its contents: `Code.gs`, `DataOps.gs` and `Templates.gs` (script files), and `Sidebar.html`, `SavedJobs.html`, `ImportHistory.html`, `QuickImport.html` and `Styles.html` (HTML files; enter the name without `.html`).
4. Open **Project Settings**, tick **Show "appsscript.json" manifest file in editor**, then replace the contents of `appsscript.json` with [`src/appsscript.json`](src/appsscript.json).
5. Save, then reload the spreadsheet. The DataWrangler menu appears under **Extensions**.

**(b) With clasp**

```bash
npm install
npm run deploy -- login     # sign in to Google once
npm run deploy -- setup     # creates the Apps Script project and .clasp.json
npm run deploy -- push      # uploads src/
```

Then, in the Apps Script editor (`npm run deploy -- open`), choose **Deploy > Test deployments > Install** and open a spreadsheet to try it. Google does not run installable triggers for test deployments, so try scheduled jobs with option (a).

## Usage

1. **Extensions > DataWrangler > Open Import Wizard.**
2. **Step 1, Data Source:** choose **Paste Data** (or click **Load Sample** to try it), **Upload File**, or **From URL** (with optional request headers as JSON, for example `{"Authorization": "Bearer your-token"}`). Leave the format on **Auto-detect** or choose CSV or JSON, check the delimiter, decimal separator and header options, and click **Analyze**.
3. **Step 2, Analyze:** check the number of data rows, the detected type of each column, the samples and any values that do not fit, and the preview. Click **Next**.
4. **Step 3, Map:** untick columns you do not need, rename columns, change types, set defaults and text options, and choose how dates are written in the data (Month/Day/Year or Day/Month/Year) and how they should look in the sheet. **Add a Column With a Fixed Value** adds a column with the same value in every row. Click **Configure Import**.
   **Reusable mapping template** (below the columns): type a name and click **Save template**; in a later import click **Load** to apply it.
5. **Step 4, Import:** choose **New sheet** (and its name) or an existing sheet (replace its contents, add rows below the data, or start at a row and column), the header options, and what happens to values that do not match their type. To add only new rows, tick **Append only rows that are not already there**, enter the key column and click **Preview what would be added**. For a URL import, enter a **Job Name** to save it as a job. Click **Start Import**. The result shows the rows imported, the destination range, and every problem with its row number.
6. **Extensions > DataWrangler > Saved Jobs:** run a job with **Run Now**, choose a schedule and click **Save Schedule**, or **Delete** a job (its sheet stays). Scheduled jobs run within about an hour after their time.
7. **Extensions > DataWrangler > Quick Import > Import CSV** (or **Import JSON**): choose a file or paste the data and click **Import to New Sheet**.
8. **Extensions > DataWrangler > Import History** shows recent imports; **Clear History** deletes the list (not the data).
9. **Extensions > DataWrangler > Undo Last Import** (or **Undo** in step 4) reverses the last import you started.

## Permissions

| Scope | Why |
|---|---|
| `https://www.googleapis.com/auth/spreadsheets.currentonly` | Write the imported data into new or existing sheets of the spreadsheet where you use the add-on, and list its sheets for the destination menu. It cannot open any other file. |
| `https://www.googleapis.com/auth/script.container.ui` | Show the DataWrangler menu, the Import Wizard sidebar and the Saved Jobs, Import History and Quick Import dialogs inside Google Sheets. |
| `https://www.googleapis.com/auth/script.external_request` | Download CSV or JSON from the URLs you enter in the Import Wizard or save in a job. |
| `https://www.googleapis.com/auth/script.scriptapp` | Create and remove the hourly trigger that runs scheduled jobs. The trigger exists only while a job in the spreadsheet is scheduled. |

## Privacy

DataWrangler runs entirely in your Google account. Pasted text and uploaded files are read in your browser and sent only to the add-on's Apps Script code, which writes them into your spreadsheet; files are not stored anywhere else.

When you import from a URL, DataWrangler sends a GET request to that address with the request headers you entered, and nothing from your spreadsheet. Saved jobs (including their request headers, so scheduled runs can use them), mapping templates and the import history are stored in the spreadsheet's document properties; undo points are stored in a hidden sheet of the spreadsheet (`__DataWrangler_Undo`). Request header values are never shown in DataWrangler after a job is saved, but anyone who can edit the spreadsheet and uses DataWrangler there can run the job. The ID of your hourly trigger is stored in your own user properties. The pages load the Roboto font and Material Icons from Google Fonts (`fonts.googleapis.com`, `fonts.gstatic.com`); no spreadsheet data is sent with them.

DataWrangler has no server of its own and collects no analytics.

## Development

```bash
npm install
npm test          # static checks, runtime smoke tests and unit tests (node:test)
npm run test:ui   # renders the sidebar and dialogs in headless Chromium (needs: npx playwright install chromium)
npm run check     # readable static-check report
```

Layout:

- `src/` - the add-on: `Code.gs` (server), `Templates.gs` (mapping templates), `DataOps.gs` (undo points), `Sidebar.html` (Import Wizard), `SavedJobs.html`, `ImportHistory.html`, `QuickImport.html`, `Styles.html` (shared CSS), `appsscript.json`
- `test/` - unit tests (`datawrangler.test.mjs`, `datawrangler-tools.test.mjs`) plus the generic static and smoke tests
- `test-ui/` - browser tests for the sidebar and dialogs (`datawrangler-flows.test.mjs` walks the wizard end to end)
- `tools/` - static checker, Apps Script mock runtime, UI harness and clasp deploy helper
- `specs/` - original design notes; they describe a larger product (streaming imports, custom JavaScript transformations, webhooks) than this add-on implements

See [TESTING.md](TESTING.md) for the test report and [CHANGELOG.md](CHANGELOG.md) for changes.

## Contributing

Issues and pull requests are welcome on GitHub: https://github.com/Primus-Izzy/DataWrangler. Please run `npm test` and `npm run test:ui` before opening a pull request.

## License

MIT. See [LICENSE](LICENSE).
