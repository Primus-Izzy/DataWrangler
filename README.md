# DataWrangler

**Author:** [Isreal Oyarinde](https://github.com/Primus-Izzy)

## 1. Summary

DataWrangler is a Google Sheets add-on that makes it easy to import data from CSV and JSON files. It provides a user-friendly wizard for mapping columns, detecting data types, and handling errors. The add-on is designed to save users time and effort when working with external data sources.

## 2. Core Features

*   **Import Wizard:**
    *   A step-by-step wizard for importing CSV and JSON files.
    *   Import files from your local computer or from a URL.
*   **Schema & Type Detection:**
    *   Automatically detect the data types of each column (e.g., string, number, date).
    *   Allow the user to override the detected data types.
*   **Column Mapping:**
    *   Easily map the columns in the source file to the columns in the Google Sheet.
*   **Error Handling:**
    *   Identify and flag common errors, such as missing values or incorrect data types.
    *   Allow the user to choose how to handle errors (e.g., skip rows with errors, import them to a separate sheet).
*   **Repeatable Jobs:**
    *   Save import configurations as repeatable jobs.
    *   Run jobs on a schedule to automatically import data from a URL.

## 3. Technical Stack

*   **Backend:** Google Apps Script, using the `Utilities.parseCsv()` method for CSV files and `JSON.parse()` for JSON files.
*   **Frontend:** A sidebar or dialog built with HTML Service for the import wizard.
*   **Data Storage:** Import job configurations will be stored in `PropertiesService`.
*   **Formula-injection safety:** Imported files and URLs are untrusted input. Any imported text value that would be parsed as a formula (it begins with `=`, `+`, `-` or `@` and is not a plain number) is written prefixed with an apostrophe so it lands in the cell as literal text and can never execute.
*   **Scheduled jobs:** A saved job records its destination sheet by sheet ID. Clock triggers have no active sheet, so a job cannot be scheduled until its target sheet has been recorded, and a scheduled run writes only to that stored sheet.

## 4. Implementation Roadmap

### Phase 1: Core Import Functionality (MVP)
*   Implement the basic import wizard for CSV and JSON files.
*   Allow users to import files from their local computer.

### Phase 2: Schema & Type Detection
*   Add automatic schema and data type detection.

### Phase 3: Column Mapping and Error Handling
*   Implement the column mapping and error handling features.

### Phase 4: Repeatable Jobs
*   Add the ability to save import configurations as repeatable jobs.
*   Use time-driven triggers to run jobs on a schedule.

## 5. Market and Competition

*   **Target Audience:** Data analysts, business users, and anyone who needs to import data into Google Sheets.
*   **Key Competitors:** There are several third-party tools that offer similar functionality, such as Coupler.io and Apipheny.
*   **Competitive Advantage:**
    *   **Deep Integration with Google Sheets:** The entire workflow is contained within Google Sheets.
    *   **Cost-Effective:** A free or low-cost alternative to paid import tools.
    *   **User-Friendly:** A simple and intuitive wizard for importing data.

## 6. Go-To-Market Strategy

*   **Positioning:** "The easiest way to get your data into Google Sheets."
*   **Distribution:** Publish on the Google Workspace Marketplace.
*   **Content:** Create tutorials on how to import data from common sources, such as a Shopify export or a Stripe report.

## 7. Technical Feasibility and Quotas

*   The application is technically feasible using Google Apps Script.
*   **Quotas to consider:**
    *   **Script runtime:** Importing large files could be slow.
    *   **File size:** There are limits on the size of files that can be processed by Apps Script.
*   **Important Considerations:**
    *   The add-on will need to handle a variety of CSV and JSON formats.
    *   The user interface should be designed to be as clear and simple as possible.
