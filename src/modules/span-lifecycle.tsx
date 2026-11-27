import { useMemo, useState } from 'react';
import { motion } from 'framer-motion';
import { Callout, CodeBlock, SectionTitle, Slider, Tabs } from '../components/ui';
import { SvgFlow, type FNode, type FPacket } from '../components/diagram/SvgFlow';
import { TraceWaterfall } from '../components/trace/TraceWaterfall';
import { useTimeline } from '../animation/useTimeline';
import { PlaybackControls } from '../animation/PlaybackControls';
import { useLoop } from '../animation/useLoop';
import { buildTrace } from '../sim/traceUtils';
import { SERVICE_INFO } from '../sim/engine';
import { useProgress } from '../store/progress';
import type { SpanKind } from '../sim/types';

const KINDS: { kind: SpanKind; what: string; example: string; pair: [string, string]; flow: 'sync' | 'async' | 'local'; note: string }[] = [
  { kind: 'SERVER', what: 'Handles an incoming synchronous request. The remote caller waits for it.', example: 'order-service: POST /orders', pair: ['Caller', 'order-service'], flow: 'sync', note: 'Created by the server framework instrumentation (Spring MVC, Netty). Its parent is the caller’s CLIENT span.' },
  { kind: 'CLIENT', what: 'An outgoing synchronous call to a remote service. This side waits for the response.', example: 'order-service → POST payment-service/session · JDBC INSERT', pair: ['order-service', 'payment-service'], flow: 'sync', note: 'Created by HTTP/JDBC/gRPC client instrumentation. The only span you get for un-instrumented remotes (databases, SaaS APIs).' },
  { kind: 'PRODUCER', what: 'Sends a message to a broker. It usually ends as soon as the broker acknowledges, without waiting for processing.', example: 'order-service → publish order-events', pair: ['order-service', 'Kafka'], flow: 'async', note: 'The traceparent goes into the message headers so the consumer can continue or link the trace.' },
  { kind: 'CONSUMER', what: 'Receives and processes a message from a broker, possibly much later.', example: 'notification-service: process order-events', pair: ['Kafka', 'notification-service'], flow: 'async', note: 'Parent = PRODUCER span (same trace), or a span LINK for batch consumers handling messages from many traces.' },
  { kind: 'INTERNAL', what: 'Work inside one process that does not cross a network boundary.', example: 'order-service: calculateDiscount()', pair: ['order-service', 'order-service'], flow: 'local', note: 'Created manually (@WithSpan or tracer.spanBuilder). Use it for expensive steps you want to see in the waterfall.' },
];

function KindDemo() {
  const { markExperiment } = useProgress();
  const [k, setK] = useState<SpanKind>('CLIENT');
  const info = KINDS.find((x) => x.kind === k)!;
  const t = useLoop(3200).t;
  const nodes: FNode[] =
    info.flow === 'local'
      ? [{ id: 'a', x: 300, y: 90, w: 320, h: 120, label: 'order-service (one JVM)', color: SERVICE_INFO['order-service'].color, state: 'active', badge: 'INTERNAL span', badgeColor: '#a78bfa' }]
      : [
          { id: 'a', x: 130, y: 100, w: 170, label: info.pair[0], color: '#22d3ee', state: info.kind === 'CLIENT' || info.kind === 'PRODUCER' ? 'active' : 'idle', badge: info.kind === 'CLIENT' || info.kind === 'PRODUCER' ? `${info.kind} span` : info.kind === 'SERVER' ? 'CLIENT span' : undefined, badgeColor: '#f5b83d' },
          { id: 'b', x: 480, y: 100, w: 170, label: info.pair[1], color: info.flow === 'async' && info.kind === 'PRODUCER' ? '#94a3b8' : '#a78bfa', state: info.kind === 'SERVER' || info.kind === 'CONSUMER' ? 'active' : 'idle', badge: info.kind === 'SERVER' || info.kind === 'CONSUMER' ? `${info.kind} span` : info.kind === 'CLIENT' ? 'SERVER span' : undefined, badgeColor: '#f5b83d' },
        ];
  const packets: FPacket[] = [];
  if (info.flow === 'sync') {
    if (t < 0.45) packets.push({ from: 'a', to: 'b', p: t / 0.45, label: 'request', color: '#22d3ee' });
    else if (t > 0.55) packets.push({ from: 'b', to: 'a', p: (t - 0.55) / 0.45, label: 'response', color: '#2fbf71' });
  } else if (info.flow === 'async') packets.push({ from: 'a', to: 'b', p: t, label: 'message', color: '#94a3b8', shape: 'card' });
  return (
    <div className="card overflow-hidden">
      <div className="border-b border-line p-3">
        <Tabs tabs={KINDS.map((x) => ({ id: x.kind, label: x.kind }))} value={k} onChange={(v) => { setK(v); markExperiment('span-kinds'); }} />
      </div>
      <div className="grid gap-3 p-3 md:grid-cols-[1fr_320px]">
        <SvgFlow nodes={nodes} edges={info.flow === 'local' ? [] : [{ from: 'a', to: 'b', dashed: info.flow === 'async' }]} packets={packets} width={620} height={210} />
        <div className="space-y-2 text-[12.5px]">
          <div className="text-lg font-bold text-accent mono">{info.kind}</div>
          <div>{info.what}</div>
          <div><span className="label">Example</span><div className="mono text-[12px]">{info.example}</div></div>
          <div className="text-muted">{info.note}</div>
        </div>
      </div>
    </div>
  );
}

function ClientServerGap() {
  const [net, setNet] = useState(15);
  const [queue, setQueue] = useState(0);
  const server = 180;
  const client = server + net * 2 + queue;
  const trace = useMemo(
    () =>
      buildTrace({
        seed: 4,
        title: 'client vs server span',
        root: {
          service: 'order-service', name: 'POST /orders', at: 0, dur: client + 40,
          children: [{ service: 'order-service', name: 'POST payment-service/session', kind: 'CLIENT', at: 20, dur: client, children: [{ service: 'payment-service', name: 'POST /payments/authorize', at: 20 + net + queue, dur: server }] }],
        },
      })[0],
    [net, queue, client],
  );
  return (
    <div className="card p-4 space-y-3">
      <div className="grid gap-3 sm:grid-cols-2">
        <Slider label="One-way network latency" value={net} min={0} max={200} onChange={setNet} format={(v) => `${v} ms`} />
        <Slider label="Server accept-queue wait (threads busy)" value={queue} min={0} max={800} step={10} onChange={setQueue} format={(v) => `${v} ms`} />
      </div>
      <TraceWaterfall trace={trace} toolbar={false} details={false} defaultSlowest={false} />
      <div className="text-[12.5px] text-muted">
        CLIENT span = <b className="text-ink">{client} ms</b>, SERVER span = <b className="text-ink">{server} ms</b>, gap = <b className={client - server > 100 ? 'text-warn' : 'text-ink'}>{client - server} ms</b>. The gap is time spent in DNS, TCP/TLS, the network, load balancers, and waiting for a free server thread. If the gap is large, the server code is not the problem: look at the network, the connection pool or server saturation.
      </div>
    </div>
  );
}

const LIFECYCLE = [
  { k: 'start', label: 'Start', code: 'Span span = tracer.spanBuilder("reserveStock").setSpanKind(CLIENT).startSpan();', desc: 'Records the start timestamp. The parent comes from the current context (or setParent).' },
  { k: 'current', label: 'Make current', code: 'try (Scope s = span.makeCurrent()) {', desc: 'Puts the span in the ThreadLocal context. Spans and logs created in this scope become its children and carry its IDs.' },
  { k: 'attrs', label: 'Attributes', code: 'span.setAttribute("order.item.sku", "SKU-2210"); span.setAttribute("order.item.quantity", 2);', desc: 'Key-value facts about the operation, searchable in the backend. Use semantic conventions where they exist.' },
  { k: 'event', label: 'Event', code: 'span.addEvent("funds.reserved");', desc: 'A timestamped annotation within the span, like a mini log line attached to it.' },
  { k: 'exc', label: 'Exception', code: 'span.recordException(e);', desc: 'Adds an "exception" event with type, message and stack trace.' },
  { k: 'status', label: 'Status', code: 'span.setStatus(StatusCode.ERROR, "insufficient funds");', desc: 'UNSET (default), OK or ERROR. The backend uses ERROR to colour spans and count failed traces.' },
  { k: 'end', label: 'End', code: '} finally { span.end(); }', desc: 'Records the end timestamp. The span is now immutable, and forgetting end() means it is never exported.' },
  { k: 'proc', label: 'Processor', code: 'BatchSpanProcessor → queue (max 2048), flush every 5 s or 512 spans', desc: 'Finished spans are queued in memory. If the queue is full, spans are dropped (counted in otel metrics).' },
  { k: 'export', label: 'Export', code: 'OtlpGrpcSpanExporter → otel-collector:4317', desc: 'A background thread sends the batch over OTLP. The request thread never waits for this.' },
];

function Lifecycle() {
  const { markExperiment } = useProgress();
  const tl = useTimeline(LIFECYCLE.map(() => 1800));
  return (
    <div className="card overflow-hidden" onClick={() => markExperiment('span-lifecycle')}>
      <div className="grid gap-4 p-4 lg:grid-cols-[1fr_360px]">
        <div className="space-y-1.5">
          {LIFECYCLE.map((s, i) => (
            <motion.div key={s.k} animate={{ opacity: i <= tl.step ? 1 : 0.35, x: i === tl.step ? 6 : 0 }} className={`rounded-lg border px-3 py-2 ${i === tl.step ? 'border-accent bg-accent/5' : 'border-line'}`}>
              <div className="flex items-center gap-2 text-[12.5px]"><span className="mono text-accent">{i + 1}</span><b>{s.label}</b><span className="text-muted">{s.desc}</span></div>
              {i === tl.step && <div className="mt-1 mono text-[11.5px] text-ink">{s.code}</div>}
            </motion.div>
          ))}
        </div>
        <div className="rounded-xl border border-line bg-panel2 p-3 mono text-[11.5px] space-y-1">
          <div className="label mb-1 font-sans">The span object right now</div>
          <div>name: <span className="text-accent">"reserveStock"</span>  kind: CLIENT</div>
          <div>startTime: 10:30:04.020</div>
          <div className={tl.step >= 1 ? '' : 'opacity-30'}>context: current ✓</div>
          <div className={tl.step >= 2 ? '' : 'opacity-30'}>attributes: {'{'} order.item.sku: "SKU-2210", order.item.quantity: 2 {'}'}</div>
          <div className={tl.step >= 3 ? '' : 'opacity-30'}>events[0]: funds.reserved @ +12 ms</div>
          <div className={tl.step >= 4 ? 'text-bad' : 'opacity-30'}>events[1]: exception InsufficientFundsException</div>
          <div className={tl.step >= 5 ? 'text-bad' : 'opacity-30'}>status: ERROR "insufficient funds"</div>
          <div className={tl.step >= 6 ? '' : 'opacity-30'}>endTime: 10:30:04.067 (duration 47 ms) · immutable</div>
          <div className={tl.step >= 7 ? 'text-warn' : 'opacity-30'}>→ in BatchSpanProcessor queue (1/2048)</div>
          <div className={tl.step >= 8 ? 'text-violet' : 'opacity-30'}>→ exported via OTLP ✓</div>
        </div>
      </div>
      <PlaybackControls tl={tl} total={LIFECYCLE.length} />
    </div>
  );
}

export default function SpanLifecycleModule() {
  return (
    <div>
      <SectionTitle sub="Pick a span kind to see who creates it and what it waits for">Lab: span kinds</SectionTitle>
      <KindDemo />

      <SectionTitle sub="Why a CLIENT span is always longer than the SERVER span it calls">The client/server gap</SectionTitle>
      <ClientServerGap />

      <SectionTitle sub="Step through what happens to one span, from creation to export">Lab: span lifecycle</SectionTitle>
      <Lifecycle />

      <SectionTitle>The full code</SectionTitle>
      <CodeBlock
        lang="java"
        code={`Span span = tracer.spanBuilder("reserveStock")
    .setSpanKind(SpanKind.CLIENT)
    .setAttribute("order.item.sku", sku)
    .startSpan();
try (Scope scope = span.makeCurrent()) {
    inventory.reserve(sku, quantity);
    span.addEvent("stock.reserved");
    inventory.commit(sku, quantity);
} catch (OutOfStockException e) {
    span.recordException(e);
    span.setStatus(StatusCode.ERROR, "out of stock");
    throw e;
} finally {
    span.end();             // always end, or the span is never exported
}`}
      />
      <div className="mt-3">
        <Callout kind="tip" title="Async work">
          Context lives in a ThreadLocal, so it does not follow work to another thread automatically. Wrap executors with <code>Context.taskWrapping(executor)</code> (the Java agent does this for common pools), or capture <code>Context.current()</code> and call <code>makeCurrent()</code> on the new thread. Otherwise the async span becomes a new root.
        </Callout>
      </div>
    </div>
  );
}
