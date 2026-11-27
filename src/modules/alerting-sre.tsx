import { useMemo, useState } from 'react';
import { BellRing, CheckCircle2, MessageSquare, Search, Wrench } from 'lucide-react';
import { Badge, Callout, CodeBlock, ConceptGrid, Prose, SectionTitle, SimNote, Slider, Tabs, Term } from '../components/ui';
import { TimeChart } from '../components/metrics/TimeChart';
import { useTimeline } from '../animation/useTimeline';
import { PlaybackControls } from '../animation/PlaybackControls';
import { BASE_TIME } from '../sim/engine';
import { Rng } from '../sim/rng';
import { fmtTime } from '../sim/traceUtils';
import { useProgress } from '../store/progress';

type Scenario = 'sustained' | 'spike' | 'flapping' | 'missing';
const EVALS = 44;
const EVAL_S = 30;

function scenarioValue(sc: Scenario, i: number, rng: Rng, mitigatedAt: number | null): number | null {
  const noise = rng.normal() * 2;
  if (sc === 'spike') return i === 12 ? 96 : 52 + noise;
  if (sc === 'flapping') return 80 + 9 * Math.sin(i / 1.3) + noise;
  if (sc === 'missing') return i >= 14 && i < 30 ? null : i >= 8 ? 93 + noise : 50 + noise;
  // sustained: a runaway job from eval 8; mitigation (scale out) brings it down a few evals after it is applied
  if (mitigatedAt !== null && i >= mitigatedAt + 2) return 48 + noise;
  return i >= 8 ? 92 + noise : 50 + noise;
}

interface EvalRow {
  i: number;
  t: number;
  v: number | null;
  cond: boolean;
  state: 'inactive' | 'pending' | 'firing';
  note?: string;
}

function simulate(sc: Scenario, threshold: number, forEvals: number, absentRule: boolean) {
  const rng = new Rng(17);
  const rows: EvalRow[] = [];
  let state: EvalRow['state'] = 'inactive';
  let activeSince = -1;
  let firedAt: number | null = null;
  let mitigatedAt: number | null = null;
  const events: { i: number; kind: 'pending' | 'firing' | 'notify' | 'ack' | 'investigate' | 'mitigate' | 'resolved' | 'reset' | 'nodata'; text: string }[] = [];
  for (let i = 0; i < EVALS; i++) {
    const v = scenarioValue(sc, i, rng, mitigatedAt);
    const t = BASE_TIME + i * EVAL_S * 1000;
    const noData = v === null;
    const cond = noData ? absentRule : v! > threshold;
    let note: string | undefined;
    if (noData && i > 0 && rows[i - 1].v !== null) events.push({ i, kind: 'nodata', text: absentRule ? 'No samples: absent(...) rule condition is TRUE' : 'No samples – the threshold rule has nothing to compare, so it silently becomes inactive!' });
    if (cond) {
      if (state === 'inactive') {
        state = 'pending';
        activeSince = i;
        events.push({ i, kind: 'pending', text: `Condition true (${noData ? 'no data' : v!.toFixed(0) + '% > ' + threshold + '%'}) → PENDING` });
      }
      if (state === 'pending' && i - activeSince >= forEvals) {
        state = 'firing';
        firedAt = i;
        events.push({ i, kind: 'firing', text: `True for ${(forEvals * EVAL_S) / 60} min → FIRING` });
        events.push({ i, kind: 'notify', text: 'Alertmanager → #shop-oncall (Slack) + PagerDuty (severity: page)' });
      }
      if (state === 'firing' && firedAt !== null && sc === 'sustained') {
        if (i === firedAt + 2) events.push({ i, kind: 'ack', text: 'On-call engineer acknowledges the page' });
        if (i === firedAt + 3) events.push({ i, kind: 'investigate', text: 'Investigates: dashboard → top CPU pods → a runaway report job on order-service-1' });
        if (i === firedAt + 5) {
          mitigatedAt = i;
          events.push({ i, kind: 'mitigate', text: 'Mitigation: kill the job and scale order-service to 4 pods' });
        }
      }
    } else {
      if (state === 'firing') {
        events.push({ i, kind: 'resolved', text: 'Condition false → RESOLVED notification sent' });
        note = 'resolved';
      } else if (state === 'pending') events.push({ i, kind: 'reset', text: 'Condition false before the for-duration elapsed → back to INACTIVE (no notification)' });
      state = 'inactive';
      activeSince = -1;
    }
    rows.push({ i, t, v, cond, state, note });
  }
  return { rows, events };
}

const STATE_STYLE = { inactive: 'border-line text-muted', pending: 'border-warn text-warn bg-warn/10', firing: 'border-bad text-bad bg-bad/10' };

function AlertSim() {
  const { markExperiment } = useProgress();
  const [sc, setSc] = useState<Scenario>('sustained');
  const [threshold, setThreshold] = useState(85);
  const [forMin, setForMin] = useState(5);
  const [absentRule, setAbsent] = useState(false);
  const forEvals = Math.round((forMin * 60) / EVAL_S);
  const sim = useMemo(() => simulate(sc, threshold, forEvals, absentRule), [sc, threshold, forEvals, absentRule]);
  const tl = useTimeline(Array(EVALS).fill(450));
  const cur = sim.rows[tl.step];
  const visible = sim.rows.slice(0, tl.step + 1).map((r) => ({ t: r.t, cpu: r.v ?? NaN }));
  const evs = sim.events.filter((e) => e.i <= tl.step);
  const icon = (k: string) => (k === 'notify' ? <MessageSquare size={13} /> : k === 'investigate' ? <Search size={13} /> : k === 'mitigate' ? <Wrench size={13} /> : k === 'resolved' ? <CheckCircle2 size={13} /> : <BellRing size={13} />);
  return (
    <div className="card overflow-hidden">
      <div className="grid gap-4 p-4 lg:grid-cols-[1fr_300px]">
        <div className="space-y-3 min-w-0">
          <div className="flex flex-wrap items-center gap-2">
            <Tabs
              tabs={[
                { id: 'sustained', label: 'Sustained high CPU' },
                { id: 'spike', label: 'Single spike' },
                { id: 'flapping', label: 'Flapping' },
                { id: 'missing', label: 'Missing data' },
              ]}
              value={sc}
              onChange={(v) => {
                setSc(v);
                tl.restart();
                markExperiment('alert-sim');
              }}
            />
          </div>
          <CodeBlock
            lang="yaml"
            title="alert rule (Prometheus)"
            code={`- alert: OrderServiceHighCpu
  expr: ${absentRule && sc === 'missing' ? `(max(process_cpu_usage{service="order-service"}) * 100 > ${threshold}) or absent(process_cpu_usage{service="order-service"})` : `max(process_cpu_usage{service="order-service"}) * 100 > ${threshold}`}
  for: ${forMin}m          # must stay true this long before firing
  labels: { severity: page, team: checkout }
  annotations:
    summary: "order-service CPU above ${threshold}% for ${forMin} minutes"
    runbook_url: https://runbooks.example/order-service-cpu`}
          />
          <TimeChart title={`CPU % – evaluated every ${EVAL_S}s`} data={visible.length > 1 ? visible : [{ t: BASE_TIME, cpu: NaN }, { t: BASE_TIME + 1, cpu: NaN }]} series={[{ key: 'cpu', label: 'cpu', color: '#22d3ee' }]} unit="%" domain={[0, 100]} threshold={threshold} height={180} digits={0} />
          <div className="flex items-center gap-1 overflow-x-auto pb-1">
            {sim.rows.map((r) => (
              <div key={r.i} title={`${fmtTime(r.t, false)} ${r.state}`} className={`h-4 w-3 shrink-0 rounded-sm ${r.i > tl.step ? 'bg-panel3' : r.state === 'firing' ? 'bg-bad' : r.state === 'pending' ? 'bg-warn' : 'bg-ok/50'}`} />
            ))}
          </div>
          <div className="text-[11px] text-muted">State per evaluation: <span className="text-ok">■ inactive</span> <span className="text-warn">■ pending</span> <span className="text-bad">■ firing</span></div>
        </div>
        <div className="space-y-3">
          <Slider label="Threshold" value={threshold} min={60} max={98} onChange={setThreshold} format={(v) => `${v}%`} />
          <Slider label='"for" duration' value={forMin} min={0} max={10} onChange={setForMin} format={(v) => (v ? `${v} min` : '0 (fire immediately)')} />
          {sc === 'missing' && (
            <label className="flex items-center gap-2 text-[12.5px]">
              <input type="checkbox" checked={absentRule} onChange={(e) => setAbsent(e.target.checked)} /> Also alert when data is absent
            </label>
          )}
          <div className="flex items-center gap-2">
            <span className="label">Alert state</span>
            {(['inactive', 'pending', 'firing'] as const).map((s) => (
              <span key={s} className={`rounded-full border px-2 py-0.5 text-[11px] font-semibold uppercase transition-all ${cur?.state === s ? STATE_STYLE[s] + ' scale-110' : 'border-line text-faint opacity-50'}`}>
                {s}
              </span>
            ))}
          </div>
          <div className="text-[12px]">
            {fmtTime(cur.t, false)} · value <span className="mono">{cur.v === null ? 'no data' : `${cur.v.toFixed(0)}%`}</span>
          </div>
          <div className="max-h-64 space-y-1 overflow-y-auto">
            {evs.map((e, k) => (
              <div key={k} className={`flex gap-2 rounded-lg border px-2 py-1.5 text-[12px] ${e.kind === 'firing' || e.kind === 'notify' ? 'border-bad/40 bg-bad/5' : e.kind === 'resolved' ? 'border-ok/40 bg-ok/5' : e.kind === 'nodata' ? 'border-violet/40 bg-violet/5' : e.kind === 'pending' ? 'border-warn/40 bg-warn/5' : 'border-line'}`}>
                <span className="mt-0.5 text-muted">{icon(e.kind)}</span>
                <span>
                  <span className="mono text-faint mr-1">{fmtTime(sim.rows[e.i].t, false)}</span>
                  {e.text}
                </span>
              </div>
            ))}
            {!evs.length && <div className="text-[12px] text-muted">Press Play to evaluate the rule over time.</div>}
          </div>
        </div>
      </div>
      <PlaybackControls tl={tl} total={EVALS} />
    </div>
  );
}

function ErrorBudget() {
  const { markExperiment } = useProgress();
  const [slo, setSlo] = useState(99.9);
  const [days, setDays] = useState(30);
  const [rpm, setRpm] = useState(1200);
  const [errPct, setErrPct] = useState(0.5);
  const total = rpm * 60 * 24 * days;
  const budget = total * (1 - slo / 100);
  const minutes = days * 24 * 60 * (1 - slo / 100);
  const burn = errPct / (100 - slo);
  const exhaust = burn > 0 ? days / burn : Infinity;
  return (
    <div className="card p-4">
      <div className="grid gap-4 md:grid-cols-[300px_1fr]">
        <div className="space-y-3">
          <Slider label="SLO (availability)" value={slo} min={95} max={99.99} step={0.01} onChange={(v) => { setSlo(v); markExperiment('error-budget'); }} format={(v) => `${v.toFixed(2)}%`} />
          <Slider label="SLO window" value={days} min={7} max={90} onChange={setDays} format={(v) => `${v} days`} />
          <Slider label="Traffic" value={rpm} min={10} max={20000} step={10} onChange={setRpm} format={(v) => `${v.toLocaleString()} req/min`} />
          <Slider label="Current error rate" value={errPct} min={0} max={5} step={0.01} onChange={setErrPct} format={(v) => `${v.toFixed(2)}%`} />
        </div>
        <div className="grid gap-2 sm:grid-cols-2">
          <div className="rounded-xl border border-line bg-panel2 p-3">
            <div className="label">Error budget</div>
            <div className="text-2xl font-bold">{(100 - slo).toFixed(2)}%</div>
            <div className="text-[12px] text-muted">= {Math.round(budget).toLocaleString()} failed requests allowed in {days} days</div>
          </div>
          <div className="rounded-xl border border-line bg-panel2 p-3">
            <div className="label">As full downtime</div>
            <div className="text-2xl font-bold">{minutes >= 60 ? `${(minutes / 60).toFixed(1)} h` : `${minutes.toFixed(1)} min`}</div>
            <div className="text-[12px] text-muted">of total outage per window</div>
          </div>
          <div className={`rounded-xl border p-3 ${burn > 1 ? 'border-bad/50 bg-bad/10' : 'border-ok/40 bg-ok/5'}`}>
            <div className="label">Burn rate</div>
            <div className={`text-2xl font-bold ${burn > 1 ? 'text-bad' : 'text-ok'}`}>{burn.toFixed(2)}×</div>
            <div className="text-[12px] text-muted">error rate ÷ budget rate. 1× = exactly on budget.</div>
          </div>
          <div className="rounded-xl border border-line bg-panel2 p-3">
            <div className="label">Budget exhausted in</div>
            <div className="text-2xl font-bold">{Number.isFinite(exhaust) ? (exhaust < 1 ? `${(exhaust * 24).toFixed(1)} h` : `${exhaust.toFixed(1)} days`) : 'never'}</div>
            <div className="text-[12px] text-muted">at the current error rate</div>
          </div>
        </div>
      </div>
      <p className="mt-3 text-[12.5px] text-muted">
        Multi-window burn-rate alerts (Google SRE workbook): page when burn rate &gt; 14.4 over 1 h <i>and</i> 5 m (2% of a 30-day budget gone in an hour); open a ticket when &gt; 1 over 3 days. They catch fast and slow burns without paging on every blip.
      </p>
    </div>
  );
}

export default function AlertingSre() {
  return (
    <div>
      <SectionTitle>Monitoring vs observability</SectionTitle>
      <div className="grid gap-3 md:grid-cols-2">
        <div className="card p-4">
          <div className="font-semibold">Monitoring</div>
          <p className="text-[13px] text-muted mt-1">Watching predefined signals and alerting on known failure modes: "is error rate above 2%?" It tells you <b className="text-ink">that</b> something is wrong. Dashboards and alerts are its tools.</p>
        </div>
        <div className="card p-4">
          <div className="font-semibold">Observability</div>
          <p className="text-[13px] text-muted mt-1">The property of a system that lets you ask <b className="text-ink">new</b> questions from its telemetry – "why are only Android users in Brazil slow on this one product page?" – without shipping new code. High-cardinality, correlated logs, metrics and traces make it possible.</p>
        </div>
      </div>

      <SectionTitle sub="Play the alert rule against four CPU patterns. Step through evaluations one by one, or change the threshold and the for-duration.">Lab: alert lifecycle simulator</SectionTitle>
      <SimNote />
      <div className="mt-3">
        <AlertSim />
      </div>
      <div className="mt-3">
        <Callout kind="tip" title="Why one high CPU sample should not page anyone">
          CPU spikes constantly – GC, JIT compilation, deploys, a batch job, a scrape landing on a busy moment. High CPU is often <i>fine</i> (you paid for those cores). What users feel is latency and errors. Page on <b>symptoms</b> (SLO burn, error ratio, latency) sustained
          over a <code>for</code> window; use CPU for diagnosis, capacity planning and lower-severity tickets. Try the <b>Single spike</b> scenario with <code>for: 0</code> to see the false page you would get.
        </Callout>
      </div>

      <SectionTitle>Alerting concepts</SectionTitle>
      <ConceptGrid
        items={[
          { t: 'Static thresholds', d: 'A fixed limit (CPU > 85%). Simple and explainable, but wrong at different times of day or traffic levels.', c: '#22d3ee' },
          { t: 'Dynamic thresholds / anomaly detection', d: 'Compare with a learned baseline (same hour last week, seasonal bands). Catches "unusually low traffic" but harder to explain and tune.', c: '#a78bfa' },
          { t: 'Severity', d: 'page (wake someone: user impact now) vs ticket (fix this week) vs info. Severity decides the notification channel.', c: '#f0524d' },
          { t: <Term k="Alert fatigue">Alert fatigue</Term>, d: 'Too many noisy, non-actionable alerts → people ignore them. Every page should be urgent, actionable and have a runbook.', c: '#f5b83d' },
          { t: 'False positives / negatives', d: 'Firing without a real problem (spike) vs missing a real one (threshold too high, missing data). The for-clause trades detection speed for precision.', c: '#fb7185' },
          { t: 'Missing data', d: 'If a target dies, "cpu > 85" has nothing to evaluate and never fires. Add absent()/up == 0 rules or "alert on no data" settings.', c: '#e879f9' },
          { t: 'Evaluation interval', d: 'How often rules run (15–60 s). Detection delay ≈ scrape interval + evaluation interval + for-duration + notification grouping.', c: '#38bdf8' },
          { t: 'Notification channels', d: 'Alertmanager / Grafana / Datadog route by labels to Slack, e-mail, PagerDuty, Opsgenie, webhooks – with grouping, inhibition and silences.', c: '#2fbf71' },
          { t: 'Escalation', d: 'If the primary on-call does not acknowledge within N minutes, page the secondary, then the team lead / incident commander.', c: '#94a3b8' },
        ]}
      />

      <SectionTitle>Incident management</SectionTitle>
      <div className="card p-4">
        <div className="flex flex-wrap items-center gap-2 text-[12.5px]">
          {['Detect', 'Triage & declare (severity)', 'Mitigate (restore service)', 'Diagnose root cause', 'Resolve', 'Blameless postmortem', 'Follow-up actions'].map((s, i, a) => (
            <span key={s} className="flex items-center gap-2">
              <span className="rounded-lg border border-line bg-panel2 px-2.5 py-1.5">{s}</span>
              {i < a.length - 1 && <span className="text-accent">→</span>}
            </span>
          ))}
        </div>
        <p className="mt-3 text-[12.5px] text-muted">
          Roles: incident commander (coordinates), communications lead (status page, stakeholders), operations/subject-matter experts (hands on keyboard). Measure <Term>MTTD</Term>, <Term>MTTR</Term> and <Term>MTBF</Term> to see whether reliability work is paying off.
        </p>
      </div>

      <SectionTitle>SLIs, SLOs, SLAs and error budgets</SectionTitle>
      <div className="grid gap-3 md:grid-cols-3">
        <div className="card p-4">
          <Badge tone="sky">SLI</Badge>
          <p className="mt-2 text-[13px] text-muted"><b className="text-ink">Indicator</b> – a measurement: good events ÷ valid events. "Percentage of POST /api/v1/orders requests that return non-5xx in under 1 s."</p>
        </div>
        <div className="card p-4">
          <Badge tone="violet">SLO</Badge>
          <p className="mt-2 text-[13px] text-muted"><b className="text-ink">Objective</b> – internal target for the SLI over a window: "99.9% over 30 days". Drives alerting and release decisions.</p>
        </div>
        <div className="card p-4">
          <Badge tone="warn">SLA</Badge>
          <p className="mt-2 text-[13px] text-muted"><b className="text-ink">Agreement</b> – a contract with customers, with penalties: "99.5% monthly or service credits". Keep it looser than the SLO.</p>
        </div>
      </div>
      <div className="mt-3">
        <ErrorBudget />
      </div>

      <SectionTitle>Golden Signals, RED and USE</SectionTitle>
      <div className="grid gap-3 md:grid-cols-3">
        <div className="card p-4 text-[13px]">
          <div className="font-semibold mb-1">Golden Signals (Google SRE)</div>
          <ul className="space-y-1 text-muted">
            <li><b className="text-ink">Latency</b> – time to serve (separate successful vs failed).</li>
            <li><b className="text-ink">Traffic</b> – demand (req/s, sessions).</li>
            <li><b className="text-ink">Errors</b> – failed requests, explicit or implicit.</li>
            <li><b className="text-ink">Saturation</b> – how "full" the service is (pools, CPU, queues).</li>
          </ul>
        </div>
        <div className="card p-4 text-[13px]">
          <div className="font-semibold mb-1">RED (request-driven services)</div>
          <ul className="space-y-1 text-muted">
            <li><b className="text-ink">Rate</b> – <code>sum(rate(http_requests_total[5m]))</code></li>
            <li><b className="text-ink">Errors</b> – 5xx ratio</li>
            <li><b className="text-ink">Duration</b> – latency histogram p50/p95/p99</li>
          </ul>
          <p className="mt-1 text-faint text-[12px]">One RED dashboard per service.</p>
        </div>
        <div className="card p-4 text-[13px]">
          <div className="font-semibold mb-1">USE (resources)</div>
          <ul className="space-y-1 text-muted">
            <li><b className="text-ink">Utilization</b> – % busy (CPU 70%).</li>
            <li><b className="text-ink">Saturation</b> – queued work (pool pending, run queue).</li>
            <li><b className="text-ink">Errors</b> – resource errors (disk errors, dropped packets).</li>
          </ul>
          <p className="mt-1 text-faint text-[12px]">One checklist per resource.</p>
        </div>
      </div>
      <Prose>
        <p className="mt-3">Availability, latency and reliability are all SLI candidates: availability = successful/valid requests; latency = share of requests faster than a threshold; reliability = the system meeting its SLOs over time.</p>
      </Prose>
    </div>
  );
}
