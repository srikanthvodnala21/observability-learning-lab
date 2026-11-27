import { useMemo, useState } from 'react';
import { ArrowRight, BarChart3, FileText, GitBranch, CheckCircle2 } from 'lucide-react';
import { Callout, ConceptGrid, SectionTitle, SimNote, Badge } from '../components/ui';
import { TimeChart } from '../components/metrics/TimeChart';
import { TraceWaterfall } from '../components/trace/TraceWaterfall';
import { LogExplorer } from '../components/logs/LogViews';
import { DEFAULT_CONFIG, simulateTimeline } from '../sim/engine';
import { fmtMs, fmtTime, summarize, rootSpan } from '../sim/traceUtils';
import { useProgress } from '../store/progress';
import type { Trace } from '../sim/types';

const SLOW_FROM = 420; // sec: the external payment processor starts degrading

function useDataset() {
  return useMemo(() => {
    const tl = simulateTimeline({
      seed: 2201,
      durationSec: 840,
      scrapeSec: 15,
      maxSimRps: 3,
      maxTraces: 4000,
      maxLogs: 40000,
      config: (t) => ({ ...DEFAULT_CONFIG, paymentMs: t > SLOW_FROM ? 2300 : 180, paymentTimeoutMs: 3000 }),
    });
    const traces = tl.engine.traceList();
    const byId = new Map(traces.map((t) => [t.traceId, t]));
    const points = tl.engine.points.map((p) => ({ t: p.t, p95: p.svc['api-gateway']?.p95 ?? p.p95, prov: p.svc['payment-service']?.p95 ?? 0, rps: p.rps }));
    return { tl, traces, byId, points, logs: tl.engine.logs };
  }, []);
}

type Step = 'metric' | 'trace' | 'logs';

export default function ThreePillars() {
  const { markExperiment } = useProgress();
  const d = useDataset();
  const [view, setView] = useState<Step>('metric');
  const [pickT, setPickT] = useState<number | null>(null);
  const [trace, setTrace] = useState<Trace | null>(null);
  const [logQuery, setLogQuery] = useState('');
  const [done, setDone] = useState<Set<string>>(new Set());
  const hop = (k: string) => {
    const n = new Set(done).add(k);
    setDone(n);
    if (n.size >= 3) markExperiment('correlation-investigation');
  };

  // exemplars: the slowest traces in the 30 s window ending at the clicked point
  const exemplars = useMemo(() => {
    if (pickT === null) return [];
    return d.traces
      .filter((t) => { const r = rootSpan(t); return r && r.start + r.duration <= pickT && r.start + r.duration > pickT - 30000; })
      .sort((a, b) => summarize(b).duration - summarize(a).duration)
      .slice(0, 6);
  }, [pickT, d.traces]);

  const openTrace = (t: Trace, from: string) => {
    setTrace(t);
    setView('trace');
    hop(from);
  };

  const steps: { id: Step; label: string; icon: typeof BarChart3 }[] = [
    { id: 'metric', label: '1 · Metrics: is something wrong?', icon: BarChart3 },
    { id: 'trace', label: '2 · Traces: where?', icon: GitBranch },
    { id: 'logs', label: '3 · Logs: why?', icon: FileText },
  ];

  return (
    <div>
      <SectionTitle>Three signals, one question</SectionTitle>
      <ConceptGrid
        items={[
          { t: 'Metrics → "is something wrong, and how big?"', d: 'Cheap, aggregated, alertable. They tell you p95 jumped at 10:07, but not which requests or why.', c: '#f5b83d' },
          { t: 'Traces → "where is it slow or failing?"', d: 'One request end-to-end. They point to the hop, the service and the attribute (product, payment-processor region) responsible.', c: '#a78bfa' },
          { t: 'Logs → "why exactly?"', d: 'The detailed story: exception messages, retries, configuration values. Found instantly via trace_id.', c: '#22d3ee' },
        ]}
      />

      <SectionTitle sub='Ticket: "Checkout is slow". Follow the evidence from the metric to a trace to its logs, and back.'>Lab: correlated investigation</SectionTitle>
      <SimNote>14 minutes of traffic from the shared engine. The trace IDs in the logs are the trace IDs of the spans, so every hop below is a real join.</SimNote>
      <div className="my-3 flex flex-wrap items-center gap-2">
        {steps.map((s, i) => (
          <span key={s.id} className="flex items-center gap-2">
            <button className={`btn btn-sm ${view === s.id ? 'btn-active' : ''}`} disabled={(s.id === 'trace' && !trace) || (s.id === 'logs' && !logQuery)} onClick={() => setView(s.id)}>
              <s.icon size={13} /> {s.label}
            </button>
            {i < 2 && <ArrowRight size={14} className="text-faint" />}
          </span>
        ))}
        <span className="ml-auto flex gap-1 text-[11px]">
          {[['metric→trace', 'metric → trace'], ['trace→logs', 'trace → logs'], ['logs→trace', 'log → trace']].map(([k, l]) => (
            <Badge key={k} tone={done.has(k) ? 'ok' : 'default'}>{done.has(k) && <CheckCircle2 size={11} />} {l}</Badge>
          ))}
        </span>
      </div>

      {view === 'metric' && (
        <div className="space-y-3">
          <TimeChart
            title="api-gateway p95 latency (ms) — click a point to see exemplar traces from that moment"
            data={d.points}
            series={[{ key: 'p95', label: 'gateway p95', color: '#38bdf8' }, { key: 'prov', label: 'payment-service p95', color: '#f472b6' }]}
            threshold={1000}
            thresholdLabel="SLO 1 s"
            height={240}
            digits={0}
            marker={pickT ?? undefined}
            onPointClick={setPickT}
          />
          {pickT === null ? (
            <Callout kind="tip">Click on the chart, ideally after the latency jump, to pick a moment in time.</Callout>
          ) : (
            <div className="card overflow-hidden">
              <div className="border-b border-line px-3 py-2 text-[12.5px]">Slowest traces ending between {fmtTime(pickT - 30000, false)} and {fmtTime(pickT, false)} (exemplars)</div>
              <table className="lab-table">
                <tbody>
                  {exemplars.map((t) => {
                    const s = summarize(t);
                    return (
                      <tr key={t.traceId} className="cursor-pointer hover:bg-panel2" onClick={() => openTrace(t, 'metric→trace')}>
                        <td className="mono text-[12px]">{t.traceId}</td>
                        <td className={`mono ${s.duration > 1000 ? 'text-warn' : ''}`}>{fmtMs(s.duration)}</td>
                        <td className="text-muted text-[12px]">slowest span: {s.slowest?.service} · {s.slowest?.name}</td>
                        <td className="text-accent text-[12px]">open trace →</td>
                      </tr>
                    );
                  })}
                  {!exemplars.length && <tr><td className="text-muted">No completed traces in that window.</td></tr>}
                </tbody>
              </table>
            </div>
          )}
        </div>
      )}

      {view === 'trace' && trace && (
        <div className="space-y-2">
          <div className="text-[12.5px] text-muted">Trace <span className="mono text-ink">{trace.traceId}</span>. Click a span, then <b>View logs</b>.</div>
          <TraceWaterfall
            trace={trace}
            defaultCritical
            detailsExtra={(s) => (
              <div className="flex flex-wrap gap-2">
                <button className="btn btn-sm btn-primary" onClick={() => { setLogQuery(`trace_id:${s.traceId}`); setView('logs'); hop('trace→logs'); }}>View logs for this trace</button>
                <button className="btn btn-sm" onClick={() => { setLogQuery(`trace_id:${s.traceId} and span_id:${s.spanId}`); setView('logs'); hop('trace→logs'); }}>…only this span</button>
              </div>
            )}
          />
        </div>
      )}

      {view === 'logs' && (
        <div className="space-y-2">
          <div className="text-[12.5px] text-muted">The logs from every service for this request. Click a trace ID in any log line to jump back to its trace.</div>
          <LogExplorer
            key={logQuery}
            logs={d.logs}
            initialQuery={logQuery}
            height={380}
            showInternals={false}
            onTrace={(id) => {
              const t = d.byId.get(id);
              if (t) openTrace(t, 'logs→trace');
            }}
          />
        </div>
      )}

      <SectionTitle>What makes correlation possible</SectionTitle>
      <div className="grid gap-3 md:grid-cols-2">
        <Callout kind="info" title="Shared identifiers">
          trace_id and span_id in every log line (MDC), the same <code>service.name</code>, <code>deployment.environment</code> and <code>k8s.pod.name</code> resource attributes on all three signals, and a request_id echoed to the client for support tickets.
        </Callout>
        <Callout kind="info" title="Exemplars and links">
          Exemplars attach a sample trace ID to histogram buckets, so a latency spike on a chart links straight to a trace. Grafana, Datadog and Elastic all use these shared fields to build "view trace / view logs" buttons.
        </Callout>
      </div>
      <div className="mt-3">
        <Callout kind="warn" title="Common correlation breakers">
          GC and startup logs have no trace context; services log in local time zones; different service names in logs and traces (orders vs order-service); sampled-out traces whose logs still reference them (the trace ID exists in logs but not in the backend); log pipelines that drop the trace_id field.
        </Callout>
      </div>
    </div>
  );
}
