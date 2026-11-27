import { useEffect, useMemo, useState } from 'react';
import { Pause, Play, RotateCcw, Zap } from 'lucide-react';
import { Callout, SectionTitle, SimNote, Badge } from '../components/ui';
import { ServiceMap } from '../components/diagram/ServiceMap';
import { StatTile } from '../components/metrics/TimeChart';
import { useEngine } from '../sim/useEngine';
import { DEFAULT_CONFIG, type SimConfig } from '../sim/engine';
import { fmtMs } from '../sim/traceUtils';
import { useProgress } from '../store/progress';

type Fault = 'none' | 'inventory-down' | 'payment-latency' | 'errors' | 'payment-down' | 'restart';
const FAULTS: { id: Fault; label: string; desc: string }[] = [
  { id: 'none', label: 'Healthy', desc: 'Normal traffic: 20 req/s.' },
  { id: 'inventory-down', label: 'Failed dependency', desc: 'inventory-service returns 503. The order-service → inventory-service edge turns red and errors propagate up to the gateway.' },
  { id: 'payment-latency', label: 'Increased latency', desc: 'The external payment processor slows to ~2.2 s. Edge p95 grows along order-service → payment-service → payment processor.' },
  { id: 'errors', label: 'Errors in order-service', desc: 'A bad deploy: 15% of orders throw. The red is on order-service itself, not on its outgoing edges.' },
  { id: 'payment-down', label: 'Downstream timeout', desc: 'The payment processor refuses connections. Retries triple the traffic on the payment-service → processor edge, and every attempt fails.' },
  { id: 'restart', label: 'Service restart', desc: 'payment-service pods restart for ~15 s: no spans from it at all (node shown down). Callers see connection errors.' },
];

function configFor(f: Fault, restarting: boolean): SimConfig {
  const c: SimConfig = { ...DEFAULT_CONFIG, faults: {} };
  if (f === 'inventory-down') c.faults = { inventoryDown: true };
  if (f === 'payment-latency') c.paymentMs = 2200;
  if (f === 'errors') c.errorPct = 15;
  if (f === 'payment-down' || (f === 'restart' && restarting)) c.faults = { paymentDown: true };
  return c;
}

/** dependency discovery: count parent-service → child-service pairs in recent spans */
function discover(spans: { service: string; parentSpanId?: string; spanId: string }[]) {
  const byId = new Map(spans.map((s) => [s.spanId, s.service]));
  const pairs = new Map<string, number>();
  for (const s of spans) {
    const p = s.parentSpanId ? byId.get(s.parentSpanId) : undefined;
    if (p && p !== s.service) pairs.set(`${p} → ${s.service}`, (pairs.get(`${p} → ${s.service}`) ?? 0) + 1);
  }
  return [...pairs.entries()].sort((a, b) => b[1] - a[1]);
}

export default function ServiceMaps() {
  const { markExperiment } = useProgress();
  const [fault, setFault] = useState<Fault>('none');
  const [restarting, setRestarting] = useState(false);
  useEffect(() => {
    if (fault !== 'restart') return;
    setRestarting(true);
    const id = setTimeout(() => setRestarting(false), 15000);
    return () => clearTimeout(id);
  }, [fault]);
  const cfg = useMemo(() => configFor(fault, restarting), [fault, restarting]);
  const { engine, running, setRunning, reset } = useEngine(cfg, { seed: 23, maxTraces: 300, maxLogs: 300 });
  const pts = engine.points.slice(-8); // last ~2 minutes of scrapes → edge stats
  const last = engine.points[engine.points.length - 1];
  const down = fault === 'restart' && restarting ? ['payment-service'] : fault === 'payment-down' ? ['payment-processor'] : [];
  const pairs = useMemo(() => discover(engine.traceList().slice(-60).flatMap((t) => t.spans)), [engine, last?.t]); // eslint-disable-line react-hooks/exhaustive-deps
  return (
    <div>
      <SectionTitle>How a service map is built</SectionTitle>
      <p className="text-[13.5px] text-muted leading-relaxed">
        Nobody draws it by hand. The backend looks at every span and its parent. When a span from <b className="text-ink">order-service</b> has a child span from <b className="text-ink">payment-service</b>, that is an edge order-service → payment-service. CLIENT spans to un-instrumented systems (PostgreSQL, Redis, the payment processor API) add <i>virtual</i> nodes using{' '}
        <code>db.system</code> or <code>server.address</code>. Counting those edges per minute gives request rate; status and duration give error rate and latency per edge. The map is a live aggregate of your traces (or of span metrics derived from them).
      </p>

      <SectionTitle sub="Inject a failure and watch nodes and edges change. Edge labels show req/s, error % and p95 over the last ~2 minutes.">Lab: live service map</SectionTitle>
      <SimNote />
      <div className="my-3 flex flex-wrap items-center gap-1.5">
        {FAULTS.map((f) => (
          <button key={f.id} className={`btn btn-sm ${fault === f.id ? (f.id === 'none' ? 'btn-active' : 'btn-danger') : ''}`} onClick={() => { setFault(f.id); markExperiment('service-map-sim'); }}>
            {f.id !== 'none' && <Zap size={12} />} {f.label}
          </button>
        ))}
        <span className="ml-auto flex gap-1">
          <button className="btn btn-sm" onClick={() => setRunning(!running)}>{running ? <Pause size={13} /> : <Play size={13} />}</button>
          <button className="btn btn-sm" onClick={reset}><RotateCcw size={13} /></button>
        </span>
      </div>
      <div className="mb-3 text-[12.5px]">
        <Badge tone={fault === 'none' ? 'ok' : 'bad'}>{FAULTS.find((f) => f.id === fault)!.label}</Badge> <span className="text-muted">{FAULTS.find((f) => f.id === fault)!.desc}</span>
        {fault === 'restart' && <span className="ml-2 text-warn">{restarting ? 'Pods restarting…' : 'Back up. Edges recover over the next scrapes.'}</span>}
      </div>
      <div className="grid gap-3 xl:grid-cols-[1fr_300px]">
        <ServiceMap points={pts} height={520} down={down} />
        <div className="space-y-3">
          <div className="grid grid-cols-2 gap-2">
            <StatTile label="Gateway req/s" value={(last?.rps ?? 0).toFixed(1)} />
            <StatTile label="Gateway errors" value={(last?.errorPct ?? 0).toFixed(1)} unit="%" tone={(last?.errorPct ?? 0) > 2 ? 'bad' : 'ok'} />
            <StatTile label="Gateway p95" value={fmtMs(last?.p95 ?? 0)} tone={(last?.p95 ?? 0) > 1000 ? 'warn' : undefined} />
            <StatTile label="Retries/s" value={(last?.retriesPerSec ?? 0).toFixed(1)} tone={(last?.retriesPerSec ?? 0) > 1 ? 'warn' : undefined} />
          </div>
          <div className="card p-3">
            <div className="label mb-1">Dependencies discovered from the last 60 traces</div>
            <table className="w-full text-[12px]">
              <tbody>
                {pairs.map(([k, n]) => (
                  <tr key={k} className="border-b border-line/50"><td className="py-0.5 mono">{k}</td><td className="text-right mono text-muted">{n}</td></tr>
                ))}
              </tbody>
            </table>
            <p className="mt-1 text-[11px] text-faint">parent service → child service, counted from span parent IDs</p>
          </div>
        </div>
      </div>
      <div className="mt-3 grid gap-3 md:grid-cols-2">
        <Callout kind="tip" title="Reading the map during an incident">
          Find the <b>deepest</b> red or slow node. Its callers turn red too (error propagation), but they are victims, not the cause. Compare edge p95 to node p95: a slow edge with a fast callee node usually means network or queueing between them.
        </Callout>
        <Callout kind="warn" title="Limits">
          Uninstrumented services and lost context leave holes or create fake roots. Low sampling rates make rare edges disappear. Maps based on span metrics (computed before sampling) are more accurate than maps based on stored traces.
        </Callout>
      </div>
    </div>
  );
}
