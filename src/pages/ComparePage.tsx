import { useState } from 'react';
import { BarChart3, FileText, GitBranch } from 'lucide-react';
import { Badge, Callout, CodeBlock, PageHeader, SectionTitle } from '../components/ui';
import { useProgress } from '../store/progress';

type Sig = 'logs' | 'metrics' | 'traces';
type Fit = 'best' | 'good' | 'weak';
const SIG: Record<Sig, { label: string; color: string; icon: typeof FileText }> = {
  logs: { label: 'Logs', color: '#22d3ee', icon: FileText },
  metrics: { label: 'Metrics', color: '#f5b83d', icon: BarChart3 },
  traces: { label: 'Traces', color: '#a78bfa', icon: GitBranch },
};

const ROWS: { k: string; logs: string; metrics: string; traces: string }[] = [
  { k: 'What it is', logs: 'Timestamped records of discrete events, with text and fields', metrics: 'Numbers aggregated over time (counters, gauges, histograms)', traces: 'The causal tree of one request across services, with timing' },
  { k: 'Answers', logs: 'Why exactly did this happen? What did the code say?', metrics: 'Is something wrong? How much, since when, trending where?', traces: 'Where in the call chain is the time or the failure?' },
  { k: 'Granularity', logs: 'Per event', metrics: 'Per time window, per label set', traces: 'Per request, per operation (span)' },
  { k: 'Volume / cost driver', logs: 'Lines × size. Grows with traffic and verbosity', metrics: 'Number of active series (cardinality). Mostly flat with traffic', traces: 'Spans per request × traffic. Controlled with sampling' },
  { k: 'Typical retention', logs: '7–30 days hot, archive longer', metrics: 'Months to years (downsampled)', traces: '7–15 days (sampled)' },
  { k: 'High cardinality OK?', logs: 'Yes (user IDs, order IDs)', metrics: 'No: each label value is a new series', traces: 'Yes, as span attributes' },
  { k: 'Alerting', logs: 'Possible (log-based metrics), usually noisy', metrics: 'Primary use: thresholds, SLO burn rates', traces: 'Rare. Derive RED metrics from spans and alert on those' },
  { k: 'Query', logs: 'KQL / Lucene, LogQL, Logs Insights', metrics: 'PromQL, Datadog / CloudWatch metric math', traces: 'Search by tags / duration, TraceQL' },
  { k: 'Tools', logs: 'Elasticsearch/OpenSearch, Loki, Splunk, CloudWatch Logs', metrics: 'Prometheus, Mimir, Datadog, CloudWatch', traces: 'Jaeger, Tempo, Zipkin, Datadog APM, X-Ray' },
  { k: 'Blind spot', logs: 'Hard to see the big picture or follow a request across services without IDs', metrics: 'Cannot explain one request; averages hide outliers', traces: 'Sampling drops rare cases; uninstrumented hops are invisible' },
];

interface Issue {
  id: string;
  title: string;
  fit: Record<Sig, Fit>;
  why: Record<Sig, string>;
  example: { sig: Sig; lang: string; code: string };
}
const ISSUES: Issue[] = [
  { id: 'slow-chain', title: 'Which service makes checkout slow?', fit: { logs: 'weak', metrics: 'good', traces: 'best' },
    why: { logs: 'Each service logs its own duration. Joining them by time across 6 services is guesswork unless every line has a trace_id.', metrics: 'Per-service p95 panels show which services got slower, but not how the calls nest.', traces: 'The waterfall shows the payment span is 3.5 s of the 3.9 s request: the answer at a glance.' },
    example: { sig: 'traces', lang: 'text', code: '{ resource.service.name = "api-gateway" && name = "POST /api/v1/orders" && duration > 2s }\n→ critical path: order-service → payment-service (3.5 s self time)' } },
  { id: 'is-down', title: 'Is the service up and healthy right now?', fit: { logs: 'weak', metrics: 'best', traces: 'weak' },
    why: { logs: 'Silence in the logs could mean "no traffic", "down" or "log shipper broken".', metrics: 'up == 0, request rate dropping and error ratio rising: built for dashboards and alerts.', traces: 'No traces is ambiguous too, and sampling makes absence hard to interpret.' },
    example: { sig: 'metrics', lang: 'promql', code: 'up{job="order-service"} == 0\nsum(rate(http_requests_total{service="order-service",status=~"5.."}[5m])) / sum(rate(http_requests_total{service="order-service"}[5m]))' } },
  { id: 'exception', title: 'Why did this specific order fail with a 500?', fit: { logs: 'best', metrics: 'weak', traces: 'good' },
    why: { logs: 'The ERROR line has the exception message and stack trace: "OutOfStockException: SKU-2210 requested 3, available 1".', metrics: 'Metrics only show that the 5xx count went up by one.', traces: 'The trace shows which span failed (inventory reservation) and has an exception event, then links you to the logs.' },
    example: { sig: 'logs', lang: 'kql', code: 'trace_id:4bf92f3577b34da6a3ce929d0e0e4736 and level:ERROR' } },
  { id: 'trend', title: 'Has latency been creeping up over the last 3 months?', fit: { logs: 'weak', metrics: 'best', traces: 'weak' },
    why: { logs: 'Logs from 3 months ago are usually deleted, and computing percentiles from billions of lines is very expensive.', metrics: 'Downsampled histograms are kept for months: one query.', traces: 'Traces are kept for days and sampled, so they are unsuitable for long-term trends.' },
    example: { sig: 'metrics', lang: 'promql', code: 'histogram_quantile(0.95, sum by (le) (rate(http_request_duration_seconds_bucket{service="order-service"}[1d])))' } },
  { id: 'rare', title: 'A rare, intermittent error (0.01% of requests)', fit: { logs: 'best', metrics: 'good', traces: 'good' },
    why: { logs: 'Every occurrence is logged, so you can search the exact message and group by host, version or product.', metrics: 'A counter shows how often it happens, but rates this low look like noise on graphs.', traces: 'Head sampling at 10% keeps only 1 in 10; tail sampling with an error policy keeps them all.' },
    example: { sig: 'logs', lang: 'kql', code: 'level:ERROR and message:"Connection reset" | group by host, service.version' } },
  { id: 'leak', title: 'Memory leak / GC pressure in order-service', fit: { logs: 'good', metrics: 'best', traces: 'good' },
    why: { logs: 'GC logs show long pauses ("Pause Full … 2201 ms") but have no trace IDs.', metrics: 'Heap after GC climbing steadily and GC time/s rising: the classic leak shape.', traces: 'Victim spans show unexplained self time and GC pause events, which explains the user impact.' },
    example: { sig: 'metrics', lang: 'promql', code: 'jvm_memory_used_bytes{area="heap",service="order-service"} / jvm_memory_max_bytes{area="heap"}\nrate(jvm_gc_pause_seconds_sum[5m])' } },
  { id: 'one-user', title: 'One customer says "my checkout never completes"', fit: { logs: 'good', metrics: 'weak', traces: 'best' },
    why: { logs: 'Search by customer ID across services, if every service logs it.', metrics: 'customer_id can never be a metric label (cardinality), so metrics cannot see one user.', traces: 'Search traces by the enduser.id attribute and see that customer’s exact requests end to end.' },
    example: { sig: 'traces', lang: 'text', code: '{ span.enduser.id = "customer-58213" && resource.service.name = "order-service" }' } },
  { id: 'capacity', title: 'Do we need more pods before the Black Friday sale?', fit: { logs: 'weak', metrics: 'best', traces: 'weak' },
    why: { logs: 'Logs are not a good source for utilisation trends.', metrics: 'CPU, memory and threads vs request rate over weeks give you the scaling curve.', traces: 'Traces help find which endpoint is expensive, but not capacity totals.' },
    example: { sig: 'metrics', lang: 'promql', code: 'max_over_time(sum(rate(http_requests_total[5m]))[7d:1h])\navg(process_cpu_usage{service="order-service"})' } },
  { id: 'audit', title: 'Who changed the price of SKU-2210?', fit: { logs: 'best', metrics: 'weak', traces: 'weak' },
    why: { logs: 'An audit log (structured, retained for years, immutable) is the right record.', metrics: 'Metrics do not record who did what.', traces: 'Traces are sampled and short-lived: never use them as an audit trail.' },
    example: { sig: 'logs', lang: 'kql', code: 'event.action:"price.updated" and product.sku:"SKU-2210"' } },
  { id: 'deps', title: 'What does order-service actually depend on?', fit: { logs: 'weak', metrics: 'good', traces: 'best' },
    why: { logs: 'Outbound call logs could be pieced together, with effort.', metrics: 'Client metrics labelled by target show some dependencies, if they were instrumented.', traces: 'Parent/child spans give the service map automatically, including databases and third parties.' },
    example: { sig: 'traces', lang: 'text', code: 'service map: order-service → payment-service → api.payments.example\n             order-service → inventory-service, orders-db, kafka' } },
];

const FIT_STYLE: Record<Fit, { tone: 'ok' | 'warn' | 'default'; label: string }> = {
  best: { tone: 'ok', label: 'Best fit' },
  good: { tone: 'warn', label: 'Helpful' },
  weak: { tone: 'default', label: 'Weak' },
};

export default function ComparePage() {
  const { markExperiment } = useProgress();
  const [issue, setIssue] = useState(ISSUES[0].id);
  const [hl, setHl] = useState<Sig | null>(null);
  const it = ISSUES.find((x) => x.id === issue)!;
  return (
    <div>
      <PageHeader eyebrow="Interactive" title="Logs vs Metrics vs Traces" desc="Each signal answers different questions. Pick a problem and see which signal finds it fastest, and why the others struggle." />

      <SectionTitle sub="Choose an issue">Which signal should I reach for?</SectionTitle>
      <div className="flex flex-wrap gap-1.5">
        {ISSUES.map((x) => (
          <button key={x.id} className={`btn btn-sm ${issue === x.id ? 'btn-active' : ''}`} onClick={() => { setIssue(x.id); markExperiment('signal-compare'); }}>{x.title}</button>
        ))}
      </div>
      <div className="mt-3 grid gap-3 md:grid-cols-3">
        {(Object.keys(SIG) as Sig[]).map((s) => {
          const f = it.fit[s];
          const I = SIG[s].icon;
          return (
            <div key={s} className={`card p-4 transition-all ${f === 'best' ? 'ring-2 ring-ok/50' : f === 'weak' ? 'opacity-70' : ''}`}>
              <div className="flex items-center justify-between">
                <span className="flex items-center gap-2 font-semibold" style={{ color: SIG[s].color }}><I size={16} /> {SIG[s].label}</span>
                <Badge tone={FIT_STYLE[f].tone}>{FIT_STYLE[f].label}</Badge>
              </div>
              <p className="mt-2 text-[13px] text-muted">{it.why[s]}</p>
            </div>
          );
        })}
      </div>
      <div className="mt-3">
        <CodeBlock lang={it.example.lang} title={`what you would run (${SIG[it.example.sig].label})`} code={it.example.code} />
      </div>

      <SectionTitle sub="Hover a column to highlight it">Side-by-side comparison</SectionTitle>
      <div className="card overflow-x-auto">
        <table className="lab-table">
          <thead>
            <tr>
              <th className="w-40"></th>
              {(Object.keys(SIG) as Sig[]).map((s) => (
                <th key={s} onMouseEnter={() => setHl(s)} onMouseLeave={() => setHl(null)} style={{ color: SIG[s].color }}>{SIG[s].label}</th>
              ))}
            </tr>
          </thead>
          <tbody>
            {ROWS.map((r) => (
              <tr key={r.k}>
                <td className="font-medium">{r.k}</td>
                {(Object.keys(SIG) as Sig[]).map((s) => (
                  <td key={s} onMouseEnter={() => setHl(s)} onMouseLeave={() => setHl(null)} className={`text-[12.5px] ${hl === s ? 'bg-accent/5 text-ink' : 'text-muted'}`}>{r[s]}</td>
                ))}
              </tr>
            ))}
          </tbody>
        </table>
      </div>

      <div className="mt-4">
        <Callout kind="tip" title="They work best together">
          Metrics tell you <b>that</b> something is wrong, traces tell you <b>where</b>, and logs tell you <b>why</b>. Shared identifiers (trace_id in logs, exemplars on metrics, the same service.name everywhere) let you move between them in seconds. Try it in module 22 or the Playground.
        </Callout>
      </div>
    </div>
  );
}
