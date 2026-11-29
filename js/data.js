/* =====================================================================
 * data.js — Mock BigQuery (L4 mart) + Data Dictionary
 *
 * Swap point: replace MockBigQuery with a real adapter that exposes the
 * same interface:
 *     async query(sql) -> { rows, schema, bytesProcessed, elapsedMs, jobId }
 *     getDictionary()   -> DATA_DICTIONARY shape below
 * ===================================================================== */
(function () {
  'use strict';

  const PROJECT = 'acme-bi';
  const DATASET = 'l4_mart';
  const TODAY = '2026-11-29';

  // ------------------------------------------------------------------
  // Data dictionary (what the LLM reads to decide which data matters).
  // In production this comes from INFORMATION_SCHEMA + column
  // descriptions + a curated semantic layer maintained by BI creators.
  // ------------------------------------------------------------------
  const DATA_DICTIONARY = {
    project: PROJECT,
    dataset: DATASET,
    tables: {
      sales_daily: {
        layer: 'L4',
        description: 'Daily sales by region, product category and sales channel. One row per day x region x category x channel.',
        grain: 'day',
        time: { filterCol: 'order_date', day: 'order_date', month: 'order_month', quarter: 'order_quarter', year: 'order_year' },
        synonyms: ['sales', 'commerce', 'transactions'],
        columns: [
          { name: 'order_date', type: 'DATE', role: 'time', description: 'Calendar date of the order (partition column).', synonyms: ['date', 'day'] },
          { name: 'order_month', type: 'STRING', role: 'time_part', description: 'Order month, YYYY-MM.', synonyms: [] },
          { name: 'order_quarter', type: 'STRING', role: 'time_part', description: 'Order quarter, YYYY-Qn.', synonyms: [] },
          { name: 'order_year', type: 'INT64', role: 'time_part', description: 'Order year.', synonyms: [] },
          { name: 'region', type: 'STRING', role: 'dimension', description: 'Sales region of the store / delivery address.', synonyms: ['region', 'regions', 'area', 'territory', 'geography', 'geo'], values: ['North', 'South', 'East', 'West', 'Central'] },
          { name: 'product_category', type: 'STRING', role: 'dimension', description: 'Top-level product category.', synonyms: ['category', 'categories', 'product category', 'product', 'products', 'product line'], values: ['Electronics', 'Fashion', 'Grocery', 'Home', 'Beauty'] },
          { name: 'channel', type: 'STRING', role: 'dimension', description: 'Sales channel where the order was placed.', synonyms: ['channel', 'channels', 'sales channel'], values: ['Online', 'Retail', 'Partner'] },
          { name: 'revenue', type: 'FLOAT64', role: 'measure', agg: 'SUM', format: 'currency', description: 'Net revenue after discounts, USD.', synonyms: ['revenue', 'sales', 'net sales', 'gmv', 'turnover', 'income', 'top line'] },
          { name: 'orders', type: 'INT64', role: 'measure', agg: 'SUM', format: 'number', description: 'Number of orders.', synonyms: ['orders', 'order count', 'number of orders', 'transactions'] },
          { name: 'units', type: 'INT64', role: 'measure', agg: 'SUM', format: 'number', description: 'Units sold.', synonyms: ['units', 'units sold', 'quantity', 'items sold', 'volume'] },
          { name: 'gross_margin', type: 'FLOAT64', role: 'measure', agg: 'SUM', format: 'currency', description: 'Revenue minus cost of goods sold, USD.', synonyms: ['gross margin', 'margin', 'profit', 'gross profit'] },
        ],
        metrics: [
          { name: 'aov', label: 'Average order value', expr: 'SUM(revenue) / NULLIF(SUM(orders), 0)', format: 'currency', description: 'Revenue per order.', synonyms: ['aov', 'average order value', 'basket size', 'revenue per order', 'avg order value'] },
          { name: 'margin_pct', label: 'Gross margin %', expr: 'SUM(gross_margin) / NULLIF(SUM(revenue), 0)', format: 'percent', description: 'Gross margin as a share of revenue.', synonyms: ['margin %', 'margin rate', 'margin percentage', 'gross margin %', 'profitability', 'margin pct'] },
        ],
      },
      customers_monthly: {
        layer: 'L4',
        description: 'Monthly customer base snapshot by segment and region.',
        grain: 'month',
        time: { filterCol: 'month', month: 'month', quarter: 'quarter', year: 'year' },
        synonyms: ['customer', 'customers'],
        columns: [
          { name: 'month', type: 'STRING', role: 'time', description: 'Snapshot month, YYYY-MM.', synonyms: ['month'] },
          { name: 'quarter', type: 'STRING', role: 'time_part', description: 'Quarter, YYYY-Qn.', synonyms: [] },
          { name: 'year', type: 'INT64', role: 'time_part', description: 'Year.', synonyms: [] },
          { name: 'segment', type: 'STRING', role: 'dimension', description: 'Customer segment.', synonyms: ['segment', 'segments', 'customer segment', 'customer type', 'tier'], values: ['Consumer', 'SMB', 'Enterprise'] },
          { name: 'region', type: 'STRING', role: 'dimension', description: 'Customer home region.', synonyms: ['region', 'regions', 'area', 'territory', 'geography', 'geo'], values: ['North', 'South', 'East', 'West', 'Central'] },
          { name: 'active_customers', type: 'INT64', role: 'measure', agg: 'SUM', snapshot: true, format: 'number', description: 'Customers with at least one order in the trailing 90 days (end-of-month snapshot, not additive over time).', synonyms: ['active customers', 'customers', 'customer base', 'customer count', 'number of customers', 'actives'] },
          { name: 'new_customers', type: 'INT64', role: 'measure', agg: 'SUM', format: 'number', description: 'First-time customers acquired in the month.', synonyms: ['new customers', 'acquisitions', 'acquired customers', 'new users', 'signups', 'sign ups'] },
          { name: 'churned_customers', type: 'INT64', role: 'measure', agg: 'SUM', format: 'number', description: 'Customers who became inactive in the month.', synonyms: ['churned customers', 'churned', 'churn', 'lost customers', 'attrition'] },
          { name: 'nps', type: 'FLOAT64', role: 'measure', agg: 'AVG', format: 'decimal', description: 'Net promoter score (-100..100), survey average.', synonyms: ['nps', 'net promoter score', 'satisfaction', 'csat', 'customer satisfaction'] },
        ],
        metrics: [
          { name: 'churn_rate', label: 'Churn rate', expr: 'SUM(churned_customers) / NULLIF(SUM(active_customers), 0)', format: 'percent', description: 'Churned customers / active customers.', synonyms: ['churn rate', 'attrition rate', 'churn %'] },
        ],
      },
      marketing_monthly: {
        layer: 'L4',
        description: 'Monthly paid & owned marketing performance by marketing channel.',
        grain: 'month',
        time: { filterCol: 'month', month: 'month', quarter: 'quarter', year: 'year' },
        synonyms: ['marketing', 'campaign', 'campaigns', 'ads', 'advertising'],
        columns: [
          { name: 'month', type: 'STRING', role: 'time', description: 'Month, YYYY-MM.', synonyms: ['month'] },
          { name: 'quarter', type: 'STRING', role: 'time_part', description: 'Quarter, YYYY-Qn.', synonyms: [] },
          { name: 'year', type: 'INT64', role: 'time_part', description: 'Year.', synonyms: [] },
          { name: 'mkt_channel', label: 'Marketing channel', type: 'STRING', role: 'dimension', description: 'Marketing channel.', synonyms: ['marketing channel', 'channel', 'channels', 'source', 'media', 'traffic source'], values: ['Search', 'Social', 'Email', 'Display', 'Affiliate'] },
          { name: 'spend', type: 'FLOAT64', role: 'measure', agg: 'SUM', format: 'currency', description: 'Marketing spend, USD.', synonyms: ['spend', 'ad spend', 'marketing spend', 'cost', 'budget', 'investment'] },
          { name: 'impressions', type: 'INT64', role: 'measure', agg: 'SUM', format: 'number', description: 'Ad impressions.', synonyms: ['impressions', 'reach', 'views'] },
          { name: 'clicks', type: 'INT64', role: 'measure', agg: 'SUM', format: 'number', description: 'Clicks.', synonyms: ['clicks', 'traffic', 'visits'] },
          { name: 'leads', type: 'INT64', role: 'measure', agg: 'SUM', format: 'number', description: 'Qualified leads.', synonyms: ['leads', 'lead count', 'mql', 'mqls'] },
          { name: 'conversions', type: 'INT64', role: 'measure', agg: 'SUM', format: 'number', description: 'Attributed purchases.', synonyms: ['conversions', 'conversion', 'purchases attributed', 'acquisitions from marketing'] },
        ],
        metrics: [
          { name: 'cpl', label: 'Cost per lead', expr: 'SUM(spend) / NULLIF(SUM(leads), 0)', format: 'currency', description: 'Spend / leads.', synonyms: ['cpl', 'cost per lead', 'lead cost'] },
          { name: 'cpa', label: 'Cost per acquisition', expr: 'SUM(spend) / NULLIF(SUM(conversions), 0)', format: 'currency', description: 'Spend / conversions.', synonyms: ['cpa', 'cost per acquisition', 'cost per conversion', 'cac'] },
          { name: 'ctr', label: 'Click-through rate', expr: 'SUM(clicks) / NULLIF(SUM(impressions), 0)', format: 'percent', description: 'Clicks / impressions.', synonyms: ['ctr', 'click through rate', 'click-through rate'] },
          { name: 'conversion_rate', label: 'Conversion rate', expr: 'SUM(conversions) / NULLIF(SUM(clicks), 0)', format: 'percent', description: 'Conversions / clicks.', synonyms: ['conversion rate', 'cvr', 'conv rate'] },
        ],
      },
    },
  };

  // ------------------------------------------------------------------
  // Deterministic synthetic data generator (seeded so demos repeat).
  // Planted stories so insights have something to find:
  //   * Online grows steadily, Retail flat, Partner declines in West
  //     for the last 2 months (Electronics especially).
  //   * Beauty is the fastest-growing category.
  //   * Strong November / December seasonality.
  //   * Social spend ramps up; Email has the cheapest CPL.
  // ------------------------------------------------------------------
  function mulberry32(a) {
    return function () {
      a |= 0; a = (a + 0x6d2b79f5) | 0;
      let t = Math.imul(a ^ (a >>> 15), 1 | a);
      t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
      return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
    };
  }
  const rnd = mulberry32(20261129);
  const noise = (amp) => 1 + (rnd() - 0.5) * 2 * amp;
  const pad = (n) => String(n).padStart(2, '0');
  const ymd = (d) => `${d.getUTCFullYear()}-${pad(d.getUTCMonth() + 1)}-${pad(d.getUTCDate())}`;
  const quarterOf = (m) => Math.floor((m - 1) / 3) + 1;
  const season = { 1: 0.88, 2: 0.86, 3: 0.95, 4: 0.97, 5: 1.0, 6: 0.98, 7: 1.0, 8: 1.02, 9: 0.99, 10: 1.05, 11: 1.22, 12: 1.32 };

  function genSales() {
    const regions = { North: 1.15, South: 0.9, East: 1.0, West: 1.05, Central: 0.75 };
    const cats = {
      Electronics: { base: 5200, aov: 240, margin: 0.18, growth: 0.04 },
      Fashion: { base: 3100, aov: 68, margin: 0.42, growth: 0.06 },
      Grocery: { base: 4100, aov: 38, margin: 0.21, growth: 0.03 },
      Home: { base: 2400, aov: 95, margin: 0.33, growth: 0.02 },
      Beauty: { base: 1500, aov: 44, margin: 0.52, growth: 0.32 },
    };
    const chans = { Online: { share: 0.42, growth: 0.24 }, Retail: { share: 0.4, growth: -0.02 }, Partner: { share: 0.18, growth: 0.05 } };
    const rows = [];
    const start = Date.UTC(2024, 11, 1);
    const end = Date.UTC(2026, 10, 29);
    for (let t = start; t <= end; t += 86400000) {
      const d = new Date(t);
      const y = d.getUTCFullYear(), m = d.getUTCMonth() + 1, dow = d.getUTCDay();
      const yearsIn = (t - start) / (365 * 86400000);
      const date = ymd(d);
      const weekday = dow === 0 || dow === 6 ? 1.12 : 0.96;
      for (const [r, rf] of Object.entries(regions)) {
        for (const [c, cf] of Object.entries(cats)) {
          for (const [ch, chf] of Object.entries(chans)) {
            let rev = cf.base * rf * chf.share * season[m] * weekday *
              Math.pow(1 + cf.growth, yearsIn) * Math.pow(1 + chf.growth, yearsIn) * noise(0.18);
            // planted: West partner collapse, last two months
            if (r === 'West' && date >= '2026-10-01') {
              if (ch === 'Partner') rev *= c === 'Electronics' ? 0.15 : 0.35;
              if (ch === 'Retail' && c === 'Electronics') rev *= 0.7;
            }
            // planted: Central online push from mid 2026
            if (r === 'Central' && ch === 'Online' && date >= '2026-06-01') rev *= 1.35;
            const orders = Math.max(1, Math.round(rev / (cf.aov * noise(0.1))));
            rows.push({
              order_date: date, order_month: `${y}-${pad(m)}`, order_quarter: `${y}-Q${quarterOf(m)}`, order_year: y,
              region: r, product_category: c, channel: ch,
              revenue: Math.round(rev * 100) / 100, orders,
              units: Math.round(orders * (c === 'Grocery' ? 6.2 : c === 'Beauty' ? 2.4 : 1.5) * noise(0.1)),
              gross_margin: Math.round(rev * cf.margin * noise(0.06) * 100) / 100,
            });
          }
        }
      }
    }
    return rows;
  }

  function months() {
    const out = [];
    for (let y = 2024, m = 12; y < 2026 || (y === 2026 && m <= 11);) {
      out.push({ y, m, key: `${y}-${pad(m)}` });
      m++; if (m > 12) { m = 1; y++; }
    }
    return out;
  }

  function genCustomers() {
    const segs = { Consumer: { base: 42000, churn: 0.045, nps: 34 }, SMB: { base: 6800, churn: 0.028, nps: 41 }, Enterprise: { base: 640, churn: 0.012, nps: 52 } };
    const regions = { North: 1.15, South: 0.9, East: 1.0, West: 1.05, Central: 0.75 };
    const rows = [];
    months().forEach((mo, i) => {
      for (const [s, sf] of Object.entries(segs)) {
        for (const [r, rf] of Object.entries(regions)) {
          const active = Math.round(sf.base * rf * (1 + i * 0.011) * season[mo.m] ** 0.3 * noise(0.03));
          let churnRate = sf.churn * noise(0.15);
          if (s === 'Consumer' && r === 'West' && mo.key >= '2026-10') churnRate *= 1.8; // planted
          rows.push({
            month: mo.key, quarter: `${mo.y}-Q${quarterOf(mo.m)}`, year: mo.y, segment: s, region: r,
            active_customers: active,
            new_customers: Math.round(active * (0.06 + (s === 'Consumer' ? 0.02 : 0)) * season[mo.m] * noise(0.12)),
            churned_customers: Math.round(active * churnRate),
            nps: Math.round((sf.nps + i * 0.25 + (rnd() - 0.5) * 6) * 10) / 10,
          });
        }
      }
    });
    return rows;
  }

  function genMarketing() {
    const ch = {
      Search: { spend: 52000, ctr: 0.041, lead: 0.09, conv: 0.035, g: 0.006 },
      Social: { spend: 30000, ctr: 0.012, lead: 0.05, conv: 0.018, g: 0.045 },
      Email: { spend: 6000, ctr: 0.02, lead: 0.08, conv: 0.03, g: 0.0 },
      Display: { spend: 22000, ctr: 0.004, lead: 0.03, conv: 0.01, g: -0.01 },
      Affiliate: { spend: 14000, ctr: 0.02, lead: 0.07, conv: 0.04, g: 0.012 },
    };
    const cpm = { Search: 22, Social: 6, Email: 6, Display: 3.5, Affiliate: 9 };
    const rows = [];
    months().forEach((mo, i) => {
      for (const [c, f] of Object.entries(ch)) {
        const spend = f.spend * Math.pow(1 + f.g, i) * season[mo.m] * noise(0.08);
        const impressions = Math.round((spend / cpm[c]) * 1000 * noise(0.05));
        const clicks = Math.round(impressions * f.ctr * noise(0.08));
        rows.push({
          month: mo.key, quarter: `${mo.y}-Q${quarterOf(mo.m)}`, year: mo.y, mkt_channel: c,
          spend: Math.round(spend * 100) / 100, impressions, clicks,
          leads: Math.round(clicks * f.lead * noise(0.1)),
          conversions: Math.round(clicks * f.conv * noise(0.1)),
        });
      }
    });
    return rows;
  }

  // ------------------------------------------------------------------
  // Mock BigQuery: runs BigQuery-flavoured SQL in-browser via AlaSQL.
  // Fully qualified names `acme-bi.l4_mart.table` are rewritten to the
  // local table names before execution.
  // ------------------------------------------------------------------
  class MockBigQuery {
    constructor() {
      this.name = 'Mock BigQuery (in-browser AlaSQL)';
      const t0 = performance.now();
      this.data = { sales_daily: genSales(), customers_monthly: genCustomers(), marketing_monthly: genMarketing() };
      for (const [name, rows] of Object.entries(this.data)) {
        alasql(`DROP TABLE IF EXISTS ${name}`);
        alasql(`CREATE TABLE ${name}`);
        alasql.tables[name].data = rows;
      }
      this.loadMs = Math.round(performance.now() - t0);
    }
    getDictionary() { return DATA_DICTIONARY; }
    rowCount(table) { return (this.data[table] || []).length; }
    sample(table, n = 8) { return (this.data[table] || []).slice(-n); }
    toExecutable(sql) {
      return sql
        .replace(/`[\w-]+\.[\w-]+\.(\w+)`/g, '$1')
        .replace(/--[^\n]*/g, '');
    }
    async query(sql) {
      const t0 = performance.now();
      const exec = this.toExecutable(sql);
      if (/\b(insert|update|delete|drop|create|alter|merge|truncate)\b/i.test(exec)) {
        throw new Error('Only SELECT statements are allowed against the L4 mart.');
      }
      let rows;
      try {
        // AlaSQL re-evaluates IN (SELECT …) per row; BigQuery runs it once.
        // Resolve uncorrelated ranking subqueries up front to match.
        const resolved = exec.replace(/IN\s*\(\s*(SELECT[\s\S]*?LIMIT\s+\d+)\s*\)/gi, (_, inner) => {
          const vals = alasql(inner).map((r) => Object.values(r)[0]);
          return `IN (${vals.map((v) => (typeof v === 'number' ? v : `'${String(v).replace(/'/g, "''")}'`)).join(', ') || 'NULL'})`;
        });
        rows = alasql(resolved);
      } catch (e) {
        throw new Error('BigQuery error: ' + (e.message || e));
      }
      const tables = [...new Set([...sql.matchAll(/`[\w-]+\.[\w-]+\.(\w+)`/g)].map((m) => m[1]))];
      const scanned = tables.reduce((s, t) => s + this.rowCount(t), 0);
      const schema = rows.length ? Object.keys(rows[0]).map((k) => ({ name: k, type: typeof rows[0][k] === 'number' ? 'FLOAT64' : 'STRING' })) : [];
      return {
        rows,
        schema,
        bytesProcessed: scanned * 9 * 8,
        elapsedMs: Math.round(performance.now() - t0),
        jobId: 'job_' + Math.random().toString(36).slice(2, 10),
      };
    }
  }

  window.BI = window.BI || {};
  Object.assign(window.BI, { DATA_DICTIONARY, MockBigQuery, TODAY, PROJECT, DATASET });
})();
