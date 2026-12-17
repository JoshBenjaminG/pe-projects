// PostgreSQL Sandbox
// Real PostgreSQL (PGlite, compiled to WebAssembly) running in the browser.
// Load tables on the left, run queries on the right.

import { PRESETS } from './presets.js?v=1';

const PGLITE_URL = 'https://cdn.jsdelivr.net/npm/@electric-sql/pglite@0.6.3/dist/index.js';
const MAX_ROWS = 500;

const $ = (id) => document.getElementById(id);
const els = {
  engine: $('engine'),
  preset: $('preset'),
  setupSql: $('setupSql'),
  loadBtn: $('loadBtn'),
  restoreBtn: $('restoreBtn'),
  setupStatus: $('setupStatus'),
  schema: $('schema'),
  prompts: $('prompts'),
  promptsTab: $('promptsTab'),
  editor: $('editor'),
  runBtn: $('runBtn'),
  clearBtn: $('clearBtn'),
  results: $('results'),
};

let db = null;
let parsers = {};
let busy = false;

// ---------- Saved state (per browser; never required) ----------

const store = {
  get(key, fallback) {
    try {
      const raw = localStorage.getItem('pgsb.' + key);
      return raw === null ? fallback : JSON.parse(raw);
    } catch {
      return fallback;
    }
  },
  set(key, value) {
    try {
      localStorage.setItem('pgsb.' + key, JSON.stringify(value));
    } catch {
      /* storage unavailable: the sandbox still works, it just won't remember */
    }
  },
};

let presetKey = PRESETS[store.get('preset')] ? store.get('preset') : 'bookstore';

// ---------- Splitting SQL into statements (like psql does) ----------

// Returns [{ kind: 'sql' | 'meta', text, start }]. Handles quotes,
// dollar quotes and comments, so a ';' inside them doesn't split.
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
          if (src[i + 1] === c) { i += 2; continue; } // doubled quote = escaped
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
    if (c === ';') {
      push(i + 1);
      i++;
      continue;
    }
    if (!/\s/.test(c)) hasContent = true;
    i++;
  }
  push(src.length);
  return items;
}

// ---------- Formatting ----------

const NUMERIC_TYPES = new Set([20, 21, 23, 26, 700, 701, 1700]);

function escapeHtml(s) {
  return String(s).replace(/[&<>"']/g, (ch) => (
    { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[ch]
  ));
}

function formatValue(v) {
  if (v === null || v === undefined) return null;
  if (typeof v === 'boolean') return v ? 't' : 'f';
  if (v instanceof Date) return v.toISOString();
  if (v instanceof Uint8Array) {
    return '\\x' + Array.from(v, (b) => b.toString(16).padStart(2, '0')).join('');
  }
  if (Array.isArray(v)) {
    return '{' + v.map((x) => (x === null ? 'NULL' : formatValue(x))).join(',') + '}';
  }
  if (typeof v === 'object') return JSON.stringify(v);
  return String(v);
}

function lineOf(text, offset) {
  return text.slice(0, offset).split('\n').length;
}

// Shows a statement's code (without comment-only lines) above its result.
function statementPreview(sql) {
  const lines = sql
    .split('\n')
    .filter((l) => l.trim() && !l.trim().startsWith('--'))
    .map((l) => l.replace(/\s+$/, ''));
  const shown = lines.slice(0, 3).join('\n');
  return lines.length > 3 ? shown + '\n…' : shown;
}

function renderTable(fields, rows) {
  const shown = rows.slice(0, MAX_ROWS);
  const head = fields.map((f) => `<th>${escapeHtml(f.name)}</th>`).join('');
  const body = shown.map((row) => {
    const cells = fields.map((f, idx) => {
      // Array rows keep duplicate column names apart (e.g. two "id" columns after a join).
      const val = formatValue(Array.isArray(row) ? row[idx] : row[f.name]);
      if (val === null) return '<td class="null">NULL</td>';
      const cls = NUMERIC_TYPES.has(f.dataTypeID) ? ' class="num"' : '';
      return `<td${cls}>${escapeHtml(val)}</td>`;
    }).join('');
    return `<tr>${cells}</tr>`;
  }).join('');
  const count = rows.length === 1 ? '(1 row)' : `(${rows.length} rows)`;
  const capped = rows.length > MAX_ROWS ? ` · showing the first ${MAX_ROWS}` : '';
  return `<div class="tablewrap"><table class="grid"><thead><tr>${head}</tr></thead>` +
    `<tbody>${body}</tbody></table></div><div class="meta">${count}${capped}</div>`;
}

// The tag psql prints after a statement, e.g. "INSERT 0 1" or "ALTER TABLE".
function commandTag(result, sql) {
  const cmd = result.command || 'OK';
  const n = result.affectedRows ?? 0;
  if (cmd === 'INSERT') return `INSERT 0 ${n}`;
  if (['UPDATE', 'DELETE', 'MERGE', 'COPY'].includes(cmd)) return `${cmd} ${n}`;
  if (['CREATE', 'ALTER', 'DROP'].includes(cmd)) {
    const code = sql.replace(/--[^\n]*/g, ' ').replace(/\/\*[\s\S]*?\*\//g, ' ');
    const m = code.match(/^\s*(create|alter|drop)\s+(?:or\s+replace\s+|unique\s+|temp(?:orary)?\s+)*(materialized\s+view|\w+)/i);
    if (m) return `${m[1]} ${m[2]}`.toUpperCase().replace(/\s+/g, ' ');
  }
  return cmd;
}

function renderError(err, sourceText, stmtStart) {
  let html = `<b>ERROR:</b>  ${escapeHtml(err.message || String(err))}`;
  if (err.detail) html += `\n<b>DETAIL:</b>  ${escapeHtml(err.detail)}`;
  if (err.hint) html += `\n<b>HINT:</b>  ${escapeHtml(err.hint)}`;
  if (err.position && sourceText !== undefined) {
    const line = lineOf(sourceText, stmtStart + Number(err.position) - 1);
    html += `\n(on line ${line} of what you ran)`;
  }
  return `<div class="error">${html}</div>`;
}

// ---------- psql-style backslash commands ----------

async function runMeta(cmd) {
  const [name, ...args] = cmd.split(/\s+/);
  const target = args.join(' ').replace(/;$/, '');

  if (name === '\\dt' || name === '\\dt+') {
    const r = await db.query(`
      SELECT 'public' AS "Schema", tablename AS "Name", 'table' AS "Type"
      FROM pg_tables WHERE schemaname = 'public' ORDER BY tablename`);
    return { title: 'List of tables', results: [r], emptyText: 'Did not find any tables.' };
  }

  if (name === '\\ds') {
    const r = await db.query(`
      SELECT 'public' AS "Schema", sequencename AS "Name", 'sequence' AS "Type"
      FROM pg_sequences WHERE schemaname = 'public' ORDER BY sequencename`);
    return { title: 'List of sequences', results: [r], emptyText: 'Did not find any sequences.' };
  }

  if ((name === '\\d' || name === '\\d+') && !target) {
    const r = await db.query(`
      SELECT 'public' AS "Schema", c.relname AS "Name",
        CASE c.relkind WHEN 'r' THEN 'table' WHEN 'S' THEN 'sequence' WHEN 'v' THEN 'view'
          WHEN 'm' THEN 'materialized view' END AS "Type"
      FROM pg_class c JOIN pg_namespace n ON n.oid = c.relnamespace
      WHERE n.nspname = 'public' AND c.relkind IN ('r', 'S', 'v', 'm')
      ORDER BY c.relname`);
    return { title: 'List of relations', results: [r], emptyText: 'Did not find any relations.' };
  }

  if (name === '\\d' || name === '\\d+') {
    const rel = await db.query(
      `SELECT c.oid, c.relkind FROM pg_class c JOIN pg_namespace n ON n.oid = c.relnamespace
       WHERE n.nspname = 'public' AND c.relname = $1`, [target.replace(/^"|"$/g, '')]);
    if (!rel.rows.length) {
      return { text: `Did not find any relation named "${target}".` };
    }
    const { oid, relkind } = rel.rows[0];

    if (relkind === 'S') {
      const r = await db.query(`
        SELECT data_type AS "Type", start_value AS "Start", min_value AS "Minimum",
          max_value AS "Maximum", increment_by AS "Increment", last_value AS "Last value"
        FROM pg_sequences WHERE schemaname = 'public' AND sequencename = $1`, [target]);
      return { title: `Sequence "public.${target}"`, results: [r] };
    }

    const cols = await db.query(`
      SELECT a.attname AS "Column", format_type(a.atttypid, a.atttypmod) AS "Type",
        CASE WHEN a.attnotnull THEN 'not null' ELSE '' END AS "Nullable",
        COALESCE(pg_get_expr(d.adbin, d.adrelid), '') AS "Default"
      FROM pg_attribute a
      LEFT JOIN pg_attrdef d ON d.adrelid = a.attrelid AND d.adnum = a.attnum
      WHERE a.attrelid = $1 AND a.attnum > 0 AND NOT a.attisdropped
      ORDER BY a.attnum`, [oid]);
    const cons = await db.query(`
      SELECT contype, conname, pg_get_constraintdef(oid) AS def
      FROM pg_constraint WHERE conrelid = $1 AND contype <> 'n'
      ORDER BY CASE contype WHEN 'p' THEN 1 WHEN 'u' THEN 2 WHEN 'c' THEN 3 ELSE 4 END, conname`, [oid]);
    const refs = await db.query(`
      SELECT conrelid::regclass::text AS tbl, conname, pg_get_constraintdef(oid) AS def
      FROM pg_constraint WHERE confrelid = $1 AND contype = 'f' ORDER BY 1, 2`, [oid]);

    const groups = [
      ['Indexes / keys', cons.rows.filter((c) => c.contype === 'p' || c.contype === 'u')],
      ['Check constraints', cons.rows.filter((c) => c.contype === 'c')],
      ['Foreign-key constraints', cons.rows.filter((c) => c.contype === 'f')],
      ['Other constraints', cons.rows.filter((c) => !'pucf'.includes(c.contype))],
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
    const kind = relkind === 'v' ? 'View' : 'Table';
    return { title: `${kind} "public.${target}"`, results: [cols], footer: footer.join('\n') };
  }

  if (name === '\\?' || name === '\\h' || name === '\\help') {
    return { text: 'Supported here:\n  \\dt        list tables\n  \\ds        list sequences\n  \\d         list tables, views and sequences\n  \\d NAME    describe a table or sequence' };
  }

  return { text: `${name} isn't available in this sandbox. Try \\dt, \\ds, \\d or \\d NAME.` };
}

// ---------- Database ----------

async function startDatabase() {
  try {
    const mod = await import(PGLITE_URL);
    const keep = (v) => v;
    const t = mod.types;
    parsers = {
      [t.DATE]: keep, [t.TIMESTAMP]: keep, [t.TIMESTAMPTZ]: keep,
      [t.TIME]: keep, [t.TIMETZ]: keep, [t.INT8]: keep,
    };
    db = await mod.PGlite.create();
    const v = await db.query('SHOW server_version');
    const version = String(v.rows[0]?.server_version || '').split(' ')[0];
    els.engine.textContent = `PostgreSQL ${version} · running in your browser`;
    return true;
  } catch (err) {
    els.engine.textContent = 'PostgreSQL could not start';
    els.results.innerHTML = `<div class="error"><b>Couldn't start PostgreSQL.</b>\n` +
      `${escapeHtml(err.message || String(err))}\n\nCheck your connection and reload the page.</div>`;
    return false;
  }
}

async function loadSetup() {
  if (!db || busy) return;
  busy = true;
  setButtons();
  const sql = els.setupSql.value;
  store.set('setup.' + presetKey, sql);
  els.setupStatus.className = 'status';
  els.setupStatus.textContent = 'Loading…';

  try {
    await db.exec('DROP SCHEMA IF EXISTS public CASCADE; CREATE SCHEMA public;');
    let count = 0;
    for (const item of splitSql(sql)) {
      if (item.kind === 'meta') continue;
      try {
        await db.exec(item.text, { parsers });
        count++;
      } catch (err) {
        const line = lineOf(sql, item.start + (Number(err.position) || 1) - 1);
        els.setupStatus.className = 'status err';
        els.setupStatus.textContent =
          `Stopped at line ${line}: ${err.message}${err.detail ? ' (' + err.detail + ')' : ''}`;
        await refreshSchema();
        return;
      }
    }
    els.setupStatus.className = 'status ok';
    els.setupStatus.textContent = `Database ready: ran ${count} statement${count === 1 ? '' : 's'}.`;
    await refreshSchema();
  } finally {
    busy = false;
    setButtons();
  }
}

async function runEditor() {
  if (!db || busy) return;
  const ed = els.editor;
  const hasSelection = ed.selectionEnd > ed.selectionStart;
  const offset = hasSelection ? ed.selectionStart : 0;
  const text = hasSelection ? ed.value.slice(ed.selectionStart, ed.selectionEnd) : ed.value;
  const items = splitSql(text);

  if (!items.length) {
    els.results.innerHTML = '<div class="empty">Nothing to run. Write a query first.</div>';
    return;
  }

  busy = true;
  setButtons();
  const blocks = [];
  const fullText = ed.value;
  const label = items.length > 1;
  let changedSchema = false;

  for (const item of items) {
    const head = label ? `<div class="stmt">${escapeHtml(item.kind === 'meta' ? item.text : statementPreview(item.text))}</div>` : '';
    try {
      if (item.kind === 'meta') {
        const out = await runMeta(item.text);
        let html = head;
        if (out.title) html += `<div class="meta"><b>${escapeHtml(out.title)}</b></div>`;
        for (const r of out.results || []) {
          html += r.rows.length || !out.emptyText ? renderTable(r.fields, r.rows) : `<div class="meta">${escapeHtml(out.emptyText)}</div>`;
        }
        if (out.footer) html += `<div class="stmt">${escapeHtml(out.footer)}</div>`;
        if (out.text) html += `<div class="stmt">${escapeHtml(out.text)}</div>`;
        blocks.push(`<div class="block">${html}</div>`);
        continue;
      }

      const results = await db.exec(item.text, { parsers, rowMode: 'array' });
      let html = head;
      for (const r of results) {
        if (r.fields && r.fields.length) {
          html += renderTable(r.fields, r.rows);
          if (r.command && r.command !== 'SELECT') html += `<div class="tag">${escapeHtml(commandTag(r, item.text))}</div>`;
        } else {
          html += `<div class="tag">${escapeHtml(commandTag(r, item.text))}</div>`;
        }
        if (r.command && r.command !== 'SELECT') changedSchema = true;
      }
      blocks.push(`<div class="block">${html}</div>`);
    } catch (err) {
      blocks.push(`<div class="block">${head}${renderError(err, fullText, offset + item.start)}</div>`);
    }
  }

  els.results.innerHTML = blocks.join('');
  els.results.scrollTop = 0;
  busy = false;
  setButtons();
  if (changedSchema) await refreshSchema();
}

// ---------- Schema panel ----------

async function refreshSchema() {
  if (!db) return;
  const cols = await db.query(`
    SELECT c.relname AS tbl, a.attname AS col, format_type(a.atttypid, a.atttypmod) AS type,
      a.attnotnull AS notnull, pg_get_expr(d.adbin, d.adrelid) AS def
    FROM pg_class c
    JOIN pg_namespace n ON n.oid = c.relnamespace
    JOIN pg_attribute a ON a.attrelid = c.oid AND a.attnum > 0 AND NOT a.attisdropped
    LEFT JOIN pg_attrdef d ON d.adrelid = c.oid AND d.adnum = a.attnum
    WHERE n.nspname = 'public' AND c.relkind = 'r'
    ORDER BY c.relname, a.attnum`);
  const cons = await db.query(`
    SELECT conrelid::regclass::text AS tbl, conname, pg_get_constraintdef(oid) AS def
    FROM pg_constraint
    WHERE connamespace = 'public'::regnamespace AND contype <> 'n' AND conrelid <> 0
    ORDER BY 1, CASE contype WHEN 'p' THEN 1 WHEN 'u' THEN 2 WHEN 'c' THEN 3 ELSE 4 END, 2`);
  const seqs = await db.query(`
    SELECT sequencename AS name FROM pg_sequences WHERE schemaname = 'public' ORDER BY 1`);
  const counts = {};
  const tables = [...new Set(cols.rows.map((r) => r.tbl))];
  for (const t of tables) {
    try {
      const r = await db.query(`SELECT count(*)::int AS n FROM "${t.replace(/"/g, '""')}"`);
      counts[t] = r.rows[0].n;
    } catch {
      counts[t] = '?';
    }
  }

  if (!tables.length) {
    els.schema.innerHTML = '<div class="empty">No tables yet. Load some on the Setup tab, or create one in the editor.</div>';
    return;
  }

  const html = tables.map((t) => {
    const rows = cols.rows.filter((r) => r.tbl === t).map((r) => {
      const extra = [r.notnull ? 'not null' : '', r.def ? 'default ' + r.def : ''].filter(Boolean).join(' · ');
      return `<tr><td>${escapeHtml(r.col)}</td><td>${escapeHtml(r.type)}</td><td>${escapeHtml(extra)}</td></tr>`;
    }).join('');
    const tc = cons.rows.filter((c) => c.tbl === t)
      .map((c) => `<li><b>${escapeHtml(c.conname)}</b> ${escapeHtml(c.def)}</li>`).join('');
    const n = counts[t];
    return `<div class="tablecard"><h3>${escapeHtml(t)}<span>${n} row${n === 1 ? '' : 's'}</span></h3>` +
      `<table class="cols">${rows}</table>${tc ? `<ul class="cons">${tc}</ul>` : ''}</div>`;
  }).join('');

  const seqHtml = seqs.rows.length
    ? `<div class="label">Sequences</div><div class="seqs">${seqs.rows.map((s) => escapeHtml(s.name)).join('<br>')}</div>`
    : '';
  els.schema.innerHTML = html + seqHtml;
}

// ---------- Prompts panel ----------

function renderPrompts() {
  const preset = PRESETS[presetKey];
  const sections = preset.sections || [];
  els.promptsTab.hidden = !sections.length;
  if (!sections.length) {
    els.prompts.innerHTML = '';
    if (document.querySelector('.tabs .on')?.dataset.tab === 'prompts') showTab('setup');
    return;
  }

  const done = new Set(store.get('done.' + presetKey, []));
  const titleCase = (s) => s.toLowerCase().replace(/(^|\s|\()\w/g, (m) => m.toUpperCase());

  els.prompts.innerHTML = sections.map((section) => {
    const items = section.prompts.map((p) => `
      <div class="prompt${done.has(p.n) ? ' done' : ''}" data-n="${p.n}">
        <input type="checkbox" aria-label="Mark prompt ${p.n} done" ${done.has(p.n) ? 'checked' : ''}>
        <button type="button"><b>${p.n}.</b>${escapeHtml(p.text)}</button>
      </div>`).join('');
    return `<div class="section-title">${escapeHtml(section.label)} · ${escapeHtml(titleCase(section.title))}</div>${items}`;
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

  if (e.target.closest('button')) {
    const prompt = PRESETS[presetKey].sections.flatMap((s) => s.prompts).find((p) => p.n === n);
    const comment = prompt.text.split('\n').map((line, i) => (i === 0 ? `-- ${n}. ${line}` : `--    ${line}`)).join('\n');
    const ed = els.editor;
    const sep = ed.value.trim() ? (ed.value.endsWith('\n') ? '\n' : '\n\n') : '';
    ed.value = ed.value + sep + comment + '\n';
    store.set('editor.' + presetKey, ed.value);
    ed.focus();
    ed.selectionStart = ed.selectionEnd = ed.value.length;
    ed.scrollTop = ed.scrollHeight;
  }
});

// ---------- UI wiring ----------

function showTab(name) {
  document.querySelectorAll('.tabs button').forEach((b) => b.classList.toggle('on', b.dataset.tab === name));
  document.querySelectorAll('.tabpane').forEach((p) => { p.hidden = p.id !== 'tab-' + name; });
}

function setButtons() {
  els.runBtn.disabled = !db || busy;
  els.loadBtn.disabled = !db || busy;
  els.runBtn.textContent = busy ? 'Running…' : 'Run';
}

function applyPreset(key) {
  presetKey = key;
  store.set('preset', key);
  const preset = PRESETS[key];
  els.preset.value = key;
  els.setupSql.value = store.get('setup.' + key, preset.setup);
  els.editor.value = store.get('editor.' + key, preset.starter);
  renderPrompts();
}

// Tab inserts two spaces; Ctrl/Cmd+Enter runs.
function codeKeys(textarea, onRun) {
  textarea.addEventListener('keydown', (e) => {
    if ((e.ctrlKey || e.metaKey) && e.key === 'Enter') {
      e.preventDefault();
      onRun();
      return;
    }
    if (e.key === 'Tab' && !e.shiftKey && !e.ctrlKey && !e.metaKey && !e.altKey) {
      e.preventDefault();
      const { selectionStart: s, selectionEnd: end, value } = textarea;
      textarea.value = value.slice(0, s) + '  ' + value.slice(end);
      textarea.selectionStart = textarea.selectionEnd = s + 2;
    }
  });
}

for (const [key, preset] of Object.entries(PRESETS)) {
  const opt = document.createElement('option');
  opt.value = key;
  opt.textContent = preset.name;
  els.preset.append(opt);
}

document.querySelectorAll('.tabs button').forEach((b) => b.addEventListener('click', () => showTab(b.dataset.tab)));
els.preset.addEventListener('change', async () => {
  applyPreset(els.preset.value);
  els.results.innerHTML = '<div class="empty">Results show up here.</div>';
  await loadSetup();
});
els.loadBtn.addEventListener('click', loadSetup);
els.restoreBtn.addEventListener('click', () => {
  els.setupSql.value = PRESETS[presetKey].setup;
  store.set('setup.' + presetKey, els.setupSql.value);
  els.setupStatus.className = 'status';
  els.setupStatus.textContent = 'Original setup restored. Click Load to apply it.';
});
els.runBtn.addEventListener('click', runEditor);
els.clearBtn.addEventListener('click', () => {
  els.results.innerHTML = '<div class="empty">Results show up here.</div>';
});
els.editor.addEventListener('input', () => store.set('editor.' + presetKey, els.editor.value));
els.setupSql.addEventListener('input', () => store.set('setup.' + presetKey, els.setupSql.value));
codeKeys(els.editor, runEditor);
codeKeys(els.setupSql, loadSetup);

applyPreset(presetKey);
setButtons();

if (await startDatabase()) {
  setButtons();
  await loadSetup();
}
