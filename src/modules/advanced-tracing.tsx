import { useMemo, useState } from 'react';
import { Callout, CodeBlock, ConceptGrid, SectionTitle, Tabs, Slider } from '../components/ui';
import { SvgFlow, type FNode, type FPacket } from '../components/diagram/SvgFlow';
import { TraceWaterfall } from '../components/trace/TraceWaterfall';
import { useLoop } from '../animation/useLoop';
import { IDS } from '../data/canonical';
import { buildTrace } from '../sim/traceUtils';
import { SERVICE_INFO } from '../sim/engine';
import { useProgress } from '../store/progress';
import type { Trace } from '../sim/types';

type Flow = 'kafka' | 'links' | 'fanout' | 'scheduled';
const C = (s: keyof typeof SERVICE_INFO) => SERVICE_INFO[s].color;
const BATCH_TRACES = ['1a2b3c4d5e6f708192a3b4c5d6e7f801', '2b3c4d5e6f708192a3b4c5d6e7f80112', '3c4d5e6f708192a3b4c5d6e7f8011223'];

function flowTraces(f: Flow, lagMs: number): Trace[] {
  if (f === 'kafka')
    return buildTrace({
      traceId: IDS.trace, seed: 201, title: 'POST /api/v1/orders → order-events → notification-service',
      root: { service: 'order-service', name: 'POST /orders', id: IDS.order, at: 0, dur: 260, children: [
        { service: 'order-service', name: 'order-events publish', kind: 'PRODUCER', at: 200, dur: 12, attrs: { 'messaging.system': 'kafka', 'messaging.destination.name': 'order-events', 'messaging.kafka.partition': 3 } },
        { service: 'notification-service', name: 'order-events process', kind: 'CONSUMER', at: 212 + lagMs, dur: 140, attrs: { 'messaging.system': 'kafka', 'messaging.kafka.consumer.group': 'notification-service', 'messaging.kafka.offset': 918223 }, children: [
          { service: 'orders-db', name: 'INSERT shop.notifications', kind: 'CLIENT', at: 240 + lagMs, dur: 60 },
        ] },
      ] },
    });
  if (f === 'links') {
    const producers = BATCH_TRACES.map((tid, i) => buildTrace({ traceId: tid, seed: 210 + i, title: `request ${i + 1}`, root: { service: 'order-service', name: 'POST /orders', id: `ab${i}0000000000001`, at: i * 90, dur: 80, children: [{ service: 'order-service', name: 'order-events publish', kind: 'PRODUCER', id: `ab${i}0000000000002`, at: i * 90 + 60, dur: 8 }] } })[0]);
    const batch = buildTrace({
      seed: 219, title: 'notification-service batch (3 messages)', root: {
        service: 'notification-service', name: 'order-events process (batch of 3)', kind: 'CONSUMER', at: 600, dur: 220,
        links: BATCH_TRACES.map((tid, i) => ({ traceId: tid, spanId: `ab${i}0000000000002`, attributes: { 'messaging.kafka.offset': 7001 + i } })),
        children: [{ service: 'orders-db', name: 'INSERT shop.notifications (batch)', kind: 'CLIENT', at: 640, dur: 150 }],
      },
    })[0];
    return [batch, ...producers];
  }
  if (f === 'fanout')
    return buildTrace({
      traceId: IDS.trace, seed: 202, title: 'GET /api/v1/checkout/quote (fan-out / fan-in)',
      root: { service: 'order-service', name: 'GET /checkout/quote', at: 0, dur: 420, children: [
        { service: 'inventory-service', name: 'GET /inventory/availability?warehouse=A', at: 10, dur: 180 },
        { service: 'inventory-service', name: 'GET /inventory/availability?warehouse=B', at: 11, dur: 340 },
        { service: 'inventory-service', name: 'GET /inventory/availability?warehouse=C', at: 12, dur: 120 },
        { service: 'payment-service', name: 'GET /payments/methods', at: 13, dur: 70 },
        { service: 'order-service', name: 'mergeQuote (fan-in)', kind: 'INTERNAL', at: 355, dur: 55 },
      ] },
    });
  return buildTrace({
    seed: 203, title: 'cron: nightly-abandoned-cart-cleanup (02:00)',
    root: { service: 'order-service', name: 'nightly-abandoned-cart-cleanup', kind: 'INTERNAL', at: 0, dur: 5400, attrs: { 'job.schedule': '0 0 2 * * *', 'job.items': 18234 }, children: [
      { service: 'orders-db', name: 'SELECT abandoned carts', kind: 'CLIENT', at: 20, dur: 900 },
      ...Array.from({ length: 6 }, (_, i) => ({ service: 'inventory-service', name: `POST /inventory/release (chunk ${i + 1}/6)`, at: 950 + i * 740, dur: 700 })),
    ] },
  });
}

const FLOW_INFO: Record<Flow, { title: string; text: string }> = {
  kafka: { title: 'Kafka producer → consumer', text: 'The producer injects traceparent into the record headers. The consumer extracts it, so its CONSUMER span joins the same trace as a child of the PRODUCER span. The gap between them is queue lag: time the message waited in Kafka. Push the slider to see what a growing consumer lag looks like in a trace.' },
  links: { title: 'Batch consumer with span links', text: 'One consumer poll processes 3 messages that came from 3 different requests (3 traces). A span can only have one parent, so the batch span starts its own trace and LINKS to each producer span. Click the batch span to see its links.' },
  fanout: { title: 'Fan-out / fan-in', text: 'Order Service checks stock in three warehouses and loads the saved payment methods in parallel (fan-out), then merges the results (fan-in). The request takes as long as the slowest branch (warehouse B, 340 ms) plus the merge, not the sum.' },
  scheduled: { title: 'Scheduled job (no incoming request)', text: 'A cron job has no caller and so no incoming context. It starts a root span itself. Long-running jobs should be split into chunks; a single 5-hour trace with 1 million spans is unusable and may be truncated by the backend.' },
};

function AsyncFlows() {
  const { markExperiment } = useProgress();
  const [f, setF] = useState<Flow>('kafka');
  const [lag, setLag] = useState(400);
  const traces = useMemo(() => flowTraces(f, lag), [f, lag]);
  const t = useLoop(f === 'kafka' ? 2600 + lag : 3000).t;
  let nodes: FNode[] = [];
  let edges: { from: string; to: string; dashed?: boolean; label?: string }[] = [];
  const packets: FPacket[] = [];
  if (f === 'kafka' || f === 'links') {
    nodes = [
      { id: 'p', x: 120, y: 110, w: 160, label: 'order-service', sub: 'PRODUCER', color: C('order-service'), state: 'active' },
      { id: 'k', x: 400, y: 110, w: 170, h: 70, label: 'Kafka: order-events', sub: 'headers: traceparent', color: C('kafka'), state: 'done' },
      { id: 'c', x: 680, y: 110, w: 160, label: 'notification-service', sub: f === 'links' ? 'CONSUMER (batch)' : 'CONSUMER', color: C('notification-service'), state: 'active' },
    ];
    edges = [{ from: 'p', to: 'k', label: 'produce' }, { from: 'k', to: 'c', label: 'poll', dashed: true }];
    if (f === 'kafka') {
      const split = 0.35;
      if (t < split) packets.push({ from: 'p', to: 'k', p: t / split, color: '#22d3ee', label: 'record + traceparent', shape: 'card' });
      else if (t < 0.6) packets.push({ from: 'k', to: 'k', p: 1, color: '#f5b83d', label: `waiting (lag ${lag} ms)`, shape: 'card' });
      else packets.push({ from: 'k', to: 'c', p: (t - 0.6) / 0.4, color: '#2dd4bf', label: 'record + traceparent', shape: 'card' });
    } else {
      for (let i = 0; i < 3; i++) {
        const tt = t * 1.6 - i * 0.15;
        if (tt > 0 && tt < 1) packets.push({ from: 'p', to: 'k', p: tt, color: ['#22d3ee', '#a78bfa', '#f472b6'][i], label: `trace ${i + 1}` });
      }
      if (t > 0.75) packets.push({ from: 'k', to: 'c', p: (t - 0.75) / 0.25, color: '#2dd4bf', label: '3 msgs → 1 span + 3 links', shape: 'card' });
    }
  } else if (f === 'fanout') {
    nodes = [
      { id: 'c', x: 120, y: 190, w: 150, label: 'order-service', color: C('order-service'), state: 'active' },
      { id: 'a', x: 480, y: 60, w: 160, label: 'warehouse A', sub: '180 ms', color: C('inventory-service'), state: 'done' },
      { id: 'b', x: 480, y: 160, w: 160, label: 'warehouse B', sub: '340 ms (slowest)', color: C('inventory-service'), state: 'warn' },
      { id: 'd', x: 480, y: 260, w: 160, label: 'warehouse C', sub: '120 ms', color: C('inventory-service'), state: 'done' },
      { id: 'w', x: 480, y: 350, w: 160, label: 'payment-service', sub: '70 ms', color: C('payment-service'), state: 'done' },
    ];
    edges = ['a', 'b', 'd', 'w'].map((x) => ({ from: 'c', to: x }));
    const durs: Record<string, number> = { a: 180, b: 340, d: 120, w: 70 };
    for (const [k, ms] of Object.entries(durs)) {
      const total = 420;
      const tt = (t * total) / ms;
      if (tt < 0.5) packets.push({ from: 'c', to: k, p: tt * 2, color: '#22d3ee' });
      else if (tt < 1) packets.push({ from: k, to: 'c', p: (tt - 0.5) * 2, color: '#2fbf71' });
    }
  } else {
    nodes = [
      { id: 'cron', x: 120, y: 150, w: 160, label: 'scheduler', sub: '0 0 2 * * *', color: '#94a3b8', state: 'active', badge: 'new root span', badgeColor: '#f5b83d' },
      { id: 'job', x: 400, y: 150, w: 170, label: 'order-service job', color: C('order-service'), state: 'active' },
      { id: 'db', x: 680, y: 70, w: 150, label: 'PostgreSQL', color: C('orders-db'), state: 'done' },
      { id: 'w', x: 680, y: 230, w: 150, label: 'inventory-service', color: C('inventory-service'), state: 'done' },
    ];
    edges = [{ from: 'cron', to: 'job', label: 'trigger (no context)', dashed: true }, { from: 'job', to: 'db' }, { from: 'job', to: 'w' }];
    if (t < 0.25) packets.push({ from: 'cron', to: 'job', p: t / 0.25, color: '#94a3b8' });
    else if (t < 0.4) packets.push({ from: 'job', to: 'db', p: (t - 0.25) / 0.15, color: '#22d3ee' });
    else packets.push({ from: 'job', to: 'w', p: ((t - 0.4) * 6) % 1, color: '#22d3ee', label: `chunk ${Math.min(6, Math.floor((t - 0.4) * 10) + 1)}/6` });
  }
  return (
    <div className="card overflow-hidden">
      <div className="border-b border-line p-3">
        <Tabs tabs={(Object.keys(FLOW_INFO) as Flow[]).map((k) => ({ id: k, label: FLOW_INFO[k].title }))} value={f} onChange={(v) => { setF(v); markExperiment('async-flows'); }} />
        <p className="mt-2 text-[12.5px] text-muted">{FLOW_INFO[f].text}</p>
        {f === 'kafka' && <div className="mt-2 max-w-sm"><Slider label="Consumer lag" value={lag} min={0} max={8000} step={100} onChange={(v) => { setLag(v); markExperiment('async-flows'); }} format={(v) => `${v} ms`} /></div>}
      </div>
      <div className="p-3 space-y-3">
        <SvgFlow nodes={nodes} edges={edges} packets={packets} width={820} height={f === 'fanout' ? 410 : 280} />
        {traces.map((tr) => (
          <div key={tr.traceId}>
            <div className="mb-1 text-[12px] text-muted"><b className="text-ink">{tr.title}</b> · trace <span className="mono">{tr.traceId.slice(0, 16)}…</span></div>
            <TraceWaterfall trace={tr} toolbar={false} defaultSlowest={false} details={f === 'links' && tr === traces[0]} />
          </div>
        ))}
      </div>
    </div>
  );
}

export default function AdvancedTracing() {
  return (
    <div>
      <SectionTitle sub="Pick a pattern: each one has an animated flow and the trace it produces">Lab: asynchronous and non-request flows</SectionTitle>
      <AsyncFlows />

      <SectionTitle>Parent vs link</SectionTitle>
      <div className="grid gap-3 md:grid-cols-2">
        <Callout kind="info" title="Use a parent when…">
          one piece of work directly causes another and you want them in the same trace: a sync call, or a single message processed promptly.
        </Callout>
        <Callout kind="tip" title="Use links when…">
          a span relates to several traces (batch processing, fan-in of many messages), or the causal work happens much later and would make a trace span hours or days (a retry from a dead-letter queue, a nightly re-processing job).
        </Callout>
      </div>

      <SectionTitle>Baggage in practice</SectionTitle>
      <CodeBlock
        lang="java"
        code={`// at the edge (gateway / order-service): put a few low-cardinality values in baggage
Baggage.current().toBuilder()
    .put("shop.region", "eu")
    .put("customer.tier", "gold")
    .build().makeCurrent();

// in notification-service, three hops later, without any API changes in between:
String tier = Baggage.current().getEntryValue("customer.tier");
Span.current().setAttribute("customer.tier", tier);   // now searchable on this span
// Collector alternative: the baggage span processor copies selected keys onto every span`}
      />

      <SectionTitle>Trace storage, indexing and retention</SectionTitle>
      <ConceptGrid
        items={[
          { t: 'Storage engines', d: 'Jaeger: Cassandra, Elasticsearch/OpenSearch, Badger. Tempo: object storage (S3/GCS) in Parquet blocks; very cheap. SaaS: the vendor’s column stores.', c: '#38bdf8' },
          { t: 'What is indexed', d: 'Always the trace ID. Usually service, operation, duration, status and selected tags. Tempo relies on a trace-ID lookup plus TraceQL scanning Parquet columns instead of big indexes.', c: '#a78bfa' },
          { t: 'Search vs lookup', d: 'Lookup by trace ID (from a log or exemplar) is fast and cheap. Searching "all traces with order.item.sku=X and duration>2s" needs indexes or columnar scans and costs more.', c: '#f472b6' },
          { t: 'Retention', d: 'Typical: raw traces for 7–30 days, because they are large. RED metrics derived from spans are kept much longer. Keep error and slow traces longer with tail sampling and tiered storage.', c: '#f5b83d' },
          { t: 'Limits', d: 'Backends cap span size, attribute count and trace size (e.g. 50k spans). Giant traces from batch jobs get truncated: chunk them.', c: '#f0524d' },
          { t: 'Cost drivers', d: 'Spans per second × average span size × retention, plus indexed attributes. Sampling and attribute hygiene (no huge SQL text or payloads) are the main levers.', c: '#2fbf71' },
        ]}
      />
    </div>
  );
}
