# Insight Studio — LLM-powered BI proof of concept

A conversational BI tool: a business user asks a question in plain language, an LLM reads the
BigQuery **data dictionary**, writes **SQL** against the **L4 mart**, the platform turns the result into
an **Apache ECharts** visualisation (recommended automatically, switchable by the user), and the LLM
writes an **insight** under the chart. Users can ask follow-up questions on any chart and arrange
charts on a drag-and-drop dashboard.

This version runs **fully offline**: the LLM and BigQuery are replaced with deterministic mocks that
share the same interfaces as the real services. You can swap in the real services later without
touching the UI.

## Run it

```bash
python3 -m http.server 8765
```

Then open http://localhost:8765. Opening `index.html` straight from disk also works. All libraries
are in `vendor/`, so no network access is needed.

## Users and what they can do

| Role | Can do |
|---|---|
| **Business user** | Ask questions; switch the chart type (★ marks the recommended one); drag cards to rearrange them; resize cards (S/M/L); ask follow-ups ("why?", "by channel", "only Online", "top 3", "as table", "forecast next month"); drag a field from the sidebar onto a chart; undo; read the SQL (read-only) |
| **BI creator** | Everything above, plus: edit table descriptions and column **synonyms** (the semantic layer the LLM reads), edit and re-run a chart's SQL, rename charts and the dashboard, view the driver-analysis SQL |
| **Tools developer** | Everything above, plus: the **pipeline trace** (`{ }` on a card, or click a finished step in the stepper), which shows the exact system and user prompt for each LLM step, the JSON output and the timing; a mock latency slider; adapter info |

## Pipeline

```
question
  │ 1. captureIntent   LLM   → measures, dimensions, filters, time grain/range, ranking, intent type
  │ 2. selectData      LLM   → reads the data dictionary, scores the tables, maps terms to columns, records assumptions
  │ 3. text2sql        LLM   → BigQuery Standard SQL (fully qualified L4 table names, metric expressions verbatim)
  │ 4. query           BQ    → rows (+ bytes processed, job id)
  │ 5. recommendViz    rules → chart type from the result shape, with the alternatives the user can switch to
  │ 6. insight         LLM   → headline, 2–4 bullets, suggested follow-ups
  ▼    (for "why…" questions it also runs a driver breakdown across every dimension, which means extra SQL)
dashboard card ──► follow-up: chart change | query refinement (new plan + SQL) | answer from the data
```

### Chart recommendation rules (`js/viz.js`)
- One value → **KPI**
- Time only → **line** (a **bar** when there are 4 periods or fewer)
- Time + a dimension → **multi-line** (**stacked area** for composition; a **heatmap** for more than 8 series)
- One dimension → **bar** (a **horizontal bar** for rankings or long labels; a **donut** for share questions with 6 parts or fewer)
- Two dimensions → **grouped bar** (**stacked** for composition; a **heatmap** for more than 25 cells)
- Two measures → **scatter** (a relationship question) or **small multiples**. Dual axes are never used.
- If the user explicitly asks for a chart type ("as pie"), that wins whenever it fits the data shape.
- Colour follows the entity, in dictionary order, so "West" keeps its colour on every chart.

## Files

| File | What it does |
|---|---|
| `index.html`, `styles.css` | App shell; light and dark themes; responsive layout |
| `js/data.js` | **Data dictionary** (3 L4 tables, measures, metrics, synonyms, values), the seeded data generator, and `MockBigQuery` |
| `js/llm.js` | `MockLLM` (one method per LLM step), the `PROMPTS` templates, the insight engine, driver analysis, follow-up handling, and `runPipeline` |
| `js/viz.js` | Chart recommendation, allowed chart types per shape, and the ECharts and HTML renderers |
| `js/app.js` | UI: roles, composer, stepper, cards, drag and drop (Sortable for cards, native drag for fields), dev drawer, persistence to localStorage |
| `vendor/` | ECharts 5.5.0, AlaSQL 4.4.0, SortableJS 1.15.2, committed so the demo runs offline (see `vendor/README.md` for licenses) |

## Mock data (L4 mart `acme-bi.l4_mart`)
- `sales_daily`: Dec 2024 to 29 Nov 2026, daily × 5 regions × 5 categories × 3 channels (about 55k rows). Measures: revenue, orders, units, gross_margin. Metrics: AOV, margin %.
- `customers_monthly`: segment × region. Measures: active (an end-of-month snapshot, so it isn't summed across months), new, churned, NPS. Metric: churn rate.
- `marketing_monthly`: marketing channel. Measures: spend, impressions, clicks, leads, conversions. Metrics: CPL, CPA, CTR, conversion rate.

Stories planted in the data for demos:
- West Partner revenue collapses from Oct 2026, mostly in Electronics. Try "Why did revenue in the West drop last month?"
- Online and Beauty grow fastest.
- Strong Nov/Dec seasonality.
- Email has the cheapest cost per lead and Display the most expensive.
- West Consumer churn spikes in Oct 2026.

## Moving to real services

1. **LLM:** write a `RealLLM` class with the same methods as `MockLLM`
   (`captureIntent`, `selectData`, `text2sql`, `recommendViz`, `insight`, `followUp`). Each one sends
   `BI.PROMPTS.<step>(...)` to the model and JSON-parses the reply. Keep `recommendViz` rule-based,
   or ask the LLM and fall back to the rules if it fails.
2. **BigQuery:** write an adapter with `async query(sql) → { rows, schema, bytesProcessed, elapsedMs, jobId }`.
   Call it from a small backend (service account; never from the browser). Load the dictionary from
   `INFORMATION_SCHEMA.COLUMN_FIELD_PATHS` plus column descriptions, then merge in the creator's
   synonyms and metrics.
3. **Guardrails to keep:** SELECT-only (the mock already rejects DML/DDL), restrict queries to L4
   datasets, a `maximum_bytes_billed` cap, a dry run before execution, and validation of generated
   column names against the dictionary.
4. **Persistence:** dashboards and the semantic layer currently live in localStorage and memory.
   Move them to a database for sharing and versioning.
