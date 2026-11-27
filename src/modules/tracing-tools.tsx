import { useState } from 'react';
import { Check, Minus, X } from 'lucide-react';
import { Callout, CodeBlock, SectionTitle, Badge } from '../components/ui';
import { useProgress } from '../store/progress';

type Lvl = 2 | 1 | 0;
interface Tool {
  id: string;
  name: string;
  kind: 'Open source' | 'SaaS / commercial' | 'Standard';
  color: string;
  what: string;
  strengths: string[];
  watch: string[];
  scores: Record<string, Lvl>;
}

const CRITERIA: { id: string; label: string }[] = [
  { id: 'otel', label: 'Accepts OpenTelemetry / OTLP natively' },
  { id: 'selfhost', label: 'Self-hostable' },
  { id: 'cheap', label: 'Low storage cost at scale' },
  { id: 'search', label: 'Rich trace search / query language' },
  { id: 'apm', label: 'Full APM (metrics, profiling, code-level)' },
  { id: 'correl', label: 'Built-in logs/metrics correlation' },
  { id: 'tail', label: 'Tail sampling / retention controls' },
  { id: 'map', label: 'Service map' },
];

const TOOLS: Tool[] = [
  { id: 'jaeger', name: 'Jaeger', kind: 'Open source', color: '#38bdf8', what: 'CNCF tracing backend and UI (originally from Uber). v2 is built on the OpenTelemetry Collector.', strengths: ['Mature UI: search, waterfall, compare, dependency graph', 'Elasticsearch/OpenSearch, Cassandra or Badger storage', 'Easy to run locally (all-in-one)'], watch: ['Storage cost and operation of Elasticsearch/Cassandra at scale', 'Tracing only: no metrics or logs'], scores: { otel: 2, selfhost: 2, cheap: 1, search: 1, apm: 0, correl: 0, tail: 1, map: 2 } },
  { id: 'zipkin', name: 'Zipkin', kind: 'Open source', color: '#fb923c', what: 'The original open-source tracer (Twitter, from the Dapper paper). Simple and lightweight; introduced B3 propagation.', strengths: ['Very simple to run', 'Wide legacy support (Spring Cloud Sleuth)'], watch: ['Smaller ecosystem today', 'Basic search, limited scale features'], scores: { otel: 1, selfhost: 2, cheap: 1, search: 0, apm: 0, correl: 0, tail: 0, map: 1 } },
  { id: 'tempo', name: 'Grafana Tempo', kind: 'Open source', color: '#f5b83d', what: 'High-scale trace store on object storage (S3/GCS/Azure), queried from Grafana with TraceQL.', strengths: ['Very cheap: no indexes, Parquet blocks on object storage', 'TraceQL: { span.order.item.sku = "SKU-2210" && duration > 2s }', 'Grafana links: exemplars → traces → Loki logs → metrics'], watch: ['Needs Grafana for UI', 'Search depends on columnar scans; tune for big tenants'], scores: { otel: 2, selfhost: 2, cheap: 2, search: 2, apm: 0, correl: 2, tail: 1, map: 1 } },
  { id: 'datadog', name: 'Datadog APM', kind: 'SaaS / commercial', color: '#8b5cf6', what: 'Commercial SaaS: traces, metrics, logs, profiling, RUM in one product. dd-trace libraries or OTLP via the Agent.', strengths: ['Everything correlated out of the box', 'Ingestion vs retention controls (retention filters)', 'Continuous profiler, error tracking, watchdog anomalies'], watch: ['Cost: per-host APM + ingested/indexed spans + custom metrics', 'Vendor lock-in if you use dd-trace-only features'], scores: { otel: 1, selfhost: 0, cheap: 0, search: 2, apm: 2, correl: 2, tail: 2, map: 2 } },
  { id: 'appd', name: 'AppDynamics', kind: 'SaaS / commercial', color: '#2fbf71', what: 'Enterprise APM (Cisco/Splunk) built around business transactions, baselines and code-level diagnostics.', strengths: ['Business transactions: "Place Order", "Checkout" with health baselines', 'Deep JVM / .NET snapshots', 'Strong in enterprise, on-prem options'], watch: ['Proprietary agents (OTel support is growing)', 'Licensing cost, heavier agents'], scores: { otel: 1, selfhost: 1, cheap: 0, search: 1, apm: 2, correl: 1, tail: 1, map: 2 } },
  { id: 'elastic', name: 'Elastic APM', kind: 'Open source', color: '#f472b6', what: 'APM inside the Elastic Stack: traces stored in Elasticsearch, viewed in Kibana next to logs.', strengths: ['Same cluster as your logs: easy trace ↔ log correlation', 'Accepts OTLP; also Elastic agents', 'Powerful search on any field'], watch: ['Elasticsearch storage cost for high span volumes', 'Some features need a paid tier'], scores: { otel: 2, selfhost: 2, cheap: 1, search: 2, apm: 1, correl: 2, tail: 1, map: 2 } },
  { id: 'otel', name: 'OpenTelemetry', kind: 'Standard', color: '#22d3ee', what: 'Not a backend: the standard for creating and shipping telemetry (APIs, SDKs, agents, OTLP, Collector). Feeds all of the above.', strengths: ['Instrument once, send anywhere', 'Collector: tail sampling, redaction, fan-out', 'Huge community, semantic conventions'], watch: ['You still need a backend', 'Some signals and languages are still maturing'], scores: { otel: 2, selfhost: 2, cheap: 2, search: 0, apm: 0, correl: 1, tail: 2, map: 0 } },
];

const ICON = { 2: <Check size={14} className="text-ok" />, 1: <Minus size={14} className="text-warn" />, 0: <X size={14} className="text-faint" /> };

export default function TracingTools() {
  const { markExperiment } = useProgress();
  const [need, setNeed] = useState<string[]>([]);
  const [sel, setSel] = useState('tempo');
  const score = (t: Tool) => need.reduce((a, c) => a + t.scores[c], 0);
  const ranked = [...TOOLS].sort((a, b) => score(b) - score(a));
  const t = TOOLS.find((x) => x.id === sel)!;
  return (
    <div>
      <SectionTitle sub="Tick what matters to you; the matrix ranks the tools. Click a tool for details.">Lab: tool comparison matrix</SectionTitle>
      <div className="card overflow-x-auto">
        <table className="lab-table">
          <thead>
            <tr>
              <th>Criterion (click to require)</th>
              {ranked.map((x) => (
                <th key={x.id} className={`cursor-pointer ${sel === x.id ? 'text-accent' : ''}`} onClick={() => { setSel(x.id); markExperiment('tool-matrix'); }}>
                  <span className="inline-block h-2 w-2 rounded-full mr-1" style={{ background: x.color }} />{x.name}
                </th>
              ))}
            </tr>
          </thead>
          <tbody>
            {CRITERIA.map((c) => (
              <tr key={c.id} className={need.includes(c.id) ? 'bg-accent/5' : ''}>
                <td>
                  <label className="flex items-center gap-2 cursor-pointer">
                    <input type="checkbox" checked={need.includes(c.id)} onChange={(e) => { setNeed(e.target.checked ? [...need, c.id] : need.filter((x) => x !== c.id)); markExperiment('tool-matrix'); }} />
                    {c.label}
                  </label>
                </td>
                {ranked.map((x) => <td key={x.id}>{ICON[x.scores[c.id]]}</td>)}
              </tr>
            ))}
            {need.length > 0 && (
              <tr>
                <td className="font-semibold">Fit score</td>
                {ranked.map((x, i) => <td key={x.id} className={`mono font-bold ${i === 0 ? 'text-ok' : ''}`}>{score(x)}/{need.length * 2}</td>)}
              </tr>
            )}
          </tbody>
        </table>
      </div>
      <p className="mt-1 text-[11.5px] text-faint">✓ strong · – partial or with extra setup · ✕ not its focus. A simplified teaching summary; check current vendor docs before deciding.</p>

      <div className="card mt-3 p-4">
        <div className="flex items-center gap-2">
          <span className="text-lg font-bold" style={{ color: t.color }}>{t.name}</span>
          <Badge>{t.kind}</Badge>
        </div>
        <p className="mt-1 text-[13px] text-muted">{t.what}</p>
        <div className="mt-2 grid gap-3 md:grid-cols-2 text-[12.5px]">
          <div><div className="label mb-1">Strengths</div><ul className="list-disc pl-4 space-y-0.5">{t.strengths.map((s) => <li key={s}>{s}</li>)}</ul></div>
          <div><div className="label mb-1">Watch out for</div><ul className="list-disc pl-4 space-y-0.5 text-muted">{t.watch.map((s) => <li key={s}>{s}</li>)}</ul></div>
        </div>
      </div>

      <SectionTitle>Where each tool sits</SectionTitle>
      <div className="card p-4 overflow-x-auto">
        <div className="grid min-w-[640px] grid-cols-4 gap-3 text-[12.5px]">
          {[
            ['Instrument', ['OTel SDK / Java agent', 'dd-trace', 'AppDynamics agent', 'Elastic APM agent']],
            ['Collect & process', ['OTel Collector', 'Datadog Agent', 'Grafana Alloy', 'Jaeger collector']],
            ['Store', ['Tempo (object storage)', 'Jaeger (ES / Cassandra)', 'Elasticsearch', 'Vendor SaaS']],
            ['Query & visualise', ['Grafana (TraceQL)', 'Jaeger UI', 'Kibana', 'Datadog / AppD UI']],
          ].map(([h, items]) => (
            <div key={h as string}>
              <div className="label mb-1">{h as string}</div>
              {(items as string[]).map((i) => <div key={i} className="mb-1 rounded-lg border border-line bg-panel2 px-2 py-1.5">{i}</div>)}
            </div>
          ))}
        </div>
      </div>

      <SectionTitle>Querying traces</SectionTitle>
      <div className="grid gap-3 lg:grid-cols-2">
        <CodeBlock lang="text" title="TraceQL (Grafana Tempo)" code={`{ resource.service.name = "payment-service" && duration > 2s }

{ span.http.response.status_code >= 500 } | count() > 2

{ .order.item.sku = "SKU-2210" } >> { resource.service.name = "orders-db" && duration > 200ms }`} />
        <CodeBlock lang="text" title="Datadog APM search / Jaeger tags" code={`service:payment-service @duration:>2s env:prod
service:order-service status:error @http.route:/api/v1/orders

# Jaeger UI search
Service: order-service   Tags: error=true order.item.sku=SKU-2210   Min Duration: 2s`} />
      </div>
      <div className="mt-3">
        <Callout kind="tip" title="A pragmatic default">
          Instrument with OpenTelemetry and run an OTel Collector. Then pick the backend by budget and team: Tempo + Grafana (cheap and open), Jaeger (simple and classic), Elastic (if you already run ELK), or a SaaS (Datadog, AppDynamics) if you want everything managed and correlated. Because of OTel, you can change your mind later.
        </Callout>
      </div>
    </div>
  );
}
