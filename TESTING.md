# DataWrangler test report

Version 1.1.0, 2026-12-08. This version starts from the owner's August 2026 version (`/home/user/gsheet/DataWrangler`) and adds what our review of the January code found. Line numbers refer to the owner's files (`Code.gs`, `Sidebar.html`, `Templates.gs`, `DataOps.gs`) unless marked January.

## How it was tested

| Layer | Command | What it covers | Result |
|---|---|---|---|
| Static checks | `npm run check` (also part of `npm test`) | Syntax, sidebar to server wiring, menu handlers, Apps Script API usage typechecked against `@types/google-apps-script`, manifest scopes, inline handlers, unescaped `innerHTML` | 0 errors, 0 warnings |
| Runtime smoke tests | `npm test` | The add-on loads, `onOpen` builds the menu in `AuthMode.NONE` and `FULL` with `createAddonMenu()`, `onInstall` works, every menu item runs on a sample spreadsheet, alone and one after another | pass |
| Unit tests: import engine | `npm test` (`test/datawrangler.test.mjs`) | 14 tests, listed below | 14/14 pass |
| Unit tests: templates, incremental import, undo | `npm test` (`test/datawrangler-tools.test.mjs`) | 13 tests, listed below | 13/13 pass |
| Generic browser test | `npm run test:ui` | Renders the Import Wizard, Quick Import, Saved Jobs and Import History in headless Chromium with `google.script.run` wired to the real server code, fills fields and clicks every visible button | pass |
| Browser flow tests | `npm run test:ui` (`test-ui/datawrangler-flows.test.mjs`) | The wizard end to end with real data, 4 tests, listed below | 4/4 pass |

Totals: `npm test` 42 tests, 42 pass, 0 fail; `npm run test:ui` 9 tests, 9 pass, 0 fail.

### Unit tests: import engine, jobs, schedules, history (`test/datawrangler.test.mjs`, 14 tests)

1. `onOpen` builds the add-on menu in `AuthMode.NONE`; the sidebar renders with the shared styles and no raw scriptlets; Saved Jobs, Import History and Quick Import open as dialogs with the right titles (Import JSON passes the format); About shows version 1.1; the menu now also has Undo Last Import.
2. `analyzeData` on a CSV with nine kinds of columns: the header is not counted as a data row; number (with `"1,234.50"`, `$99`), date (ISO and US), yes/no, email, URL and text are detected; "Room 5"/"Building 12" stay text; ZIP codes with a leading zero stay text; the `"N/A"` misfit is reported; the result reaches the page (no `Date` objects); nothing is written.
3. CSV variants: tab-separated data copied from a spreadsheet (BOM removed, blank line ignored, short rows padded, an extra column named `Column D`), semicolons with decimal commas (`12,5`, `1.234,75`) and day-first dates imported correctly, data without a header row (all rows analyzed, generated names), header-only and empty input give friendly errors.
4. JSON: an `items` wrapper detected in auto mode, nested objects flattened to `address.city` / `address.geo.lat`, lists joined, fields missing in some records left empty, `0` and `false` kept; arrays of arrays and lists of plain values; invalid JSON and empty lists give friendly errors.
5. Import into a new sheet in Los Angeles time: dates at local midnight (and a date-time at 14:30 local), `"1,250.00"` is 1250 and `5%` is 0.05, yes/no become booleans, `02134` stays text, `=SUM(1;2)` and `TRUE` stay text (no formula created), date number format, bold header, frozen header row; the imported row count excludes the header; other sheets are untouched.
6. Values that do not match the type, with each policy: skip the row (whole rows only, every row keeps five columns, errors listed with row numbers), keep the original value, use the default (or leave the cell empty without one); `12abc`, `2.5` in a whole-number column and `maybe` in a yes/no column are rejected; a required empty cell is reported; when every row fails nothing is written.
7. Mappings: columns reordered, renamed and excluded; trim, letter case and find/replace (applied before the case change); a day-first date with a custom display format; a fixed-value column; a missing column produces a warning; a saved mapping finds its column by name when the source columns move.
8. Destinations: add below existing data (no second header), start at row 6 column 4, replace the contents, invalid start row rejected, a new sheet with a taken name becomes `Orders (2)`, other sheets untouched; 1,500 rows and 30 columns grow the sheet first.
9. URL import: all 25 records are imported (not only the preview), the request headers are sent, HTTP 404 shows "The URL returned HTTP 404: Not found", non-HTTP URLs and invalid header JSON are rejected.
10. Saved jobs: the request headers are stored with the job but never returned by `getImportJobs`; **Run Now** fetches fresh data and replaces the sheet with the same headers; a failed run (HTTP 500) is recorded as the last status and leaves the sheet as it was; saving under the same name updates the job; jobs for pasted data are refused; unknown jobs give a friendly error.
11. Schedules: daily and weekly schedules share one hourly trigger for `scheduledImport` (its ID stored per spreadsheet in the user's properties); invalid intervals, hours and frequencies are rejected; removing the last schedule or deleting the last scheduled job deletes the trigger.
12. Scheduled runs: the due rule for daily, weekly (including a missed run catching up) and every-N-hours schedules in New York time, including a schedule set after today's time (first run tomorrow); `scheduledImport` runs only the due job, with fresh data, records a "scheduled" history entry, does not run it twice for the same scheduled time, and a leftover trigger deletes itself.
13. History: 55 imports keep the newest 50 entries, newest first, with times formatted in the spreadsheet's time zone (Tokyo); failed imports are recorded with their message; **Clear History** deletes the entries.
14. Quick import: a new sheet named after the file, detected types, a mismatching value kept as it was and reported; JSON quick import; empty input rejected.

### Unit tests: mapping templates, incremental import, undo (`test/datawrangler-tools.test.mjs`, 13 tests)

1. Templates are stored one per property with every column option, replaced by name in any letter case, listed with an update time in the spreadsheet time zone, and deleted; empty names, no mappings and over-long names are refused.
2. A mapping too wide for a property is refused with a message, 50 templates can be kept, a 51st is refused, and replacing still works at the limit.
3. Applying a template matches columns by name (case, spaces), returns one mapping per file column with unknown columns excluded, carries fixed-value columns, and reports columns missing from the file and columns the template does not know.
4. Incremental import: first run creates the sheet with a header; a second run adds nothing and says so; new rows are added without a second header, a key repeated in the source and a key already present are skipped, rows with an empty key are imported, keys are compared trimmed and without case.
5. Keys by position, text keys with leading zeros, a key found by its renamed header, and clear errors for an unknown column, a position beyond the columns and an empty key.
6. The incremental preview runs the same mapping as the import (columns reordered and renamed), reports the same counts, shows a sample and writes nothing.
7. A saved job remembers it is incremental (and keeps adding to its sheet), and running it adds only the new rows.
8. Replacing an existing sheet asks first (naming the sheet and its rows), stores an undo point, and undo writes back values, text with leading zeros and formulas.
9. Declining the confirmation leaves the sheet alone, logs no failed import and stores no undo point.
10. Undo of an added-rows import removes exactly those rows, undo of a new-sheet import deletes the sheet, undo of a start-cell import restores the overwritten block.
11. Undo Last Import in the menu, "nothing left to undo", and a scheduled run that stores no undo point and asks nothing.
12. The hidden undo sheet is never offered as a destination and is refused by name.
13. Undo times are shown in the spreadsheet time zone.

### Browser flow tests (`test-ui/datawrangler-flows.test.mjs`)

1. The wizard at 300 px: an empty source is explained; a CSV with a column named `<img src=x onerror=alert(1)>`, day-first dates, `"1,250.00"` and `N/A` is analyzed (the name is shown as text); a column is renamed, retyped and its date order set; the import into a new sheet skips the `N/A` row and lists it as "Row 4, Total"; no formula is created and other sheets are untouched; the undo hint appears, and Undo this deletes the new sheet.
2. A template is saved in step 3 (a name containing markup is shown as text) and applied to a file whose columns moved and changed case: types, names and the Include flag come back, the extra column is excluded and reported, and the import writes the mapped columns.
3. Incremental import: first import into a new sheet, then into the existing sheet where the write modes are hidden; the preview reports "2 of 4 incoming rows would be added. 1 already in "Orders" and 1 repeated within the source would be skipped" and writes nothing; the import adds exactly those rows; an unknown key is explained; a run with nothing new says so.
4. Replacing a sheet shows the confirmation naming the sheet and its rows, Undo this brings back the values and the formula, and Clear undo history empties the list.

### Additional checks done during the review

- **Scripted browser session** (Playwright, same `google.script.run` bridge as the UI harness, Chicago time zone): an empty paste shows a message; a CSV with a column named `<img src=x onerror=...>`, a quoted value with escaped quotes, day-first dates, `"1,250.00"`, `N/A` and ZIP codes is analyzed (3 data rows, name shown as text, no element injected, no script run); step 3 detects the day/month order; a column is renamed, a type changed, a date display format and a fixed-value column added; the import into a new sheet skips the `N/A` row and lists it as "Row 4, Total"; values, date format and untouched sheets are checked in the spreadsheet; going back keeps the mapping edits. Then a URL import with request headers is appended to an existing sheet and saved as a job. In Saved Jobs the header value is not in the page, a weekly schedule is saved (one trigger), **Run Now** appends fresh data, delete asks for confirmation and removes the trigger, and **Close** closes the dialog. Import History lists the three imports with escaped data and is cleared. Quick Import reads an uploaded file into a sheet named after it. No page errors or console errors.
- **Mutation check**: each of these original bugs was re-introduced in a scratch copy and made at least one unit test fail (13 of 13): dates parsed as UTC, "skip row" dropping only the cell, only the first 10 rows imported, lenient `parseFloat` numbers, JSON `0`/`false` becoming blank, the header counted as an imported row, text written without protection, one trigger per scheduled job, request headers sent to the page, history oldest first, job failures not recorded, ZIP codes detected as numbers, and the sheet not grown before writing.

## What the owner's version had already fixed

Of the 30 bugs our January review listed, the owner's version fixed **5**: the two missing dialogs now exist (1), the failing `Session.getActiveUser().getTimeZone()` call is replaced by the spreadsheet time zone (2), URL imports fetch the full data (4), the history records the destination sheet from the result (12) and the menu is built with `createAddonMenu` and has `onInstall`. Partly fixed: formula-looking text is neutralised with an apostrophe (17), the sheet is cleared only after a confirmation and an undo point (20) and the sidebar escapes column names (27). It also added, and we kept: mapping templates (`Templates.gs`), incremental import, the undo layer (`DataOps.gs`) with a snapshot before a replace or an append, and a destination sheet stored by id with jobs. The other **22** were still present; each was reproduced or read in the owner's code.

## Bugs found in the original code (our list) and what the owner's version did

| # | Original location (January) | Symptom | Owner's version | Fix here |
|---|---|---|---|---|
| 1 | `Code.gs:56-71` | Saved Jobs and Import History pages did not exist | Fixed: pages written | Kept the pages' idea, replaced by our dialogs (shared `Styles.html`, server functions they need) |
| 2 | `Code.gs:587` | `Session.getActiveUser().getTimeZone()` does not exist: every date conversion threw | Fixed: `userTimeZone_` (Code.gs:1205) | Dates parsed in the spreadsheet time zone |
| 3 | `Code.gs:583-587` | Dates parsed with `new Date(text)` (UTC), written as text with a label as pattern | Present: Code.gs:586-ish (reproduced: 2024-01-15 landed on 2024-01-14, 03/02/2024 on 1 March) | Strict date parser; real dates with a per-column Sheets display format |
| 4 | `Code.gs:469` | URL imports wrote the 10-row preview | Fixed: Code.gs:420 | Kept |
| 5 | `Code.gs:507-508` | "Skip row" skipped only the cell | Present: Code.gs:535-537 (`return` inside `forEach`) | One error option; whole rows skipped |
| 6 | `Code.gs:441-453` | Conversion errors never reported | Present: the result carries no errors | Counts and the first 20 problems with row numbers |
| 7 | `Code.gs:110, 194, 718` | Header counted as data | Present: Code.gs:110 (reproduced: 3 for 2 data rows), :194 | Data rows only |
| 8 | `Code.gs:479-482, 544, 704` | No header row: first data row formatted as header | Present | Header written from the column names |
| 9 | `Sidebar.html:1198`, `Code.gs:420-459` | Save as Job never saved a job | Present: `processAndImportData` (Code.gs:450) never calls `saveImportJob` | URL imports with a job name are saved |
| 10 | `Code.gs:833-912` | One trigger per job, `onWeekDay` given a string, orphan triggers, double logging | Present: Code.gs:1042-1056 | One hourly trigger per user and spreadsheet |
| 11 | `Code.gs:736, 749, 920, 941` | All jobs and all history in one property each (9 KB) | Present | One property per job and entry; 50 entries kept |
| 12 | `Code.gs:931` | History recorded the active sheet | Fixed: Code.gs:1118 | Kept |
| 13 | `Code.gs:247-253` | `Date.parse` and `isFinite` type detection | Present: Code.gs:247-251 (reproduced: `1,234` text, `02134` number) | Strict detection |
| 14 | `Code.gs:569, 576` | `parseFloat`/`parseInt` | Present: Code.gs:599-606 | Strict number parser |
| 15 | `Code.gs:591-592` | Unknown yes/no became FALSE | Present | Reported as errors |
| 16 | `Code.gs:188, 667` | JSON `0`/`false` blanked, nested objects `[object Object]`, plain values failed | Present: Code.gs:188, :697 | Values kept, nested objects flattened |
| 17 | `Code.gs:609, 700-701` | Text written as typed: `02134` became 2134, `TRUE` a boolean, `=` a formula | Partly: formulas neutralised (Code.gs:712); `02134` became 2134 (reproduced) | Text that Sheets would reread is written as text |
| 18 | `Code.gs:87` | No header row: last row left out of the analysis | Present: Code.gs:87 | All rows (up to 1,000) analyzed |
| 19 | `Code.gs:372` | Column names repeated after Z | Present: Code.gs:372 | `Column AA` and on |
| 20 | `Code.gs:686-697`, `Sidebar.html:660` | "Clear sheet" cleared the active sheet by default | Partly: confirmation and undo point (Code.gs:830) | Destination choice with a new sheet as default; confirmation and undo kept |
| 21 | `Code.gs:700` | Imports larger than the sheet failed | Present: Code.gs:852 | Rows and columns added first |
| 22 | `Code.gs:964-976` | Quick Import only showed an alert | Present: Code.gs:1152-1165 | A one-step Quick Import dialog |
| 23 | `Code.gs:388-392` | HTTP errors returned the whole page | Present: Code.gs:391, 428 (reproduced) | Status plus a short excerpt |
| 24 | `Code.gs:733-945` | No lock; ids from the clock | Present | Document lock; UUID ids |
| 25 | `Sidebar.html:568` | Tab delimiter value `\t` | Present: Sidebar.html:589 | Value `tab`, delimiter auto-detection |
| 26 | `Sidebar.html:911-913` | Auto-detect read only text starting with `[` as JSON | Present: Sidebar.html:995 | The server detects JSON by parsing |
| 27 | `Sidebar.html:948-1242` | Unescaped `innerHTML` | Partly: `escapeHtml` for the analysis (Sidebar.html:829, :1031-1086); messages and the mapping list through templates | Everything escaped; numeric ids in inline handlers |
| 28 | `Sidebar.html:756-770, 584, 909` | Next stayed enabled during analysis (double click skipped a step) | Present | Buttons disabled while a request runs |
| 29 | `Sidebar.html:762, 1083-1096` | Going back discarded mapping edits; no date or text options | Present | Mappings rebuilt only after a new analysis; date, case and find/replace controls |
| 30 | `Sidebar.html:974-1004, 1240-1246` | Preview showed the first data row as header; errors vanished after 5 s | Present: Sidebar.html:1338 (`setTimeout`) | Preview uses the column names; errors stay |

## New bugs found in the owner's version

| # | Owner's file:line | Symptom | Fix |
|---|---|---|---|
| N1 | `Templates.gs:14-70` | All templates stored in one property (9 KB): saving silently stops after a few wide mappings; the template kept only a subset of the column options (no date order or format, letter case, find and replace, required, fixed-value columns) | One property per template, size-checked, 50 at most, every option stored |
| N2 | `Templates.gs:310-345` (`previewIncrementalImport`) | The preview read the raw file, but the import compares the mapped table: with renamed, reordered or excluded columns it disagreed with the import or failed to find the key | The preview runs the same mapping and conversion as the import |
| N3 | `Templates.gs:145-205`, `Sidebar.html` (`dwOnTemplateApplied`) | Loading a template replaced the mapping list with the matched columns only: the other columns of the file vanished from the wizard (only named in a message) and fixed-value columns of the template were not carried | Unknown columns come back excluded (visible, one tick to include); fixed-value columns are carried |
| N4 | `Code.gs:820-870`, `Sidebar.html` (incremental panel) | Incremental import could only be used from the wizard: jobs were never saved (9), so saved jobs and schedules could not be incremental, and a job for a new sheet would have replaced the sheet on every run | Incremental is part of the saved job; such a job always appends |
| N5 | `Code.gs:830-860` | Only replace and append stored an undo point; a new sheet and a start-cell import could not be undone; replace snapshots stored formula results, not formulas | Undo for every mode; formulas stored as formulas |
| N6 | `DataOps.gs:610` | Undo wrote values with `setValues`: text with leading zeros came back as numbers, formulas as values | Undo restores formulas, text and skips array-formula results |
| N7 | `DataOps.gs:213-221, :493` | Undo times in UTC text; creating the hidden undo sheet moved the user to another sheet | Times in the spreadsheet time zone; the user's sheet is reactivated |
| N8 | `Code.gs:741-762` (`resolveTargetSheet`) | The undo sheet could be chosen as an import destination | Internal sheets are not listed and are refused |
| N9 | `appsscript.json:2` | Time zone `Africa/Lagos` | `Etc/UTC` |
| N10 | `DataOps.gs` | Six helpers this add-on never calls (scope selection and preview targets) | Removed; a **Clear undo history** button makes `clearUndoHistory` reachable |
| N11 | `Styles` / `Sidebar.html:341` | 10 px labels in the analysis list (the owner raised one to 11 px) | 11 px |

## Features ported from our version

Everything our January review added was ported onto the owner's files: the Upload File source, delimiter detection, decimal separator, nested JSON, the type and conversion engine, per-column date and text options, the destination choice (new sheet, replace, append, start cell), the error-handling choice with row numbers, saved jobs with scheduling and the Saved Jobs, Import History and Quick Import dialogs, request headers kept on the server, and the document lock. The owner's templates, incremental import and undo were kept and joined to ours (they now work with the saved jobs, scheduled runs and every destination mode). Nothing of the owner's was removed except the six unused `DataOps` helpers; the owner's own `SavedJobs.html` and `ImportHistory.html` were replaced by our dialogs.

## Known limitations

- Files are read in the browser and limited to 10 MB. Very large imports are bound by the Apps Script execution time limit and by Google Sheets' limits (10 million cells per spreadsheet, 50,000 characters per cell; longer text is reported as an error).
- URL imports send GET requests only and read the response as CSV or JSON text; there is no pagination or OAuth sign-in (an API key or token can be sent as a request header).
- Dates are recognized in ISO form, as numbers in the column's day/month order, and with English month names; anything else stays text. Two-digit years 00-69 are read as 2000-2069 and 70-99 as 1970-1999.
- JSON records are found at the top level or inside `data`, `items`, `results`, `records` or `rows`; nested objects are flattened up to five levels; lists are written as text, not expanded into rows.
- Saved jobs, including their request headers, are stored in the spreadsheet's document properties: the header values are never shown, but anyone who edits the spreadsheet and uses DataWrangler can run the job.
- Scheduled jobs run from one hourly trigger, so a run starts within about an hour after its scheduled time, as the user who set the schedule. Installable triggers do not run in add-on test deployments; test scheduling with the code copied into a spreadsheet's Apps Script project.
- Undo restores values and formulas, not formatting, notes or validation, and removes exactly the rows an import added (even if you typed into them since). Scheduled runs store no undo point and ask nothing, because there is no window to ask in. The undo list keeps the 10 most recent points, and a snapshot larger than 1.2 million characters is refused with a message (the import itself still runs).
- Incremental import compares keys as text without capitals and end spaces; a row with an empty key is always imported. It adds below the existing data and cannot be combined with replace or start-cell modes.
- Mapping templates match by column name; a template column that is missing from the file is reported and left out.
- The mock runtime used by the unit tests has no clock-driven trigger, so the tests call the trigger handler directly and move the last run time back to make a job due.

## Owner's checkers

Run on the final `src/` in a scratch layout with a copy of `/home/user/gsheet/tools`: wiring, smoke, ux, xss, honesty, callgraph, scopes, apisig, run, idtest, crud, formula, injection, undo, tz, locale, silent, stub, dead, blast, preview. All report 0 findings. `locale`, `undo` and `preview` found nothing to exercise in this add-on (it has no case, date-standardising or preview/apply pair); `formula` ran 9 transforms with 0 formula losses and `blast` 9 with 0 writes outside the selection. `ux.js` reports no findings after the 10 px labels were raised to 11 px. Where their harness could not run code (`gasmock.js` has no `getNumberFormats` or `parseDate`), the unit tests cover it with the shared mock.

## Mock runtime differences found (worked around in the tests)

- The mock does not evaluate formulas: a formula cell reads as an empty string.
- The mock's `getUi().alert` answers with the `uiResponses.alert` option (YES by default); the test for a declined confirmation sets it to NO.
- The mock has no clock-driven trigger: the tests call `scheduledImport` directly and move a job's last run back to make it due.
- Writing the text "31/12/2024" produces a rolled-over date in the mock; real Sheets keeps it as text. Fixtures use a leading apostrophe.

## Manual checklist (real Google Sheets)

1. Install from source and reload: **Extensions > DataWrangler** shows Open Import Wizard, Quick Import (Import CSV, Import JSON), Saved Jobs, Import History and About DataWrangler.
2. In the wizard, **Load Sample**, **Analyze**: 4 data rows, 6 columns (date, number, yes/no and email detected). Continue with the defaults and import into a new sheet: dates show as `2024-01-15`, fees are numbers, active is TRUE/FALSE.
3. Paste cells copied from another spreadsheet (tab-separated) and a CSV with `02134` and `=1+1` in a text column: the delimiter is detected, and both values appear exactly as typed (no formula).
4. Import into an existing sheet with **Add rows below the existing data**: no second header row; with **Skip the whole row**, rows with bad values are listed by row number.
5. Upload a CSV file from your computer; then use **Quick Import > Import CSV** with the same file: a sheet named after the file is created.
6. Import a public JSON URL (for example a JSON file in a public GitHub repository) and save it as a job. In **Saved Jobs**, click **Run Now**, then set **Every hour** and check **Extensions > Apps Script > Triggers** shows one `scheduledImport` trigger; after an hour the history shows a scheduled run. Set the job to Not scheduled: the trigger disappears.
7. **Import History** lists the imports with the spreadsheet's time zone; **Clear History** empties it.
8. Replace the contents of a sheet that holds data and a formula: a confirmation names the sheet and its rows; **Undo** (step 4) or **Extensions > DataWrangler > Undo Last Import** brings back the values, the formula and `02134`-style text. Import into a new sheet and undo: the sheet is gone.
9. Save a mapping template in step 3, run a second import of a file whose columns are in a different order: **Load** maps it, and a column the template does not know is listed and excluded.
10. Tick **Append only rows that are not already there** with a key such as the order id, **Preview what would be added**, import, then import the same file again: it says there is nothing new. Save it as a URL job, schedule it, and check a scheduled run adds only new rows.
11. The hidden `__DataWrangler_Undo` sheet exists after the first import and never appears in the destination list; the sidebar fits 300 px without sideways scrolling.
