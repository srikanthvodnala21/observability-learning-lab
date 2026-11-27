import { useMemo, useState } from 'react';
import { Pause, Play, RotateCcw, HeartPulse } from 'lucide-react';
import { Callout, ConceptGrid, SectionTitle, SimNote, Slider, Toggle, Badge } from '../components/ui';
import { StatTile, TimeChart } from '../components/metrics/TimeChart';
import { useEngine } from '../sim/useEngine';
import { DEFAULT_CONFIG, MAX_THREADS, type DashPoint, type SimConfig } from '../sim/engine';
import { fmtMs } from '../sim/traceUtils';
import { useProgress } from '../store/progress';
import { useInterval } from '../animation/useLoop';

const CORES = 4;

/** infrastructure metrics derived from the same engine point (so they stay consistent with traffic) */
function infra(p: DashPoint, i: number) {
  const netKBs = p.rps * 14 + p.retriesPerSec * 3; // ~14 KB per request in+out
  const diskWriteKBs = p.logsPerSec * 0.35 + 40; // log lines (~350 B) + baseline
  const load = (p.cpu / 100) * CORES + Math.max(0, p.threadsBusy - MAX_THREADS * 0.8) / 40;
  return { netKBs, diskWriteKBs, load, diskPct: 41 + i * 0.002, netErrors: p.paymentTimeoutsPerSec * 0.2, procs: 186 + Math.round(p.threadsBusy / 20) };
}

function health(p?: DashPoint) {
  if (!p) return { level: 'ok' as 'ok' | 'warn' | 'bad', reasons: [] as string[] };
  const r: string[] = [];
  let level: 'ok' | 'warn' | 'bad' = 'ok';
  const bump = (l: 'warn' | 'bad', why: string) => {
    r.push(why);
    if (l === 'bad' || level === 'ok') level = l;
  };
  if (p.cpu > 90) bump('bad', `CPU saturated (${p.cpu.toFixed(0)}%) → requests queue for CPU, self time grows`);
  else if (p.cpu > 75) bump('warn', `CPU high (${p.cpu.toFixed(0)}%)`);
  if (p.heap > 90) bump('bad', `Heap ${p.heap.toFixed(0)}% → long stop-the-world GC pauses`);
  else if (p.heap > 80) bump('warn', `Heap ${p.heap.toFixed(0)}% → GC running often`);
  if (p.threadsBusy >= MAX_THREADS) bump('bad', 'All Tomcat worker threads busy → new requests wait in the accept queue');
  if (p.dbPending > 0.5) bump('bad', `DB pool exhausted: ${p.dbPending.toFixed(0)} threads waiting for a connection`);
  if (p.errorPct > 2) bump('bad', `Error rate ${p.errorPct.toFixed(1)}%`);
  if (p.p95 > 1000) bump('warn', `p95 latency ${fmtMs(p.p95)}`);
  return { level: level as 'ok' | 'warn' | 'bad', reasons: r };
}

export default function AppInfraMetrics() {
  const { markExperiment } = useProgress();
  const [ctl, setCtl] = useState({ rps: 20, cpu: 35, memory: 55, leak: false, slowDb: false, poolSize: 20, slowPayment: false });
  const cfg: SimConfig = useMemo(
    () => ({
      ...DEFAULT_CONFIG,
      rps: ctl.rps,
      cpuPct: ctl.cpu,
      memoryPct: ctl.memory,
      dbMs: ctl.slowDb ? 400 : 25,
      dbPoolSize: ctl.poolSize,
      paymentMs: ctl.slowPayment ? 2600 : 180,
    }),
    [ctl],
  );
  const { engine, running, setRunning, reset } = useEngine(cfg, { seed: 6, maxTraces: 100, maxLogs: 500 });
  // memory leak: heap creeps up every tick while enabled
  const pts = engine.points.slice(-90);
  const last = pts[pts.length - 1];
  useInterval(() => setCtl((c) => (c.leak && c.memory < 99 ? { ...c, memory: Math.min(99, c.memory + 0.6) } : c)), running && ctl.leak ? 1000 : null);
  const set = (patch: Partial<typeof ctl>) => {
    setCtl((c) => ({ ...c, ...patch }));
    markExperiment('server-dashboard');
  };
  const data = pts.map((p, i) => {
    const inf = infra(p, i);
    return { t: p.t, cpu: p.cpu, heap: p.heap, gc: p.gcMsPerSec, threads: p.threadsBusy, max: MAX_THREADS, active: p.dbActive, pending: p.dbPending, poolMax: ctl.poolSize, rps: p.rps, err: p.errorPct, p50: p.p50, p95: p.p95, p99: p.p99, net: inf.netKBs, disk: inf.diskWriteKBs, load: inf.load, procs: inf.procs };
  });
  const h = health(last);
  const presets: { label: string; patch: Partial<typeof ctl> }[] = [
    { label: 'Healthy baseline', patch: { rps: 20, cpu: 35, memory: 55, leak: false, slowDb: false, poolSize: 20, slowPayment: false } },
    { label: 'Increasing CPU', patch: { cpu: 92 } },
    { label: 'Memory leak', patch: { leak: true } },
    { label: 'High GC activity', patch: { memory: 94 } },
    { label: 'Thread exhaustion', patch: { rps: 90, slowPayment: true } },
    { label: 'DB connection exhaustion', patch: { slowDb: true, poolSize: 8, rps: 40 } },
    { label: 'High request rate', patch: { rps: 100 } },
  ];
  return (
    <div>
      <SectionTitle>Infrastructure metrics vs application metrics</SectionTitle>
      <div className="grid gap-3 md:grid-cols-2">
        <div className="card p-4">
          <div className="font-semibold mb-2">Infrastructure (the machine / container)</div>
          <table className="lab-table">
            <tbody>
              {[
                ['CPU utilization', '% of time cores are busy (user, system, iowait, steal). In containers also watch throttling against the CPU limit.'],
                ['Memory utilization', 'Used vs available; for containers working-set vs limit (OOMKill at the limit).'],
                ['Disk usage', '% of filesystem used – logs and temp files fill disks.'],
                ['Disk I/O', 'Read/write throughput and latency, IOPS, queue length.'],
                ['Network traffic', 'Bytes in/out per interface.'],
                ['Network errors', 'Drops, retransmits, connection resets, timeouts.'],
                ['System load', 'Load average = runnable + uninterruptible tasks; compare to core count.'],
                ['Process count', 'Number of processes/threads – leaks show up as growth.'],
              ].map((r) => (
                <tr key={r[0]}>
                  <td className="font-medium w-40">{r[0]}</td>
                  <td className="text-muted text-[12.5px]">{r[1]}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
        <div className="card p-4">
          <div className="font-semibold mb-2">Application (what the code is doing)</div>
          <table className="lab-table">
            <tbody>
              {[
                ['Request rate', 'Requests per second (traffic).'],
                ['Error rate', '% or rate of failed requests (5xx, exceptions).'],
                ['Response time', 'Latency distribution – p50, p95, p99, not just the average.'],
                ['Throughput', 'Units of work completed per second (requests, messages, orders placed).'],
                ['Active sessions', 'Logged-in customers, open WebSockets.'],
                ['DB connection pool', 'Active / idle / pending connections (HikariCP).'],
                ['Thread count', 'Busy worker threads vs maximum (Tomcat, executor pools).'],
                ['JVM heap & GC', 'Heap used vs max per generation; GC pause time and frequency.'],
                ['Queue depth', 'Messages waiting (Kafka consumer lag, in-memory queues).'],
              ].map((r) => (
                <tr key={r[0]}>
                  <td className="font-medium w-40">{r[0]}</td>
                  <td className="text-muted text-[12.5px]">{r[1]}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </div>

      <SectionTitle sub="A live server dashboard for order-service. Every chart comes from the same simulated requests, so pushing one resource changes the others.">Lab: animated server dashboard</SectionTitle>
      <SimNote />
      <div className="mt-3 grid gap-4 xl:grid-cols-[300px_1fr]">
        <div className="space-y-3">
          <div className="card p-3 space-y-3">
            <div className="label">Scenarios</div>
            <div className="flex flex-wrap gap-1.5">
              {presets.map((p) => (
                <button key={p.label} className="btn btn-sm" onClick={() => set(p.patch)}>
                  {p.label}
                </button>
              ))}
            </div>
            <Slider label="Request rate" value={ctl.rps} min={1} max={120} onChange={(v) => set({ rps: v })} format={(v) => `${v} req/s`} />
            <Slider label="Baseline CPU (other work)" value={ctl.cpu} min={5} max={98} onChange={(v) => set({ cpu: v })} format={(v) => `${v}%`} />
            <Slider label="JVM heap occupancy" value={Math.round(ctl.memory)} min={30} max={99} onChange={(v) => set({ memory: v, leak: false })} format={(v) => `${v}%`} />
            <Toggle checked={ctl.leak} onChange={(v) => set({ leak: v })} label="Memory leak (heap keeps growing)" />
            <Slider label="DB pool size" value={ctl.poolSize} min={2} max={40} onChange={(v) => set({ poolSize: v })} />
            <Toggle checked={ctl.slowDb} onChange={(v) => set({ slowDb: v })} label="Slow DB queries (400 ms)" />
            <Toggle checked={ctl.slowPayment} onChange={(v) => set({ slowPayment: v })} label="Slow downstream payment processor (2.6 s)" />
            <div className="flex gap-2">
              <button className="btn btn-sm" onClick={() => setRunning(!running)}>
                {running ? <Pause size={13} /> : <Play size={13} />} {running ? 'Pause' : 'Resume'}
              </button>
              <button className="btn btn-sm" onClick={reset}>
                <RotateCcw size={13} /> Reset
              </button>
            </div>
          </div>
          <div className={`card p-3 ${h.level === 'bad' ? 'border-bad/60' : h.level === 'warn' ? 'border-warn/60' : 'border-ok/50'}`}>
            <div className="flex items-center gap-2 font-semibold">
              <HeartPulse size={16} className={h.level === 'bad' ? 'text-bad' : h.level === 'warn' ? 'text-warn' : 'text-ok'} /> Application health:{' '}
              <Badge tone={h.level === 'bad' ? 'bad' : h.level === 'warn' ? 'warn' : 'ok'}>{h.level === 'bad' ? 'UNHEALTHY' : h.level === 'warn' ? 'DEGRADED' : 'HEALTHY'}</Badge>
            </div>
            <ul className="mt-2 space-y-1 text-[12px] text-muted list-disc pl-4">
              {h.reasons.length ? h.reasons.map((r) => <li key={r}>{r}</li>) : <li>All golden signals within normal range.</li>}
            </ul>
          </div>
        </div>
        <div className="space-y-3 min-w-0">
          <div className="grid grid-cols-2 gap-2 md:grid-cols-4">
            <StatTile label="Requests/s" value={(last?.rps ?? 0).toFixed(1)} spark={data.map((d) => d.rps)} />
            <StatTile label="Error rate" value={(last?.errorPct ?? 0).toFixed(1)} unit="%" tone={(last?.errorPct ?? 0) > 2 ? 'bad' : 'ok'} spark={data.map((d) => d.err)} />
            <StatTile label="p95 latency" value={fmtMs(last?.p95 ?? 0)} tone={(last?.p95 ?? 0) > 1000 ? 'warn' : undefined} spark={data.map((d) => d.p95)} />
            <StatTile label="Busy threads" value={`${Math.round(last?.threadsBusy ?? 0)}/${MAX_THREADS}`} tone={(last?.threadsBusy ?? 0) >= MAX_THREADS ? 'bad' : undefined} spark={data.map((d) => d.threads)} />
          </div>
          <div className="grid gap-3 md:grid-cols-2">
            <TimeChart title="CPU utilization (%)" data={data} series={[{ key: 'cpu', label: 'cpu', color: '#22d3ee' }]} unit="%" domain={[0, 100]} threshold={85} area height={140} digits={0} />
            <TimeChart title="JVM heap used (%)" data={data} series={[{ key: 'heap', label: 'heap', color: '#a78bfa' }]} unit="%" domain={[0, 100]} threshold={90} area height={140} digits={0} />
            <TimeChart title="GC pause time (ms per second)" data={data} series={[{ key: 'gc', label: 'gc ms/s', color: '#f472b6' }]} height={140} digits={0} />
            <TimeChart title="Tomcat threads: busy vs max" data={data} series={[{ key: 'threads', label: 'busy', color: '#f5b83d' }, { key: 'max', label: 'max', color: '#64748b' }]} height={140} digits={0} />
            <TimeChart title="HikariCP: active / pending / max" data={data} series={[{ key: 'active', label: 'active', color: '#2fbf71' }, { key: 'pending', label: 'pending', color: '#f0524d' }, { key: 'poolMax', label: 'max', color: '#64748b' }]} height={140} digits={0} />
            <TimeChart title="Latency p50 / p95 / p99 (ms)" data={data} series={[{ key: 'p50', label: 'p50', color: '#2fbf71' }, { key: 'p95', label: 'p95', color: '#f5b83d' }, { key: 'p99', label: 'p99', color: '#f0524d' }]} height={140} digits={0} />
            <TimeChart title="Network traffic (KB/s)" data={data} series={[{ key: 'net', label: 'KB/s', color: '#38bdf8' }]} height={120} digits={0} />
            <TimeChart title="System load (4 cores) & disk writes (KB/s)" data={data} series={[{ key: 'load', label: 'load avg', color: '#e879f9' }, { key: 'disk', label: 'disk KB/s', color: '#94a3b8' }]} height={120} digits={1} />
          </div>
        </div>
      </div>
      <div className="mt-3">
        <Callout kind="info" title="How the resources interact in this simulation">
          CPU above ~70% multiplies order-service's own processing time. Heap above 75% makes GC pauses longer and more frequent. Busy threads follow Little's law (rate × latency): slow dependencies make threads pile up, and past {MAX_THREADS} requests queue before they are
          even handled. The DB pool needs rate × query time connections; when that is more than the pool size, callers wait and time out after 3 s.
        </Callout>
      </div>

      <SectionTitle sub="Most backend services in this lab are Spring Boot on Java 21">Java and JVM metrics</SectionTitle>
      <ConceptGrid
        items={[
          { t: 'Heap & generations', d: 'jvm_memory_used_bytes{area="heap",id="G1 Old Gen"}. Young gen fills and empties constantly; watch old-gen occupancy after GC.', c: '#a78bfa' },
          { t: 'Garbage collection', d: 'jvm_gc_pause_seconds_{count,sum,max}. Many short young GCs are normal; long or frequent full/old GCs freeze the application.', c: '#f472b6' },
          { t: 'Threads', d: 'jvm_threads_live_threads, tomcat_threads_busy_threads vs config_max_threads, executor queue sizes. Blocked threads = lock contention.', c: '#f5b83d' },
          { t: 'Connection pools', d: 'hikaricp_connections_{active,idle,pending,max}, hikaricp_connections_acquire_seconds. pending > 0 means waiting.', c: '#2fbf71' },
          { t: 'Class loading & metaspace', d: 'jvm_classes_loaded_classes, jvm_memory_used_bytes{area="nonheap"} – leaks here cause OutOfMemoryError: Metaspace.', c: '#22d3ee' },
          { t: 'CPU', d: 'process_cpu_usage (this JVM) vs system_cpu_usage (whole host/container). GC threads consume CPU too.', c: '#38bdf8' },
        ]}
      />
    </div>
  );
}
