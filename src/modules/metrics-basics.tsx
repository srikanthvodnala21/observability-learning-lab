import { useRef, useState, type ReactNode } from 'react';
import { Bar, BarChart, CartesianGrid, ResponsiveContainer, Tooltip, XAxis, YAxis, ReferenceLine } from 'recharts';
import { Pause, Play, Power } from 'lucide-react';
import { Callout, CodeBlock, Prose, SectionTitle, SimNote, Slider, Tabs, Term, Toggle } from '../components/ui';
import { TimeChart } from '../components/metrics/TimeChart';
import { CodeRef } from '../components/CodeExampleView';
import { useInterval } from '../animation/useLoop';
import { Rng } from '../sim/rng';
import { BASE_TIME, HIST_BUCKETS, quantile } from '../sim/engine';
import { bucketQuantile } from '../sim/promql';
import { axisTick, chartTooltip } from '../components/chartStyles';
import { useProgress } from '../store/progress';

const TICK = 500; // real ms per sample; each sample = 5 simulated seconds

function TypeCard({ name, def, example, when, mistakes, children }: { name: string; def: ReactNode; example: string; when: string; mistakes: string[]; children: ReactNode }) {
  return (
    <div className="card p-4 space-y-3">
      <div className="grid gap-3 lg:grid-cols-[320px_1fr]">
        <div className="space-y-2 text-[13px]">
          <div className="text-lg font-bold text-accent">{name}</div>
          <div className="text-muted">{def}</div>
          <div>
            <span className="label">Real-world example</span>
            <div className="mono text-[12px] mt-0.5">{example}</div>
          </div>
          <div>
            <span className="label">When to use it</span>
            <div className="text-muted mt-0.5">{when}</div>
          </div>
          <div>
            <span className="label">Common mistakes</span>
            <ul className="mt-0.5 list-disc pl-5 text-muted space-y-0.5">
              {mistakes.map((m) => (
                <li key={m}>{m}</li>
              ))}
            </ul>
          </div>
        </div>
        <div className="min-w-0">{children}</div>
      </div>
    </div>
  );
}

function useClock(running: boolean, f: () => void) {
  useInterval(() => running && f(), TICK);
}

function CounterGen() {
  const { markExperiment } = useProgress();
  const [rps, setRps] = useState(20);
  const [running, setRunning] = useState(true);
  const s = useRef({ t: BASE_TIME, v: 0, data: [] as { t: number; total: number; rate: number }[], rng: new Rng(1) });
  const [, force] = useState(0);
  useClock(running, () => {
    const x = s.current;
    x.t += 5000;
    x.v += Math.max(0, Math.round(rps * 5 + x.rng.normal() * Math.sqrt(rps * 5)));
    // rate over the last 30 s (6 samples), with counter-reset handling – like PromQL rate()
    const win = [...x.data.slice(-6), { t: x.t, total: x.v, rate: 0 }];
    let inc = 0;
    for (let i = 1; i < win.length; i++) inc += win[i].total >= win[i - 1].total ? win[i].total - win[i - 1].total : win[i].total;
    const rate = win.length > 1 ? inc / ((win[win.length - 1].t - win[0].t) / 1000) : 0;
    x.data = [...x.data, { t: x.t, total: x.v, rate }].slice(-60);
    force((n) => n + 1);
  });
  return (
    <div className="space-y-2">
      <div className="flex flex-wrap items-center gap-3">
        <div className="w-56">
          <Slider label="Incoming requests" value={rps} min={0} max={100} onChange={setRps} format={(v) => `${v}/s`} />
        </div>
        <button className="btn btn-sm" onClick={() => setRunning(!running)}>
          {running ? <Pause size={13} /> : <Play size={13} />}
        </button>
        <button
          className="btn btn-sm btn-danger"
          onClick={() => {
            s.current.v = 0;
            markExperiment('metric-types');
          }}
        >
          <Power size={13} /> Restart process (counter resets to 0)
        </button>
      </div>
      <div className="grid gap-2 md:grid-cols-2">
        <TimeChart title="http_requests_total (raw counter)" data={s.current.data} series={[{ key: 'total', label: 'total', color: '#22d3ee' }]} height={150} digits={0} />
        <TimeChart title="rate(http_requests_total[30s])" data={s.current.data} series={[{ key: 'rate', label: 'req/s', color: '#2fbf71' }]} height={150} unit="/s" />
      </div>
      <p className="text-[12px] text-muted">The raw value only ever climbs (until a restart). rate() turns it into "requests per second" and treats a drop to zero as a reset rather than a negative rate.</p>
    </div>
  );
}

function GaugeGen() {
  const [target, setTarget] = useState(55);
  const [leak, setLeak] = useState(false);
  const s = useRef({ t: BASE_TIME, v: 55, base: 55, data: [] as { t: number; v: number }[], rng: new Rng(2) });
  const [, force] = useState(0);
  useClock(true, () => {
    const x = s.current;
    x.t += 5000;
    if (leak) x.base = Math.min(98, x.base + 0.8);
    else x.base += (target - x.base) * 0.3;
    // sawtooth: heap fills, GC frees it
    x.v = x.v > x.base + 8 ? x.base - 4 : x.v + 2.5 + x.rng.normal();
    x.data = [...x.data, { t: x.t, v: Math.max(0, Math.min(100, x.v)) }].slice(-60);
    force((n) => n + 1);
  });
  return (
    <div className="space-y-2">
      <div className="flex flex-wrap items-center gap-4">
        <div className="w-56">
          <Slider label="Working-set memory" value={target} min={10} max={95} onChange={(v) => { setTarget(v); setLeak(false); }} format={(v) => `${v}%`} />
        </div>
        <Toggle checked={leak} onChange={setLeak} label="Simulate a memory leak" />
      </div>
      <TimeChart title="jvm_memory_used_bytes / max (gauge, %)" data={s.current.data} series={[{ key: 'v', label: 'heap %', color: '#a78bfa' }]} height={160} unit="%" domain={[0, 100]} threshold={90} />
      <p className="text-[12px] text-muted">A gauge is a snapshot of "how much right now". It can go up and down. Never apply rate() to it – use avg_over_time / max_over_time or deriv() instead.</p>
    </div>
  );
}

function sampleLatency(rng: Rng, median: number, tail: number) {
  // mixture: most requests around the median, a fraction in a slow tail
  return rng.chance(tail / 100) ? rng.latency(median * 8, 0.4) : rng.latency(median, 0.35);
}

function HistogramGen() {
  const [median, setMedian] = useState(0.12);
  const [tail, setTail] = useState(5);
  const [cumulative, setCumulative] = useState(true);
  const s = useRef({ rng: new Rng(3), obs: [] as number[] });
  const [, force] = useState(0);
  useClock(true, () => {
    const x = s.current;
    for (let i = 0; i < 40; i++) x.obs.push(sampleLatency(x.rng, median, tail));
    if (x.obs.length > 4000) x.obs.splice(0, x.obs.length - 4000);
    force((n) => n + 1);
  });
  const obs = s.current.obs;
  const buckets = [...HIST_BUCKETS, Infinity].map((le) => ({ le, c: obs.filter((o) => o <= le).length }));
  const bars = buckets.map((b, i) => ({ le: b.le === Infinity ? '+Inf' : String(b.le), count: cumulative ? b.c : b.c - (i ? buckets[i - 1].c : 0) }));
  const est = bucketQuantile(0.95, buckets) ?? 0;
  const exact = quantile(obs.slice().sort((a, b) => a - b), 0.95);
  return (
    <div className="space-y-2">
      <div className="grid gap-3 sm:grid-cols-3 items-end">
        <Slider label="Typical (median) latency" value={median} min={0.02} max={1} step={0.01} onChange={(v) => { setMedian(v); s.current.obs = []; }} format={(v) => `${(v * 1000).toFixed(0)} ms`} />
        <Slider label="Slow tail" value={tail} min={0} max={30} onChange={(v) => { setTail(v); s.current.obs = []; }} format={(v) => `${v}% of requests`} />
        <Toggle checked={cumulative} onChange={setCumulative} label="Show cumulative (how Prometheus stores it)" />
      </div>
      <div className="card p-3">
        <div className="mb-1 flex flex-wrap items-center justify-between gap-2">
          <span className="text-[12.5px] font-semibold">http_request_duration_seconds_bucket{'{le=…}'} – {obs.length} observations</span>
          {cumulative && <span className="text-[10.5px] text-warn">- - - 95% of observations</span>}
        </div>
        <div style={{ height: 170 }}>
          <ResponsiveContainer width="100%" height="100%">
            <BarChart data={bars}>
              <CartesianGrid stroke="var(--color-line)" strokeDasharray="3 3" vertical={false} />
              <XAxis dataKey="le" tick={axisTick} label={{ value: 'le (seconds, upper bound)', position: 'insideBottom', offset: -2, fill: 'var(--color-muted)', fontSize: 10 }} height={32} />
              <YAxis tick={axisTick} />
              <Tooltip contentStyle={chartTooltip} />
              <Bar dataKey="count" fill="#f472b6" isAnimationActive={false} radius={[3, 3, 0, 0]} />
              {cumulative && <ReferenceLine y={obs.length * 0.95} stroke="var(--color-warn)" strokeDasharray="4 3" />}
            </BarChart>
          </ResponsiveContainer>
        </div>
      </div>
      <div className="grid gap-2 sm:grid-cols-2 text-[12.5px]">
        <div className="rounded-lg border border-line bg-panel2 p-2.5">
          histogram_quantile(0.95, …) estimate: <b className="mono text-accent">{(est * 1000).toFixed(0)} ms</b>
        </div>
        <div className="rounded-lg border border-line bg-panel2 p-2.5">
          exact p95 of raw observations: <b className="mono">{(exact * 1000).toFixed(0)} ms</b>
        </div>
      </div>
      <p className="text-[12px] text-muted">The estimate interpolates linearly inside the bucket where the 95th percentile falls, so its accuracy depends on bucket boundaries. Choose buckets around your SLO threshold (e.g. 0.25, 0.5, 1 s).</p>
    </div>
  );
}

function SummaryGen() {
  const s = useRef({ rng: new Rng(4), a: [] as number[], b: [] as number[] });
  const [, force] = useState(0);
  useClock(true, () => {
    const x = s.current;
    // pod A is healthy & busy, pod B is slow but gets little traffic
    for (let i = 0; i < 45; i++) x.a.push(sampleLatency(x.rng, 0.08, 1));
    for (let i = 0; i < 5; i++) x.b.push(sampleLatency(x.rng, 0.9, 5));
    x.a = x.a.slice(-2700);
    x.b = x.b.slice(-300);
    force((n) => n + 1);
  });
  const q = (arr: number[], p: number) => quantile(arr.slice().sort((a, b) => a - b), p);
  const pa = q(s.current.a, 0.95);
  const pb = q(s.current.b, 0.95);
  const truth = q([...s.current.a, ...s.current.b], 0.95);
  const rows = [
    { k: 'Pod A summary {quantile="0.95"}', v: pa, note: '45 req/s' },
    { k: 'Pod B summary {quantile="0.95"}', v: pb, note: '5 req/s' },
    { k: 'avg(quantile) across pods – WRONG', v: (pa + pb) / 2, note: 'what many dashboards do', bad: true },
    { k: 'True p95 of all requests', v: truth, note: 'what users experienced', good: true },
  ];
  return (
    <div className="space-y-2">
      <div className="card overflow-hidden">
        <table className="lab-table">
          <tbody>
            {rows.map((r) => (
              <tr key={r.k}>
                <td className={r.bad ? 'text-bad' : r.good ? 'text-ok' : ''}>{r.k}</td>
                <td className="mono">{(r.v * 1000).toFixed(0)} ms</td>
                <td className="text-muted text-[12px]">{r.note}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      <CodeBlock
        lang="text"
        title="what a summary exposes (client-side quantiles over a sliding window)"
        code={`http_request_duration_seconds{quantile="0.5"}  ${(q(s.current.a, 0.5)).toFixed(3)}
http_request_duration_seconds{quantile="0.95"} ${pa.toFixed(3)}
http_request_duration_seconds{quantile="0.99"} ${q(s.current.a, 0.99).toFixed(3)}
http_request_duration_seconds_sum   ${s.current.a.reduce((x, y) => x + y, 0).toFixed(1)}
http_request_duration_seconds_count ${s.current.a.length}`}
      />
      <p className="text-[12px] text-muted">Summaries are accurate for one instance, but quantiles are not additive: averaging them across pods gives a number nobody experienced. With histograms you sum the buckets first and compute one quantile.</p>
    </div>
  );
}

function Cardinality() {
  const [labels, setLabels] = useState([
    { name: 'method', n: 4, on: true },
    { name: 'status', n: 6, on: true },
    { name: 'route', n: 25, on: true },
    { name: 'instance', n: 12, on: true },
    { name: 'user_id', n: 2_000_000, on: false },
    { name: 'trace_id', n: 50_000_000, on: false },
  ]);
  const series = labels.filter((l) => l.on).reduce((a, l) => a * l.n, 1);
  const bytes = series * 3 * 1024; // ~3 KiB per active series in Prometheus memory (rule of thumb)
  const fmt = (n: number) => (n >= 1e9 ? `${(n / 1e9).toFixed(1)} billion` : n >= 1e6 ? `${(n / 1e6).toFixed(1)} million` : n.toLocaleString());
  return (
    <div className="card p-4">
      <div className="grid gap-4 md:grid-cols-[1fr_280px]">
        <div className="space-y-2">
          <div className="mono text-[12.5px]">
            http_requests_total{'{'}
            {labels
              .filter((l) => l.on)
              .map((l) => l.name)
              .join(', ')}
            {'}'}
          </div>
          {labels.map((l, i) => (
            <div key={l.name} className="flex items-center gap-3 text-[12.5px]">
              <Toggle checked={l.on} onChange={(v) => setLabels(labels.map((x, j) => (j === i ? { ...x, on: v } : x)))} label={<span className={`mono w-20 inline-block ${l.n > 1000 ? 'text-bad' : ''}`}>{l.name}</span>} />
              <span className="text-muted">distinct values:</span>
              <span className="mono">{l.n.toLocaleString()}</span>
            </div>
          ))}
        </div>
        <div className={`rounded-xl border p-4 ${series > 1e6 ? 'border-bad/50 bg-bad/10' : 'border-line bg-panel2'}`}>
          <div className="label">Active time series</div>
          <div className={`text-2xl font-bold mono ${series > 1e6 ? 'text-bad' : ''}`}>{fmt(series)}</div>
          <div className="mt-1 text-[12px] text-muted">≈ {bytes > 1e12 ? `${(bytes / 1e12).toFixed(1)} TB` : bytes > 1e9 ? `${(bytes / 1e9).toFixed(1)} GB` : `${(bytes / 1e6).toFixed(1)} MB`} of TSDB memory (≈3 KiB per series, rule of thumb)</div>
          <div className="mt-2 text-[12px]">{series > 1e6 ? 'Cardinality explosion – Prometheus will OOM, and SaaS bills are per custom metric/series.' : 'Healthy: every label has a small, bounded set of values.'}</div>
        </div>
      </div>
    </div>
  );
}

export default function MetricsBasics() {
  const [type, setType0] = useState<'counter' | 'gauge' | 'histogram' | 'summary'>('counter');
  const { markExperiment } = useProgress();
  const setType = (t: typeof type) => {
    setType0(t);
    markExperiment('metric-types');
  };
  return (
    <div>
      <SectionTitle>What is a metric?</SectionTitle>
      <Prose>
        <p>
          A <Term>metric</Term> is a <strong>number measured repeatedly over time</strong>: requests per second, CPU percentage, queue length, p95 latency. Each measurement is a sample <code>(timestamp, value)</code>, and the sequence of samples for one thing is a{' '}
          <Term>time series</Term>.
        </p>
        <p>
          Where a log says <i>"request 7f3a failed with a timeout at 10:30:04.020"</i>, a metric says <i>"between 10:30 and 10:31, 112 requests per second, 3.2% failed, p95 = 840 ms"</i>. It is aggregated, compact and cheap to keep for months – perfect for dashboards, trends
          and alerts.
        </p>
      </Prose>

      <SectionTitle sub="Logs are events; metrics are pre-aggregated numbers.">Why logs alone are not sufficient</SectionTitle>
      <div className="card overflow-x-auto">
        <table className="lab-table">
          <thead>
            <tr>
              <th>Question</th>
              <th>Answer from logs</th>
              <th>Answer from metrics</th>
            </tr>
          </thead>
          <tbody>
            <tr>
              <td>How many requests per second right now?</td>
              <td>Count millions of access-log lines in a time window – slow and expensive at query time</td>
              <td>rate(http_requests_total[1m]) – reads a few hundred samples</td>
            </tr>
            <tr>
              <td>What was p95 latency for the last 90 days?</td>
              <td>Logs from 90 days ago are usually deleted (retention)</td>
              <td>Downsampled metrics are kept for months/years</td>
            </tr>
            <tr>
              <td>Alert when error rate &gt; 2% for 5 minutes</td>
              <td>Possible, but heavy recurring queries</td>
              <td>Designed for exactly this</td>
            </tr>
            <tr>
              <td>Why did request 7f3a fail?</td>
              <td className="text-ok">Logs win – they have the details</td>
              <td>Metrics cannot tell you about one request</td>
            </tr>
          </tbody>
        </table>
      </div>

      <SectionTitle>Anatomy of a time series</SectionTitle>
      <div className="card p-4">
        <div className="mono text-[15px] flex flex-wrap items-baseline gap-x-1">
          <span className="text-accent" title="metric name">http_requests_total</span>
          <span>{'{'}</span>
          <span className="text-violet">service</span>=<span className="text-warn">"order-service"</span>, <span className="text-violet">method</span>=<span className="text-warn">"GET"</span>, <span className="text-violet">status</span>=<span className="text-warn">"500"</span>
          <span>{'}'}</span>
          <span className="ml-3 text-ok">1027</span>
          <span className="ml-3 text-muted">@1764153000</span>
        </div>
        <div className="mt-3 grid gap-2 sm:grid-cols-4 text-[12px]">
          <div><span className="text-accent font-semibold">Metric name</span> – what is measured</div>
          <div><span className="text-violet font-semibold">Labels</span> (Prometheus) = <Term k="Label">tags</Term> (Datadog) = dimensions (CloudWatch) – which slice of it</div>
          <div><span className="text-ok font-semibold">Value</span> – a float64</div>
          <div><span className="text-muted font-semibold">Timestamp</span> – when it was sampled (ms precision)</div>
        </div>
        <p className="mt-2 text-[12.5px] text-muted">Changing any label value creates a <b>different series</b>. That is the root of cardinality.</p>
      </div>

      <SectionTitle sub="Toggle labels and watch the number of series multiply.">Metric cardinality</SectionTitle>
      <Cardinality />

      <SectionTitle sub="Each generator below produces real samples; change the inputs and watch the metric behave.">The four metric types</SectionTitle>
      <SimNote>Generated in your browser: one sample every 0.5 s of real time represents 5 simulated seconds.</SimNote>
      <div className="my-3">
        <Tabs
          tabs={[
            { id: 'counter', label: 'Counter' },
            { id: 'gauge', label: 'Gauge' },
            { id: 'histogram', label: 'Histogram' },
            { id: 'summary', label: 'Summary' },
          ]}
          value={type}
          onChange={setType}
        />
      </div>
      {type === 'counter' && (
        <TypeCard
          name="Counter"
          def="A cumulative value that only increases (or resets to zero when the process restarts)."
          example="http_requests_total{service='order-service'}"
          when="Counting events: requests, errors, bytes sent, retries, GC collections. Query with rate() / increase()."
          mistakes={['Graphing the raw value instead of rate()', 'Decrementing a counter (use a gauge)', 'Summing raw counters across restarted pods instead of summing rates', 'Calling it "requests" instead of requests_total (naming convention)']}
        >
          <CounterGen />
        </TypeCard>
      )}
      {type === 'gauge' && (
        <TypeCard
          name="Gauge"
          def="A value that can go up and down, representing the current state."
          example="jvm_memory_used_bytes{area='heap'}  ·  kafka_consumergroup_lag  ·  hikaricp_connections_active"
          when="Current levels: memory, temperature, queue depth, active connections, number of threads."
          mistakes={['Using rate() on a gauge', 'Missing short spikes between scrapes (use max_over_time or a histogram)', 'Using a gauge to count events (resets and missed increments)']}
        >
          <GaugeGen />
        </TypeCard>
      )}
      {type === 'histogram' && (
        <TypeCard
          name="Histogram"
          def={<>Counts observations into cumulative buckets (<code>le</code> = less than or equal), plus <code>_sum</code> and <code>_count</code>. Quantiles are estimated at query time.</>}
          example="http_request_duration_seconds_bucket{le='0.5'}"
          when="Latency and size distributions, especially when you need percentiles aggregated across many instances or want SLO 'requests faster than X'."
          mistakes={['Buckets that do not cover your SLO threshold', 'Aggregating away the le label before histogram_quantile', 'Too many buckets × many labels = cardinality explosion']}
        >
          <HistogramGen />
        </TypeCard>
      )}
      {type === 'summary' && (
        <TypeCard
          name="Summary"
          def="Calculates quantiles (e.g. 0.5, 0.95, 0.99) on the client over a sliding time window, and exposes them plus _sum and _count."
          example="http_request_duration_seconds{quantile='0.95'}"
          when="Accurate quantiles for a single instance when you never need to aggregate across instances, or when bucket choice is impossible."
          mistakes={['Averaging quantiles across instances (mathematically meaningless)', 'Expecting to change quantiles after the fact', 'Assuming it is cheap: quantile streaming costs CPU in the app']}
        >
          <SummaryGen />
        </TypeCard>
      )}
      <div className="mt-3">
        <Callout kind="tip" title="Quick decision">
          Counting things → <b>counter</b>. Current level → <b>gauge</b>. Distribution you need to aggregate or alert on (latency, sizes) → <b>histogram</b>. Summary only when you truly cannot use a histogram.
        </Callout>
      </div>

      <SectionTitle>Code: instrumenting metrics in Java</SectionTitle>
      <CodeRef id="micrometer-prometheus" />
    </div>
  );
}
