import { Rng } from './rng';
import { BASE_TIME, SERVICE_INFO, type ServiceId } from './engine';
import type { Attrs, Span, SpanKind, SpanLink, SpanStatus, Trace } from './types';

export interface SpanNode {
  span: Span;
  children: SpanNode[];
  depth: number;
  /** parent id was set but the parent span never arrived */
  orphan: boolean;
}

export function traceBounds(trace: Trace) {
  let start = Infinity;
  let end = -Infinity;
  for (const s of trace.spans) {
    start = Math.min(start, s.start);
    end = Math.max(end, s.start + s.duration);
  }
  return { start, end, duration: end - start };
}

/** Rebuild the tree from flat spans exactly like a tracing backend does: by parentSpanId. */
export function buildTree(trace: Trace): SpanNode[] {
  const byId = new Map<string, SpanNode>();
  trace.spans.forEach((s) => byId.set(s.spanId, { span: s, children: [], depth: 0, orphan: false }));
  const roots: SpanNode[] = [];
  for (const n of byId.values()) {
    const pid = n.span.parentSpanId;
    if (pid && byId.has(pid)) byId.get(pid)!.children.push(n);
    else {
      n.orphan = !!pid;
      roots.push(n);
    }
  }
  const sortRec = (nodes: SpanNode[], depth: number) => {
    nodes.sort((a, b) => a.span.start - b.span.start);
    nodes.forEach((n) => {
      n.depth = depth;
      sortRec(n.children, depth + 1);
    });
  };
  sortRec(roots, 0);
  return roots;
}

export function flatten(nodes: SpanNode[], collapsed?: Set<string>): SpanNode[] {
  const out: SpanNode[] = [];
  const rec = (n: SpanNode) => {
    out.push(n);
    if (!collapsed?.has(n.span.spanId)) n.children.forEach(rec);
  };
  nodes.forEach(rec);
  return out;
}

export function rootSpan(trace: Trace): Span | undefined {
  return trace.spans.find((s) => !s.parentSpanId) ?? trace.spans.slice().sort((a, b) => a.start - b.start)[0];
}

/** Length of the union of intervals */
function unionLength(iv: [number, number][]) {
  if (!iv.length) return 0;
  const s = iv.slice().sort((a, b) => a[0] - b[0]);
  let total = 0;
  let [cs, ce] = s[0];
  for (let i = 1; i < s.length; i++) {
    const [a, b] = s[i];
    if (a <= ce) ce = Math.max(ce, b);
    else {
      total += ce - cs;
      cs = a;
      ce = b;
    }
  }
  return total + (ce - cs);
}

/**
 * Self (exclusive) time: the part of a span's duration NOT covered by any child.
 * Parallel children overlap, so we use the union of their intervals – this is
 * why child durations must not simply be added up.
 */
export function selfTime(span: Span, children: Span[]) {
  const s0 = span.start;
  const s1 = span.start + span.duration;
  const iv = children.map((c) => [Math.max(s0, c.start), Math.min(s1, c.start + c.duration)] as [number, number]).filter(([a, b]) => b > a);
  return Math.max(0, span.duration - unionLength(iv));
}

export function childrenOf(trace: Trace, spanId: string) {
  return trace.spans.filter((s) => s.parentSpanId === spanId);
}

export function selfTimes(trace: Trace): Map<string, number> {
  const m = new Map<string, number>();
  trace.spans.forEach((s) => m.set(s.spanId, selfTime(s, childrenOf(trace, s.spanId))));
  return m;
}

/**
 * Critical path: the chain of work that determined the end-to-end latency.
 * Walk backwards from the end of the root: at each step take the child that
 * finished last before the cursor, recurse into it, then continue before its start.
 */
export function criticalPath(trace: Trace): Set<string> {
  const path = new Set<string>();
  const root = rootSpan(trace);
  if (!root) return path;
  const rec = (span: Span, cursorEnd: number) => {
    path.add(span.spanId);
    let cursor = Math.min(cursorEnd, span.start + span.duration);
    const kids = childrenOf(trace, span.spanId).filter((c) => c.kind !== 'CONSUMER' || c.start < span.start + span.duration);
    while (true) {
      const cand = kids.filter((c) => c.start < cursor).sort((a, b) => Math.min(b.start + b.duration, cursor) - Math.min(a.start + a.duration, cursor));
      const c = cand[0];
      if (!c) break;
      rec(c, cursor);
      cursor = c.start;
      kids.splice(kids.indexOf(c), 1);
      // remove children fully overlapped by the one just taken
      for (let i = kids.length - 1; i >= 0; i--) if (kids[i].start >= cursor) kids.splice(i, 1);
    }
  };
  rec(root, Infinity);
  return path;
}

export interface TraceSummary {
  traceId: string;
  root?: Span;
  start: number;
  duration: number;
  spanCount: number;
  services: string[];
  errorCount: number;
  slowest?: Span; // by self time
  slowestSelf: number;
  orphans: number;
}

export function summarize(trace: Trace): TraceSummary {
  const b = traceBounds(trace);
  const st = selfTimes(trace);
  let slowest: Span | undefined;
  let slowestSelf = -1;
  for (const s of trace.spans) {
    const v = st.get(s.spanId) ?? 0;
    if (v > slowestSelf) {
      slowestSelf = v;
      slowest = s;
    }
  }
  const ids = new Set(trace.spans.map((s) => s.spanId));
  return {
    traceId: trace.traceId,
    root: rootSpan(trace),
    start: b.start,
    duration: b.duration,
    spanCount: trace.spans.length,
    services: [...new Set(trace.spans.map((s) => s.service))],
    errorCount: trace.spans.filter((s) => s.status === 'ERROR').length,
    slowest,
    slowestSelf,
    orphans: trace.spans.filter((s) => s.parentSpanId && !ids.has(s.parentSpanId)).length,
  };
}

export function serviceColor(service: string) {
  return SERVICE_INFO[service as ServiceId]?.color ?? '#94a3b8';
}

export function fmtMs(ms: number) {
  if (ms >= 1000) return `${(ms / 1000).toFixed(ms >= 10000 ? 1 : 2)} s`;
  if (ms >= 10) return `${Math.round(ms)} ms`;
  return `${ms.toFixed(1)} ms`;
}

export function fmtTime(ts: number, withMs = true) {
  const d = new Date(ts);
  const iso = d.toISOString();
  return withMs ? iso.slice(11, 23) : iso.slice(11, 19);
}

/* ───────────── static trace builder for lessons & scenarios ───────────── */

export interface SpanSpec {
  service: string;
  name: string;
  kind?: SpanKind;
  at: number; // ms offset from trace start
  dur: number;
  status?: SpanStatus;
  msg?: string;
  id?: string;
  attrs?: Attrs;
  events?: { at: number; name: string; attrs?: Attrs }[];
  links?: SpanLink[];
  traceId?: string; // put this subtree in another trace (context loss)
  detached?: boolean; // no parent (context lost)
  children?: SpanSpec[];
}

export function buildTrace(spec: { traceId?: string; seed?: number; base?: number; root: SpanSpec; title?: string }): Trace[] {
  const rng = new Rng(spec.seed ?? 7);
  const base = spec.base ?? BASE_TIME + 30 * 60 * 1000;
  const mainId = spec.traceId ?? rng.traceId();
  const traces = new Map<string, Trace>();
  const add = (s: Span) => {
    if (!traces.has(s.traceId)) traces.set(s.traceId, { traceId: s.traceId, spans: [], title: spec.title });
    traces.get(s.traceId)!.spans.push(s);
  };
  const rec = (n: SpanSpec, parent: Span | undefined, traceId: string) => {
    const tid = n.traceId ?? traceId;
    const inst = SERVICE_INFO[n.service as ServiceId]?.instances[0] ?? `${n.service}-0`;
    const span: Span = {
      traceId: tid,
      spanId: n.id ?? rng.spanId(),
      parentSpanId: n.detached || n.traceId ? undefined : parent?.spanId,
      service: n.service,
      name: n.name,
      kind: n.kind ?? 'SERVER',
      start: base + n.at,
      duration: n.dur,
      status: n.status ?? (n.kind === 'CLIENT' ? 'UNSET' : 'OK'),
      statusMessage: n.msg,
      attributes: n.attrs ?? {},
      events: (n.events ?? []).map((e) => ({ time: base + e.at, name: e.name, attributes: e.attrs })),
      links: n.links ?? [],
      resource: {
        'service.name': n.service,
        'service.instance.id': inst,
        'deployment.environment': 'demo',
        'telemetry.sdk.name': 'opentelemetry',
        'telemetry.sdk.language': 'java',
      },
    };
    add(span);
    n.children?.forEach((c) => rec(c, span, tid));
  };
  rec(spec.root, undefined, mainId);
  return [...traces.values()];
}
