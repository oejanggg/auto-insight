/* =====================================================================
 * viz.js — SQL result → visualisation
 *   recommend(plan, rows)   picks a chart from the result *shape*
 *   allowedTypes(plan,rows) chart types valid for that shape (user can switch)
 *   render(host, type, plan, rows) draws with Apache ECharts (or HTML for KPI/table)
 * Rules: one y-axis per chart (two measures → small multiples), colour
 * follows the entity (dictionary order), legend for ≥2 series.
 * ===================================================================== */
(function () {
  'use strict';
  const BI = window.BI;
  const { fmt, fmtFull, plab } = BI;

  const LABELS = {
    kpi: 'KPI', line: 'Line', area: 'Area', stacked_area: 'Stacked area', bar: 'Bar', hbar: 'Horizontal bar',
    grouped_bar: 'Grouped bar', stacked_bar: 'Stacked bar', pie: 'Pie', donut: 'Donut', treemap: 'Treemap',
    heatmap: 'Heatmap', scatter: 'Scatter', small_multiples: 'Small multiples', table: 'Table',
  };

  function shape(plan, rows) {
    const nDims = plan.dims.length, hasTime = !!plan.time, nM = plan.measures.length;
    const card = (alias) => new Set(rows.map((r) => r[alias])).size;
    return {
      nDims, hasTime, nM,
      d1: nDims ? card(plan.dims[0].alias) : 0,
      d2: nDims > 1 ? card(plan.dims[1].alias) : 0,
      periods: hasTime ? card(plan.time.alias) : 0,
      additive: plan.measures[0].additive,
      longLabels: nDims && rows.some((r) => String(r[plan.dims[0].alias]).length > 10),
    };
  }

  function allowedTypes(plan, rows) {
    const s = shape(plan, rows);
    if (!s.hasTime && !s.nDims) return ['kpi', 'table'];
    if (plan.intentType === 'relationship' && s.nM === 2 && s.nDims && !s.hasTime) return ['scatter', 'small_multiples', 'table'];
    if (s.nM === 2) return ['small_multiples', 'table'];
    if (s.hasTime && !s.nDims) return ['line', 'area', 'bar', 'table'];
    if (s.hasTime) return ['line', 'stacked_area', 'stacked_bar', 'heatmap', 'table'];
    if (s.nDims === 1) {
      const t = ['bar', 'hbar'];
      if (s.additive && s.d1 <= 8) t.push('donut', 'pie');
      if (s.additive) t.push('treemap');
      return [...t, 'table'];
    }
    return ['grouped_bar', 'stacked_bar', 'heatmap', 'table'];
  }

  function recommend(plan, rows) {
    const s = shape(plan, rows);
    const types = allowedTypes(plan, rows);
    let type, reason;
    if (!s.hasTime && !s.nDims) { type = 'kpi'; reason = 'Single aggregate value — a headline number reads faster than a chart.'; }
    else if (types.includes('scatter')) { type = 'scatter'; reason = 'Two measures compared across members — scatter shows the relationship without a dual axis.'; }
    else if (s.nM === 2) { type = 'small_multiples'; reason = 'Two measures on different scales — side-by-side panels instead of a dual axis.'; }
    else if (s.hasTime && !s.nDims) { type = s.periods <= 4 ? 'bar' : 'line'; reason = s.periods <= 4 ? `Only ${s.periods} periods — bars compare discrete periods well.` : 'Change over time for one measure — a line shows the trend.'; }
    else if (s.hasTime) {
      if (plan.intentType === 'composition' && s.additive) { type = 'stacked_area'; reason = 'Composition over time — stacked area shows the total and each part.'; }
      else if (s.d1 > 8) { type = 'heatmap'; reason = `${s.d1} series is too many lines — a heatmap keeps it legible.`; }
      else { type = 'line'; reason = `Trend for ${s.d1} series — one line each, colour follows the entity.`; }
    } else if (s.nDims === 1) {
      if (plan.intentType === 'composition' && s.additive && s.d1 <= 6) { type = 'donut'; reason = `Share of total across ${s.d1} parts — a donut shows part-to-whole.`; }
      else if (s.d1 > 7 || s.longLabels || plan.ranking) { type = 'hbar'; reason = 'Ranked comparison — horizontal bars keep labels readable and sorted.'; }
      else { type = 'bar'; reason = `Comparing ${s.d1} categories on one measure — bars are the most accurate.`; }
    } else {
      if (plan.intentType === 'composition' && s.additive) { type = 'stacked_bar'; reason = 'Composition within each group — stacked bars.'; }
      else if (s.d1 * s.d2 > 25) { type = 'heatmap'; reason = `${s.d1}×${s.d2} combinations — a heatmap shows the matrix at a glance.`; }
      else { type = 'grouped_bar'; reason = 'Two dimensions, few members — grouped bars compare within and across groups.'; }
    }
    if (plan.chartHint && types.includes(plan.chartHint) && plan.chartHint !== type) {
      reason = `You asked for ${LABELS[plan.chartHint].toLowerCase()} (recommended: ${LABELS[type].toLowerCase()} — ${reason})`;
      type = plan.chartHint;
    }
    return { type, reason, alternatives: types.filter((t) => t !== type) };
  }

  // ------------------------------------------------------------------ theme
  function tokens() {
    const cs = getComputedStyle(document.documentElement);
    const v = (n) => cs.getPropertyValue(n).trim();
    return {
      surface: v('--surface'), text: v('--text'), text2: v('--text-2'), muted: v('--muted'), grid: v('--grid'), axis: v('--axis'),
      series: [1, 2, 3, 4, 5, 6, 7, 8].map((i) => v('--series-' + i)),
      seq: [1, 2, 3, 4, 5].map((i) => v('--seq-' + i)),
      font: v('--font-sans') || 'system-ui',
    };
  }
  // colour follows the entity: position of the value in the dictionary
  function colorFor(plan, dimAlias, value, T, fallbackIdx) {
    const def = BI.DATA_DICTIONARY.tables[plan.table];
    const col = def.columns.find((c) => c.name === dimAlias);
    const i = col?.values ? col.values.indexOf(value) : -1;
    return T.series[(i >= 0 ? i : fallbackIdx) % 8];
  }
  const xLabel = (v) => {
    const s = String(v);
    if (/^\d{4}-\d{2}$/.test(s)) { const [y, m] = s.split('-'); return ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'][+m - 1] + ' ’' + y.slice(2); }
    if (/^\d{4}-\d{2}-\d{2}$/.test(s)) return s.slice(5);
    return s;
  };

  function base(T, { legend = false, axisTrigger = 'axis', pointer = 'line', fmtV }) {
    return {
      backgroundColor: 'transparent',
      textStyle: { fontFamily: T.font, color: T.text2 },
      animationDuration: 450,
      grid: { left: 8, right: 16, top: legend ? 40 : 16, bottom: 8, containLabel: true },
      legend: legend ? { top: 0, left: 0, icon: 'roundRect', itemWidth: 12, itemHeight: 12, itemGap: 14, textStyle: { color: T.text2, fontSize: 12 }, type: 'scroll' } : { show: false },
      tooltip: {
        trigger: axisTrigger, confine: true,
        backgroundColor: T.surface, borderColor: T.grid, borderWidth: 1, padding: [8, 10],
        textStyle: { color: T.text, fontSize: 12 },
        axisPointer: { type: pointer, lineStyle: { color: T.axis }, shadowStyle: { color: 'rgba(127,127,127,0.08)' } },
        valueFormatter: fmtV,
      },
    };
  }
  const catAxis = (T, data, extra = {}) => ({
    type: 'category', data, axisTick: { show: false }, axisLine: { lineStyle: { color: T.axis } },
    axisLabel: { color: T.text2, fontSize: 11, formatter: xLabel, hideOverlap: true }, ...extra,
  });
  const valAxis = (T, format, extra = {}) => ({
    type: 'value', splitLine: { lineStyle: { color: T.grid } }, axisLine: { show: false },
    axisLabel: { color: T.muted, fontSize: 11, formatter: (v) => fmt(v, format) }, ...extra,
  });

  // ------------------------------------------------------------------ builders
  function pivot(plan, rows, xAlias, sAlias, mAlias) {
    const xs = [...new Set(rows.map((r) => r[xAlias]))];
    if (plan.time && xAlias === plan.time.alias) xs.sort();
    const ss = [...new Set(rows.map((r) => r[sAlias]))];
    const map = {};
    rows.forEach((r) => (map[r[sAlias] + '|' + r[xAlias]] = r[mAlias]));
    return { xs, ss, get: (s, x) => map[s + '|' + x] ?? null };
  }

  function build(type, plan, rows, T, width = 800) {
    const narrow = width < 480;
    const m = plan.measures[0];
    const fmtV = (v) => fmtFull(v, m.format);
    const t = plan.time?.alias, d1 = plan.dims[0]?.alias, d2 = plan.dims[1]?.alias;

    if (type === 'line' || type === 'area' || type === 'stacked_area' || (type === 'bar' && t) || (type === 'stacked_bar' && t)) {
      const isBar = type === 'bar' || type === 'stacked_bar';
      if (!d1) {
        const xs = rows.map((r) => r[t]);
        return {
          ...base(T, { pointer: isBar ? 'shadow' : 'line', fmtV }),
          xAxis: catAxis(T, xs, { boundaryGap: isBar }),
          yAxis: valAxis(T, m.format),
          series: [{
            name: m.label, type: isBar ? 'bar' : 'line', data: rows.map((r) => r[m.alias]),
            showSymbol: false, symbolSize: 8, lineStyle: { width: 2 }, color: T.series[0],
            barMaxWidth: 36, itemStyle: { borderRadius: isBar ? [4, 4, 0, 0] : 0, color: T.series[0] },
            areaStyle: type === 'area' ? { opacity: 0.14 } : undefined,
            emphasis: { focus: 'series' },
          }],
        };
      }
      const P = pivot(plan, rows, t, d1, m.alias);
      const stacked = type === 'stacked_area' || type === 'stacked_bar';
      const few = P.ss.length <= 4 && !stacked;
      const opt = {
        ...base(T, { legend: true, pointer: isBar ? 'shadow' : 'line', fmtV }),
        xAxis: catAxis(T, P.xs, { boundaryGap: isBar }),
        yAxis: valAxis(T, m.format),
        series: P.ss.map((s, i) => ({
          name: s, type: isBar ? 'bar' : 'line', stack: stacked ? 'total' : undefined,
          data: P.xs.map((x) => P.get(s, x)), color: colorFor(plan, d1, s, T, i),
          showSymbol: false, symbolSize: 8, lineStyle: { width: 2 }, barMaxWidth: 36,
          areaStyle: type === 'stacked_area' ? { opacity: 0.85 } : undefined,
          itemStyle: { borderColor: stacked ? T.surface : undefined, borderWidth: stacked ? 1 : 0, borderRadius: isBar && i === P.ss.length - 1 ? [4, 4, 0, 0] : 0 },
          endLabel: few ? { show: true, formatter: '{a}', color: T.text2, fontSize: 11 } : undefined,
          emphasis: { focus: 'series' },
        })),
      };
      if (few) opt.grid.right = 72;
      return opt;
    }

    if (type === 'bar' || type === 'hbar') {
      const sorted = [...rows].sort((a, b) => b[m.alias] - a[m.alias]);
      const cats = sorted.map((r) => r[d1]);
      const data = sorted.map((r, i) => ({ value: r[m.alias], itemStyle: { color: T.series[0] } }));
      const horiz = type === 'hbar';
      return {
        ...base(T, { pointer: 'shadow', fmtV }),
        xAxis: horiz ? valAxis(T, m.format) : catAxis(T, cats, { axisLabel: { color: T.text2, fontSize: 11, interval: 0, hideOverlap: true } }),
        yAxis: horiz ? catAxis(T, cats, { inverse: true }) : valAxis(T, m.format),
        series: [{
          name: m.label, type: 'bar', data, barMaxWidth: horiz ? 22 : 40,
          itemStyle: { borderRadius: horiz ? [0, 4, 4, 0] : [4, 4, 0, 0] },
          label: { show: cats.length <= 12, position: horiz ? 'right' : 'top', color: T.text2, fontSize: 11, formatter: (p) => fmt(p.value, m.format) },
        }],
        grid: { left: 8, right: horiz ? 56 : 16, top: horiz ? 8 : 24, bottom: 8, containLabel: true },
      };
    }

    if (type === 'pie' || type === 'donut') {
      return {
        ...base(T, { axisTrigger: 'item', fmtV }),
        legend: narrow ? { show: true, bottom: 0, left: 'center', icon: 'roundRect', itemWidth: 12, itemHeight: 12, textStyle: { color: T.text2, fontSize: 12 } } : { show: false },
        series: [{
          type: 'pie', radius: type === 'donut' ? ['46%', '72%'] : ['0%', '72%'], center: ['50%', narrow ? '45%' : '52%'],
          itemStyle: { borderColor: T.surface, borderWidth: 2, borderRadius: type === 'donut' ? 4 : 0 },
          label: narrow ? { show: true, position: 'inside', color: '#fff', fontSize: 11, formatter: (p) => (p.percent >= 8 ? `${p.percent.toFixed(0)}%` : '') } : { color: T.text2, fontSize: 11, formatter: (p) => `${p.name}\n${p.percent.toFixed(1)}%` },
          labelLine: { lineStyle: { color: T.axis } },
          data: rows.map((r, i) => ({ name: r[d1], value: r[m.alias], itemStyle: { color: colorFor(plan, d1, r[d1], T, i) } })),
        }],
      };
    }

    if (type === 'treemap') {
      return {
        ...base(T, { axisTrigger: 'item', fmtV }),
        series: [{
          type: 'treemap', roam: false, nodeClick: false, breadcrumb: { show: false }, width: '100%', height: '100%', top: 0, left: 0,
          itemStyle: { borderColor: T.surface, borderWidth: 2, gapWidth: 2 },
          label: { color: '#fff', fontSize: 12, formatter: (p) => `${p.name}\n${fmt(p.value, m.format)}` },
          data: rows.map((r, i) => ({ name: r[d1], value: r[m.alias], itemStyle: { color: colorFor(plan, d1, r[d1], T, i) } })),
        }],
      };
    }

    if (type === 'grouped_bar' || type === 'stacked_bar') {
      const P = pivot(plan, rows, d1, d2, m.alias);
      const stacked = type === 'stacked_bar';
      return {
        ...base(T, { legend: true, pointer: 'shadow', fmtV }),
        xAxis: catAxis(T, P.xs, { axisLabel: { color: T.text2, fontSize: 11, interval: 0, hideOverlap: true } }),
        yAxis: valAxis(T, m.format),
        series: P.ss.map((s, i) => ({
          name: s, type: 'bar', stack: stacked ? 'total' : undefined, barMaxWidth: stacked ? 40 : 18, barGap: '15%',
          data: P.xs.map((x) => P.get(s, x)), color: colorFor(plan, d2, s, T, i),
          itemStyle: { borderColor: stacked ? T.surface : undefined, borderWidth: stacked ? 1 : 0, borderRadius: !stacked || i === P.ss.length - 1 ? [4, 4, 0, 0] : 0 },
          emphasis: { focus: 'series' },
        })),
      };
    }

    if (type === 'heatmap') {
      const xA = t || d2, yA = d1;
      const P = pivot(plan, rows, xA, yA, m.alias);
      const vals = rows.map((r) => r[m.alias]);
      return {
        ...base(T, { axisTrigger: 'item', fmtV }),
        tooltip: { ...base(T, { axisTrigger: 'item', fmtV }).tooltip, formatter: (p) => `${P.ss[p.data[1]]} · ${xLabel(P.xs[p.data[0]])}<br/><b>${fmtFull(p.data[2], m.format)}</b>` },
        grid: { left: 8, right: 16, top: 8, bottom: 48, containLabel: true },
        xAxis: catAxis(T, P.xs, { splitArea: { show: false } }),
        yAxis: catAxis(T, P.ss, { axisLine: { show: false } }),
        visualMap: { min: Math.min(...vals), max: Math.max(...vals), calculable: false, orient: 'horizontal', left: 'center', bottom: 0, itemHeight: 120, itemWidth: 10, inRange: { color: T.seq }, textStyle: { color: T.muted, fontSize: 11 }, formatter: (v) => fmt(v, m.format) },
        series: [{
          type: 'heatmap', itemStyle: { borderColor: T.surface, borderWidth: 2, borderRadius: 3 },
          data: P.ss.flatMap((s, yi) => P.xs.map((x, xi) => [xi, yi, P.get(s, x)])),
        }],
      };
    }

    if (type === 'scatter') {
      const [a, b] = plan.measures;
      return {
        ...base(T, { axisTrigger: 'item', fmtV }),
        tooltip: { ...base(T, { axisTrigger: 'item' }).tooltip, formatter: (p) => `<b>${p.data[2]}</b><br/>${a.label}: ${fmtFull(p.data[0], a.format)}<br/>${b.label}: ${fmtFull(p.data[1], b.format)}` },
        grid: { left: 8, right: 24, top: 24, bottom: 28, containLabel: true },
        xAxis: valAxis(T, a.format, { name: a.label, nameLocation: 'middle', nameGap: 26, nameTextStyle: { color: T.text2 }, scale: true }),
        yAxis: valAxis(T, b.format, { name: b.label, nameTextStyle: { color: T.text2, align: 'left' }, scale: true }),
        series: [{
          type: 'scatter', symbolSize: 14, color: T.series[0], itemStyle: { borderColor: T.surface, borderWidth: 2 },
          data: rows.map((r) => [r[a.alias], r[b.alias], r[d1 || t]]),
          label: { show: true, position: 'right', formatter: (p) => p.data[2], color: T.text2, fontSize: 11 },
        }],
      };
    }

    if (type === 'small_multiples') {
      const xA = t || d1;
      const xs = t ? rows.map((r) => r[t]) : rows.map((r) => r[d1]);
      const ms = plan.measures;
      const isLine = !!t;
      return {
        ...base(T, { pointer: isLine ? 'line' : 'shadow', fmtV: undefined }),
        tooltip: { ...base(T, { pointer: isLine ? 'line' : 'shadow' }).tooltip, valueFormatter: undefined, formatter: (ps) => `${xLabel(ps[0].axisValue)}<br/>` + ps.map((p) => `${p.marker}${p.seriesName}: <b>${fmtFull(p.value, ms[p.seriesIndex].format)}</b>`).join('<br/>') },
        axisPointer: { link: [{ xAxisIndex: 'all' }] },
        title: ms.map((mm, i) => ({ text: mm.label, left: i === 0 ? 8 : '52%', top: 0, textStyle: { fontSize: 12, fontWeight: 500, color: T.text2 } })),
        grid: ms.map((_, i) => ({ left: i === 0 ? 8 : '52%', width: '45%', top: 28, bottom: 8, containLabel: true })),
        xAxis: ms.map((_, i) => ({ ...catAxis(T, xs, { boundaryGap: !isLine }), gridIndex: i })),
        yAxis: ms.map((mm, i) => ({ ...valAxis(T, mm.format), gridIndex: i })),
        series: ms.map((mm, i) => ({
          name: mm.label, type: isLine ? 'line' : 'bar', xAxisIndex: i, yAxisIndex: i, data: rows.map((r) => r[mm.alias]),
          color: T.series[i], showSymbol: false, lineStyle: { width: 2 }, barMaxWidth: 28, itemStyle: { borderRadius: isLine ? 0 : [4, 4, 0, 0] },
        })),
      };
    }
    return null;
  }

  // ------------------------------------------------------------------ html renderers
  function kpiHtml(plan, rows) {
    const r = rows[0] || {};
    return `<div class="kpi-row">${plan.measures.map((m) => `
      <div class="kpi"><div class="kpi-label">${m.label}</div><div class="kpi-value">${fmt(r[m.alias], m.format)}</div>
      <div class="kpi-sub">${plan.timeRange ? plan.timeRange.label : 'All time'}${plan.filters.length ? ' · ' + plan.filters.map((f) => f.values.join(', ')).join(' · ') : ''}</div></div>`).join('')}</div>`;
  }
  function tableHtml(plan, rows) {
    if (!rows.length) return '<div class="empty">No rows</div>';
    const cols = Object.keys(rows[0]);
    const fmtOf = (c) => plan.measures.find((m) => m.alias === c)?.format;
    const label = (c) => plan.measures.find((m) => m.alias === c)?.label || BI.titleCase(c);
    return `<div class="table-wrap"><table class="data-table"><thead><tr>${cols.map((c) => `<th class="${fmtOf(c) ? 'num' : ''}">${label(c)}</th>`).join('')}</tr></thead><tbody>${rows.slice(0, 500).map((r) => `<tr>${cols.map((c) => `<td class="${fmtOf(c) ? 'num' : ''}">${fmtOf(c) ? fmtFull(r[c], fmtOf(c)) : r[c]}</td>`).join('')}</tr>`).join('')}</tbody></table></div>`;
  }

  function render(host, type, plan, rows) {
    const old = echarts.getInstanceByDom(host);
    if (type === 'kpi' || type === 'table') {
      if (old) old.dispose();
      host.innerHTML = type === 'kpi' ? kpiHtml(plan, rows) : tableHtml(plan, rows);
      host.classList.add('html-mode');
      return null;
    }
    if (host.classList.contains('html-mode')) { host.innerHTML = ''; host.classList.remove('html-mode'); }
    const T = tokens();
    const opt = build(type, plan, rows, T, host.clientWidth || 800);
    if (!opt) { host.innerHTML = '<div class="empty">Chart type not available for this data.</div>'; return null; }
    const chart = old || echarts.init(host, null, { renderer: 'svg' });
    chart.setOption(opt, true);
    return chart;
  }

  Object.assign(BI, { Viz: { recommend, allowedTypes, render, LABELS } });
})();
