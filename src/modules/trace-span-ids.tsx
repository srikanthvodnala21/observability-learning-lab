import { useMemo, useState } from 'react';
import { motion, AnimatePresence } from 'framer-motion';
import { Callout, CodeBlock, KV, Prose, SectionTitle, Tabs, Term } from '../components/ui';
import { useTimeline } from '../animation/useTimeline';
import { PlaybackControls } from '../animation/PlaybackControls';
import { TraceWaterfall } from '../components/trace/TraceWaterfall';
import { IDS, canonicalTrace } from '../data/canonical';
import { buildTrace, fmtMs, summarize } from '../sim/traceUtils';
import { SERVICE_INFO } from '../sim/engine';
import { Rng } from '../sim/rng';
import { useProgress } from '../store/progress';

interface TNode {
  key: string;
  svc: keyof typeof SERVICE_INFO;
  name: string;
  id: string;
  parent?: string;
  x: number;
  y: number;
  dur: number;
}
const TREE: TNode[] = [
  { key: 'gw', svc: 'api-gateway', name: 'POST /api/v1/orders', id: IDS.gateway, x: 400, y: 50, dur: 4500 },
  { key: 'auth', svc: 'auth-service', name: 'POST /auth/validate', id: IDS.auth, parent: IDS.gateway, x: 200, y: 170, dur: 40 },
  { key: 'order', svc: 'order-service', name: 'POST /orders', id: IDS.order, parent: IDS.gateway, x: 600, y: 170, dur: 4400 },
  { key: 'payment', svc: 'payment-service', name: 'POST /payments/authorize', id: IDS.payment, parent: IDS.order, x: 470, y: 300, dur: 3800 },
  { key: 'db', svc: 'orders-db', name: 'INSERT orders', id: IDS.db, parent: IDS.order, x: 730, y: 300, dur: 200 },
];

function SpanTree() {
  const { markExperiment } = useProgress();
  const tl = useTimeline(TREE.map(() => 1300));
  const [sel, setSel] = useState<string>(IDS.order);
  const shown = TREE.slice(0, tl.step + 1);
  const n = TREE.find((t) => t.id === sel) ?? TREE[0];
  const parent = TREE.find((t) => t.id === n.parent);
  const children = TREE.filter((t) => t.parent === n.id);
  return (
    <div className="card overflow-hidden">
      <div className="grid gap-3 p-3 lg:grid-cols-[1fr_340px]">
        <svg viewBox="0 0 800 370" className="w-full max-h-[520px]">
          {shown
            .filter((t) => t.parent)
            .map((t) => {
              const p = TREE.find((x) => x.id === t.parent)!;
              return (
                <motion.path
                  key={'e' + t.key}
                  d={`M${p.x},${p.y + 28} C${p.x},${(p.y + t.y) / 2 + 14} ${t.x},${(p.y + t.y) / 2 - 14} ${t.x},${t.y - 28}`}
                  stroke="var(--color-faint)"
                  strokeWidth={1.6}
                  fill="none"
                  initial={{ pathLength: 0 }}
                  animate={{ pathLength: 1 }}
                  transition={{ duration: 0.6 }}
                />
              );
            })}
          {shown.map((t) => (
            <motion.g key={t.key} initial={{ opacity: 0, scale: 0.6 }} animate={{ opacity: 1, scale: 1 }} style={{ transformOrigin: `${t.x}px ${t.y}px`, cursor: 'pointer' }} onClick={() => { setSel(t.id); markExperiment('trace-tree'); }}>
              <rect x={t.x - 95} y={t.y - 28} width={190} height={56} rx={10} fill="var(--color-panel2)" stroke={sel === t.id ? 'var(--color-accent)' : SERVICE_INFO[t.svc].color} strokeWidth={sel === t.id ? 2.5 : 1.4} />
              <rect x={t.x - 95} y={t.y - 28} width={5} height={56} rx={2} fill={SERVICE_INFO[t.svc].color} />
              <text x={t.x - 82} y={t.y - 10} fontSize={12} fontWeight={600} fill="var(--color-ink)">{SERVICE_INFO[t.svc].label.replace(' (PostgreSQL)', '')}</text>
              <text x={t.x - 82} y={t.y + 5} fontSize={10.5} fill="var(--color-muted)">{t.name}</text>
              <text x={t.x - 82} y={t.y + 20} fontSize={10.5} fontFamily="ui-monospace,monospace" fill="var(--color-accent)">{t.id}</text>
              <text x={t.x + 88} y={t.y - 10} fontSize={10} textAnchor="end" fill="var(--color-faint)">{fmtMs(t.dur)}</text>
            </motion.g>
          ))}
          <text x={400} y={360} textAnchor="middle" fontSize={11} fill="var(--color-faint)">
            every node: traceId = {IDS.trace}
          </text>
        </svg>
        <AnimatePresence mode="wait">
          <motion.div key={n.id} initial={{ opacity: 0, x: 8 }} animate={{ opacity: 1, x: 0 }} exit={{ opacity: 0 }} className="rounded-xl border border-line bg-panel2 p-3 text-[12.5px] space-y-1.5">
            <div className="font-semibold" style={{ color: SERVICE_INFO[n.svc].color }}>{SERVICE_INFO[n.svc].label}</div>
            <KV k="traceId" v={IDS.trace} />
            <KV k="spanId" v={n.id} />
            <KV k="parentSpanId" v={n.parent ?? '— (none: this is the ROOT span)'} />
            <KV k="name" v={n.name} />
            <KV k="duration" v={fmtMs(n.dur)} />
            <div className="pt-1 text-muted">
              {parent ? (
                <>Parent is <b className="text-ink">{SERVICE_INFO[parent.svc].label}</b> because that service <i>made the call</i> that started this span.</>
              ) : (
                <>No parent: the gateway received a request without trace context, so it started the trace.</>
              )}{' '}
              {children.length ? <>Children: {children.map((c) => SERVICE_INFO[c.svc].label).join(', ')}.</> : <>No children: a leaf span.</>}
            </div>
          </motion.div>
        </AnimatePresence>
      </div>
      <PlaybackControls tl={tl} total={TREE.length} />
    </div>
  );
}

/* ------------- broken context ------------- */

type Broken = 'ok' | 'lost' | 'missing' | 'wrongparent';
const OTHER_TRACE = '9c1e4a27d05b3f8e6a2c71d4b9e08f53';

function brokenTraces(kind: Broken) {
  const base = canonicalTrace();
  if (kind === 'ok') return [base];
  const spec = (payment: Record<string, unknown>, dbMissing = false) =>
    buildTrace({
      traceId: IDS.trace,
      title: 'POST /api/v1/orders',
      root: {
        service: 'api-gateway', name: 'POST /api/v1/orders', id: IDS.gateway, at: 0, dur: 4500,
        children: [
          { service: 'auth-service', name: 'POST /auth/validate', id: IDS.auth, at: 5, dur: 40 },
          {
            service: 'order-service', name: 'POST /orders', id: IDS.order, at: 50, dur: 4400,
            children: [
              { service: 'payment-service', name: 'POST /payments/authorize', id: IDS.payment, at: 80, dur: 3800, ...payment },
              ...(dbMissing ? [] : [{ service: 'orders-db', name: 'INSERT shop.orders', kind: 'CLIENT' as const, id: IDS.db, at: 3920, dur: 200 }]),
            ],
          },
        ],
      },
    });
  if (kind === 'lost') return spec({ traceId: OTHER_TRACE });
  if (kind === 'missing') return spec({}, true);
  // the payment span claims a parent ID that was never exported (e.g. an un-sampled/uninstrumented proxy hop)
  return [ { ...spec({})[0], spans: spec({})[0].spans.map((s) => (s.spanId === IDS.payment ? { ...s, parentSpanId: 'e3b0c44298fc1c14' } : s)) } ];
}

const BROKEN_TEXT: Record<Broken, { title: string; what: string; see: string; fix: string }> = {
  ok: { title: 'Healthy', what: 'Every service extracts the incoming traceparent and injects it into its outgoing calls.', see: 'One trace with 5 spans in the correct tree.', fix: '—' },
  lost: {
    title: 'Context lost',
    what: 'Payment Service uses an HTTP client that is not instrumented (or a custom thread pool), so the traceparent is not read. It starts a new trace with a new trace ID.',
    see: `Two traces. The original has a hole: Order Service is busy for 4.4 s with no child explaining it. A separate trace ${OTHER_TRACE.slice(0, 8)}… holds the payment span as its own root.`,
    fix: 'Instrument the server framework or add the OTel agent. Make sure the extract/inject propagator is configured (W3C tracecontext) and context is passed to async executors.',
  },
  missing: {
    title: 'Missing child span',
    what: 'The DB driver is not instrumented (for example a JDBC wrapper the agent does not support), so no span is created for the INSERT.',
    see: 'The trace is still one tree, but Order Service has 200 ms of unexplained self time after the payment call. You cannot tell whether it was the database or Order Service itself.',
    fix: 'Enable the JDBC instrumentation, or wrap the call in a manual span (tracer.spanBuilder("INSERT orders")).',
  },
  wrongparent: {
    title: 'Parent never arrives',
    what: 'The payment span points to parentSpanId e3b0c44298fc1c14, which nobody exported. This happens when a proxy creates a span but drops it, or with partial sampling decisions.',
    see: 'The backend cannot attach the span to the tree, so it is shown as an orphan (warning icon) at the top level.',
    fix: 'Respect the sampled flag consistently (parent-based sampling) and make sure every hop that creates a span also exports it.',
  },
};

function BrokenContext() {
  const { markExperiment } = useProgress();
  const [kind, setKind] = useState<Broken>('lost');
  const traces = useMemo(() => brokenTraces(kind), [kind]);
  const t = BROKEN_TEXT[kind];
  return (
    <div className="space-y-3">
      <Tabs
        tabs={(Object.keys(BROKEN_TEXT) as Broken[]).map((k) => ({ id: k, label: BROKEN_TEXT[k].title }))}
        value={kind}
        onChange={(v) => {
          setKind(v);
          markExperiment('broken-context');
        }}
      />
      <div className="grid gap-2 md:grid-cols-3 text-[12.5px]">
        <div className="card p-3"><div className="label mb-1">What happened</div>{t.what}</div>
        <div className="card p-3"><div className="label mb-1">What you see</div>{t.see}</div>
        <div className="card p-3"><div className="label mb-1">Fix</div>{t.fix}</div>
      </div>
      {traces.map((tr) => {
        const s = summarize(tr);
        return (
          <div key={tr.traceId} className="space-y-1">
            <div className="text-[12px] text-muted">
              trace <span className="mono text-ink">{tr.traceId}</span> · {tr.spans.length} spans {s.orphans > 0 && <span className="text-warn">· {s.orphans} orphan span(s)</span>}
            </div>
            <TraceWaterfall trace={tr} toolbar={false} details={false} defaultSlowest={false} />
          </div>
        );
      })}
    </div>
  );
}

function IdGenerator() {
  const [seed, setSeed] = useState(1);
  const r = useMemo(() => new Rng(seed * 7919), [seed]);
  const trace = r.traceId();
  const span = r.spanId();
  return (
    <div className="card p-4 text-[12.5px] space-y-2">
      <div className="flex items-center justify-between">
        <span className="label">Generate IDs like an OTel SDK</span>
        <button className="btn btn-sm" onClick={() => setSeed(seed + 1)}>Generate</button>
      </div>
      <div className="mono text-[14px] break-all"><span className="text-faint">trace-id </span><span className="text-accent">{trace}</span></div>
      <div className="mono text-[14px]"><span className="text-faint">span-id  </span><span className="text-violet">{span}</span></div>
      <div className="text-muted">
        Trace ID: 16 bytes = 128 bits = 32 lowercase hex chars. Span ID: 8 bytes = 64 bits = 16 hex chars. All zeros is invalid. With 2<sup>128</sup> possibilities, two random trace IDs will practically never collide, so services can create them independently without coordinating.
      </div>
    </div>
  );
}

export default function TraceSpanIds() {
  return (
    <div>
      <SectionTitle>Trace ID: the request&apos;s identity</SectionTitle>
      <Prose>
        <p>
          The <Term>trace ID</Term> is created <strong>once</strong>, by the first instrumented service that sees the request without existing context, which is usually the gateway or load balancer. Every span created while serving that request copies it. The backend groups spans by trace ID to rebuild the trace,
          and logs that contain the same trace ID can be joined to it.
        </p>
        <p>
          The <Term>span ID</Term> is new for every span. A span stores its own ID and its <b>parentSpanId</b>: the span ID of whatever caused it. Those parent pointers turn a flat list of spans into a tree.
        </p>
      </Prose>
      <div className="grid gap-3 md:grid-cols-2 mt-3">
        <IdGenerator />
        <CodeBlock
          lang="json"
          title="three of the exported spans (OTLP, simplified)"
          code={`[
  { "traceId": "${IDS.trace}", "spanId": "${IDS.gateway}",
    "parentSpanId": "",                 "name": "POST /api/v1/orders" },
  { "traceId": "${IDS.trace}", "spanId": "${IDS.order}",
    "parentSpanId": "${IDS.gateway}", "name": "POST /orders" },
  { "traceId": "${IDS.trace}", "spanId": "${IDS.payment}",
    "parentSpanId": "${IDS.order}", "name": "POST /payments/authorize" }
]`}
        />
      </div>

      <SectionTitle sub="Press Play to build the tree. Click any span to inspect its IDs and see why it has that parent.">Lab: the span tree</SectionTitle>
      <SpanTree />
      <div className="mt-3">
        <Callout kind="tip" title="The rule">
          The parent is <b>whoever made the call</b>, not the first service in the trace. The DB span&apos;s parent is Order Service, not the gateway. Auth and Order Service are siblings because the gateway called both.
        </Callout>
      </div>

      <SectionTitle>The same trace as a waterfall</SectionTitle>
      <TraceWaterfall trace={canonicalTrace()} />

      <SectionTitle sub="Four ways the IDs go wrong in production, and how each one looks in the trace backend">Lab: broken context</SectionTitle>
      <BrokenContext />
    </div>
  );
}
