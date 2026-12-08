/**
 * DataWrangler — reusable column-mapping templates.
 *
 * A mapping saved under a name turns a one-off import into something you can repeat: re-importing
 * next month's export means picking the template, not rebuilding twelve column mappings by hand.
 * A template matches on the SOURCE COLUMN NAME, so a file whose columns moved still maps
 * correctly, and anything that no longer lines up is reported rather than silently dropped.
 *
 * Every template is stored in a property of its own (a property holds at most 9 KB, so one
 * property for all templates would stop saving after a handful of wide mappings).
 */

const TEMPLATE_PREFIX_ = 'DW_TPL_';
const MAX_TEMPLATES_ = 50;

/**
 * The saved mapping templates, by name. Never throws.
 */
function getColumnTemplates() {
  try {
    const timeZone = spreadsheetTimeZone_();
    const templates = listTemplates_().map(template => ({
      id: template.id,
      name: template.name,
      description: template.description || '',
      columns: template.mappings.length,
      updatedText: template.updated ? Utilities.formatDate(new Date(template.updated), timeZone, 'yyyy-MM-dd HH:mm') : ''
    }));
    templates.sort((a, b) => a.name.toLowerCase() < b.name.toLowerCase() ? -1 : 1);
    return { success: true, templates: templates };
  } catch (error) {
    return { success: false, error: errorMessage_(error), templates: [] };
  }
}

/**
 * Saves (or replaces, when the name is already used) a named mapping template.
 * template = { name, description?, mappings: [column mapping as the wizard holds it] }
 */
function saveColumnTemplate(template) {
  return respond_(() => withDocumentLock_(() => {
    template = template || {};
    const name = String(template.name === undefined || template.name === null ? '' : template.name).trim();
    if (!name) throw userError_('Give the template a name.');
    if (name.length > 60) throw userError_('Template names can be at most 60 characters long.');
    if (!Array.isArray(template.mappings) || !template.mappings.length) {
      throw userError_('There are no column mappings to save yet. Analyze the data and set up the columns first.');
    }
    if (template.mappings.length > 200) throw userError_('A template can hold at most 200 columns.');

    const now = new Date().toISOString();
    const record = {
      id: Utilities.getUuid(),
      name: name,
      description: truncate_(String(template.description || '').trim(), 200),
      created: now,
      updated: now,
      mappings: template.mappings.map(templateMapping_)
    };
    checkStoredSize_(record, 'This mapping has too many columns or options to be saved as a template.');

    const existing = listTemplates_();
    const same = existing.filter(item => item.name.toLowerCase() === name.toLowerCase())[0];
    if (same) {
      record.id = same.id;
      record.created = same.created;
    } else if (existing.length >= MAX_TEMPLATES_) {
      throw userError_('You can keep at most ' + MAX_TEMPLATES_ + ' templates. Delete one first.');
    }
    PropertiesService.getDocumentProperties().setProperty(TEMPLATE_PREFIX_ + record.id, JSON.stringify(record));

    return {
      success: true,
      templateId: record.id,
      replaced: !!same,
      message: (same ? 'Updated' : 'Saved') + ' mapping template "' + name + '".'
    };
  }));
}

function deleteColumnTemplate(templateId) {
  return respond_(() => withDocumentLock_(() => {
    const properties = PropertiesService.getDocumentProperties();
    const template = readTemplate_(templateId);
    if (!template) throw userError_('That template no longer exists.');
    properties.deleteProperty(TEMPLATE_PREFIX_ + template.id);
    return { success: true, message: 'Template "' + template.name + '" deleted.' };
  }));
}

/**
 * Fits a saved template to the columns of the file being imported now.
 *
 * request = { templateId, sourceColumns: [{ name, index }] }
 *
 * Returns the mappings to load into the wizard, one per column of the file (a column the template
 * does not mention comes back excluded), plus an account of what did not line up: template columns
 * missing from this file and file columns the template says nothing about.
 */
function applyColumnTemplate(request) {
  return respond_(() => {
    request = request || {};
    const template = request.templateId ? readTemplate_(request.templateId) : null;
    if (!request.templateId) throw userError_('Choose a template first.');
    if (!template) throw userError_('That template no longer exists.');

    const sourceColumns = Array.isArray(request.sourceColumns) ? request.sourceColumns : [];
    const free = sourceColumns.map(column => ({ name: String(column.name), index: Number(column.index), used: false }));
    const matched = [];
    const missing = [];

    const fixedColumns = template.mappings.filter(saved => saved.sourceIndex < 0);
    template.mappings.filter(saved => saved.sourceIndex >= 0).forEach(saved => {
      const wanted = normalizeKey_(saved.sourceName);
      const match = free.filter(column => !column.used && normalizeKey_(column.name) === wanted)[0];
      if (!match) {
        missing.push(saved.sourceName);
        return;
      }
      match.used = true;
      matched.push(Object.assign({}, saved, { sourceName: match.name, sourceIndex: match.index, include: saved.include !== false }));
    });

    const unmapped = free.filter(column => !column.used);
    const matchedColumns = matched.length;
    // File order, so the mapping list reads like the file; columns the template does not know stay
    // visible but excluded.
    const mappings = sourceColumns.map(column => {
      const found = matched.filter(item => item.sourceIndex === Number(column.index))[0];
      return found || {
        sourceName: String(column.name), sourceIndex: Number(column.index), targetName: String(column.name),
        include: false, dataType: 'text', required: false, defaultValue: '', trim: false, textCase: 'none',
        findText: '', replaceText: '', dateOrder: 'mdy', dateFormat: 'yyyy-mm-dd'
      };
    }).concat(fixedColumns);

    return {
      success: true,
      templateName: template.name,
      mappings: mappings,
      matched: matchedColumns,
      missingFromFile: missing,
      unmappedInFile: unmapped.map(column => column.name),
      message: 'Applied "' + template.name + '": ' + matchedColumns + ' of ' + (template.mappings.length - fixedColumns.length) +
        ' saved columns matched this file.' +
        (unmapped.length ? ' ' + plural_(unmapped.length, 'column') + ' of the file ' + (unmapped.length === 1 ? 'is' : 'are') + ' not in the template and ' + (unmapped.length === 1 ? 'is' : 'are') + ' excluded.' : '')
    };
  });
}

/** One column mapping as stored in a template: validated, with every option kept. */
function templateMapping_(mapping) {
  mapping = mapping || {};
  const sourceIndex = Number(mapping.sourceIndex);
  return {
    sourceName: truncate_(String(mapping.sourceName === undefined || mapping.sourceName === null ? '' : mapping.sourceName), 200),
    sourceIndex: Number.isInteger(sourceIndex) && sourceIndex >= -1 ? sourceIndex : 0,
    targetName: truncate_(String(mapping.targetName === undefined || mapping.targetName === null ? '' : mapping.targetName), 200),
    include: mapping.include !== false,
    dataType: DATA_TYPES_.indexOf(mapping.dataType) >= 0 ? mapping.dataType : 'text',
    required: mapping.required === true,
    defaultValue: truncate_(String(mapping.defaultValue === undefined || mapping.defaultValue === null ? '' : mapping.defaultValue), 200),
    trim: mapping.trim === true,
    textCase: ['lower', 'upper'].indexOf(mapping.textCase) >= 0 ? mapping.textCase : 'none',
    findText: truncate_(String(mapping.findText || ''), 200),
    replaceText: truncate_(String(mapping.replaceText || ''), 200),
    dateOrder: mapping.dateOrder === 'dmy' ? 'dmy' : 'mdy',
    dateFormat: DATE_FORMATS_.indexOf(mapping.dateFormat) >= 0 ? mapping.dateFormat : 'yyyy-mm-dd'
  };
}

function listTemplates_() {
  const properties = PropertiesService.getDocumentProperties().getProperties();
  return Object.keys(properties)
    .filter(key => key.indexOf(TEMPLATE_PREFIX_) === 0)
    .map(key => parseJson_(properties[key]))
    .filter(template => template && template.id && Array.isArray(template.mappings));
}

function readTemplate_(templateId) {
  const text = PropertiesService.getDocumentProperties().getProperty(TEMPLATE_PREFIX_ + String(templateId));
  const template = text ? parseJson_(text) : null;
  return template && Array.isArray(template.mappings) ? template : null;
}
