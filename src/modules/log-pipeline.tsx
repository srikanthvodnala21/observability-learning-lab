import { useEffect, useMemo, useRef, useState } from 'react';
import { Pause, Play, RotateCcw } from 'lucide-react';
import { Callout, ConceptGrid, Prose, SectionTitle, SimNote, Slider, Toggle, Term } from '../components/ui';
import { SvgFlow, type FNode, type FPacket } from '../components/diagram/SvgFlow';
import { LogExplorer } from '../components/logs/LogViews';
import { StatTile } from '../components/metrics/TimeChart';
import { CodeRef } from '../components/CodeExampleView';
import { Rng } from '../sim/rng';
import { BASE_TIME } from '../sim/engine';
import type { LogLevel, LogRecord } from '../sim/types';
import { useProgress } from '../store/progress';

const INSTANCES = [
  { id: 'order-service-0', service: 'order-service', node: 'agent-a' },
  { id: 'payment-service-0', service: 'payment-service', node: 'agent-a' },
  { id: 'order-service-1', service: 'order-service', node: 'agent-b' },
  { id: 'inventory-service-0', service: 'inventory-service', node: 'agent-b' },
];
const MSGS: { level: LogLevel; m: string }[] = [
  { level: 'INFO', m: 'Order created for customer c-{n}' },
  { level: 'INFO', m: 'POST /api/v1/orders 201 {d}ms' },
  { level: 'DEBUG', m: 'Cache hit for price:SKU-{n}' },
  { level: 'WARN', m: 'Slow response from api.payments.example: {d} ms' },
  { level: 'ERROR', m: 'Read timeout: api.payments.example did not respond within 3000 ms' },
  { level: 'INFO', m: 'Stock level fetched for SKU-{n}' },
];

interface Line {
  rec: LogRecord;
  malformed: boolean;
  readyAt: number; // when the agent can read it (collection delay)
}
interface Batch {
  id: number;
  lines: Line[];
  from: string;
  to: string;
  start: number;
  arrive: number;
  attempt: number;
  stage: 'ship' | 'store';
}

interface Cfg {
  rate: number; // lines/s per instance
  malformedPct: number;
  delayMs: number;
  flushMs: number;
  batchSize: number;
  bufferMax: number;
  backendDown: boolean;
  retryLimit: number;
  keepMalformed: boolean;
}

function usePipeline(cfg: Cfg, running: boolean) {
  const st = useRef({
    now: BASE_TIME,
    acc: INSTANCES.map(() => 0),
    pending: {} as Record<string, Line[]>, // written to stdout, not yet read
    buffer: {} as Record<string, Line[]>, // in agent memory
    lastFlush: {} as Record<string, number>,
    batches: [] as Batch[],
    stored: [] as LogRecord[],
    id: 1,
    bid: 1,
    rng: new Rng(9),
    stats: { generated: 0, stored: 0, droppedBuffer: 0, droppedRetry: 0, droppedMalformed: 0, malformed: 0, retries: 0, latSum: 0 },
  });
  const [, force] = useState(0);
  const cfgRef = useRef(cfg);
  cfgRef.current = cfg;

  useEffect(() => {
    if (!running) return;
    const iv = setInterval(() => {
      const s = st.current;
      const c = cfgRef.current;
      const dt = 100;
      s.now += dt;
      // 1. applications write lines to stdout
      INSTANCES.forEach((inst, i) => {
        s.acc[i] += (c.rate * dt) / 1000;
        while (s.acc[i] >= 1) {
          s.acc[i] -= 1;
          const t = s.rng.pick(MSGS);
          const malformed = s.rng.chance(c.malformedPct / 100);
          const msg = t.m.replace('{n}', String(s.rng.int(1000, 9999))).replace('{d}', String(s.rng.int(20, 3200)));
          const rec: LogRecord = { id: s.id++, ts: s.now - s.rng.int(0, dt), level: t.level, service: inst.service, host: inst.id, env: 'demo', message: malformed ? `{"level":"${t.level}","msg":"${msg}` : msg, attributes: malformed ? { parse_error: 'true' } : {} };
          (s.pending[inst.node] ??= []).push({ rec, malformed, readyAt: s.now + c.delayMs });
          s.stats.generated++;
          if (malformed) s.stats.malformed++;
        }
      });
      // 2. agents read (tail) after the collection delay, into a bounded memory buffer
      for (const node of ['agent-a', 'agent-b']) {
        const p = s.pending[node] ?? [];
        const buf = (s.buffer[node] ??= []);
        const inflight = s.batches.filter((b) => b.from === node && b.stage === 'ship').reduce((a, b) => a + b.lines.length, 0);
        const keep: Line[] = [];
        for (const l of p) {
          if (l.readyAt > s.now) keep.push(l);
          else if (buf.length + inflight >= c.bufferMax) s.stats.droppedBuffer++; // buffer full → drop (or block the source)
          else buf.push(l);
        }
        s.pending[node] = keep;
        // 3. batching: flush every flushMs or when a batch is full
        const last = s.lastFlush[node] ?? 0;
        if (buf.length && (s.now - last >= c.flushMs || buf.length >= c.batchSize)) {
          const lines = buf.splice(0, c.batchSize);
          s.batches.push({ id: s.bid++, lines, from: node, to: 'proc', start: s.now, arrive: s.now + 400, attempt: 1, stage: 'ship' });
          s.lastFlush[node] = s.now;
        }
      }
      // 4. batches in flight
      const next: Batch[] = [];
      for (const b of s.batches) {
        if (b.arrive > s.now) {
          next.push(b);
          continue;
        }
        if (b.stage === 'ship') {
          if (c.backendDown) {
            // delivery failed → retry with exponential backoff, or drop when the retry limit is reached
            if (b.attempt >= c.retryLimit) s.stats.droppedRetry += b.lines.length;
            else {
              s.stats.retries++;
              const back = 500 * 2 ** (b.attempt - 1);
              next.push({ ...b, attempt: b.attempt + 1, start: s.now + back, arrive: s.now + back + 400 });
            }
            continue;
          }
          // processing: parse JSON; malformed lines are tagged or dropped
          const ok = b.lines.filter((l) => {
            if (!l.malformed) return true;
            if (c.keepMalformed) return true;
            s.stats.droppedMalformed++;
            return false;
          });
          next.push({ ...b, lines: ok, from: 'proc', to: 'store', start: s.now, arrive: s.now + 300, stage: 'store' });
        } else {
          for (const l of b.lines) {
            s.stored.push(l.rec);
            s.stats.stored++;
            s.stats.latSum += s.now - l.rec.ts;
          }
          if (s.stored.length > 3000) s.stored.splice(0, s.stored.length - 3000);
        }
      }
      s.batches = next;
      force((v) => v + 1);
    }, 100);
    return () => clearInterval(iv);
  }, [running]);

  const reset = () => {
    st.current = { ...st.current, now: BASE_TIME, acc: INSTANCES.map(() => 0), pending: {}, buffer: {}, lastFlush: {}, batches: [], stored: [], stats: { generated: 0, stored: 0, droppedBuffer: 0, droppedRetry: 0, droppedMalformed: 0, malformed: 0, retries: 0, latSum: 0 } };
    force((v) => v + 1);
  };
  return { s: st.current, reset };
}

function PipelineLab() {
  const { markExperiment } = useProgress();
  const [cfg, setCfg] = useState<Cfg>({ rate: 6, malformedPct: 0, delayMs: 500, flushMs: 1500, batchSize: 50, bufferMax: 200, backendDown: false, retryLimit: 4, keepMalformed: true });
  const [running, setRunning] = useState(true);
  const { s, reset } = usePipeline(cfg, running);
  const set = <K extends keyof Cfg>(k: K, v: Cfg[K]) => {
    setCfg((c) => ({ ...c, [k]: v }));
    markExperiment('log-pipeline-sim');
  };
  const bufA = (s.buffer['agent-a']?.length ?? 0) + s.batches.filter((b) => b.from === 'agent-a').reduce((a, b) => a + b.lines.length, 0);
  const bufB = (s.buffer['agent-b']?.length ?? 0) + s.batches.filter((b) => b.from === 'agent-b').reduce((a, b) => a + b.lines.length, 0);
  const fill = (n: number) => n / cfg.bufferMax;
  const st = (n: number): FNode['state'] => (fill(n) > 0.95 ? 'error' : fill(n) > 0.6 ? 'warn' : 'active');
  const nodes: FNode[] = [
    ...INSTANCES.map((inst, i) => ({ id: inst.id, x: 90, y: 40 + i * 70, w: 150, h: 44, label: inst.id, sub: `${cfg.rate} lines/s → stdout`, color: '#22d3ee', state: 'active' as const })),
    { id: 'agent-a', x: 320, y: 75, w: 150, label: 'Fluent Bit (node A)', sub: `buffer ${bufA}/${cfg.bufferMax}`, color: '#2fbf71', state: st(bufA) },
    { id: 'agent-b', x: 320, y: 215, w: 150, label: 'Fluent Bit (node B)', sub: `buffer ${bufB}/${cfg.bufferMax}`, color: '#2fbf71', state: st(bufB) },
    { id: 'proc', x: 530, y: 145, w: 150, label: 'Processing', sub: cfg.backendDown ? 'UNREACHABLE' : 'parse · enrich · route', color: '#a78bfa', state: cfg.backendDown ? 'error' : 'active' },
    { id: 'store', x: 720, y: 145, w: 130, label: 'OpenSearch', sub: `${s.stats.stored} docs`, color: '#f5b83d', state: cfg.backendDown ? 'dim' : 'done' },
  ];
  const edges = [
    ...INSTANCES.map((i) => ({ from: i.id, to: i.node, dashed: true })),
    { from: 'agent-a', to: 'proc', label: 'batches' },
    { from: 'agent-b', to: 'proc' },
    { from: 'proc', to: 'store', label: 'bulk index' },
  ];
  const packets: FPacket[] = s.batches
    .filter((b) => b.start <= s.now)
    .map((b) => ({ from: b.from, to: b.to, p: (s.now - b.start) / (b.arrive - b.start), label: `${b.lines.length}${b.attempt > 1 ? ` (retry ${b.attempt - 1})` : ''}`, color: b.attempt > 1 ? '#f5b83d' : b.stage === 'store' ? '#f5b83d' : '#22d3ee', shape: 'card' as const }));
  const stored = useMemo(() => s.stored.slice(), [s.stats.stored]); // eslint-disable-line react-hooks/exhaustive-deps
  const lost = s.stats.droppedBuffer + s.stats.droppedRetry + s.stats.droppedMalformed;
  return (
    <div className="space-y-3">
      <div className="grid gap-3 lg:grid-cols-[1fr_300px]">
        <div className="card p-3">
          <SvgFlow nodes={nodes} edges={edges} packets={packets} width={800} height={300} />
          <div className="flex gap-2 px-1">
            <button className="btn btn-sm" onClick={() => setRunning(!running)}>
              {running ? <Pause size={13} /> : <Play size={13} />} {running ? 'Pause' : 'Resume'}
            </button>
            <button className="btn btn-sm" onClick={reset}>
              <RotateCcw size={13} /> Reset
            </button>
            <span className="ml-auto text-[11px] text-muted self-center">Cards = batches in flight (number = lines). Amber = retried.</span>
          </div>
        </div>
        <div className="card p-3 space-y-3">
          <Slider label="Log volume per instance" value={cfg.rate} min={1} max={60} onChange={(v) => set('rate', v)} format={(v) => `${v}/s`} />
          <Slider label="Malformed lines" value={cfg.malformedPct} min={0} max={40} onChange={(v) => set('malformedPct', v)} format={(v) => `${v}%`} />
          <Slider label="Collection delay (tail)" value={cfg.delayMs} min={0} max={5000} step={100} onChange={(v) => set('delayMs', v)} format={(v) => `${v} ms`} />
          <Slider label="Flush interval (batching)" value={cfg.flushMs} min={200} max={5000} step={100} onChange={(v) => set('flushMs', v)} format={(v) => `${v} ms`} />
          <Slider label="Agent buffer limit" value={cfg.bufferMax} min={50} max={1000} step={50} onChange={(v) => set('bufferMax', v)} format={(v) => `${v} lines`} />
          <Slider label="Retry limit" value={cfg.retryLimit} min={1} max={8} onChange={(v) => set('retryLimit', v)} />
          <Toggle checked={cfg.backendDown} onChange={(v) => set('backendDown', v)} label={<span className={cfg.backendDown ? 'text-bad' : ''}>Backend outage (simulate dropped logs)</span>} />
          <Toggle checked={cfg.keepMalformed} onChange={(v) => set('keepMalformed', v)} label="Keep malformed lines (tag parse_error)" />
        </div>
      </div>
      <div className="grid gap-2 grid-cols-2 md:grid-cols-6">
        <StatTile label="Generated" value={s.stats.generated} />
        <StatTile label="Stored" value={s.stats.stored} tone="ok" />
        <StatTile label="In buffers / flight" value={bufA + bufB + (s.batches.filter((b) => b.stage === 'store').reduce((a, b) => a + b.lines.length, 0))} tone={fill(Math.max(bufA, bufB)) > 0.6 ? 'warn' : undefined} />
        <StatTile label="Dropped (lost)" value={lost} tone={lost ? 'bad' : undefined} sub={`buffer ${s.stats.droppedBuffer} · retries ${s.stats.droppedRetry} · parse ${s.stats.droppedMalformed}`} />
        <StatTile label="Retries" value={s.stats.retries} tone={s.stats.retries ? 'warn' : undefined} />
        <StatTile label="Avg end-to-end delay" value={s.stats.stored ? ((s.stats.latSum / s.stats.stored) / 1000).toFixed(1) : '–'} unit="s" />
      </div>
      <Callout kind={lost ? 'warn' : 'info'}>
        {cfg.backendDown
          ? 'The backend is down: batches fail, are retried with exponential backoff (0.5 s, 1 s, 2 s…), and occupy buffer space while waiting. When buffers are full, new lines are dropped; when the retry limit is hit, whole batches are dropped. Turn the outage off and watch the backlog drain.'
          : 'End-to-end delay ≈ collection delay + time waiting for the next flush + network/processing. Raise the volume above what one batch per flush can carry and the buffers start filling – that is backpressure building up.'}
      </Callout>
      <div>
        <div className="label mb-1">Search the logs that actually reached the backend</div>
        <LogExplorer
          logs={stored}
          height={260}
          examples={[
            { label: 'Errors', q: 'level:ERROR' },
            { label: 'Malformed (parse_error)', q: 'parse_error:true' },
            { label: 'Only node B hosts', q: 'host:order-service-1 or host:inventory-service-0' },
            { label: 'timeout', q: 'timeout' },
          ]}
        />
      </div>
    </div>
  );
}

export default function LogPipeline() {
  return (
    <div>
      <SectionTitle>The complete log lifecycle</SectionTitle>
      <div className="card p-4">
        <div className="flex flex-wrap items-center gap-2 text-[12.5px]">
          {['Application', 'Log file / stdout', 'Log collector (agent)', 'Processing', 'Storage', 'Search', 'Visualization'].map((s, i, a) => (
            <span key={s} className="flex items-center gap-2">
              <span className="rounded-lg border border-line bg-panel2 px-2.5 py-1.5 font-medium">{s}</span>
              {i < a.length - 1 && <span className="text-accent">→</span>}
            </span>
          ))}
        </div>
        <Prose>
          <p className="mt-3">
            The application should do as little as possible: write a line and move on. Everything else – reading, buffering, parsing, enriching with Kubernetes metadata, shipping, retrying, indexing – is done by dedicated components. That separation is what keeps a slow log backend
            from slowing down your users, but it also introduces <strong>delay</strong> and new ways to <strong>lose data</strong>.
          </p>
        </Prose>
      </div>

      <SectionTitle>File-based logging vs stdout / stderr</SectionTitle>
      <ConceptGrid
        items={[
          { t: 'File-based logging', d: 'App writes /var/log/app/app.log with rotation (size/time). A shipper tails the file and keeps an offset so it can resume after a restart. Common on VMs.', c: '#f5b83d' },
          { t: 'stdout / stderr', d: 'App writes to standard output. Docker/containerd stores it as /var/log/containers/<pod>_<ns>_<container>.log on the node. 12-factor style, the default for Kubernetes.', c: '#22d3ee' },
          { t: 'Direct to backend (SDK/OTLP)', d: 'App sends logs over the network itself (e.g. OTel logs SDK → Collector). Gives you trace context for free, but the app now owns buffering and retries.', c: '#a78bfa' },
        ]}
      />

      <SectionTitle sub="Change the volume, add malformed logs, delay collection or take the backend down. Every number below comes from the simulation.">Lab: log collection simulator</SectionTitle>
      <SimNote />
      <div className="mt-3">
        <PipelineLab />
      </div>

      <SectionTitle>Buffering, batching, backpressure, retries and log loss</SectionTitle>
      <ConceptGrid
        items={[
          { t: 'Buffering', d: 'Agents hold records in memory (fast, lost on crash) or on disk (survives restarts). Buffers absorb short spikes and backend hiccups.', c: '#2fbf71' },
          { t: 'Batching', d: 'Sending 1 request with 2,000 lines is far cheaper than 2,000 requests. Batches are flushed by size or by time – the flush interval adds delay.', c: '#22d3ee' },
          { t: <Term k="Backpressure">Backpressure</Term>, d: 'When the output cannot keep up, the agent pauses reading input (Fluent Bit Mem_Buf_Limit) – the backlog moves upstream to files, or memory runs out.', c: '#f5b83d' },
          { t: 'Retries', d: 'Failed deliveries are retried with exponential backoff. Too few retries = data loss in short outages; unlimited retries = unbounded memory.', c: '#a78bfa' },
          { t: 'Log loss', d: 'Happens when buffers overflow, retries are exhausted, files rotate away before being read, parsing drops lines, or the node dies with a memory buffer.', c: '#f0524d' },
          { t: 'At-least-once ⇒ duplicates', d: 'If an ack is lost after the backend stored a batch, the retry stores it again. Most pipelines are at-least-once; dedupe on an event ID if needed.', c: '#94a3b8' },
        ]}
      />

      <SectionTitle sub="What each tool is for – not all of them do the same job.">Collectors, shippers and processors</SectionTitle>
      <div className="card overflow-x-auto">
        <table className="lab-table">
          <thead>
            <tr>
              <th>Tool</th>
              <th>Role</th>
              <th>Strengths</th>
              <th>Typical placement</th>
            </tr>
          </thead>
          <tbody>
            {[
              ['Fluent Bit', 'Lightweight agent / shipper (C)', 'Tiny footprint, Kubernetes metadata filter, filesystem buffering, many outputs', 'DaemonSet on every node'],
              ['Fluentd', 'Log router / aggregator (Ruby + C)', 'Huge plugin ecosystem, flexible routing by tags', 'Aggregator tier, or agent on VMs'],
              ['Logstash', 'Processing pipeline (JVM), part of the Elastic Stack', 'Rich parsing (grok, dissect), enrichment (GeoIP), conditionals', 'Central processing tier before Elasticsearch'],
              ['Vector', 'Agent + aggregator (Rust)', 'High performance, VRL transform language, end-to-end acknowledgements', 'Agent and/or aggregator'],
              ['OpenTelemetry Collector', 'Vendor-neutral telemetry pipeline', 'One agent for logs, metrics and traces; filelog receiver; OTLP everywhere', 'Agent (DaemonSet) and gateway'],
            ].map((r) => (
              <tr key={r[0]}>
                {r.map((c, i) => (
                  <td key={i} className={i === 0 ? 'font-semibold' : ''}>
                    {c}
                  </td>
                ))}
              </tr>
            ))}
          </tbody>
        </table>
      </div>

      <SectionTitle>Where logs are stored</SectionTitle>
      <div className="card overflow-x-auto">
        <table className="lab-table">
          <thead>
            <tr>
              <th>Backend</th>
              <th>Indexing model</th>
              <th>Query language</th>
              <th>Trade-off</th>
            </tr>
          </thead>
          <tbody>
            {[
              ['Elasticsearch', 'Full-text inverted index on (mapped) fields, sharded indices', 'Query DSL, KQL / Lucene in Kibana, ES|QL', 'Powerful search & aggregations; index storage and heap cost'],
              ['OpenSearch', 'Fork of Elasticsearch 7.10 – same inverted-index model', 'Query DSL, DQL / PPL in OpenSearch Dashboards', 'Open-source (Apache 2.0); similar operational profile'],
              ['Grafana Loki', 'Indexes only labels; log content is compressed chunks in object storage', 'LogQL ({service="order-service"} |= "timeout")', 'Very cheap storage; full-text search scans chunks, so keep label cardinality low'],
              ['CloudWatch Logs', 'Managed log groups / streams in AWS', 'CloudWatch Logs Insights', 'No infrastructure to run; pay per GB ingested and scanned'],
            ].map((r) => (
              <tr key={r[0]}>
                {r.map((c, i) => (
                  <td key={i} className={i === 0 ? 'font-semibold' : ''}>
                    {c}
                  </td>
                ))}
              </tr>
            ))}
          </tbody>
        </table>
      </div>

      <SectionTitle sub="The settings behind the buffers and retries you just played with">Code: Fluent Bit configuration</SectionTitle>
      <CodeRef id="fluent-bit" />
    </div>
  );
}
