import type { ReactNode } from 'react';
import { Area, AreaChart, CartesianGrid, Line, LineChart, ReferenceArea, ReferenceLine, ResponsiveContainer, Tooltip, XAxis, YAxis } from 'recharts';
import { axisTick, chartTooltip } from '../chartStyles';
import { fmtTime } from '../../sim/traceUtils';

export interface SeriesDef {
  key: string;
  label: string;
  color: string;
}

/** y-axis label: small fractional values keep 2 significant digits, so ticks like 0.02 / 0.04 stay distinct */
function axisNum(v: number, digits: number) {
  const a = Math.abs(v);
  if (a >= 1000) return `${(v / 1000).toFixed(1)}k`;
  if (a === 0) return '0';
  if (a >= 10 || (!digits && Number.isInteger(v))) return v.toFixed(0);
  if (a >= 1) return v.toFixed(digits ? 1 : 0);
  return String(Number(v.toPrecision(2)));
}

export function TimeChart({
  data,
  series,
  height = 180,
  unit = '',
  threshold,
  thresholdLabel,
  area = false,
  domain,
  title,
  right,
  stacked = false,
  marker,
  band,
  onPointClick,
  digits = 1,
}: {
  data: Record<string, number>[];
  series: SeriesDef[];
  height?: number;
  unit?: string;
  threshold?: number;
  thresholdLabel?: string;
  area?: boolean;
  domain?: [number | 'auto', number | 'auto'];
  title?: ReactNode;
  right?: ReactNode;
  stacked?: boolean;
  marker?: number; // vertical line at t
  band?: [number, number]; // shaded time range
  onPointClick?: (t: number) => void;
  digits?: number;
}) {
  const fmt = (v: number) => `${Number(v).toFixed(digits)}${unit}`;
  const common = {
    data,
    margin: { top: 6, right: 8, bottom: 0, left: -8 },
    onClick: onPointClick ? (e: { activeLabel?: string | number }) => e?.activeLabel !== undefined && onPointClick(Number(e.activeLabel)) : undefined,
  };
  const children = (
    <>
      <CartesianGrid stroke="var(--color-line)" strokeDasharray="3 3" vertical={false} />
      <XAxis dataKey="t" tick={axisTick} tickFormatter={(t) => fmtTime(Number(t), false)} minTickGap={40} type="number" domain={['dataMin', 'dataMax']} scale="time" />
      <YAxis tick={axisTick} width={52} tickFormatter={(v) => `${axisNum(Number(v), digits)}${unit}`} domain={domain ?? [0, 'auto']} />
      <Tooltip contentStyle={chartTooltip} labelFormatter={(t) => fmtTime(Number(t), false)} formatter={(v, n) => [fmt(Number(v)), n]} />
      {band && <ReferenceArea x1={band[0]} x2={band[1]} fill="var(--color-bad)" fillOpacity={0.08} />}
      {/* the threshold's label lives in the legend row, so it can never collide with axis ticks or lines */}
      {threshold !== undefined && <ReferenceLine y={threshold} stroke="var(--color-bad)" strokeDasharray="4 3" />}
      {marker !== undefined && <ReferenceLine x={marker} stroke="var(--color-warn)" strokeWidth={1.5} />}
    </>
  );
  return (
    <div className="card p-3">
      {(title || right || threshold !== undefined) && (
        <div className="mb-1 flex flex-wrap items-start justify-between gap-x-3 gap-y-1">
          <div className="min-w-0 text-[12.5px] font-semibold">{title}</div>
          {/* legend wraps instead of spilling into neighbouring panels; long series names are truncated (full name on hover) */}
          <div className="flex min-w-0 flex-wrap items-center justify-end gap-x-2.5 gap-y-0.5">
            {series.length > 1 &&
              series.map((s) => (
                <span key={s.key} className="flex min-w-0 max-w-[220px] items-center gap-1 text-[10.5px] text-muted" title={s.label}>
                  <span className="h-2 w-2 shrink-0 rounded-full" style={{ background: s.color }} />
                  <span className="truncate">{s.label}</span>
                </span>
              ))}
            {threshold !== undefined && (
              <span className="flex items-center gap-1 text-[10.5px] text-bad">
                <svg width="14" height="4" aria-hidden><line x1="0" y1="2" x2="14" y2="2" stroke="currentColor" strokeWidth="1.5" strokeDasharray="3 2" /></svg>
                {thresholdLabel ?? `threshold ${threshold}${unit}`}
              </span>
            )}
            {right}
          </div>
        </div>
      )}
      <div style={{ height }}>
        <ResponsiveContainer width="100%" height="100%">
          {area ? (
            <AreaChart {...common}>
              {children}
              {series.map((s) => (
                <Area key={s.key} dataKey={s.key} name={s.label} stroke={s.color} fill={s.color} fillOpacity={0.18} strokeWidth={1.6} isAnimationActive={false} dot={false} stackId={stacked ? 'a' : undefined} type="monotone" />
              ))}
            </AreaChart>
          ) : (
            <LineChart {...common}>
              {children}
              {series.map((s) => (
                <Line key={s.key} dataKey={s.key} name={s.label} stroke={s.color} strokeWidth={1.7} isAnimationActive={false} dot={false} type="monotone" connectNulls />
              ))}
            </LineChart>
          )}
        </ResponsiveContainer>
      </div>
    </div>
  );
}

export const PALETTE = ['#22d3ee', '#a78bfa', '#f472b6', '#2fbf71', '#f5b83d', '#fb7185', '#38bdf8', '#2dd4bf', '#e879f9', '#94a3b8'];

export function StatTile({ label, value, unit, tone, sub, spark }: { label: string; value: string | number; unit?: string; tone?: 'ok' | 'warn' | 'bad'; sub?: ReactNode; spark?: number[] }) {
  const color = tone === 'bad' ? 'var(--color-bad)' : tone === 'warn' ? 'var(--color-warn)' : tone === 'ok' ? 'var(--color-ok)' : 'var(--color-ink)';
  const max = spark ? Math.max(1e-9, ...spark) : 1;
  return (
    <div className="card relative overflow-hidden p-3">
      <div className="label">{label}</div>
      <div className="mt-1 text-[22px] font-bold leading-none" style={{ color }}>
        {value}
        {unit && <span className="ml-0.5 text-[12px] font-medium text-muted">{unit}</span>}
      </div>
      {sub && <div className="mt-1 text-[11px] text-muted">{sub}</div>}
      {spark && spark.length > 1 && (
        <svg className="absolute bottom-0 left-0 h-8 w-full opacity-40" viewBox={`0 0 ${spark.length - 1} 10`} preserveAspectRatio="none" aria-hidden>
          <polyline fill="none" stroke={color} strokeWidth={0.6} vectorEffect="non-scaling-stroke" points={spark.map((v, i) => `${i},${10 - (v / max) * 9}`).join(' ')} />
        </svg>
      )}
    </div>
  );
}
