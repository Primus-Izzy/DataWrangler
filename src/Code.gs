/**
 * DataWrangler - Smart Data Import for Google Sheets
 * Import and transform CSV and JSON data with intelligent mapping and error handling
 */

/**
 * Creates the add-on menu when the spreadsheet opens
 */
function onOpen() {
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
    .addItem('About DataWrangler', 'showAbout')
    .addToUi();
}

/**
 * Shows the main sidebar interface
 */
function showSidebar() {
  const html = HtmlService.createHtmlOutputFromFile('Sidebar')
    .setTitle('DataWrangler - Import Wizard')
    .setWidth(420);
  SpreadsheetApp.getUi().showSidebar(html);
}

/**
 * Shows information about the add-on
 */
function showAbout() {
  const ui = SpreadsheetApp.getUi();
  ui.alert('DataWrangler',
    'DataWrangler v1.0\n\n' +
    'Smart data import wizard for Google Sheets with intelligent mapping and error handling.\n\n' +
    'Features:\n' +
    '• Step-by-step import wizard\n' +
    '• Automatic schema detection\n' +
    '• Column mapping and transformation\n' +
    '• Error handling and validation\n' +
    '• Repeatable import jobs\n' +
    '• Scheduled imports from URLs\n\n' +
    'Author: Isreal Oyarinde',
    ui.ButtonSet.OK);
}

/**
 * Shows saved jobs dialog
 */
function showSavedJobs() {
  const html = HtmlService.createHtmlOutputFromFile('SavedJobs')
    .setWidth(600)
    .setHeight(400);
  SpreadsheetApp.getUi().showModalDialog(html, 'Saved Import Jobs');
}

/**
 * Shows import history dialog
 */
function showImportHistory() {
  const html = HtmlService.createHtmlOutputFromFile('ImportHistory')
    .setWidth(700)
    .setHeight(450);
  SpreadsheetApp.getUi().showModalDialog(html, 'Import History');
}

/**
 * Analyzes CSV data and detects schema
 */
function analyzeCsvData(csvContent, hasHeaders = true, delimiter = ',') {
  try {
    // Parse CSV data
    const rows = Utilities.parseCsv(csvContent, delimiter);
    
    if (rows.length === 0) {
      return { success: false, error: 'No data found in CSV.' };
    }
    
    const sampleSize = Math.min(100, rows.length);
    const headers = hasHeaders ? rows[0] : generateHeaders(rows[0].length);
    const dataRows = hasHeaders ? rows.slice(1, sampleSize) : rows.slice(0, sampleSize - 1);
    
    // Analyze each column
    const columns = [];
    for (let colIndex = 0; colIndex < headers.length; colIndex++) {
      const columnData = dataRows.map(row => row[colIndex] || '').filter(val => val !== '');
      
      const analysis = analyzeColumn(columnData);
      columns.push({
        index: colIndex,
        name: headers[colIndex] || `Column ${colIndex + 1}`,
        originalName: headers[colIndex] || `Column ${colIndex + 1}`,
        dataType: analysis.type,
        nullable: analysis.nullable,
        uniqueValues: analysis.uniqueValues,
        sampleValues: columnData.slice(0, 5),
        errors: analysis.errors,
        suggested: analysis.suggested
      });
    }
    
    return {
      success: true,
      totalRows: rows.length,
      headers: headers,
      columns: columns,
      sampleData: rows.slice(0, Math.min(10, rows.length)),
      hasHeaders: hasHeaders,
      delimiter: delimiter
    };
    
  } catch (error) {
    console.error('Error analyzing CSV data:', error);
    return { success: false, error: 'Failed to parse CSV: ' + error.toString() };
  }
}

/**
 * Analyzes JSON data and detects schema
 */
function analyzeJsonData(jsonContent) {
  try {
    const data = JSON.parse(jsonContent);
    
    // Handle different JSON structures
    let records = [];
    if (Array.isArray(data)) {
      records = data;
    } else if (data.data && Array.isArray(data.data)) {
      records = data.data;
    } else if (data.items && Array.isArray(data.items)) {
      records = data.items;
    } else if (data.results && Array.isArray(data.results)) {
      records = data.results;
    } else if (typeof data === 'object') {
      // Single object - wrap in array
      records = [data];
    } else {
      return { success: false, error: 'JSON structure not supported. Expected array of objects.' };
    }
    
    if (records.length === 0) {
      return { success: false, error: 'No records found in JSON data.' };
    }
    
    // Get all possible keys from all records
    const allKeys = new Set();
    records.forEach(record => {
      if (typeof record === 'object' && record !== null) {
        Object.keys(record).forEach(key => allKeys.add(key));
      }
    });
    
    const headers = Array.from(allKeys);
    
    // Analyze each column
    const columns = [];
    const sampleSize = Math.min(100, records.length);
    
    headers.forEach((key, index) => {
      const columnData = records.slice(0, sampleSize)
        .map(record => record[key])
        .filter(val => val !== null && val !== undefined && val !== '');
      
      const analysis = analyzeColumn(columnData);
      columns.push({
        index: index,
        name: key,
        originalName: key,
        dataType: analysis.type,
        nullable: analysis.nullable,
        uniqueValues: analysis.uniqueValues,
        sampleValues: columnData.slice(0, 5),
        errors: analysis.errors,
        suggested: analysis.suggested
      });
    });
    
    // Convert records to tabular format for preview
    const sampleData = [headers].concat(
      records.slice(0, 10).map(record => 
        headers.map(key => record[key] || '')
      )
    );
    
    return {
      success: true,
      totalRows: records.length + 1, // +1 for headers
      headers: headers,
      columns: columns,
      sampleData: sampleData,
      hasHeaders: true,
      jsonStructure: detectJsonStructure(data)
    };
    
  } catch (error) {
    console.error('Error analyzing JSON data:', error);
    return { success: false, error: 'Failed to parse JSON: ' + error.toString() };
  }
}

/**
 * Analyzes a column to determine data type and characteristics
 */
function analyzeColumn(values) {
  if (values.length === 0) {
    return {
      type: 'text',
      nullable: true,
      uniqueValues: 0,
      errors: [],
      suggested: { format: null, transformation: null }
    };
  }
  
  const analysis = {
    type: 'text',
    nullable: false,
    uniqueValues: new Set(values).size,
    errors: [],
    suggested: { format: null, transformation: null }
  };
  
  let numberCount = 0;
  let dateCount = 0;
  let booleanCount = 0;
  let emailCount = 0;
  let urlCount = 0;
  let emptyCount = 0;
  
  values.forEach((value, index) => {
    if (value === null || value === undefined || value === '') {
      emptyCount++;
      analysis.nullable = true;
      return;
    }
    
    const strValue = value.toString().trim();
    
    // Check for numbers
    if (!isNaN(parseFloat(strValue)) && isFinite(strValue)) {
      numberCount++;
    }
    // Check for dates
    else if (!isNaN(Date.parse(strValue))) {
      dateCount++;
    }
    // Check for booleans
    else if (['true', 'false', '1', '0', 'yes', 'no', 'y', 'n'].includes(strValue.toLowerCase())) {
      booleanCount++;
    }
    // Check for emails
    else if (strValue.includes('@') && strValue.includes('.')) {
      emailCount++;
    }
    // Check for URLs
    else if (strValue.startsWith('http://') || strValue.startsWith('https://')) {
      urlCount++;
    }
  });
  
  const totalValid = values.length - emptyCount;
  
  // Determine primary data type (>70% confidence)
  if (numberCount / totalValid > 0.7) {
    analysis.type = 'number';
    analysis.suggested.format = detectNumberFormat(values);
  } else if (dateCount / totalValid > 0.7) {
    analysis.type = 'date';
    analysis.suggested.format = detectDateFormat(values);
  } else if (booleanCount / totalValid > 0.7) {
    analysis.type = 'boolean';
    analysis.suggested.transformation = 'normalize_boolean';
  } else if (emailCount / totalValid > 0.7) {
    analysis.type = 'email';
    analysis.suggested.transformation = 'validate_email';
  } else if (urlCount / totalValid > 0.7) {
    analysis.type = 'url';
    analysis.suggested.transformation = 'validate_url';
  }
  
  // Check for potential errors or inconsistencies
  if (analysis.type === 'number' && numberCount < totalValid) {
    analysis.errors.push(`${totalValid - numberCount} values are not valid numbers`);
  }
  if (analysis.type === 'date' && dateCount < totalValid) {
    analysis.errors.push(`${totalValid - dateCount} values are not valid dates`);
  }
  
  return analysis;
}

/**
 * Detects number format patterns
 */
function detectNumberFormat(values) {
  const sample = values.filter(v => !isNaN(parseFloat(v))).slice(0, 10);
  
  let hasDecimals = false;
  let maxDecimalPlaces = 0;
  let hasCurrency = false;
  let hasPercentage = false;
  
  sample.forEach(value => {
    const str = value.toString();
    if (str.includes('.')) {
      hasDecimals = true;
      const decimalPlaces = str.split('.')[1].length;
      maxDecimalPlaces = Math.max(maxDecimalPlaces, decimalPlaces);
    }
    if (str.includes('$') || str.includes('€') || str.includes('£')) {
      hasCurrency = true;
    }
    if (str.includes('%')) {
      hasPercentage = true;
    }
  });
  
  if (hasCurrency) return 'currency';
  if (hasPercentage) return 'percentage';
  if (hasDecimals) return `decimal_${maxDecimalPlaces}`;
  return 'integer';
}

/**
 * Detects date format patterns
 */
function detectDateFormat(values) {
  const sample = values.filter(v => !isNaN(Date.parse(v))).slice(0, 5);
  
  // Common date patterns
  const patterns = [
    { regex: /^\d{4}-\d{2}-\d{2}$/, format: 'YYYY-MM-DD' },
    { regex: /^\d{2}\/\d{2}\/\d{4}$/, format: 'MM/DD/YYYY' },
    { regex: /^\d{2}-\d{2}-\d{4}$/, format: 'DD-MM-YYYY' },
    { regex: /^\d{4}\/\d{2}\/\d{2}$/, format: 'YYYY/MM/DD' },
    { regex: /^\w+ \d{1,2}, \d{4}$/, format: 'Month DD, YYYY' }
  ];
  
  for (const pattern of patterns) {
    if (sample.some(value => pattern.regex.test(value.toString().trim()))) {
      return pattern.format;
    }
  }
  
  return 'auto';
}

/**
 * Detects JSON structure type
 */
function detectJsonStructure(data) {
  if (Array.isArray(data)) return 'array';
  if (data.data && Array.isArray(data.data)) return 'data_wrapper';
  if (data.items && Array.isArray(data.items)) return 'items_wrapper';
  if (data.results && Array.isArray(data.results)) return 'results_wrapper';
  return 'single_object';
}

/**
 * Generates column headers when none exist
 */
function generateHeaders(columnCount) {
  const headers = [];
  for (let i = 0; i < columnCount; i++) {
    headers.push(`Column ${String.fromCharCode(65 + (i % 26))}`); // A, B, C, etc.
  }
  return headers;
}

/**
 * Imports data from URL
 */
function importFromUrl(config) {
  try {
    const response = UrlFetchApp.fetch(config.url, {
      method: 'GET',
      headers: config.headers || {},
      muteHttpExceptions: true
    });
    
    if (response.getResponseCode() !== 200) {
      return {
        success: false,
        error: `HTTP ${response.getResponseCode()}: ${response.getContentText()}`
      };
    }
    
    const content = response.getContentText();
    
    if (config.dataType === 'csv') {
      return analyzeCsvData(content, config.hasHeaders, config.delimiter);
    } else if (config.dataType === 'json') {
      return analyzeJsonData(content);
    } else {
      // Auto-detect format
      try {
        JSON.parse(content);
        return analyzeJsonData(content);
      } catch {
        return analyzeCsvData(content, config.hasHeaders, config.delimiter);
      }
    }
    
  } catch (error) {
    console.error('Error importing from URL:', error);
    return { success: false, error: 'Failed to fetch data: ' + error.toString() };
  }
}

/**
 * Fetches the full dataset from URL as a table (analysis results only carry sample rows)
 */
function fetchFullDataFromUrl(config) {
  const response = UrlFetchApp.fetch(config.url, {
    method: 'GET',
    headers: config.headers || {},
    muteHttpExceptions: true
  });

  if (response.getResponseCode() !== 200) {
    throw new Error(`HTTP ${response.getResponseCode()}: ${response.getContentText()}`);
  }

  const content = response.getContentText();

  if (config.dataType === 'csv') {
    return Utilities.parseCsv(content, config.delimiter);
  } else if (config.dataType === 'json') {
    return convertJsonToTable(JSON.parse(content));
  } else {
    // Auto-detect format
    try {
      return convertJsonToTable(JSON.parse(content));
    } catch {
      return Utilities.parseCsv(content, config.delimiter);
    }
  }
}

/**
 * Processes and imports the final data to sheet
 */
function processAndImportData(config) {
  try {
    let analysisResult;
    
    // Get the data based on source
    if (config.source === 'url') {
      analysisResult = importFromUrl(config);
    } else {
      // Data already provided in config
      if (config.dataType === 'csv') {
        analysisResult = analyzeCsvData(config.rawData, config.hasHeaders, config.delimiter);
      } else {
        analysisResult = analyzeJsonData(config.rawData);
      }
    }
    
    if (!analysisResult.success) {
      return analysisResult;
    }
    
    // Process the data according to column mappings
    const processedData = processDataWithMappings(analysisResult, config);
    
    if (!processedData.success) {
      return processedData;
    }
    
    // Import to sheet
    const importResult = importDataToSheet(processedData.data, config);
    
    // Log the import
    logImportOperation(config, importResult);
    
    return importResult;
    
  } catch (error) {
    console.error('Error processing and importing data:', error);
    return { success: false, error: error.toString() };
  }
}

/**
 * Processes data according to column mappings and transformations
 */
function processDataWithMappings(analysisResult, config) {
  try {
    const { sampleData, hasHeaders } = analysisResult;
    const { columnMappings, errorHandling } = config;
    
    const originalData = config.source === 'url' ? fetchFullDataFromUrl(config) :
      (config.dataType === 'csv' ?
        Utilities.parseCsv(config.rawData, config.delimiter) :
        convertJsonToTable(JSON.parse(config.rawData)));
    
    let processedData = [];
    let errors = [];
    let skippedRows = 0;
    
    // Process headers
    if (hasHeaders && config.includeHeaders) {
      const mappedHeaders = columnMappings.map(mapping => mapping.targetName || mapping.sourceName);
      processedData.push(mappedHeaders);
    }
    
    // Process data rows
    const dataRows = hasHeaders ? originalData.slice(1) : originalData;
    
    dataRows.forEach((row, rowIndex) => {
      try {
        const processedRow = [];
        let hasError = false;
        let rowErrors = [];
        
        columnMappings.forEach(mapping => {
          if (!mapping.include) return;
          
          const sourceValue = row[mapping.sourceIndex];
          let processedValue = sourceValue;
          
          // Apply transformations
          try {
            processedValue = applyTransformation(sourceValue, mapping);
          } catch (transformError) {
            rowErrors.push(`Column ${mapping.sourceName}: ${transformError.message}`);
            hasError = true;
            
            // Handle transformation errors
            if (errorHandling.onTransformError === 'skip_row') {
              return; // Skip this row entirely
            } else if (errorHandling.onTransformError === 'use_default') {
              processedValue = mapping.defaultValue || '';
            } else if (errorHandling.onTransformError === 'use_original') {
              processedValue = sourceValue;
            }
          }
          
          processedRow.push(processedValue);
        });
        
        if (hasError && errorHandling.onRowError === 'skip_row') {
          skippedRows++;
          errors.push({ row: rowIndex + 1, errors: rowErrors });
          return;
        }
        
        if (rowErrors.length > 0) {
          errors.push({ row: rowIndex + 1, errors: rowErrors });
        }
        
        processedData.push(processedRow);
        
      } catch (rowError) {
        errors.push({ row: rowIndex + 1, errors: ['Row processing error: ' + rowError.message] });
        if (errorHandling.onRowError === 'skip_row') {
          skippedRows++;
        }
      }
    });
    
    return {
      success: true,
      data: processedData,
      errors: errors,
      skippedRows: skippedRows,
      totalProcessed: processedData.length - (config.includeHeaders ? 1 : 0)
    };
    
  } catch (error) {
    console.error('Error processing data with mappings:', error);
    return { success: false, error: error.toString() };
  }
}

/**
 * Applies transformations to a single value
 */
function applyTransformation(value, mapping) {
  if (value === null || value === undefined || value === '') {
    if (mapping.required) {
      throw new Error('Required field is empty');
    }
    return mapping.defaultValue || '';
  }
  
  let result = value;
  
  // Apply data type conversions
  switch (mapping.dataType) {
    case 'number':
      result = parseFloat(result);
      if (isNaN(result)) {
        throw new Error('Invalid number format');
      }
      break;
      
    case 'integer':
      result = parseInt(result);
      if (isNaN(result)) {
        throw new Error('Invalid integer format');
      }
      break;
      
    case 'date':
      const date = new Date(result);
      if (isNaN(date.getTime())) {
        throw new Error('Invalid date format');
      }
      result = Utilities.formatDate(date, userTimeZone_(), mapping.dateFormat || 'yyyy-MM-dd');
      break;
      
    case 'boolean':
      const str = result.toString().toLowerCase();
      result = ['true', '1', 'yes', 'y'].includes(str);
      break;
      
    case 'email':
      if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(result)) {
        throw new Error('Invalid email format');
      }
      break;
      
    case 'url':
      if (!/^https?:\/\/.+/.test(result)) {
        throw new Error('Invalid URL format');
      }
      break;
      
    case 'text':
    default:
      result = result.toString();
      break;
  }
  
  // Apply string transformations
  if (typeof result === 'string') {
    if (mapping.trim) {
      result = result.trim();
    }
    if (mapping.toLowerCase) {
      result = result.toLowerCase();
    }
    if (mapping.toUpperCase) {
      result = result.toUpperCase();
    }
    if (mapping.removeSpaces) {
      result = result.replace(/\s+/g, '');
    }
    if (mapping.replacePattern && mapping.replaceWith !== undefined) {
      const regex = new RegExp(mapping.replacePattern, 'g');
      result = result.replace(regex, mapping.replaceWith);
    }
  }
  
  return result;
}

/**
 * Converts JSON data to table format
 */
function convertJsonToTable(data) {
  let records = [];
  
  if (Array.isArray(data)) {
    records = data;
  } else if (data.data && Array.isArray(data.data)) {
    records = data.data;
  } else if (data.items && Array.isArray(data.items)) {
    records = data.items;
  } else if (data.results && Array.isArray(data.results)) {
    records = data.results;
  } else {
    records = [data];
  }
  
  if (records.length === 0) return [];
  
  const allKeys = new Set();
  records.forEach(record => {
    if (typeof record === 'object' && record !== null) {
      Object.keys(record).forEach(key => allKeys.add(key));
    }
  });
  
  const headers = Array.from(allKeys);
  const table = [headers];
  
  records.forEach(record => {
    const row = headers.map(key => record[key] || '');
    table.push(row);
  });
  
  return table;
}

/**
 * Neutralises spreadsheet formula injection from imported content.
 *
 * A value from an untrusted CSV/JSON/URL that starts with =, +, - or @ would
 * otherwise land in the sheet as a LIVE formula (e.g. =IMPORTXML(...) exfiltrating
 * data, or =HYPERLINK(...) phishing). Prefixing with an apostrophe makes Sheets
 * store it as literal text; the apostrophe is not part of the cell value.
 */
function sanitizeImportedValue(value) {
  if (typeof value !== 'string') {
    return value;
  }
  // Plain numeric literals (including signed ones) cannot be formulas; keep them
  // numeric so "-2" does not land in the sheet as text.
  if (/^[+-]?\d+(\.\d+)?([eE][+-]?\d+)?$/.test(value.trim())) {
    return value;
  }
  // Leading whitespace is ignored by the formula parser, so test past it.
  if (/^\s*[=+\-@]/.test(value)) {
    return "'" + value;
  }
  return value;
}

/**
 * Applies sanitizeImportedValue across a 2D table.
 */
function sanitizeImportedTable(data) {
  return data.map(row => row.map(sanitizeImportedValue));
}

/**
 * Resolves the sheet an import should write to.
 *
 * Scheduled imports run from a clock trigger where there is no active sheet, so
 * the target is stored on the job as a sheet ID at save time and re-opened here.
 */
function resolveTargetSheet(config) {
  const spreadsheet = SpreadsheetApp.getActiveSpreadsheet();

  if (config && config.targetSheetId !== undefined && config.targetSheetId !== null && config.targetSheetId !== '') {
    const wanted = Number(config.targetSheetId);
    const match = spreadsheet.getSheets().filter(s => s.getSheetId() === wanted)[0];
    if (match) {
      return match;
    }
    throw new Error('The sheet this import job targets no longer exists. Re-save the job with a current sheet.');
  }

  const active = SpreadsheetApp.getActiveSheet();
  if (!active) {
    throw new Error('No target sheet recorded for this import. Open the Import Wizard and save the job again so the destination sheet is stored.');
  }
  return active;
}

/**
 * Imports processed data to Google Sheet
 */
function importDataToSheet(data, config) {
  try {
    const sheet = resolveTargetSheet(config);

    if (data.length === 0) {
      return { success: false, error: 'No data to import.' };
    }

    // Imported content is untrusted: never let it become a live formula.
    data = sanitizeImportedTable(data);

    let startCol = config.startCol || 1;
    const incremental = config.incremental && config.incremental.enabled;
    let skippedExisting = 0;
    let skippedDuplicate = 0;
    let keyHeader = '';

    // Incremental import: append only the rows whose key is not already in the
    // destination, so re-running the same import does not duplicate anything.
    if (incremental) {
      const filtered = dwFilterNewRows_(sheet, data, config, startCol);
      skippedExisting = filtered.skippedExisting;
      skippedDuplicate = filtered.skippedDuplicate;
      keyHeader = filtered.keyHeader;

      if (filtered.rows.length === 0) {
        return {
          success: true,
          rowsImported: 0,
          skippedExisting: skippedExisting,
          skippedDuplicate: skippedDuplicate,
          incremental: true,
          keyHeader: keyHeader,
          sheetName: sheet.getName(),
          message: 'Nothing new to import: all ' + skippedExisting +
            ' incoming row(s) already exist in "' + sheet.getName() + '".'
        };
      }

      // A header is only written when the destination is still empty.
      data = (filtered.header && sheet.getLastRow() === 0)
        ? [filtered.header].concat(filtered.rows)
        : filtered.rows;
    }

    // Clearing the sheet destroys whatever is there, so it is confirmed by name
    // and row count and an undo point is stored first.
    let clearSnapshot = null;
    if (config.clearSheet && !incremental) {
      const existingRows = Math.max(0, sheet.getLastRow());
      if (existingRows > 0) {
        const confirmation = dataOpsConfirmDestructive_(
          'Replace sheet contents',
          'This import clears the destination sheet before writing ' + data.length + ' row(s):',
          [{ name: sheet.getName(), rows: existingRows }]
        );
        if (!confirmation.proceed) {
          return { success: false, cancelled: true, error: confirmation.message };
        }
        clearSnapshot = dataOpsSaveSnapshot_('Import (replace sheet)', [{
          kind: 'grid',
          sheetName: sheet.getName(),
          row: 1,
          column: 1,
          values: sheet.getRange(1, 1, existingRows, Math.max(1, sheet.getLastColumn())).getValues()
        }]);
      }
      sheet.clear();
    }

    // Determine where to place data
    let startRow = config.startRow || 1;

    // If not clearing sheet, find next available row
    if (incremental || (!config.clearSheet && config.appendData)) {
      startRow = sheet.getLastRow() + 1;
    }

    // Appended rows are undone by removing exactly the rows that were added.
    const appendSnapshot = (startRow > 1 && !clearSnapshot)
      ? dataOpsSaveSnapshot_(incremental ? 'Incremental import' : 'Import (append)', [{
        kind: 'insertedRows',
        sheetName: sheet.getName(),
        at: startRow,
        count: data.length
      }])
      : null;

    // Write data to sheet
    const range = sheet.getRange(startRow, startCol, data.length, data[0].length);
    range.setValues(data);

    // Format headers if included
    if (config.includeHeaders && config.formatHeaders && startRow === 1) {
      const headerRange = sheet.getRange(startRow, startCol, 1, data[0].length);
      headerRange.setFontWeight('bold');
      headerRange.setBackground('#4285f4');
      headerRange.setFontColor('white');
    }

    // Auto-resize columns
    if (config.autoResize) {
      sheet.autoResizeColumns(startCol, data[0].length);
    }

    const snapshot = clearSnapshot || appendSnapshot;

    return {
      success: true,
      rowsImported: data.length,
      startRow: startRow,
      startCol: startCol,
      sheetName: sheet.getName(),
      incremental: incremental === true,
      keyHeader: keyHeader,
      skippedExisting: skippedExisting,
      skippedDuplicate: skippedDuplicate,
      undoId: snapshot && snapshot.saved ? snapshot.id : '',
      undoAvailable: !!(snapshot && snapshot.saved),
      undoUnavailableReason: snapshot && !snapshot.saved ? snapshot.reason : '',
      message: incremental
        ? 'Added ' + data.length + ' new row(s); skipped ' + skippedExisting +
          ' already present and ' + skippedDuplicate + ' repeated within the source.'
        : 'Imported ' + data.length + ' row(s) into "' + sheet.getName() + '".'
    };

  } catch (error) {
    console.error('Error importing data to sheet:', error);
    return { success: false, error: error.toString() };
  }
}

/**
 * Saves import job configuration
 */
function saveImportJob(jobConfig) {
  try {
    const properties = PropertiesService.getDocumentProperties();
    const jobs = JSON.parse(properties.getProperty('DW_IMPORT_JOBS') || '[]');
    
    jobConfig.id = jobConfig.id || new Date().getTime().toString();
    jobConfig.created = jobConfig.created || new Date().toISOString();
    jobConfig.lastModified = new Date().toISOString();

    // Record the destination sheet by ID. Scheduled runs happen in a clock-trigger
    // context where getActiveSheet() is undefined, so the target must be stored.
    if (jobConfig.targetSheetId === undefined || jobConfig.targetSheetId === null || jobConfig.targetSheetId === '') {
      const activeSheet = SpreadsheetApp.getActiveSheet();
      if (activeSheet) {
        jobConfig.targetSheetId = activeSheet.getSheetId();
        jobConfig.targetSheetName = activeSheet.getName();
      }
    }
    
    const existingIndex = jobs.findIndex(job => job.id === jobConfig.id);
    if (existingIndex >= 0) {
      jobs[existingIndex] = jobConfig;
    } else {
      jobs.push(jobConfig);
    }
    
    properties.setProperty('DW_IMPORT_JOBS', JSON.stringify(jobs));
    
    return { success: true, jobId: jobConfig.id };
  } catch (error) {
    console.error('Error saving import job:', error);
    return { success: false, error: error.toString() };
  }
}

/**
 * Gets saved import jobs
 */
function getImportJobs() {
  try {
    const properties = PropertiesService.getDocumentProperties();
    const jobs = JSON.parse(properties.getProperty('DW_IMPORT_JOBS') || '[]');
    
    // Remove sensitive data before sending to frontend
    return jobs.map(job => ({
      id: job.id,
      name: job.name,
      description: job.description,
      dataType: job.dataType,
      source: job.source,
      url: job.source === 'url' ? job.url : null,
      targetSheetName: job.targetSheetName || null,
      created: job.created,
      lastModified: job.lastModified,
      lastRun: job.lastRun,
      isScheduled: !!job.schedule
    }));
  } catch (error) {
    console.error('Error getting import jobs:', error);
    return [];
  }
}

/**
 * Deletes an import job
 */
function deleteImportJob(jobId) {
  try {
    const properties = PropertiesService.getDocumentProperties();
    const jobs = JSON.parse(properties.getProperty('DW_IMPORT_JOBS') || '[]');
    
    const filteredJobs = jobs.filter(job => job.id !== jobId);
    properties.setProperty('DW_IMPORT_JOBS', JSON.stringify(filteredJobs));
    
    return { success: true };
  } catch (error) {
    console.error('Error deleting import job:', error);
    return { success: false, error: error.toString() };
  }
}

/**
 * Runs a saved import job
 */
function runImportJob(jobId) {
  try {
    const properties = PropertiesService.getDocumentProperties();
    const jobs = JSON.parse(properties.getProperty('DW_IMPORT_JOBS') || '[]');
    const job = jobs.find(j => j.id === jobId);
    
    if (!job) {
      return { success: false, error: 'Import job not found.' };
    }
    
    // Update last run timestamp
    job.lastRun = new Date().toISOString();
    properties.setProperty('DW_IMPORT_JOBS', JSON.stringify(jobs));
    
    // Execute the import
    const result = processAndImportData(job);
    
    return result;
  } catch (error) {
    console.error('Error running import job:', error);
    return { success: false, error: error.toString() };
  }
}

/**
 * Sets up scheduled import for a job
 */
function setupScheduledImport(jobId, schedule) {
  try {
    const properties = PropertiesService.getDocumentProperties();
    const jobs = JSON.parse(properties.getProperty('DW_IMPORT_JOBS') || '[]');
    const jobIndex = jobs.findIndex(j => j.id === jobId);
    
    if (jobIndex === -1) {
      return { success: false, error: 'Import job not found.' };
    }

    // A scheduled run has no active sheet, so refuse to schedule a job whose
    // destination sheet was never recorded.
    if (!jobs[jobIndex].targetSheetId && jobs[jobIndex].targetSheetId !== 0) {
      const activeSheet = SpreadsheetApp.getActiveSheet();
      if (!activeSheet) {
        return { success: false, error: 'This job has no target sheet recorded. Re-save it from the Import Wizard before scheduling.' };
      }
      jobs[jobIndex].targetSheetId = activeSheet.getSheetId();
      jobs[jobIndex].targetSheetName = activeSheet.getName();
    }

    // Delete existing trigger if any
    if (jobs[jobIndex].triggerId) {
      const triggers = ScriptApp.getProjectTriggers();
      const existingTrigger = triggers.find(t => t.getUniqueId() === jobs[jobIndex].triggerId);
      if (existingTrigger) {
        ScriptApp.deleteTrigger(existingTrigger);
      }
    }
    
    let trigger = null;
    
    if (schedule.frequency === 'hourly') {
      trigger = ScriptApp.newTrigger('scheduledImport')
        .timeBased()
        .everyHours(schedule.interval || 1)
        .create();
    } else if (schedule.frequency === 'daily') {
      trigger = ScriptApp.newTrigger('scheduledImport')
        .timeBased()
        .everyDays(1)
        .atHour(schedule.hour || 9)
        .create();
    } else if (schedule.frequency === 'weekly') {
      trigger = ScriptApp.newTrigger('scheduledImport')
        .timeBased()
        .everyWeeks(1)
        .onWeekDay(schedule.weekDay || ScriptApp.WeekDay.MONDAY)
        .atHour(schedule.hour || 9)
        .create();
    }
    
    if (trigger) {
      jobs[jobIndex].schedule = schedule;
      jobs[jobIndex].triggerId = trigger.getUniqueId();
      properties.setProperty('DW_IMPORT_JOBS', JSON.stringify(jobs));
      
      // Store job ID for the trigger
      properties.setProperty(`TRIGGER_${trigger.getUniqueId()}`, jobId);
    }
    
    return { success: true, triggerId: trigger ? trigger.getUniqueId() : null };
  } catch (error) {
    console.error('Error setting up scheduled import:', error);
    return { success: false, error: error.toString() };
  }
}

/**
 * Scheduled import function (called by triggers)
 */
function scheduledImport(e) {
  try {
    const properties = PropertiesService.getDocumentProperties();
    const triggerId = e.triggerUid;
    const jobId = properties.getProperty(`TRIGGER_${triggerId}`);
    
    if (!jobId) {
      console.error('No job ID found for trigger:', triggerId);
      return;
    }
    
    const result = runImportJob(jobId);
    
    // Log the result
    logImportOperation({ id: jobId, name: 'Scheduled Import' }, result);
    
  } catch (error) {
    console.error('Error in scheduled import:', error);
  }
}

/**
 * Logs import operations for history tracking
 */
function logImportOperation(config, result) {
  try {
    const properties = PropertiesService.getDocumentProperties();
    const logs = JSON.parse(properties.getProperty('DW_IMPORT_LOGS') || '[]');
    
    const logEntry = {
      timestamp: new Date().toISOString(),
      jobId: config.id,
      jobName: config.name || 'Manual Import',
      dataType: config.dataType,
      source: config.source,
      success: result.success,
      rowsImported: result.rowsImported || 0,
      errors: result.errors || [],
      // Taken from the import result: there is no active sheet under a clock trigger.
      sheetName: result.sheetName || config.targetSheetName || 'Unknown'
    };
    
    logs.push(logEntry);
    
    // Keep only last 100 logs
    if (logs.length > 100) {
      logs.splice(0, logs.length - 100);
    }
    
    properties.setProperty('DW_IMPORT_LOGS', JSON.stringify(logs));
  } catch (error) {
    console.error('Error logging import operation:', error);
  }
}

/**
 * Gets import history
 */
function getImportHistory() {
  try {
    const properties = PropertiesService.getDocumentProperties();
    const logs = JSON.parse(properties.getProperty('DW_IMPORT_LOGS') || '[]');
    return logs.reverse(); // Most recent first
  } catch (error) {
    console.error('Error getting import history:', error);
    return [];
  }
}

/**
 * Quick import functions
 */
function quickImportCSV() {
  const ui = SpreadsheetApp.getUi();
  ui.alert('Quick Import CSV', 
    'Please use the Import Wizard (DataWrangler > Open Import Wizard) to import CSV files with full control over the import process.',
    ui.ButtonSet.OK);
}

function quickImportJSON() {
  const ui = SpreadsheetApp.getUi();
  ui.alert('Quick Import JSON',
    'Please use the Import Wizard (DataWrangler > Open Import Wizard) to import JSON files with full control over the import process.',
    ui.ButtonSet.OK);
}


/**
 * Demonstration CSV for the sidebar's "Load Sample Data" button. Clearly
 * labelled as sample data in the UI, it is only placed in the paste box for the
 * user to inspect and is never imported into a sheet on its own.
 * @return {Object} { csv: string }
 */
function getSampleData() {
  return {
    csv: [
      'name,age,email,city,salary',
      'John Doe,30,john@example.com,New York,75000',
      'Jane Smith,28,jane@example.com,San Francisco,88000',
      'Amara Okafor,35,amara@example.com,Lagos,64000',
      'Luis Ortega,42,luis@example.com,Madrid,71000',
      'Wei Chen,26,wei@example.com,Singapore,69000'
    ].join('\n')
  };
}

/**
 * Include function for HTML templating
 */
function include(filename) {
  return HtmlService.createHtmlOutputFromFile(filename).getContent();
}

/**
 * The timezone the user is actually looking at.
 *
 * Session.getScriptTimeZone() returns whatever the manifest pins, which is one
 * fixed zone for everyone. Rendering a date with it shows the wrong time to
 * every user outside that zone, and near midnight the wrong DAY — a wrong
 * invoice date, a wrong due date. The spreadsheet's own timezone is the one the
 * user set and the one the sheet displays, so dates are rendered in that.
 *
 * The script zone is used only where there is no active spreadsheet at all (an
 * installable trigger, an API execution), because nothing better exists there.
 */
function userTimeZone_() {
  try {
    var ss = SpreadsheetApp.getActiveSpreadsheet();
    if (ss) return ss.getSpreadsheetTimeZone();
  } catch (error) {
    // no active spreadsheet; fall back below
  }
  return Session.getScriptTimeZone();
}


/**
 * Runs once, the moment the add-on is installed.
 *
 * Without this the menu only appears the next time the file is opened, so a
 * new user installs the add-on, looks at an unchanged spreadsheet, and
 * reasonably concludes it is broken. onOpen builds the same menu, so this
 * simply runs it now.
 */
function onInstall(e) {
  onOpen(e);
}
