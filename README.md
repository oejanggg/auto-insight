# Insight Studio — LLM-powered BI proof of concept

**▶ [Try the live demo](https://oejanggg.github.io/auto-insight/)**: runs in your browser with no setup, sign-up or API keys.

A conversational BI tool: a business user asks a question in plain language, an LLM reads the
BigQuery **data dictionary**, writes **SQL** against the **L4 mart**, the platform turns the result into
an **Apache ECharts** visualisation (recommended automatically, switchable by the user), and the LLM
writes an **insight** under the chart. Users can ask follow-up questions on any chart and arrange
charts on a drag-and-drop dashboard.

This version runs **fully offline**: the LLM and BigQuery are replaced with deterministic mocks that
share the same interfaces as the real services. You can swap in the real services later without
touching the UI.

## Business need

### The problem
- **Every new question waits for the BI team.** Business users can read existing dashboards, but a
  new cut of the data ("why did West drop last month?", "revenue by channel for Electronics only")
  turns into a request to a BI developer. That means a queue, hand-offs, and answers in days instead
  of minutes.
- **Dashboards show numbers, not meaning.** A chart tells you *what* happened. Someone still has to
  work out *why* it happened and *what to look at next*, and that analysis is rarely written down
  next to the chart.
- **Self-serve SQL is not realistic for most business users.** They don't know the warehouse schema,
  which table holds the governed numbers, or how a metric like churn rate or cost per lead is
  defined.
- **BI developers spend their time on repetitive requests** instead of on the data models and
  definitions that every report depends on.

### What the tool does about it
| Need | How Insight Studio answers it |
|---|---|
| Ask in business language, get an answer in seconds | The LLM turns the question into intent, finds the right data, writes the SQL and runs it |
| Trust the numbers | Queries only the curated **L4 mart** and uses the metric definitions in the **data dictionary** instead of inventing them. Every assumption the LLM makes is shown on the chart, and the SQL is one click away |
| Understand the numbers | An insight appears under every chart: the headline, what moved, the outliers, and for "why" questions a driver breakdown |
| Explore without starting over | Follow-up questions refine the same chart ("only Online", "by region", "last 6 months", "as table"), and any change can be undone |
| Present the answer the right way | A chart type is recommended from the shape of the data; the user can switch it, drag it on the dashboard and resize it |
| Keep governance with the BI team | BI creators maintain the semantic layer (descriptions, synonyms, metrics) that steers the LLM, and can edit the generated SQL |

### Who it's for
```mermaid
flowchart LR
    BU["👤 Business user<br/>asks questions, explores,<br/>builds a dashboard"]
    BC["🧑‍💼 BI creator<br/>curates the dictionary and metrics,<br/>reviews and edits SQL"]
    TD["🛠️ Tools developer<br/>runs the platform: prompts,<br/>adapters, guardrails, traces"]
    APP(("Insight Studio"))
    BU -- "questions & follow-ups" --> APP
    APP -- "charts + insights" --> BU
    BC -- "semantic layer" --> APP
    TD -- "LLM & BigQuery adapters" --> APP
```

### What success looks like (targets for a pilot)
- Time from question to answer drops from days to under a minute for questions the L4 mart can answer.
- Most ad-hoc questions are answered without a ticket to the BI team.
- Every number traces back to visible SQL and a dictionary definition.
- Query cost stays under a per-query bytes-billed cap.

### Scope of this PoC
**In scope:** the full question → SQL → chart → insight flow, follow-ups, driver analysis, chart
recommendation and switching, a drag-and-drop dashboard, and the three role views.
**Out of scope for now:** a live LLM and BigQuery (both are mocked), authentication, sharing
dashboards between users, and row-level security.

## How it works

### End-to-end flow
```mermaid
flowchart TD
    Q["💬 Business question<br/><i>Why did revenue in the West drop last month?</i>"]
    S1["1 · Capture business need<br/>measures, dimensions, filters, time range, intent"]
    S2["2 · Select data<br/>pick the L4 table and columns"]
    S3["3 · Text-to-SQL<br/>BigQuery Standard SQL"]
    S4["4 · Query BigQuery"]
    S5["5 · Recommend & render chart<br/>Apache ECharts"]
    S6["6 · Generate insight<br/>headline, bullets, next questions"]
    C["📌 Dashboard card<br/>chart + insight + SQL"]
    DD[("📖 Data dictionary<br/>+ semantic layer")]
    BQ[("🗄️ BigQuery<br/>L4 mart")]
    BC["🧑‍💼 BI creator"]

    Q --> S1 --> S2 --> S3 --> S4 --> S5 --> S6 --> C
    DD -. "tables, metrics, synonyms" .-> S2
    S4 <--> BQ
    S6 -. "why-questions: driver SQL" .-> BQ
    BC -. "curates" .-> DD

    classDef llm fill:#ede9fe,stroke:#6250d6,color:#1e1b4b
    classDef data fill:#dbeafe,stroke:#2a78d6,color:#0c2a52
    classDef plat fill:#dcfce7,stroke:#1baf7a,color:#0b3b2a
    classDef user fill:#fff7ed,stroke:#eb6834,color:#431407
    class S1,S2,S3,S6 llm
    class S4,DD,BQ data
    class S5,C plat
    class Q,BC user
```
<sub>🟣 LLM step · 🔵 data · 🟢 platform · 🟠 people</sub>

### After the answer: the exploration loop
```mermaid
flowchart LR
    C["📌 Dashboard card"] --> U{"What does the<br/>user do?"}
    U -- "switch chart type" --> R1["Re-render, same data"]
    U -- "refine: by region,<br/>only Online, last 6 months" --> R2["LLM updates the plan<br/>→ new SQL → re-query"]
    U -- "ask: why? highest?<br/>forecast?" --> R3["LLM answers from the data<br/>(extra SQL if needed)"]
    U -- "drag a field onto the card" --> R2
    U -- "drag / resize card" --> R4["Dashboard layout"]
    R1 --> C
    R2 --> C
    R3 --> C
```
Every change can be undone, and the SQL behind each answer stays visible.

### One question, step by step
```mermaid
sequenceDiagram
    autonumber
    actor User as Business user
    participant App as Insight Studio
    participant LLM
    participant Dict as Data dictionary
    participant BQ as BigQuery (L4)
    participant Viz as ECharts

    User->>App: "Why did revenue in the West drop last month?"
    App->>LLM: capture intent
    LLM-->>App: measure=revenue, filter region=West, period=Oct 2026, diagnose=true
    App->>Dict: read tables & definitions
    App->>LLM: select data (question + dictionary)
    LLM-->>App: table=sales_daily, assumptions
    App->>LLM: text-to-SQL
    LLM-->>App: SELECT order_month, SUM(revenue) … WHERE region='West'
    App->>BQ: run query
    BQ-->>App: 6 monthly rows
    App->>Viz: recommend + render (line chart)
    App->>BQ: driver queries by channel / category
    BQ-->>App: Partner −$74K, Electronics −$32K
    App->>LLM: write insight from rows + drivers
    LLM-->>App: headline + bullets + next questions
    App-->>User: chart + insight + SQL on a dashboard card

    User->>App: follow-up "only Partner"
    App->>LLM: refine plan
    LLM-->>App: new SQL (adds channel='Partner')
    App->>BQ: run query
    BQ-->>App: rows
    App-->>User: updated chart + insight (undo available)
```

### How the chart is chosen
```mermaid
flowchart TD
    R["Query result"] --> A{"Time axis or<br/>a dimension?"}
    A -- "neither" --> KPI["KPI number"]
    A -- "yes" --> M{"Two measures?"}
    M -- "yes, relationship question" --> SC["Scatter"]
    M -- "yes" --> SM["Small multiples<br/>(never a dual axis)"]
    M -- "no" --> TM{"Time axis?"}
    TM -- "time only" --> P{"≤ 4 periods?"}
    P -- "yes" --> BAR1["Bar"]
    P -- "no" --> LINE["Line"]
    TM -- "time + dimension" --> SER{"Composition question<br/>or > 8 series?"}
    SER -- "composition" --> SA["Stacked area"]
    SER -- "> 8 series" --> HM1["Heatmap"]
    SER -- "otherwise" --> ML["Multi-line"]
    TM -- "no time" --> D{"How many<br/>dimensions?"}
    D -- "one" --> C1{"Share question with<br/>≤ 6 parts?"}
    C1 -- "yes" --> DN["Donut"]
    C1 -- "ranking / long labels" --> HB["Horizontal bar"]
    C1 -- "otherwise" --> BAR2["Bar"]
    D -- "two" --> C2{"Composition, or<br/>> 25 cells?"}
    C2 -- "composition" --> STB["Stacked bar"]
    C2 -- "> 25 cells" --> HM2["Heatmap"]
    C2 -- "otherwise" --> GB["Grouped bar"]
```
The user can always switch to any other chart type that fits the data; ★ marks the recommendation.

### Architecture and swap points
```mermaid
flowchart LR
    subgraph Browser["Browser (this repo)"]
        UI["app.js<br/>UI, roles, dashboard"]
        PIPE["llm.js · runPipeline<br/>+ PROMPTS templates"]
        VIZ["viz.js<br/>recommend + ECharts"]
        MLLM["MockLLM"]
        MBQ["MockBigQuery<br/>(AlaSQL + generated L4 data)"]
    end
    subgraph Prod["Production (to build)"]
        API["Backend API"]
        RLLM["LLM provider"]
        RBQ[("BigQuery L4")]
    end
    UI --> PIPE --> VIZ
    PIPE --> MLLM
    PIPE --> MBQ
    MLLM -. "swap: same methods,<br/>send PROMPTS" .-> API
    MBQ -. "swap: same query(sql)" .-> API
    API --> RLLM
    API --> RBQ
```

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

## Pipeline reference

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

## License

MIT — see [LICENSE](LICENSE). Bundled libraries keep their own licenses (see `vendor/README.md`).
