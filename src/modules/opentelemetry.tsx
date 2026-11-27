import { useRef, useState } from 'react';
import { Callout, CodeBlock, SectionTitle, SimNote, Toggle, Slider, Badge } from '../components/ui';
import { SvgFlow, type FNode, type FPacket } from '../components/diagram/SvgFlow';
import { CodeRef } from '../components/CodeExampleView';
import { useInterval } from '../animation/useLoop';
import { Rng } from '../sim/rng';
import { useProgress } from '../store/progress';

const PARTS: Record<string, { label: string; color: string; x: number; y: number; w?: number; what: string; detail: string[] }> = {
  api: { label: 'OTel API', color: '#22d3ee', x: 110, y: 60, what: 'Interfaces your code and libraries call: Tracer, Span, Meter, Context, Propagators. A no-op until an SDK is installed.', detail: ['Stable, tiny dependency, safe for libraries to depend on', 'tracer.spanBuilder(), meter.counterBuilder()', 'No exporting logic here'] },
  sdk: { label: 'OTel SDK', color: '#a78bfa', x: 110, y: 160, what: 'The implementation: span processors, samplers, resource detection, metric readers, exporters.', detail: ['Sampler (parentbased_traceidratio)', 'BatchSpanProcessor (queue, batch, retry)', 'Resource: service.name, k8s.pod.name, …'] },
  inst: { label: 'Instrumentation', color: '#f472b6', x: 110, y: 260, what: 'Library-specific code that creates spans/metrics automatically: Spring MVC, JDBC, Kafka, gRPC, HTTP clients.', detail: ['Java agent = SDK + 100+ instrumentations via bytecode', 'No code changes: -javaagent:opentelemetry-javaagent.jar', 'Manual spans for your business logic'] },
  exp: { label: 'OTLP exporter', color: '#f5b83d', x: 110, y: 360, what: 'Serialises spans, metrics and logs as OTLP protobuf and sends them, usually to a local Collector.', detail: ['OTEL_EXPORTER_OTLP_ENDPOINT=http://otel-collector:4317', 'gRPC (4317) or HTTP/protobuf (4318)', 'Retries with backoff; drops when queue full'] },
  recv: { label: 'Receivers', color: '#2fbf71', x: 420, y: 110, what: 'How data gets into the Collector: otlp, prometheus (scrape), filelog, jaeger, zipkin, kafka, hostmetrics.', detail: ['Push (OTLP) or pull (prometheus scrape)', 'One Collector can ingest many formats'] },
  proc: { label: 'Processors', color: '#2fbf71', x: 420, y: 230, what: 'Transform data in the pipeline: memory_limiter, batch, attributes/redaction, filter, k8sattributes, tail_sampling, transform.', detail: ['Order matters: memory_limiter first, batch last', 'tail_sampling needs all spans of a trace on one Collector'] },
  exps: { label: 'Exporters', color: '#2fbf71', x: 420, y: 350, what: 'Send data to one or more backends at once: otlp (Tempo/Jaeger), datadog, prometheusremotewrite, elasticsearch, awsxray, debug.', detail: ['Fan-out = vendor neutrality: switch backends with config, not code', 'Each exporter has its own queue and retry'] },
  jaeger: { label: 'Jaeger / Tempo', color: '#38bdf8', x: 740, y: 80, what: 'Trace backends: store spans, index by trace ID and tags, render waterfalls and service maps.', detail: [] },
  prom: { label: 'Prometheus / Mimir', color: '#f5b83d', x: 740, y: 190, what: 'Metrics backend (via prometheusremotewrite or a scrape endpoint).', detail: [] },
  dd: { label: 'Datadog', color: '#8b5cf6', x: 740, y: 300, what: 'SaaS backend for traces, metrics and logs (datadog exporter, or OTLP ingest in the Agent).', detail: [] },
  es: { label: 'Elasticsearch / Loki', color: '#fb923c', x: 740, y: 410, what: 'Log backends; logs keep trace_id/span_id for correlation.', detail: [] },
};

function Architecture() {
  const { markExperiment } = useProgress();
  const [sel, setSel] = useState('sdk');
  const nodes: FNode[] = Object.entries(PARTS).map(([id, p]) => ({ id, x: p.x, y: p.y, w: p.w ?? 170, label: p.label, color: p.color, state: sel === id ? 'active' : 'idle' }));
  const edges = [
    { from: 'api', to: 'sdk' }, { from: 'inst', to: 'sdk', bend: 40 }, { from: 'sdk', to: 'exp', bend: -60 },
    { from: 'exp', to: 'recv', label: 'OTLP' }, { from: 'recv', to: 'proc' }, { from: 'proc', to: 'exps' },
    { from: 'exps', to: 'jaeger' }, { from: 'exps', to: 'prom' }, { from: 'exps', to: 'dd' }, { from: 'exps', to: 'es' },
  ];
  const p = PARTS[sel];
  return (
    <div className="card overflow-hidden">
      <div className="grid gap-3 p-3 lg:grid-cols-[1fr_320px]">
        <div onClick={(e) => {
          const g = (e.target as Element).closest('[data-node]');
          const id = g?.getAttribute('data-node');
          if (id && PARTS[id]) { setSel(id); markExperiment('otel-architecture'); }
        }}>
          <SvgFlow nodes={nodes} edges={edges} width={860} height={470} />
          <div className="mt-1 flex flex-wrap gap-1">
            {Object.entries(PARTS).map(([id, q]) => (
              <button key={id} className={`btn btn-sm ${sel === id ? 'btn-active' : ''}`} onClick={() => { setSel(id); markExperiment('otel-architecture'); }}>{q.label}</button>
            ))}
          </div>
        </div>
        <div className="rounded-xl border border-line bg-panel2 p-3 text-[13px] space-y-2">
          <div className="font-semibold" style={{ color: p.color }}>{p.label}</div>
          <div className="text-muted">{p.what}</div>
          {p.detail.length > 0 && <ul className="list-disc pl-4 space-y-1 text-[12.5px]">{p.detail.map((d) => <li key={d}>{d}</li>)}</ul>}
          <div className="text-[11.5px] text-faint pt-2 border-t border-line">Left column: inside your application process. Middle: the Collector (sidecar, DaemonSet or gateway deployment). Right: backends.</div>
        </div>
      </div>
    </div>
  );
}

/* ---------- collector pipeline simulator ---------- */

interface Item { id: number; kind: 'span' | 'health' | 'pii' | 'err'; stage: number; p: number; dropped?: string }

function CollectorPipeline() {
  const { markExperiment } = useProgress();
  const [cfg, setCfg] = useState({ filterHealth: true, redact: true, batch: true, memLimit: true, rate: 30, backendDown: false, dd: true });
  const st = useRef({ items: [] as Item[], next: 1, rng: new Rng(5), c: { recv: 0, filtered: 0, redacted: 0, refused: 0, exported: 0, queued: 0, failed: 0, batches: 0 }, batchBuf: 0, queue: 0 });
  const [, force] = useState(0);
  useInterval(() => {
    const s = st.current;
    const n = Math.round((cfg.rate / 10) * (0.6 + s.rng.next() * 0.8));
    for (let i = 0; i < n; i++) {
      const r = s.rng.next();
      s.items.push({ id: s.next++, kind: r < 0.2 ? 'health' : r < 0.3 ? 'pii' : r < 0.36 ? 'err' : 'span', stage: 0, p: 0 });
      s.c.recv++;
    }
    const over = cfg.memLimit && s.queue > 1500;
    for (const it of s.items) {
      if (it.dropped) { it.p += 0.2; continue; }
      it.p += 0.12;
      if (it.p >= 1) {
        it.p = 0;
        it.stage++; // now arrived at STAGES[it.stage]
        if (it.stage === 2 && over) { it.dropped = 'refused (memory_limiter)'; s.c.refused++; }
        if (it.stage === 3 && cfg.filterHealth && it.kind === 'health') { it.dropped = 'filtered'; s.c.filtered++; }
        if (it.stage === 4 && cfg.redact && it.kind === 'pii') { it.kind = 'span'; s.c.redacted++; }
        if (it.stage === 5) {
          if (cfg.batch) s.batchBuf++;
          else s.c.batches++;
          if (cfg.backendDown) s.queue++;
          else s.c.exported++;
        }
      }
    }
    if (cfg.batch && s.batchBuf >= 20) { s.c.batches++; s.batchBuf = 0; }
    if (!cfg.backendDown && s.queue > 0) { const k = Math.min(s.queue, 80); s.queue -= k; s.c.exported += k; }
    if (s.queue > 2000) { s.c.failed += s.queue - 2000; s.queue = 2000; }
    s.c.queued = s.queue;
    s.items = s.items.filter((it) => it.stage < 5 && !(it.dropped && it.p > 1));
    force((x) => x + 1);
  }, 100);
  const set = (patch: Partial<typeof cfg>) => { setCfg({ ...cfg, ...patch }); markExperiment('collector-pipeline'); };
  const s = st.current;
  const stages = ['app', 'recv', 'mem', 'filter', 'attrs', 'batch'];
  const X = [60, 200, 330, 460, 590, 720];
  const nodes: FNode[] = [
    { id: 'app', x: X[0], y: 150, w: 110, label: 'Apps (SDK)', color: '#22d3ee', state: 'active' },
    { id: 'recv', x: X[1], y: 150, w: 110, label: 'otlp receiver', sub: ':4317 / :4318', color: '#2fbf71', state: 'active' },
    { id: 'mem', x: X[2], y: 150, w: 120, label: 'memory_limiter', color: '#2fbf71', state: cfg.memLimit ? (s.queue > 1500 ? 'warn' : 'active') : 'dim' },
    { id: 'filter', x: X[3], y: 150, w: 110, label: 'filter', sub: 'drop /health', color: '#2fbf71', state: cfg.filterHealth ? 'active' : 'dim' },
    { id: 'attrs', x: X[4], y: 150, w: 120, label: 'attributes', sub: 'delete user.email', color: '#2fbf71', state: cfg.redact ? 'active' : 'dim' },
    { id: 'batch', x: X[5], y: 150, w: 110, label: 'batch', sub: cfg.batch ? `buffer ${s.batchBuf}/20` : 'off', color: '#2fbf71', state: cfg.batch ? 'active' : 'dim' },
    { id: 'tempo', x: 880, y: 70, w: 120, label: 'Tempo', color: '#38bdf8', state: cfg.backendDown ? 'error' : 'done', badge: cfg.backendDown ? 'down' : undefined, badgeColor: '#f0524d' },
    { id: 'dd', x: 880, y: 230, w: 120, label: 'Datadog', color: '#8b5cf6', state: cfg.dd ? (cfg.backendDown ? 'error' : 'done') : 'dim' },
  ];
  const edges = [...stages.slice(1).map((id, i) => ({ from: stages[i], to: id })), { from: 'batch', to: 'tempo' }, ...(cfg.dd ? [{ from: 'batch', to: 'dd' }] : [])];
  const color = (k: Item['kind']) => (k === 'health' ? '#64748b' : k === 'pii' ? '#f472b6' : k === 'err' ? '#f0524d' : '#22d3ee');
  const packets: FPacket[] = s.items.slice(-120).map((it): FPacket =>
    it.dropped
      ? { from: stages[it.stage - 1], to: stages[it.stage], p: 1, color: '#f0524d', label: it.p < 0.4 ? '✕ ' + it.dropped : undefined }
      : { from: stages[it.stage], to: stages[it.stage + 1], p: it.p, color: color(it.kind) },
  );
  return (
    <div className="card overflow-hidden">
      <div className="grid gap-3 p-3 lg:grid-cols-[1fr_280px]">
        <div>
          <SvgFlow nodes={nodes} edges={edges} packets={packets} width={960} height={300} />
          <div className="flex flex-wrap gap-3 text-[11px] text-muted px-1">
            <span><span style={{ color: '#22d3ee' }}>●</span> normal span</span>
            <span><span style={{ color: '#f0524d' }}>●</span> error span</span>
            <span><span style={{ color: '#64748b' }}>●</span> health-check span</span>
            <span><span style={{ color: '#f472b6' }}>●</span> span with user.email (PII)</span>
          </div>
          <div className="mt-2 grid grid-cols-4 gap-2 text-center text-[12px]">
            {[['received', s.c.recv], ['filtered', s.c.filtered], ['PII redacted', s.c.redacted], ['refused (mem)', s.c.refused], ['exported', s.c.exported], ['export batches', s.c.batches], ['retry queue', s.c.queued], ['dropped (queue full)', s.c.failed]].map(([k, v]) => (
              <div key={k as string} className="rounded-lg border border-line p-1.5"><div className="mono text-[15px] font-bold">{(v as number).toLocaleString()}</div><div className="text-faint">{k}</div></div>
            ))}
          </div>
        </div>
        <div className="space-y-3 text-[12.5px]">
          <Slider label="Incoming spans" value={cfg.rate} min={5} max={120} onChange={(v) => set({ rate: v })} format={(v) => `${v * 10}/s (scaled)`} />
          <Toggle checked={cfg.memLimit} onChange={(v) => set({ memLimit: v })} label="memory_limiter" />
          <Toggle checked={cfg.filterHealth} onChange={(v) => set({ filterHealth: v })} label="filter: drop health checks" />
          <Toggle checked={cfg.redact} onChange={(v) => set({ redact: v })} label="attributes: delete user.email" />
          <Toggle checked={cfg.batch} onChange={(v) => set({ batch: v })} label="batch (20 per request)" />
          <Toggle checked={cfg.dd} onChange={(v) => set({ dd: v })} label="also export to Datadog (fan-out)" />
          <Toggle checked={cfg.backendDown} onChange={(v) => set({ backendDown: v })} label={<span className="text-bad">Backend outage</span>} />
          <div className="text-muted">
            {cfg.backendDown ? 'Exporters retry; data waits in the sending queue (max 2000 here). When it is full, spans are dropped. memory_limiter starts refusing new data so the Collector does not OOM.' : 'Turn off the filter to see storage cost rise by ~20%; turn off redaction to see PII reach the backend.'}
          </div>
        </div>
      </div>
    </div>
  );
}

export default function OpenTelemetryModule() {
  return (
    <div>
      <SectionTitle>What OpenTelemetry is (and is not)</SectionTitle>
      <div className="grid gap-3 md:grid-cols-2">
        <Callout kind="tip" title="It is">
          A CNCF standard for <b>producing and transporting</b> telemetry: APIs, SDKs, automatic instrumentation, the OTLP protocol, semantic conventions and the Collector, for traces, metrics and logs in every major language.
        </Callout>
        <Callout kind="warn" title="It is not">
          A backend. OTel does not store or visualise anything. You still need Jaeger/Tempo, Prometheus, Elasticsearch/Loki, Datadog, Honeycomb and so on. Its value is that you instrument once and can switch or combine backends.
        </Callout>
      </div>

      <SectionTitle sub="Click any component">Lab: OpenTelemetry architecture</SectionTitle>
      <Architecture />

      <SectionTitle sub="Watch spans flow through receivers, processors and exporters. Toggle processors and simulate an outage.">Lab: Collector pipeline</SectionTitle>
      <SimNote />
      <div className="mt-3"><CollectorPipeline /></div>

      <SectionTitle>OTLP: gRPC vs HTTP</SectionTitle>
      <div className="card overflow-x-auto">
        <table className="lab-table">
          <thead><tr><th></th><th>OTLP/gRPC</th><th>OTLP/HTTP</th></tr></thead>
          <tbody>
            <tr><td>Port</td><td className="mono">4317</td><td className="mono">4318 (/v1/traces, /v1/metrics, /v1/logs)</td></tr>
            <tr><td>Encoding</td><td>Protobuf over HTTP/2</td><td>Protobuf (default) or JSON over HTTP/1.1 or 2</td></tr>
            <tr><td>Good for</td><td>Service-to-Collector inside the cluster; efficient streaming</td><td>Browsers, serverless, proxies and LBs that do not handle gRPC well</td></tr>
            <tr><td>Config</td><td className="mono text-[12px]">OTEL_EXPORTER_OTLP_PROTOCOL=grpc</td><td className="mono text-[12px]">OTEL_EXPORTER_OTLP_PROTOCOL=http/protobuf</td></tr>
          </tbody>
        </table>
      </div>

      <SectionTitle>Deployment patterns</SectionTitle>
      <div className="grid gap-3 md:grid-cols-3 text-[12.5px]">
        <div className="card p-3"><Badge tone="sky">Agent</Badge><p className="mt-1 text-muted">A Collector per node (DaemonSet) or sidecar. Apps send to localhost; the agent adds host/k8s metadata and buffers locally.</p></div>
        <div className="card p-3"><Badge tone="violet">Gateway</Badge><p className="mt-1 text-muted">A central, scalable Collector deployment for tail sampling, redaction, routing and credentials. Use a load-balancing exporter keyed on trace ID.</p></div>
        <div className="card p-3"><Badge tone="ok">Both</Badge><p className="mt-1 text-muted">Agents → gateway → backends. This is the common production setup.</p></div>
      </div>

      <SectionTitle>Semantic conventions</SectionTitle>
      <CodeBlock
        lang="yaml"
        title="the same attribute names everywhere, so dashboards and queries work across services and vendors"
        code={`resource:   service.name, service.version, deployment.environment.name, k8s.pod.name, host.name
http:       http.request.method, http.route, http.response.status_code, url.full, server.address
database:   db.system, db.namespace, db.operation.name, db.query.text
messaging:  messaging.system, messaging.destination.name, messaging.operation.type
errors:     error.type, exception.type, exception.message, exception.stacktrace`}
      />

      <SectionTitle>Code: a Collector configuration</SectionTitle>
      <CodeRef id="otel-collector" />
    </div>
  );
}
