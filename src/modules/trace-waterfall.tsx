import { useMemo } from 'react';
import { Callout, ConceptGrid, SectionTitle, SimNote } from '../components/ui';
import { TraceExplorer } from '../components/trace/TraceExplorer';
import { canonicalTrace } from '../data/canonical';
import { buildTrace, criticalPath, fmtMs, selfTimes } from '../sim/traceUtils';
import { simulateTimeline, DEFAULT_CONFIG } from '../sim/engine';
import { useProgress } from '../store/progress';
import type { Trace } from '../sim/types';

function samples(): Trace[] {
  const t1 = canonicalTrace();
  t1.title = 'Spec example · slow payment (4.5 s)';
  const seq = buildTrace({
    seed: 21, title: 'Sequential calls (checkout)',
    root: { service: 'api-gateway', name: 'POST /api/v1/checkout', at: 0, dur: 420, children: [
      { service: 'order-service', name: 'POST /checkout', at: 10, dur: 400, children: [
        { service: 'auth-service', name: 'POST /auth/validate', at: 15, dur: 35 },
        { service: 'inventory-service', name: 'POST /inventory/reserve', at: 55, dur: 120, children: [{ service: 'orders-db', name: 'UPDATE shop.stock', kind: 'CLIENT', at: 70, dur: 80 }] },
        { service: 'orders-db', name: 'INSERT shop.orders', kind: 'CLIENT', at: 185, dur: 60 },
        { service: 'payment-service', name: 'POST /payments/capture', at: 250, dur: 150 },
      ] },
    ] },
  })[0];
  const par = buildTrace({
    seed: 22, title: 'Parallel fan-out (checkout summary)',
    root: { service: 'api-gateway', name: 'GET /api/v1/checkout/summary', at: 0, dur: 330, children: [
      { service: 'order-service', name: 'GET /checkout/summary', at: 8, dur: 315, children: [
        { service: 'payment-service', name: 'GET /payments/methods', at: 15, dur: 290 },
        { service: 'inventory-service', name: 'GET /inventory/availability', at: 16, dur: 60 },
        { service: 'orders-db', name: 'SELECT shop.addresses', kind: 'CLIENT', at: 17, dur: 45 },
        { service: 'orders-db', name: 'SELECT shop.promotions', kind: 'CLIENT', at: 18, dur: 70 },
      ] },
    ] },
  })[0];
  const failed = buildTrace({
    seed: 23, title: 'Failed request (inventory 503)',
    root: { service: 'api-gateway', name: 'POST /api/v1/orders', at: 0, dur: 160, status: 'ERROR', msg: 'HTTP 502', attrs: { 'http.response.status_code': 502 }, children: [
      { service: 'order-service', name: 'POST /orders', at: 6, dur: 150, status: 'ERROR', msg: 'InventoryUnavailableException', children: [
        { service: 'auth-service', name: 'POST /auth/validate', at: 10, dur: 30 },
        { service: 'inventory-service', name: 'POST /inventory/reserve', at: 45, dur: 100, status: 'ERROR', msg: 'HTTP 503 Service Unavailable', events: [{ at: 140, name: 'exception', attrs: { 'exception.type': 'ConnectException', 'exception.message': 'inventory-db: connection refused' } }] },
      ] },
    ] },
  })[0];
  const slowDb = buildTrace({
    seed: 24, title: 'Slow database query',
    root: { service: 'api-gateway', name: 'GET /api/v1/orders/history', at: 0, dur: 2650, children: [
      { service: 'order-service', name: 'GET /orders/history', at: 6, dur: 2630, children: [
        { service: 'orders-db', name: 'SELECT shop.orders WHERE customer_id=?', kind: 'CLIENT', at: 20, dur: 2550, attrs: { 'db.system': 'postgresql', 'db.query.text': 'SELECT * FROM shop.orders WHERE customer_id = ? ORDER BY created_at DESC', 'db.response.returned_rows': 48211 } },
      ] },
    ] },
  })[0];
  return [t1, seq, par, failed, slowDb];
}

function SelfTimeTable() {
  const t = useMemo(() => canonicalTrace(), []);
  const self = selfTimes(t);
  const crit = criticalPath(t);
  return (
    <div className="card overflow-x-auto">
      <table className="lab-table">
        <thead>
          <tr><th>Span</th><th>Duration</th><th>Children cover</th><th>Self time</th><th>On critical path</th></tr>
        </thead>
        <tbody>
          {t.spans.map((s) => (
            <tr key={s.spanId}>
              <td><span className="font-medium">{s.service}</span> <span className="text-muted text-[12px]">{s.name}</span></td>
              <td className="mono">{fmtMs(s.duration)}</td>
              <td className="mono text-muted">{fmtMs(s.duration - (self.get(s.spanId) ?? 0))}</td>
              <td className={`mono ${(self.get(s.spanId) ?? 0) > 300 ? 'text-warn' : ''}`}>{fmtMs(self.get(s.spanId) ?? 0)}</td>
              <td>{crit.has(s.spanId) ? <span className="text-accent">yes</span> : <span className="text-faint">no</span>}</td>
            </tr>
          ))}
        </tbody>
      </table>
      <div className="border-t border-line p-3 text-[12.5px] text-muted">
        Adding up all durations gives {fmtMs(t.spans.reduce((a, s) => a + s.duration, 0))}, but the user waited 4.5 s. Durations nest: the gateway&apos;s 4.5 s <i>includes</i> Order Service&apos;s 4.4 s, which includes Payment Service&apos;s 3.8 s. Self time is what is left after removing the time covered by children, and those self times add up to the root duration.
      </div>
    </div>
  );
}

export default function TraceWaterfallModule() {
  const { markExperiment } = useProgress();
  const traces = useMemo(() => {
    const live = simulateTimeline({ seed: 151, durationSec: 120, config: (t) => ({ ...DEFAULT_CONFIG, paymentMs: t > 60 ? 1500 : 180, errorPct: 2 }), maxSimRps: 4 }).engine.traceList().slice(-40);
    live.forEach((t) => (t.title = t.title ?? 'engine: POST /api/v1/orders'));
    return [...samples(), ...live];
  }, []);
  return (
    <div>
      <SectionTitle>How to read a waterfall</SectionTitle>
      <ConceptGrid
        items={[
          { t: 'Rows = spans', d: 'Indented by depth: a child sits under its parent. Expand or collapse subtrees with the arrow.', c: '#22d3ee' },
          { t: 'Bar position = start', d: 'The x-axis is time since the root started. Bars starting at the same x ran in parallel.', c: '#a78bfa' },
          { t: 'Bar length = duration', d: 'Includes time spent waiting on children. A long parent with a long child usually means the child is the problem.', c: '#f472b6' },
          { t: 'Gaps', d: 'Time in a parent not covered by any child is self time: its own code, GC, locks, or an un-instrumented call.', c: '#f5b83d' },
          { t: 'Colour = service', d: 'Red bars or a red icon mark spans with status ERROR.', c: '#f0524d' },
          { t: 'Critical path', d: 'The chain of spans that determined the end-to-end time. Speeding up anything off this path does not help the user.', c: '#2fbf71' },
        ]}
      />

      <SectionTitle sub="Gateway 4500 ms · Auth 40 ms · Order 4400 ms · Payment 3800 ms · DB 200 ms">Durations vs self time</SectionTitle>
      <SelfTimeTable />
      <div className="mt-3">
        <Callout kind="tip" title="Reading this trace">
          The root takes 4.5 s. Auth is negligible. Order Service takes 4.4 s, but 3.8 s of that is the payment call, so Payment Service (or the external payment processor behind it) is the bottleneck. Order Service&apos;s own 400 ms self time is the second suspect.
        </Callout>
      </div>

      <SectionTitle sub="Five hand-built examples plus 40 traces produced by the shared simulation engine (the payment processor slows down halfway). Filter, sort, click spans, use Compare.">Lab: trace explorer</SectionTitle>
      <SimNote />
      <div className="mt-3" onClickCapture={() => markExperiment('trace-explorer')}>
        <TraceExplorer traces={traces} initialTraceId={traces[0].traceId} />
      </div>
    </div>
  );
}
