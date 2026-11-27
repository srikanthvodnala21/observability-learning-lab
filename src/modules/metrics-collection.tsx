import { useEffect, useRef, useState } from 'react';
import { Pause, Play, Plus, Minus } from 'lucide-react';
import { Callout, CodeBlock, ConceptGrid, SectionTitle, SimNote, Badge } from '../components/ui';
import { SvgFlow, type FNode, type FPacket } from '../components/diagram/SvgFlow';
import { TimeChart } from '../components/metrics/TimeChart';
import { CodeRef } from '../components/CodeExampleView';
import { BASE_TIME } from '../sim/engine';
import { Rng } from '../sim/rng';
import { fmtTime } from '../sim/traceUtils';
import { useProgress } from '../store/progress';

interface Target {
  id: string;
  job: string;
  port: number;
  down: boolean;
}
interface ScrapeEvt {
  target: string;
  start: number;
  ok: boolean;
  samples: number;
}

const SIM_PER_REAL = 5; // 1 real second = 5 simulated seconds

/** The "true" CPU signal of order-service-0: mostly steady with a short 20 s spike every 2 minutes */
function trueCpu(t: number) {
  const s = ((t - BASE_TIME) / 1000) % 120;
  return 35 + 5 * Math.sin((t - BASE_TIME) / 23000) + (s > 60 && s < 80 ? 50 : 0);
}

function ScrapeSim() {
  const { markExperiment } = useProgress();
  const [interval, setIntervalS] = useState(15);
  const [running, setRunning] = useState(true);
  const [targets, setTargets] = useState<Target[]>([
    { id: 'order-service-0', job: 'order-service', port: 8080, down: false },
    { id: 'order-service-1', job: 'order-service', port: 8080, down: false },
    { id: 'payment-service-0', job: 'payment-service', port: 8080, down: false },
    { id: 'node-a', job: 'node-exporter', port: 9100, down: false },
    { id: 'cadvisor-a', job: 'cadvisor', port: 8080, down: false },
  ]);
  const st = useRef({ now: BASE_TIME, next: BASE_TIME + 1000, events: [] as ScrapeEvt[], up: [] as Record<string, number>[], cpu: [] as { t: number; truth: number; scraped?: number }[], series: 0, rng: new Rng(3) });
  const [, force] = useState(0);
  const tRef = useRef(targets);
  tRef.current = targets;
  const iRef = useRef(interval);
  iRef.current = interval;

  useEffect(() => {
    if (!running) return;
    const id = setInterval(() => {
      const s = st.current;
      s.now += 100 * SIM_PER_REAL;
      // scrape round: Prometheus spreads targets across the interval
      while (s.next <= s.now) {
        const ts = tRef.current;
        ts.forEach((tg, i) => {
          const start = s.next + (i * iRef.current * 1000) / Math.max(1, ts.length) / 4;
          s.events.push({ target: tg.id, start, ok: !tg.down, samples: tg.job === 'node-exporter' ? 412 : tg.job === 'cadvisor' ? 236 : 187 });
        });
        const upRow: Record<string, number> = { t: s.next };
        ts.forEach((tg) => (upRow[tg.id] = tg.down ? 0 : 1));
        s.up = [...s.up, upRow].slice(-60);
        const c0 = ts.find((x) => x.id === 'order-service-0');
        s.cpu = [...s.cpu, { t: s.next, truth: trueCpu(s.next), scraped: c0 && !c0.down ? trueCpu(s.next) : undefined }];
        s.series += ts.filter((x) => !x.down).length;
        s.next += iRef.current * 1000;
      }
      // continuous truth line for the aliasing chart
      s.cpu = [...s.cpu, { t: s.now, truth: trueCpu(s.now) }];
      s.cpu = s.cpu.filter((x) => x.t > s.now - 300000);
      s.events = s.events.filter((e) => s.now - e.start < 4000);
      force((n) => n + 1);
    }, 100);
    return () => clearInterval(id);
  }, [running]);

  const s = st.current;
  const nodes: FNode[] = [
    { id: 'sd', x: 120, y: 50, w: 170, label: 'Service discovery', sub: 'kubernetes_sd_configs', color: '#94a3b8', state: 'active' },
    { id: 'prom', x: 120, y: 190, w: 170, h: 70, label: 'Prometheus', sub: `scrape every ${interval}s`, color: '#f5b83d', state: 'active' },
    { id: 'tsdb', x: 120, y: 330, w: 170, label: 'TSDB (local)', sub: '2h blocks · 15d retention', color: '#f5b83d', state: 'done' },
    ...targets.map((t, i) => ({ id: t.id, x: 560, y: 40 + i * (340 / Math.max(1, targets.length - 1 || 1)), w: 200, h: 46, label: t.id, sub: `${t.job} :${t.port}/metrics`, color: t.job === 'node-exporter' ? '#2fbf71' : t.job === 'cadvisor' ? '#38bdf8' : '#22d3ee', state: t.down ? 'error' : 'idle', badge: t.down ? 'up=0' : 'up=1', badgeColor: t.down ? '#f0524d' : '#2fbf71' }) as FNode),
  ];
  const edges = [
    { from: 'sd', to: 'prom', label: 'targets', dashed: true },
    { from: 'prom', to: 'tsdb', label: 'append samples' },
    ...targets.map((t) => ({ from: 'prom', to: t.id, dashed: true })),
  ];
  const packets: FPacket[] = [];
  for (const e of s.events) {
    const age = s.now - e.start;
    if (age < 0) continue;
    if (age < 1200) packets.push({ from: 'prom', to: e.target, p: age / 1200, label: 'GET /metrics', color: '#f5b83d' });
    else if (age < 2400) {
      if (e.ok) packets.push({ from: e.target, to: 'prom', p: (age - 1200) / 1200, label: `${e.samples} samples`, color: '#2fbf71', shape: 'card' });
      else if (age < 1700) packets.push({ from: 'prom', to: e.target, p: 1, label: 'connection refused', color: '#f0524d', shape: 'card' });
    } else if (age < 3200 && e.ok) packets.push({ from: 'prom', to: 'tsdb', p: (age - 2400) / 800, color: '#f5b83d' });
  }
  const toggle = (id: string) => {
    setTargets((ts) => ts.map((t) => (t.id === id ? { ...t, down: !t.down } : t)));
    markExperiment('scrape-sim');
  };
  const scaled = targets.filter((t) => t.job === 'order-service').length;
  return (
    <div className="space-y-3">
      <div className="grid gap-3 lg:grid-cols-[1fr_300px]">
        <div className="card p-3">
          <SvgFlow nodes={nodes} edges={edges} packets={packets} width={700} height={390} />
        </div>
        <div className="card p-3 space-y-3 text-[12.5px]">
          <div>
            <div className="label mb-1">Scrape interval</div>
            <div className="flex flex-wrap gap-1">
              {[5, 15, 30, 60].map((v) => (
                <button key={v} className={`btn btn-sm ${interval === v ? 'btn-active' : ''}`} onClick={() => { setIntervalS(v); markExperiment('scrape-sim'); }}>
                  {v}s
                </button>
              ))}
            </div>
          </div>
          <div>
            <div className="label mb-1">Targets (click to make one unavailable)</div>
            {targets.map((t) => (
              <button key={t.id} onClick={() => toggle(t.id)} className={`mb-1 flex w-full items-center justify-between rounded-lg border px-2 py-1 ${t.down ? 'border-bad/50 bg-bad/10' : 'border-line hover:bg-panel2'}`}>
                <span className="mono">{t.id}</span>
                <Badge tone={t.down ? 'bad' : 'ok'}>{t.down ? 'DOWN' : 'UP'}</Badge>
              </button>
            ))}
          </div>
          <div>
            <div className="label mb-1">Scale deployment order-service (service discovery)</div>
            <div className="flex items-center gap-2">
              <button className="btn btn-sm" disabled={scaled <= 1} onClick={() => setTargets((ts) => { const last = [...ts].reverse().find((t) => t.job === 'order-service'); return ts.filter((t) => t !== last); })}>
                <Minus size={13} />
              </button>
              <span className="mono">{scaled} pods</span>
              <button className="btn btn-sm" disabled={scaled >= 4} onClick={() => setTargets((ts) => [...ts, { id: `order-service-${ts.filter((t) => t.job === 'order-service').length}`, job: 'order-service', port: 8080, down: false }])}>
                <Plus size={13} />
              </button>
            </div>
            <p className="mt-1 text-faint text-[11px]">New pods appear as targets automatically – no config change.</p>
          </div>
          <button className="btn btn-sm" onClick={() => setRunning(!running)}>
            {running ? <Pause size={13} /> : <Play size={13} />} {running ? 'Pause' : 'Resume'}
          </button>
          <div className="text-muted">Sim clock: <span className="mono text-ink">{fmtTime(s.now, false)}</span> · samples ingested: <span className="mono text-ink">{(s.series * 230).toLocaleString()}</span></div>
        </div>
      </div>
      <div className="grid gap-3 md:grid-cols-2">
        <TimeChart
          title="up{instance=…} – written by Prometheus after every scrape"
          data={s.up}
          series={targets.map((t, i) => ({ key: t.id, label: t.id, color: ['#22d3ee', '#a78bfa', '#f472b6', '#2fbf71', '#38bdf8', '#f5b83d', '#fb7185'][i % 7] }))}
          domain={[0, 1.1]}
          height={170}
          digits={0}
        />
        <TimeChart
          title={`order-service-0 CPU: real signal vs what a ${interval}s scrape sees`}
          data={s.cpu}
          series={[{ key: 'truth', label: 'actual', color: '#64748b' }, { key: 'scraped', label: 'scraped samples', color: '#f5b83d' }]}
          unit="%"
          domain={[0, 100]}
          height={170}
          digits={0}
        />
      </div>
      <Callout kind="info">
        A gauge is only known at scrape time. Every 2 minutes this pod has a 20-second CPU spike: at 5 s or 15 s you catch it; at 60 s you may only see one sample of it, or none – the spike is "aliased away". A down target produces no samples; Prometheus records <code>up=0</code> and, after
        5 minutes without fresh samples, its series stop appearing in instant queries (staleness).
      </Callout>
    </div>
  );
}

export default function MetricsCollection() {
  return (
    <div>
      <SectionTitle>The metrics pipeline</SectionTitle>
      <div className="card p-4">
        <div className="flex flex-wrap items-center gap-2 text-[12.5px]">
          {['Application / Server', 'Exporter / Instrumentation', 'Collector', 'Time-series database', 'Dashboard', 'Alerting'].map((s, i, a) => (
            <span key={s} className="flex items-center gap-2">
              <span className="rounded-lg border border-line bg-panel2 px-2.5 py-1.5 font-medium">{s}</span>
              {i < a.length - 1 && <span className="text-accent">→</span>}
            </span>
          ))}
        </div>
        <div className="mt-3 grid gap-2 md:grid-cols-3 text-[12.5px] text-muted">
          <div>
            <b className="text-ink">Instrumentation</b> lives in your code (Micrometer, Prometheus client, OTel SDK) and exposes or pushes numbers.
          </div>
          <div>
            <b className="text-ink">Exporters</b> translate systems that cannot do it natively (node_exporter for Linux, postgres_exporter, cAdvisor for containers).
          </div>
          <div>
            <b className="text-ink">Collectors/agents</b> (Prometheus, OTel Collector, Datadog Agent) gather and forward to a TSDB, which feeds Grafana and alert rules.
          </div>
        </div>
      </div>

      <SectionTitle sub="Watch discovery, the scrape loop and storage. Change the interval and take a target down.">Lab: Prometheus scraping simulator</SectionTitle>
      <SimNote>One real second equals five simulated seconds, so a 15 s scrape interval happens every 3 real seconds.</SimNote>
      <div className="mt-3">
        <ScrapeSim />
      </div>

      <SectionTitle>Pull vs push</SectionTitle>
      <div className="card overflow-x-auto">
        <table className="lab-table">
          <thead>
            <tr>
              <th></th>
              <th>Pull (Prometheus scraping)</th>
              <th>Push (OTLP, StatsD, Datadog Agent, CloudWatch PutMetricData)</th>
            </tr>
          </thead>
          <tbody>
            {[
              ['Who initiates', 'Monitoring system calls the target', 'Application/agent sends to the backend'],
              ['Target health', 'Free: a failed scrape = up 0', 'Needs heartbeats / absent() alerts'],
              ['Firewalls / NAT', 'Monitoring must reach every target', 'Only outbound from the app'],
              ['Short-lived jobs', 'May finish before a scrape (use Pushgateway)', 'Natural fit'],
              ['Rate control', 'Scrape interval set centrally', 'Clients decide; backend must absorb bursts'],
            ].map((r) => (
              <tr key={r[0]}>
                <td className="font-medium">{r[0]}</td>
                <td className="text-muted">{r[1]}</td>
                <td className="text-muted">{r[2]}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>

      <SectionTitle>Tools in the metrics ecosystem</SectionTitle>
      <ConceptGrid
        items={[
          { t: 'Prometheus', d: 'Pull-based collector + TSDB + PromQL + rule evaluation. Single binary; scales via federation, Thanos, Mimir or Cortex.', c: '#f5b83d' },
          { t: 'Grafana', d: 'Visualisation and alerting UI that queries many data sources (Prometheus, Loki, Tempo, Elasticsearch, CloudWatch, Datadog…). It stores dashboards, not metrics.', c: '#fb923c' },
          { t: 'Node Exporter', d: 'Exposes Linux host metrics: CPU, memory, disks, filesystems, network (node_cpu_seconds_total, node_memory_MemAvailable_bytes).', c: '#2fbf71' },
          { t: 'cAdvisor', d: 'Per-container resource usage (container_cpu_usage_seconds_total, container_memory_working_set_bytes) – built into the kubelet.', c: '#38bdf8' },
          { t: 'OpenTelemetry metrics', d: 'Vendor-neutral metrics API/SDK; export via OTLP (push) to a Collector, which can remote-write to Prometheus-compatible stores.', c: '#a78bfa' },
          { t: 'Datadog Agent', d: 'Host agent collecting system/integration metrics, DogStatsD custom metrics, traces and logs, pushing to Datadog SaaS.', c: '#8b5cf6' },
          { t: 'CloudWatch Metrics', d: 'AWS-managed metrics: namespaces, dimensions, statistics (Average, p99). Services publish automatically; apps push via API/agent/EMF.', c: '#ff9900' },
        ]}
      />

      <SectionTitle>Scrape config, retention, recording rules and remote write</SectionTitle>
      <div className="grid gap-3 lg:grid-cols-2">
        <CodeBlock
          lang="yaml"
          title="prometheus.yml"
          code={`global:
  scrape_interval: 15s        # how often to scrape
  evaluation_interval: 15s    # how often to evaluate rules

scrape_configs:
  - job_name: order-service
    kubernetes_sd_configs:
      - role: pod             # discover pods via the Kubernetes API
    relabel_configs:
      - source_labels: [__meta_kubernetes_pod_label_app]
        regex: order-service
        action: keep
      - source_labels: [__meta_kubernetes_pod_name]
        target_label: instance
    metrics_path: /actuator/prometheus

remote_write:
  - url: https://mimir.example/api/v1/push   # long-term storage

# started with: --storage.tsdb.retention.time=15d`}
        />
        <CodeBlock
          lang="yaml"
          title="rules/recording.yml"
          code={`groups:
  - name: shop-recording
    interval: 30s
    rules:
      # pre-compute an expensive expression once, store as a new series
      - record: service:http_requests:rate5m
        expr: sum by (service) (rate(http_requests_total[5m]))
      - record: service:http_request_duration_seconds:p95_5m
        expr: |
          histogram_quantile(0.95,
            sum by (service, le) (rate(http_request_duration_seconds_bucket[5m])))
# dashboards and alerts now query service:http_requests:rate5m
# instead of re-aggregating thousands of raw series every refresh`}
        />
      </div>
      <div className="mt-3 grid gap-3 md:grid-cols-3">
        <Callout kind="info" title="Retention">
          Local Prometheus usually keeps 15–30 days. For months or years, remote-write to a long-term store and downsample (5m/1h resolution).
        </Callout>
        <Callout kind="warn" title="Labels & cardinality">
          Relabeling can add or drop labels at scrape time. Drop high-cardinality labels here before they reach the TSDB.
        </Callout>
        <Callout kind="tip" title="Recording rules">
          Make dashboards fast and alerts consistent. Naming convention: level:metric:operations.
        </Callout>
      </div>

      <SectionTitle>Code: a Grafana dashboard panel</SectionTitle>
      <CodeRef id="grafana-dashboard" />
    </div>
  );
}
