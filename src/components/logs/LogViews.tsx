import { useEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import { Bar, BarChart, ResponsiveContainer, Tooltip, XAxis, YAxis } from 'recharts';
import { ChevronDown, ChevronRight, CircleAlert, Pause, Play, Search, Trash2 } from 'lucide-react';
import { LEVEL_COLOR, LOG_LEVELS, type LogLevel, type LogRecord } from '../../sim/types';
import { andClauses, describe, matches, parseLogQuery, toDsl, LogQueryError, type LNode } from '../../sim/logquery';
import { fmtTime, serviceColor } from '../../sim/traceUtils';
import { CodeBlock } from '../ui';
import { axisTick, chartTooltip } from '../chartStyles';

export function LevelTag({ level }: { level: LogLevel }) {
  return (
    <span className="inline-block w-[42px] shrink-0 font-semibold" style={{ color: LEVEL_COLOR[level] }}>
      {level}
    </span>
  );
}

export function logToJson(l: LogRecord) {
  const o: Record<string, unknown> = {
    timestamp: new Date(l.ts).toISOString(),
    level: l.level,
    service: l.service,
    host: l.host,
    env: l.env,
    logger: l.logger,
    message: l.message,
  };
  if (l.traceId) o.trace_id = l.traceId;
  if (l.spanId) o.span_id = l.spanId;
  if (l.requestId) o.request_id = l.requestId;
  Object.entries(l.attributes).forEach(([k, v]) => (o[k] = v));
  return o;
}

/** Live terminal: shows the latest log lines, pause/resume and filters */
export function LogTerminal({
  logs,
  height = 320,
  onTrace,
  title = 'stdout — simulated application logs',
  format: fmt0 = 'text',
  extraControls,
}: {
  logs: LogRecord[];
  height?: number;
  onTrace?: (traceId: string) => void;
  title?: string;
  format?: 'text' | 'json';
  extraControls?: ReactNode;
}) {
  const [paused, setPaused] = useState(false);
  const [frozen, setFrozen] = useState<LogRecord[]>([]);
  const [minLevel, setMinLevel] = useState<LogLevel>('TRACE');
  const [svc, setSvc] = useState('all');
  const [text, setText] = useState('');
  const [format, setFormat] = useState(fmt0);
  const [clearedAt, setClearedAt] = useState(0);
  const ref = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (paused) setFrozen(logs);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [paused]);
  const src = paused ? frozen : logs;
  const services = useMemo(() => [...new Set(logs.map((l) => l.service))].sort(), [logs]);
  const shown = useMemo(() => {
    const min = LOG_LEVELS.indexOf(minLevel);
    return src.filter((l) => l.id > clearedAt && LOG_LEVELS.indexOf(l.level) >= min && (svc === 'all' || l.service === svc) && (!text || l.message.toLowerCase().includes(text.toLowerCase()))).slice(-250);
  }, [src, minLevel, svc, text, clearedAt]);
  useEffect(() => {
    if (!paused && ref.current) ref.current.scrollTop = ref.current.scrollHeight;
  }, [shown, paused]);
  return (
    <div className="overflow-hidden rounded-xl border border-line">
      <div className="flex flex-wrap items-center gap-2 border-b border-white/10 bg-[#0b1018] px-3 py-2 text-[11px] text-slate-400">
        <span className="flex gap-1">
          <span className="h-2.5 w-2.5 rounded-full bg-red-400/80" />
          <span className="h-2.5 w-2.5 rounded-full bg-amber-400/80" />
          <span className="h-2.5 w-2.5 rounded-full bg-emerald-400/80" />
        </span>
        <span className="mono">{title}</span>
        <div className="ml-auto flex flex-wrap items-center gap-1.5">
          {extraControls}
          <button className={`btn btn-sm ${paused ? 'btn-active' : ''}`} onClick={() => setPaused(!paused)}>
            {paused ? <Play size={12} /> : <Pause size={12} />} {paused ? 'Resume' : 'Pause'}
          </button>
          <button className="btn btn-sm" onClick={() => setClearedAt(logs[logs.length - 1]?.id ?? 0)} title="Clear screen">
            <Trash2 size={12} />
          </button>
          <select className="select !py-0.5 !text-[11px]" value={minLevel} onChange={(e) => setMinLevel(e.target.value as LogLevel)} aria-label="Minimum level">
            {LOG_LEVELS.map((l) => (
              <option key={l} value={l}>
                ≥ {l}
              </option>
            ))}
          </select>
          <select className="select !py-0.5 !text-[11px]" value={svc} onChange={(e) => setSvc(e.target.value)} aria-label="Service">
            <option value="all">all services</option>
            {services.map((s) => (
              <option key={s}>{s}</option>
            ))}
          </select>
          <input className="input !py-0.5 !text-[11px] w-24" placeholder="grep…" value={text} onChange={(e) => setText(e.target.value)} />
          <select className="select !py-0.5 !text-[11px]" value={format} onChange={(e) => setFormat(e.target.value as 'text' | 'json')} aria-label="Format">
            <option value="text">text</option>
            <option value="json">json</option>
          </select>
        </div>
      </div>
      <div ref={ref} className="terminal overflow-y-auto px-3 py-2 text-[11.5px] leading-[1.6]" style={{ height }}>
        {shown.length === 0 && <div className="text-slate-500">waiting for log events…</div>}
        {shown.map((l) =>
          format === 'json' ? (
            <div key={l.id} className="whitespace-pre-wrap break-all" style={{ color: LEVEL_COLOR[l.level] === LEVEL_COLOR.INFO ? '#cbd5e1' : LEVEL_COLOR[l.level] }}>
              {JSON.stringify(logToJson(l))}
            </div>
          ) : (
            <div key={l.id} className="flex gap-2 whitespace-nowrap">
              <span className="text-slate-500">{fmtTime(l.ts)}</span>
              <LevelTag level={l.level} />
              <span className="w-[104px] shrink-0 truncate" style={{ color: serviceColor(l.service) }}>
                {l.service}
              </span>
              <span className="text-slate-200 truncate">{l.message}</span>
              {l.traceId && (
                <button className="ml-auto shrink-0 text-slate-500 hover:text-cyan-300" onClick={() => onTrace?.(l.traceId!)} title="trace_id">
                  trace={l.traceId.slice(0, 8)}
                </button>
              )}
            </div>
          ),
        )}
        {!paused && <span className="caret text-cyan-300">▋</span>}
      </div>
    </div>
  );
}

const EXAMPLES: { q: string; label: string }[] = [
  { label: 'All ERROR logs', q: 'level:ERROR' },
  { label: 'From payment-service', q: 'service:payment-service' },
  { label: 'Containing timeout', q: 'timeout' },
  { label: 'Errors or warnings, not gateway', q: '(level:ERROR or level:WARN) and not service:api-gateway' },
  { label: 'Phrase search', q: '"pool exhausted"' },
  { label: 'Wildcard host', q: 'host:order-service-*' },
  { label: 'Numeric range', q: 'duration_ms >= 2000' },
  { label: 'Retry attempts', q: 'attempt >= 2' },
];

/** Kibana-style log explorer driven by the KQL-subset parser */
export function LogExplorer({
  logs,
  initialQuery = '',
  onTrace,
  height = 420,
  showInternals = true,
  examples = EXAMPLES,
  timeRange,
}: {
  logs: LogRecord[];
  initialQuery?: string;
  onTrace?: (traceId: string) => void;
  height?: number;
  showInternals?: boolean;
  examples?: { q: string; label: string }[];
  timeRange?: [number, number];
}) {
  const [input, setInput] = useState(initialQuery);
  const [query, setQuery] = useState(initialQuery);
  const [open, setOpen] = useState<number | null>(null);
  const [range, setRange] = useState<number>(0); // minutes, 0 = all
  const [groupBy, setGroupBy] = useState<'none' | 'service' | 'message'>('none');
  const [view, setView] = useState<'results' | 'dsl' | 'how'>('results');
  useEffect(() => {
    setInput(initialQuery);
    setQuery(initialQuery);
  }, [initialQuery]);

  let ast: LNode | null = null;
  let error: string | null = null;
  try {
    ast = parseLogQuery(query);
  } catch (e) {
    error = e instanceof LogQueryError ? e.message : String(e);
  }
  const maxTs = timeRange?.[1] ?? Math.max(0, ...logs.map((l) => l.ts));
  const minTs = range ? maxTs - range * 60000 : (timeRange?.[0] ?? -Infinity);
  const inRange = useMemo(() => logs.filter((l) => l.ts >= minTs && l.ts <= maxTs), [logs, minTs, maxTs]);
  const hits = useMemo(() => (error ? [] : ast ? inRange.filter((l) => matches(l, ast!)) : inRange), [inRange, query, error]); // eslint-disable-line react-hooks/exhaustive-deps

  // histogram
  const hist = useMemo(() => {
    if (!hits.length) return [];
    const lo = Math.min(...hits.map((h) => h.ts));
    const hi = Math.max(...hits.map((h) => h.ts));
    const n = 40;
    const w = Math.max(1000, (hi - lo) / n);
    const buckets: Record<string, number | string>[] = [];
    for (let i = 0; i < n; i++) buckets.push({ t: fmtTime(lo + i * w, false), ...Object.fromEntries(LOG_LEVELS.map((l) => [l, 0])) });
    for (const h of hits) {
      const i = Math.min(n - 1, Math.floor((h.ts - lo) / w));
      (buckets[i][h.level] as number)++;
    }
    return buckets;
  }, [hits]);

  const top = (f: (l: LogRecord) => string) => {
    const m = new Map<string, number>();
    hits.forEach((h) => m.set(f(h), (m.get(f(h)) ?? 0) + 1));
    return [...m.entries()].sort((a, b) => b[1] - a[1]);
  };
  const groups = groupBy === 'service' ? top((l) => l.service) : groupBy === 'message' ? top((l) => l.message.replace(/\d+/g, 'N').replace(/(g|p|req)-[a-z0-9]+/gi, '$1-*')) : [];
  const clauses = andClauses(ast);

  return (
    <div className="card overflow-hidden">
      <div className="border-b border-line p-3 space-y-2">
        <form
          className="flex gap-2"
          onSubmit={(e) => {
            e.preventDefault();
            setQuery(input);
          }}
        >
          <label className="flex flex-1 items-center gap-2 rounded-lg border border-line bg-panel2 px-2.5">
            <Search size={14} className="text-muted" />
            <input value={input} onChange={(e) => setInput(e.target.value)} placeholder='KQL e.g. level:ERROR and service:payment-service' className="h-9 flex-1 bg-transparent text-[13px] mono outline-none" spellCheck={false} />
          </label>
          <select className="select" value={range} onChange={(e) => setRange(Number(e.target.value))} aria-label="Time range">
            <option value={0}>All time</option>
            <option value={1}>Last 1 min</option>
            <option value={5}>Last 5 min</option>
            <option value={15}>Last 15 min</option>
          </select>
          <button className="btn btn-primary" type="submit">
            Search
          </button>
        </form>
        <div className="flex flex-wrap gap-1">
          {examples.map((ex) => (
            <button
              key={ex.q}
              className="rounded-full border border-line px-2 py-0.5 text-[11px] text-muted hover:text-ink hover:border-faint"
              onClick={() => {
                setInput(ex.q);
                setQuery(ex.q);
              }}
              title={ex.q}
            >
              {ex.label}
            </button>
          ))}
        </div>
        {error ? (
          <div className="flex items-center gap-1.5 text-[12px] text-bad">
            <CircleAlert size={13} /> {error}
          </div>
        ) : (
          <div className="text-[12px] text-muted">
            <span className="text-ink font-semibold">{hits.length.toLocaleString()}</span> hits of {inRange.length.toLocaleString()} · {describe(ast)}
          </div>
        )}
      </div>
      <div className="grid lg:grid-cols-[190px_1fr]">
        <div className="hidden lg:block border-r border-line p-3 text-[12px] space-y-3">
          {(['level', 'service'] as const).map((f) => (
            <div key={f}>
              <div className="label mb-1">{f}</div>
              {top((l) => l[f]).slice(0, 7).map(([v, c]) => (
                <button
                  key={v}
                  className="flex w-full items-center gap-1 rounded px-1 py-0.5 text-left hover:bg-panel2"
                  onClick={() => {
                    const q2 = query.trim() ? `${query.trim()} and ${f}:${v}` : `${f}:${v}`;
                    setInput(q2);
                    setQuery(q2);
                  }}
                  title={`filter ${f}:${v}`}
                >
                  <span className="truncate" style={{ color: f === 'level' ? LEVEL_COLOR[v as LogLevel] : serviceColor(v) }}>
                    {v}
                  </span>
                  <span className="ml-auto mono text-faint">{c}</span>
                </button>
              ))}
            </div>
          ))}
          <div>
            <div className="label mb-1">Group by</div>
            <select className="select w-full" value={groupBy} onChange={(e) => setGroupBy(e.target.value as typeof groupBy)}>
              <option value="none">none</option>
              <option value="service">service</option>
              <option value="message">message pattern</option>
            </select>
          </div>
        </div>
        <div className="min-w-0">
          <div className="h-24 border-b border-line px-2 pt-2">
            <ResponsiveContainer width="100%" height="100%">
              <BarChart data={hist} margin={{ top: 0, right: 4, bottom: 0, left: -24 }}>
                <XAxis dataKey="t" tick={axisTick} interval={9} />
                <YAxis tick={axisTick} allowDecimals={false} width={40} />
                <Tooltip contentStyle={chartTooltip} cursor={{ fill: 'rgba(148,163,184,0.1)' }} />
                {LOG_LEVELS.map((l) => (
                  <Bar key={l} dataKey={l} stackId="a" fill={LEVEL_COLOR[l]} isAnimationActive={false} />
                ))}
              </BarChart>
            </ResponsiveContainer>
          </div>
          {showInternals && (
            <div className="flex gap-1 border-b border-line px-3 py-1.5">
              {(['results', 'dsl', 'how'] as const).map((v) => (
                <button key={v} className={`btn btn-sm ${view === v ? 'btn-active' : ''}`} onClick={() => setView(v)}>
                  {v === 'results' ? 'Documents' : v === 'dsl' ? 'Elasticsearch Query DSL' : 'How filtering works'}
                </button>
              ))}
            </div>
          )}
          {view === 'dsl' && showInternals ? (
            <div className="p-3">
              <CodeBlock lang="json" title="POST logs-*/_search" code={JSON.stringify({ ...(toDsl(ast) as object), sort: [{ '@timestamp': 'desc' }], size: 100 }, null, 2)} />
              <p className="mt-2 text-[12px] text-muted">
                <b>filter</b> clauses (from <code>and</code>) are cached, unscored yes/no checks; <b>should</b> with minimum_should_match=1 is an OR; <b>must_not</b> excludes. <b>term</b> is an exact match on a keyword field; <b>match</b> analyses the text the same way the
                message field was analysed at index time.
              </p>
            </div>
          ) : view === 'how' && showInternals ? (
            <div className="p-3 text-[12.5px] space-y-2">
              <p className="text-muted">
                Each top-level <code>and</code> clause narrows the candidate set. A real engine looks each term up in the <b>inverted index</b> (term → matching document IDs) and intersects the lists, so it never scans every document.
              </p>
              <div className="space-y-1.5">
                {(() => {
                  let set = inRange;
                  const rows = [{ label: 'Documents in time range', n: set.length }];
                  for (const c of clauses) {
                    set = set.filter((l) => matches(l, c));
                    rows.push({ label: describe(c), n: set.length });
                  }
                  const max = Math.max(1, rows[0].n);
                  return rows.map((r, i) => (
                    <div key={i}>
                      <div className="flex justify-between">
                        <span>
                          {i > 0 && <span className="text-accent mono mr-1">∩</span>}
                          {r.label}
                        </span>
                        <span className="mono">{r.n.toLocaleString()}</span>
                      </div>
                      <div className="h-1.5 rounded bg-panel3">
                        <div className="h-1.5 rounded bg-accent transition-all" style={{ width: `${(r.n / max) * 100}%` }} />
                      </div>
                    </div>
                  ));
                })()}
              </div>
            </div>
          ) : groupBy !== 'none' ? (
            <div className="overflow-y-auto" style={{ maxHeight: height }}>
              <table className="lab-table">
                <thead>
                  <tr>
                    <th>{groupBy === 'service' ? 'Service' : 'Message pattern (numbers & IDs normalised)'}</th>
                    <th className="w-20">Count</th>
                  </tr>
                </thead>
                <tbody>
                  {groups.slice(0, 40).map(([k, c]) => (
                    <tr key={k}>
                      <td className="text-[12px] mono">{k}</td>
                      <td className="mono">{c}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          ) : (
            <div className="overflow-y-auto" style={{ maxHeight: height }}>
              {hits
                .slice(-300)
                .reverse()
                .map((l) => (
                  <div key={l.id} className="border-b border-line/60 text-[12px]">
                    <button className="flex w-full items-center gap-2 px-3 py-1.5 text-left hover:bg-panel2" onClick={() => setOpen(open === l.id ? null : l.id)}>
                      {open === l.id ? <ChevronDown size={12} /> : <ChevronRight size={12} />}
                      <span className="mono text-faint shrink-0">{fmtTime(l.ts)}</span>
                      <span className="mono">
                        <LevelTag level={l.level} />
                      </span>
                      <span className="w-28 shrink-0 truncate" style={{ color: serviceColor(l.service) }}>
                        {l.service}
                      </span>
                      <span className="truncate">{l.message}</span>
                    </button>
                    {open === l.id && (
                      <div className="px-3 pb-3">
                        <CodeBlock lang="json" code={JSON.stringify(logToJson(l), null, 2)} />
                        {l.traceId && onTrace && (
                          <button className="btn btn-sm mt-2" onClick={() => onTrace(l.traceId!)}>
                            View trace {l.traceId.slice(0, 12)}… →
                          </button>
                        )}
                      </div>
                    )}
                  </div>
                ))}
              {!hits.length && !error && <div className="p-6 text-center text-[13px] text-muted">No logs match.</div>}
            </div>
          )}
        </div>
      </div>
    </div>
  );
}
