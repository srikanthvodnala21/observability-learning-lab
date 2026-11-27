import type { ReactNode } from 'react';
import { CircleAlert, CircleCheck, CircleDashed, X } from 'lucide-react';
import type { Span, Trace } from '../../sim/types';
import { childrenOf, fmtMs, fmtTime, selfTime, serviceColor } from '../../sim/traceUtils';
import { Badge } from '../ui';

function Row({ k, v, hint }: { k: string; v: ReactNode; hint?: string }) {
  return (
    <div className="grid grid-cols-[120px_1fr] gap-2 border-b border-line/60 py-1 text-[12px] last:border-0" title={hint}>
      <span className="text-muted">{k}</span>
      <span className="mono break-all min-w-0">{v}</span>
    </div>
  );
}

function Section({ title, children, count }: { title: string; children: ReactNode; count?: number }) {
  return (
    <div className="mt-3">
      <div className="label mb-1">
        {title}
        {count !== undefined && <span className="ml-1 text-faint">({count})</span>}
      </div>
      <div className="rounded-lg border border-line bg-panel2 px-2.5 py-1">{children}</div>
    </div>
  );
}

export function StatusBadge({ s }: { s: Span }) {
  if (s.status === 'ERROR')
    return (
      <Badge tone="bad">
        <CircleAlert size={11} /> ERROR
      </Badge>
    );
  if (s.status === 'OK')
    return (
      <Badge tone="ok">
        <CircleCheck size={11} /> OK
      </Badge>
    );
  return (
    <Badge>
      <CircleDashed size={11} /> UNSET
    </Badge>
  );
}

export function SpanDetails({ span, trace, onClose, extra }: { span: Span; trace: Trace; onClose?: () => void; extra?: ReactNode }) {
  const parent = trace.spans.find((s) => s.spanId === span.parentSpanId);
  const kids = childrenOf(trace, span.spanId);
  const self = selfTime(span, kids);
  const t0 = Math.min(...trace.spans.map((s) => s.start));
  return (
    <div className="card p-4">
      <div className="flex items-start gap-2">
        <span className="mt-1 h-3 w-3 rounded-sm shrink-0" style={{ background: serviceColor(span.service) }} />
        <div className="min-w-0 flex-1">
          <div className="text-[13px] text-muted">{span.service}</div>
          <div className="text-[14px] font-semibold break-all">{span.name}</div>
          <div className="mt-1 flex flex-wrap gap-1.5">
            <Badge tone="violet">{span.kind}</Badge>
            <StatusBadge s={span} />
            <Badge tone="sky">{fmtMs(span.duration)}</Badge>
          </div>
        </div>
        {onClose && (
          <button className="btn btn-sm" onClick={onClose} aria-label="Close span details">
            <X size={14} />
          </button>
        )}
      </div>
      <Section title="Identity">
        <Row k="Trace ID" v={<span className="text-accent">{span.traceId}</span>} hint="Shared by every span of this trace" />
        <Row k="Span ID" v={<span className="text-violet">{span.spanId}</span>} hint="Unique to this span" />
        <Row k="Parent span ID" v={span.parentSpanId ? <span className={parent ? '' : 'text-bad'}>{span.parentSpanId}{parent ? ` (${parent.service})` : ' — parent not found!'}</span> : <span className="text-faint">none – this is a root span</span>} />
        <Row k="Service" v={span.service} />
        <Row k="Operation" v={span.name} />
        <Row k="Span kind" v={span.kind} />
      </Section>
      <Section title="Timing">
        <Row k="Start time" v={`${fmtTime(span.start)}  (+${fmtMs(span.start - t0)})`} />
        <Row k="End time" v={`${fmtTime(span.start + span.duration)}  (+${fmtMs(span.start + span.duration - t0)})`} />
        <Row k="Duration" v={fmtMs(span.duration)} />
        <Row k="Self time" v={`${fmtMs(self)}  (${kids.length} child span${kids.length === 1 ? '' : 's'})`} hint="Duration not covered by any child span" />
      </Section>
      <Section title="Status">
        <Row k="Status code" v={span.status} />
        {span.statusMessage && <Row k="Description" v={<span className="text-bad">{span.statusMessage}</span>} />}
      </Section>
      <Section title="Attributes" count={Object.keys(span.attributes).length}>
        {Object.keys(span.attributes).length ? Object.entries(span.attributes).map(([k, v]) => <Row key={k} k={k} v={String(v)} />) : <div className="py-1 text-[12px] text-faint">none</div>}
      </Section>
      <Section title="Events" count={span.events.length}>
        {span.events.length ? (
          span.events.map((e, i) => (
            <div key={i} className="border-b border-line/60 py-1.5 text-[12px] last:border-0">
              <div className="flex gap-2">
                <span className="mono text-faint">+{fmtMs(e.time - span.start)}</span>
                <span className={`font-medium ${e.name === 'exception' ? 'text-bad' : ''}`}>{e.name}</span>
              </div>
              {e.attributes && (
                <div className="mt-0.5 pl-4 mono text-[11px] text-muted">
                  {Object.entries(e.attributes).map(([k, v]) => (
                    <div key={k} className="break-all">
                      {k} = {String(v)}
                    </div>
                  ))}
                </div>
              )}
            </div>
          ))
        ) : (
          <div className="py-1 text-[12px] text-faint">none</div>
        )}
      </Section>
      <Section title="Links" count={span.links.length}>
        {span.links.length ? (
          span.links.map((l, i) => (
            <div key={i} className="py-1 text-[12px] mono break-all">
              → trace {l.traceId.slice(0, 12)}… span {l.spanId}
              {l.attributes && <span className="text-muted"> {JSON.stringify(l.attributes)}</span>}
            </div>
          ))
        ) : (
          <div className="py-1 text-[12px] text-faint">none</div>
        )}
      </Section>
      <Section title="Resource" count={Object.keys(span.resource).length}>
        {Object.entries(span.resource).map(([k, v]) => (
          <Row key={k} k={k} v={String(v)} />
        ))}
      </Section>
      {extra}
    </div>
  );
}
