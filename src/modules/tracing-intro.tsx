import { useMemo, useState } from 'react';
import { Callout, ConceptGrid, Prose, SectionTitle, Tabs, Term } from '../components/ui';
import { SvgFlow, type FEdge, type FNode, type FPacket } from '../components/diagram/SvgFlow';
import { useTimeline } from '../animation/useTimeline';
import { PlaybackControls } from '../animation/PlaybackControls';
import { TraceWaterfall } from '../components/trace/TraceWaterfall';
import { IDS, canonicalTrace } from '../data/canonical';
import { SERVICE_INFO } from '../sim/engine';
import { useProgress } from '../store/progress';

const C = (s: keyof typeof SERVICE_INFO) => SERVICE_INFO[s].color;

/* ---------------- monolith vs microservices ---------------- */

function MonoVsMicro() {
  const { markExperiment } = useProgress();
  const [mode, setMode] = useState<'mono' | 'micro'>('mono');
  const tl = useTimeline(mode === 'mono' ? [900, 900, 900, 900, 900] : [700, 700, 700, 700, 700, 700, 700, 700, 900]);
  const step = tl.step;
  let nodes: FNode[];
  let edges: FEdge[];
  let packets: FPacket[] = [];
  let caption: string;
  if (mode === 'mono') {
    const fns = ['login()', 'createOrder()', 'chargeCard()', 'reserveStock()', 'saveOrder()'];
    nodes = [
      { id: 'user', x: 70, y: 160, w: 100, label: 'Customer', color: '#94a3b8', state: 'active' },
      { id: 'mono', x: 400, y: 170, w: 380, h: 290, label: 'shop-monolith (one JVM, one log file)', color: '#22d3ee', state: 'active', labelPos: 'top' },
      ...fns.map((f, i) => ({ id: f, x: 400, y: 92 + i * 44, w: 220, h: 34, label: f, color: '#22d3ee', state: (i < step ? 'done' : i === step ? 'active' : 'idle') as FNode['state'] })),
      { id: 'db', x: 720, y: 170, w: 110, label: 'Database', color: C('orders-db'), state: step >= 4 ? 'active' : 'idle' },
    ];
    edges = [{ from: 'user', to: 'mono' }, { from: 'mono', to: 'db' }];
    if (step === 0) packets = [{ from: 'user', to: 'mono', p: tl.t, color: '#22d3ee', label: 'POST /orders' }];
    caption = 'In a monolith every step is a function call inside one process. A stack trace and one log file show the whole request. A profiler tells you which function was slow.';
  } else {
    const path = ['user', 'gw', 'auth', 'gw', 'order', 'payment', 'order', 'db', 'order'];
    const pos: Record<string, [number, number]> = { user: [60, 190], gw: [220, 190], auth: [400, 70], order: [400, 260], payment: [640, 170], inventory: [640, 290], db: [640, 380] };
    const svc: Record<string, { label: string; c: string }> = {
      user: { label: 'Customer', c: '#94a3b8' },
      gw: { label: 'API Gateway', c: C('api-gateway') },
      auth: { label: 'Auth Service', c: C('auth-service') },
      order: { label: 'Order Service', c: C('order-service') },
      payment: { label: 'Payment Service', c: C('payment-service') },
      inventory: { label: 'Inventory Service', c: C('inventory-service') },
      db: { label: 'PostgreSQL', c: C('orders-db') },
    };
    const visited = new Set(path.slice(0, step + 1));
    nodes = Object.entries(pos).map(([id, [x, y]]) => ({ id, x, y, w: 140, label: svc[id].label, sub: id === 'user' ? '' : 'own logs · own metrics', color: svc[id].c, state: path[step] === id ? 'active' : visited.has(id) ? 'done' : 'idle' }));
    edges = [
      { from: 'user', to: 'gw' },
      { from: 'gw', to: 'auth', label: 'HTTP' },
      { from: 'gw', to: 'order', label: 'HTTP' },
      { from: 'order', to: 'payment', label: 'HTTP' },
      { from: 'order', to: 'inventory', label: 'gRPC' },
      { from: 'order', to: 'db', label: 'JDBC' },
    ];
    if (step > 0 && step < path.length) packets = [{ from: path[step - 1], to: path[step], p: tl.t, color: '#22d3ee', label: 'request' }];
    caption = 'In microservices the same request crosses six processes, networks and teams. Each one only sees its own part. Without tracing, nobody can see the whole journey or where the 4 seconds went.';
  }
  return (
    <div className="card overflow-hidden">
      <div className="flex flex-wrap items-center gap-2 border-b border-line p-3">
        <Tabs
          tabs={[
            { id: 'mono', label: 'Monolith' },
            { id: 'micro', label: 'Microservices' },
          ]}
          value={mode}
          onChange={(v) => {
            setMode(v);
            tl.restart();
            markExperiment('mono-vs-micro');
          }}
        />
        <span className="text-[12.5px] text-muted">{caption}</span>
      </div>
      <div className="p-3">
        <SvgFlow nodes={nodes} edges={edges} packets={packets} width={800} height={440} />
      </div>
      <PlaybackControls tl={tl} total={mode === 'mono' ? 5 : 9} />
    </div>
  );
}

/* ---------------- animated request journey ---------------- */

interface JStep {
  from: string;
  to: string;
  label: string;
  text: string;
  open?: string; // span opened at this step
  close?: string;
  ret?: boolean;
}
const JOURNEY: JStep[] = [
  { from: 'user', to: 'gw', label: 'POST /api/v1/orders', text: 'The customer clicks "Place order". The request reaches the API Gateway with no trace context yet.' },
  { from: 'gw', to: 'gw', label: 'new trace', text: `No traceparent header, so the gateway starts a new trace (trace ID ${IDS.trace.slice(0, 8)}…) and its root span ${IDS.gateway}.`, open: 'gateway' },
  { from: 'gw', to: 'auth', label: 'traceparent →', text: 'The gateway asks Auth to validate the token, sending the trace ID and its own span ID in the traceparent header.', open: 'auth' },
  { from: 'auth', to: 'gw', label: '200 valid', text: 'Auth finishes in 40 ms. Its span ends and is exported. Its parent is the gateway span.', close: 'auth', ret: true },
  { from: 'gw', to: 'order', label: 'traceparent →', text: 'The gateway forwards the order to Order Service with the same trace ID. Order Service creates a child span.', open: 'order' },
  { from: 'order', to: 'payment', label: 'traceparent →', text: "Order Service calls Payment Service to authorize the card. The payment span is a child of Order Service's span, not of the gateway.", open: 'payment' },
  { from: 'payment', to: 'order', label: '200 authorized', text: 'Payment Service replies after 3.8 s, because the external payment processor was slow. Tracing makes this obvious later.', close: 'payment', ret: true },
  { from: 'order', to: 'db', label: 'INSERT order', text: 'Order Service stores the order in PostgreSQL. A CLIENT span records the SQL call.', open: 'db' },
  { from: 'db', to: 'order', label: 'ok', text: 'The insert completes in 200 ms.', close: 'db', ret: true },
  { from: 'order', to: 'gw', label: '200', text: 'Order Service returns. Its span (4.4 s) ends.', close: 'order', ret: true },
  { from: 'gw', to: 'user', label: '201 created', text: 'The gateway responds after 4.5 s and closes the root span. Every span shares one trace ID, so the backend can rebuild the whole tree.', close: 'gateway', ret: true },
];

const SPAN_LABEL: Record<string, { svc: string; id: string; parent?: string; c: string }> = {
  gateway: { svc: 'api-gateway', id: IDS.gateway, c: C('api-gateway') },
  auth: { svc: 'auth-service', id: IDS.auth, parent: IDS.gateway, c: C('auth-service') },
  order: { svc: 'order-service', id: IDS.order, parent: IDS.gateway, c: C('order-service') },
  payment: { svc: 'payment-service', id: IDS.payment, parent: IDS.order, c: C('payment-service') },
  db: { svc: 'orders-db', id: IDS.db, parent: IDS.order, c: C('orders-db') },
};

function RequestJourney() {
  const { markExperiment } = useProgress();
  const tl = useTimeline(JOURNEY.map(() => 1500));
  const s = JOURNEY[tl.step];
  const openAt = (k: string) => JOURNEY.findIndex((j) => j.open === k);
  const closeAt = (k: string) => JOURNEY.findIndex((j) => j.close === k);
  const st = (k: string) => (tl.step < openAt(k) ? 'none' : tl.step >= closeAt(k) ? 'closed' : 'open');
  const nodePos: Record<string, [number, number, string, string]> = {
    user: [60, 200, 'Customer', '#94a3b8'],
    gw: [230, 200, 'API Gateway', C('api-gateway')],
    auth: [430, 70, 'Auth Service', C('auth-service')],
    order: [430, 280, 'Order Service', C('order-service')],
    payment: [660, 200, 'Payment Service', C('payment-service')],
    db: [660, 370, 'PostgreSQL', C('orders-db')],
  };
  const spanOf: Record<string, string> = { gw: 'gateway', auth: 'auth', order: 'order', payment: 'payment', db: 'db' };
  const nodes: FNode[] = Object.entries(nodePos).map(([id, [x, y, label, color]]) => {
    const sk = spanOf[id];
    const state = sk ? st(sk) : 'none';
    return { id, x, y, w: 150, label, color, sub: sk ? `span ${SPAN_LABEL[sk].id.slice(0, 8)}…` : undefined, state: s.from === id || s.to === id ? 'active' : state === 'closed' ? 'done' : state === 'open' ? 'warn' : 'idle', badge: sk && state !== 'none' ? (state === 'open' ? 'span open' : 'span ended') : undefined, badgeColor: state === 'open' ? '#f5b83d' : '#2fbf71' };
  });
  const edges: FEdge[] = [
    { from: 'user', to: 'gw' },
    { from: 'gw', to: 'auth' },
    { from: 'gw', to: 'order' },
    { from: 'order', to: 'payment' },
    { from: 'order', to: 'db' },
  ];
  const packets: FPacket[] = s.from !== s.to ? [{ from: s.from, to: s.to, p: tl.t, label: s.label, sub: s.ret ? undefined : `trace ${IDS.trace.slice(0, 8)}…`, color: s.ret ? '#2fbf71' : '#22d3ee', shape: 'card' }] : [];
  return (
    <div className="card overflow-hidden">
      <div className="grid gap-3 p-3 lg:grid-cols-[1fr_330px]">
        <SvgFlow nodes={nodes} edges={edges} packets={packets} width={800} height={450} />
        <div className="space-y-2">
          <div className="rounded-lg border border-accent/40 bg-accent/5 p-3 text-[13px]">
            <div className="label mb-1">Step {tl.step + 1} / {JOURNEY.length}</div>
            {s.text}
          </div>
          <div className="label">Spans so far (all share trace {IDS.trace.slice(0, 12)}…)</div>
          <div className="space-y-1">
            {Object.entries(SPAN_LABEL).map(([k, v]) => {
              const state = st(k);
              if (state === 'none') return null;
              return (
                <div key={k} className="flex items-center gap-2 rounded-md border border-line px-2 py-1 text-[11.5px]">
                  <span className="h-2.5 w-2.5 rounded-sm" style={{ background: v.c }} />
                  <span className="mono">{v.id}</span>
                  <span className="text-muted truncate">{v.svc}</span>
                  <span className="ml-auto text-faint">parent: {v.parent ? v.parent.slice(-4) : '—'}</span>
                  <span className={state === 'open' ? 'text-warn' : 'text-ok'}>{state === 'open' ? '●' : '✓'}</span>
                </div>
              );
            })}
          </div>
        </div>
      </div>
      <div onClick={() => markExperiment('request-journey')}>
        <PlaybackControls tl={tl} total={JOURNEY.length} />
      </div>
    </div>
  );
}

export default function TracingIntro() {
  const trace = useMemo(() => canonicalTrace(), []);
  return (
    <div>
      <SectionTitle>What is distributed tracing?</SectionTitle>
      <Prose>
        <p>
          <Term>Distributed tracing</Term> records the path of <strong>one request</strong> as it travels through many services. It records which services were involved, in what order, which call was the parent of which, and how long each one took. The record is
          called a <Term>trace</Term>. Each unit of work inside it (an HTTP handler, a DB query, a call to a payment processor) is a <Term>span</Term>.
        </p>
        <p>
          Think of a parcel tracking number. The parcel goes through many depots run by different teams, and each depot scans it under the same tracking number. Afterwards you can see the full route and where it waited. In tracing, the tracking number is the{' '}
          <Term>trace ID</Term>, and each scan is a span with its own <Term>span ID</Term>.
        </p>
      </Prose>

      <SectionTitle sub="Why per-service logs and metrics stop being enough">Monolith vs microservices</SectionTitle>
      <MonoVsMicro />
      <div className="mt-3 grid gap-3 md:grid-cols-3">
        <Callout kind="warn" title="Logs alone">
          Each service logs its own lines with its own timestamps. To follow one request you must search 6 indexes and match lines by time, which is guesswork with 2,000 requests per second.
        </Callout>
        <Callout kind="warn" title="Metrics alone">
          The dashboard says "p95 of the gateway is 4.5 s". It cannot say which downstream hop caused it, or whether only some requests are affected.
        </Callout>
        <Callout kind="tip" title="Traces">
          One trace shows the whole request: gateway 4.5 s, of which Order Service 4.4 s, of which Payment Service 3.8 s. The slow hop is visible at a glance and links to its logs.
        </Callout>
      </div>

      <SectionTitle sub="Play it step by step. Watch the spans open and close and the trace ID travel with every call.">Lab: a request&apos;s journey</SectionTitle>
      <RequestJourney />

      <SectionTitle sub="The result: all spans sent by the five services, rebuilt into one tree by the tracing backend">The resulting trace</SectionTitle>
      <TraceWaterfall trace={trace} build defaultSlowest />

      <SectionTitle>Vocabulary</SectionTitle>
      <ConceptGrid
        items={[
          { t: 'Trace', d: 'All the spans of one request, sharing one trace ID. A tree, shown as a waterfall.', c: '#22d3ee' },
          { t: 'Span', d: 'One timed operation: name, start, duration, status, attributes, events, parent.', c: '#a78bfa' },
          { t: 'Trace ID', d: '16 random bytes (32 hex chars) created once at the entry point and copied to every span of the request.', c: '#f472b6' },
          { t: 'Span ID', d: '8 random bytes (16 hex chars), unique per span.', c: '#2fbf71' },
          { t: 'Parent span', d: 'The span that caused this one. Its ID is stored in the child as parentSpanId.', c: '#f5b83d' },
          { t: 'Child span', d: 'A span started while handling another span, for example the DB query inside Order Service.', c: '#38bdf8' },
          { t: 'Root span', d: 'The first span, with no parent. Its duration is roughly what the user waited.', c: '#fb7185' },
          { t: 'Context', d: 'The trace ID, current span ID and sampling flag, carried in memory within a service.', c: '#e879f9' },
          { t: 'Propagation', d: 'Copying the context into outgoing calls (the traceparent header) so the next service can continue the trace.', c: '#94a3b8' },
        ]}
      />
    </div>
  );
}
