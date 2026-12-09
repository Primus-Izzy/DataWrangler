# Publishing DataWrangler on the Google Workspace Marketplace

This guide takes DataWrangler from this repository to a public listing on the
[Google Workspace Marketplace](https://workspace.google.com/marketplace). Steps 1 to 3 are done once
per Google account; the rest once per add-on. Google's reference:
[Publish an add-on](https://developers.google.com/workspace/add-ons/how-tos/publish-add-on-overview),
[Configure the Marketplace SDK](https://developers.google.com/workspace/marketplace/enable-configure-sdk),
[Create a store listing](https://developers.google.com/workspace/marketplace/create-listing).

**OAuth verification needed:** yes, sensitive-scope verification (free; Google asks for a demo video and it typically takes up to about 10 days).
Check the classification Google shows for each scope on the consent screen's Data Access page; it is authoritative.

## 1. Prepare your computer (once)

1. Install [Node.js](https://nodejs.org) 22 or later and [Git](https://git-scm.com).
2. Turn on the Apps Script API for your Google account: <https://script.google.com/home/usersettings>.
3. In this folder: `npm install`, then `npm run deploy -- login` (opens a browser to sign in).

## 2. Website and domain (once for all add-ons)

The listing needs a homepage, privacy policy, terms of service and support URL. They are already
written for DataWrangler and served by GitHub Pages:

| Page | URL |
|---|---|
| Homepage | https://primus-izzy.github.io/DataWrangler/ |
| Privacy policy | https://primus-izzy.github.io/DataWrangler/privacy.html |
| Terms of service | https://primus-izzy.github.io/DataWrangler/terms.html |
| Support | https://github.com/Primus-Izzy/DataWrangler/issues |

They are published from the `Primus-Izzy.github.io` repository (Settings > Pages > Deploy from
branch `main`, folder `/`). For the OAuth consent screen, Google must see that you own the domain:
in [Google Search Console](https://search.google.com/search-console) add the URL-prefix property
`https://primus-izzy.github.io/`, choose *HTML file* verification, and put the downloaded file in `publish/site-extra/` of
the GSheet-Addons repository (the website is rebuilt from that repository each time it is published,
so a file committed straight to `Primus-Izzy.github.io` would be removed). Once the website has been
published again with the file, press Verify. One verification covers all add-ons.

## 3. Create the Apps Script project

```bash
npm run deploy -- setup
npm run deploy -- push
```

`setup` creates a standalone Apps Script project called "DataWrangler" and writes `.clasp.json`
(keep it; it is ignored by git). To try the add-on before publishing: `npm run deploy -- open`, then
in the Apps Script editor **Deploy > Test deployments > Install**, open any spreadsheet and use
**Extensions > DataWrangler**.

## 4. Google Cloud project

1. In the [Google Cloud console](https://console.cloud.google.com/projectcreate) create a project
   named `datawrangler`. Note its **project number** (Dashboard).
   Publishing needs this *standard* project; the default one Apps Script creates cannot be used.
2. In the Apps Script editor: **Project Settings > Google Cloud Platform (GCP) Project > Change
   project**, paste the project number, and confirm.

## 5. OAuth consent screen (Google Auth Platform)

In the Cloud console open **Google Auth Platform** (formerly *OAuth consent screen*):

- **Branding**: App name `DataWrangler` (50 characters max, must not contain "Google"); user support
  email; app logo `docs/assets/logo-120.png`; app homepage, privacy policy and terms links from the
  table above; authorized domain `primus-izzy.github.io`; developer contact email.
- **Audience**: User type **External**, then **Publish app** so the status is *In production* (an app
  left in *Testing* or set to *Internal* is a common rejection reason).
- **Data access**: add exactly these scopes (the same list as `src/appsscript.json`):

| Scope | What users see | Justification to paste |
|---|---|---|
| `https://www.googleapis.com/auth/script.container.ui` | Display and run third-party web content in prompts and sidebars inside Google applications | Shows the DataWrangler menu, the Import Wizard sidebar and the Saved Jobs, Import History and Quick Import dialogs inside Google Sheets. |
| `https://www.googleapis.com/auth/script.external_request` | Connect to an external service | Downloads CSV or JSON from the web addresses the user enters in the Import Wizard or saves in a job. Nothing from the spreadsheet is sent in these requests. |
| `https://www.googleapis.com/auth/script.scriptapp` | Allow the add-on to run when you are not present (triggers) | Creates the hourly trigger that runs scheduled import jobs, and removes it when no job in the spreadsheet is scheduled. |
| `https://www.googleapis.com/auth/spreadsheets.currentonly` | View and manage the spreadsheet you use the add-on in | Writes the imported data into new or existing sheets of the spreadsheet where the add-on is used, and lists its sheets for the destination menu. It cannot access any other file. |

- **Verification**: submit the app for verification. Record a short screen video (unlisted YouTube
  link) that shows installing DataWrangler, the consent screen with the scopes above, and each feature
  that uses them.
  You can configure the Marketplace listing while verification is pending, but cannot publish until
  it is approved.

## 6. Google Workspace Marketplace SDK

1. **APIs & Services > Library**: enable **Google Workspace Marketplace SDK**.
2. Create a version to publish:
   ```bash
   npm run deploy -- release "DataWrangler 1.1.0"
   ```
   It prints the **Script ID** and **version number**.
3. Marketplace SDK > **App Configuration**:
   - App visibility: **Public**. This choice is permanent.
   - Installation settings: Individual + Admin install.
   - App integration: **Google Workspace add-on > Editor add-on > Sheets add-on**: enter the Script
     ID and the version number.
   - OAuth scopes: the same scopes as in step 5.
   - Developer information: name, website `https://primus-izzy.github.io/DataWrangler/`, email.
4. Marketplace SDK > **Store Listing**:

| Field | Value |
|---|---|
| App name | DataWrangler |
| Short description (200 characters max) | Import CSV and JSON from pasted text, files or URLs: detect types, map and clean columns, add only new rows, undo an import and schedule repeat imports from a URL. |
| Detailed description | the `description` text in `marketplace.json` (copy below) |
| Category | Utilities |
| Application icon 128x128 | `docs/assets/icon-128.png` |
| Application icon 32x32 | `docs/assets/icon-32.png` |
| Card banner 220x140 | `docs/assets/banner-220x140.png` |
| Screenshots (1280x800) | `docs/assets/screenshot-1.png`; add real screenshots from your own spreadsheets too |
| Terms of service URL | https://primus-izzy.github.io/DataWrangler/terms.html |
| Privacy policy URL | https://primus-izzy.github.io/DataWrangler/privacy.html |
| Support URL | https://github.com/Primus-Izzy/DataWrangler/issues |

Detailed description to paste:

```text
DataWrangler brings CSV and JSON data into Google Sheets with a four-step Import Wizard. Paste data (including cells copied from another spreadsheet), upload a CSV, TSV, TXT or JSON file, or fetch a URL with optional request headers such as an API key.

The wizard detects the format, the CSV delimiter and the type of every column: text, number, date, yes/no, email or URL. It shows samples, empty values and the values that do not fit, so you can fix the mapping before anything is written. Nested JSON objects become columns such as address.city.

In the mapping step you choose the columns to import, rename them, change their types, set defaults, trim spaces, change letter case, find and replace text, pick how dates are written in the data and how they should look, and add columns with a fixed value. Numbers like $1,234.50 or 12.5% become real numbers, dates become real dates in the spreadsheet's time zone, and text such as ZIP codes or values starting with = is stored exactly as it is.

Import into a new sheet or an existing one (replace its contents, add rows below the data, or start at a chosen cell). Values that do not match their type can be kept, replaced with a default, or have their row skipped, and every problem is listed with its row number.

Save a URL import as a job to run it again with one click, or on a schedule: every few hours, daily or weekly. Quick Import loads a CSV or JSON file into a new sheet in one step, and Import History shows the results of the last 50 imports.

DataWrangler works only in the spreadsheet you open it in and has no server of its own. It contacts only the URLs you enter. Mapping templates remember how you set up the columns, so the next export of the same report maps itself even when its columns have moved. Incremental import adds only the rows whose key is not already in the sheet. Every import you start stores an undo point, and replacing a sheet's contents asks first.

Features:
- Four-step Import Wizard: source, analysis, column mapping, import
- Paste data, upload a CSV, TSV, TXT or JSON file, or fetch a URL with request headers
- Automatic detection of CSV or JSON, the delimiter and each column's type
- Nested JSON objects flattened into columns
- Column mapping: include, rename, retype, defaults, trim, letter case, find and replace, fixed-value columns
- Real numbers, dates in the spreadsheet's time zone and TRUE/FALSE values; text kept exactly as it is
- Keep, replace or skip values that do not match their type, with every problem listed by row
- Import into a new sheet, or replace, append to or write into an existing sheet
- Saved jobs for URL imports, run again or scheduled hourly, daily or weekly
- Quick Import of a file into a new sheet in one step
- Import History of the last 50 imports
- Reusable mapping templates that match columns by name
- Incremental import that adds only rows whose key is new, with a preview
- Undo for imports: new sheets, added rows, replaced sheets and overwritten cells

How to use:
1. Open a spreadsheet and choose Extensions > DataWrangler > Open Import Wizard.
2. Paste your data, upload a file or enter a URL, then click Analyze.
3. Check the detected columns and the preview, then click Next.
4. Choose, rename and type the columns (or load a saved mapping template), then click Configure Import.
5. Choose the destination, optionally append only new rows by key, choose how to handle values that do not fit, optionally name the import to save it as a job, and click Start Import.
6. Use Undo in step 4 or Extensions > DataWrangler > Undo Last Import to reverse an import.
7. Use Extensions > DataWrangler > Saved Jobs to run or schedule saved URL imports, and Import History to review past imports.

DataWrangler is free and open source: https://github.com/Primus-Izzy/DataWrangler
```

5. Press **Publish**. Google reviews the listing (and the OAuth verification if needed) and emails
   you the result.

## 7. Releasing updates

```bash
npm test && npm run test:ui
npm run deploy -- release "What changed"
```

Then change the version number on the Marketplace SDK **App Configuration** page and save. Do not
create a new *deployment* for updates; editor add-ons are published by version number.
