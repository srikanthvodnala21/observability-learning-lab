import { useMemo } from 'react';
import { useEngine } from '../sim/useEngine';
import { DEFAULT_CONFIG } from '../sim/engine';
import { StatTile } from '../components/metrics/TimeChart';
import { TraceWaterfall } from '../components/trace/TraceWaterfall';
import { fmtMs } from '../sim/traceUtils';

const CFG = { ...DEFAULT_CONFIG, rps: 12 };

/** A small live view on the dashboard – metrics, latest trace and logs from one engine */
export function LiveHero() {
  const { engine, version } = useEngine(CFG, { seed: 11, warmupSec: 15, maxTraces: 60, maxLogs: 300 });
  const pts = engine.points.slice(-30);
  const last = pts[pts.length - 1];
  const trace = useMemo(() => engine.traceList().slice(-3)[0], [version]); // eslint-disable-line react-hooks/exhaustive-deps
  const logs = engine.logs.slice(-4);
  return (
    <div className="card min-w-0 overflow-hidden p-4 space-y-3">
      <div className="flex items-center justify-between">
        <div className="text-[13px] font-semibold">Live simulated environment</div>
        <span className="flex items-center gap-1.5 text-[11px] text-ok">
          <span className="h-1.5 w-1.5 rounded-full bg-ok animate-pulse" /> streaming
        </span>
      </div>
      <div className="grid grid-cols-3 gap-2 [&>*]:min-w-0">
        <StatTile label="Requests/s" value={(last?.rps ?? 0).toFixed(1)} spark={pts.map((p) => p.rps)} />
        <StatTile label="p95 latency" value={fmtMs(last?.p95 ?? 0)} spark={pts.map((p) => p.p95)} />
        <StatTile label="Error rate" value={(last?.errorPct ?? 0).toFixed(1)} unit="%" tone={(last?.errorPct ?? 0) > 2 ? 'bad' : 'ok'} spark={pts.map((p) => p.errorPct)} />
      </div>
      {/* fixed-height box: traces with different span counts must not change the panel height */}
      <div className="h-[200px] min-w-0 overflow-hidden">
        {trace && <TraceWaterfall trace={trace} details={false} toolbar={false} maxHeight={155} defaultSlowest={false} />}
      </div>
      <div className="terminal h-[78px] min-w-0 overflow-hidden rounded-lg p-2 text-[10.5px] leading-relaxed">
        {logs.map((l) => (
          <div key={l.id} className="truncate">
            <span className="text-slate-500">{new Date(l.ts).toISOString().slice(11, 23)}</span> <span style={{ color: l.level === 'ERROR' ? '#f0524d' : l.level === 'WARN' ? '#f5b83d' : '#38bdf8' }}>{l.level.padEnd(5)}</span> <span className="text-slate-400">{l.service}</span> {l.message}
          </div>
        ))}
      </div>
    </div>
  );
}
