import { useMemo, useState } from 'react';
import { CircleAlert, Play, Ban } from 'lucide-react';
import { Badge, Callout, CodeBlock, ConceptGrid, SectionTitle, SimNote } from '../components/ui';
import { PALETTE, TimeChart } from '../components/metrics/TimeChart';
import { CodeRef } from '../components/CodeExampleView';
import { DEFAULT_CONFIG, simulateTimeline } from '../sim/engine';
import { AGGREGATIONS, Evaluator, FUNCTIONS, PromQLError, explain, parse, steps } from '../sim/promql';
import type { Labels } from '../sim/types';
import { useProgress } from '../store/progress';

const DATASETS = {
  healthy: { label: 'Healthy service (30 min)', desc: '20 req/s, ~0.5% errors, fast payment processor.', cfg: () => DEFAULT_CONFIG },
  payment: { label: 'Payment processor slowdown at 10:15', desc: 'After 15 minutes the external payment processor slows to ~2.6 s.', cfg: (t: number) => ({ ...DEFAULT_CONFIG, paymentMs: t > 900 ? 2600 : 180 }) },
  errors: { label: 'Bad deploy at 10:15 (500s)', desc: 'order-service starts throwing exceptions for 10% of orders.', cfg: (t: number) => ({ ...DEFAULT_CONFIG, errorPct: t > 900 ? 10 : 0.5 }) },
  traffic: { label: 'Traffic spike + pool exhaustion', desc: 'Traffic doubles at 10:15 with a 10-connection DB pool.', cfg: (t: number) => ({ ...DEFAULT_CONFIG, rps: t > 900 ? 40 : 20, dbMs: t > 900 ? 300 : 25, dbPoolSize: 10 }) },
} as const;
type DsKey = keyof typeof DATASETS;

const EXAMPLES: { q: string; level: 'Beginner' | 'Intermediate' | 'Advanced'; note: string }[] = [
  { q: 'up', level: 'Beginner', note: 'Is every target being scraped?' },
  { q: 'http_requests_total{service="order-service"}', level: 'Beginner', note: 'Raw counters with a label filter' },
  { q: 'rate(http_requests_total[5m])', level: 'Beginner', note: 'Per-series request rate' },
  { q: 'sum(rate(http_requests_total[5m]))', level: 'Beginner', note: 'Total request rate' },
  { q: 'rate(http_requests_total{status="500"}[5m])', level: 'Intermediate', note: '500s per second' },
  { q: 'sum by (service) (rate(http_requests_total[5m]))', level: 'Intermediate', note: 'Rate per service' },
  { q: 'sum by (status) (rate(http_requests_total{service="api-gateway"}[1m]))', level: 'Intermediate', note: 'Gateway rate by status code' },
  { q: '100 * sum(rate(http_requests_total{service="api-gateway",status=~"5.."}[5m])) / sum(rate(http_requests_total{service="api-gateway"}[5m]))', level: 'Intermediate', note: 'Error ratio %' },
  { q: 'histogram_quantile(0.95, sum by (le) (rate(http_request_duration_seconds_bucket[5m])))', level: 'Advanced', note: 'p95 latency across all services' },
  { q: 'histogram_quantile(0.95, sum by (service, le) (rate(http_request_duration_seconds_bucket[5m])))', level: 'Advanced', note: 'p95 per service' },
  { q: 'increase(payment_client_retries_total[5m])', level: 'Intermediate', note: 'Retries in the last 5 min' },
  { q: 'topk(2, sum by (instance) (rate(http_requests_total[5m])))', level: 'Advanced', note: 'Busiest instances' },
  { q: 'max_over_time(hikaricp_connections_pending[5m])', level: 'Advanced', note: 'Worst pool wait in window' },
  { q: '100 * jvm_memory_used_bytes / jvm_memory_max_bytes > 70', level: 'Advanced', note: 'Comparison as a filter' },
  { q: 'irate(http_requests_total{service="api-gateway",status="200"}[2m])', level: 'Intermediate', note: 'Instant rate from last 2 samples' },
  { q: 'rate(http_requests_total[5m] offset 1h)', level: 'Advanced', note: 'Unsupported syntax demo' },
];

const labelStr = (l: Labels) => {
  const e = Object.entries(l).filter(([k]) => k !== '__name__');
  const name = l.__name__ ?? '';
  return `${name}{${e.map(([k, v]) => `${k}="${v}"`).join(', ')}}`;
};

function Playground() {
  const { markExperiment } = useProgress();
  const [ds, setDs] = useState<DsKey>('payment');
  const [input, setInput] = useState('histogram_quantile(0.95, sum by (service, le) (rate(http_request_duration_seconds_bucket[5m])))');
  const [query, setQuery] = useState(input);
  const [rangeMin, setRangeMin] = useState(30);
  const data = useMemo(() => {
    const tl = simulateTimeline({ seed: 808, durationSec: 1800, scrapeSec: 15, config: DATASETS[ds].cfg, maxSimRps: 2 });
    return { ev: new Evaluator(tl.engine.metrics.all()), end: tl.end };
  }, [ds]);

  const result = useMemo(() => {
    try {
      const ast = parse(query);
      const end = data.end;
      const start = end - rangeMin * 60000 + 60000;
      const step = rangeMin <= 10 ? 15000 : 30000;
      const r = data.ev.rangeQuery(ast, start, end, step);
      const inst = data.ev.eval(ast, end);
      return { ok: true as const, ast, r, inst };
    } catch (e) {
      return { ok: false as const, err: e instanceof PromQLError ? e : new PromQLError(String(e)) };
    }
  }, [query, data, rangeMin]);

  const chart = useMemo(() => {
    if (!result.ok) return null;
    const series = result.r.series.slice(0, 12);
    const keys = series.map((s, i) => ({ key: `s${i}`, label: labelStr(s.labels) || 'scalar', color: PALETTE[i % PALETTE.length] }));
    const byT = new Map<number, Record<string, number>>();
    series.forEach((s, i) => s.points.forEach((p) => {
      const row = byT.get(p.t) ?? { t: p.t };
      row[`s${i}`] = Number.isFinite(p.v) ? p.v : NaN;
      byT.set(p.t, row);
    }));
    return { keys, rows: [...byT.values()].sort((a, b) => a.t - b.t), total: result.r.series.length };
  }, [result]);

  const metricNames = data.ev.metricNames();
  const run = (q: string) => {
    setInput(q);
    setQuery(q);
    markExperiment('promql-playground');
  };

  return (
    <div className="space-y-3">
      <div className="grid gap-3 lg:grid-cols-[1fr_260px]">
        <div className="card p-3 space-y-2">
          <div className="flex flex-wrap items-center gap-2">
            <span className="label">1 · Dataset</span>
            <select className="select" value={ds} onChange={(e) => setDs(e.target.value as DsKey)}>
              {(Object.keys(DATASETS) as DsKey[]).map((k) => (
                <option key={k} value={k}>
                  {DATASETS[k].label}
                </option>
              ))}
            </select>
            <span className="text-[12px] text-muted">{DATASETS[ds].desc}</span>
          </div>
          <div className="label">2 · Query</div>
          <textarea
            className="input w-full mono !text-[13px]"
            rows={3}
            value={input}
            spellCheck={false}
            onChange={(e) => setInput(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === 'Enter' && (e.metaKey || e.ctrlKey)) run(input);
            }}
          />
          <div className="flex flex-wrap items-center gap-2">
            <button className="btn btn-primary" onClick={() => run(input)}>
              <Play size={14} /> 3 · Execute
            </button>
            <span className="text-[11px] text-faint">⌘/Ctrl + Enter</span>
            <span className="ml-auto label">Graph range</span>
            {[10, 30].map((m) => (
              <button key={m} className={`btn btn-sm ${rangeMin === m ? 'btn-active' : ''}`} onClick={() => setRangeMin(m)}>
                {m}m
              </button>
            ))}
          </div>
        </div>
        <div className="card p-3 text-[12px] max-h-[230px] overflow-y-auto">
          <div className="label mb-1">Metrics in this dataset</div>
          {metricNames.map((n) => (
            <button key={n} className="block w-full truncate rounded px-1 py-0.5 text-left mono hover:bg-panel2" onClick={() => setInput(n)} title={`labels: ${[...data.ev.labelsFor(n).keys()].join(', ')}`}>
              {n}
            </button>
          ))}
        </div>
      </div>
      <div className="flex flex-wrap gap-1">
        {EXAMPLES.map((ex) => (
          <button key={ex.q} className="rounded-full border border-line px-2 py-0.5 text-[11px] hover:border-faint" onClick={() => run(ex.q)} title={ex.q}>
            <span className={ex.level === 'Beginner' ? 'text-ok' : ex.level === 'Intermediate' ? 'text-sky' : 'text-violet'}>●</span> {ex.note}
          </button>
        ))}
      </div>
      {!result.ok ? (
        <div className={`card p-4 ${result.err.kind === 'unsupported' ? 'border-warn/50' : 'border-bad/50'}`}>
          <div className={`flex items-center gap-2 font-semibold ${result.err.kind === 'unsupported' ? 'text-warn' : 'text-bad'}`}>
            {result.err.kind === 'unsupported' ? <Ban size={16} /> : <CircleAlert size={16} />}
            {result.err.kind === 'unsupported' ? 'Unsupported by this playground' : result.err.kind === 'type' ? 'Type error' : 'Syntax error'}
          </div>
          <div className="mt-1 mono text-[12.5px]">{result.err.message}</div>
          {result.err.kind === 'unsupported' && <p className="mt-1 text-[12px] text-muted">This is valid in real Prometheus, but outside the subset implemented here – the playground refuses rather than returning something wrong.</p>}
        </div>
      ) : (
        <div className="space-y-3">
          <div className="card p-3">
            <div className="label mb-1">4 · Plain-English explanation</div>
            <p className="text-[13px] leading-relaxed">{explain(result.ast).replace(/^./, (c) => c.toUpperCase())}.</p>
            <div className="mt-2 label">How it is evaluated (inner-most first, at every graph step)</div>
            <ol className="mt-1 space-y-1">
              {steps(result.ast).map((s, i) => (
                <li key={i} className="flex gap-2 text-[12px]">
                  <span className="mono text-accent">{i + 1}.</span>
                  <span className="mono text-ink break-all">{s.src}</span>
                  <Badge>{s.type}</Badge>
                  <span className="text-muted">{s.what}</span>
                </li>
              ))}
            </ol>
          </div>
          {chart && chart.rows.length > 0 ? (
            <TimeChart title={`5 · Result graph – ${chart.total} series${chart.total > 12 ? ' (first 12 shown)' : ''}`} data={chart.rows} series={chart.keys} height={260} digits={3} />
          ) : (
            <div className="card p-6 text-center text-[13px] text-muted">Empty result – no series matched (check label values in the metric list).</div>
          )}
          {chart && chart.keys.length > 1 && (
            <div className="flex flex-wrap gap-x-3 gap-y-1 text-[11px] mono">
              {chart.keys.map((k) => (
                <span key={k.key} className="flex items-center gap-1">
                  <span className="h-2 w-2 rounded-full" style={{ background: k.color }} />
                  {k.label}
                </span>
              ))}
            </div>
          )}
          {result.inst.kind === 'vector' && (
            <div className="card overflow-x-auto max-h-64">
              <table className="lab-table">
                <thead>
                  <tr>
                    <th>Series (instant query at end of range)</th>
                    <th className="w-36">Value</th>
                  </tr>
                </thead>
                <tbody>
                  {result.inst.items.slice(0, 50).map((it, i) => (
                    <tr key={i}>
                      <td className="mono text-[12px] break-all">{labelStr(it.labels)}</td>
                      <td className="mono text-[12px]">{Number.isFinite(it.v) ? it.v.toPrecision(5) : String(it.v)}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
          {result.inst.kind === 'scalar' && <div className="card p-3 mono">scalar: {result.inst.v}</div>}
        </div>
      )}
      <Callout kind="sim" title="Supported subset">
        Selectors with =, !=, =~, !~ and [range]; functions {Object.keys(FUNCTIONS).join(', ')}; aggregations {AGGREGATIONS.join(', ')} with by/without; arithmetic and comparison operators with on()/ignoring(). Not supported: offset, @, subqueries, bool, and/or/unless, group_left/right.
        rate() is simplified (no boundary extrapolation), so values can differ slightly from real Prometheus.
      </Callout>
    </div>
  );
}

export default function PromqlModule() {
  return (
    <div>
      <SectionTitle>PromQL data types</SectionTitle>
      <ConceptGrid
        items={[
          { t: 'Instant vector', d: <>One sample per series at the evaluation time. <code>http_requests_total</code> → many series, one value each. This is what you graph.</>, c: '#22d3ee' },
          { t: 'Range vector', d: <>All samples per series within a window. <code>http_requests_total[5m]</code>. Cannot be graphed directly – functions like rate() consume it.</>, c: '#a78bfa' },
          { t: 'Scalar', d: <>A plain number: <code>0.95</code>, <code>100</code>, <code>time()</code>.</>, c: '#2fbf71' },
          { t: 'String', d: <>A string literal – only used as a function argument (rarely).</>, c: '#94a3b8' },
        ]}
      />

      <SectionTitle>Selectors, labels and filters</SectionTitle>
      <CodeBlock
        lang="promql"
        code={`http_requests_total                                     # every series of this metric
http_requests_total{service="order-service"}               # label equals
http_requests_total{status!="200"}                      # label not equal
http_requests_total{status=~"5.."}                      # regex match (anchored): any 5xx
http_requests_total{service=~"order-service|api-gateway"}  # regex alternation
http_requests_total{service="order-service"}[5m]           # range vector: last 5 minutes of samples`}
      />

      <SectionTitle>Operators, functions and aggregations</SectionTitle>
      <div className="grid gap-3 md:grid-cols-3">
        <div className="card p-3 text-[12.5px] space-y-1">
          <div className="font-semibold">Functions on counters</div>
          <div><code>rate(x[5m])</code> – average per-second increase over 5 m. Use for graphs and alerts.</div>
          <div><code>irate(x[5m])</code> – per-second rate from the last two samples only: reacts fast, noisy.</div>
          <div><code>increase(x[1h])</code> – total increase in the window (= rate × seconds).</div>
          <div className="text-muted">All three handle counter resets (a drop means restart, not negative).</div>
        </div>
        <div className="card p-3 text-[12.5px] space-y-1">
          <div className="font-semibold">Aggregations</div>
          <div><code>sum by (service) (…)</code> – keep only service.</div>
          <div><code>avg / max / min / count</code> – across series at each instant.</div>
          <div><code>topk(3, …)</code> – the 3 largest series.</div>
          <div><code>without (instance)</code> – keep everything except instance.</div>
          <div className="text-muted">Aggregate after rate(), never before: rate(sum(x)) is wrong.</div>
        </div>
        <div className="card p-3 text-[12.5px] space-y-1">
          <div className="font-semibold">Operators</div>
          <div><code>a / b</code> – element-wise, series matched by identical labels.</div>
          <div><code>… / on(service) …</code> – match only on listed labels.</div>
          <div><code>x &gt; 0.9</code> – a filter: series where it is false disappear.</div>
          <div><code>histogram_quantile(0.95, sum by (le) (rate(…_bucket[5m])))</code> – percentiles; keep le!</div>
        </div>
      </div>

      <SectionTitle sub="Pick a dataset generated by the shared engine, write a query, execute it. The evaluator really parses and computes the result.">Lab: PromQL playground</SectionTitle>
      <SimNote />
      <div className="mt-3">
        <Playground />
      </div>

      <SectionTitle>Code: the RED queries behind most dashboards</SectionTitle>
      <CodeRef id="promql-examples" />
    </div>
  );
}
