/* =====================================================================
 * llm.js — Mock LLM + pipeline orchestration
 *
 * Every LLM step is a method that receives the exact prompt a real
 * model would get (see PROMPTS) and returns structured JSON. The mock
 * fulfils the prompt with deterministic rules over the data dictionary.
 *
 * Swap point: implement the same methods on a RealLLM class that sends
 * PROMPTS.<step>(...) to your model and JSON-parses the reply:
 *     captureIntent(question)            -> intent
 *     selectData(intent)                 -> selection
 *     text2sql(intent, selection)        -> { plan, sql }
 *     recommendViz(plan, rows)           -> { type, reason, alternatives }
 *     insight(plan, rows)                -> { headline, bullets, next }
 *     followUp(card, question, bq)       -> { type, ... }
 * ===================================================================== */
(function () {
  'use strict';
  const BI = window.BI;
  const LATEST_DATE = '2026-11-29';
  const LATEST_MONTH = '2026-11';

  // ------------------------------------------------------------------ formatting
  const compact = (n) => {
    const a = Math.abs(n);
    if (a >= 1e9) return (n / 1e9).toFixed(2) + 'B';
    if (a >= 1e6) return (n / 1e6).toFixed(2) + 'M';
    if (a >= 1e4) return (n / 1e3).toFixed(1) + 'K';
    if (a >= 100) return Math.round(n).toLocaleString('en-US');
    return (Math.round(n * 100) / 100).toLocaleString('en-US');
  };
  function fmt(v, format) {
    if (v === null || v === undefined || Number.isNaN(v)) return '–';
    if (typeof v !== 'number') return String(v);
    switch (format) {
      case 'currency': return (v < 0 ? '−$' : '$') + compact(Math.abs(v));
      case 'percent': return (v * 100).toFixed(1) + '%';
      case 'decimal': return v.toFixed(1);
      default: return (v < 0 ? '−' : '') + compact(Math.abs(v));
    }
  }
  function fmtFull(v, format) {
    if (typeof v !== 'number') return v ?? '';
    if (format === 'percent') return (v * 100).toFixed(2) + '%';
    if (format === 'currency') return '$' + v.toLocaleString('en-US', { maximumFractionDigits: 2, minimumFractionDigits: 2 });
    if (format === 'decimal') return v.toFixed(1);
    return Math.round(v).toLocaleString('en-US');
  }
  const pct = (a, b) => (b ? (a - b) / Math.abs(b) : null);
  const fmtPct = (p) => (p === null ? '–' : (p >= 0 ? '+' : '−') + Math.abs(p * 100).toFixed(1) + '%');
  const fmtDelta = (d, format) => format === 'percent'
    ? (d >= 0 ? '+' : '−') + Math.abs(d * 100).toFixed(1) + ' pp'
    : (d >= 0 ? '+' : '') + fmt(d, format);
  const titleCase = (s) => s.replace(/_/g, ' ').replace(/^\w/, (c) => c.toUpperCase());
  const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
  const esc = (s) => String(s).replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

  // ------------------------------------------------------------------ dates
  const pad = (n) => String(n).padStart(2, '0');
  const monthAdd = (key, n) => {
    let [y, m] = key.split('-').map(Number);
    m += n; while (m > 12) { m -= 12; y++; } while (m < 1) { m += 12; y--; }
    return `${y}-${pad(m)}`;
  };
  const lastDay = (key) => { const [y, m] = key.split('-').map(Number); return `${key}-${pad(new Date(Date.UTC(y, m, 0)).getUTCDate())}`; };
  const dayAdd = (d, n) => { const t = new Date(d + 'T00:00:00Z'); t.setUTCDate(t.getUTCDate() + n); return t.toISOString().slice(0, 10); };
  const MONTHS = ['january', 'february', 'march', 'april', 'may', 'june', 'july', 'august', 'september', 'october', 'november', 'december'];
  const MONTH_SHORT = ['jan', 'feb', 'mar', 'apr', 'may', 'jun', 'jul', 'aug', 'sep', 'oct', 'nov', 'dec'];
  const monthLabel = (key) => { const [y, m] = key.split('-'); return MONTH_SHORT[+m - 1].replace(/^\w/, (c) => c.toUpperCase()) + ' ' + y; };
  const daysBetween = (a, b) => Math.round((new Date(b) - new Date(a)) / 86400000) + 1;

  function parseTime(q) {
    const res = { grain: null, range: null, notes: [] };
    let m;
    // ---- range
    if ((m = q.match(/\b(?:last|past|previous|trailing)\s+(\d+)\s+(day|week|month|quarter|year)s?\b/))) {
      const n = +m[1], u = m[2];
      if (u === 'day' || u === 'week') {
        const days = u === 'day' ? n : n * 7;
        res.range = { from: dayAdd(LATEST_DATE, -days + 1), to: LATEST_DATE, label: `last ${n} ${u}s` };
      } else {
        const months = u === 'month' ? n : u === 'quarter' ? n * 3 : n * 12;
        res.range = { from: monthAdd(LATEST_MONTH, -months + 1) + '-01', to: LATEST_DATE, label: `last ${n} ${u}s` };
      }
    } else if ((m = q.match(/\b(?:last|previous|past)\s+(week|month|quarter|year)\b/))) {
      const u = m[1];
      if (u === 'week') res.range = { from: dayAdd(LATEST_DATE, -6), to: LATEST_DATE, label: 'last 7 days' };
      if (u === 'month') { const k = monthAdd(LATEST_MONTH, -1); res.range = { from: k + '-01', to: lastDay(k), label: monthLabel(k) }; }
      if (u === 'quarter') res.range = { from: '2026-07-01', to: '2026-09-30', label: 'Q3 2026' };
      if (u === 'year') res.range = { from: '2025-01-01', to: '2025-12-31', label: '2025' };
    } else if (/\b(this month|mtd|month to date)\b/.test(q)) {
      res.range = { from: LATEST_MONTH + '-01', to: LATEST_DATE, label: 'this month (MTD)' };
    } else if (/\b(this quarter|qtd|quarter to date)\b/.test(q)) {
      res.range = { from: '2026-10-01', to: LATEST_DATE, label: 'this quarter (QTD)' };
    } else if (/\b(this year|ytd|year to date)\b/.test(q)) {
      res.range = { from: '2026-01-01', to: LATEST_DATE, label: '2026 YTD' };
    } else if ((m = q.match(/\bq([1-4])(?:\s*(20\d\d))?\b/))) {
      const y = m[2] || '2026', qn = +m[1];
      const fromM = `${y}-${pad((qn - 1) * 3 + 1)}`, toM = `${y}-${pad(qn * 3)}`;
      res.range = { from: fromM + '-01', to: lastDay(toM), label: `Q${qn} ${y}` };
    } else if ((m = q.match(new RegExp(`\\b(?:in|for|during|of)\\s+(${MONTHS.join('|')}|${MONTH_SHORT.join('|')})(?:\\s+(20\\d\\d))?\\b`)))) {
      let idx = MONTHS.indexOf(m[1]); if (idx < 0) idx = MONTH_SHORT.indexOf(m[1]);
      let y = m[2] ? +m[2] : 2026; const key0 = `${y}-${pad(idx + 1)}`;
      const key = !m[2] && key0 > LATEST_MONTH ? `${y - 1}-${pad(idx + 1)}` : key0;
      res.range = { from: key + '-01', to: lastDay(key), label: monthLabel(key) };
    } else if ((m = q.match(/\b(2024|2025|2026)\b/))) {
      res.range = { from: `${m[1]}-01-01`, to: `${m[1]}-12-31`, label: m[1] };
    }
    if (res.range && res.range.to > LATEST_DATE) res.range.to = LATEST_DATE;
    if (res.range && res.range.from < '2024-12-01') res.range.from = '2024-12-01';

    // ---- grain
    if (/\b(daily|per day|by day|each day|day by day|day-by-day|dod)\b/.test(q)) res.grain = 'day';
    else if (/\b(weekly|per week|by week|each week|wow|week over week)\b/.test(q)) {
      res.grain = 'day'; res.notes.push('Weekly grain is not modelled in the L4 mart; using daily.');
    } else if (/\b(monthly|per month|by month|each month|month over month|mom|month-on-month|month by month)\b/.test(q)) res.grain = 'month';
    else if (/\b(quarterly|per quarter|by quarter|each quarter|qoq|quarter over quarter)\b/.test(q)) res.grain = 'quarter';
    else if (/\b(yearly|annual|annually|per year|by year|yoy|year over year)\b/.test(q)) res.grain = 'year';
    else if (/\b(trend|trends|trending|over time|evolution|history|historical|timeline|time series|growth|grow|grew|growing|changed|change over|seasonality|forecast)\b/.test(q)) {
      res.grain = res.range && daysBetween(res.range.from, res.range.to) <= 45 ? 'day' : 'month';
    }
    return res;
  }

  const CHART_WORDS = {
    pie: 'pie', donut: 'donut', doughnut: 'donut', 'line chart': 'line', 'line graph': 'line', line: 'line',
    'bar chart': 'bar', bars: 'bar', bar: 'bar', column: 'bar', columns: 'bar', 'horizontal bar': 'hbar',
    'stacked bar': 'stacked_bar', stacked: 'stacked_bar', 'stacked area': 'stacked_area', area: 'area',
    table: 'table', grid: 'table', heatmap: 'heatmap', 'heat map': 'heatmap', scatter: 'scatter',
    treemap: 'treemap', kpi: 'kpi', 'big number': 'kpi', number: 'kpi', 'grouped bar': 'grouped_bar',
  };
  function chartHintOf(text) {
    const keys = Object.keys(CHART_WORDS).sort((a, b) => b.length - a.length);
    for (const k of keys) if (new RegExp(`\\b${esc(k)}\\b`).test(text)) return CHART_WORDS[k];
    return null;
  }

  // ------------------------------------------------------------------ prompt templates (what a real LLM would receive)
  function compactDictionary(dict) {
    return Object.entries(dict.tables).map(([t, def]) =>
      `TABLE \`${dict.project}.${dict.dataset}.${t}\` (${def.layer}, grain=${def.grain}) — ${def.description}\n` +
      def.columns.map((c) => `  - ${c.name} ${c.type} [${c.role}${c.agg ? ',' + c.agg : ''}] ${c.description}${c.synonyms?.length ? ' | synonyms: ' + c.synonyms.join(', ') : ''}${c.values ? ' | values: ' + c.values.join(', ') : ''}`).join('\n') +
      (def.metrics?.length ? '\n  metrics:\n' + def.metrics.map((m) => `  - ${m.name} = ${m.expr} — ${m.label}`).join('\n') : '')
    ).join('\n\n');
  }
  const PROMPTS = {
    intent: (q) => ({
      system: 'You are the intent parser of a BI assistant. Extract from the business question: measures, dimensions, filter values, time grain (day|month|quarter|year|null), time range, ranking (top/bottom N), analysis type (kpi|trend|compare|composition|relationship) and any explicit chart preference. Respond with JSON only. Do not invent fields.',
      user: q,
    }),
    selectData: (intent, dict) => ({
      system: 'You select data for a BI question. Using ONLY the L4 data dictionary below, choose the single best table and map each extracted term to a column or metric. Explain the choice in one sentence. Respond with JSON {table, measures, dimensions, filters, reason}.\n\n' + compactDictionary(dict),
      user: JSON.stringify(intent, null, 2),
    }),
    text2sql: (sel) => ({
      system: 'Write one BigQuery Standard SQL SELECT for the selection. Rules: fully qualified table names; only dictionary columns; aggregate measures with the listed aggregation; use metric expressions verbatim; alias columns with readable snake_case; ORDER BY time ascending or by the primary measure; LIMIT rankings. Respond with JSON {sql}.',
      user: JSON.stringify(sel, null, 2),
    }),
    viz: (plan, rows) => ({
      system: 'Recommend the clearest chart for this result shape. Options: kpi, line, area, stacked_area, bar, hbar, grouped_bar, stacked_bar, pie, donut, treemap, heatmap, scatter, table. Never use dual axes. Respond JSON {type, reason, alternatives}.',
      user: JSON.stringify({ time: plan.time?.grain || null, dimensions: plan.dims.map((d) => d.alias), measures: plan.measures.map((m) => m.alias), intent: plan.intentType, rowCount: rows.length, sample: rows.slice(0, 5) }, null, 2),
    }),
    insight: (plan, rows) => ({
      system: 'You are a senior BI analyst. Write a one-sentence headline and 2-4 bullet insights for a business user from the query result. State only facts supported by the numbers, quantify changes, flag anomalies, and suggest up to 3 follow-up questions. Respond JSON {headline, bullets, next}.',
      user: `Question: ${plan.question}\nSQL:\n${plan.sql}\nRows (${rows.length}, first 50):\n${JSON.stringify(rows.slice(0, 50))}`,
    }),
    followUp: (card, q) => ({
      system: 'The user asks a follow-up about an existing chart. Decide: (a) change chart type, (b) refine the query (new filter/dimension/time/measure) and return the new plan, or (c) answer from the data, running extra SQL if needed (e.g. driver analysis). Respond JSON.',
      user: `Chart: ${card.plan.title}\nSQL:\n${card.sql}\nFollow-up: ${q}`,
    }),
  };

  // ------------------------------------------------------------------ Mock LLM
  class MockLLM {
    constructor(dict, opts = {}) {
      this.dict = dict;
      this.latency = opts.latency ?? 350;
      this.name = 'Mock LLM (deterministic rules)';
    }
    get vocab() {
      // rebuilt every call so BI-creator edits to synonyms take effect immediately
      const v = [];
      const add = (phrase, entry) => { if (phrase) v.push({ phrase: phrase.toLowerCase().trim(), ...entry }); };
      for (const [table, def] of Object.entries(this.dict.tables)) {
        for (const c of def.columns) {
          if (c.role === 'measure') [c.name.replace(/_/g, ' '), ...c.synonyms].forEach((p) => add(p, { kind: 'measure', table, col: c.name }));
          if (c.role === 'dimension') {
            [c.name.replace(/_/g, ' '), ...c.synonyms].forEach((p) => add(p, { kind: 'dimension', table, col: c.name }));
            (c.values || []).forEach((val) => add(val, { kind: 'value', table, col: c.name, value: val }));
          }
        }
        (def.metrics || []).forEach((mt) => [mt.name.replace(/_/g, ' '), mt.label, ...mt.synonyms].forEach((p) => add(p, { kind: 'metric', table, col: mt.name })));
        (def.synonyms || []).forEach((p) => add(p, { kind: 'table', table }));
      }
      return v;
    }
    async _think(mult = 1) { await sleep(this.latency * mult * (0.7 + Math.random() * 0.6)); }

    /* ---------- step 1: capture business need ---------- */
    async captureIntent(question) {
      await this._think(1);
      return this._intent(question);
    }
    _intent(question) {
      const q = ' ' + question.toLowerCase().replace(/[?!,;:()"]/g, ' ').replace(/\s+/g, ' ') + ' ';
      const masked = q.split('');
      const matches = [];
      // group vocab by phrase, longest first, so "gross margin %" beats "margin"
      const byPhrase = new Map();
      for (const e of this.vocab) { if (!byPhrase.has(e.phrase)) byPhrase.set(e.phrase, []); byPhrase.get(e.phrase).push(e); }
      const phrases = [...byPhrase.keys()].sort((a, b) => b.length - a.length);
      for (const p of phrases) {
        const re = new RegExp(`(?<=[^a-z0-9%])${esc(p)}(?:s|es)?(?=[^a-z0-9%])`, 'g');
        let m;
        while ((m = re.exec(q))) {
          const s = m.index, e = s + m[0].length;
          if (masked.slice(s, e).some((ch) => ch === '\u0000')) continue;
          // verbs that collide with dimension values ("display ...", "search ...")
          if (q.slice(0, s).trim() === '' && ['display', 'search', 'home'].includes(p)) continue;
          for (let i = s; i < e; i++) masked[i] = '\u0000';
          byPhrase.get(p).forEach((entry) => matches.push({ ...entry, pos: s, text: m[0] }));
        }
      }
      const rest = masked.join('').replace(/\u0000+/g, ' ');
      const time = parseTime(q);
      let topN = null, sort = null, m;
      if ((m = q.match(/\b(?:top|best|highest|largest|biggest)\s+(\d+)\b/))) { topN = +m[1]; sort = 'desc'; }
      else if ((m = q.match(/\b(?:bottom|worst|lowest|smallest)\s+(\d+)\b/))) { topN = +m[1]; sort = 'asc'; }
      else if (/\b(top|best|highest|most|leading|largest|biggest|rank|ranking)\b/.test(rest)) sort = 'desc';
      else if (/\b(bottom|worst|lowest|least|weakest|smallest)\b/.test(rest)) sort = 'asc';

      const measureCount = new Set(matches.filter((x) => x.kind === 'measure' || x.kind === 'metric').map((x) => x.col)).size;
      let intentType = 'kpi';
      const hasDim = matches.some((x) => x.kind === 'dimension') || Object.values(groupBy(matches.filter((x) => x.kind === 'value'), (x) => x.col)).some((a) => new Set(a.map((x) => x.value)).size > 1);
      if (measureCount >= 2 && /\b(vs\.?|versus|against|correlat\w*|relationship|related|relate|impact|efficiency)\b/.test(q)) intentType = 'relationship';
      else if (/\b(share|mix|breakdown|break down|proportion|split|contribution|composition|percent of|% of|distribution|makeup)\b/.test(q)) intentType = 'composition';
      else if (time.grain) intentType = 'trend';
      else if (hasDim) intentType = 'compare';

      return {
        question,
        terms: matches.sort((a, b) => a.pos - b.pos).map(({ kind, table, col, value, text }) => ({ kind, table, col, value, text: text.trim() })),
        diagnose: /\b(why|what drove|what caused|reason for|explain|drivers?)\b/.test(q),
        timeGrain: time.grain,
        timeRange: time.range,
        ranking: topN || sort ? { topN, sort } : null,
        intentType,
        chartHint: chartHintOf(rest),
        notes: time.notes,
      };
    }

    /* ---------- step 2: read dictionary, decide what data matters ---------- */
    async selectData(intent) {
      await this._think(1.2);
      return this._select(intent);
    }
    _select(intent, forceTable) {
      const weights = { measure: 3, metric: 3, dimension: 2, value: 1.5, table: 1 };
      const scores = {};
      for (const t of Object.keys(this.dict.tables)) scores[t] = 0;
      const seen = new Set();
      for (const term of intent.terms) {
        const k = term.table + term.kind + term.col + term.value;
        if (seen.has(k)) continue; seen.add(k);
        scores[term.table] += weights[term.kind];
      }
      // sales is the default fact table; daily grain needs sales
      scores.sales_daily += 0.5 + (intent.timeGrain === 'day' ? 2 : 0);
      const table = forceTable || Object.entries(scores).sort((a, b) => b[1] - a[1])[0][0];
      const def = this.dict.tables[table];
      const assumptions = [...(intent.notes || [])];
      const inTable = intent.terms.filter((t) => t.table === table);
      const ignored = [...new Set(intent.terms.filter((t) => t.table !== table && t.kind !== 'table' && !inTable.some((x) => x.text === t.text)).map((t) => t.text))];
      if (ignored.length) assumptions.push(`Ignored "${ignored.join('", "')}" — not available in ${table}.`);

      let measures = uniq(inTable.filter((t) => t.kind === 'measure' || t.kind === 'metric').map((t) => t.col));
      if (!measures.length) {
        const dflt = { sales_daily: 'revenue', customers_monthly: 'active_customers', marketing_monthly: 'spend' }[table];
        measures = [dflt];
        assumptions.push(`No metric named — defaulting to ${dflt}.`);
      }
      if (intent.intentType !== 'relationship' && measures.length > 2) measures = measures.slice(0, 2);
      if (intent.intentType === 'relationship') measures = measures.slice(0, 2);

      const filtersByCol = groupBy(inTable.filter((t) => t.kind === 'value'), (t) => t.col);
      const filters = Object.entries(filtersByCol).map(([col, arr]) => ({ col, values: uniq(arr.map((x) => x.value)) }));
      let dims = uniq(inTable.filter((t) => t.kind === 'dimension').map((t) => t.col));
      // "north vs south" → compare those values
      for (const f of filters) if (f.values.length > 1 && !dims.includes(f.col)) dims.push(f.col);
      // "revenue in the North region" → North is context, not a breakdown
      dims = dims.filter((d) => !filters.some((f) => f.col === d && f.values.length === 1));
      // "why did X drop last month?" → show the recent monthly trend; drivers are added after the query
      if (intent.diagnose) {
        const end = intent.timeRange ? intent.timeRange.to.slice(0, 7) : LATEST_MONTH;
        intent = { ...intent, timeGrain: intent.timeGrain || 'month', intentType: 'trend', timeRange: { from: monthAdd(end, -5) + '-01', to: end === LATEST_MONTH ? LATEST_DATE : lastDay(end), label: `6 months to ${monthLabel(end)}` } };
        dims = dims.slice(0, 1);
        assumptions.push('Diagnostic question — showing the 6-month trend and running a driver breakdown across every dimension.');
      }
      const maxDims = intent.timeGrain ? 1 : 2;
      if (dims.length > maxDims) { assumptions.push(`Kept ${dims.slice(0, maxDims).join(', ')}; dropped ${dims.slice(maxDims).join(', ')} to keep the chart readable.`); dims = dims.slice(0, maxDims); }

      const colDesc = (name) => def.columns.find((c) => c.name === name) || def.metrics.find((x) => x.name === name);
      const reason = `${table} best matches ${[...measures, ...dims, ...filters.map((f) => f.col)].map((x) => `"${x}"`).join(', ')} (score ${scores[table].toFixed(1)} vs ${Object.entries(scores).filter(([t]) => t !== table).map(([t, s]) => `${t} ${s.toFixed(1)}`).join(', ')}).`;
      return {
        table, reason, scores, assumptions,
        measures: measures.map((n) => ({ name: n, description: colDesc(n)?.description })),
        dimensions: dims.map((n) => ({ name: n, description: colDesc(n)?.description })),
        filters,
        timeGrain: intent.timeGrain,
        timeRange: intent.timeRange,
        ranking: intent.ranking,
        intentType: intent.intentType,
        chartHint: intent.chartHint,
        diagnose: !!intent.diagnose,
        question: intent.question,
      };
    }

    /* ---------- step 3: text2sql ---------- */
    async text2sql(intent, selection) {
      await this._think(1.4);
      return this._buildSql(selection);
    }
    _buildSql(sel) {
      const dict = this.dict, def = dict.tables[sel.table];
      const fq = `\`${dict.project}.${dict.dataset}.${sel.table}\``;
      const assumptions = [...(sel.assumptions || [])];
      let grain = sel.timeGrain;
      if (grain === 'day' && !def.time.day) { grain = 'month'; assumptions.push(`${sel.table} is monthly; using monthly grain.`); }
      let range = sel.timeRange ? { ...sel.timeRange } : null;

      const measures = sel.measures.map(({ name }) => {
        const col = def.columns.find((c) => c.name === name);
        if (col) return { name, alias: name, expr: `${col.agg}(${name})`, label: titleCase(name), format: col.format, snapshot: !!col.snapshot, additive: col.agg === 'SUM' };
        const mt = def.metrics.find((x) => x.name === name);
        return { name, alias: name, expr: mt.expr, label: mt.label, format: mt.format, snapshot: false, additive: false };
      });
      // snapshot measures (e.g. active customers) are not additive over time
      if (!grain && measures.some((m) => m.snapshot)) {
        const lastM = range ? range.to.slice(0, 7) : LATEST_MONTH;
        if (!range || range.from.slice(0, 7) !== lastM) assumptions.push(`Active customers is an end-of-month snapshot — using ${monthLabel(lastM)} instead of summing months.`);
        range = { from: lastM + '-01', to: lastDay(lastM), label: monthLabel(lastM) };
      }
      const time = grain ? { grain, col: def.time[grain], alias: grain === 'day' ? def.time.day : grain } : null;
      const dims = sel.dimensions.map(({ name }) => ({ col: name, alias: name, label: def.columns.find((c) => c.name === name)?.label || titleCase(name) }));
      const filterCol = def.time.filterCol;
      const isMonthTable = filterCol === 'month';
      const where = [];
      if (range) {
        const a = isMonthTable ? range.from.slice(0, 7) : range.from;
        const b = isMonthTable ? range.to.slice(0, 7) : range.to;
        where.push(`${filterCol} BETWEEN '${a}' AND '${b}'`);
      }
      for (const f of sel.filters) {
        where.push(f.values.length === 1 ? `${f.col} = '${f.values[0]}'` : `${f.col} IN (${f.values.map((v) => `'${v}'`).join(', ')})`);
      }
      const primary = measures[0];
      const rank = sel.ranking;
      if (rank?.topN && time && dims.length) {
        where.push(`${dims[0].col} IN (\n    SELECT ${dims[0].col} FROM ${fq}\n    ${where.length ? 'WHERE ' + where.join(' AND ') + '\n    ' : ''}GROUP BY ${dims[0].col}\n    ORDER BY ${primary.expr} ${rank.sort === 'asc' ? 'ASC' : 'DESC'}\n    LIMIT ${rank.topN}\n  )`);
      }
      const select = [
        ...(time ? [`${time.col}${time.col !== time.alias ? ' AS ' + time.alias : ''}`] : []),
        ...dims.map((d) => d.col),
        ...measures.map((m) => `${m.expr} AS ${m.alias}`),
      ];
      const groupCols = [...(time ? [time.col] : []), ...dims.map((d) => d.col)];
      let order = '';
      if (time) order = `${time.alias} ASC${dims.length ? `, ${primary.alias} DESC` : ''}`;
      else if (dims.length) order = `${primary.alias} ${rank?.sort === 'asc' ? 'ASC' : 'DESC'}`;
      const limit = !time && dims.length && rank?.topN ? rank.topN : (time || dims.length ? 1000 : null);

      const sql = [
        `-- ${sel.intentType} · generated by ${this.name}`,
        'SELECT',
        '  ' + select.join(',\n  '),
        `FROM ${fq}`,
        where.length ? 'WHERE ' + where.join('\n  AND ') : null,
        groupCols.length ? 'GROUP BY ' + groupCols.join(', ') : null,
        order ? 'ORDER BY ' + order : null,
        limit ? 'LIMIT ' + limit : null,
      ].filter(Boolean).join('\n');

      const filtLabel = sel.filters.filter((f) => !dims.some((d) => d.col === f.col)).map((f) => f.values.join(' + '));
      const title = [
        (rank?.topN && dims.length ? `${rank.sort === 'asc' ? 'Bottom' : 'Top'} ${rank.topN} · ` : '') +
        measures.map((m) => m.label).join(rel(sel) ? ' vs ' : ' & ') +
        (dims.length ? ' by ' + dims.map((d) => d.label.toLowerCase()).join(' & ') : ''),
        time ? { day: 'daily', month: 'monthly', quarter: 'quarterly', year: 'yearly' }[time.grain] : null,
        filtLabel.length ? filtLabel.join(', ') : null,
        range ? range.label : null,
      ].filter(Boolean).join(' · ');

      const plan = {
        question: sel.question, table: sel.table, time, dims, measures,
        filters: sel.filters, timeRange: range, ranking: rank, intentType: sel.intentType,
        chartHint: sel.chartHint, diagnose: !!sel.diagnose, assumptions, title, sql,
      };
      return { plan, sql };
    }

    /* ---------- step 5: viz recommendation ---------- */
    async recommendViz(plan, rows) {
      await this._think(0.5);
      return BI.Viz.recommend(plan, rows);
    }

    /* ---------- step 6: insight ---------- */
    async insight(plan, rows) {
      await this._think(1.3);
      return computeInsight(plan, rows);
    }

    /* ---------- follow-up questions on a card ---------- */
    async followUp(card, question, bq) {
      await this._think(1);
      const q = question.toLowerCase();
      const plan = card.plan;
      const intent = this._intent(question);
      const mine = intent.terms.filter((t) => t.table === plan.table);

      // (a) chart change only
      const hint = intent.chartHint;
      const isChartAsk = hint && /\b(as|into|to|use|show|switch|make|change|view|display|chart|graph|instead)\b/.test(q) && !mine.some((t) => t.kind !== 'table');
      if (isChartAsk) return { type: 'chart', chartType: hint, text: `Switched to ${hint.replace('_', ' ')}.` };

      // (c) analytical questions first (why / max / min / total / forecast / about X)
      if (/\b(why|what drove|what caused|reason|explain|driver|drivers|contribut\w*|what happened)\b/.test(q)) {
        return this._drivers(card, intent, bq);
      }
      const refine = this._refine(plan, intent, q);
      if (refine) return refine;
      return answerFromData(card, intent, q);
    }

    _refine(plan, intent, q) {
      const mine = intent.terms.filter((t) => t.table === plan.table);
      const newDims = uniq(mine.filter((t) => t.kind === 'dimension').map((t) => t.col));
      const values = groupBy(mine.filter((t) => t.kind === 'value'), (t) => t.col);
      const newMeasures = uniq(mine.filter((t) => t.kind === 'measure' || t.kind === 'metric').map((t) => t.col));
      const asksBreakdown = /\b(by|per|break ?down|split|drill|across|each)\b/.test(q);
      const changes = [];
      const sel = {
        question: plan.question + ' → ' + intent.question,
        table: plan.table,
        measures: plan.measures.map((m) => ({ name: m.name })),
        dimensions: plan.dims.map((d) => ({ name: d.col })),
        filters: plan.filters.map((f) => ({ ...f, values: [...f.values] })),
        timeGrain: plan.time?.grain || null,
        timeRange: plan.timeRange,
        ranking: plan.ranking,
        intentType: plan.intentType,
        chartHint: null,
        assumptions: [],
      };
      if (/\b(remove|clear|drop|reset)\b.*\bfilters?\b|\ball (regions|channels|categories|segments)\b/.test(q)) {
        sel.filters = []; changes.push('cleared filters');
      }
      for (const [col, arr] of Object.entries(values)) {
        const vals = uniq(arr.map((x) => x.value));
        sel.filters = sel.filters.filter((f) => f.col !== col);
        if (/\b(exclude|without|except|excluding)\b/.test(q)) {
          const def = this.dict.tables[plan.table].columns.find((c) => c.name === col);
          sel.filters.push({ col, values: def.values.filter((v) => !vals.includes(v)) });
          changes.push(`excluded ${vals.join(', ')}`);
        } else {
          sel.filters.push({ col, values: vals });
          changes.push(`filtered ${col} = ${vals.join(', ')}`);
        }
        if (vals.length === 1) sel.dimensions = sel.dimensions.filter((d) => d.name !== col);
      }
      if (newDims.length && asksBreakdown) {
        const fresh = newDims.filter((d) => !sel.dimensions.some((x) => x.name === d));
        if (fresh.length) {
          const add = /\b(break ?down|split|drill|and|also|further)\b/.test(q);
          const max = sel.timeGrain ? 1 : 2;
          sel.dimensions = add ? [...sel.dimensions, ...fresh.map((name) => ({ name }))].slice(-max) : fresh.slice(0, max).map((name) => ({ name }));
          sel.filters = sel.filters.filter((f) => !(f.values.length === 1 && sel.dimensions.some((d) => d.name === f.col)));
          changes.push(`grouped by ${sel.dimensions.map((d) => d.name).join(' & ')}`);
          sel.intentType = sel.timeGrain ? 'trend' : 'compare';
        }
      }
      if (newMeasures.length && !/\b(why|which|what is|how much)\b/.test(q)) {
        const add = /\b(and|also|add|plus|with)\b/.test(q);
        const ms = add ? uniq([...sel.measures.map((m) => m.name), ...newMeasures]).slice(0, 2) : newMeasures.slice(0, 1);
        if (ms.join() !== sel.measures.map((m) => m.name).join()) {
          sel.measures = ms.map((name) => ({ name }));
          changes.push(`measure → ${ms.join(' & ')}`);
          if (ms.length === 2 && !sel.timeGrain && sel.dimensions.length) sel.intentType = 'relationship';
        }
      }
      if (intent.timeGrain && intent.timeGrain !== sel.timeGrain) {
        sel.timeGrain = intent.timeGrain; sel.intentType = 'trend';
        if (sel.dimensions.length > 1) sel.dimensions = sel.dimensions.slice(0, 1);
        changes.push(`${intent.timeGrain} trend`);
      }
      if (/\b(no trend|total only|overall|without time|remove time|aggregate)\b/.test(q) && sel.timeGrain) {
        sel.timeGrain = null; sel.intentType = sel.dimensions.length ? 'compare' : 'kpi'; changes.push('removed time axis');
      }
      if (intent.timeRange) { sel.timeRange = intent.timeRange; changes.push(`period → ${intent.timeRange.label}`); }
      if (intent.ranking?.topN) { sel.ranking = intent.ranking; changes.push(`${intent.ranking.sort === 'asc' ? 'bottom' : 'top'} ${intent.ranking.topN}`); }
      if (!changes.length) return null;
      const { plan: newPlan, sql } = this._buildSql(sel);
      newPlan.question = plan.question;
      return { type: 'refine', plan: newPlan, sql, text: `Updated the query: ${changes.join('; ').replace(/_/g, ' ')}.`, chartType: intent.chartHint };
    }

    async _drivers(card, intent, bq) {
      const plan = card.plan, def = this.dict.tables[plan.table];
      const m = plan.measures[0];
      if (!m.additive) {
        return { type: 'answer', text: `${m.label} is a ratio, so it can't be split additively. Try asking "why did ${def.metrics.length ? 'the components' : 'it'} change" on ${m.expr.match(/\((\w+)\)/)[1]} instead, or break the chart down by a dimension.` };
      }
      // choose two comparison periods at month grain (or chart grain)
      const grain = plan.time?.grain || 'month';
      const tcol = def.time[grain] || def.time.month;
      const res = await bq.query(`SELECT ${tcol} AS p FROM \`${this.dict.project}.${this.dict.dataset}.${plan.table}\` GROUP BY ${tcol} ORDER BY p ASC`);
      let periods = res.rows.map((r) => r.p);
      if (plan.timeRange) {
        const key = (d) => grain === 'day' ? d : grain === 'month' ? d.slice(0, 7) : grain === 'quarter' ? `${d.slice(0, 4)}-Q${Math.floor((+d.slice(5, 7) - 1) / 3) + 1}` : +d.slice(0, 4);
        const lo = key(plan.timeRange.from), hi = key(plan.timeRange.to);
        periods = periods.filter((p) => p >= lo && p <= hi);
      }
      // drop partial latest period for the daily-loaded sales table
      periods = periods.filter((p) => !isPartial({ table: plan.table, time: { grain } }, p));
      if (periods.length < 2) return { type: 'answer', text: 'Not enough complete periods in range to explain a change.' };
      const [p1, p2] = periods.slice(-2);
      // Extra filter from the question ("why did West drop?")
      const extra = groupBy(intent.terms.filter((t) => t.table === plan.table && t.kind === 'value'), (t) => t.col);
      const filters = plan.filters.filter((f) => !extra[f.col]).concat(Object.entries(extra).map(([col, a]) => ({ col, values: uniq(a.map((x) => x.value)) })));
      const fq = `\`${this.dict.project}.${this.dict.dataset}.${plan.table}\``;
      const whereF = filters.map((f) => f.values.length === 1 ? `${f.col} = '${f.values[0]}'` : `${f.col} IN (${f.values.map((v) => `'${v}'`).join(', ')})`);
      const q = (p, dim) => `SELECT ${dim ? dim + ', ' : ''}${m.expr} AS v FROM ${fq} WHERE ${[`${tcol} = ${typeof p === 'number' ? p : `'${p}'`}`, ...whereF].join(' AND ')}${dim ? ' GROUP BY ' + dim : ''}`;
      const totA = (await bq.query(q(p1))).rows[0]?.v || 0;
      const totB = (await bq.query(q(p2))).rows[0]?.v || 0;
      const net = totB - totA;
      const dimsToTry = def.columns.filter((c) => c.role === 'dimension' && !filters.some((f) => f.col === c.name && f.values.length === 1)).map((c) => c.name);
      const sqls = [q(p1), q(p2)];
      const findings = [];
      for (const d of dimsToTry) {
        const a = (await bq.query(q(p1, d))).rows, b = (await bq.query(q(p2, d))).rows;
        sqls.push(q(p2, d));
        const map = {};
        a.forEach((r) => (map[r[d]] = { a: r.v, b: 0 }));
        b.forEach((r) => ((map[r[d]] = map[r[d]] || { a: 0, b: 0 }).b = r.v));
        const deltas = Object.entries(map).map(([k, v]) => ({ k, d: v.b - v.a, p: pct(v.b, v.a) }));
        deltas.sort((x, y) => (net < 0 ? x.d - y.d : y.d - x.d));
        findings.push({ dim: d, top: deltas[0], second: deltas[1], all: deltas });
      }
      findings.sort((x, y) => Math.abs(y.top.d) - Math.abs(x.top.d));
      const scope = filters.length ? ` for ${filters.map((f) => f.values.join('/')).join(', ')}` : '';
      const pl = (p) => (String(p).match(/^\d{4}-\d{2}$/) ? monthLabel(p) : p);
      const lines = [`**${m.label}${scope}** went from ${fmt(totA, m.format)} in ${pl(p1)} to ${fmt(totB, m.format)} in ${pl(p2)} (${fmtPct(pct(totB, totA))}, ${fmtDelta(net, m.format)}).`];
      for (const f of findings.slice(0, 3)) {
        const share = Math.abs(net) > Math.abs(totA) * 0.01 ? ` — ${Math.round((f.top.d / net) * 100)}% of the net change` : '';
        lines.push(`By ${titleCase(f.dim).toLowerCase()}: **${f.top.k}** ${fmtDelta(f.top.d, m.format)} (${fmtPct(f.top.p)})${share}; next ${f.second.k} ${fmtDelta(f.second.d, m.format)}.`);
      }
      const best = findings[0];
      return { type: 'answer', text: lines.join('\n'), sql: sqls.join(';\n\n'), next: best ? [`by ${titleCase(best.dim).toLowerCase()}`, `only ${best.top.k}`] : [] };
    }
  }

  // ------------------------------------------------------------------ insight engine
  function seriesOf(plan, rows) {
    const t = plan.time.alias, m = plan.measures[0].alias;
    if (!plan.dims.length) return { periods: rows.map((r) => r[t]), series: [{ name: plan.measures[0].label, values: rows.map((r) => r[m]) }] };
    const d = plan.dims[0].alias;
    const periods = uniq(rows.map((r) => r[t])).sort();
    const names = uniq(rows.map((r) => r[d]));
    const idx = Object.fromEntries(periods.map((p, i) => [p, i]));
    const series = names.map((n) => {
      const values = periods.map(() => null);
      rows.filter((r) => r[d] === n).forEach((r) => (values[idx[r[t]]] = r[m]));
      return { name: n, values };
    });
    return { periods, series };
  }
  const isPartial = (plan, period) => plan.table === 'sales_daily' && ((plan.time?.grain === 'month' && period === LATEST_MONTH) || (plan.time?.grain === 'quarter' && period === '2026-Q4') || (plan.time?.grain === 'year' && period === 2026));
  const plab = (p) => (typeof p === 'string' && /^\d{4}-\d{2}$/.test(p) ? monthLabel(p) : String(p));
  const mean = (a) => { const v = a.filter((x) => x !== null && x !== undefined); return v.length ? v.reduce((s, x) => s + x, 0) / v.length : null; };

  function computeInsight(plan, rows) {
    const m = plan.measures[0];
    const F = (v) => fmt(v, m.format);
    const bullets = [];
    let headline = '';
    let next = [];
    if (!rows.length) return { headline: 'The query returned no rows.', bullets: ['Try widening the time range or removing a filter.'], next: ['remove filters', 'last 12 months'] };
    const scope = plan.timeRange ? ` (${plan.timeRange.label})` : '';

    // ---------- KPI
    if (!plan.time && !plan.dims.length) {
      const r = rows[0];
      headline = `${m.label}${scope} is ${F(r[m.alias])}.`;
      plan.measures.slice(1).forEach((x) => bullets.push(`${x.label}: ${fmt(r[x.alias], x.format)}.`));
      if (plan.filters.length) bullets.push(`Scope: ${plan.filters.map((f) => `${titleCase(f.col)} = ${f.values.join(', ')}`).join('; ')}.`);
      bullets.push('Ask a follow-up to see how this moves over time or which segment drives it.');
      next = ['monthly trend', 'by region', 'why did it change?'];
      return { headline, bullets, next };
    }

    // ---------- relationship (scatter)
    if (plan.measures.length === 2 && plan.intentType === 'relationship' && plan.dims.length) {
      const [a, b] = plan.measures; const d = plan.dims[0].alias;
      const xs = rows.map((r) => r[a.alias]), ys = rows.map((r) => r[b.alias]);
      const r = pearson(xs, ys);
      const strength = Math.abs(r) > 0.7 ? 'strong' : Math.abs(r) > 0.4 ? 'moderate' : 'weak';
      headline = `${a.label} and ${b.label} have a ${strength} ${r >= 0 ? 'positive' : 'negative'} relationship (r = ${r.toFixed(2)}) across ${rows.length} ${plan.dims[0].label.toLowerCase()} values.`;
      // efficiency = x per unit of y (e.g. spend per lead)
      const ratio = rows.map((x) => ({ k: x[d], v: x[a.alias] / x[b.alias] })).filter((x) => isFinite(x.v)).sort((p, q) => p.v - q.v);
      const per = (v) => `${fmt(v, a.format)} ${a.label.toLowerCase()} per ${b.label.toLowerCase().replace(/s$/, '')}`;
      if (ratio.length > 1) {
        bullets.push(`Most efficient: **${ratio[0].k}** at ${per(ratio[0].v)}.`);
        bullets.push(`Least efficient: **${ratio.at(-1).k}** at ${per(ratio.at(-1).v)} — ${(ratio.at(-1).v / ratio[0].v).toFixed(1)}× the best.`);
      }
      bullets.push('Correlation is not causation — check spend timing and attribution before reallocating.');
      next = [`why did ${ratio.at(-1)?.k} change?`, 'monthly trend', 'as table'];
      return { headline, bullets, next };
    }

    // ---------- time series
    if (plan.time) {
      const { periods, series } = seriesOf(plan, rows);
      const lastP = periods.at(-1);
      const partial = isPartial(plan, lastP);
      const cmpIdx = partial && periods.length > 2 ? periods.length - 2 : periods.length - 1;
      if (series.length === 1) {
        const v = series[0].values;
        const first = v[0], last = v[cmpIdx];
        const ch = pct(last, first);
        const peakI = v.indexOf(Math.max(...v)), lowI = v.indexOf(Math.min(...v));
        const slope = trendSlope(v.slice(0, cmpIdx + 1));
        headline = `${m.label} ${ch >= 0 ? 'rose' : 'fell'} ${fmtPct(ch).replace(/^[+−]/, '')} from ${F(first)} in ${plab(periods[0])} to ${F(last)} in ${plab(periods[cmpIdx])}${plan.filters.length ? ` (${plan.filters.map((f) => f.values.join('/')).join(', ')})` : ''}.`;
        bullets.push(`Peak: **${plab(periods[peakI])}** at ${F(v[peakI])}; low: **${plab(periods[lowI])}** at ${F(v[lowI])}.`);
        if (periods.length >= 4) bullets.push(`Underlying trend is ${Math.abs(slope) < 0.005 ? 'flat' : slope > 0 ? 'upward' : 'downward'} (~${fmtPct(slope)} per ${plan.time.grain} on average).`);
        let bj = 1, bd = 0;
        for (let i = 1; i <= cmpIdx; i++) { const d = pct(v[i], v[i - 1]); if (d !== null && Math.abs(d) > Math.abs(bd)) { bd = d; bj = i; } }
        if (periods.length > 2) bullets.push(`Largest ${plan.time.grain}-on-${plan.time.grain} move: ${fmtPct(bd)} into ${plab(periods[bj])}${plan.time.grain === 'month' && [11, 12].includes(+String(periods[bj]).slice(5, 7)) ? ' — consistent with year-end seasonality' : ''}.`);
        if (partial) bullets.push(`${plab(lastP)} is partial (data through ${LATEST_DATE}), so it is excluded from the comparison.`);
        next = ['why did it change?', 'by channel', 'forecast next month'];
      } else {
        const stats = series.map((s) => {
          const v = s.values.slice(0, cmpIdx + 1);
          const recent = mean(v.slice(-2)), before = mean(v.slice(-5, -2));
          return { name: s.name, first: v.find((x) => x !== null), last: v[cmpIdx], ch: pct(v[cmpIdx], v.find((x) => x !== null)), momentum: pct(recent, before) };
        });
        const totalV = periods.map((_, i) => series.reduce((s, x) => s + (x.values[i] || 0), 0));
        const totalMomentum = pct(mean(totalV.slice(0, cmpIdx + 1).slice(-2)), mean(totalV.slice(0, cmpIdx + 1).slice(-5, -2)));
        const leader = [...stats].sort((a, b) => b.last - a.last)[0];
        const grower = [...stats].sort((a, b) => b.ch - a.ch)[0];
        const laggard = [...stats].sort((a, b) => a.ch - b.ch)[0];
        headline = `**${leader.name}** is highest on ${m.label.toLowerCase()} in ${plab(periods[cmpIdx])} at ${F(leader.last)}; **${grower.name}** grew fastest (${fmtPct(grower.ch)} since ${plab(periods[0])}).`;
        bullets.push(`Slowest: **${laggard.name}** (${fmtPct(laggard.ch)} over the period).`);
        if (stats.length > 1 && periods.length >= 5 && totalMomentum !== null) {
          const gaps = stats.map((s) => ({ ...s, gap: s.momentum - totalMomentum })).sort((a, b) => a.gap - b.gap);
          const worst = gaps[0], best = gaps.at(-1);
          if (worst.gap < -0.08) bullets.push(`⚠ **${worst.name}** is underperforming recently: last 2 ${plan.time.grain}s ${fmtPct(worst.momentum)} vs the prior 3, against ${fmtPct(totalMomentum)} for the total.`);
          if (best.gap > 0.08) bullets.push(`**${best.name}** is accelerating: ${fmtPct(best.momentum)} in the last 2 ${plan.time.grain}s vs the prior 3.`);
        }
        if (partial) bullets.push(`${plab(lastP)} is partial (data through ${LATEST_DATE}); comparisons use ${plab(periods[cmpIdx])}.`);
        next = [`why did ${laggard.name} change?`, `only ${leader.name}`, 'as stacked area'];
      }
      return { headline, bullets, next };
    }

    // ---------- one dimension
    if (plan.dims.length === 1) {
      const d = plan.dims[0].alias;
      const sorted = [...rows].sort((a, b) => b[m.alias] - a[m.alias]);
      const total = rows.reduce((s, r) => s + r[m.alias], 0);
      const top = sorted[0], second = sorted[1], low = sorted.at(-1);
      const additive = m.additive;
      if (additive) {
        headline = `**${top[d]}** is the largest ${plan.dims[0].label.toLowerCase()} with ${F(top[m.alias])} — ${(top[m.alias] / total * 100).toFixed(1)}% of the ${F(total)} total${scope}.`;
        if (second) bullets.push(`Top 2 (${top[d]}, ${second[d]}) account for ${((top[m.alias] + second[m.alias]) / total * 100).toFixed(0)}%; ${top[d]} is ${fmtPct(pct(top[m.alias], second[m.alias]))} ahead of ${second[d]}.`);
        if (sorted.length > 2) bullets.push(`Smallest: **${low[d]}** at ${F(low[m.alias])} (${(low[m.alias] / total * 100).toFixed(1)}%).`);
        const avg = total / rows.length;
        const above = rows.filter((r) => r[m.alias] > avg).length;
        if (rows.length > 3) bullets.push(`${above} of ${rows.length} are above the ${F(avg)} average.`);
      } else {
        headline = `**${top[d]}** has the highest ${m.label.toLowerCase()} at ${F(top[m.alias])}${scope}; **${low[d]}** the lowest at ${F(low[m.alias])}.`;
        bullets.push(`Spread between best and worst: ${m.format === 'percent' ? fmtDelta(top[m.alias] - low[m.alias], 'percent') : (top[m.alias] / low[m.alias]).toFixed(1) + '×'}.`);
        bullets.push(`Simple average across ${rows.length}: ${F(mean(rows.map((r) => r[m.alias])))}.`);
      }
      if (plan.measures[1]) {
        const m2 = plan.measures[1];
        const t2 = [...rows].sort((a, b) => b[m2.alias] - a[m2.alias])[0];
        bullets.push(`On ${m2.label.toLowerCase()}, **${t2[d]}** leads with ${fmt(t2[m2.alias], m2.format)}.`);
      }
      next = [`why did ${top[d]} change?`, 'monthly trend', 'break down by ' + (plan.table === 'sales_daily' ? (d === 'channel' ? 'region' : 'channel') : plan.table === 'customers_monthly' ? (d === 'segment' ? 'region' : 'segment') : 'month')];
      return { headline, bullets, next };
    }

    // ---------- two dimensions
    const [d1, d2] = plan.dims.map((x) => x.alias);
    const top = [...rows].sort((a, b) => b[m.alias] - a[m.alias])[0];
    const groups = groupBy(rows, (r) => r[d1]);
    const leaders = Object.entries(groups).map(([k, arr]) => ({ k, lead: [...arr].sort((a, b) => b[m.alias] - a[m.alias])[0][d2] }));
    const counts = groupBy(leaders, (x) => x.lead);
    const dominant = Object.entries(counts).sort((a, b) => b[1].length - a[1].length)[0];
    headline = `Largest combination: **${top[d1]} × ${top[d2]}** at ${F(top[m.alias])}${scope}.`;
    bullets.push(`**${dominant[0]}** leads in ${dominant[1].length} of ${leaders.length} ${plan.dims[0].label.toLowerCase()} values.`);
    const exceptions = leaders.filter((x) => x.lead !== dominant[0]);
    if (exceptions.length && exceptions.length <= 3) bullets.push(`Exceptions: ${exceptions.map((x) => `${x.k} (led by ${x.lead})`).join(', ')}.`);
    if (m.additive) {
      const totals = Object.entries(groups).map(([k, arr]) => ({ k, t: arr.reduce((s, r) => s + r[m.alias], 0) })).sort((a, b) => b.t - a.t);
      bullets.push(`By ${plan.dims[0].label.toLowerCase()} total: ${totals.slice(0, 3).map((x) => `${x.k} ${F(x.t)}`).join(', ')}${totals.length > 3 ? '…' : ''}.`);
    }
    next = [`only ${top[d1]}`, 'as heatmap', 'monthly trend'];
    return { headline, bullets, next };
  }

  // ------------------------------------------------------------------ data Q&A
  function answerFromData(card, intent, q) {
    const plan = card.plan, rows = card.rows;
    const m = plan.measures[0];
    const F = (v) => fmt(v, m.format);
    if (!rows.length) return { type: 'answer', text: 'There is no data in this chart to answer from.' };
    const labelCols = [...(plan.time ? [plan.time.alias] : []), ...plan.dims.map((d) => d.alias)];
    const lab = (r) => labelCols.map((c) => plab(r[c])).join(' · ') || 'Total';
    const vals = rows.map((r) => r[m.alias]);
    let mm;
    // mentioned label(s) in the chart (e.g. "what about West", "compare online and retail")
    const mentioned = rows.filter((r) => labelCols.some((c) => new RegExp(`\\b${esc(String(r[c]).toLowerCase())}\\b`).test(q)));
    if (/\b(forecast|predict|projection|project|next (month|quarter|period|year)|expect)\b/.test(q)) {
      if (!plan.time) return { type: 'answer', text: 'Forecasting needs a time axis. Try "monthly trend" first.' };
      const { periods, series } = seriesOf(plan, rows);
      const usable = isPartial(plan, periods.at(-1)) ? -1 : undefined;
      const out = series.slice(0, 5).map((s) => {
        const v = s.values.slice(0, usable).filter((x) => x !== null);
        const { a, b } = linreg(v);
        return `${s.name}: ~${F(a + b * v.length)} (linear trend on ${v.length} points)`;
      });
      return { type: 'answer', text: `Naive projection for the next ${plan.time.grain}:\n` + out.join('\n') + '\n_Mock forecast — a real deployment would call BigQuery ML (ARIMA_PLUS) or a forecasting service._' };
    }
    if (mentioned.length && !/\b(highest|lowest|top|best|worst|max|min|total|average|mean)\b/.test(q)) {
      const total = vals.reduce((s, x) => s + x, 0);
      const ranked = [...rows].sort((a, b) => b[m.alias] - a[m.alias]);
      const parts = mentioned.slice(0, 6).map((r) => `**${lab(r)}**: ${F(r[m.alias])}${m.additive && !plan.time ? ` (${(r[m.alias] / total * 100).toFixed(1)}% share, rank ${ranked.indexOf(r) + 1} of ${rows.length})` : ''}`);
      if (mentioned.length === 2) parts.push(`Difference: ${fmtDelta(mentioned[0][m.alias] - mentioned[1][m.alias], m.format)} (${fmtPct(pct(mentioned[0][m.alias], mentioned[1][m.alias]))}).`);
      return { type: 'answer', text: parts.join('\n') };
    }
    if (/\b(highest|top|best|most|max|maximum|peak|largest|biggest|leader|leading)\b/.test(q)) {
      const r = rows[vals.indexOf(Math.max(...vals))];
      return { type: 'answer', text: `Highest ${m.label.toLowerCase()}: **${lab(r)}** at ${F(r[m.alias])}.` };
    }
    if (/\b(lowest|worst|least|min|minimum|smallest|weakest|bottom)\b/.test(q)) {
      const r = rows[vals.indexOf(Math.min(...vals))];
      return { type: 'answer', text: `Lowest ${m.label.toLowerCase()}: **${lab(r)}** at ${F(r[m.alias])}.` };
    }
    if (/\b(total|sum|overall|altogether|combined|in total)\b/.test(q)) {
      if (!m.additive) return { type: 'answer', text: `${m.label} is a ratio, so it doesn't sum; the simple average across rows is ${F(mean(vals))}.` };
      return { type: 'answer', text: `Total ${m.label.toLowerCase()} across the ${rows.length} rows in this chart: **${F(vals.reduce((s, x) => s + x, 0))}**.` };
    }
    if (/\b(average|mean|typical|avg)\b/.test(q)) {
      return { type: 'answer', text: `Average ${m.label.toLowerCase()} per ${labelCols.map((c) => c.replace('_', ' ')).join(' × ') || 'row'}: **${F(mean(vals))}**.` };
    }
    if ((mm = q.match(/\bhow many\b/))) {
      return { type: 'answer', text: `This chart has ${rows.length} data points${plan.dims[0] ? ` across ${uniq(rows.map((r) => r[plan.dims[0].alias])).length} ${plan.dims[0].label.toLowerCase()} values` : ''}.` };
    }
    return {
      type: 'answer',
      text: `I couldn't map that to this chart. Try:\n• **why** did it change? (driver analysis)\n• **highest / lowest / total / average**\n• **by** channel · **only** Online · **top 3** · **last 6 months** · **monthly**\n• **as** pie / line / table\n• **forecast** next month`,
    };
  }

  // ------------------------------------------------------------------ helpers
  function uniq(a) { return [...new Set(a)]; }
  function groupBy(a, f) { return a.reduce((o, x) => ((o[f(x)] = o[f(x)] || []).push(x), o), {}); }
  function rel(sel) { return sel.intentType === 'relationship'; }
  function linreg(v) {
    const n = v.length, xs = v.map((_, i) => i);
    const mx = mean(xs), my = mean(v);
    const b = xs.reduce((s, x, i) => s + (x - mx) * (v[i] - my), 0) / (xs.reduce((s, x) => s + (x - mx) ** 2, 0) || 1);
    return { a: my - b * mx, b };
  }
  function trendSlope(v) { const { b } = linreg(v); return b / (mean(v) || 1); }
  function pearson(x, y) {
    const mx = mean(x), my = mean(y);
    let n = 0, dx = 0, dy = 0;
    for (let i = 0; i < x.length; i++) { n += (x[i] - mx) * (y[i] - my); dx += (x[i] - mx) ** 2; dy += (y[i] - my) ** 2; }
    return n / Math.sqrt(dx * dy || 1);
  }

  // insight + (for diagnostic questions) a driver breakdown that runs extra SQL
  async function fullInsight(llm, bq, plan, rows, think) {
    const ins = think ? await llm.insight(plan, rows) : computeInsight(plan, rows);
    if (!plan.diagnose || !rows.length) return ins;
    const d = await llm._drivers({ plan, rows }, llm._intent(''), bq);
    const [first, ...rest] = d.text.split('\n');
    return { headline: first, bullets: [...rest, ...ins.bullets.slice(0, 2)], next: d.next?.length ? d.next : ins.next, driverSql: d.sql };
  }

  // ------------------------------------------------------------------ pipeline orchestrator
  async function runPipeline(question, { llm, bq, onStep }) {
    const trace = [];
    const step = async (key, label, promptFn, fn) => {
      onStep?.({ key, label, status: 'running' });
      const t0 = performance.now();
      try {
        const output = await fn();
        const entry = { key, label, prompt: promptFn ? promptFn() : null, output, ms: Math.round(performance.now() - t0) };
        trace.push(entry);
        onStep?.({ key, label, status: 'done', entry });
        return output;
      } catch (e) {
        trace.push({ key, label, prompt: promptFn ? promptFn() : null, error: e.message, ms: Math.round(performance.now() - t0) });
        onStep?.({ key, label, status: 'error', error: e.message });
        e.trace = trace; throw e;
      }
    };
    const intent = await step('intent', 'Capture business need', () => PROMPTS.intent(question), () => llm.captureIntent(question));
    const selection = await step('select', 'Read data dictionary', () => PROMPTS.selectData(intent, llm.dict), () => llm.selectData(intent));
    const { plan, sql } = await step('sql', 'Text-to-SQL', () => PROMPTS.text2sql(selection), () => llm.text2sql(intent, selection));
    const result = await step('query', 'Query BigQuery (L4)', null, async () => {
      const r = await bq.query(sql);
      return { rows: r.rows, rowCount: r.rows.length, bytesProcessed: r.bytesProcessed, elapsedMs: r.elapsedMs, jobId: r.jobId, schema: r.schema };
    });
    const viz = await step('viz', 'Recommend visualisation', () => PROMPTS.viz(plan, result.rows), () => llm.recommendViz(plan, result.rows));
    const insight = await step('insight', 'Generate insight', () => PROMPTS.insight(plan, result.rows), () => fullInsight(llm, bq, plan, result.rows, true));
    return { question, intent, selection, plan, sql, rows: result.rows, job: result, viz, insight, trace };
  }

  Object.assign(BI, { MockLLM, PROMPTS, runPipeline, fullInsight, fmt, fmtFull, fmtPct, titleCase, computeInsight, monthLabel, plab });
})();
