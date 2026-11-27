import { useMemo } from 'react';
import { ReactFlow, Background, Controls, Handle, Position, BaseEdge, getBezierPath, type Edge, type EdgeProps, type Node, type NodeProps, EdgeLabelRenderer } from '@xyflow/react';
import '@xyflow/react/dist/style.css';
import { SERVICE_INFO, type DashPoint, type ServiceId } from '../../sim/engine';
import { fmtMs } from '../../sim/traceUtils';

export interface MapNodeData extends Record<string, unknown> {
  id: string;
  label: string;
  color: string;
  rps?: number;
  errPct?: number;
  p95?: number;
  state: 'ok' | 'warn' | 'bad' | 'down' | 'unknown';
  sub?: string;
}

export interface MapEdgeData extends Record<string, unknown> {
  rps: number;
  errPct: number;
  p95: number;
  speed: number;
}

function ServiceNode({ data }: NodeProps<Node<MapNodeData>>) {
  const ring = { ok: 'var(--color-ok)', warn: 'var(--color-warn)', bad: 'var(--color-bad)', down: 'var(--color-bad)', unknown: 'var(--color-faint)' }[data.state];
  return (
    <div className="relative rounded-xl border bg-panel px-3 py-2 shadow-lg" style={{ borderColor: ring, minWidth: 150, boxShadow: data.state === 'bad' || data.state === 'down' ? '0 0 0 3px color-mix(in srgb, var(--color-bad) 25%, transparent)' : undefined, opacity: data.state === 'down' ? 0.75 : 1 }}>
      <Handle type="target" position={Position.Top} style={{ opacity: 0 }} />
      <div className="flex items-center gap-1.5">
        <span className="h-2.5 w-2.5 rounded-full" style={{ background: data.color }} />
        <span className="text-[12px] font-semibold text-ink">{data.label}</span>
      </div>
      {data.sub && <div className="text-[10px] text-faint">{data.sub}</div>}
      {data.state === 'down' ? (
        <div className="mt-1 text-[10.5px] font-semibold text-bad">DOWN / restarting</div>
      ) : data.rps !== undefined ? (
        <div className="mt-1 grid grid-cols-3 gap-1 text-[10px] mono">
          <span className="text-muted" title="requests per second">{data.rps.toFixed(1)}/s</span>
          <span style={{ color: (data.errPct ?? 0) > 1 ? 'var(--color-bad)' : 'var(--color-muted)' }} title="error rate">{(data.errPct ?? 0).toFixed(1)}%</span>
          <span style={{ color: (data.p95 ?? 0) > 1000 ? 'var(--color-warn)' : 'var(--color-muted)' }} title="p95 latency">{fmtMs(data.p95 ?? 0)}</span>
        </div>
      ) : (
        <div className="mt-1 text-[10px] text-faint">no spans</div>
      )}
      <Handle type="source" position={Position.Bottom} style={{ opacity: 0 }} />
    </div>
  );
}

/** Edge with packets moving along it – count and speed derived from real request rate / latency */
function TrafficEdge(props: EdgeProps<Edge<MapEdgeData>>) {
  const { sourceX, sourceY, targetX, targetY, sourcePosition, targetPosition, data, id } = props;
  const [path, lx, ly] = getBezierPath({ sourceX, sourceY, targetX, targetY, sourcePosition, targetPosition });
  const d = data ?? { rps: 0, errPct: 0, p95: 0, speed: 1 };
  const color = d.errPct > 5 ? 'var(--color-bad)' : d.p95 > 1000 ? 'var(--color-warn)' : 'var(--color-accent)';
  const dots = d.rps <= 0 ? 0 : Math.max(1, Math.min(6, Math.round(Math.log2(d.rps + 1))));
  // slower edges → slower packets (bounded so it stays readable)
  const dur = Math.max(0.8, Math.min(5, 0.8 + Math.log10(1 + d.p95) * 0.9));
  return (
    <>
      <BaseEdge id={id} path={path} style={{ stroke: color, strokeWidth: 1.2 + Math.min(3, d.rps / 15), opacity: d.rps > 0 ? 0.8 : 0.25, strokeDasharray: d.rps > 0 ? undefined : '4 4' }} />
      {Array.from({ length: dots }).map((_, i) => (
        <circle key={i} r={3} fill={color}>
          <animateMotion dur={`${dur}s`} repeatCount="indefinite" begin={`${(i * dur) / dots}s`} path={path} />
        </circle>
      ))}
      <EdgeLabelRenderer>
        <div className="nodrag nopan absolute rounded border border-line bg-panel/90 px-1 text-[9.5px] mono text-muted" style={{ transform: `translate(-50%,-50%) translate(${lx}px,${ly}px)` }}>
          {d.rps.toFixed(1)}/s · <span style={{ color: d.errPct > 5 ? 'var(--color-bad)' : undefined }}>{d.errPct.toFixed(0)}%</span> · {fmtMs(d.p95)}
        </div>
      </EdgeLabelRenderer>
    </>
  );
}

const nodeTypes = { svc: ServiceNode };
const edgeTypes = { traffic: TrafficEdge };

export const DEFAULT_LAYOUT: Record<string, { x: number; y: number }> = {
  user: { x: 300, y: 0 },
  'api-gateway': { x: 300, y: 110 },
  'auth-service': { x: 60, y: 230 },
  'order-service': { x: 420, y: 230 },
  'payment-service': { x: 170, y: 370 },
  'inventory-service': { x: 420, y: 370 },
  'orders-db': { x: 660, y: 370 },
  cache: { x: 780, y: 230 },
  'payment-processor': { x: 170, y: 500 },
  kafka: { x: 920, y: 370 },
  'notification-service': { x: 920, y: 500 },
};

/** Build service-map nodes/edges from an averaged set of DashPoints (engine output). */
export function mapFromPoints(points: DashPoint[], opts: { down?: string[]; layout?: Record<string, { x: number; y: number }>; include?: string[] } = {}) {
  const layout = opts.layout ?? DEFAULT_LAYOUT;
  const n = Math.max(1, points.length);
  const edges = new Map<string, { rps: number; errPct: number; p95: number; c: number }>();
  const svc = new Map<string, { rps: number; errPct: number; p95: number; c: number }>();
  for (const p of points) {
    for (const [k, v] of Object.entries(p.edges)) {
      const e = edges.get(k) ?? { rps: 0, errPct: 0, p95: 0, c: 0 };
      e.rps += v.rps / n;
      e.errPct += v.errPct;
      e.p95 = Math.max(e.p95, v.p95);
      e.c++;
      edges.set(k, e);
    }
    for (const [k, v] of Object.entries(p.svc)) {
      if (!v) continue;
      const e = svc.get(k) ?? { rps: 0, errPct: 0, p95: 0, c: 0 };
      e.rps += v.rps / n;
      e.errPct += v.errPct;
      e.p95 = Math.max(e.p95, v.p95);
      e.c++;
      svc.set(k, e);
    }
  }
  const ids = new Set<string>(opts.include ?? []);
  edges.forEach((_, k) => k.split('>').forEach((x) => ids.add(x)));
  const nodes: Node<MapNodeData>[] = [...ids].map((id) => {
    const info = SERVICE_INFO[id as ServiceId];
    const s = svc.get(id);
    // virtual nodes (DB, cache, external processor, queue) take their stats from the incoming edge
    const inEdge = [...edges.entries()].find(([k]) => k.endsWith(`>${id}`))?.[1];
    const stats = s ? { rps: s.rps, errPct: s.errPct / s.c, p95: s.p95 } : inEdge ? { rps: inEdge.rps, errPct: inEdge.errPct / inEdge.c, p95: inEdge.p95 } : undefined;
    const down = opts.down?.includes(id);
    const state: MapNodeData['state'] = down ? 'down' : !stats ? 'unknown' : stats.errPct > 5 ? 'bad' : stats.errPct > 1 || stats.p95 > 1000 ? 'warn' : 'ok';
    return {
      id,
      type: 'svc',
      position: layout[id] ?? { x: 0, y: 0 },
      data: { id, label: id === 'user' ? 'Customers' : (info?.label ?? id), color: info?.color ?? '#94a3b8', ...(stats ?? {}), state, sub: id === 'user' ? 'web shop & mobile app' : info?.tech },
      draggable: true,
    };
  });
  const es: Edge<MapEdgeData>[] = [...edges.entries()].map(([k, v]) => {
    const [a, b] = k.split('>');
    return { id: k, source: a, target: b, type: 'traffic', data: { rps: v.rps, errPct: v.errPct / v.c, p95: v.p95, speed: 1 } };
  });
  return { nodes, edges: es };
}

export function ServiceMap({ points, height = 520, down, include }: { points: DashPoint[]; height?: number; down?: string[]; include?: string[] }) {
  const { nodes, edges } = useMemo(() => mapFromPoints(points, { down, include }), [points, down, include]);
  return (
    <div className="card overflow-hidden" style={{ height }}>
      <ReactFlow nodes={nodes} edges={edges} nodeTypes={nodeTypes} edgeTypes={edgeTypes} fitView fitViewOptions={{ padding: 0.15 }} proOptions={{ hideAttribution: true }} nodesConnectable={false} minZoom={0.3}>
        <Background gap={18} color="var(--color-line)" />
        <Controls showInteractive={false} />
      </ReactFlow>
    </div>
  );
}
