import { useMemo, useState } from 'react';
import { CheckCircle2, XCircle } from 'lucide-react';
import { Callout, CodeBlock, Prose, SectionTitle, Tabs, Term, Toggle } from '../components/ui';
import { SvgFlow, type FNode, type FPacket } from '../components/diagram/SvgFlow';
import { TraceWaterfall } from '../components/trace/TraceWaterfall';
import { CodeRef } from '../components/CodeExampleView';
import { useLoop } from '../animation/useLoop';
import { IDS } from '../data/canonical';
import { buildTrace, type SpanSpec } from '../sim/traceUtils';
import { SERVICE_INFO } from '../sim/engine';
import { useProgress } from '../store/progress';

const DEFAULT_TP = `00-${IDS.trace}-${IDS.gateway}-01`;

interface Check {
  ok: boolean;
  text: string;
}
function decode(raw: string) {
  const v = raw.trim().toLowerCase().replace(/^traceparent:\s*/, '');
  const parts = v.split('-');
  const checks: Check[] = [];
  const hex = (s: string) => /^[0-9a-f]+$/.test(s);
  checks.push({ ok: parts.length === 4, text: `4 dash-separated fields (found ${parts.length})` });
  const [ver = '', trace = '', parent = '', flags = ''] = parts;
  checks.push({ ok: ver.length === 2 && hex(ver) && ver !== 'ff', text: `version is 2 hex chars, not ff ("${ver}")` });
  checks.push({ ok: trace.length === 32 && hex(trace), text: `trace-id is 32 hex chars (${trace.length})` });
  checks.push({ ok: !/^0+$/.test(trace), text: 'trace-id is not all zeros' });
  checks.push({ ok: parent.length === 16 && hex(parent), text: `parent-id is 16 hex chars (${parent.length})` });
  checks.push({ ok: !/^0+$/.test(parent), text: 'parent-id is not all zeros' });
  checks.push({ ok: flags.length === 2 && hex(flags), text: `flags is 2 hex chars ("${flags}")` });
  const valid = checks.every((c) => c.ok);
  const f = parseInt(flags, 16);
  return { valid, checks, ver, trace, parent, flags, sampled: Number.isFinite(f) ? (f & 1) === 1 : false };
}

function Decoder() {
  const { markExperiment } = useProgress();
  const [raw, setRaw] = useState(DEFAULT_TP);
  const d = decode(raw);
  const seg = [
    { v: d.ver, label: 'version', c: '#94a3b8', d: 'Format version. Always 00 today.' },
    { v: d.trace, label: 'trace-id', c: '#22d3ee', d: 'The whole request. Same in every service.' },
    { v: d.parent, label: 'parent-id', c: '#a78bfa', d: "The caller's span ID. It becomes the receiver's parentSpanId." },
    { v: d.flags, label: 'trace-flags', c: '#f5b83d', d: `Bit 0 = sampled. ${d.sampled ? '01 → this trace is being recorded.' : '00 → not sampled: downstream should not record it.'}` },
  ];
  const presets = [
    ['Valid (from the spec)', DEFAULT_TP],
    ['Not sampled', `00-${IDS.trace}-${IDS.order}-00`],
    ['All-zero trace ID', `00-00000000000000000000000000000000-${IDS.gateway}-01`],
    ['Truncated trace ID', `00-4bf92f3577b34da6-${IDS.gateway}-01`],
    ['Invalid version ff', `ff-${IDS.trace}-${IDS.gateway}-01`],
  ];
  return (
    <div className="card p-4 space-y-3">
      <div className="flex flex-wrap gap-1">
        {presets.map(([l, v]) => (
          <button key={l} className="btn btn-sm" onClick={() => { setRaw(v); markExperiment('traceparent-decoder'); }}>{l}</button>
        ))}
      </div>
      <input className="input w-full mono" value={raw} onChange={(e) => { setRaw(e.target.value); markExperiment('traceparent-decoder'); }} spellCheck={false} />
      <div className="flex flex-wrap items-center gap-1 mono text-[15px]">
        {seg.map((s, i) => (
          <span key={s.label} className="flex items-center gap-1">
            <span className="rounded px-1.5 py-0.5" style={{ background: s.c + '22', color: s.c }}>{s.v || '∅'}</span>
            {i < 3 && <span className="text-faint">-</span>}
          </span>
        ))}
      </div>
      <div className="grid gap-2 md:grid-cols-4">
        {seg.map((s) => (
          <div key={s.label} className="rounded-lg border border-line p-2 text-[12px]">
            <div className="font-semibold" style={{ color: s.c }}>{s.label}</div>
            <div className="text-muted">{s.d}</div>
          </div>
        ))}
      </div>
      <div className={`rounded-lg border p-2.5 text-[12px] ${d.valid ? 'border-ok/40 bg-ok/5' : 'border-bad/40 bg-bad/5'}`}>
        <div className={`font-semibold mb-1 ${d.valid ? 'text-ok' : 'text-bad'}`}>{d.valid ? 'Valid traceparent: the receiver continues this trace' : 'Invalid: the receiver must ignore it and start a NEW trace'}</div>
        <div className="grid gap-x-4 sm:grid-cols-2">
          {d.checks.map((c) => (
            <div key={c.text} className="flex items-center gap-1.5">
              {c.ok ? <CheckCircle2 size={12} className="text-ok" /> : <XCircle size={12} className="text-bad" />} {c.text}
            </div>
          ))}
        </div>
      </div>
    </div>
  );
}

/* ---------------- propagation simulator ---------------- */

interface Faults {
  unsupported: boolean; // a legacy service in the middle does not forward headers
  stripped: boolean; // an ingress / proxy strips unknown headers
  newTrace: boolean; // payment-service ignores incoming context (custom thread pool / no extract)
  misconfig: boolean; // payment-service configured for B3 only, upstream sends W3C
}

const HOPS = ['gw', 'order', 'legacy', 'proxy', 'payment'] as const;
const HOP_INFO: Record<(typeof HOPS)[number], { label: string; color: string; sub: string }> = {
  gw: { label: 'API Gateway', color: SERVICE_INFO['api-gateway'].color, sub: 'W3C tracecontext' },
  order: { label: 'Order Service', color: SERVICE_INFO['order-service'].color, sub: 'OTel Java agent' },
  legacy: { label: 'promo-legacy', color: '#94a3b8', sub: 'PHP, no OTel' },
  proxy: { label: 'egress proxy', color: '#64748b', sub: 'nginx' },
  payment: { label: 'Payment Service', color: SERVICE_INFO['payment-service'].color, sub: 'OTel Java agent' },
};

function propagate(f: Faults) {
  // returns header at each hop arrival + whether each hop continues the trace
  const out: { hop: string; header: string | null; trace: 'main' | 'new' | 'none'; why: string }[] = [];
  let header: string | null = null;
  for (const h of HOPS) {
    if (h === 'gw') {
      out.push({ hop: h, header: null, trace: 'main', why: 'No incoming context → starts trace 4bf92f…' });
      header = `traceparent: 00-${IDS.trace}-${IDS.gateway}-01`;
      continue;
    }
    if (h === 'order') {
      out.push({ hop: h, header, trace: 'main', why: 'Extracts traceparent → child span' });
      header = `traceparent: 00-${IDS.trace}-${IDS.order}-01`;
      continue;
    }
    if (h === 'legacy') {
      if (!f.unsupported) {
        out.push({ hop: h, header, trace: 'none', why: 'Not instrumented but forwards all headers unchanged (pass-through)' });
      } else {
        out.push({ hop: h, header, trace: 'none', why: 'Not instrumented AND builds a fresh HTTP request → header dropped' });
        header = null;
      }
      continue;
    }
    if (h === 'proxy') {
      out.push({ hop: h, header, trace: 'none', why: f.stripped ? 'Strips non-allow-listed headers → traceparent removed' : 'Forwards headers' });
      if (f.stripped) header = null;
      continue;
    }
    // payment-service
    if (!header) out.push({ hop: h, header, trace: 'new', why: 'No traceparent arrived → starts a NEW trace' });
    else if (f.misconfig) out.push({ hop: h, header, trace: 'new', why: 'Configured for B3 only (X-B3-TraceId); ignores traceparent → NEW trace' });
    else if (f.newTrace) out.push({ hop: h, header, trace: 'new', why: 'Work handed to an un-instrumented thread pool → context not attached → NEW trace' });
    else out.push({ hop: h, header, trace: 'main', why: 'Extracts traceparent → child of Order Service span' });
  }
  return out;
}

function PropagationSim() {
  const { markExperiment } = useProgress();
  const [f, setF] = useState<Faults>({ unsupported: false, stripped: false, newTrace: false, misconfig: false });
  const set = (k: keyof Faults, v: boolean) => {
    setF({ ...f, [k]: v });
    markExperiment('propagation-sim');
  };
  const hops = useMemo(() => propagate(f), [f]);
  const broken = hops[4].trace === 'new';
  const loop = useLoop(6000).t;
  const seg = Math.min(3, Math.floor(loop * 4));
  const local = loop * 4 - seg;
  const nodes: FNode[] = HOPS.map((h, i) => {
    const r = hops[i];
    return {
      id: h, x: 90 + i * 190, y: 110, w: 160, label: HOP_INFO[h].label, sub: HOP_INFO[h].sub, color: HOP_INFO[h].color,
      state: r.trace === 'new' ? 'error' : r.trace === 'none' ? 'dim' : 'done',
      badge: r.trace === 'main' ? 'trace 4bf92f…' : r.trace === 'new' ? 'NEW trace' : 'no span', badgeColor: r.trace === 'main' ? '#22d3ee' : r.trace === 'new' ? '#f0524d' : '#64748b',
    };
  });
  const edges = HOPS.slice(1).map((h, i) => ({ from: HOPS[i], to: h }));
  const hdr = hops[seg + 1].header;
  const packets: FPacket[] = [{ from: HOPS[seg], to: HOPS[seg + 1], p: local, label: hdr ? 'traceparent ✓' : 'no traceparent', color: hdr ? '#22d3ee' : '#f0524d', shape: 'card' }];
  const traces = useMemo(() => {
    const payment: SpanSpec = { service: 'payment-service', name: 'POST /payments/authorize', id: IDS.payment, at: 90, dur: 3800, ...(broken ? { traceId: '5d1f0b9a7c3e42e88a61f2c4d7b90e16' } : {}) };
    return buildTrace({
      traceId: IDS.trace,
      title: 'POST /api/v1/orders',
      root: { service: 'api-gateway', name: 'POST /api/v1/orders', id: IDS.gateway, at: 0, dur: 4000, children: [{ service: 'order-service', name: 'POST /orders', id: IDS.order, at: 20, dur: 3950, children: [payment] }] },
    });
  }, [broken]);
  return (
    <div className="space-y-3">
      <div className="card p-3">
        <div className="flex flex-wrap gap-4">
          <Toggle checked={f.unsupported} onChange={(v) => set('unsupported', v)} label="Unsupported service in the path" />
          <Toggle checked={f.stripped} onChange={(v) => set('stripped', v)} label="Proxy strips headers" />
          <Toggle checked={f.newTrace} onChange={(v) => set('newTrace', v)} label="Payment Service loses context on a thread pool" />
          <Toggle checked={f.misconfig} onChange={(v) => set('misconfig', v)} label="Propagator mismatch (B3 vs W3C)" />
        </div>
        <SvgFlow nodes={nodes} edges={edges} packets={packets} width={1000} height={210} />
        <div className="grid gap-2 md:grid-cols-5 text-[11.5px]">
          {hops.map((h) => (
            <div key={h.hop} className={`rounded-lg border p-2 ${h.trace === 'new' ? 'border-bad/50 bg-bad/5' : 'border-line'}`}>
              <div className="font-semibold">{HOP_INFO[h.hop as (typeof HOPS)[number]].label}</div>
              <div className="mono text-[10.5px] break-all text-faint">{h.header ? h.header.replace('traceparent: ', '') : '(no traceparent received)'}</div>
              <div className="mt-1 text-muted">{h.why}</div>
            </div>
          ))}
        </div>
      </div>
      <div className="text-[12.5px]">{broken ? <span className="text-bad font-semibold">Result: the trace is split in two. The payment span lives in another trace, so Order Service looks slow with no explanation.</span> : <span className="text-ok font-semibold">Result: one connected trace.</span>}</div>
      {traces.map((t) => (
        <div key={t.traceId}>
          <div className="text-[12px] mono text-muted mb-1">trace {t.traceId}</div>
          <TraceWaterfall trace={t} toolbar={false} details={false} defaultSlowest={false} />
        </div>
      ))}
    </div>
  );
}

function Carriers() {
  const [c, setC] = useState<'http' | 'grpc' | 'kafka' | 'rabbit'>('http');
  const code = {
    http: `POST /orders HTTP/1.1
Host: order-service:8080
traceparent: 00-${IDS.trace}-${IDS.gateway}-01
tracestate: shop=channel:web,dd=s:1
baggage: customer.tier=gold,shop.region=eu`,
    grpc: `// gRPC metadata (lower-case keys), injected by the OTel gRPC interceptor
:path        /inventory.v1.Inventory/Reserve
traceparent  00-${IDS.trace}-${IDS.order}-01
baggage      customer.tier=gold`,
    kafka: `// Kafka record headers – the producer injects, the consumer extracts
topic:   order-events
key:     ord-58213
headers: { traceparent: "00-${IDS.trace}-${IDS.order}-01" }
value:   {"type":"ORDER_CREATED","orderId":"ord-58213"}
// consumer span: kind CONSUMER, parent (or LINK) = producer span`,
    rabbit: `// AMQP message properties.headers
exchange: orders  routing_key: order.created
headers:  { traceparent: "00-${IDS.trace}-${IDS.order}-01" }`,
  }[c];
  return (
    <div className="space-y-2">
      <Tabs tabs={[{ id: 'http', label: 'HTTP / REST' }, { id: 'grpc', label: 'gRPC' }, { id: 'kafka', label: 'Kafka' }, { id: 'rabbit', label: 'RabbitMQ' }]} value={c} onChange={setC} />
      <CodeBlock lang="http" code={code} />
    </div>
  );
}

export default function ContextPropagation() {
  return (
    <div>
      <SectionTitle>What is propagated, and how?</SectionTitle>
      <Prose>
        <p>
          <Term>Context propagation</Term> is how one service tells the next "you are part of trace X, and my span Y is your parent". In-process, the context lives in a ThreadLocal. Across the network it is <strong>serialised into the request</strong> (inject) and{' '}
          <strong>read back</strong> by the receiver (extract). The W3C Trace Context standard defines two headers, <code>traceparent</code> and <code>tracestate</code>. W3C Baggage adds a third, <code>baggage</code>.
        </p>
      </Prose>

      <SectionTitle sub="Paste any traceparent or try the presets">Lab: traceparent decoder</SectionTitle>
      <Decoder />

      <SectionTitle sub="Turn on the failure modes and watch the header disappear, or get ignored, on its way to Payment Service">Lab: propagation simulator</SectionTitle>
      <PropagationSim />

      <SectionTitle>Carriers: HTTP, gRPC and message queues</SectionTitle>
      <Carriers />

      <SectionTitle>tracestate and baggage</SectionTitle>
      <div className="grid gap-3 md:grid-cols-2">
        <Callout kind="info" title="tracestate">
          Vendor-specific key-value pairs that travel with traceparent, for example a Datadog sampling priority or a vendor's own parent ID. Systems must forward entries they don't understand, can add their own entry at the front, and should keep it short (32 entries max).
        </Callout>
        <Callout kind="warn" title="baggage">
          Application key-values (customer.tier=gold) that every downstream service can read. It is not automatically added to spans: you copy what you need into span attributes. It is sent on every hop and can leak to third parties, so never put PII or secrets in it, and keep it small.
        </Callout>
      </div>

      <SectionTitle>Propagation formats</SectionTitle>
      <div className="card overflow-x-auto">
        <table className="lab-table">
          <thead><tr><th>Format</th><th>Headers</th><th>Notes</th></tr></thead>
          <tbody>
            <tr><td>W3C Trace Context</td><td className="mono text-[12px]">traceparent, tracestate</td><td className="text-muted">Default in OpenTelemetry; the standard to use.</td></tr>
            <tr><td>B3 (Zipkin)</td><td className="mono text-[12px]">X-B3-TraceId, X-B3-SpanId, X-B3-Sampled · or single b3</td><td className="text-muted">Common in older Spring Cloud Sleuth / Istio setups.</td></tr>
            <tr><td>Jaeger</td><td className="mono text-[12px]">uber-trace-id</td><td className="text-muted">Legacy Jaeger clients (deprecated).</td></tr>
            <tr><td>Datadog</td><td className="mono text-[12px]">x-datadog-trace-id, x-datadog-parent-id</td><td className="text-muted">dd-trace default; it also reads and writes W3C.</td></tr>
            <tr><td>AWS X-Ray</td><td className="mono text-[12px]">X-Amzn-Trace-Id</td><td className="text-muted">Root=1-…;Parent=…;Sampled=1</td></tr>
          </tbody>
        </table>
      </div>
      <p className="mt-2 text-[12.5px] text-muted">During a migration, configure a composite propagator (OTEL_PROPAGATORS=tracecontext,baggage,b3multi) so services can extract either format and inject both.</p>

      <SectionTitle>Code: propagation in Java</SectionTitle>
      <CodeRef id="otel-propagation" />
    </div>
  );
}
