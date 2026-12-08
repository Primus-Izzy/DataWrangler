# Changelog

## 1.1.0 - 2026-12-08

Compared with the original 1.0.0 release. This version builds on the owner's August 2026 version (full-data URL imports, formula-injection protection, mapping templates, incremental import, a confirmation and an undo point for imports, `onInstall`, the Saved Jobs and Import History pages) and adds the fixes below.

### Fixed

- **Saved Jobs** and **Import History** opened nothing (their pages had never been written); both dialogs now exist and work.
- Every date conversion failed because `Session.getActiveUser().getTimeZone()` does not exist, so with the default settings every row with a date column was skipped. Dates are now real date values in the spreadsheet's time zone (a date such as `2024-06-15` is no longer moved to the previous day west of UTC), shown in the format chosen per column, instead of text built from invalid format patterns such as `YYYY-MM-DD` (which printed the day of the year).
- Imports from a URL wrote only the first 10 rows of the analysis preview; every row is now imported.
- **Save as Job** never saved a job, so saved jobs and scheduling could not be used. URL imports with a job name are now saved and can be run again or scheduled.
- Scheduling created one trigger per job (editor add-ons may have only one time-driven trigger per user and document, so the second schedule failed), left triggers running after a job was deleted, logged scheduled runs twice and wrote to whichever sheet happened to be active. One hourly trigger now runs every due job of the spreadsheet into its own sheet and is removed when no job is scheduled.
- "Skip entire row" skipped only the bad cell, which shifted the rest of the row into the wrong columns or made the import fail with a column-count error; the other error options only applied with "Continue with errors". Rows are now skipped whole, and each option does what it says.
- Conversion errors and skipped rows were never reported; the result now lists every problem with its row number, and the history records them.
- The imported row count and the analysis "Total Rows" counted the header row; JSON added one more.
- Numbers were read with `parseFloat`: `"1,234"` became 1 and `"12abc"` 12; `$1,234.50` was rejected; whole-number columns silently cut decimals. Numbers are now parsed strictly, with currency symbols, thousands separators, percentages, accounting negatives and an optional decimal comma.
- Unknown yes/no values (for example "maybe") silently became FALSE; they are now reported.
- Type detection called text such as "Room 5", "Test 1" or "12,5" a date, and ZIP codes such as `02134` numbers (losing the leading zero).
- Text was written as typed into a cell: `02134` became 2134, `TRUE` a boolean, and text starting with `=` from a file or URL became a live formula. Text is now stored exactly as it is.
- JSON values `0` and `false` were imported as empty cells; nested objects and lists showed as `[object Object]`; a list of plain values produced no columns and failed.
- A JSON object such as `{"data": [...]}` was read as CSV in auto-detect mode, and the Tab delimiter option sent a backslash and a `t` instead of a tab, so tab-separated data could not be read.
- Without a header row, the first data row was formatted as a header and the row count was off by one; the last row was left out of the type detection; generated column names repeated after column Z.
- Imports of more than 1,000 rows or 26 columns into a default sheet failed in Google Sheets; the sheet now grows first.
- All jobs and all history entries were kept in one property each, which is limited to 9 KB: after about 30 imports (or one import with many errors) the history silently stopped updating. Each job and entry now has its own property, and the history keeps the last 50 entries.
- Imports, job changes and the history are protected by a document lock, so simultaneous users cannot overwrite each other.
- HTTP errors showed the whole response page; they now show the status and a short excerpt.
- **Quick Import > Import CSV / Import JSON** only showed a message pointing to the wizard; they now open a working one-step import.
- In the sidebar: column names and values from the data were inserted into the page without HTML escaping (a column name with a quote broke the name field); double-clicking **Next** skipped the mapping step; the "Analyzing" indicator never appeared; going back to step 2 discarded mapping edits; error messages disappeared after 5 seconds; without a header row the preview showed the first data row as the header.

- Replacing a sheet's contents (the default for an existing sheet) cleared it without asking. It now asks, naming the sheet and its row count, and stores an undo point first; a refused confirmation changes nothing and is not logged as a failed import.
- Mapping templates were all kept in one property, which holds 9 KB: after a few wide mappings saving silently failed. Each template has its own property, is size-checked, and at most 50 can be kept.
- The incremental preview compared the raw file with the destination, so it disagreed with the import as soon as columns were renamed, reordered or excluded; it now runs the same mapping and conversion as the import.
- The hidden undo sheet is never offered as an import destination and cannot be named as one; undo times are shown in the spreadsheet's time zone; creating the undo sheet no longer moves you to another sheet.
- An import into a sheet that already has data no longer leaves you without a way back: undo restores a replaced sheet (values and formulas), removes appended rows, deletes a sheet the import created and restores a block that was overwritten.

### Added

- **Mapping templates** (the owner's addition, kept and extended): they now store every column option (date order and format, letter case, find and replace, defaults, required, fixed-value columns), match columns by name, and report what did not line up.
- **Incremental import** (the owner's addition, kept and extended): works for saved jobs and scheduled runs, finds the key by its header or position among the imported columns, and keeps new-sheet jobs adding instead of replacing.
- **Undo Last Import** in the Extensions menu and an Undo panel in the wizard, with a **Clear undo history** button.
- **Upload File** source in the Import Wizard (CSV, TSV, TXT or JSON up to 10 MB), alongside paste and URL.
- Delimiter auto-detection (comma, semicolon, tab, pipe) and a decimal separator option for CSV.
- Destination choice: a new named sheet (default), or an existing sheet with replace, add-below or start-cell modes.
- Per-column date options (day/month order in the data, display format), letter case, find and replace, and columns with a fixed value.
- Nested JSON flattening (`address.city`) and support for `records`/`rows` wrappers and arrays of arrays.
- Saved Jobs dialog: run now, schedule (every 1-12 hours, daily or weekly in the spreadsheet's time zone), last run status, next run, delete.
- Import History dialog with results, problems and **Clear History**.
- Quick Import dialog: one-step import of a file or pasted text into a new sheet.
- Request headers saved with a job are never sent back to the page.
- Unit tests (`test/datawrangler.test.mjs`, `test/datawrangler-tools.test.mjs`), browser flow tests (`test-ui/datawrangler-flows.test.mjs`), README, TESTING.md and marketplace listing data.

### Changed

- Jobs can be saved only for URL imports (pasted text and files are not stored, so re-running them would add nothing).
- The two error-handling menus were merged into one: keep the original value (the new default, so no data is lost), skip the whole row, or use the column's default value.
- The default destination is a new sheet instead of clearing the active sheet.
- The sidebar and dialogs share one stylesheet (`Styles.html`); icons are hidden if the icon font cannot load.
- OAuth scopes: `userinfo.email` is no longer requested.

### Removed

- The "On Row Processing Error" option (merged into the single error-handling choice above).
- DataOps helpers this add-on never calls (scope selection, preview targets) from the shared undo module.

## 1.0.0

- Original release.
