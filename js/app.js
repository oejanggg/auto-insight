/* =====================================================================
 * app.js — UI: roles, composer, pipeline stepper, dashboard cards,
 * drag & drop (cards + fields), follow-ups, developer trace drawer.
 * ===================================================================== */
(function () {
  'use strict';
  const BI = window.BI;
  const $ = (s, el = document) => el.querySelector(s);
  const $$ = (s, el = document) => [...el.querySelectorAll(s)];
  const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  const md = (s) => esc(s).replace(/\*\*(.+?)\*\*/g, '<b>$1</b>').replace(/(^|\s)_(.+?)_(?=\s|$)/g, '$1<i>$2</i>').replace(/\n/g, '<br>');
  const uid = () => 'c' + Math.random().toString(36).slice(2, 9);

  const STORE_KEY = 'insight-studio-poc-v1';
  const store = {
    load() { try { return JSON.parse(localStorage.getItem(STORE_KEY) || 'null'); } catch { return null; } },
    save(v) { try { localStorage.setItem(STORE_KEY, JSON.stringify(v)); } catch { /* private mode etc. */ } },
    clear() { try { localStorage.removeItem(STORE_KEY); } catch { } },
  };

  // ------------------------------------------------------------------ adapters (swap here for real ones)
  const bq = new BI.MockBigQuery();
  const llm = new BI.MockLLM(BI.DATA_DICTIONARY, { latency: 380 });

  const state = { role: 'business', cards: [], title: 'Workspace dashboard', theme: 'auto', lastTrace: null };

  const EXAMPLES = [
    'What is total revenue this year?',
    'Monthly revenue trend by channel for the last 12 months',
    'Revenue share by product category this year',
    'Top 5 regions by gross margin last quarter',
    'Why did revenue in the West drop last month?',
    'Revenue by region and channel last month',
    'Average order value by category',
    'Churn rate by segment monthly',
    'Marketing spend vs leads by channel this year',
    'Cost per lead by marketing channel quarterly',
    'Daily orders in the last 30 days',
    'Compare north vs south revenue monthly',
    'Active customers by region and segment',
  ];
  const SEEDS = [
    { q: 'Monthly revenue trend by region for the last 12 months', size: 'L' },
    { q: 'Revenue share by product category this year', size: 'M' },
    { q: 'Marketing spend vs leads by channel this year', size: 'M' },
  ];

  // ------------------------------------------------------------------ helpers
  function toast(msg) {
    const t = $('#toast'); t.textContent = msg; t.classList.add('show');
    clearTimeout(toast._t); toast._t = setTimeout(() => t.classList.remove('show'), 2600);
  }
  function persist() {
    store.save({
      title: state.title, role: state.role, theme: state.theme,
      cards: state.cards.map(({ id, question, plan, sql, chartType, size, thread, viz, title }) => ({ id, question, plan, sql, chartType, size, thread: thread.slice(-12), viz, title })),
    });
  }
  const bytes = (n) => n > 1e9 ? (n / 1e9).toFixed(2) + ' GB' : n > 1e6 ? (n / 1e6).toFixed(1) + ' MB' : (n / 1e3).toFixed(0) + ' KB';

  // ------------------------------------------------------------------ roles & theme
  function setRole(role) {
    state.role = role;
    document.body.dataset.role = role;
    $$('.role-switch button').forEach((b) => b.setAttribute('aria-checked', String(b.dataset.role === role)));
    $('#dashTitle').contentEditable = role !== 'business';
    $$('.card-title').forEach((h) => (h.contentEditable = role !== 'business'));
    $$('.sql-code').forEach((ta) => (ta.readOnly = role === 'business'));
    renderDictionary();
    persist();
  }
  function applyTheme() {
    const root = document.documentElement;
    if (state.theme === 'auto') delete root.dataset.theme; else root.dataset.theme = state.theme;
    $('#themeBtn').title = 'Theme: ' + state.theme;
    $('#themeBtn').textContent = state.theme === 'dark' ? '☾' : state.theme === 'light' ? '☀' : '◐';
    requestAnimationFrame(() => state.cards.forEach(renderChart));
  }

  // ------------------------------------------------------------------ sidebar
  function renderExamples() {
    $('#examples').innerHTML = EXAMPLES.map((q) => `<li><button type="button">${esc(q)}</button></li>`).join('');
    $$('#examples button').forEach((b) => b.addEventListener('click', () => { $('#question').value = b.textContent; ask(b.textContent); }));
  }
  function renderDictionary() {
    const dict = BI.DATA_DICTIONARY;
    const editable = state.role !== 'business';
    const open = new Set($$('#dictionary details[open]').map((d) => d.dataset.table));
    if (!$('#dictionary').children.length) open.add('sales_daily');
    $('#dictionary').innerHTML = Object.entries(dict.tables).map(([t, def]) => {
      const fields = [
        ...def.columns.map((c) => ({ ...c, kind: c.role === 'time' || c.role === 'time_part' ? 'time' : c.role })),
        ...(def.metrics || []).map((m) => ({ ...m, type: 'METRIC', kind: 'metric' })),
      ].filter((f) => f.role !== 'time_part');
      return `<details class="dict-table" data-table="${t}" ${open.has(t) ? 'open' : ''}>
        <summary><span class="tname">${t}</span><span class="layer">${def.layer}</span><span class="rows">${bq.rowCount(t).toLocaleString()} rows</span></summary>
        ${editable ? `<input class="fdesc-edit" style="margin:6px 10px 0;width:calc(100% - 20px)" data-table="${t}" value="${esc(def.description)}" aria-label="Table description">` : `<p class="dict-desc">${esc(def.description)}</p>`}
        <ul class="fields">${fields.map((f) => `
          <li class="field" ${f.kind !== 'time' ? 'draggable="true"' : ''} data-table="${t}" data-col="${f.name}" data-kind="${f.kind}" title="${esc(f.description)}">
            <span class="role ${f.kind}">${{ dimension: 'D', measure: 'M', metric: 'ƒ', time: 'T' }[f.kind]}</span>
            <span><span class="fname">${f.name}</span><span class="ftype">${f.type}${f.agg ? ' · ' + f.agg : ''}</span></span>
            ${editable && f.kind !== 'time'
              ? `<input class="fsyn-edit" data-table="${t}" data-col="${f.name}" value="${esc((f.synonyms || []).join(', '))}" placeholder="synonyms, comma separated" aria-label="Synonyms for ${f.name}">`
              : f.kind !== 'time' && f.synonyms?.length ? `<span class="fsyn">≈ ${esc(f.synonyms.slice(0, 4).join(', '))}</span>` : `<span class="fdesc">${esc(f.description)}</span>`}
          </li>`).join('')}</ul>
      </details>`;
    }).join('');
    $$('#dictionary .fsyn-edit').forEach((inp) => inp.addEventListener('change', () => {
      const def = BI.DATA_DICTIONARY.tables[inp.dataset.table];
      const item = def.columns.find((c) => c.name === inp.dataset.col) || def.metrics.find((m) => m.name === inp.dataset.col);
      item.synonyms = inp.value.split(',').map((s) => s.trim()).filter(Boolean);
      toast(`Semantic layer updated: ${inp.dataset.col} synonyms (${item.synonyms.length})`);
    }));
    $$('#dictionary .fdesc-edit').forEach((inp) => inp.addEventListener('change', () => {
      BI.DATA_DICTIONARY.tables[inp.dataset.table].description = inp.value; toast('Table description updated');
    }));
    $$('#dictionary .field[draggable="true"]').forEach((li) => li.addEventListener('dragstart', (e) => {
      if (e.target.closest('input')) { e.preventDefault(); return; }
      e.dataTransfer.setData('application/x-bi-field', JSON.stringify({ table: li.dataset.table, col: li.dataset.col, kind: li.dataset.kind }));
      e.dataTransfer.setData('text/plain', li.dataset.col.replace(/_/g, ' '));
      e.dataTransfer.effectAllowed = 'copy';
    }));
  }

  // ------------------------------------------------------------------ pipeline stepper
  const STEP_DEFS = [
    ['intent', 'Capture need'], ['select', 'Read dictionary'], ['sql', 'Text-to-SQL'],
    ['query', 'Query BigQuery'], ['viz', 'Pick chart'], ['insight', 'Write insight'],
  ];
  function resetSteps() {
    $('#pipeline').hidden = false;
    $('#steps').innerHTML = STEP_DEFS.map(([k, l], i) => `<li class="step" data-key="${k}"><span class="n">${i + 1}</span>${l}<span class="ms">&nbsp;</span></li>`).join('');
  }
  function onStep(ev) {
    const li = $(`#steps .step[data-key="${ev.key}"]`);
    if (!li) return;
    li.className = 'step ' + ev.status;
    if (ev.status === 'done') li.querySelector('.ms').textContent = ev.entry.ms + ' ms';
    if (ev.status === 'error') li.querySelector('.ms').textContent = 'failed';
  }
  $('#steps').addEventListener('click', (e) => {
    const li = e.target.closest('.step.done');
    if (li && state.role === 'dev' && state.lastTrace) openTrace(state.lastTrace, li.dataset.key);
  });

  // ------------------------------------------------------------------ ask
  let busy = false;
  async function ask(question, { size = 'M', fast = false } = {}) {
    question = question.trim();
    if (!question || busy) return;
    busy = true; $('#askBtn').disabled = true;
    const prevLatency = llm.latency;
    if (fast) llm.latency = 0; else resetSteps();
    try {
      const res = await BI.runPipeline(question, { llm, bq, onStep: fast ? null : onStep });
      const card = {
        id: uid(), question, plan: res.plan, sql: res.sql, rows: res.rows, job: res.job,
        viz: { recommended: res.viz.type, reason: res.viz.reason }, chartType: res.viz.type,
        insight: res.insight, size, thread: [], trace: res.trace, history: [],
      };
      state.cards.unshift(card);
      state.lastTrace = { title: res.plan.title, trace: res.trace };
      mountCard(card, true);
      persist(); updateMeta();
      if (!fast) $('#question').value = '';
      return card;
    } catch (e) {
      console.error(e);
      toast('Pipeline failed: ' + e.message);
      if (e.trace) state.lastTrace = { title: 'Failed run', trace: e.trace };
    } finally {
      llm.latency = prevLatency; busy = false; $('#askBtn').disabled = false;
    }
  }

  // ------------------------------------------------------------------ cards
  function cardHtml(card) {
    return `
      <header class="card-head">
        <span class="drag-handle" title="Drag to rearrange" aria-label="Drag to rearrange">⋮⋮</span>
        <h3 class="card-title" spellcheck="false">${esc(card.title || card.plan.title)}</h3>
        <div class="card-tools">
          <select class="chart-type" aria-label="Chart type"></select>
          <span class="seg" role="group" aria-label="Card width">${['S', 'M', 'L'].map((s) => `<button type="button" data-size="${s}" aria-pressed="${card.size === s}">${s}</button>`).join('')}</span>
          <button type="button" class="tool-btn dev-only" data-act="trace" title="Pipeline trace">{ }</button>
          <button type="button" class="tool-btn" data-act="remove" title="Remove chart">✕</button>
        </div>
      </header>
      <div class="card-sub"><span class="q">“${esc(card.question)}”</span></div>
      <div class="viz-reason"></div>
      <div class="chart-host"></div>
      <section class="insight" aria-live="polite"></section>
      <details class="assumptions"></details>
      <details class="sql-panel">
        <summary></summary>
        <textarea class="sql-code" spellcheck="false"></textarea>
        <div class="sql-actions creator-only"><button type="button" class="ghost-btn" data-act="run-sql">Run SQL</button><span class="err"></span></div>
      </details>
      <div class="thread"></div>
      <form class="followup"><input type="text" placeholder="Ask about this chart… e.g. why? · by channel · only Online · as table" aria-label="Follow-up question"><button type="submit">Ask</button></form>
      <div class="chips"></div>`;
  }

  function mountCard(card, prepend) {
    const el = document.createElement('article');
    el.className = 'card size-' + card.size;
    el.dataset.id = card.id;
    el.innerHTML = cardHtml(card);
    const grid = $('#grid');
    prepend ? grid.prepend(el) : grid.append(el);
    card.el = el;
    $('.card-title', el).contentEditable = state.role !== 'business';
    wireCard(card);
    refreshCard(card);
    new ResizeObserver(() => echarts.getInstanceByDom($('.chart-host', el))?.resize()).observe($('.chart-host', el));
  }

  function refreshCard(card) {
    const el = card.el;
    const types = BI.Viz.allowedTypes(card.plan, card.rows);
    if (!types.includes(card.chartType)) card.chartType = card.viz.recommended;
    $('.chart-type', el).innerHTML = types.map((t) => `<option value="${t}" ${t === card.chartType ? 'selected' : ''}>${BI.Viz.LABELS[t]}${t === card.viz.recommended ? ' ★' : ''}</option>`).join('');
    $('.viz-reason', el).innerHTML = card.chartType === card.viz.recommended
      ? `<b>★ Recommended: ${BI.Viz.LABELS[card.viz.recommended]}</b> — ${esc(card.viz.reason)}`
      : `You chose <b>${BI.Viz.LABELS[card.chartType]}</b> · recommended was ${BI.Viz.LABELS[card.viz.recommended]} <button class="undo" data-act="use-rec">use recommended</button>`;
    $('.card-title', el).textContent = card.title || card.plan.title;
    const ins = card.insight;
    $('.insight', el).innerHTML = `<div class="insight-label">✦ AI insight</div><p class="headline">${md(ins.headline)}</p>${ins.bullets.length ? `<ul>${ins.bullets.map((b) => `<li>${md(b)}</li>`).join('')}</ul>` : ''}${ins.driverSql ? `<details class="creator-only sql-panel"><summary>Driver-analysis SQL (${ins.driverSql.split(';').length} queries)</summary><pre class="sql-code">${esc(ins.driverSql)}</pre></details>` : ''}`;
    const as = card.plan.assumptions || [];
    $('.assumptions', el).hidden = !as.length;
    $('.assumptions', el).innerHTML = as.length ? `<summary>${as.length} assumption${as.length > 1 ? 's' : ''} made by the LLM</summary><ul>${as.map((a) => `<li>${esc(a)}</li>`).join('')}</ul>` : '';
    const j = card.job || {};
    $('.sql-panel summary', el).textContent = `SQL · ${card.plan.table} · ${card.rows.length} rows${j.bytesProcessed ? ' · ' + bytes(j.bytesProcessed) + ' processed' : ''}${j.elapsedMs !== undefined ? ' · ' + j.elapsedMs + ' ms' : ''}`;
    $('.sql-code', el).value = card.sql;
    $('.sql-code', el).readOnly = state.role === 'business';
    renderThread(card);
    renderChips(card, ins.next || []);
    renderChart(card);
  }

  function renderChart(card) {
    if (!card.el) return;
    try { BI.Viz.render($('.chart-host', card.el), card.chartType, card.plan, card.rows); }
    catch (e) { console.error(e); $('.chart-host', card.el).innerHTML = `<div class="empty">Could not render: ${esc(e.message)}</div>`; }
  }

  function renderThread(card) {
    const th = $('.thread', card.el);
    requestAnimationFrame(() => (th.scrollTop = th.scrollHeight));
    th.innerHTML =card.thread.map((m, i) => m.role === 'user'
      ? `<div class="msg user">${esc(m.text)}</div>`
      : `<div class="msg ai ${m.thinking ? 'thinking' : ''}">${md(m.text)}${m.undo ? `<button class="undo" data-act="undo">↶ undo</button>` : ''}${m.sql ? `<details class="creator-only"><summary>SQL used</summary><pre>${esc(m.sql)}</pre></details>` : ''}</div>`).join('');
  }
  function renderChips(card, next) {
    $('.chips', card.el).innerHTML = next.slice(0, 4).map((n) => `<button type="button" class="chip">${esc(n)}</button>`).join('');
  }

  async function rerunFromSql(card, sql) {
    const res = await bq.query(sql);
    card.sql = sql; card.rows = res.rows; card.job = res;
    card.plan.sql = sql;
    const rec = BI.Viz.recommend(card.plan, card.rows);
    card.viz = { recommended: rec.type, reason: rec.reason };
    card.insight = await BI.fullInsight(llm, bq, card.plan, card.rows, false);
  }

  async function followUp(card, q) {
    q = q.trim(); if (!q) return;
    card.thread.push({ role: 'user', text: q }, { role: 'ai', text: 'Thinking…', thinking: true });
    renderThread(card);
    card.el.classList.add('busy');
    try {
      const r = await llm.followUp(card, q, bq);
      card.thread.pop();
      if (r.type === 'chart') {
        if (BI.Viz.allowedTypes(card.plan, card.rows).includes(r.chartType)) {
          card.history.push(snapshot(card));
          card.chartType = r.chartType;
          card.thread.push({ role: 'ai', text: r.text, undo: true });
        } else card.thread.push({ role: 'ai', text: `${BI.Viz.LABELS[r.chartType] || r.chartType} doesn't fit this data shape. Options: ${BI.Viz.allowedTypes(card.plan, card.rows).map((t) => BI.Viz.LABELS[t]).join(', ')}.` });
        refreshCard(card);
      } else if (r.type === 'refine') {
        card.history.push(snapshot(card));
        card.plan = r.plan; card.title = null;
        await rerunFromSql(card, r.sql);
        card.chartType = r.chartType && BI.Viz.allowedTypes(card.plan, card.rows).includes(r.chartType) ? r.chartType : card.viz.recommended;
        card.thread.push({ role: 'ai', text: r.text + '\n' + card.insight.headline, undo: true, sql: r.sql });
        refreshCard(card);
      } else {
        card.thread.push({ role: 'ai', text: r.text, sql: r.sql });
        renderThread(card);
        if (r.next?.length) renderChips(card, r.next);
      }
      card.trace = (card.trace || []).concat([{ key: 'followup', label: 'Follow-up: ' + q, prompt: BI.PROMPTS.followUp(card, q), output: { ...r, plan: r.plan ? '(new plan — see SQL)' : undefined } }]);
      persist();
    } catch (e) {
      console.error(e);
      card.thread.pop();
      card.thread.push({ role: 'ai', text: 'Sorry — that failed: ' + e.message });
      renderThread(card);
    } finally { card.el.classList.remove('busy'); }
  }
  const snapshot = (c) => ({ plan: c.plan, sql: c.sql, chartType: c.chartType, rows: c.rows, job: c.job, viz: c.viz, insight: c.insight, title: c.title });

  function wireCard(card) {
    const el = card.el;
    $('.chart-type', el).addEventListener('change', (e) => { card.chartType = e.target.value; refreshCard(card); persist(); });
    $$('.seg button', el).forEach((b) => b.addEventListener('click', () => {
      card.size = b.dataset.size; el.className = 'card size-' + card.size;
      $$('.seg button', el).forEach((x) => x.setAttribute('aria-pressed', String(x === b)));
      persist();
    }));
    el.addEventListener('click', async (e) => {
      const act = e.target.closest('[data-act]')?.dataset.act;
      if (!act) {
        const chip = e.target.closest('.chip');
        if (chip) followUp(card, chip.textContent);
        return;
      }
      if (act === 'remove') { state.cards = state.cards.filter((c) => c !== card); el.remove(); persist(); updateMeta(); }
      if (act === 'trace') openTrace({ title: card.plan.title, trace: card.trace }, null, card);
      if (act === 'use-rec') { card.chartType = card.viz.recommended; refreshCard(card); persist(); }
      if (act === 'undo') {
        const prev = card.history.pop();
        if (prev) { Object.assign(card, prev); card.thread.push({ role: 'ai', text: 'Reverted to the previous version.' }); refreshCard(card); persist(); }
      }
      if (act === 'run-sql') {
        const sql = $('.sql-code', el).value;
        $('.sql-actions .err', el).textContent = '';
        try {
          card.history.push(snapshot(card));
          await rerunFromSql(card, sql);
          card.thread.push({ role: 'ai', text: `SQL edited by ${state.role === 'dev' ? 'developer' : 'BI creator'} and re-run: ${card.rows.length} rows.`, undo: true });
          refreshCard(card); persist();
        } catch (err) { card.history.pop(); $('.sql-actions .err', el).textContent = err.message; }
      }
    });
    $('.card-title', el).addEventListener('blur', (e) => { const t = e.target.textContent.trim(); if (t && t !== card.plan.title) { card.title = t; persist(); } });
    $('.card-title', el).addEventListener('keydown', (e) => { if (e.key === 'Enter') { e.preventDefault(); e.target.blur(); } });
    $('.followup', el).addEventListener('submit', (e) => { e.preventDefault(); const inp = $('input', e.target); followUp(card, inp.value); inp.value = ''; });
    // field drop (intent-driven drag & drop)
    el.addEventListener('dragover', (e) => { if (e.dataTransfer.types.includes('application/x-bi-field')) { e.preventDefault(); el.classList.add('drop-target'); } });
    el.addEventListener('dragleave', (e) => { if (!el.contains(e.relatedTarget)) el.classList.remove('drop-target'); });
    el.addEventListener('drop', (e) => {
      el.classList.remove('drop-target');
      const raw = e.dataTransfer.getData('application/x-bi-field'); if (!raw) return;
      e.preventDefault();
      const f = JSON.parse(raw);
      if (f.table !== card.plan.table) { toast(`${f.col} lives in ${f.table}; this chart uses ${card.plan.table}. Ask a new question instead.`); return; }
      const phrase = f.col.replace(/_/g, ' ');
      followUp(card, f.kind === 'dimension' ? `break down by ${phrase}` : `show ${phrase} instead`);
    });
  }

  function updateMeta() {
    $('#dashMeta').textContent = state.cards.length ? `${state.cards.length} chart${state.cards.length > 1 ? 's' : ''} · drag ⋮⋮ to rearrange · S/M/L to resize` : '';
    $('#emptyState').hidden = state.cards.length > 0;
  }

  // ------------------------------------------------------------------ developer drawer
  function openTrace(t, focusKey, card) {
    const body = $('#drawerBody');
    $('#drawerTitle').textContent = 'Pipeline trace — ' + t.title;
    const pretty = (o) => esc(typeof o === 'string' ? o : JSON.stringify(o, (k, v) => (k === 'rows' && Array.isArray(v) ? v.slice(0, 20).concat(v.length > 20 ? [`… ${v.length - 20} more rows`] : []) : k === 'el' ? undefined : v), 2));
    body.innerHTML = `
      <div class="dev-panel">
        <div><b>Adapters</b> — LLM: <code>${esc(llm.name)}</code> · Data: <code>${esc(bq.name)}</code> (${bq.loadMs} ms to generate)</div>
        <label>Mock LLM latency per step <input type="range" min="0" max="1500" step="50" value="${llm.latency}" id="latencyRange"> <span id="latencyVal">${llm.latency} ms</span></label>
        <div style="margin-top:6px;color:var(--muted);font-size:12px">Swap points: <code>BI.MockLLM</code> → real LLM client using <code>BI.PROMPTS</code>; <code>BI.MockBigQuery</code> → BigQuery REST/SDK (via a backend). See README.</div>
      </div>
      ${(t.trace || []).length ? '' : '<p style="color:var(--muted)">No trace stored (restored from saved dashboard). Ask the question again to capture a full trace.</p>'}
      ${(t.trace || []).map((s) => `
        <details class="trace-step" ${focusKey ? (s.key === focusKey ? 'open' : '') : s.key === 'sql' ? 'open' : ''}>
          <summary><span>${esc(s.label)}</span><span class="ms">${s.ms !== undefined ? s.ms + ' ms' : ''}</span></summary>
          <div class="inner">
            ${s.prompt ? `<h4>Prompt · system</h4><pre>${esc(s.prompt.system)}</pre><h4>Prompt · user</h4><pre>${esc(s.prompt.user)}</pre>` : '<h4>Call</h4><pre>bq.query(sql) — no LLM involved</pre>'}
            <h4>${s.error ? 'Error' : 'Output'}</h4><pre>${pretty(s.error || s.output)}</pre>
          </div>
        </details>`).join('')}`;
    $('#latencyRange').addEventListener('input', (e) => { llm.latency = +e.target.value; $('#latencyVal').textContent = llm.latency + ' ms'; });
    $('#drawer').classList.add('open'); $('#drawer').setAttribute('aria-hidden', 'false');
  }
  $('#drawerClose').addEventListener('click', () => { $('#drawer').classList.remove('open'); $('#drawer').setAttribute('aria-hidden', 'true'); });
  document.addEventListener('keydown', (e) => { if (e.key === 'Escape') $('#drawerClose').click(); });

  // ------------------------------------------------------------------ boot
  async function restore(saved) {
    for (const c of saved.cards.reverse()) {
      try {
        const res = await bq.query(c.sql);
        const card = { ...c, rows: res.rows, job: res, insight: await BI.fullInsight(llm, bq, c.plan, res.rows, false), trace: [], history: [], thread: c.thread || [] };
        state.cards.unshift(card); mountCard(card, true);
      } catch (e) { console.warn('Could not restore card', e); }
    }
  }
  async function seed() {
    for (const s of [...SEEDS].reverse()) await ask(s.q, { size: s.size, fast: true });
  }

  async function boot() {
    renderExamples();
    const saved = store.load();
    if (saved) { state.title = saved.title || state.title; state.theme = saved.theme || 'auto'; }
    $('#dashTitle').textContent = state.title;
    setRole(saved?.role || 'business');
    applyTheme();
    $('#adapterPill').textContent = 'LLM: mock · BigQuery: mock (AlaSQL)';
    if (saved?.cards?.length) await restore(saved); else await seed();
    updateMeta();
    new Sortable($('#grid'), {
      handle: '.drag-handle', animation: 160, forceFallback: true, fallbackOnBody: true,
      ghostClass: 'sortable-ghost', chosenClass: 'sortable-chosen',
      onEnd: () => {
        const order = $$('#grid .card').map((el) => el.dataset.id);
        state.cards.sort((a, b) => order.indexOf(a.id) - order.indexOf(b.id));
        persist();
      },
    });
  }

  $$('.role-switch button').forEach((b) => b.addEventListener('click', () => setRole(b.dataset.role)));
  $('#themeBtn').addEventListener('click', () => { state.theme = { auto: 'light', light: 'dark', dark: 'auto' }[state.theme]; applyTheme(); persist(); });
  $('#resetBtn').addEventListener('click', async () => {
    store.clear(); state.cards.forEach((c) => c.el.remove()); state.cards = []; $('#pipeline').hidden = true;
    await seed(); updateMeta(); toast('Demo reset');
  });
  $('#dashTitle').addEventListener('blur', (e) => { state.title = e.target.textContent.trim() || 'Workspace dashboard'; persist(); });
  $('#composer').addEventListener('submit', (e) => { e.preventDefault(); ask($('#question').value); });
  $('#question').addEventListener('keydown', (e) => { if (e.key === 'Enter' && (e.metaKey || e.ctrlKey)) { e.preventDefault(); ask($('#question').value); } });
  window.matchMedia('(prefers-color-scheme: dark)').addEventListener('change', () => state.cards.forEach(renderChart));

  boot();
  window.BI.app = { state, ask, followUp, llm, bq };
})();
