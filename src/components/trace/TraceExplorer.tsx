import { useEffect, useMemo, useState, type ReactNode } from 'react';
import { CircleAlert, GitCompareArrows, Search } from 'lucide-react';
import type { Span, Trace } from '../../sim/types';
import { fmtMs, fmtTime, serviceColor, summarize, traceBounds } from '../../sim/traceUtils';
import { TraceWaterfall } from './TraceWaterfall';

/** Jaeger-style search + results list + waterfall, with a side-by-side compare mode. */
export function TraceExplorer({
  traces,
  initialTraceId,
  detailsExtra,
  onTraceChange,
  build,
  header,
}: {
  traces: Trace[];
  initialTraceId?: string;
  detailsExtra?: (s: Span, t: Trace) => ReactNode;
  onTraceChange?: (t: Trace) => void;
  build?: boolean;
  header?: ReactNode;
}) {
  const sums = useMemo(() => traces.map((t) => ({ t, s: summarize(t) })), [traces]);
  const services = useMemo(() => [...new Set(traces.flatMap((t) => t.spans.map((s) => s.service)))].sort(), [traces]);
  const [svc, setSvc] = useState('all');
  const [minMs, setMinMs] = useState(0);
  const [errOnly, setErrOnly] = useState(false);
  const [idq, setIdq] = useState('');
  const [sort, setSort] = useState<'recent' | 'slowest'>('recent');
  const [cur, setCur] = useState<string | undefined>(initialTraceId ?? traces[0]?.traceId);
  const [compare, setCompare] = useState<string | null>(null);
  const [compareMode, setCompareMode] = useState(false);

  useEffect(() => {
    if (initialTraceId) setCur(initialTraceId);
  }, [initialTraceId]);

  const list = useMemo(() => {
    let l = sums.filter(({ t, s }) => {
      if (svc !== 'all' && !s.services.includes(svc)) return false;
      if (s.duration < minMs) return false;
      if (errOnly && !s.errorCount) return false;
      if (idq && !t.traceId.startsWith(idq.trim().toLowerCase())) return false;
      return true;
    });
    l = sort === 'slowest' ? l.slice().sort((a, b) => b.s.duration - a.s.duration) : l.slice().sort((a, b) => b.s.start - a.s.start);
    return l.slice(0, 200);
  }, [sums, svc, minMs, errOnly, idq, sort]);

  const maxDur = Math.max(1, ...list.map((x) => x.s.duration));
  const trace = traces.find((t) => t.traceId === cur) ?? list[0]?.t;
  const other = compareMode ? traces.find((t) => t.traceId === compare) : undefined;
  useEffect(() => {
    if (trace) onTraceChange?.(trace);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [trace?.traceId]);

  return (
    <div className="space-y-4">
      {header}
      <div className="grid gap-4 lg:grid-cols-[320px_1fr]">
        <div className="card flex flex-col overflow-hidden" style={{ maxHeight: 640 }}>
          <div className="space-y-2 border-b border-line p-3">
            <div className="label">Search traces</div>
            <label className="flex items-center gap-1.5 rounded-md border border-line bg-panel2 px-2 py-1">
              <Search size={13} className="text-muted" />
              <input value={idq} onChange={(e) => setIdq(e.target.value)} placeholder="Trace ID prefix…" className="w-full bg-transparent text-[12px] outline-none mono" />
            </label>
            <div className="grid grid-cols-2 gap-2">
              <select className="select" value={svc} onChange={(e) => setSvc(e.target.value)} aria-label="Service">
                <option value="all">All services</option>
                {services.map((s) => (
                  <option key={s}>{s}</option>
                ))}
              </select>
              <select className="select" value={minMs} onChange={(e) => setMinMs(Number(e.target.value))} aria-label="Minimum duration">
                <option value={0}>Any duration</option>
                <option value={500}>≥ 500 ms</option>
                <option value={1000}>≥ 1 s</option>
                <option value={2000}>≥ 2 s</option>
                <option value={5000}>≥ 5 s</option>
              </select>
            </div>
            <div className="flex flex-wrap items-center gap-2 text-[12px]">
              <label className="flex items-center gap-1.5">
                <input type="checkbox" checked={errOnly} onChange={(e) => setErrOnly(e.target.checked)} /> Errors only
              </label>
              <select className="select ml-auto !py-0.5" value={sort} onChange={(e) => setSort(e.target.value as 'recent' | 'slowest')} aria-label="Sort">
                <option value="recent">Most recent</option>
                <option value="slowest">Slowest first</option>
              </select>
            </div>
            <button className={`btn btn-sm w-full justify-center ${compareMode ? 'btn-active' : ''}`} onClick={() => setCompareMode(!compareMode)}>
              <GitCompareArrows size={13} /> {compareMode ? 'Comparing – pick 2nd trace (⇧ click)' : 'Compare two traces'}
            </button>
          </div>
          <div className="text-[11px] text-muted px-3 py-1.5 border-b border-line">{list.length} trace(s)</div>
          <div className="flex-1 overflow-y-auto">
            {list.map(({ t, s }) => {
              const active = t.traceId === trace?.traceId;
              const isCmp = t.traceId === compare && compareMode;
              return (
                <button
                  key={t.traceId}
                  onClick={(e) => {
                    if (compareMode && (e.shiftKey || (trace && t.traceId !== trace.traceId && compare === null))) setCompare(t.traceId);
                    else setCur(t.traceId);
                  }}
                  className={`block w-full border-b border-line/60 px-3 py-2 text-left ${active ? 'bg-accent-soft' : isCmp ? 'bg-violet/10' : 'hover:bg-panel2'}`}
                >
                  <div className="flex items-center gap-1.5 text-[12px]">
                    {s.errorCount > 0 && <CircleAlert size={12} className="text-bad shrink-0" />}
                    <span className="truncate font-medium">{t.title ?? `${s.root?.service}: ${s.root?.name}`}</span>
                    <span className="ml-auto mono shrink-0">{fmtMs(s.duration)}</span>
                  </div>
                  <div className="mt-1 h-1 rounded bg-panel3">
                    <div className="h-1 rounded" style={{ width: `${(s.duration / maxDur) * 100}%`, background: s.errorCount ? 'var(--color-bad)' : 'var(--color-accent)' }} />
                  </div>
                  <div className="mt-1 flex items-center gap-1 text-[10.5px] text-muted">
                    <span className="mono">{t.traceId.slice(0, 10)}…</span>
                    <span>· {s.spanCount} spans ·</span>
                    {s.services.slice(0, 6).map((sv) => (
                      <span key={sv} className="h-1.5 w-1.5 rounded-full" style={{ background: serviceColor(sv) }} title={sv} />
                    ))}
                    <span className="ml-auto mono">{fmtTime(s.start, false)}</span>
                  </div>
                  {isCmp && <div className="text-[10.5px] text-violet mt-0.5">← comparison trace</div>}
                </button>
              );
            })}
          </div>
        </div>
        <div className="min-w-0">
          {!trace && <div className="card p-8 text-center text-muted text-sm">No traces match the filters.</div>}
          {trace && !other && <TraceWaterfall trace={trace} build={build} detailsExtra={detailsExtra ? (s) => detailsExtra(s, trace) : undefined} />}
          {trace && other && <CompareTraces a={trace} b={other} onClear={() => setCompare(null)} />}
        </div>
      </div>
    </div>
  );
}

function opKey(s: Span) {
  return `${s.service} · ${s.name}`;
}

export function CompareTraces({ a, b, onClear }: { a: Trace; b: Trace; onClear?: () => void }) {
  const axis = Math.max(traceBounds(a).duration, traceBounds(b).duration);
  const ops = useMemo(() => {
    const m = new Map<string, { a: number; b: number; ca: number; cb: number }>();
    a.spans.forEach((s) => {
      const e = m.get(opKey(s)) ?? { a: 0, b: 0, ca: 0, cb: 0 };
      e.a += s.duration;
      e.ca++;
      m.set(opKey(s), e);
    });
    b.spans.forEach((s) => {
      const e = m.get(opKey(s)) ?? { a: 0, b: 0, ca: 0, cb: 0 };
      e.b += s.duration;
      e.cb++;
      m.set(opKey(s), e);
    });
    return [...m.entries()].sort((x, y) => Math.abs(y[1].b - y[1].a) - Math.abs(x[1].b - x[1].a));
  }, [a, b]);
  return (
    <div className="space-y-3">
      <div className="flex items-center justify-between">
        <div className="text-[13px] font-semibold">Comparing two traces (same time axis: {fmtMs(axis)})</div>
        {onClear && (
          <button className="btn btn-sm" onClick={onClear}>
            Stop comparing
          </button>
        )}
      </div>
      <div className="label">A · {a.traceId.slice(0, 16)}…</div>
      <TraceWaterfall trace={a} details={false} toolbar={false} axisMs={axis} maxHeight={260} />
      <div className="label">B · {b.traceId.slice(0, 16)}…</div>
      <TraceWaterfall trace={b} details={false} toolbar={false} axisMs={axis} maxHeight={260} />
      <div className="card overflow-x-auto">
        <table className="lab-table">
          <thead>
            <tr>
              <th>Operation</th>
              <th>A</th>
              <th>B</th>
              <th>Δ (B − A)</th>
            </tr>
          </thead>
          <tbody>
            {ops.map(([k, v]) => {
              const d = v.b - v.a;
              return (
                <tr key={k}>
                  <td className="text-[12px]">{k}</td>
                  <td className="mono text-[12px]">{v.ca ? `${fmtMs(v.a)}${v.ca > 1 ? ` (×${v.ca})` : ''}` : '—'}</td>
                  <td className="mono text-[12px]">{v.cb ? `${fmtMs(v.b)}${v.cb > 1 ? ` (×${v.cb})` : ''}` : '—'}</td>
                  <td className={`mono text-[12px] ${d > 50 ? 'text-bad' : d < -50 ? 'text-ok' : 'text-muted'}`}>{d > 0 ? '+' : ''}{fmtMs(Math.abs(d)) === '0.0 ms' ? '0' : (d < 0 ? '−' : '') + fmtMs(Math.abs(d))}</td>
                </tr>
              );
            })}
          </tbody>
        </table>
      </div>
    </div>
  );
}
