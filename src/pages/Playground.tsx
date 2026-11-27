import { useEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import { Pause, Play, RotateCcw, RefreshCw, ShoppingCart, GitBranch, ScrollText, LineChart } from 'lucide-react';
import { Badge, PageHeader, SimNote, Slider, Tabs, Toggle } from '../components/ui';
import { StatTile, TimeChart } from '../components/metrics/TimeChart';
import { LogExplorer, LogTerminal } from '../components/logs/LogViews';
import { TraceExplorer } from '../components/trace/TraceExplorer';
import { ServiceMap } from '../components/diagram/ServiceMap';
import { useEngine } from '../sim/useEngine';
import { DEFAULT_CONFIG, PRODUCTS, type RequestResult, type SimConfig } from '../sim/engine';
import { fmtMs, fmtTime } from '../sim/traceUtils';
import type { LogRecord, Trace } from '../sim/types';
import { useProgress } from '../store/progress';

type View = 'metrics' | 'logs' | 'traces' | 'map';

const PRESETS: { label: string; patch: Partial<SimConfig> }[] = [
  { label: 'Healthy', patch: {} },
  { label: 'Slow payment processor', patch: { paymentMs: 2400 } },
  { label: 'Payment timeouts', patch: { paymentMs: 2600, paymentTimeoutMs: 2000 } },
  { label: 'Payment processor outage', patch: { faults: { paymentDown: true } } },
  { label: 'Inventory down', patch: { faults: { inventoryDown: true } } },
  { label: 'HTTP 500s (bad deploy)', patch: { errorPct: 12 } },
  { label: 'Slow DB query', patch: { dbMs: 1200 } },
  { label: 'High API latency', patch: { orderMs: 900, authMs: 250 } },
  { label: 'Pool exhaustion', patch: { dbMs: 450, dbPoolSize: 6, rps: 40 } },
  { label: 'GC pressure', patch: { memoryPct: 95 } },
  { label: 'CPU saturation', patch: { cpuPct: 95 } },
  { label: 'Traffic spike', patch: { rps: 110 } },
  { label: 'Lost context', patch: { faults: { contextLoss: true } } },
  { label: 'Log shipper down', patch: { faults: { collectorDown: ['order-service'] } } },
  { label: 'Queue backlog', patch: { asyncEvents: true, consumerRate: 8 } },
];

function Group({ title, children }: { title: string; children: ReactNode }) {
  return (
    <div className="space-y-2.5 border-b border-line pb-3 last:border-0">
      <div className="label">{title}</div>
      {children}
    </div>
  );
}

/** One tracked order, followed into all three signals. */
function FollowOrder({ r, done, stored, onTrace, onLogs, onMetrics }: { r: RequestResult; done: boolean; stored: number; onTrace: () => void; onLogs: () => void; onMetrics: () => void }) {
  const hop = (svc: string, kind = 'SERVER') => r.spans.find((s) => s.service === svc && s.kind === kind);
  const parts = [
    ['auth', hop('auth-service')],
    ['payment', hop('payment-service')],
    ['inventory', hop('inventory-service')],
    ['database', r.spans.find((s) => s.attributes['db.system'] === 'postgresql')],
  ] as const;
  const ok = r.status < 500;
  return (
    <div className="mt-2 grid gap-3 text-[12px] lg:grid-cols-[minmax(0,1.2fr)_minmax(0,1fr)]">
      <div className="space-y-1.5 min-w-0">
        <div className="flex flex-wrap items-center gap-2">
          <span className="mono font-semibold">{r.orderId}</span>
          <span className="text-muted">{r.customerId} · {PRODUCTS[r.sku]}</span>
          {!done ? <Badge tone="warn">in flight…</Badge> : <Badge tone={ok ? 'ok' : 'bad'}>HTTP {r.status} · {fmtMs(r.end - r.start)}</Badge>}
        </div>
        <div className="mono text-faint"><span className="break-all">trace_id <span className="text-accent">{r.traceId}</span></span> · <span className="whitespace-nowrap">request_id {r.requestId}</span></div>
        <div className="flex flex-wrap gap-x-3 gap-y-0.5 text-muted">
          {parts.map(([k, sp]) => <span key={k}>{k} <b className="text-ink mono">{sp ? fmtMs(sp.duration) : '—'}</b></span>)}
          {r.paymentAttempts.length > 1 && <span className="text-warn">{r.paymentAttempts.length} payment attempts</span>}
        </div>
        {done && r.extraTraceIds.length > 0 && <div className="text-bad">payment-service did not receive the trace context and started a separate trace {r.extraTraceIds[0].slice(0, 12)}…</div>}
        {done && stored < r.logs.length && <div className="text-bad">Only {stored} of {r.logs.length} log lines reached the log backend (the log shipper is down).</div>}
      </div>
      <div className="space-y-1.5">
        <div className="text-muted">The same order in each signal:</div>
        <div className="flex flex-wrap gap-1.5">
          <button className="btn btn-sm" disabled={!done} onClick={onTrace}><GitBranch size={12} /> Its trace ({r.spans.length} spans)</button>
          <button className="btn btn-sm" disabled={!done} onClick={onLogs}><ScrollText size={12} /> Its logs ({stored})</button>
          <button className="btn btn-sm" disabled={!done} onClick={onMetrics}><LineChart size={12} /> Its metric point</button>
        </div>
        {done && <div className="text-faint">Counted in the scrape after {fmtTime(r.end, false)} as <span className="mono">http_requests_total{'{'}service="api-gateway",status="{r.status}"{'}'}</span> +1, and in the latency histogram.</div>}
      </div>
    </div>
  );
}

export default function Playground() {
  const { markExperiment } = useProgress();
  const [cfg, setCfg] = useState<SimConfig>(DEFAULT_CONFIG);
  const [view, setView] = useState<View>('metrics');
  const { engine, running, setRunning, speed, setSpeed, reset } = useEngine(cfg, { seed: 99, maxTraces: 400, maxLogs: 3000, maxSimRps: 30 });
  const set = (patch: Partial<SimConfig>) => {
    setCfg((c) => ({ ...c, ...patch }));
    markExperiment('playground');
  };
  const setFault = (patch: SimConfig['faults']) => set({ faults: { ...cfg.faults, ...patch } });

  // The explorers work on a snapshot so lists don't jump while you read them. A snapshot is taken when you
  // open a view, follow a link, or press "Refresh snapshot".
  const [snap, setSnap] = useState<{ traces: Trace[]; logs: LogRecord[]; at: number }>({ traces: [], logs: [], at: 0 });
  // The tracked order is pinned: the engine keeps only the most recent traces and logs, so without this
  // a busy simulation could evict it before you open it.
  const [tracked, setTracked] = useState<RequestResult | null>(null);
  const pinned = useRef<{ id?: string; trace?: Trace; logs: LogRecord[] }>({ logs: [] });
  if (tracked) {
    if (pinned.current.id !== tracked.traceId) pinned.current = { id: tracked.traceId, logs: [] };
    const tr = engine.traces.get(tracked.traceId);
    if (tr && engine.now >= tracked.end) pinned.current.trace = tr;
    const ls = engine.logs.filter((l) => l.requestId === tracked.requestId);
    if (ls.length > pinned.current.logs.length) pinned.current.logs = ls;
  }
  const takeSnap = () => {
    const traces = engine.traceList().slice();
    const logs = engine.logs.slice();
    const pin = pinned.current;
    if (pin.trace && !traces.some((t) => t.traceId === pin.id)) traces.push(pin.trace);
    const have = new Set(logs);
    const missing = pin.logs.filter((l) => !have.has(l));
    if (missing.length) logs.unshift(...missing);
    setSnap({ traces, logs, at: Date.now() });
  };
  useEffect(takeSnap, [view]); // eslint-disable-line react-hooks/exhaustive-deps
  const [traceId, setTraceId] = useState<string | undefined>();
  const [showCtl, setShowCtl] = useState(true);
  // the trace explorer needs the full width: controls collapse there unless asked for
  const wide = view === 'traces' && !showCtl;
  useEffect(() => setShowCtl(view !== 'traces'), [view]);
  const toTrace = (id: string) => {
    takeSnap();
    setTraceId(id);
    setView('traces');
  };
  const [logQuery, setLogQuery] = useState('');
  const placeOrder = () => {
    const r = engine.placeOrder();
    // when paused, advance just far enough for the order to finish and be scraped
    if (!running) engine.advance(Math.ceil((r.end - engine.now) / 1000) * 1000 + engine.scrapeMs);
    setTracked(r);
    markExperiment('playground');
  };

  const pts = engine.points.slice(-80);
  const last = pts[pts.length - 1];
  const perSec = engine.scrapeMs / 1000;
  const data = useMemo(
    () =>
      pts.map((p) => ({
        t: p.t, rps: p.rps, err: p.errorPct, p50: p.p50, p95: p.p95, p99: p.p99,
        order: p.svc['order-service']?.p95 ?? 0, payment: p.svc['payment-service']?.p95 ?? 0, inventory: p.svc['inventory-service']?.p95 ?? 0,
        cpu: p.cpu, heap: p.heap, gc: p.gcMsPerSec, active: p.dbActive, pending: p.dbPending, threads: p.threadsBusy,
        retries: p.retriesPerSec, timeouts: p.paymentTimeoutsPerSec, lag: p.queueDepth,
        logs: p.logsPerSec, errLogs: p.logsByLevel.ERROR / perSec, warnLogs: p.logsByLevel.WARN / perSec, traces: p.tracesPerSec,
      })),
    [pts, perSec],
  );
  const down = [...(cfg.faults.inventoryDown ? ['inventory-service'] : []), ...(cfg.faults.paymentDown ? ['payment-processor'] : [])];

  return (
    <div>
      <PageHeader
        eyebrow="Interactive"
        title="Observability Playground"
        desc="One simulated platform, four views. Change the traffic, latencies, errors and resources, or inject faults, and watch the same requests appear consistently as metrics, logs, traces and the service map."
      />
      <SimNote>Every number, log line and span on this page comes from one in-browser engine. A trace ID you click in a log line opens that trace, and the request rates match across views.</SimNote>

      <div className={`mt-4 grid gap-4 ${wide ? '' : 'xl:grid-cols-[300px_1fr]'}`}>
        <aside className={`${wide ? 'hidden' : ''} card h-fit space-y-3 p-3 xl:sticky xl:top-4 xl:max-h-[calc(100vh-2rem)] xl:overflow-y-auto`}>
          <div className="flex items-center gap-1.5">
            <button className="btn btn-sm btn-primary" onClick={() => setRunning(!running)}>{running ? <Pause size={13} /> : <Play size={13} />} {running ? 'Pause' : 'Run'}</button>
            <button className="btn btn-sm" onClick={() => { reset(); setCfg(DEFAULT_CONFIG); }}><RotateCcw size={13} /> Reset</button>
            <select className="select !py-1 text-[12px]" value={speed} onChange={(e) => setSpeed(Number(e.target.value))} aria-label="Simulation speed">
              {[0.5, 1, 2, 4, 8].map((s) => <option key={s} value={s}>{s}× speed</option>)}
            </select>
          </div>
          <Group title="Scenarios">
            <div className="flex flex-wrap gap-1">
              {PRESETS.map((p) => (
                <button key={p.label} className="btn btn-sm" onClick={() => (p.label === 'Healthy' ? set({ ...DEFAULT_CONFIG }) : set({ ...p.patch, faults: { ...cfg.faults, ...(p.patch.faults ?? {}) } }))}>{p.label}</button>
              ))}
            </div>
          </Group>
          <Group title="Traffic">
            <Slider label="Request rate" value={cfg.rps} min={1} max={150} onChange={(v) => set({ rps: v })} format={(v) => `${v} req/s`} />
          </Group>
          <Group title="Latency (per hop)">
            <Slider label="Auth service" value={cfg.authMs} min={5} max={1000} step={5} onChange={(v) => set({ authMs: v })} format={(v) => `${v} ms`} />
            <Slider label="Order Service (own work)" value={cfg.orderMs} min={5} max={1500} step={5} onChange={(v) => set({ orderMs: v })} format={(v) => `${v} ms`} />
            <Slider label="External payment processor" value={cfg.paymentMs} min={20} max={5000} step={10} onChange={(v) => set({ paymentMs: v })} format={(v) => `${v} ms`} />
            <Slider label="Inventory service" value={cfg.inventoryMs} min={5} max={1500} step={5} onChange={(v) => set({ inventoryMs: v })} format={(v) => `${v} ms`} />
            <Slider label="Database query" value={cfg.dbMs} min={2} max={2000} step={2} onChange={(v) => set({ dbMs: v })} format={(v) => `${v} ms`} />
          </Group>
          <Group title="Errors & resilience">
            <Slider label="order-service exceptions" value={cfg.errorPct} min={0} max={50} step={0.5} onChange={(v) => set({ errorPct: v })} format={(v) => `${v}%`} />
            <Slider label="Payment processor 503s" value={cfg.paymentErrorPct} min={0} max={60} onChange={(v) => set({ paymentErrorPct: v })} format={(v) => `${v}%`} />
            <Slider label="Payment client timeout" value={cfg.paymentTimeoutMs} min={250} max={6000} step={250} onChange={(v) => set({ paymentTimeoutMs: v })} format={(v) => `${v} ms`} />
            <Slider label="Retries" value={cfg.retries} min={0} max={5} onChange={(v) => set({ retries: v })} />
          </Group>
          <Group title="Resources (order-service)">
            <Slider label="Baseline CPU" value={cfg.cpuPct} min={5} max={99} onChange={(v) => set({ cpuPct: v })} format={(v) => `${v}%`} />
            <Slider label="Heap occupancy" value={cfg.memoryPct} min={20} max={99} onChange={(v) => set({ memoryPct: v })} format={(v) => `${v}%`} />
            <Slider label="DB pool size" value={cfg.dbPoolSize} min={1} max={50} onChange={(v) => set({ dbPoolSize: v })} />
          </Group>
          <Group title="Async">
            <Toggle checked={cfg.asyncEvents} onChange={(v) => set({ asyncEvents: v })} label="Publish order-events to Kafka" />
            {cfg.asyncEvents && <Slider label="notification-service capacity" value={cfg.consumerRate} min={1} max={150} onChange={(v) => set({ consumerRate: v })} format={(v) => `${v} msg/s`} />}
          </Group>
          <Group title="Faults">
            <Toggle checked={!!cfg.faults.paymentDown} onChange={(v) => setFault({ paymentDown: v })} label="External payment processor down" />
            <Toggle checked={!!cfg.faults.inventoryDown} onChange={(v) => setFault({ inventoryDown: v })} label="Inventory returns 503" />
            <Toggle checked={!!cfg.faults.contextLoss} onChange={(v) => setFault({ contextLoss: v })} label="payment-service loses trace context" />
            <Toggle checked={!!cfg.faults.inventoryUninstrumented} onChange={(v) => setFault({ inventoryUninstrumented: v })} label="inventory-service has no tracing agent" />
            <Toggle checked={!!cfg.faults.collectorDown?.length} onChange={(v) => setFault({ collectorDown: v ? ['order-service'] : [] })} label="Fluent Bit down on order-service" />
          </Group>
        </aside>

        <div className="min-w-0 space-y-3">
          <div className="grid grid-cols-2 gap-2 md:grid-cols-3 2xl:grid-cols-6">
            <StatTile label="Requests/s" value={(last?.rps ?? 0).toFixed(1)} spark={data.map((d) => d.rps)} />
            <StatTile label="Error rate" value={(last?.errorPct ?? 0).toFixed(2)} unit="%" tone={(last?.errorPct ?? 0) > 2 ? 'bad' : 'ok'} spark={data.map((d) => d.err)} />
            <StatTile label="p95" value={fmtMs(last?.p95 ?? 0)} tone={(last?.p95 ?? 0) > 1000 ? 'warn' : undefined} spark={data.map((d) => d.p95)} />
            <StatTile label="Traces/s" value={(last?.tracesPerSec ?? 0).toFixed(1)} spark={data.map((d) => d.traces)} />
            <StatTile label="Logs/s" value={(last?.logsPerSec ?? 0).toFixed(0)} spark={data.map((d) => d.logs)} />
            <StatTile label="DB pending" value={(last?.dbPending ?? 0).toFixed(0)} tone={(last?.dbPending ?? 0) > 0.5 ? 'bad' : undefined} spark={data.map((d) => d.pending)} />
          </div>
          <div className="card border-accent/40 p-3">
            <div className="flex flex-wrap items-center gap-2">
              <button className="btn btn-primary btn-sm" onClick={placeOrder}><ShoppingCart size={13} /> Place an order</button>
              <span className="text-[12px] text-muted">Sends one request through Customer → API Gateway → Order Service → Payment / Inventory → Database, then follow that exact request in the metrics, logs and trace. Try it with a fault switched on.</span>
            </div>
            {tracked && (
              <FollowOrder
                r={tracked}
                done={!!pinned.current.trace}
                stored={pinned.current.logs.length}
                onTrace={() => toTrace(tracked.traceId)}
                onLogs={() => { takeSnap(); setLogQuery(`trace_id:${tracked.traceId}`); setView('logs'); }}
                onMetrics={() => setView('metrics')}
              />
            )}
          </div>
          <div className="flex flex-wrap items-center gap-2">
            <Tabs tabs={[{ id: 'metrics', label: 'Metrics' }, { id: 'logs', label: 'Logs' }, { id: 'traces', label: 'Traces' }, { id: 'map', label: 'Service map' }]} value={view} onChange={setView} />
            {(view === 'logs' || view === 'traces') && (
              <button className="btn btn-sm" onClick={takeSnap}><RefreshCw size={12} /> Refresh snapshot</button>
            )}
            {view === 'traces' && (
              <button className="btn btn-sm" onClick={() => setShowCtl(!showCtl)}>{showCtl ? 'Hide controls' : 'Show controls'}</button>
            )}
            {!running && <Badge tone="warn">paused</Badge>}
          </div>

          {view === 'metrics' && (
            <div className="grid gap-3 md:grid-cols-2">
              <TimeChart title="Request rate (req/s)" data={data} series={[{ key: 'rps', label: 'gateway', color: '#38bdf8' }]} height={150} marker={tracked && tracked.end >= (pts[0]?.t ?? 0) ? tracked.end : undefined} right={tracked ? <span className="text-[10.5px] text-warn">| your order</span> : undefined} />
              <TimeChart title="Gateway error ratio (%)" data={data} series={[{ key: 'err', label: '5xx %', color: '#f0524d' }]} threshold={2} height={150} digits={2} />
              <TimeChart marker={tracked && tracked.end >= (pts[0]?.t ?? 0) ? tracked.end : undefined} title="Gateway latency (ms)" data={data} series={[{ key: 'p50', label: 'p50', color: '#2fbf71' }, { key: 'p95', label: 'p95', color: '#f5b83d' }, { key: 'p99', label: 'p99', color: '#f0524d' }]} height={150} digits={0} />
              <TimeChart title="p95 by service (ms)" data={data} series={[{ key: 'order', label: 'order-service', color: '#22d3ee' }, { key: 'payment', label: 'payment-service', color: '#f472b6' }, { key: 'inventory', label: 'inventory-service', color: '#2fbf71' }]} height={150} digits={0} />
              <TimeChart title="order-service CPU / heap (%)" data={data} series={[{ key: 'cpu', label: 'cpu', color: '#22d3ee' }, { key: 'heap', label: 'heap', color: '#a78bfa' }]} domain={[0, 100]} height={150} digits={0} />
              <TimeChart title="GC pause (ms/s) · busy threads" data={data} series={[{ key: 'gc', label: 'gc ms/s', color: '#f472b6' }, { key: 'threads', label: 'threads', color: '#f5b83d' }]} height={150} digits={0} />
              <TimeChart title="DB pool: active / pending" data={data} series={[{ key: 'active', label: 'active', color: '#2fbf71' }, { key: 'pending', label: 'pending', color: '#f0524d' }]} height={150} digits={0} />
              <TimeChart title="Payment retries & timeouts (/s) · Kafka lag" data={data} series={[{ key: 'retries', label: 'retries/s', color: '#f5b83d' }, { key: 'timeouts', label: 'timeouts/s', color: '#f0524d' }, { key: 'lag', label: 'lag', color: '#94a3b8' }]} height={150} digits={1} />
              <TimeChart title="Log lines by level (/s)" data={data} series={[{ key: 'errLogs', label: 'ERROR', color: '#f0524d' }, { key: 'warnLogs', label: 'WARN', color: '#f5b83d' }]} height={150} digits={1} />
              <TimeChart title="Traces completed (/s)" data={data} series={[{ key: 'traces', label: 'traces/s', color: '#a78bfa' }]} height={150} digits={1} />
            </div>
          )}
          {view === 'logs' && (
            <div className="space-y-3">
              <LogTerminal logs={engine.logs.slice(-300)} height={240} title="live tail (all services)" onTrace={toTrace} />
              <div className="text-[12px] text-muted">Search a snapshot of the stored logs ({snap.logs.length.toLocaleString()} lines):</div>
              <LogExplorer key={logQuery} logs={snap.logs} height={360} onTrace={toTrace} initialQuery={logQuery} />
            </div>
          )}
          {view === 'traces' && <TraceExplorer key={(traceId ?? '') + snap.at} traces={snap.traces} initialTraceId={traceId} />}
          {view === 'map' && <ServiceMap points={pts.slice(-8)} height={540} down={down} />}
        </div>
      </div>
    </div>
  );
}
