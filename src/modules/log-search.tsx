import { useMemo, useState } from 'react';
import { Bar, BarChart, ResponsiveContainer, Tooltip, XAxis, YAxis } from 'recharts';
import { CodeBlock, ConceptGrid, Prose, SectionTitle, SimNote, Callout } from '../components/ui';
import { LogExplorer } from '../components/logs/LogViews';
import { StatTile, TimeChart } from '../components/metrics/TimeChart';
import { CodeRef } from '../components/CodeExampleView';
import { DEFAULT_CONFIG, simulateTimeline } from '../sim/engine';
import { LEVEL_COLOR } from '../sim/types';
import { serviceColor } from '../sim/traceUtils';
import { axisTick, chartTooltip } from '../components/chartStyles';
import { useProgress } from '../store/progress';

function useDataset() {
  return useMemo(
    () =>
      simulateTimeline({
        seed: 44,
        durationSec: 600,
        scrapeSec: 10,
        maxSimRps: 6,
        config: (t) => ({ ...DEFAULT_CONFIG, paymentMs: t > 300 && t < 480 ? 2600 : 180, paymentErrorPct: t > 300 && t < 480 ? 6 : 1, errorPct: 1 }),
      }).engine,
    [],
  );
}

function LogDashboard({ eng }: { eng: ReturnType<typeof useDataset> }) {
  const logs = eng.logs;
  const errors = logs.filter((l) => l.level === 'ERROR').length;
  const warns = logs.filter((l) => l.level === 'WARN').length;
  const span = (logs[logs.length - 1].ts - logs[0].ts) / 1000;
  const bySvc = new Map<string, number>();
  logs.filter((l) => l.level === 'ERROR').forEach((l) => bySvc.set(l.service, (bySvc.get(l.service) ?? 0) + 1));
  const top = [...bySvc.entries()].sort((a, b) => b[1] - a[1]).map(([service, n]) => ({ service, n }));
  const k = (eng.weight || 1) * (eng.scrapeMs / 1000); // points are weighted totals per interval → stored lines per second
  const series = eng.points.map((p) => ({ t: p.t, ERROR: p.logsByLevel.ERROR / k, WARN: p.logsByLevel.WARN / k, INFO: p.logsByLevel.INFO / k }));
  return (
    <div className="space-y-3">
      <div className="grid grid-cols-2 gap-2 md:grid-cols-4">
        <StatTile label="Total log count" value={logs.length.toLocaleString()} />
        <StatTile label="Error count" value={errors} tone="bad" />
        <StatTile label="Warning count" value={warns} tone="warn" />
        <StatTile label="Logs per second" value={(logs.length / span).toFixed(1)} />
      </div>
      <div className="grid gap-3 lg:grid-cols-[1fr_320px]">
        <TimeChart title="Error distribution over time (lines per second)" data={series} series={[{ key: 'ERROR', label: 'ERROR', color: LEVEL_COLOR.ERROR }, { key: 'WARN', label: 'WARN', color: LEVEL_COLOR.WARN }]} area height={170} />
        <div className="card p-3">
          <div className="text-[12.5px] font-semibold mb-1">Top failing services (ERROR lines)</div>
          <div style={{ height: 170 }}>
            <ResponsiveContainer width="100%" height="100%">
              <BarChart data={top} layout="vertical" margin={{ left: 10, right: 10 }}>
                <XAxis type="number" tick={axisTick} allowDecimals={false} />
                <YAxis type="category" dataKey="service" tick={axisTick} width={100} />
                <Tooltip contentStyle={chartTooltip} />
                <Bar dataKey="n" name="errors" isAnimationActive={false} fill="var(--color-bad)" shape={(p: unknown) => { const q = p as { x: number; y: number; width: number; height: number; payload: { service: string } }; return <rect x={q.x} y={q.y} width={q.width} height={q.height} rx={3} fill={serviceColor(q.payload.service)} />; }} />
              </BarChart>
            </ResponsiveContainer>
          </div>
        </div>
      </div>
    </div>
  );
}

const DOCS = [
  'Payment processor request timeout after 3000 ms',
  'Order created for customer',
  'Read timeout from payment processor, retrying',
  'Connection refused by payment processor',
  'Shopping cart not found',
];
function tokens(s: string) {
  return s.toLowerCase().split(/[^a-z0-9]+/).filter(Boolean);
}

function InvertedIndex() {
  const [q, setQ] = useState('payment timeout');
  const index = useMemo(() => {
    const m = new Map<string, number[]>();
    DOCS.forEach((d, i) => tokens(d).forEach((t) => {
      const list = m.get(t) ?? [];
      if (!list.includes(i)) list.push(i);
      m.set(t, list);
    }));
    return [...m.entries()].sort((a, b) => (a[0] < b[0] ? -1 : 1));
  }, []);
  const terms = tokens(q);
  const lists = terms.map((t) => index.find(([k]) => k === t)?.[1] ?? []);
  const result = lists.length ? lists.reduce((a, b) => a.filter((x) => b.includes(x))) : [];
  return (
    <div className="card p-4 space-y-3">
      <div className="grid gap-3 md:grid-cols-2">
        <div>
          <div className="label mb-1">Documents (log messages)</div>
          {DOCS.map((d, i) => (
            <div key={i} className={`flex gap-2 rounded px-2 py-1 text-[12.5px] ${result.includes(i) ? 'bg-ok/10 text-ink' : 'text-muted'}`}>
              <span className="mono text-faint">doc{i}</span> {d}
            </div>
          ))}
        </div>
        <div>
          <div className="label mb-1">Inverted index: term → posting list</div>
          <div className="max-h-56 overflow-y-auto rounded-lg border border-line">
            {index.map(([t, ids]) => (
              <div key={t} className={`flex justify-between border-b border-line/50 px-2 py-0.5 text-[12px] mono ${terms.includes(t) ? 'bg-accent-soft text-accent' : ''}`}>
                <span>{t}</span>
                <span>[{ids.map((i) => `doc${i}`).join(', ')}]</span>
              </div>
            ))}
          </div>
        </div>
      </div>
      <label className="flex items-center gap-2 text-[12.5px]">
        <span className="label">Search terms (AND)</span>
        <input className="input flex-1 mono" value={q} onChange={(e) => setQ(e.target.value)} />
      </label>
      <div className="text-[12.5px] text-muted">
        {terms.map((t, i) => (
          <span key={t}>
            {i > 0 && ' ∩ '}
            <span className="mono text-ink">{t}</span>=[{lists[i].map((x) => `doc${x}`).join(',')}]
          </span>
        ))}{' '}
        → <span className="text-ok mono">[{result.map((x) => `doc${x}`).join(', ')}]</span>. The engine intersects short sorted lists instead of reading every document – that is why search over billions of lines is fast. Note doc0 says "timeout" but doc2 says "timeout" too: both are found, but "timed out" would be a different token!
      </div>
    </div>
  );
}

export default function LogSearch() {
  const eng = useDataset();
  const { markExperiment } = useProgress();
  const sampleErr = eng.logs.find((l) => l.level === 'ERROR' && l.traceId);
  const sampleReq = eng.logs.find((l) => l.service === 'payment-service' && l.requestId);
  const examples = [
    { label: 'All ERROR logs', q: 'level:ERROR' },
    { label: 'Logs from payment-service', q: 'service:payment-service' },
    { label: 'Logs containing timeout', q: 'timeout' },
    { label: 'Search by trace_id', q: `trace_id:${sampleErr?.traceId ?? ''}` },
    { label: 'Search by request_id', q: `request_id:${sampleReq?.requestId ?? ''}` },
    { label: 'Retries (attempt ≥ 2)', q: 'attempt >= 2' },
    { label: 'Slow (duration_ms ≥ 2000)', q: 'duration_ms >= 2000' },
    { label: 'Errors, not gateway', q: 'level:ERROR and not service:api-gateway' },
  ];
  return (
    <div>
      <SectionTitle sub="10 minutes of simulated logs from the shared engine. Between minutes 5 and 8 the external payment processor slowed down.">Lab: Kibana-style log explorer</SectionTitle>
      <SimNote />
      <div className="mt-3 space-y-3" onClickCapture={() => markExperiment('log-explorer')}>
        <LogExplorer logs={eng.logs} examples={examples} initialQuery="level:ERROR" />
        <Callout kind="tip">
          Try <b>Group by → message pattern</b> in the sidebar to find repeated errors: numbers and IDs are normalised so the same error from many requests collapses into one row. Switch to <b>How filtering works</b> to see how each clause narrows the candidate set, or to{' '}
          <b>Elasticsearch Query DSL</b> to see what Kibana would send.
        </Callout>
      </div>

      <SectionTitle sub="Derived from the same logs">Log dashboard</SectionTitle>
      <LogDashboard eng={eng} />

      <SectionTitle>Query syntax cheat-sheet</SectionTitle>
      <div className="card overflow-x-auto">
        <table className="lab-table">
          <thead>
            <tr>
              <th>Goal</th>
              <th>KQL (Kibana)</th>
              <th>Elasticsearch Query DSL</th>
            </tr>
          </thead>
          <tbody>
            {[
              ['All ERROR logs', 'level:ERROR', '{"term":{"level":"ERROR"}}'],
              ['From one service', 'service:payment-service', '{"term":{"service":"payment-service"}}'],
              ['Containing a word', 'timeout  (or message:timeout)', '{"match":{"message":"timeout"}}'],
              ['Exact phrase', '"pool exhausted"', '{"match_phrase":{"message":"pool exhausted"}}'],
              ['By trace', 'trace_id:4bf92f35…', '{"term":{"trace_id":"4bf92f35…"}}'],
              ['Wildcard', 'host:order-service-*', '{"wildcard":{"host":{"value":"order-service-*"}}}'],
              ['Range', 'duration_ms >= 2000', '{"range":{"duration_ms":{"gte":2000}}}'],
              ['Boolean logic', '(level:ERROR or level:WARN) and not service:api-gateway', 'bool: should[…] + must_not[…]'],
              ['Time range', 'time picker → @timestamp', '{"range":{"@timestamp":{"gte":"now-15m"}}}'],
            ].map((r) => (
              <tr key={r[0]}>
                <td>{r[0]}</td>
                <td className="mono text-[12px]">{r[1]}</td>
                <td className="mono text-[12px]">{r[2]}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>

      <SectionTitle sub="Type terms to see how a search engine finds documents without scanning them">How log search works: the inverted index</SectionTitle>
      <InvertedIndex />

      <SectionTitle>Fields, mappings, shards and retention</SectionTitle>
      <ConceptGrid
        items={[
          { t: 'Index', d: 'A named collection of documents, usually one per day or per rollover (logs-shop-2026.11.26). Daily indices make deleting old data cheap.', c: '#22d3ee' },
          { t: 'Fields & mappings', d: 'The mapping is the schema: service → keyword (exact, aggregatable), message → text (analysed into tokens), duration_ms → long, @timestamp → date. Wrong types = broken queries.', c: '#a78bfa' },
          { t: 'Dynamic mapping trap', d: 'If the first document has status:"200" (string), the field becomes text/keyword forever in that index – later numeric range queries fail. Define mappings up front.', c: '#f0524d' },
          { t: 'Shards', d: 'An index is split into primary shards spread across nodes; each has replicas. A query runs on all shards in parallel and results are merged. Too many tiny shards waste heap.', c: '#f5b83d' },
          { t: 'Retention (ILM / ISM)', d: 'Lifecycle policies move indices hot → warm → cold → delete (e.g. 7 days hot, 30 days total). Retention is a cost vs. investigation-window decision.', c: '#2fbf71' },
          { t: 'Field cardinality', d: 'Aggregating on a field with millions of unique values (request_id) is expensive; filtering on it is fine.', c: '#94a3b8' },
        ]}
      />
      <div className="mt-3 grid gap-3 md:grid-cols-2">
        <CodeBlock
          lang="json"
          title="PUT _index_template/logs-shop"
          code={`{
  "index_patterns": ["logs-shop-*"],
  "template": {
    "settings": { "number_of_shards": 3, "number_of_replicas": 1 },
    "mappings": {
      "properties": {
        "@timestamp":  { "type": "date" },
        "level":       { "type": "keyword" },
        "service":     { "type": "keyword" },
        "host":        { "type": "keyword" },
        "trace_id":    { "type": "keyword" },
        "request_id":  { "type": "keyword" },
        "message":     { "type": "text" },
        "duration_ms": { "type": "long" }
      }
    }
  }
}`}
        />
        <div className="card p-4">
          <div className="label mb-2">A search fans out to every shard</div>
          <svg viewBox="0 0 360 190" className="w-full max-h-[340px]">
            <rect x="130" y="8" width="100" height="30" rx="8" fill="var(--color-accent)" fillOpacity="0.15" stroke="var(--color-accent)" />
            <text x="180" y="27" textAnchor="middle" fontSize="11" fill="var(--color-ink)">coordinating node</text>
            {[0, 1, 2].map((i) => (
              <g key={i}>
                <line x1="180" y1="38" x2={60 + i * 120} y2="100" stroke="var(--color-faint)" className="dash-flow" />
                <rect x={15 + i * 120} y="100" width="90" height="44" rx="8" fill="#f5b83d" fillOpacity="0.12" stroke="#f5b83d" />
                <text x={60 + i * 120} y="119" textAnchor="middle" fontSize="11" fill="var(--color-ink)">shard {i}</text>
                <text x={60 + i * 120} y="134" textAnchor="middle" fontSize="9.5" fill="var(--color-muted)">node-{i + 1}</text>
              </g>
            ))}
            <text x="180" y="175" textAnchor="middle" fontSize="10.5" fill="var(--color-muted)">each shard searches its own inverted index → partial results merged & sorted</text>
          </svg>
          <Prose>
            <p className="text-[12.5px]">Retention example: hot (fast SSD) 3 days → warm 4 days → delete at 7 days. Older investigations then need archived snapshots.</p>
          </Prose>
        </div>
      </div>

      <SectionTitle>Code: the same search in Query DSL</SectionTitle>
      <CodeRef id="es-query" />
    </div>
  );
}
