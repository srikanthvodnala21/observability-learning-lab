import { useEffect, useMemo, useState } from 'react';
import { useSearchParams } from 'react-router-dom';
import { BellRing, CheckCircle2, Clock, Siren, XCircle } from 'lucide-react';
import { Badge, Callout, SectionTitle, SimNote, Tabs, Loading } from '../components/ui';
import { PALETTE, TimeChart } from '../components/metrics/TimeChart';
import { LogExplorer } from '../components/logs/LogViews';
import { TraceExplorer } from '../components/trace/TraceExplorer';
import { ServiceMap } from '../components/diagram/ServiceMap';
import { INCIDENTS, STANDARD_PANELS, type Incident, type Panel } from '../data/incidents';
import { simulateTimeline } from '../sim/engine';
import { Evaluator, parse } from '../sim/promql';
import { fmtTime } from '../sim/traceUtils';
import type { Labels } from '../sim/types';
import { useProgress } from '../store/progress';

const short = (l: Labels) => Object.entries(l).filter(([k]) => k !== '__name__').map(([, v]) => v).join(' ') || 'value';

function runIncident(inc: Incident) {
  const tl = simulateTimeline({ seed: inc.seed, durationSec: inc.durationSec, scrapeSec: 15, config: inc.config, maxSimRps: 2, maxTraces: 3000, maxLogs: 30000 });
  const ev = new Evaluator(tl.engine.metrics.all());
  const step = 30000;
  const start = tl.end - inc.durationSec * 1000 + 120000;
  const panels = STANDARD_PANELS.map((p: Panel) => {
    const qs = Array.isArray(p.query) ? p.query : [p.query];
    const keys: { key: string; label: string; color: string }[] = [];
    const rows = new Map<number, Record<string, number>>();
    let k = 0;
    // multi-query panels: label by metric name minus the shared prefix (hikaricp_connections_active → active)
    const names = qs.map((q) => q.split('{')[0].split('(').pop() ?? q);
    let pre = names.length > 1 ? names.reduce((a, n) => { let i = 0; while (i < a.length && a[i] === n[i]) i++; return a.slice(0, i); }) : '';
    pre = pre.slice(0, pre.lastIndexOf('_') + 1);
    qs.forEach((q, qi) => {
      try {
        const r = ev.rangeQuery(parse(q), start, tl.end, step);
        for (const s of r.series) {
          const key = `s${k++}`;
          const lbl = short(s.labels);
          keys.push({ key, label: qs.length > 1 ? (r.series.length > 1 ? `${names[qi].slice(pre.length)} ${lbl}` : names[qi].slice(pre.length)) : lbl, color: PALETTE[keys.length % PALETTE.length] });
          for (const pt of s.points) {
            const row = rows.get(pt.t) ?? { t: pt.t };
            row[key] = pt.v;
            rows.set(pt.t, row);
          }
        }
      } catch {
        /* a panel query that cannot evaluate stays empty */
      }
    });
    return { panel: p, keys, rows: [...rows.values()].sort((a, b) => a.t - b.t) };
  });
  const after = tl.engine.points.filter((p) => p.t > tl.end - (inc.durationSec - inc.faultAtSec - 60) * 1000);
  return { tl, panels, traces: tl.engine.traceList(), logs: tl.engine.logs, mapPoints: after.slice(-8), faultT: tl.end - (inc.durationSec - inc.faultAtSec) * 1000 };
}

function IncidentView({ inc }: { inc: Incident }) {
  const { recordIncident, incidents } = useProgress();
  const [data, setData] = useState<ReturnType<typeof runIncident> | null>(null);
  const [tab, setTab] = useState<'dash' | 'logs' | 'traces' | 'map'>('dash');
  const [choice, setChoice] = useState<number | null>(null);
  const [result, setResult] = useState<'right' | 'wrong' | null>(null);
  const [startedAt] = useState(() => Date.now());
  const [solvedIn, setSolvedIn] = useState<number | null>(null);
  const [traceId, setTraceId] = useState<string | undefined>();
  useEffect(() => {
    // generate after first paint so the page stays responsive
    const id = setTimeout(() => setData(runIncident(inc)), 30);
    return () => clearTimeout(id);
  }, [inc]);
  const state = incidents[inc.id];
  const submit = () => {
    if (choice === null) return;
    const ok = choice === inc.answer;
    setResult(ok ? 'right' : 'wrong');
    recordIncident(inc.id, ok);
    if (ok) setSolvedIn(Math.round((Date.now() - startedAt) / 1000));
  };
  return (
    <div className="space-y-3">
      <div className="card border-bad/50 bg-bad/5 p-4">
        <div className="flex flex-wrap items-center gap-2">
          <BellRing size={16} className="text-bad" />
          <Badge tone="bad">{inc.severity}</Badge>
          <span className="font-semibold">{inc.alert}</span>
          {state?.solved && <Badge tone="ok"><CheckCircle2 size={11} /> solved before</Badge>}
        </div>
        <p className="mt-2 text-[13px] text-muted">{inc.report}</p>
      </div>
      {!data ? (
        <Loading />
      ) : (
        <>
          <div className="flex flex-wrap items-center gap-3">
            <Tabs tabs={[{ id: 'dash', label: 'Dashboard' }, { id: 'logs', label: 'Logs' }, { id: 'traces', label: 'Traces' }, { id: 'map', label: 'Service map' }]} value={tab} onChange={setTab} />
            <span className="text-[12px] text-muted"><Clock size={12} className="inline" /> window {fmtTime(data.tl.end - (inc.durationSec - 120) * 1000, false)} – {fmtTime(data.tl.end, false)}</span>
          </div>
          {tab === 'dash' && (
            <div className="grid gap-3 md:grid-cols-2 xl:grid-cols-3">
              {data.panels.map(({ panel, keys, rows }) => (
                <TimeChart key={panel.title} title={panel.title} data={rows} series={keys.slice(0, 8)} unit={panel.unit} threshold={panel.threshold} digits={panel.digits ?? 1} height={160} />
              ))}
            </div>
          )}
          {tab === 'logs' && (
            <LogExplorer logs={data.logs} height={420} showInternals={false} examples={[{ q: inc.logHint, label: 'Suggested starting query' }, { q: 'level:ERROR', label: 'All errors' }, { q: 'level:WARN or level:ERROR', label: 'Warnings and errors' }]} onTrace={(id) => { setTraceId(id); setTab('traces'); }} />
          )}
          {tab === 'traces' && <TraceExplorer key={traceId} traces={data.traces} initialTraceId={traceId} />}
          {tab === 'map' && (
            <div>
              <div className="mb-1 text-[12px] text-muted">Edges aggregated over the last ~2 minutes of the window.</div>
              <ServiceMap points={data.mapPoints} height={480} down={inc.down} />
            </div>
          )}
        </>
      )}

      <div className="card p-4">
        <div className="flex items-center gap-2 font-semibold"><Siren size={16} className="text-warn" /> Your diagnosis: what is the root cause?</div>
        <div className="mt-2 grid gap-1.5 md:grid-cols-2">
          {inc.options.map((o, i) => (
            <label key={o} className={`flex cursor-pointer items-center gap-2 rounded-lg border px-3 py-2 text-[13px] ${choice === i ? 'border-accent bg-accent/5' : 'border-line hover:bg-panel2'} ${result === 'right' && i === inc.answer ? 'border-ok bg-ok/10' : ''}`}>
              <input type="radio" name={`dx-${inc.id}`} checked={choice === i} disabled={result === 'right'} onChange={() => { setChoice(i); if (result === 'wrong') setResult(null); }} />
              {o}
            </label>
          ))}
        </div>
        {result !== 'right' && <button className="btn btn-primary mt-3" disabled={choice === null} onClick={submit}>Submit diagnosis</button>}
        {result === 'wrong' && choice !== null && (
          <div className="mt-3 flex gap-2 rounded-lg border border-bad/40 bg-bad/5 p-3 text-[13px]">
            <XCircle size={16} className="mt-0.5 shrink-0 text-bad" />
            <div><b>Not quite.</b> {inc.wrongWhy[choice] ?? 'The evidence does not support this. Look again at which signal changed first and on which service.'} Try again.</div>
          </div>
        )}
        {result === 'right' && (
          <div className="mt-3 space-y-3">
            <div className="flex items-center gap-2 text-ok font-semibold"><CheckCircle2 size={16} /> Correct{solvedIn !== null && <span className="text-muted font-normal">· diagnosed in {Math.floor(solvedIn / 60)}m {solvedIn % 60}s (your MTTD)</span>}</div>
            <Callout kind="warn" title="Root cause">{inc.rootCause}</Callout>
            <div className="grid gap-3 md:grid-cols-2">
              <div className="rounded-lg border border-line p-3 text-[13px]"><div className="label mb-1">How an SRE would investigate</div><ol className="list-decimal pl-4 space-y-1">{inc.steps.map((s) => <li key={s}>{s}</li>)}</ol></div>
              <div className="rounded-lg border border-line p-3 text-[13px]"><div className="label mb-1">Resolution</div><ul className="list-disc pl-4 space-y-1">{inc.resolution.map((s) => <li key={s}>{s}</li>)}</ul></div>
            </div>
            <Callout kind="tip" title="Postmortem lessons"><ul className="list-disc pl-4 space-y-1">{inc.lessons.map((s) => <li key={s}>{s}</li>)}</ul></Callout>
          </div>
        )}
      </div>
    </div>
  );
}

export default function IncidentLab() {
  const [params, setParams] = useSearchParams();
  const { incidents } = useProgress();
  const id = params.get('i') ?? INCIDENTS[0].id;
  const inc = INCIDENTS.find((x) => x.id === id) ?? INCIDENTS[0];
  const solved = INCIDENTS.filter((x) => incidents[x.id]?.solved).length;
  const sorted = useMemo(() => INCIDENTS, []);
  return (
    <div>
      <SectionTitle sub={`You get what an on-call engineer gets: an alert, a dashboard, logs, traces and the service map. Solved: ${solved}/${INCIDENTS.length}.`}>Lab: incident investigation</SectionTitle>
      <SimNote>Each incident is 20 minutes of simulated telemetry from the shared engine. The fault starts about halfway through. The dashboard is the same for every incident, so it does not give the answer away.</SimNote>
      <div className="my-3 grid gap-2 sm:grid-cols-2 lg:grid-cols-5">
        {sorted.map((x, i) => (
          <button key={x.id} onClick={() => setParams({ i: x.id }, { replace: true })} className={`card p-2.5 text-left text-[12px] hover:border-faint ${x.id === inc.id ? 'border-accent ring-1 ring-accent/40' : ''}`}>
            <div className="flex items-center justify-between">
              <span className="mono text-faint">#{i + 1}</span>
              {incidents[x.id]?.solved ? <CheckCircle2 size={13} className="text-ok" /> : <Badge tone={x.severity === 'SEV-1' ? 'bad' : 'warn'}>{x.severity}</Badge>}
            </div>
            <div className="mt-1 font-medium leading-snug">{x.title}</div>
          </button>
        ))}
      </div>
      <IncidentView key={inc.id} inc={inc} />

      <SectionTitle>A repeatable investigation routine</SectionTitle>
      <ol className="list-decimal pl-5 space-y-1 text-[13px] text-muted">
        <li><b className="text-ink">Impact:</b> what is broken for users, since when, and how many (traffic, error %, p95)?</li>
        <li><b className="text-ink">Change:</b> what changed around the start time (deploys, config, traffic, a dependency)?</li>
        <li><b className="text-ink">Where:</b> service map and per-service RED panels. Find the deepest unhealthy service.</li>
        <li><b className="text-ink">Exemplars:</b> open slow or failed traces from that window. Which span dominates?</li>
        <li><b className="text-ink">Why:</b> logs for those trace IDs, plus resource metrics (CPU, heap, pools, lag) for that service.</li>
        <li><b className="text-ink">Mitigate first</b> (rollback, scale, failover, feature flag), then fix the root cause and write a blameless postmortem.</li>
      </ol>
    </div>
  );
}
