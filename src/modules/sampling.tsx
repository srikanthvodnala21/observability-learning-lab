import { useEffect, useMemo, useState } from 'react';
import { Callout, CodeBlock, SectionTitle, SimNote, Slider, Toggle, Badge } from '../components/ui';
import { DEFAULT_CONFIG, simulateTimeline, type RequestResult } from '../sim/engine';
import { fmtMs } from '../sim/traceUtils';
import { useProgress } from '../store/progress';

const RATES = [1, 5, 10, 25, 50, 100];
const N = 1000;
const SPAN_BYTES = 1100; // ≈ average stored size of one span incl. attributes & index overhead

interface Req {
  traceId: string;
  error: boolean;
  slowMs: number;
  spans: number;
}

/** 1000 requests from the shared engine: 20 req/s for ~55 s, ~2% errors, a payment-processor slowdown burst */
function useRequests(): Req[] {
  return useMemo(() => {
    const tl = simulateTimeline({
      seed: 1901,
      durationSec: 62,
      scrapeSec: 15,
      maxSimRps: 25,
      maxTraces: 3000,
      config: (t) => ({ ...DEFAULT_CONFIG, rps: 20, errorPct: 1.5, paymentErrorPct: 1, paymentMs: t > 25 && t < 29 ? 2400 : 180 }),
    });
    const rs: RequestResult[] = tl.engine.requests.slice(0, N);
    return rs.map((r) => ({ traceId: r.traceId, error: r.status >= 500, slowMs: r.end - r.start, spans: r.spans.length }));
  }, []);
}

/** OTel TraceIdRatioBased: compare the lower 8 bytes (we use 52 bits for JS precision) to rate × 2^52 */
export function headSampled(traceId: string, ratePct: number) {
  const v = parseInt(traceId.slice(-13), 16) / 2 ** 52;
  return v < ratePct / 100;
}

type DotKind = 'kept' | 'keptErr' | 'keptSlow' | 'drop' | 'dropErr' | 'dropSlow';
const DOT: Record<DotKind, { fill: string; stroke?: string; label: string }> = {
  kept: { fill: '#22d3ee', label: 'kept · normal' },
  keptErr: { fill: '#f0524d', label: 'kept · error' },
  keptSlow: { fill: '#f5b83d', label: 'kept · slow (>2 s)' },
  drop: { fill: 'var(--color-panel3)', label: 'dropped · normal' },
  dropErr: { fill: 'transparent', stroke: '#f0524d', label: 'dropped · ERROR (lost!)' },
  dropSlow: { fill: 'transparent', stroke: '#f5b83d', label: 'dropped · SLOW (lost!)' },
};

function DotGrid({ kinds }: { kinds: DotKind[] }) {
  const [shown, setShown] = useState(0);
  const sig = kinds.join(',');
  useEffect(() => {
    setShown(0);
    let i = 0;
    const id = setInterval(() => {
      i += 40;
      setShown(Math.min(N, i));
      if (i >= N) clearInterval(id);
    }, 30);
    return () => clearInterval(id);
  }, [sig]);
  const cols = 50;
  return (
    <div>
      <svg viewBox={`0 0 ${cols * 12} ${Math.ceil(N / cols) * 12}`} className="w-full max-h-[460px]">
        {kinds.map((k, i) => {
          const d = DOT[i < shown ? k : 'drop'];
          return <circle key={i} cx={(i % cols) * 12 + 6} cy={Math.floor(i / cols) * 12 + 6} r={4} fill={i < shown ? d.fill : 'var(--color-panel2)'} stroke={i < shown ? d.stroke : undefined} strokeWidth={1.4} />;
        })}
      </svg>
      <div className="mt-2 flex flex-wrap gap-3 text-[11px] text-muted">
        {(Object.keys(DOT) as DotKind[]).map((k) => (
          <span key={k} className="flex items-center gap-1">
            <svg width="10" height="10"><circle cx="5" cy="5" r="4" fill={DOT[k].fill} stroke={DOT[k].stroke} strokeWidth={1.4} /></svg>
            {DOT[k].label} ({kinds.filter((x) => x === k).length})
          </span>
        ))}
      </div>
    </div>
  );
}

function classify(r: Req, kept: boolean, slowMs: number): DotKind {
  if (kept) return r.error ? 'keptErr' : r.slowMs > slowMs ? 'keptSlow' : 'kept';
  return r.error ? 'dropErr' : r.slowMs > slowMs ? 'dropSlow' : 'drop';
}

function Storage({ keptPct, spansPerTrace }: { keptPct: number; spansPerTrace: number }) {
  const [prodRps, setProdRps] = useState(2000);
  const perDay = prodRps * 86400 * (keptPct / 100) * spansPerTrace * SPAN_BYTES;
  const fmt = (b: number) => (b > 1e12 ? `${(b / 1e12).toFixed(2)} TB` : b > 1e9 ? `${(b / 1e9).toFixed(1)} GB` : `${(b / 1e6).toFixed(0)} MB`);
  return (
    <div className="rounded-xl border border-line bg-panel2 p-3 space-y-2 text-[12.5px]">
      <Slider label="Production traffic" value={prodRps} min={100} max={20000} step={100} onChange={setProdRps} format={(v) => `${v.toLocaleString()} req/s`} />
      <div className="grid grid-cols-2 gap-2">
        <div><div className="label">Stored per day</div><div className="text-xl font-bold mono">{fmt(perDay)}</div></div>
        <div><div className="label">15-day retention</div><div className="text-xl font-bold mono">{fmt(perDay * 15)}</div></div>
      </div>
      <div className="text-faint text-[11px]">≈ {spansPerTrace.toFixed(1)} spans/trace × {SPAN_BYTES} B/span (stored, incl. indexes). Real sizes vary 0.5–3 KB/span.</div>
    </div>
  );
}

function HeadSampling({ reqs }: { reqs: Req[] }) {
  const { markExperiment } = useProgress();
  const [rate, setRate] = useState(10);
  const kinds = reqs.map((r) => classify(r, headSampled(r.traceId, rate), 2000));
  const kept = kinds.filter((k) => k.startsWith('kept')).length;
  const errs = reqs.filter((r) => r.error).length;
  const slow = reqs.filter((r) => !r.error && r.slowMs > 2000).length;
  const keptErr = kinds.filter((k) => k === 'keptErr').length;
  const keptSlow = kinds.filter((k) => k === 'keptSlow').length;
  const spans = reqs.reduce((a, r) => a + r.spans, 0) / reqs.length;
  return (
    <div className="card p-4 space-y-3">
      <div className="flex flex-wrap items-center gap-2">
        <span className="label">Sampling rate</span>
        {RATES.map((r) => (
          <button key={r} className={`btn btn-sm ${rate === r ? 'btn-active' : ''}`} onClick={() => { setRate(r); markExperiment('head-sampling'); }}>{r}%</button>
        ))}
      </div>
      <div className="grid gap-4 lg:grid-cols-[1fr_300px]">
        <DotGrid kinds={kinds} />
        <div className="space-y-2 text-[12.5px]">
          <div className="grid grid-cols-2 gap-2">
            <div className="rounded-lg border border-line p-2"><div className="label">Traces kept</div><div className="text-xl font-bold mono">{kept} / {N}</div><div className="text-faint">expected ≈ {(N * rate) / 100}</div></div>
            <div className="rounded-lg border border-line p-2"><div className="label">Spans kept</div><div className="text-xl font-bold mono">{reqs.filter((_, i) => kinds[i].startsWith('kept')).reduce((a, r) => a + r.spans, 0).toLocaleString()}</div></div>
            <div className={`rounded-lg border p-2 ${keptErr < errs ? 'border-bad/50' : 'border-line'}`}><div className="label">Error traces kept</div><div className="text-xl font-bold mono">{keptErr} / {errs}</div></div>
            <div className={`rounded-lg border p-2 ${keptSlow < slow ? 'border-warn/50' : 'border-line'}`}><div className="label">Slow (&gt;2 s) kept</div><div className="text-xl font-bold mono">{keptSlow} / {slow}</div></div>
          </div>
          <Storage keptPct={rate} spansPerTrace={spans} />
        </div>
      </div>
      <div className="text-[12.5px] text-muted">
        The decision is made at the gateway, before anyone knows how the request will end. It is a pure function of the trace ID, so every service makes the <b className="text-ink">same</b> decision without coordination (sampled flag 01 in traceparent, honoured by parent-based samplers). At {rate}% you keep {keptErr} of {errs} errors: rare failures are mostly thrown away.
      </div>
    </div>
  );
}

function TailSampling({ reqs }: { reqs: Req[] }) {
  const { markExperiment } = useProgress();
  const [p, setP] = useState({ errors: true, slow: true, slowMs: 2000, normalPct: 5 });
  const set = (patch: Partial<typeof p>) => { setP({ ...p, ...patch }); markExperiment('tail-sampling'); };
  const decide = (r: Req) => (p.errors && r.error ? 'error policy' : p.slow && r.slowMs > p.slowMs ? 'latency policy' : headSampled(r.traceId, p.normalPct) ? 'probabilistic policy' : null);
  const decisions = reqs.map(decide);
  const kinds = reqs.map((r, i) => classify(r, decisions[i] !== null, p.slowMs));
  const kept = decisions.filter(Boolean).length;
  const byPolicy = ['error policy', 'latency policy', 'probabilistic policy'].map((k) => [k, decisions.filter((d) => d === k).length] as const);
  const spans = reqs.reduce((a, r) => a + r.spans, 0) / reqs.length;
  const errs = reqs.filter((r) => r.error).length;
  const slow = reqs.filter((r) => r.slowMs > p.slowMs).length;
  return (
    <div className="card p-4 space-y-3">
      <div className="grid gap-4 lg:grid-cols-[1fr_300px]">
        <div className="space-y-3">
          <div className="grid gap-3 sm:grid-cols-3">
            <Toggle checked={p.errors} onChange={(v) => set({ errors: v })} label="Keep all errors" />
            <div>
              <Toggle checked={p.slow} onChange={(v) => set({ slow: v })} label="Keep slow traces" />
              <Slider label="latency threshold" value={p.slowMs} min={500} max={4000} step={100} onChange={(v) => set({ slowMs: v })} format={fmtMs} />
            </div>
            <Slider label="Keep normal traces" value={p.normalPct} min={0} max={50} onChange={(v) => set({ normalPct: v })} format={(v) => `${v}%`} />
          </div>
          <DotGrid kinds={kinds} />
        </div>
        <div className="space-y-2 text-[12.5px]">
          <div className="rounded-lg border border-line p-2"><div className="label">Traces kept</div><div className="text-xl font-bold mono">{kept} / {N} ({((kept / N) * 100).toFixed(1)}%)</div></div>
          {byPolicy.map(([k, v]) => <div key={k} className="flex justify-between rounded-lg border border-line px-2 py-1"><span>{k}</span><span className="mono">{v}</span></div>)}
          <div className="text-ok">Errors kept: {reqs.filter((r, i) => r.error && decisions[i]).length} / {errs} · slow kept: {reqs.filter((r, i) => r.slowMs > p.slowMs && decisions[i]).length} / {slow}</div>
          <Storage keptPct={(kept / N) * 100} spansPerTrace={spans} />
        </div>
      </div>
      <Callout kind="warn" title="The cost of tail sampling">
        The Collector must <b>buffer every span of every trace</b> until the trace is complete (decision_wait, for example 10 s), then decide. At 2,000 req/s × 7 spans × 10 s that is about 140,000 spans in memory. All spans of a trace must reach the <b>same</b> Collector instance, which needs a load-balancing exporter keyed by trace ID. Late spans arriving after the decision are lost or sampled inconsistently.
      </Callout>
    </div>
  );
}

export default function Sampling() {
  const reqs = useRequests();
  return (
    <div>
      <SectionTitle>Why sample at all?</SectionTitle>
      <p className="text-[13.5px] text-muted leading-relaxed">
        At 2,000 requests/s with 7 spans each, you produce 14,000 spans per second, about 1.2 billion a day. Storing, indexing and sending all of them costs real money and CPU. Most of them look identical: fast, successful <code>GET /api/v1/products</code>. Sampling keeps a representative
        subset. The skill is in not throwing away the interesting ones.
      </p>

      <SectionTitle sub="1,000 requests generated by the shared simulation engine. Pick a rate and watch which traces survive.">Lab: head-based sampling</SectionTitle>
      <SimNote>Requests come from the engine (20 req/s for about 50 s, roughly 2% errors, and a 4-second payment-processor slowdown). The decision function is OTel&apos;s TraceIdRatioBased.</SimNote>
      <div className="mt-3"><HeadSampling reqs={reqs} /></div>

      <SectionTitle sub="Same 1,000 requests, decided after each trace completes">Lab: tail-based sampling</SectionTitle>
      <TailSampling reqs={reqs} />

      <SectionTitle>Comparison</SectionTitle>
      <div className="card overflow-x-auto">
        <table className="lab-table">
          <thead><tr><th></th><th>Head-based</th><th>Tail-based</th></tr></thead>
          <tbody>
            <tr><td>Decision made</td><td>At the start, at the first service</td><td>After the trace is complete, in the Collector</td></tr>
            <tr><td>Knows the outcome?</td><td>No</td><td>Yes: errors, latency, attributes</td></tr>
            <tr><td>Cost</td><td>Cheapest: unsampled spans are never even created or exported</td><td>Every span is exported and buffered; needs memory and trace-aware load balancing</td></tr>
            <tr><td>Keeps rare errors</td><td>Only at the sampling rate</td><td>All of them (by policy)</td></tr>
            <tr><td>Typical config</td><td className="mono text-[12px]">OTEL_TRACES_SAMPLER=parentbased_traceidratio, ARG=0.1</td><td className="mono text-[12px]">tail_sampling processor in a gateway Collector</td></tr>
          </tbody>
        </table>
      </div>
      <div className="mt-3 grid gap-3 md:grid-cols-3 text-[12.5px]">
        <div className="card p-3"><Badge tone="sky">Parent-based</Badge><p className="mt-1 text-muted">Downstream services follow the sampled flag they receive, so a trace is either complete or absent, never half-recorded.</p></div>
        <div className="card p-3"><Badge tone="violet">Rate limiting</Badge><p className="mt-1 text-muted">Keep at most N traces/s (with a per-endpoint reservoir in X-Ray and Datadog) so low-traffic endpoints are not starved by busy ones.</p></div>
        <div className="card p-3"><Badge tone="warn">Metrics before sampling</Badge><p className="mt-1 text-muted">Compute RED metrics from 100% of spans (spanmetrics connector or in-app) <i>before</i> sampling, or your rates and percentiles will be wrong.</p></div>
      </div>

      <SectionTitle>Collector tail-sampling config</SectionTitle>
      <CodeBlock
        lang="yaml"
        code={`processors:
  tail_sampling:
    decision_wait: 10s          # buffer spans this long per trace
    num_traces: 200000          # traces held in memory
    policies:
      - name: errors
        type: status_code
        status_code: { status_codes: [ERROR] }
      - name: slow
        type: latency
        latency: { threshold_ms: 2000 }
      - name: baseline
        type: probabilistic
        probabilistic: { sampling_percentage: 5 }
# a trace is kept if ANY policy says "sample"`}
      />
    </div>
  );
}
