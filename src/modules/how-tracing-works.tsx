import { useEffect, useMemo } from 'react';
import { Callout, CodeBlock, ConceptGrid, SectionTitle } from '../components/ui';
import { SvgFlow, type FEdge, type FNode, type FPacket } from '../components/diagram/SvgFlow';
import { useTimeline } from '../animation/useTimeline';
import { PlaybackControls } from '../animation/PlaybackControls';
import { TraceWaterfall } from '../components/trace/TraceWaterfall';
import { IDS, canonicalTrace } from '../data/canonical';
import { SERVICE_INFO } from '../sim/engine';
import { useProgress } from '../store/progress';

type SpanKey = 'gateway' | 'auth' | 'order' | 'payment' | 'db';
const SPAN_IDS: Record<SpanKey, string> = { gateway: IDS.gateway, auth: IDS.auth, order: IDS.order, payment: IDS.payment, db: IDS.db };
const PARENT: Record<SpanKey, string | null> = { gateway: null, auth: IDS.gateway, order: IDS.gateway, payment: IDS.order, db: IDS.order };
const NODE_OF: Record<SpanKey, string> = { gateway: 'gw', auth: 'auth', order: 'order', payment: 'payment', db: 'db' };

interface Step {
  title: string;
  text: string;
  packets: { from: string; to: string; label: string; sub?: string; color?: string; ret?: boolean }[];
  active: string[];
  ctx: { service: string; traceId?: string; spanId?: string; parent?: string | null } | null;
  header?: string;
  open?: SpanKey[];
  end?: SpanKey[];
  exported?: SpanKey[];
}

const tp = (span: string) => `00-${IDS.trace}-${span}-01`;

const STEPS: Step[] = [
  { title: 'User sends a request', text: 'The customer clicks "Place order". The web app sends POST /api/v1/orders. There is no trace context yet: no traceparent header.', packets: [{ from: 'user', to: 'gw', label: 'POST /api/v1/orders', sub: 'no traceparent' }], active: ['user'], ctx: null },
  { title: 'Gateway receives it', text: 'The OTel instrumentation in the gateway runs its extract step and looks for a traceparent header. None is found, so this request starts a new trace.', packets: [], active: ['gw'], ctx: { service: 'api-gateway' }, header: '(no traceparent header)' },
  { title: 'Trace ID and root span are created', text: `The SDK generates a random 128-bit trace ID ${IDS.trace} and a root span ${IDS.gateway} with no parent. The span's start time is recorded and it becomes the "current span" in the gateway's context.`, packets: [], active: ['gw'], ctx: { service: 'api-gateway', traceId: IDS.trace, spanId: IDS.gateway, parent: null }, open: ['gateway'] },
  { title: 'Gateway calls Auth, injecting context', text: "Before the outgoing HTTP call, the inject step writes the current context into a traceparent header: version-traceId-parentSpanId-flags. The parent field is the gateway's span ID.", packets: [{ from: 'gw', to: 'auth', label: 'POST /auth/validate', sub: `traceparent: …${IDS.gateway.slice(-6)}-01` }], active: ['gw', 'auth'], ctx: { service: 'api-gateway', traceId: IDS.trace, spanId: IDS.gateway, parent: null }, header: tp(IDS.gateway) },
  { title: 'Auth continues the trace', text: `Auth extracts the header. It keeps the same trace ID, creates its own span ${IDS.auth}, and sets parentSpanId to ${IDS.gateway}.`, packets: [], active: ['auth'], ctx: { service: 'auth-service', traceId: IDS.trace, spanId: IDS.auth, parent: IDS.gateway }, header: tp(IDS.gateway), open: ['auth'] },
  { title: 'Auth responds and its span ends', text: 'The token is valid. Auth ends its span (40 ms) and hands it to the BatchSpanProcessor, which queues it for export in the background. The response does not wait for export.', packets: [{ from: 'auth', to: 'gw', label: '200 valid', ret: true }], active: ['auth', 'gw'], ctx: { service: 'api-gateway', traceId: IDS.trace, spanId: IDS.gateway, parent: null }, end: ['auth'] },
  { title: 'Gateway calls Order Service', text: "Same trace, new outgoing call. The injected traceparent again carries the gateway's span ID as the parent.", packets: [{ from: 'gw', to: 'order', label: 'POST /orders', sub: `traceparent: …${IDS.gateway.slice(-6)}-01` }], active: ['gw', 'order'], ctx: { service: 'api-gateway', traceId: IDS.trace, spanId: IDS.gateway, parent: null }, header: tp(IDS.gateway) },
  { title: 'Order Service creates a child span', text: `Order Service extracts the context and creates span ${IDS.order} (parent ${IDS.gateway}). Its log lines now include trace_id=${IDS.trace.slice(0, 8)}… span_id=${IDS.order.slice(0, 8)}… via MDC.`, packets: [], active: ['order'], ctx: { service: 'order-service', traceId: IDS.trace, spanId: IDS.order, parent: IDS.gateway }, open: ['order'] },
  { title: 'Order Service calls Payment Service', text: "Order Service is now the caller, so the header carries its span ID. Payment Service creates span " + IDS.payment + ' whose parent is Order Service, not the gateway.', packets: [{ from: 'order', to: 'payment', label: 'POST /payments/authorize', sub: `traceparent: …${IDS.order.slice(-6)}-01` }], active: ['order', 'payment'], ctx: { service: 'payment-service', traceId: IDS.trace, spanId: IDS.payment, parent: IDS.order }, header: tp(IDS.order), open: ['payment'] },
  { title: 'Payment responds after 3.8 s', text: 'The external payment processor was slow. The payment span ends with duration 3800 ms. This one number will explain most of the customer-visible latency.', packets: [{ from: 'payment', to: 'order', label: '200 authorized', sub: '3800 ms', ret: true, color: '#f5b83d' }], active: ['payment', 'order'], ctx: { service: 'order-service', traceId: IDS.trace, spanId: IDS.order, parent: IDS.gateway }, end: ['payment'] },
  { title: 'Order Service writes to the database', text: `The JDBC instrumentation creates a CLIENT span ${IDS.db} for the INSERT (200 ms). The database itself is not instrumented, so this client-side span is all we see of it.`, packets: [{ from: 'order', to: 'db', label: 'INSERT orders' }], active: ['order', 'db'], ctx: { service: 'order-service', traceId: IDS.trace, spanId: IDS.db, parent: IDS.order }, open: ['db'] },
  { title: 'Responses unwind; spans end', text: 'DB returns (span ends), Order Service returns after 4.4 s (span ends), and the gateway answers the customer after 4.5 s and ends the root span.', packets: [{ from: 'order', to: 'gw', label: '201', ret: true }, { from: 'gw', to: 'user', label: '201 order created', sub: '4.5 s', ret: true }], active: ['gw', 'user'], ctx: { service: 'api-gateway', traceId: IDS.trace, spanId: IDS.gateway, parent: null }, end: ['db', 'order', 'gateway'] },
  { title: 'Spans are exported to the Collector', text: 'Every service exports its own finished spans independently, in batches over OTLP, to the OpenTelemetry Collector. The spans arrive out of order and from different machines.', packets: [{ from: 'auth', to: 'otel', label: 'OTLP', color: '#a78bfa' }, { from: 'order', to: 'otel', label: 'OTLP', color: '#a78bfa' }, { from: 'payment', to: 'otel', label: 'OTLP', color: '#a78bfa' }, { from: 'gw', to: 'otel', label: 'OTLP', color: '#a78bfa' }], active: ['otel'], ctx: null, exported: ['gateway', 'auth', 'order', 'payment', 'db'] },
  { title: 'The backend assembles the trace', text: 'The Collector batches and forwards the spans to the tracing backend (Jaeger, Tempo, Datadog). Spans are grouped by trace ID and linked by parentSpanId into a tree, which you see as a waterfall below.', packets: [{ from: 'otel', to: 'backend', label: '5 spans', color: '#a78bfa', sub: `trace ${IDS.trace.slice(0, 8)}…` }], active: ['backend'], ctx: null, exported: ['gateway', 'auth', 'order', 'payment', 'db'] },
];

function stateAt(step: number) {
  const open = new Set<SpanKey>();
  const ended = new Set<SpanKey>();
  const exported = new Set<SpanKey>();
  for (let i = 0; i <= step; i++) {
    STEPS[i].open?.forEach((k) => open.add(k));
    STEPS[i].end?.forEach((k) => {
      open.delete(k);
      ended.add(k);
    });
    STEPS[i].exported?.forEach((k) => exported.add(k));
  }
  return { open, ended, exported };
}

function FourteenSteps() {
  const { markExperiment } = useProgress();
  const tl = useTimeline(STEPS.map((s) => (s.packets.length ? 2600 : 2200)));
  const s = STEPS[tl.step];
  const { open, ended, exported } = stateAt(tl.step);
  const finished = tl.step === STEPS.length - 1;
  useEffect(() => {
    if (finished) markExperiment('tracing-14-steps');
  }, [finished, markExperiment]);
  const pos: Record<string, [number, number, string, string]> = {
    user: [70, 210, 'Customer', '#94a3b8'],
    gw: [240, 210, 'API Gateway', SERVICE_INFO['api-gateway'].color],
    auth: [440, 70, 'Auth Service', SERVICE_INFO['auth-service'].color],
    order: [440, 280, 'Order Service', SERVICE_INFO['order-service'].color],
    payment: [660, 200, 'Payment Service', SERVICE_INFO['payment-service'].color],
    db: [660, 370, 'PostgreSQL', SERVICE_INFO['orders-db'].color],
    otel: [880, 140, 'OTel Collector', '#a78bfa'],
    backend: [880, 320, 'Tracing backend', '#e879f9'],
  };
  const keyOf = Object.fromEntries(Object.entries(NODE_OF).map(([k, v]) => [v, k as SpanKey]));
  const nodes: FNode[] = Object.entries(pos).map(([id, [x, y, label, color]]) => {
    const sk = keyOf[id] as SpanKey | undefined;
    let badge: string | undefined;
    let badgeColor: string | undefined;
    if (sk && open.has(sk)) { badge = `span ${SPAN_IDS[sk].slice(-4)} open`; badgeColor = '#f5b83d'; }
    else if (sk && ended.has(sk)) { badge = exported.has(sk) ? 'exported' : `span ${SPAN_IDS[sk].slice(-4)} ended`; badgeColor = exported.has(sk) ? '#a78bfa' : '#2fbf71'; }
    if (id === 'backend' && tl.step === STEPS.length - 1) { badge = 'trace assembled'; badgeColor = '#e879f9'; }
    return { id, x, y, w: 150, label, color, sub: sk ? SPAN_IDS[sk] : id === 'otel' ? 'receives OTLP' : id === 'backend' ? 'stores + indexes' : undefined, state: s.active.includes(id) ? 'active' : sk && (open.has(sk) || ended.has(sk)) ? 'done' : 'idle', badge, badgeColor };
  });
  const edges: FEdge[] = [
    { from: 'user', to: 'gw' },
    { from: 'gw', to: 'auth' },
    { from: 'gw', to: 'order' },
    { from: 'order', to: 'payment' },
    { from: 'order', to: 'db' },
    { from: 'otel', to: 'backend', dashed: true },
  ];
  const n = s.packets.length;
  const packets: FPacket[] = s.packets.map((p, i) => {
    // multiple packets in one step play one after another (unwinding), except exports which go in parallel
    const parallel = tl.step >= STEPS.length - 2;
    const local = parallel ? tl.t : Math.max(0, Math.min(1, tl.t * n - i));
    return { from: p.from, to: p.to, p: local, label: p.label, sub: p.sub, color: p.color ?? (p.ret ? '#2fbf71' : '#22d3ee'), shape: 'card' as const };
  }).filter((p) => p.p > 0 && p.p < 1);
  const ctx = s.ctx;
  return (
    <div className="card overflow-hidden">
      <div className="border-b border-line px-4 py-3">
        <div className="flex items-baseline gap-3">
          <span className="mono text-accent text-[13px]">STEP {tl.step + 1}/14</span>
          <span className="font-semibold">{s.title}</span>
        </div>
        <p className="mt-1 text-[13px] text-muted">{s.text}</p>
      </div>
      <div className="grid gap-3 p-3 xl:grid-cols-[1fr_320px]">
        <SvgFlow nodes={nodes} edges={edges} packets={packets} width={970} height={450} />
        <div className="space-y-2 text-[12px]">
          <div className="rounded-lg border border-line bg-panel2 p-2.5">
            <div className="label mb-1">Active context {ctx ? `in ${ctx.service}` : ''}</div>
            {ctx ? (
              <div className="mono space-y-0.5 text-[11.5px]">
                <div><span className="text-faint">trace_id </span>{ctx.traceId ? <span className="text-accent">{ctx.traceId}</span> : <span className="text-faint">— none yet</span>}</div>
                <div><span className="text-faint">span_id  </span>{ctx.spanId ? <span className="text-violet">{ctx.spanId}</span> : <span className="text-faint">—</span>}</div>
                <div><span className="text-faint">parent   </span>{ctx.parent ? ctx.parent : ctx.spanId ? <span className="text-warn">none (root)</span> : '—'}</div>
              </div>
            ) : (
              <div className="text-faint">{tl.step === 0 ? 'No context: the request has not reached an instrumented service.' : 'Export happens out-of-band, after the request.'}</div>
            )}
          </div>
          {s.header && (
            <div className="rounded-lg border border-accent/40 bg-accent/5 p-2.5">
              <div className="label mb-1">HTTP header on the wire</div>
              <div className="mono break-all text-[11.5px]">traceparent: {s.header}</div>
            </div>
          )}
          <div className="rounded-lg border border-line p-2.5">
            <div className="label mb-1">Spans</div>
            {(Object.keys(SPAN_IDS) as SpanKey[]).map((k) => {
              const st = open.has(k) ? 'open' : ended.has(k) ? (exported.has(k) ? 'exported' : 'ended') : null;
              if (!st) return null;
              return (
                <div key={k} className="flex items-center gap-2 py-0.5 mono text-[11px]">
                  <span className={st === 'open' ? 'text-warn' : st === 'exported' ? 'text-violet' : 'text-ok'}>●</span>
                  <span>{SPAN_IDS[k]}</span>
                  <span className="text-faint">← {PARENT[k] ? PARENT[k]!.slice(-4) : 'root'}</span>
                  <span className="ml-auto text-faint">{st}</span>
                </div>
              );
            })}
          </div>
        </div>
      </div>
      <PlaybackControls tl={tl} total={STEPS.length} />
      {tl.step === STEPS.length - 1 && (
        <div className="border-t border-line p-3">
          <TraceWaterfall trace={canonicalTrace()} build toolbar={false} />
        </div>
      )}
    </div>
  );
}

export default function HowTracingWorks() {
  const trace = useMemo(() => canonicalTrace(), []);
  return (
    <div>
      <SectionTitle sub="Use Play for the full flow, the arrows for step-by-step, or 0.25× for slow motion">Lab: tracing in 14 steps</SectionTitle>
      <FourteenSteps />

      <SectionTitle>The three mechanisms behind every step</SectionTitle>
      <ConceptGrid
        items={[
          { t: 'Context (in-process)', d: 'The current span is held in a context object: a ThreadLocal in Java, contextvars in Python, AsyncLocalStorage in Node. Every new span reads its parent from the context.', c: '#22d3ee' },
          { t: 'Propagation (between processes)', d: 'Inject writes the context into a carrier (HTTP headers, Kafka record headers, gRPC metadata). Extract reads it on the other side.', c: '#a78bfa' },
          { t: 'Export (to the backend)', d: 'Finished spans go to a BatchSpanProcessor, then an exporter (OTLP), then a Collector, then the backend. Export is asynchronous and never blocks the request.', c: '#f472b6' },
        ]}
      />
      <div className="mt-3 grid gap-3 lg:grid-cols-2">
        <CodeBlock
          lang="http"
          title="what Order Service sends to Payment Service"
          code={`POST /payments/authorize HTTP/1.1
Host: payment-service:8080
Content-Type: application/json
traceparent: 00-${IDS.trace}-${IDS.order}-01
tracestate: shop=channel:web

{"orderId":"ord-58213","amount":59.90,"currency":"EUR"}`}
        />
        <Callout kind="info" title="Why the backend can rebuild the tree">
          No service ever sees the whole trace. Each one only knows its own span, the trace ID and its parent&apos;s span ID. Because every span carries the same trace ID plus a parent pointer, the backend can group them and link them into a tree, even though they come from five machines in random order.
        </Callout>
      </div>

      <SectionTitle>Final trace</SectionTitle>
      <TraceWaterfall trace={trace} />
    </div>
  );
}
