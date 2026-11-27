import { useEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import { motion } from 'framer-motion';
import { ChevronDown, ChevronRight, CircleAlert, Route as RouteIcon, Search, Turtle, ZoomIn, ZoomOut, ListTree, Unlink } from 'lucide-react';
import type { Span, Trace } from '../../sim/types';
import { buildTree, criticalPath, flatten, fmtMs, selfTimes, serviceColor, summarize, traceBounds } from '../../sim/traceUtils';
import { SpanDetails } from './SpanDetails';

export interface WaterfallProps {
  trace: Trace;
  selectedId?: string | null;
  onSelect?: (s: Span | null) => void;
  details?: boolean;
  build?: boolean; // animate the waterfall being constructed
  toolbar?: boolean;
  defaultCritical?: boolean;
  defaultSlowest?: boolean;
  /** extra annotation per span id, shown after the name */
  notes?: Record<string, ReactNode>;
  detailsExtra?: (s: Span) => ReactNode;
  maxHeight?: number;
  /** fix the time axis (ms) — used when comparing traces */
  axisMs?: number;
}

export function TraceWaterfall({ trace, selectedId, onSelect, details = true, build = false, toolbar = true, defaultCritical = false, defaultSlowest = true, notes, detailsExtra, maxHeight = 560, axisMs }: WaterfallProps) {
  const [collapsed, setCollapsed] = useState<Set<string>>(new Set());
  const [hidden, setHidden] = useState<Set<string>>(new Set());
  const [q, setQ] = useState('');
  const [critical, setCritical] = useState(defaultCritical);
  const [slowest, setSlowest] = useState(defaultSlowest);
  const [zoom, setZoom] = useState<[number, number]>([0, 1]);
  const [innerSel, setInnerSel] = useState<string | null>(null);
  const sel = selectedId !== undefined ? selectedId : innerSel;
  const setSel = (s: Span | null) => {
    setInnerSel(s?.spanId ?? null);
    onSelect?.(s);
  };

  useEffect(() => {
    setCollapsed(new Set());
    setZoom([0, 1]);
    setInnerSel(null);
  }, [trace.traceId]);

  const b = traceBounds(trace);
  const total = axisMs ?? b.duration;
  const tree = useMemo(() => buildTree(trace), [trace]);
  const rows = useMemo(() => flatten(tree, collapsed), [tree, collapsed]);
  const self = useMemo(() => selfTimes(trace), [trace]);
  const cp = useMemo(() => criticalPath(trace), [trace]);
  const sum = useMemo(() => summarize(trace), [trace]);
  const services = sum.services;
  const viewStart = b.start + zoom[0] * total;
  const viewDur = Math.max(0.001, (zoom[1] - zoom[0]) * total);
  const selSpan = trace.spans.find((s) => s.spanId === sel) ?? null;

  const matches = (s: Span) => !hidden.has(s.service) && (!q || `${s.service} ${s.name} ${s.spanId}`.toLowerCase().includes(q.toLowerCase()));

  const zoomTo = (s: Span) => {
    const a = (s.start - b.start) / total;
    const e = (s.start + s.duration - b.start) / total;
    const pad = (e - a) * 0.08;
    setZoom([Math.max(0, a - pad), Math.min(1, e + pad)]);
  };

  // minimap drag-to-zoom
  const mini = useRef<HTMLDivElement>(null);
  const [drag, setDrag] = useState<[number, number] | null>(null);
  const pos = (e: React.MouseEvent) => {
    const r = mini.current!.getBoundingClientRect();
    return Math.max(0, Math.min(1, (e.clientX - r.left) / r.width));
  };

  const ticks = [0, 0.25, 0.5, 0.75, 1];
  const childCount = (id: string) => trace.spans.filter((s) => s.parentSpanId === id).length;

  const body = (
    <div className="card overflow-hidden">
      {toolbar && (
        <div className="flex flex-wrap items-center gap-2 border-b border-line px-3 py-2">
          <div className="text-[12px] text-muted">
            Trace <span className="mono text-accent">{trace.traceId.slice(0, 16)}…</span> · {sum.spanCount} spans · {services.length} services · <span className="text-ink">{fmtMs(b.duration)}</span>
            {sum.errorCount > 0 && <span className="text-bad"> · {sum.errorCount} error span{sum.errorCount > 1 ? 's' : ''}</span>}
            {sum.orphans > 0 && (
              <span className="text-warn">
                {' '}
                · <Unlink size={11} className="inline" /> {sum.orphans} orphan{sum.orphans > 1 ? 's' : ''}
              </span>
            )}
          </div>
          <div className="ml-auto flex flex-wrap items-center gap-1.5">
            <label className="flex items-center gap-1 rounded-md border border-line bg-panel2 px-2 py-1">
              <Search size={12} className="text-muted" />
              <input value={q} onChange={(e) => setQ(e.target.value)} placeholder="Find span…" className="w-24 bg-transparent text-[12px] outline-none" />
            </label>
            <button className={`btn btn-sm ${critical ? 'btn-active' : ''}`} onClick={() => setCritical(!critical)} title="Highlight the critical path">
              <RouteIcon size={13} /> Critical path
            </button>
            <button className={`btn btn-sm ${slowest ? 'btn-active' : ''}`} onClick={() => setSlowest(!slowest)} title="Mark the span with the largest self time">
              <Turtle size={13} /> Slowest
            </button>
            <button className="btn btn-sm" onClick={() => setCollapsed(collapsed.size ? new Set() : new Set(trace.spans.filter((s) => childCount(s.spanId) && s.parentSpanId).map((s) => s.spanId)))} title="Expand / collapse all">
              <ListTree size={13} /> {collapsed.size ? 'Expand' : 'Collapse'}
            </button>
            <button className="btn btn-sm" disabled={!selSpan} onClick={() => selSpan && zoomTo(selSpan)} title="Zoom to selected span">
              <ZoomIn size={13} />
            </button>
            <button className="btn btn-sm" disabled={zoom[0] === 0 && zoom[1] === 1} onClick={() => setZoom([0, 1])} title="Reset zoom">
              <ZoomOut size={13} />
            </button>
          </div>
          <div className="flex w-full flex-wrap gap-1">
            {services.map((s) => (
              <button
                key={s}
                onClick={() => setHidden((h) => {
                  const n = new Set(h);
                  if (n.has(s)) n.delete(s);
                  else n.add(s);
                  return n;
                })}
                className={`flex items-center gap-1 rounded-full border px-2 py-0.5 text-[11px] ${hidden.has(s) ? 'border-line text-faint line-through' : 'border-line text-ink'}`}
                title="Filter by service"
              >
                <span className="h-2 w-2 rounded-full" style={{ background: serviceColor(s) }} />
                {s}
              </button>
            ))}
          </div>
        </div>
      )}
      {/* minimap */}
      {toolbar && (
        <div
          ref={mini}
          className="relative h-10 cursor-crosshair select-none border-b border-line bg-panel2"
          onMouseDown={(e) => setDrag([pos(e), pos(e)])}
          onMouseMove={(e) => drag && setDrag([drag[0], pos(e)])}
          onMouseUp={() => {
            if (drag) {
              const a = Math.min(...drag);
              const e2 = Math.max(...drag);
              if (e2 - a > 0.01) setZoom([a, e2]);
            }
            setDrag(null);
          }}
          onMouseLeave={() => setDrag(null)}
          title="Drag to zoom into a time range"
        >
          {flatten(tree).map((n, i, arr) => (
            <div
              key={n.span.spanId}
              className="absolute h-[2px] rounded"
              style={{ left: `${((n.span.start - b.start) / total) * 100}%`, width: `${Math.max(0.3, (n.span.duration / total) * 100)}%`, top: 4 + (i / Math.max(1, arr.length)) * 30, background: n.span.status === 'ERROR' ? 'var(--color-bad)' : serviceColor(n.span.service) }}
            />
          ))}
          <div className="absolute inset-y-0 border-x-2 border-accent bg-accent/10" style={{ left: `${zoom[0] * 100}%`, width: `${(zoom[1] - zoom[0]) * 100}%` }} />
          {drag && <div className="absolute inset-y-0 bg-sky/25" style={{ left: `${Math.min(...drag) * 100}%`, width: `${Math.abs(drag[1] - drag[0]) * 100}%` }} />}
        </div>
      )}
      {/* header */}
      <div className="grid grid-cols-[minmax(170px,38%)_1fr] border-b border-line bg-panel2 text-[10.5px] text-muted">
        <div className="px-3 py-1.5 font-semibold uppercase tracking-wider">Service · Operation</div>
        {/* tick labels thin out when the timeline column is narrow, so they never collide or wrap */}
        <div className="@container relative h-full">
          {ticks.map((t) => (
            <span key={t} className={`absolute top-1.5 mono whitespace-nowrap ${t === 0.5 ? 'hidden @[180px]:inline' : t === 0.25 || t === 0.75 ? 'hidden @[360px]:inline' : ''}`} style={{ left: `${t * 100}%`, transform: t === 1 ? 'translateX(-100%)' : t === 0 ? 'none' : 'translateX(-50%)', paddingLeft: t === 0 ? 4 : 0, paddingRight: t === 1 ? 4 : 0 }}>
              {fmtMs(viewStart - b.start + t * viewDur)}
            </span>
          ))}
        </div>
      </div>
      <div className="overflow-y-auto" style={{ maxHeight }}>
        {rows.map((n, i) => {
          const s = n.span;
          const left = ((s.start - viewStart) / viewDur) * 100;
          const width = Math.max(0.25, (s.duration / viewDur) * 100);
          const isSel = s.spanId === sel;
          const isErr = s.status === 'ERROR';
          const isSlow = slowest && sum.slowest?.spanId === s.spanId;
          const dim = !matches(s) || (critical && !cp.has(s.spanId));
          const kids = childCount(s.spanId);
          const color = serviceColor(s.service);
          const labelRight = left + width < 78;
          // a long bar that starts near the left edge has no room on either side: put the label inside it
          const labelInside = !labelRight && left < 22;
          return (
            <div
              key={s.spanId}
              onClick={() => setSel(isSel ? null : s)}
              className={`grid cursor-pointer grid-cols-[minmax(170px,38%)_1fr] border-b border-line/50 text-[12px] transition-colors ${isSel ? 'bg-accent-soft' : 'hover:bg-panel2'} ${dim ? 'opacity-35' : ''}`}
            >
              <div className="flex min-w-0 items-center gap-1 py-1.5 pr-2" style={{ paddingLeft: 8 + n.depth * 14 }}>
                {kids ? (
                  <button
                    className="text-muted hover:text-ink"
                    onClick={(e) => {
                      e.stopPropagation();
                      setCollapsed((c) => {
                        const nn = new Set(c);
                        if (nn.has(s.spanId)) nn.delete(s.spanId);
                        else nn.add(s.spanId);
                        return nn;
                      });
                    }}
                    aria-label={collapsed.has(s.spanId) ? 'Expand span' : 'Collapse span'}
                  >
                    {collapsed.has(s.spanId) ? <ChevronRight size={13} /> : <ChevronDown size={13} />}
                  </button>
                ) : (
                  <span className="w-[13px]" />
                )}
                <span className="h-2.5 w-1 shrink-0 rounded" style={{ background: color }} />
                {n.orphan && <Unlink size={12} className="shrink-0 text-warn" aria-label="parent missing" />}
                {isErr && <CircleAlert size={12} className="shrink-0 text-bad" />}
                <span className="shrink-0 font-medium" style={{ color }}>
                  {s.service}
                </span>
                <span className="truncate text-muted">{s.name}</span>
                {collapsed.has(s.spanId) && <span className="rounded bg-panel3 px-1 text-[10px] text-muted">+{kids}</span>}
                {notes?.[s.spanId]}
              </div>
              <div className="relative overflow-hidden py-1.5">
                {ticks.slice(1, -1).map((t) => (
                  <span key={t} className="absolute inset-y-0 w-px bg-line/50" style={{ left: `${t * 100}%` }} />
                ))}
                <motion.div
                  key={`${trace.traceId}-${s.spanId}-${build}`}
                  initial={build ? { scaleX: 0, opacity: 0 } : false}
                  animate={{ scaleX: 1, opacity: 1 }}
                  transition={{ delay: build ? i * 0.18 : 0, duration: 0.45 }}
                  className="absolute top-1/2 h-[14px] -translate-y-1/2 rounded-[3px]"
                  style={{
                    left: `${left}%`,
                    width: `${width}%`,
                    transformOrigin: 'left',
                    background: isErr ? 'color-mix(in srgb, var(--color-bad) 75%, transparent)' : color,
                    opacity: 0.9,
                    outline: isSel ? '2px solid var(--color-ink)' : critical && cp.has(s.spanId) ? '2px solid var(--color-warn)' : isSlow ? '2px dashed var(--color-warn)' : undefined,
                    outlineOffset: 1,
                  }}
                />
                <span
                  className={`absolute top-1/2 -translate-y-1/2 whitespace-nowrap px-1 text-[11px] mono ${labelInside ? 'font-semibold text-[#0b1220]' : ''}`}
                  style={labelRight ? { left: `calc(${Math.max(0, left + width)}% + 2px)` } : labelInside ? { left: `calc(${left}% + 2px)` } : { right: `calc(${Math.max(0, 100 - left)}% + 2px)` }}
                >
                  {fmtMs(s.duration)}
                  {isSlow && <span className="ml-1 text-warn">◀ slowest self {fmtMs(self.get(s.spanId) ?? 0)}</span>}
                </span>
              </div>
            </div>
          );
        })}
      </div>
    </div>
  );

  if (!details) return body;
  // No placeholder column: the waterfall keeps the full width until a span is selected.
  // The details panel sits beside it only on very wide screens, otherwise below it.
  if (!selSpan)
    return (
      <div className="space-y-1.5">
        {body}
        <div className="px-1 text-[11.5px] text-faint">Click any span to inspect its IDs, parent, timing, self time, status, attributes, events and links. Drag on the mini-map to zoom.</div>
      </div>
    );
  return (
    <div className="grid gap-4 2xl:grid-cols-[1fr_390px]">
      {body}
      <div className="min-w-0">
        <SpanDetails span={selSpan} trace={trace} onClose={() => setSel(null)} extra={detailsExtra?.(selSpan)} />
      </div>
    </div>
  );
}
