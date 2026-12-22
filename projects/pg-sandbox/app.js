// PostgreSQL Sandbox: a pgAdmin-style query tool.
// Real PostgreSQL (PGlite, compiled to WebAssembly) runs in the browser.

import {
  EditorView, basicSetup, keymap, Prec, Compartment, sql, PostgreSQL, indentWithTab,
} from './codemirror.js?v=1';
import { PRESETS } from './presets.js?v=2';

const PGLITE_URL = 'https://cdn.jsdelivr.net/npm/@electric-sql/pglite@0.6.3/dist/index.js';
const MAX_ROWS = 1000;
const DEFAULT_PRESET = 'vetclinic';

const $ = (id) => document.getElementById(id);
const els = {
  engine: $('engine'), preset: $('preset'), loadPresetBtn: $('loadPresetBtn'), resetBtn: $('resetBtn'),
  uploadBtn: $('uploadBtn'), fileInput: $('fileInput'), pasteBtn: $('pasteBtn'), dataStatus: $('dataStatus'),
  refreshBtn: $('refreshBtn'), tree: $('tree'), promptsBox: $('promptsBox'), prompts: $('prompts'),
  runBtn: $('runBtn'), explainBtn: $('explainBtn'), scratchBtn: $('scratchBtn'), scratch: $('scratch'),
  scratchText: $('scratchText'), history: $('history'), clearHistoryBtn: $('clearHistoryBtn'),
  splitter: $('splitter'), topArea: $('topArea'), outData: $('out-data'), outExplain: $('out-explain'),
  outMessages: $('out-messages'), statusbar: $('statusbar'), pasteDialog: $('pasteDialog'), pasteText: $('pasteText'),
};

let db = null;
let parsers = {};
let typeNames = new Map();
let busy = false;
let view = null;
const sqlConfig = new Compartment();
const openTables = new Set();

// ---------- Saved state (this browser only; never required) ----------

const store = {
  get(key, fallback) {
    try {
      const raw = localStorage.getItem('pgsb2.' + key);
      return raw === null ? fallback : JSON.parse(raw);
    } catch {
      return fallback;
    }
  },
  set(key, value) {
    try { localStorage.setItem('pgsb2.' + key, JSON.stringify(value)); } catch { /* storage off: still works */ }
  },
};

let presetKey = PRESETS[store.get('preset')] ? store.get('preset') : DEFAULT_PRESET;

// ---------- Helpers ----------

function escapeHtml(s) {
  return String(s).replace(/[&<>"']/g, (ch) => (
    { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[ch]
  ));
}

const lineOf = (text, offset) => text.slice(0, offset).split('\n').length;
const quoteIdent = (name) => '"' + String(name).replace(/"/g, '""') + '"';

function formatValue(v) {
  if (v === null || v === undefined) return null;
  if (typeof v === 'boolean') return v ? 'true' : 'false';
  if (v instanceof Date) return v.toISOString();
  if (v instanceof Uint8Array) return '\\x' + Array.from(v, (b) => b.toString(16).padStart(2, '0')).join('');
  if (Array.isArray(v)) return '{' + v.map((x) => (x === null ? 'NULL' : formatValue(x))).join(',') + '}';
  if (typeof v === 'object') return JSON.stringify(v);
  return String(v);
}

// Shows a statement's code (without comment-only lines), trimmed to 3 lines.
function preview(text) {
  const lines = text.split('\n').filter((l) => l.trim() && !l.trim().startsWith('--')).map((l) => l.trimEnd());
  return lines.slice(0, 3).join('\n') + (lines.length > 3 ? '\n…' : '');
}

// Splits SQL into statements the way psql does: a ';' inside quotes,
// dollar quotes or comments doesn't split. Lines starting with a
// backslash (\dt, \d table) are psql meta-commands.
function splitSql(src) {
  const items = [];
  let start = 0;
  let hasContent = false;
  let i = 0;
  const push = (end) => {
    if (hasContent) items.push({ kind: 'sql', text: src.slice(start, end), start });
    start = end;
    hasContent = false;
  };
  while (i < src.length) {
    const c = src[i];
    const next = src[i + 1];
    if (c === '-' && next === '-') {
      const nl = src.indexOf('\n', i);
      i = nl === -1 ? src.length : nl + 1;
      continue;
    }
    if (c === '/' && next === '*') {
      const close = src.indexOf('*/', i + 2);
      i = close === -1 ? src.length : close + 2;
      continue;
    }
    if (c === '\\' && !hasContent) {
      const nl = src.indexOf('\n', i);
      const end = nl === -1 ? src.length : nl;
      items.push({ kind: 'meta', text: src.slice(i, end).trim(), start: i });
      i = end;
      start = i;
      continue;
    }
    if (c === "'" || c === '"') {
      hasContent = true;
      i++;
      while (i < src.length) {
        if (src[i] === c) {
          if (src[i + 1] === c) { i += 2; continue; }
          break;
        }
        i++;
      }
      i++;
      continue;
    }
    if (c === '$') {
      const m = src.slice(i).match(/^\$([A-Za-z_][A-Za-z_0-9]*)?\$/);
      if (m) {
        hasContent = true;
        const close = src.indexOf(m[0], i + m[0].length);
        i = close === -1 ? src.length : close + m[0].length;
        continue;
      }
    }
    if (c === ';') { push(i + 1); i++; continue; }
    if (!/\s/.test(c)) hasContent = true;
    i++;
  }
  push(src.length);
  return items;
}

// The tag psql prints after a statement, e.g. "INSERT 0 1" or "ALTER TABLE".
function commandTag(result, text) {
  const cmd = result.command || 'OK';
  const n = result.affectedRows ?? 0;
  if (cmd === 'SELECT') return `SELECT ${result.rows ? result.rows.length : 0}`;
  if (cmd === 'INSERT') return `INSERT 0 ${n}`;
  if (['UPDATE', 'DELETE', 'MERGE', 'COPY'].includes(cmd)) return `${cmd} ${n}`;
  if (['CREATE', 'ALTER', 'DROP'].includes(cmd)) {
    const code = text.replace(/--[^\n]*/g, ' ').replace(/\/\*[\s\S]*?\*\//g, ' ');
    const m = code.match(/^\s*(create|alter|drop)\s+(?:or\s+replace\s+|unique\s+|temp(?:orary)?\s+)*(materialized\s+view|\w+)/i);
    if (m) return `${m[1]} ${m[2]}`.toUpperCase().replace(/\s+/g, ' ');
  }
  return cmd;
}

const typeName = (oid) => typeNames.get(oid) || '';
const NUMERIC_OIDS = new Set([20, 21, 23, 26, 700, 701, 1700]);

function renderGrid(fields, rows) {
  const shown = rows.slice(0, MAX_ROWS);
  const head = '<th class="rownum"></th>' + fields.map((f) =>
    `<th>${escapeHtml(f.name)}<span class="ctype">${escapeHtml(typeName(f.dataTypeID))}</span></th>`).join('');
  const body = shown.map((row, r) => {
    const cells = fields.map((f, idx) => {
      const val = formatValue(Array.isArray(row) ? row[idx] : row[f.name]);
      if (val === null) return '<td class="null">[null]</td>';
      return `<td${NUMERIC_OIDS.has(f.dataTypeID) ? ' class="num"' : ''} title="${escapeHtml(val)}">${escapeHtml(val)}</td>`;
    }).join('');
    return `<tr><td class="rownum">${r + 1}</td>${cells}</tr>`;
  }).join('');
  return `<table class="grid"><thead><tr>${head}</tr></thead><tbody>${body}</tbody></table>`;
}

function errorText(err, fullText, stmtOffset) {
  let t = `ERROR:  ${err.message || String(err)}`;
  if (err.detail) t += `\nDETAIL:  ${err.detail}`;
  if (err.hint) t += `\nHINT:  ${err.hint}`;
  if (err.position && fullText !== undefined) {
    t += `\nLINE ${lineOf(fullText, stmtOffset + Number(err.position) - 1)}`;
  }
  return t;
}

// ---------- Tabs, status ----------

function showTop(name) {
  document.querySelectorAll('[data-top]').forEach((b) => b.classList.toggle('on', b.dataset.top === name));
  $('pane-editor').hidden = name !== 'editor';
  $('pane-history').hidden = name !== 'history';
  if (name === 'history') renderHistory();
  if (name === 'editor' && view) view.focus();
}

function showBottom(name) {
  document.querySelectorAll('[data-bottom]').forEach((b) => b.classList.toggle('on', b.dataset.bottom === name));
  els.outData.hidden = name !== 'data';
  els.outExplain.hidden = name !== 'explain';
  els.outMessages.hidden = name !== 'messages';
}

function setStatus(text) { els.statusbar.textContent = text; }

function setDataStatus(text, kind = '') {
  els.dataStatus.className = 'status' + (kind ? ' ' + kind : '');
  els.dataStatus.textContent = text;
}

function setBusy(on) {
  busy = on;
  const disabled = !db || busy;
  [els.runBtn, els.explainBtn, els.loadPresetBtn, els.resetBtn, els.uploadBtn, els.pasteBtn].forEach((b) => { b.disabled = disabled; });
  els.runBtn.textContent = busy ? 'Running…' : '▶ Run';
}

// ---------- psql-style backslash commands ----------

async function runMeta(cmd) {
  const [name, ...args] = cmd.split(/\s+/);
  const target = args.join(' ').replace(/;$/, '').replace(/^"|"$/g, '');

  if (name === '\\dt' || name === '\\dt+') {
    const r = await db.query(`SELECT 'public' AS "Schema", tablename AS "Name", 'table' AS "Type"
      FROM pg_tables WHERE schemaname = 'public' ORDER BY tablename`);
    return { title: 'List of tables', result: r };
  }
  if (name === '\\ds') {
    const r = await db.query(`SELECT 'public' AS "Schema", sequencename AS "Name", 'sequence' AS "Type"
      FROM pg_sequences WHERE schemaname = 'public' ORDER BY sequencename`);
    return { title: 'List of sequences', result: r };
  }
  if ((name === '\\d' || name === '\\d+') && !target) {
    const r = await db.query(`SELECT 'public' AS "Schema", c.relname AS "Name",
        CASE c.relkind WHEN 'r' THEN 'table' WHEN 'S' THEN 'sequence' WHEN 'v' THEN 'view' WHEN 'm' THEN 'materialized view' END AS "Type"
      FROM pg_class c JOIN pg_namespace n ON n.oid = c.relnamespace
      WHERE n.nspname = 'public' AND c.relkind IN ('r', 'S', 'v', 'm') ORDER BY c.relname`);
    return { title: 'List of relations', result: r };
  }
  if (name === '\\d' || name === '\\d+') {
    const rel = await db.query(`SELECT c.oid, c.relkind FROM pg_class c JOIN pg_namespace n ON n.oid = c.relnamespace
      WHERE n.nspname = 'public' AND c.relname = $1`, [target]);
    if (!rel.rows.length) return { text: `Did not find any relation named "${target}".` };
    const { oid, relkind } = rel.rows[0];
    if (relkind === 'S') {
      const r = await db.query(`SELECT data_type AS "Type", start_value AS "Start", min_value AS "Minimum",
          max_value AS "Maximum", increment_by AS "Increment", last_value AS "Last value"
        FROM pg_sequences WHERE schemaname = 'public' AND sequencename = $1`, [target]);
      return { title: `Sequence "public.${target}"`, result: r };
    }
    const cols = await db.query(`SELECT a.attname AS "Column", format_type(a.atttypid, a.atttypmod) AS "Type",
        CASE WHEN a.attnotnull THEN 'not null' ELSE '' END AS "Nullable",
        COALESCE(pg_get_expr(d.adbin, d.adrelid), '') AS "Default"
      FROM pg_attribute a LEFT JOIN pg_attrdef d ON d.adrelid = a.attrelid AND d.adnum = a.attnum
      WHERE a.attrelid = $1 AND a.attnum > 0 AND NOT a.attisdropped ORDER BY a.attnum`, [oid]);
    const cons = await db.query(`SELECT contype, conname, pg_get_constraintdef(oid) AS def
      FROM pg_constraint WHERE conrelid = $1 AND contype <> 'n'
      ORDER BY CASE contype WHEN 'p' THEN 1 WHEN 'u' THEN 2 WHEN 'c' THEN 3 ELSE 4 END, conname`, [oid]);
    const refs = await db.query(`SELECT conrelid::regclass::text AS tbl, conname, pg_get_constraintdef(oid) AS def
      FROM pg_constraint WHERE confrelid = $1 AND contype = 'f' ORDER BY 1, 2`, [oid]);
    const groups = [
      ['Indexes / keys', cons.rows.filter((c) => c.contype === 'p' || c.contype === 'u')],
      ['Check constraints', cons.rows.filter((c) => c.contype === 'c')],
      ['Foreign-key constraints', cons.rows.filter((c) => c.contype === 'f')],
    ];
    const footer = [];
    for (const [label, list] of groups) {
      if (!list.length) continue;
      footer.push(label + ':');
      list.forEach((c) => footer.push(`    "${c.conname}" ${c.def}`));
    }
    if (refs.rows.length) {
      footer.push('Referenced by:');
      refs.rows.forEach((r) => footer.push(`    TABLE "${r.tbl}" CONSTRAINT "${r.conname}" ${r.def}`));
    }
    return { title: `Table "public.${target}"`, result: cols, text: footer.join('\n') };
  }
  return { text: 'Supported here:\n  \\dt        list tables\n  \\ds        list sequences\n  \\d         list tables, views and sequences\n  \\d NAME    describe a table or sequence' };
}

// ---------- Running queries ----------

function editorSelectionOrAll() {
  const sel = view.state.selection.main;
  if (!sel.empty) return { text: view.state.sliceDoc(sel.from, sel.to), offset: sel.from };
  return { text: view.state.doc.toString(), offset: 0 };
}

async function runQuery() {
  if (!db || busy) return;
  const { text, offset } = editorSelectionOrAll();
  const fullText = view.state.doc.toString();
  const items = splitSql(text);
  if (!items.length) {
    els.outMessages.innerHTML = '<div class="empty">Nothing to run. Write a query first.</div>';
    showBottom('messages');
    return;
  }

  setBusy(true);
  const messages = [];
  let lastResult = null;
  let hadError = false;
  let changed = false;
  const t0 = performance.now();

  for (const item of items) {
    const label = items.length > 1 ? `<span class="stmt">${escapeHtml(item.kind === 'meta' ? item.text : preview(item.text))}</span>` : '';
    const s0 = performance.now();
    try {
      if (item.kind === 'meta') {
        const out = await runMeta(item.text);
        if (out.result) lastResult = { fields: out.result.fields, rows: out.result.rows, title: out.title };
        const extra = out.text ? '\n' + out.text : '';
        messages.push(`<div class="msg ok">${label}${escapeHtml(out.title || '')}${escapeHtml(extra)}</div>`);
        continue;
      }
      const results = await db.exec(item.text, { parsers, rowMode: 'array' });
      const ms = Math.max(1, Math.round(performance.now() - s0));
      for (const r of results) {
        if (r.fields && r.fields.length) lastResult = { fields: r.fields, rows: r.rows };
        if (r.command && r.command !== 'SELECT') changed = true;
        messages.push(`<div class="msg ok">${label}<span class="tag">${escapeHtml(commandTag(r, item.text))}</span>\n\nQuery returned successfully in ${ms} msec.</div>`);
      }
    } catch (err) {
      hadError = true;
      messages.push(`<div class="msg err">${label}${escapeHtml(errorText(err, fullText, offset + item.start))}</div>`);
    }
  }

  const total = Math.max(1, Math.round(performance.now() - t0));
  els.outMessages.innerHTML = messages.join('');

  if (lastResult) {
    els.outData.innerHTML = renderGrid(lastResult.fields, lastResult.rows);
    const capped = lastResult.rows.length > MAX_ROWS ? ` (showing the first ${MAX_ROWS})` : '';
    setStatus(`Total rows: ${lastResult.rows.length}${capped} · Query complete in ${total} msec${hadError ? ' · with errors, see Messages' : ''}`);
  } else {
    els.outData.innerHTML = '<div class="empty">No data output. The query didn\'t return any rows to show. See Messages.</div>';
    setStatus(`Query complete in ${total} msec${hadError ? ' · with errors, see Messages' : ''}`);
  }
  showBottom(hadError ? 'messages' : lastResult ? 'data' : 'messages');

  addHistory(text.trim(), !hadError, total);
  setBusy(false);
  if (changed) await refreshTree();
}

async function runExplain() {
  if (!db || busy) return;
  const { text } = editorSelectionOrAll();
  const target = splitSql(text).filter((i) => i.kind === 'sql').pop();
  if (!target) {
    els.outExplain.innerHTML = '<div class="empty">Nothing to explain. Write a query first.</div>';
    showBottom('explain');
    return;
  }
  setBusy(true);
  const stmt = target.text.trim().replace(/;\s*$/, '');
  try {
    const r = await db.query('EXPLAIN ' + stmt);
    const plan = r.rows.map((row) => Object.values(row)[0]).join('\n');
    els.outExplain.innerHTML = `<div class="msg"><span class="stmt">${escapeHtml(preview(stmt))}</span></div><pre class="plan">${escapeHtml(plan)}</pre>`;
  } catch (err) {
    els.outExplain.innerHTML = `<div class="msg err">${escapeHtml(errorText(err))}</div>`;
  }
  showBottom('explain');
  setBusy(false);
}

// ---------- Query history ----------

function addHistory(text, ok, ms) {
  if (!text) return;
  const list = store.get('history', []);
  list.unshift({ sql: text, ok, ms, at: Date.now() });
  store.set('history', list.slice(0, 100));
  if (!$('pane-history').hidden) renderHistory();
}

function renderHistory() {
  const list = store.get('history', []);
  if (!list.length) {
    els.history.innerHTML = '<li class="empty">No queries yet.</li>';
    return;
  }
  els.history.innerHTML = list.map((h, i) => {
    const when = new Date(h.at).toLocaleString([], { month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit' });
    return `<li><button data-i="${i}"><span class="hmeta${h.ok ? '' : ' err'}">${escapeHtml(when)} · ${h.ok ? 'success' : 'error'} · ${h.ms} msec</span><code>${escapeHtml(h.sql)}</code></button></li>`;
  }).join('');
}

els.history.addEventListener('click', (e) => {
  const btn = e.target.closest('button[data-i]');
  if (!btn) return;
  const h = store.get('history', [])[Number(btn.dataset.i)];
  if (!h) return;
  view.dispatch({ changes: { from: 0, to: view.state.doc.length, insert: h.sql } });
  showTop('editor');
});

els.clearHistoryBtn.addEventListener('click', () => {
  store.set('history', []);
  renderHistory();
});

// ---------- Schema tree ----------

async function refreshTree() {
  if (!db) return;
  const cols = await db.query(`
    SELECT c.relname AS tbl, a.attname AS col, format_type(a.atttypid, a.atttypmod) AS type, a.attnotnull AS notnull,
      EXISTS (SELECT 1 FROM pg_index i WHERE i.indrelid = c.oid AND i.indisprimary AND a.attnum = ANY (i.indkey::int2[])) AS pk,
      (SELECT f.confrelid::regclass::text FROM pg_constraint f
        WHERE f.conrelid = c.oid AND f.contype = 'f' AND a.attnum = ANY (f.conkey) LIMIT 1) AS fk
    FROM pg_class c
    JOIN pg_namespace n ON n.oid = c.relnamespace
    JOIN pg_attribute a ON a.attrelid = c.oid AND a.attnum > 0 AND NOT a.attisdropped
    WHERE n.nspname = 'public' AND c.relkind = 'r'
    ORDER BY c.relname, a.attnum`);
  const tables = [...new Set(cols.rows.map((r) => r.tbl))];
  const counts = {};
  for (const t of tables) {
    try {
      counts[t] = (await db.query(`SELECT count(*)::int AS n FROM ${quoteIdent(t)}`)).rows[0].n;
    } catch {
      counts[t] = '?';
    }
  }

  // Table and column names feed the editor's autocomplete.
  const schema = {};
  for (const r of cols.rows) (schema[r.tbl] ||= []).push(r.col);
  view.dispatch({ effects: sqlConfig.reconfigure(sql({ dialect: PostgreSQL, schema })) });

  if (!tables.length) {
    els.tree.innerHTML = '<div class="empty">No tables yet. Load a sample, upload a file, or run CREATE TABLE.</div>';
    return;
  }
  els.tree.innerHTML = tables.map((t) => {
    const items = cols.rows.filter((r) => r.tbl === t).map((r) => {
      const keys = (r.pk ? '<span class="key">PK</span>' : '') + (r.fk ? `<span class="key fk">FK → ${escapeHtml(r.fk)}</span>` : '');
      return `<li><span>${escapeHtml(r.col)}</span><span class="ctype">${escapeHtml(r.type)}${r.notnull && !r.pk ? ' not null' : ''}</span>${keys}</li>`;
    }).join('');
    const n = counts[t];
    return `<details data-table="${escapeHtml(t)}"${openTables.has(t) ? ' open' : ''}>
      <summary><span class="tname">${escapeHtml(t)}</span><button class="select-link" data-select="${escapeHtml(t)}" title="Run SELECT * on this table">SELECT *</button><span class="tcount">${n} row${n === 1 ? '' : 's'}</span></summary>
      <ul>${items}</ul></details>`;
  }).join('');
}

els.tree.addEventListener('toggle', (e) => {
  const d = e.target.closest('details[data-table]');
  if (!d) return;
  if (d.open) openTables.add(d.dataset.table); else openTables.delete(d.dataset.table);
}, true);

els.tree.addEventListener('click', async (e) => {
  const btn = e.target.closest('[data-select]');
  if (!btn) return;
  e.preventDefault();
  const q = `SELECT * FROM ${btn.dataset.select};`;
  const doc = view.state.doc;
  const sep = doc.length && !doc.toString().endsWith('\n') ? '\n\n' : doc.length ? '\n' : '';
  const from = doc.length + sep.length;
  view.dispatch({ changes: { from: doc.length, insert: sep + q }, selection: { anchor: from, head: from + q.length }, scrollIntoView: true });
  showTop('editor');
  await runQuery();
});

els.refreshBtn.addEventListener('click', refreshTree);

// ---------- Loading data ----------

async function wipeDatabase() {
  await db.exec('DROP SCHEMA IF EXISTS public CASCADE; CREATE SCHEMA public;');
}

// Runs a script statement by statement; stops at the first error.
async function runScript(script) {
  let count = 0;
  for (const item of splitSql(script)) {
    if (item.kind === 'meta') continue;
    try {
      await db.exec(item.text, { parsers });
      count++;
    } catch (err) {
      const line = lineOf(script, item.start + (Number(err.position) || 1) - 1);
      return { ok: false, count, message: `Stopped at line ${line}: ${err.message}${err.detail ? ' (' + err.detail + ')' : ''}` };
    }
  }
  return { ok: true, count };
}

function appendSetup(script) {
  const current = store.get('setupScript', '');
  store.set('setupScript', current ? current.trimEnd() + '\n\n' + script : script);
}

async function loadPreset(key, { keepEditor = false } = {}) {
  setBusy(true);
  presetKey = key;
  store.set('preset', key);
  const preset = PRESETS[key];
  await wipeDatabase();
  const r = await runScript(preset.setup);
  store.set('setupScript', preset.setup);
  if (r.ok) setDataStatus(`Loaded "${preset.name}".`, 'ok');
  else setDataStatus(r.message, 'err');
  renderPrompts();
  if (!keepEditor) {
    const current = view.state.doc.toString().trim();
    const isStarter = !current || Object.values(PRESETS).some((p) => p.starter.trim() === current);
    if (isStarter) view.dispatch({ changes: { from: 0, to: view.state.doc.length, insert: preset.starter } });
  }
  await refreshTree();
  setBusy(false);
}

async function addScript(script, label) {
  setBusy(true);
  const r = await runScript(script);
  if (r.count > 0 || r.ok) appendSetup(script);
  if (r.ok) setDataStatus(`${label}: ran ${r.count} statement${r.count === 1 ? '' : 's'}.`, 'ok');
  else setDataStatus(`${label}: ${r.message}`, 'err');
  await refreshTree();
  setBusy(false);
  return r.ok;
}

els.loadPresetBtn.addEventListener('click', () => loadPreset(els.preset.value));

els.resetBtn.addEventListener('click', async () => {
  setBusy(true);
  await wipeDatabase();
  store.set('setupScript', '');
  store.set('preset', 'blank');
  presetKey = 'blank';
  els.preset.value = 'blank';
  renderPrompts();
  setDataStatus('Database emptied.', 'ok');
  await refreshTree();
  setBusy(false);
});

// ---------- CSV import ----------

function parseCsv(text) {
  const rows = [];
  let row = [];
  let field = '';
  let inQuotes = false;
  for (let i = 0; i < text.length; i++) {
    const c = text[i];
    if (inQuotes) {
      if (c === '"') {
        if (text[i + 1] === '"') { field += '"'; i++; } else inQuotes = false;
      } else field += c;
      continue;
    }
    if (c === '"') inQuotes = true;
    else if (c === ',') { row.push(field); field = ''; }
    else if (c === '\n' || c === '\r') {
      if (c === '\r' && text[i + 1] === '\n') i++;
      row.push(field); field = '';
      if (row.some((v) => v !== '')) rows.push(row);
      row = [];
    } else field += c;
  }
  row.push(field);
  if (row.some((v) => v !== '')) rows.push(row);
  return rows;
}

function toIdent(raw, fallback) {
  let s = String(raw).trim().toLowerCase().replace(/[^a-z0-9_]+/g, '_').replace(/^_+|_+$/g, '');
  if (!s) s = fallback;
  if (/^[0-9]/.test(s)) s = 'c_' + s;
  return s;
}

function inferType(values) {
  const vals = values.filter((v) => v !== '');
  if (!vals.length) return 'text';
  const all = (re) => vals.every((v) => re.test(v));
  if (all(/^-?\d+$/)) return vals.every((v) => Math.abs(Number(v)) < 2147483647) ? 'integer' : 'bigint';
  if (all(/^-?(\d+\.\d*|\.\d+|\d+)$/)) return 'numeric';
  if (all(/^\d{4}-\d{2}-\d{2}$/)) return 'date';
  if (all(/^\d{4}-\d{2}-\d{2}[ T]\d{2}:\d{2}(:\d{2}(\.\d+)?)?$/)) return 'timestamp';
  if (all(/^(true|false)$/i)) return 'boolean';
  return 'text';
}

function csvToSql(text, fileName) {
  const rows = parseCsv(text.replace(/^\uFEFF/, ''));
  if (rows.length < 1) throw new Error('The file is empty.');
  const table = toIdent(fileName.replace(/\.[^.]+$/, ''), 'imported');
  const seen = new Map();
  const cols = rows[0].map((h, i) => {
    let name = toIdent(h, 'column_' + (i + 1));
    const n = (seen.get(name) || 0) + 1;
    seen.set(name, n);
    if (n > 1) name += '_' + n;
    return name;
  });
  const data = rows.slice(1);
  const types = cols.map((_, i) => inferType(data.map((r) => r[i] ?? '')));
  const literal = (v, type) => {
    if (v === undefined || v === '') return 'NULL';
    if (['integer', 'bigint', 'numeric'].includes(type)) return v;
    if (type === 'boolean') return v.toLowerCase();
    return "'" + v.replace(/'/g, "''") + "'";
  };
  let out = `DROP TABLE IF EXISTS ${quoteIdent(table)} CASCADE;\n`;
  out += `CREATE TABLE ${quoteIdent(table)} (\n${cols.map((c, i) => `  ${quoteIdent(c)} ${types[i]}`).join(',\n')}\n);\n`;
  for (let i = 0; i < data.length; i += 500) {
    const chunk = data.slice(i, i + 500);
    out += `INSERT INTO ${quoteIdent(table)} (${cols.map(quoteIdent).join(', ')}) VALUES\n`;
    out += chunk.map((r) => '  (' + cols.map((_, j) => literal(r[j], types[j])).join(', ') + ')').join(',\n') + ';\n';
  }
  return { table, sql: out, rowCount: data.length, columns: cols.length };
}

els.uploadBtn.addEventListener('click', () => els.fileInput.click());

els.fileInput.addEventListener('change', async () => {
  for (const file of els.fileInput.files) {
    const text = await file.text();
    if (/\.csv$/i.test(file.name) || file.type === 'text/csv') {
      try {
        const { table, sql: script, rowCount, columns } = csvToSql(text, file.name);
        const ok = await addScript(script, file.name);
        if (ok) setDataStatus(`${file.name}: created table "${table}" with ${columns} columns and ${rowCount} rows.`, 'ok');
      } catch (err) {
        setDataStatus(`${file.name}: ${err.message}`, 'err');
      }
    } else {
      await addScript(text, file.name);
    }
  }
  els.fileInput.value = '';
});

els.pasteBtn.addEventListener('click', () => {
  els.pasteText.value = '';
  els.pasteDialog.showModal();
  els.pasteText.focus();
});

els.pasteDialog.addEventListener('close', async () => {
  const action = els.pasteDialog.returnValue;
  const script = els.pasteText.value;
  if (!script.trim() || (action !== 'add' && action !== 'replace')) return;
  if (action === 'replace') {
    setBusy(true);
    await wipeDatabase();
    store.set('setupScript', '');
    store.set('preset', 'blank');
    presetKey = 'blank';
    els.preset.value = 'blank';
    renderPrompts();
    setBusy(false);
  }
  await addScript(script, 'Pasted SQL');
});

// ---------- Practice prompts ----------

function renderPrompts() {
  const sections = (PRESETS[presetKey] && PRESETS[presetKey].sections) || [];
  els.promptsBox.hidden = !sections.length;
  if (!sections.length) { els.prompts.innerHTML = ''; return; }
  const done = new Set(store.get('done.' + presetKey, []));
  const titleCase = (s) => s.toLowerCase().replace(/(^|\s)\w/g, (m) => m.toUpperCase());
  els.prompts.innerHTML = sections.map((section) => {
    const items = section.prompts.map((p) => `
      <div class="prompt${done.has(p.n) ? ' done' : ''}" data-n="${p.n}">
        <input type="checkbox" aria-label="Mark prompt ${p.n} done" ${done.has(p.n) ? 'checked' : ''}>
        <button type="button"><b>${p.n}.</b>${escapeHtml(p.text)}</button>
      </div>`).join('');
    return `<div class="section-label">${escapeHtml(section.label)} · ${escapeHtml(titleCase(section.title))}</div>${items}`;
  }).join('');
}

els.prompts.addEventListener('click', (e) => {
  const card = e.target.closest('.prompt');
  if (!card) return;
  const n = Number(card.dataset.n);
  if (e.target.matches('input[type=checkbox]')) {
    const done = new Set(store.get('done.' + presetKey, []));
    if (e.target.checked) done.add(n); else done.delete(n);
    store.set('done.' + presetKey, [...done]);
    card.classList.toggle('done', e.target.checked);
    return;
  }
  if (!e.target.closest('button')) return;
  const prompt = PRESETS[presetKey].sections.flatMap((s) => s.prompts).find((p) => p.n === n);
  const comment = prompt.text.split('\n').map((line, i) => (i === 0 ? `-- ${n}. ${line}` : `--    ${line}`)).join('\n');
  const doc = view.state.doc;
  const text = doc.toString();
  const sep = text.trim() ? (text.endsWith('\n') ? '\n' : '\n\n') : '';
  const insert = sep + comment + '\n';
  view.dispatch({ changes: { from: doc.length, insert }, selection: { anchor: doc.length + insert.length }, scrollIntoView: true });
  showTop('editor');
});

// ---------- Scratch pad, splitter, tabs ----------

els.scratchText.value = store.get('scratch', '');
els.scratchText.addEventListener('input', () => store.set('scratch', els.scratchText.value));

function setScratch(visible) {
  els.scratch.hidden = !visible;
  els.scratchBtn.setAttribute('aria-pressed', String(visible));
  store.set('scratchVisible', visible);
}
setScratch(store.get('scratchVisible', true));
els.scratchBtn.addEventListener('click', () => setScratch(els.scratch.hidden));

const savedHeight = store.get('topHeight', null);
if (savedHeight) document.documentElement.style.setProperty('--top-height', savedHeight + 'px');
els.splitter.addEventListener('pointerdown', (e) => {
  e.preventDefault();
  els.splitter.classList.add('drag');
  els.splitter.setPointerCapture(e.pointerId);
  const top = els.topArea.getBoundingClientRect().top;
  const move = (ev) => {
    const h = Math.max(120, Math.min(window.innerHeight - 220, ev.clientY - top));
    document.documentElement.style.setProperty('--top-height', h + 'px');
    store.set('topHeight', Math.round(h));
  };
  const up = () => {
    els.splitter.classList.remove('drag');
    els.splitter.removeEventListener('pointermove', move);
    els.splitter.removeEventListener('pointerup', up);
  };
  els.splitter.addEventListener('pointermove', move);
  els.splitter.addEventListener('pointerup', up);
});

document.querySelectorAll('[data-top]').forEach((b) => b.addEventListener('click', () => showTop(b.dataset.top)));
document.querySelectorAll('[data-bottom]').forEach((b) => b.addEventListener('click', () => showBottom(b.dataset.bottom)));
els.runBtn.addEventListener('click', runQuery);
els.explainBtn.addEventListener('click', runExplain);


// ---------- Key press panel (shows what the page receives) ----------

let currentKeyEntry = null;
function runFromKey() {
  if (currentKeyEntry) currentKeyEntry.ran = true;
  runQuery();
  return true;
}

const keylogEntries = [];
const KEY_NAMES = { Enter: 'Return', Meta: '⌘ Command', Control: '⌃ Control', Alt: '⌥ Option', Shift: '⇧ Shift', ' ': 'Space' };
const isMac = /Mac|iPhone|iPad/.test(navigator.platform);

function describeKeys(e) {
  const parts = [];
  if (e.ctrlKey && e.key !== 'Control') parts.push('⌃ Control');
  if (e.altKey && e.key !== 'Alt') parts.push('⌥ Option');
  if (e.shiftKey && e.key !== 'Shift') parts.push('⇧ Shift');
  if (e.metaKey && e.key !== 'Meta') parts.push(isMac ? '⌘ Command' : 'Win');
  parts.push(KEY_NAMES[e.key] || (e.key.length === 1 ? e.key.toUpperCase() : e.key));
  return parts.join(' + ');
}

function renderKeylog() {
  const list = $('keylogList');
  if (!keylogEntries.length) { list.innerHTML = '<li class="kl-empty">Press some keys…</li>'; return; }
  list.innerHTML = keylogEntries.map((k) => `<li>
    <div class="kl-keys">${escapeHtml(k.keys)}</div>
    <div class="kl-meta">code: ${escapeHtml(k.code)} · ${k.inEditor ? 'cursor in editor' : 'cursor NOT in editor'}</div>
    ${k.ran ? '<div class="kl-ran">▶ ran the query</div>' : k.wasRunKey ? '<div class="kl-no">did not run the query</div>' : ''}
    ${k.note ? `<div class="kl-meta">${escapeHtml(k.note)}</div>` : ''}
  </li>`).join('');
}

// Some Macs deliver Command+Return as "Command down" followed by a plain
// Return with no Command flag (usually a keyboard or launcher app in
// between). Track Command ourselves so that Return still runs the query.
let commandHeld = false;
window.addEventListener('keydown', (e) => { if (e.key === 'Meta') commandHeld = true; }, true);
window.addEventListener('keyup', (e) => { if (e.key === 'Meta') commandHeld = false; }, true);
window.addEventListener('blur', () => { commandHeld = false; });
window.addEventListener('keydown', (e) => {
  const inEditor = !!(document.activeElement && document.activeElement.closest && document.activeElement.closest('.cm-editor'));
  if (e.key === 'Enter' && commandHeld && !e.metaKey && !e.ctrlKey && inEditor) {
    e.preventDefault();
    e.stopPropagation();
    if (!$('keylog').hidden) logKey(e, inEditor, true, true);
    runQuery();
    return;
  }
  if (!$('keylog').hidden) logKey(e, inEditor, false, false);
}, true);

function logKey(e, inEditor, ran, viaHeldCommand) {
  const entry = {
    keys: viaHeldCommand ? '⌘ Command (held) + Return' : describeKeys(e),
    code: e.code || '(none)',
    inEditor,
    wasRunKey: e.key === 'Enter' || e.key === 'F5',
    ran,
    note: viaHeldCommand ? 'Chrome sent Return without ⌘, so the sandbox added it back' : '',
  };
  currentKeyEntry = ran ? null : entry;
  keylogEntries.unshift(entry);
  keylogEntries.length = Math.min(keylogEntries.length, 12);
  // Draw after the editor has handled the key (and maybe marked it as a run).
  setTimeout(renderKeylog, 0);
}

function setKeylog(visible) {
  $('keylog').hidden = !visible;
  $('keysBtn').setAttribute('aria-pressed', String(visible));
  store.set('keylogVisible', visible);
}
setKeylog(store.get('keylogVisible', false));
$('keysBtn').addEventListener('click', () => { setKeylog($('keylog').hidden); if (view) view.focus(); });
$('keylogClear').addEventListener('click', () => { keylogEntries.length = 0; renderKeylog(); if (view) view.focus(); });

// ---------- Editor ----------

for (const [key, preset] of Object.entries(PRESETS)) {
  const opt = document.createElement('option');
  opt.value = key;
  opt.textContent = preset.name;
  els.preset.append(opt);
}
els.preset.value = presetKey;

view = new EditorView({
  doc: store.get('editor', PRESETS[presetKey].starter),
  parent: $('editor'),
  extensions: [
    Prec.highest(keymap.of([
      { key: 'Mod-Enter', run: () => runFromKey() },
      // Control+Return also runs on a Mac, where Mod-Enter only means Command+Return.
      { key: 'Ctrl-Enter', run: () => runFromKey() },
      { key: 'F5', run: () => runFromKey(), preventDefault: true },
    ])),
    basicSetup,
    EditorView.lineWrapping,
    keymap.of([indentWithTab]),
    sqlConfig.of(sql({ dialect: PostgreSQL })),
    EditorView.updateListener.of((u) => { if (u.docChanged) store.set('editor', u.state.doc.toString()); }),
  ],
});
renderPrompts();
setBusy(true);

// ---------- Start PostgreSQL ----------

async function start() {
  try {
    const mod = await import(PGLITE_URL);
    const keep = (v) => v;
    const t = mod.types;
    parsers = { [t.DATE]: keep, [t.TIMESTAMP]: keep, [t.TIMESTAMPTZ]: keep, [t.TIME]: keep, [t.TIMETZ]: keep, [t.INT8]: keep };
    db = await mod.PGlite.create();
    const v = await db.query('SHOW server_version');
    els.engine.textContent = `PostgreSQL ${String(v.rows[0]?.server_version || '').split(' ')[0]} · running in your browser`;
    const types = await db.query('SELECT oid::int AS oid, format_type(oid, NULL) AS name FROM pg_type');
    typeNames = new Map(types.rows.map((r) => [r.oid, r.name]));
  } catch (err) {
    els.engine.textContent = 'PostgreSQL could not start';
    els.outMessages.innerHTML = `<div class="msg err">Couldn't start PostgreSQL: ${escapeHtml(err.message || String(err))}\nCheck your connection and reload the page.</div>`;
    showBottom('messages');
    return;
  }

  // Rebuild whatever data was loaded last time (sample, uploads, pastes).
  const saved = store.get('setupScript', null);
  if (saved === null) {
    await loadPreset(presetKey, { keepEditor: true });
  } else {
    setBusy(true);
    const r = await runScript(saved);
    if (r.ok) setDataStatus(saved.trim() ? 'Your data from last time was reloaded.' : 'Empty database.', 'ok');
    else setDataStatus('Reloading your data failed: ' + r.message, 'err');
    await refreshTree();
    setBusy(false);
  }
  setStatus('Ready. Changes made by queries reset when the page reloads; loaded data comes back.');
}

start();
