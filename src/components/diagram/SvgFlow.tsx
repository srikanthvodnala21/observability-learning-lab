/**
 * Small, deterministic SVG flow renderer used by the step-by-step animations.
 * Nothing here moves on its own: packet positions come from the timeline
 * (step + progress) so every frame corresponds to a real step of the process.
 */
export interface FNode {
  id: string;
  x: number;
  y: number;
  w?: number;
  h?: number;
  label: string;
  sub?: string;
  color: string;
  state?: 'idle' | 'active' | 'done' | 'error' | 'dim' | 'warn';
  badge?: string;
  badgeColor?: string;
  /** 'top' for container nodes that hold other nodes inside them: the label sits in a header row instead of the centre */
  labelPos?: 'center' | 'top';
}
export interface FEdge {
  from: string;
  to: string;
  label?: string;
  dashed?: boolean;
  color?: string;
  bend?: number; // curve offset
  active?: boolean;
}
export interface FPacket {
  from: string;
  to: string;
  p: number;
  label?: string;
  color?: string;
  sub?: string;
  shape?: 'dot' | 'card';
  bend?: number;
}

function anchor(a: FNode, b: FNode) {
  const w = (a.w ?? 150) / 2;
  const h = (a.h ?? 52) / 2;
  const dx = b.x - a.x;
  const dy = b.y - a.y;
  if (dx === 0 && dy === 0) return { x: a.x, y: a.y };
  const sx = Math.abs(dx) / w;
  const sy = Math.abs(dy) / h;
  const s = Math.max(sx, sy);
  return { x: a.x + dx / s, y: a.y + dy / s };
}

function curve(a: { x: number; y: number }, b: { x: number; y: number }, bend = 0) {
  const mx = (a.x + b.x) / 2;
  const my = (a.y + b.y) / 2;
  const dx = b.x - a.x;
  const dy = b.y - a.y;
  const len = Math.hypot(dx, dy) || 1;
  const cx = mx + (-dy / len) * bend;
  const cy = my + (dx / len) * bend;
  return { cx, cy, d: `M${a.x},${a.y} Q${cx},${cy} ${b.x},${b.y}` };
}

function at(a: { x: number; y: number }, c: { cx: number; cy: number }, b: { x: number; y: number }, t: number) {
  const u = 1 - t;
  return { x: u * u * a.x + 2 * u * t * c.cx + t * t * b.x, y: u * u * a.y + 2 * u * t * c.cy + t * t * b.y };
}

const STATE: Record<NonNullable<FNode['state']>, { stroke: string; fillOp: number; op: number }> = {
  idle: { stroke: 'var(--color-line)', fillOp: 0.06, op: 1 },
  active: { stroke: 'var(--color-accent)', fillOp: 0.18, op: 1 },
  done: { stroke: 'var(--color-ok)', fillOp: 0.12, op: 1 },
  error: { stroke: 'var(--color-bad)', fillOp: 0.2, op: 1 },
  warn: { stroke: 'var(--color-warn)', fillOp: 0.18, op: 1 },
  dim: { stroke: 'var(--color-line)', fillOp: 0.03, op: 0.4 },
};

export function SvgFlow({ nodes, edges, packets = [], width = 900, height = 420, className }: { nodes: FNode[]; edges: FEdge[]; packets?: FPacket[]; width?: number; height?: number; className?: string }) {
  const byId = Object.fromEntries(nodes.map((n) => [n.id, n]));
  return (
    <svg viewBox={`0 0 ${width} ${height}`} className={`w-full h-auto max-h-[620px] ${className ?? ""}`} role="img">
      <defs>
        <marker id="arrow" viewBox="0 0 10 10" refX="9" refY="5" markerWidth="7" markerHeight="7" orient="auto-start-reverse">
          <path d="M0,0 L10,5 L0,10 z" fill="var(--color-faint)" />
        </marker>
        <marker id="arrow-a" viewBox="0 0 10 10" refX="9" refY="5" markerWidth="7" markerHeight="7" orient="auto-start-reverse">
          <path d="M0,0 L10,5 L0,10 z" fill="var(--color-accent)" />
        </marker>
      </defs>
      {edges.map((e, i) => {
        const a = byId[e.from];
        const b = byId[e.to];
        if (!a || !b) return null;
        const p1 = anchor(a, b);
        const p2 = anchor(b, a);
        const c = curve(p1, p2, e.bend);
        return (
          <g key={i}>
            <path d={c.d} fill="none" stroke={e.color ?? (e.active ? 'var(--color-accent)' : 'var(--color-faint)')} strokeWidth={e.active ? 2 : 1.3} strokeDasharray={e.dashed ? '5 4' : undefined} markerEnd={`url(#${e.active ? 'arrow-a' : 'arrow'})`} opacity={0.85} />
            {e.label && (
              <text x={c.cx} y={c.cy - 6} textAnchor="middle" fontSize={10.5} fill="var(--color-muted)" className="mono">
                {e.label}
              </text>
            )}
          </g>
        );
      })}
      {nodes.map((n) => {
        const w = n.w ?? 150;
        const h = n.h ?? 52;
        const st = STATE[n.state ?? 'idle'];
        return (
          <g key={n.id} data-node={n.id} opacity={st.op} style={{ transition: "opacity .3s", cursor: "default" }}>
            {n.state === 'active' && <rect x={n.x - w / 2 - 4} y={n.y - h / 2 - 4} width={w + 8} height={h + 8} rx={14} fill="none" stroke="var(--color-accent)" strokeOpacity={0.35} className="pulse-ring" />}
            <rect x={n.x - w / 2} y={n.y - h / 2} width={w} height={h} rx={10} fill={n.color} fillOpacity={st.fillOp} stroke={st.stroke} strokeWidth={n.state && n.state !== 'idle' && n.state !== 'dim' ? 2 : 1.2} style={{ transition: 'stroke .3s, fill-opacity .3s' }} />
            <rect x={n.x - w / 2} y={n.y - h / 2} width={4} height={h} rx={2} fill={n.color} />
            <text x={n.x} y={n.labelPos === 'top' ? n.y - h / 2 + 18 : n.sub ? n.y - 3 : n.y + 4} textAnchor="middle" fontSize={12.5} fontWeight={600} fill="var(--color-ink)">
              {n.label}
            </text>
            {n.sub && (
              <text x={n.x} y={n.labelPos === 'top' ? n.y - h / 2 + 32 : n.y + 13} textAnchor="middle" fontSize={10} fill="var(--color-muted)" className="mono">
                {n.sub}
              </text>
            )}
            {n.badge && (
              <g>
                <rect x={n.x + w / 2 - 12 - n.badge.length * 5.6} y={n.y - h / 2 - 10} width={n.badge.length * 5.6 + 14} height={17} rx={8} fill={n.badgeColor ?? 'var(--color-violet)'} />
                <text x={n.x + w / 2 - 5 - (n.badge.length * 5.6) / 2} y={n.y - h / 2 + 2} textAnchor="middle" fontSize={9.5} fill="#0b0f16" fontWeight={700} className="mono">
                  {n.badge}
                </text>
              </g>
            )}
          </g>
        );
      })}
      {packets.map((pk, i) => {
        const a = byId[pk.from];
        const b = byId[pk.to];
        if (!a || !b) return null;
        const p1 = anchor(a, b);
        const p2 = anchor(b, a);
        const c = curve(p1, p2, pk.bend);
        const pos = at(p1, c, p2, Math.max(0, Math.min(1, pk.p)));
        const color = pk.color ?? 'var(--color-accent)';
        if (pk.shape === 'card' && pk.label) {
          const w = Math.max(60, pk.label.length * 6.4 + 14);
          const hh = pk.sub ? 30 : 18;
          return (
            <g key={i} data-kind="packet" transform={`translate(${pos.x},${pos.y})`}>
              <rect x={-w / 2} y={-hh / 2} width={w} height={hh} rx={5} fill="var(--color-panel)" stroke={color} strokeWidth={1.4} />
              <text y={pk.sub ? -2 : 4} textAnchor="middle" fontSize={10.5} fill={color} fontWeight={600} className="mono">
                {pk.label}
              </text>
              {pk.sub && (
                <text y={10} textAnchor="middle" fontSize={9} fill="var(--color-muted)" className="mono">
                  {pk.sub}
                </text>
              )}
            </g>
          );
        }
        return (
          <g key={i} data-kind="packet">
            <circle cx={pos.x} cy={pos.y} r={7} fill={color} opacity={0.25} />
            <circle cx={pos.x} cy={pos.y} r={4.5} fill={color} />
            {pk.label && (
              <text x={pos.x + 9} y={pos.y - 8} fontSize={10} fill={color} className="mono">
                {pk.label}
              </text>
            )}
          </g>
        );
      })}
    </svg>
  );
}
