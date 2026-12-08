/**
 * DataWrangler — reusable column-mapping templates and incremental import.
 *
 * Two things that turn a one-off import into something you can run every week:
 *
 *   • A mapping saved under a name. Re-importing next month's export means
 *     picking the template, not rebuilding twelve column mappings by hand. The
 *     template matches on the SOURCE COLUMN NAME, so a file whose columns moved
 *     still maps correctly, and anything that no longer matches is reported
 *     rather than silently dropped.
 *
 *   • Incremental import. The importer appends only rows whose key column value
 *     is not already in the destination, so running the same import twice does
 *     not double the data.
 */

var DW_TEMPLATES_KEY = 'DW_COLUMN_TEMPLATES';
var DW_MAX_TEMPLATES = 50;

/* ------------------------------------------------------- mapping templates */

/**
 * The saved mapping templates. Zero-argument and never throws.
 */
function getColumnTemplates() {
  try {
    var stored = PropertiesService.getDocumentProperties().getProperty(DW_TEMPLATES_KEY);
    var templates = stored ? JSON.parse(stored) : [];
    return { success: true, templates: templates };
  } catch (error) {
    return { success: false, error: error.toString(), templates: [] };
  }
}

/**
 * Saves (or replaces) a named mapping template.
 * template = { id?, name, description?, mappings: [...] }
 */
function saveColumnTemplate(template) {
  try {
    if (!template || !template.name || !String(template.name).trim()) {
      return { success: false, error: 'Give the template a name.' };
    }
    if (!template.mappings || !template.mappings.length) {
      return { success: false, error: 'There are no column mappings to save yet.' };
    }

    var properties = PropertiesService.getDocumentProperties();
    var stored = properties.getProperty(DW_TEMPLATES_KEY);
    var templates = stored ? JSON.parse(stored) : [];

    var name = String(template.name).trim();
    var record = {
      id: template.id || dwNextTemplateId_(),
      name: name,
      description: template.description ? String(template.description) : '',
      created: template.created || new Date().toISOString(),
      updated: new Date().toISOString(),
      mappings: template.mappings.map(function (mapping) {
        return {
          sourceName: String(mapping.sourceName || ''),
          sourceIndex: Number(mapping.sourceIndex || 0),
          targetName: String(mapping.targetName || mapping.sourceName || ''),
          include: mapping.include !== false,
          dataType: mapping.dataType || 'text',
          transformation: mapping.transformation || 'none',
          defaultValue: mapping.defaultValue === undefined ? '' : mapping.defaultValue
        };
      })
    };

    var replaced = false;
    for (var i = 0; i < templates.length; i++) {
      if (templates[i].id === record.id || templates[i].name === name) {
        record.id = templates[i].id;
        record.created = templates[i].created || record.created;
        templates[i] = record;
        replaced = true;
        break;
      }
    }
    if (!replaced) templates.push(record);

    if (templates.length > DW_MAX_TEMPLATES) {
      templates = templates.slice(templates.length - DW_MAX_TEMPLATES);
    }

    properties.setProperty(DW_TEMPLATES_KEY, JSON.stringify(templates));

    return {
      success: true,
      templateId: record.id,
      replaced: replaced,
      message: (replaced ? 'Updated' : 'Saved') + ' mapping template "' + name + '".'
    };

  } catch (error) {
    return { success: false, error: error.toString() };
  }
}

/**
 * Template IDs come from a document counter, so an ID is never reissued after a
 * template is deleted.
 */
function dwNextTemplateId_() {
  var properties = PropertiesService.getDocumentProperties();
  var next = parseInt(properties.getProperty('DW_TEMPLATE_SEQ') || '0', 10) + 1;
  properties.setProperty('DW_TEMPLATE_SEQ', String(next));
  return 'TPL-' + next;
}

function deleteColumnTemplate(templateId) {
  try {
    var properties = PropertiesService.getDocumentProperties();
    var stored = properties.getProperty(DW_TEMPLATES_KEY);
    var templates = stored ? JSON.parse(stored) : [];
    var kept = [];
    var removed = 0;

    for (var i = 0; i < templates.length; i++) {
      if (templates[i].id === templateId) { removed++; continue; }
      kept.push(templates[i]);
    }

    if (!removed) return { success: false, error: 'That template no longer exists.' };

    properties.setProperty(DW_TEMPLATES_KEY, JSON.stringify(kept));
    return { success: true, message: 'Template deleted.' };

  } catch (error) {
    return { success: false, error: error.toString() };
  }
}

/**
 * Fits a saved template to the columns of the file being imported now.
 *
 * request = { templateId, sourceColumns: [{ name, index }] }
 *
 * Returns the mappings to load into the wizard, plus an honest account of what
 * did not line up: template columns missing from this file, and file columns the
 * template says nothing about.
 */
function applyColumnTemplate(request) {
  try {
    if (!request || !request.templateId) {
      return { success: false, error: 'Choose a template first.' };
    }

    var stored = PropertiesService.getDocumentProperties().getProperty(DW_TEMPLATES_KEY);
    var templates = stored ? JSON.parse(stored) : [];
    var template = null;
    var i;

    for (i = 0; i < templates.length; i++) {
      if (templates[i].id === request.templateId) { template = templates[i]; break; }
    }
    if (!template) return { success: false, error: 'That template no longer exists.' };

    var sourceColumns = request.sourceColumns || [];
    var byName = {};
    for (i = 0; i < sourceColumns.length; i++) {
      byName[dwNormaliseHeader_(sourceColumns[i].name)] = sourceColumns[i];
    }

    var mappings = [];
    var missing = [];
    var used = {};

    for (i = 0; i < template.mappings.length; i++) {
      var saved = template.mappings[i];
      var match = byName[dwNormaliseHeader_(saved.sourceName)];

      if (!match) {
        missing.push(saved.sourceName);
        continue;
      }

      used[match.name] = true;
      mappings.push({
        sourceName: match.name,
        sourceIndex: match.index,
        targetName: saved.targetName,
        include: saved.include,
        dataType: saved.dataType,
        transformation: saved.transformation,
        defaultValue: saved.defaultValue
      });
    }

    var unmapped = [];
    for (i = 0; i < sourceColumns.length; i++) {
      if (!used[sourceColumns[i].name]) unmapped.push(sourceColumns[i].name);
    }

    return {
      success: true,
      templateName: template.name,
      mappings: mappings,
      missingFromFile: missing,
      unmappedInFile: unmapped,
      message: 'Applied "' + template.name + '": ' + mappings.length + ' of ' +
        template.mappings.length + ' saved columns matched this file.'
    };

  } catch (error) {
    return { success: false, error: error.toString() };
  }
}

function dwNormaliseHeader_(name) {
  return String(name === undefined || name === null ? '' : name)
    .trim().toLowerCase().replace(/\s+/g, ' ');
}

/* ----------------------------------------------------- incremental import */

/**
 * Resolves which column of the incoming table holds the key.
 * Accepts a 1-based position or a header name.
 */
function dwResolveKeyIndex_(data, config) {
  var incremental = config.incremental || {};
  var key = incremental.keyColumn;

  if (key === undefined || key === null || key === '') {
    throw new Error('Choose the key column that identifies a row before running an incremental import.');
  }

  var asNumber = Number(key);
  if (!isNaN(asNumber) && String(asNumber) === String(key).trim() && asNumber >= 1) {
    if (asNumber > data[0].length) {
      throw new Error('Key column ' + asNumber + ' is beyond the ' + data[0].length + ' columns being imported.');
    }
    return asNumber - 1;
  }

  if (!config.includeHeaders) {
    throw new Error('A key column can only be chosen by name when the import includes a header row.');
  }

  var wanted = dwNormaliseHeader_(key);
  for (var i = 0; i < data[0].length; i++) {
    if (dwNormaliseHeader_(data[0][i]) === wanted) return i;
  }
  throw new Error('No imported column is named "' + key + '".');
}

function dwKeyText_(value) {
  if (value === null || value === undefined) return '';
  if (dataOpsIsDate_(value)) return String(value.getTime());
  return String(value).trim().toLowerCase();
}

/**
 * Drops the rows whose key is already in the destination sheet, and any repeat
 * of a key inside the incoming batch itself.
 *
 * Returns { header, rows, skippedExisting, skippedDuplicate, keyColumn, existingKeys }.
 */
function dwFilterNewRows_(sheet, data, config, startColumn) {
  var keyIndex = dwResolveKeyIndex_(data, config);
  var header = config.includeHeaders ? data[0] : null;
  var body = config.includeHeaders ? data.slice(1) : data.slice(0);

  var existing = {};
  var existingCount = 0;
  var sheetKeyColumn = startColumn + keyIndex;
  var lastRow = sheet.getLastRow();

  if (lastRow > 0 && sheetKeyColumn <= Math.max(sheet.getLastColumn(), sheetKeyColumn)) {
    // One read of the destination key column, not one lookup per incoming row.
    var existingValues = sheet.getRange(1, sheetKeyColumn, lastRow, 1).getValues();
    for (var e = 0; e < existingValues.length; e++) {
      var text = dwKeyText_(existingValues[e][0]);
      if (!text) continue;
      if (!existing[text]) { existing[text] = true; existingCount++; }
    }
  }

  var seen = {};
  var kept = [];
  var skippedExisting = 0;
  var skippedDuplicate = 0;

  for (var i = 0; i < body.length; i++) {
    var key = dwKeyText_(body[i][keyIndex]);
    if (!key) { kept.push(body[i]); continue; }
    if (existing[key]) { skippedExisting++; continue; }
    if (seen[key]) { skippedDuplicate++; continue; }
    seen[key] = true;
    kept.push(body[i]);
  }

  return {
    header: header,
    rows: kept,
    keyColumn: keyIndex + 1,
    keyHeader: header ? String(header[keyIndex]) : 'column ' + (keyIndex + 1),
    skippedExisting: skippedExisting,
    skippedDuplicate: skippedDuplicate,
    existingKeys: existingCount
  };
}

/**
 * What an incremental run would do, without importing anything.
 */
function previewIncrementalImport(config) {
  try {
    var analysis;
    if (config.source === 'url') {
      analysis = importFromUrl(config);
      if (!analysis.success) return analysis;
    }

    var table = config.source === 'url'
      ? fetchFullDataFromUrl(config)
      : (config.dataType === 'csv'
        ? Utilities.parseCsv(config.rawData, config.delimiter)
        : convertJsonToTable(JSON.parse(config.rawData)));

    if (!table || !table.length) {
      return { success: false, error: 'The source produced no rows.' };
    }

    var sheet = resolveTargetSheet(config);
    var startColumn = config.startCol || 1;
    var filtered = dwFilterNewRows_(sheet, table, config, startColumn);

    var sample = [];
    for (var i = 0; i < filtered.rows.length && i < 20; i++) {
      sample.push(filtered.rows[i].map(function (cell) {
        return cell === null || cell === undefined ? '' : String(cell);
      }));
    }

    return {
      success: true,
      sheetName: sheet.getName(),
      keyColumn: filtered.keyColumn,
      keyHeader: filtered.keyHeader,
      existingKeys: filtered.existingKeys,
      incomingRows: config.includeHeaders ? table.length - 1 : table.length,
      newRows: filtered.rows.length,
      skippedExisting: filtered.skippedExisting,
      skippedDuplicate: filtered.skippedDuplicate,
      shown: sample.length,
      sample: sample
    };

  } catch (error) {
    return { success: false, error: error.message || error.toString() };
  }
}
