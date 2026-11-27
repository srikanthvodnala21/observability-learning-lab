# Observability Learning Lab

An interactive learning platform that teaches **Logs, Metrics, Distributed Tracing, OpenTelemetry, and modern observability practices** through animated visualizations, simulations, practical examples, and production-style troubleshooting scenarios.

Everything runs in the browser. There is **no backend, no database, no cloud credentials and no paid API**. All telemetry is **simulated** and labelled as such throughout the site.

![Dashboard](docs/screenshots/dashboard.png)

## The example system

Every lesson, lab and incident uses the same **fictional e-commerce application**:

```
Customer (web shop / mobile app)
   └─► API Gateway
         ├─► Authentication Service
         └─► Order Service ──► Cache (Redis)
               ├─► Payment Service ──► external Payment Processor
               ├─► Inventory Service
               ├─► Orders Database (PostgreSQL)
               └─► Message Queue (Kafka) ──► Notification Service
```

Scenarios you can reproduce and investigate include:

- a customer placing an order
- a slow payment
- inventory being unavailable
- a slow database query
- high API latency
- a message queue backlog
- HTTP 500 errors

All service names, customer IDs, order IDs, SKUs, hosts (`*.example`) and log lines are invented for teaching.

## What's inside

| Area | Content |
| --- | --- |
| **Logs (modules 1–4)** | What logs are, log levels, access vs application vs audit logs, sync vs async logging. Structured logging, correlation and request IDs. A log pipeline simulator (Fluent Bit, Fluentd, Logstash, Vector, OTel Collector) with buffering, retries and outages. A Kibana-style log explorer with KQL search, an Elasticsearch DSL view and an inverted-index demo. Backends covered: Elasticsearch, OpenSearch, Loki and CloudWatch Logs. |
| **Metrics (5–9)** | Counter, gauge, histogram and summary generators, and cardinality. A live server dashboard (CPU, JVM heap, GC, threads, DB pool). A Prometheus scrape simulator and a **working PromQL playground** (a subset evaluator). Grafana, Datadog and CloudWatch. An alert lifecycle simulator, SLI/SLO/SLA, an error-budget calculator, and RED, USE and the Golden Signals. |
| **Distributed tracing (10–21)** | A request-journey animation. Trace and span IDs, using the W3C example (`4bf92f35…`). A **14-step "how tracing works" animation**. A `traceparent`, `tracestate` and baggage decoder, with sync, async (Kafka/RabbitMQ) and gRPC propagation. A propagation-failure simulator. Span kinds, attributes, events, status, exceptions, links and resources. Waterfalls with self time, critical path, parallel and sequential calls, retries and fan-out/fan-in. **8 troubleshooting scenarios**. OpenTelemetry SDK, Collector and OTLP over HTTP and gRPC. A Java/Spring Boot walkthrough covering the agent, manual spans and async context. **Head, probability, parent-based and tail sampling over 1,000 simulated requests**. Missing spans and broken context. A comparison of Jaeger, Zipkin, Tempo, Datadog APM and Elastic APM. |
| **Correlation (22–24)** | A metric → trace → logs investigation, a live service map with failure injection, and an **incident lab with 10 incidents** whose root cause stays hidden until you diagnose it. |
| **Everywhere** | A quiz after every module, a Logs vs Metrics vs Traces comparison, a code and config library, a glossary with tooltips, global search (⌘K or /), bookmarks, progress tracking, and dark and light themes. |

### Observability Playground: one request, three signals

![Playground](docs/screenshots/playground.png)

Press **Place an order** to send one request through Customer → API Gateway → Order Service → Payment / Inventory → Database. You can then open that request's **trace**, its **log lines** (filtered by the same `trace_id`) and the **metric point** it was counted in. Turn on a fault first to see how it shows up in each signal. The available faults are:

- slow DB query
- payment timeouts
- payment processor outage
- high API latency
- HTTP 500s
- CPU saturation
- GC pressure
- connection-pool exhaustion
- queue backlog
- lost trace context
- log shipper outage

![Trace explorer](docs/screenshots/trace-explorer.png)

### How the simulation stays consistent

`src/sim/engine.ts` contains one `TelemetryEngine`. Each simulated request produces **spans**. The **logs** (which carry the same `trace_id`, `span_id` and `request_id`) and the Prometheus-style **metrics** (counters, gauges, histograms) are derived from those same events. So the request rate on a chart, the log lines in the explorer and the traces in the waterfall describe the same requests. PromQL queries run against the engine's metric series using a real (subset) parser and evaluator in `src/sim/promql.ts`.

![How tracing works](docs/screenshots/how-tracing-works.png)

## Tech stack

React 18, TypeScript, Vite, Tailwind CSS v4, Framer Motion, React Flow (`@xyflow/react`), Recharts and Lucide icons. The site uses `HashRouter`, so it can be hosted as static files.

## Run locally

Requirements: Node.js 20+ (22 recommended).

```bash
npm install
npm run dev          # http://localhost:5173
```

Other scripts:

```bash
npm run typecheck    # TypeScript, no emit
npm run test:sim     # sanity checks for the engine, trace integrity, PromQL and log queries
npm run build        # typecheck + production build into dist/
npm run preview      # serve dist/ locally
```

## Deploy to GitHub Pages

The repository includes `.github/workflows/deploy.yml`.

1. Create a GitHub repository (for example `observability-learning-lab`) and push this project to it.
2. In the repository, go to **Settings → Pages → Build and deployment → Source** and choose **GitHub Actions**.
3. Push to `main`, or run the workflow manually. The workflow:
   - runs `npm ci` and `npm run build` with `BASE_PATH=/<repository-name>/`;
   - copies `index.html` to `404.html` and adds `.nojekyll`;
   - uploads `dist/` and deploys it with `actions/deploy-pages`.
4. The site is served at `https://<your-user>.github.io/<repository-name>/`.

Notes:

- Routing uses `HashRouter` (for example `/#/modules/sampling`), so deep links and refreshes work on GitHub Pages without server rewrites.
- `vite.config.ts` reads `BASE_PATH`. Without it, the build uses relative asset paths (`./`), so `dist/` also works from any static host or sub-folder.
- For a user or organisation site (`<your-user>.github.io`), set `BASE_PATH: /` in the workflow.

## Project structure

```
src/
  sim/            simulation engine, PRNG, trace utilities, PromQL + KQL engines
  modules/        one file per learning module (lazy-loaded)
  pages/          dashboard, learning path, playground, compare, code library, glossary…
  components/     UI kit, trace waterfall & explorer, log views, charts, diagrams
  animation/      timeline (play/pause/step/speed) and loop hooks
  data/           module catalogue, quizzes, glossary, code examples, incidents
  store/          progress (localStorage)
scripts/verify-sim.ts   engine sanity tests
docs/screenshots/       screenshots taken from this app
```

## Progress and privacy

Your progress, quiz scores, bookmarks, solved incidents and theme are stored in your browser's `localStorage` under `observability-learning-lab-progress-v1`. Nothing is sent anywhere. "Reset progress" on the dashboard clears it.

## License

[MIT](LICENSE)

## Disclaimer

All logs, metrics, traces, services, customers, orders and IDs are simulated for teaching. They are not taken from any real system. Product names (Prometheus, Grafana, Jaeger, Zipkin, Tempo, Datadog, AppDynamics, Elastic, OpenSearch, Loki, CloudWatch, OpenTelemetry and others) are trademarks of their respective owners. They are used only to describe how those tools work. The PromQL and KQL engines implement documented subsets, and they report unsupported syntax as unsupported rather than returning misleading results.
