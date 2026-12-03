// A small in-memory stand-in for the Google services Code.gs uses, so the real server code can run in Node.
// Sheet cells are stored as strings, which is the harshest case for the code's number/boolean handling.
const fs = require('fs'), path = require('path'), vm = require('vm');

function makeWorld(opts) {
  opts = opts || {};
  const state = { user: '', props: {}, files: {}, folders: {}, nextId: 1, triggers: [], doc: null, reads: 0, cache: {}, mails: [], mailFail: '' };
  const id = p => p + (state.nextId++);

  class Sheet {
    constructor(name) { this.name = name; this.cells = []; this.frozen = 0; }
    get(r, c) { return (this.cells[r - 1] && this.cells[r - 1][c - 1]) || ''; }
    set(r, c, v) { while (this.cells.length < r) this.cells.push([]); const row = this.cells[r - 1]; while (row.length < c) row.push(''); row[c - 1] = v === null || v === undefined ? '' : String(v); }
    getLastRow() { for (let i = this.cells.length; i > 0; i--) if (this.cells[i - 1].some(x => x !== '')) return i; return 0; }
    getLastColumn() { return this.cells.reduce((m, r) => Math.max(m, r.length), 0); }
    getMaxRows() { return 1000; }
    setFrozenRows(n) { this.frozen = n; }
    appendRow(vals) { const r = this.getLastRow() + 1; vals.forEach((v, i) => this.set(r, i + 1, v)); }
    getRange(r, c, nr, nc) {
      const sh = this; nr = nr || 1; nc = nc || 1;
      const rng = {
        getValues: () => (state.reads++, Array.from({ length: nr }, (_, i) => Array.from({ length: nc }, (_, j) => sh.get(r + i, c + j)))),
        setValues: vals => { vals.forEach((row, i) => row.forEach((v, j) => sh.set(r + i, c + j, v))); return rng; },
        setValue: v => { sh.set(r, c, v); return rng; },
        getValue: () => sh.get(r, c),
        clearContent: () => { for (let i = 0; i < nr; i++) for (let j = 0; j < nc; j++) sh.set(r + i, c + j, ''); return rng; },
        setNumberFormat: () => rng, setFontWeight: () => rng, setBackground: () => rng
      };
      return rng;
    }
  }
  const sheets = {};
  const ss = {
    getId: () => 'sheet1', getUrl: () => 'https://example/sheet',
    getSheetByName: n => sheets[n] || null,
    insertSheet: n => (sheets[n] = new Sheet(n)),
    getSheets: () => Object.values(sheets), deleteSheet: s => { delete sheets[s.name]; }
  };
  sheets['Sheet1'] = new Sheet('Sheet1');

  const folder = (name, parent) => {
    const f = { _id: id('folder'), _name: name, _kids: [], _files: [],
      getId() { return this._id; },
      getFoldersByName(n) { const m = this._kids.filter(k => k._name === n); let i = 0; return { hasNext: () => i < m.length, next: () => m[i++] }; },
      createFolder(n) { const k = folder(n, this); this._kids.push(k); return k; },
      createFile(blob) { const file = { _id: id('file'), _blob: blob, _trashed: false, getId() { return this._id; }, getBlob() { return this._blob; }, setTrashed(t) { this._trashed = t; } }; state.files[file._id] = file; this._files.push(file); return file; } };
    state.folders[f._id] = f; return f;
  };

  const blob = (bytes, mime, name) => ({ getBytes: () => bytes, getContentType: () => mime, getName: () => name });
  const pad = n => String(n).padStart(2, '0');
  const sandbox = {
    console, Date, JSON, Math, Number, String, Array, Object, isNaN, isFinite, Error, RegExp, Logger: { log() {} },
    SpreadsheetApp: { getActiveSpreadsheet: () => ss, openById: () => ss },
    PropertiesService: { getScriptProperties: () => ({ getProperty: k => state.props[k] || null, setProperty: (k, v) => { state.props[k] = v; } }) },
    Session: { getActiveUser: () => ({ getEmail: () => state.user }), getScriptTimeZone: () => 'UTC' },
    LockService: { getScriptLock: () => ({ waitLock() {}, releaseLock() {} }) },
    Utilities: {
      formatDate: (d, tz, fmt) => { const s = d.getUTCFullYear() + '-' + pad(d.getUTCMonth() + 1) + '-' + pad(d.getUTCDate()); return fmt === 'yyyy-MM-dd' ? s : s + ' ' + pad(d.getUTCHours()) + ':' + pad(d.getUTCMinutes()); },
      base64Decode: s => Array.from(Buffer.from(s, 'base64')), base64Encode: b => Buffer.from(b).toString('base64'),
      newBlob: blob
    },
    DriveApp: { createFolder: n => folder(n), getFolderById: i => { if (!state.folders[i]) throw new Error('no folder'); return state.folders[i]; }, getFileById: i => { if (!state.files[i]) throw new Error('no file'); return state.files[i]; } },
    HtmlService: {},
    ScriptApp: { getService: () => ({ getUrl: () => 'https://script.google.com/macros/s/TEST/exec' }), getProjectTriggers: () => state.triggers, deleteTrigger: t => { state.triggers = state.triggers.filter(x => x !== t); },
      newTrigger: fn => { const spec = { fn }; const b = { timeBased: () => b, everyDays: () => b, atHour: () => b, create: () => { state.triggers.push({ getHandlerFunction: () => fn, spec }); return spec; } }; return b; } },
    MailApp: { sendEmail: o => { if (state.mailFail) throw new Error(state.mailFail); state.mails.push(o); } },
    DocumentApp: docApp(state),
    CacheService: { getScriptCache: () => ({ get: k => (k in state.cache ? state.cache[k] : null), put: (k, v) => { if (String(v).length > 100000) throw new Error('too big'); state.cache[k] = String(v); }, remove: k => { delete state.cache[k]; } }) }
  };
  Object.assign(sandbox.Session, { getEffectiveUser: () => ({ getEmail: () => 'richa.panchal@fsksurat.in' }) });
  const ctx = vm.createContext(sandbox);
  const dir = path.join(__dirname, '..', 'apps-script');
  const files = ['Config.gs', 'Logic.gs', 'SeedData.gs', 'SeedRubrics.gs'].concat(fs.readdirSync(dir).filter(f => /^SeedRubrics\d+\.gs$/.test(f)).sort(),
    ['Code.gs', 'Store.gs', 'Actions.gs', 'Work.gs', 'Admin.gs', 'Notify.gs', 'DocShape.gs', 'DocSync.gs', 'Migrate.gs']);
  if (opts.reverse) files.reverse();   // proves the app does not depend on the order files are pasted into the editor
  const src = files.map(f => fs.readFileSync(path.join(dir, f), 'utf8')).join('\n');
  const names = ['setup', 'getBootstrap', 'getActivityLog', 'saveMyTask', 'saveChecklist', 'uploadEvidence', 'removeEvidence', 'getEvidenceFile', 'assessTask', 'setTaskPlan',
    'grantReattempt', 'confirmCertification', 'enrolTrainee', 'updateTrainee', 'saveStaff', 'removeStaff', 'saveTopic', 'saveTask', 'setTaskActive', 'saveRubric',
    'saveResources', 'saveSettings', 'refreshModuleText', 'refreshModuleTextNightly', 'getContent', 'PROGRAMME', 'docBlocksToSections_', 'docKey_',
    'autosaveTask', 'getTaskWork', 'addComment', 'applyTeamChangesOct2026', 'clearCache'];
  const raw = vm.runInContext(src + `;({${names.join(',')}, SHEETS})`, ctx);
  // Every call from the page is a new request in Apps Script, so the per-request memo starts empty each time.
  const api = {};
  Object.keys(raw).forEach(n => { api[n] = typeof raw[n] === 'function' ? (...a) => { vm.runInContext('MEMO_ = {}', ctx); return raw[n](...a); } : raw[n]; });
  const plain = x => JSON.parse(JSON.stringify(x === undefined ? null : x));
  return { state, sheets, api, as(email) { state.user = email; },
    call(fn, args) { vm.runInContext('MEMO_ = {}', ctx); return plain(api[fn](...(args || []))); },
    newRequest() { vm.runInContext('MEMO_ = {}', ctx); } };
}

// A tiny stand-in for DocumentApp. A doc is built from plain blocks (the same shape DocSync.gs works with),
// optionally split across tabs, so the Google-facing reader is exercised as well as the converter.
function docApp(state) {
  const ET = { PARAGRAPH: 'P', LIST_ITEM: 'L', TABLE: 'T', INLINE_IMAGE: 'I', RICH_LINK: 'R' };
  const PH = { TITLE: 'TITLE', HEADING1: 'H1', HEADING2: 'H2', HEADING3: 'H3', HEADING4: 'H4', HEADING5: 'H5', HEADING6: 'H6', NORMAL: 'N' };
  const GT = { NUMBER: 'num', LATIN_UPPER: 'lu', LATIN_LOWER: 'll', ROMAN_UPPER: 'ru', ROMAN_LOWER: 'rl', BULLET: 'bullet' };
  const hmap = { title: PH.TITLE, h1: PH.HEADING1, h2: PH.HEADING2, h3: PH.HEADING3, h4: PH.HEADING4, '': PH.NORMAL };
  const text = runs => ({
    getText: () => runs.map(r => r.text).join(''),
    getTextAttributeIndices: () => { const out = []; let at = 0; runs.forEach(r => { out.push(at); at += r.text.length; }); return out; },
    _run(i) { let at = 0; for (const r of runs) { if (i < at + r.text.length) return r; at += r.text.length; } return {}; },
    isBold(i) { return !!this._run(i).b; }, isItalic(i) { return !!this._run(i).i; }, getLinkUrl(i) { return this._run(i).link || null; }
  });
  const el = b => {
    // runs marked chip: true are smart chips (a file or page link): not part of the text, a RICH_LINK child instead
    if (b.t === 'p') { const imgs = b.images || 0, chips = (b.runs || []).filter(r => r.chip), kids = chips.map(r => ({ getType: () => ET.RICH_LINK, asRichLink: () => ({ getTitle: () => r.text, getUrl: () => r.link }) }));
      for (let i = 0; i < imgs; i++) kids.push({ getType: () => ET.INLINE_IMAGE });
      return { getType: () => ET.PARAGRAPH, asParagraph() { return this; }, getHeading: () => hmap[b.h || ''], editAsText: () => text((b.runs || []).filter(r => !r.chip)),
      getNumChildren: () => kids.length, getChild: i => kids[i] }; }
    if (b.t === 'li') return { getType: () => ET.LIST_ITEM, asListItem() { return this; }, getGlyphType: () => b.ordered ? GT.NUMBER : GT.BULLET, getNestingLevel: () => b.level || 0, editAsText: () => text(b.runs) };
    // a cell [{t:'merged', dir}] is one Google returns for a merged cell: empty, with a column or row span of 0
    if (b.t === 'table') { const m = cell => cell.length === 1 && cell[0].t === 'merged' ? cell[0].dir : '';
      const rows = b.rows.map(r => ({ getNumCells: () => r.length, getCell: c => ({ getNumChildren: () => m(r[c]) ? 0 : r[c].length, getChild: i => el(r[c][i]),
        getColSpan: () => m(r[c]) === 'col' ? 0 : 1, getRowSpan: () => m(r[c]) === 'row' ? 0 : 1 }) }));
      return { getType: () => ET.TABLE, asTable() { return this; }, getNumRows: () => rows.length, getRow: i => rows[i] }; }
    return { getType: () => 'X' };
  };
  const body = blocks => ({ getNumChildren: () => blocks.length, getChild: i => el(blocks[i]) });
  return { ElementType: ET, ParagraphHeading: PH, GlyphType: GT,
    openById: () => {
      if (!state.doc) throw new Error('No access');
      const d = state.doc;
      if (d.tabs) { const tab = t => ({ getTitle: () => t.title || '', asDocumentTab: () => ({ getBody: () => body(t.blocks) }), getChildTabs: () => (t.children || []).map(tab) }); return { getTabs: () => d.tabs.map(tab) }; }
      return { getBody: () => body(d.blocks) };
    } };
}
module.exports = { makeWorld };
