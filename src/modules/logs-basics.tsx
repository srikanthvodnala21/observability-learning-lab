import { useEffect, useMemo, useRef, useState } from 'react';
import { LogIn, ShoppingCart, ShieldX, Database, Repeat } from 'lucide-react';
import { CodeBlock, ConceptGrid, Prose, SectionTitle, SimNote, Term, Callout, Toggle, Tabs } from '../components/ui';
import { SvgFlow, type FNode } from '../components/diagram/SvgFlow';
import { LogTerminal } from '../components/logs/LogViews';
import { useTimeline } from '../animation/useTimeline';
import { PlaybackControls } from '../animation/PlaybackControls';
import { LEVEL_COLOR, type LogLevel, type LogRecord } from '../sim/types';
import { Rng } from '../sim/rng';
import { BASE_TIME } from '../sim/engine';
import { useProgress } from '../store/progress';

/* ───────── what happens inside logger.info() ───────── */
const INTERNAL_STEPS = [
  { node: 'code', title: 'Your code calls the logger', text: 'log.info("Created order {} in {} ms", orderId, ms) – the call carries a level (INFO), a message template and arguments.' },
  { node: 'level', title: 'Level check', text: 'The logger compares INFO with its configured threshold. If the threshold were WARN, the call would return here – the message is never even formatted.' },
  { node: 'event', title: 'A log event is created', text: 'The framework captures timestamp, thread name, logger name, level, the formatted message and any MDC context (e.g. trace_id).' },
  { node: 'layout', title: 'Layout / encoder formats it', text: 'A pattern layout produces a text line, or a JSON encoder produces one JSON object per line.' },
  { node: 'appender', title: 'Appender writes it', text: 'Console appender → stdout. File appender → /var/log/app.log (with rotation). Async appenders put the event in a queue first.' },
  { node: 'out', title: 'Bytes land on stdout / disk', text: 'From here a log agent (Fluent Bit, Vector, OTel Collector) can pick it up and ship it to a central store – that is module 3.' },
];

function InternalsAnimation() {
  const tl = useTimeline(INTERNAL_STEPS.map(() => 2200));
  const order = INTERNAL_STEPS.map((s) => s.node);
  const nodes: FNode[] = [
    { id: 'code', x: 90, y: 70, label: 'Application code', sub: 'log.info(...)', color: '#22d3ee' },
    { id: 'level', x: 270, y: 70, label: 'Level filter', sub: 'INFO ≥ INFO ✓', color: '#a78bfa' },
    { id: 'event', x: 450, y: 70, label: 'LoggingEvent', sub: 'ts · thread · MDC', color: '#f472b6' },
    { id: 'layout', x: 630, y: 70, label: 'Layout / Encoder', sub: 'text or JSON', color: '#f5b83d' },
    { id: 'appender', x: 630, y: 190, label: 'Appender', sub: 'console · file · async', color: '#2fbf71' },
    { id: 'out', x: 360, y: 190, w: 260, label: 'stdout  /  /var/log/app.log', sub: 'bytes written', color: '#94a3b8' },
  ].map((n) => ({ ...n, state: order.indexOf(n.id) < tl.step ? 'done' : order.indexOf(n.id) === tl.step ? 'active' : 'idle' })) as FNode[];
  const edges = [
    { from: 'code', to: 'level' },
    { from: 'level', to: 'event' },
    { from: 'event', to: 'layout' },
    { from: 'layout', to: 'appender' },
    { from: 'appender', to: 'out' },
  ];
  const pk = tl.step > 0 ? [{ from: order[tl.step - 1], to: order[tl.step], p: Math.min(1, tl.t * 1.6), label: tl.step >= 3 ? '{"level":"INFO",…}' : 'event', color: '#22d3ee', shape: 'card' as const }] : [];
  const s = INTERNAL_STEPS[tl.step];
  return (
    <div className="card overflow-hidden">
      <div className="p-3">
        <SvgFlow nodes={nodes} edges={edges.map((e) => ({ ...e, active: order.indexOf(e.to) === tl.step }))} packets={pk} width={760} height={240} />
      </div>
      <div className="border-t border-line px-4 py-3">
        <div className="text-[13px] font-semibold">
          <span className="mono text-accent mr-2">
            {tl.step + 1}/{INTERNAL_STEPS.length}
          </span>
          {s.title}
        </div>
        <p className="text-[13px] text-muted mt-1">{s.text}</p>
      </div>
      <PlaybackControls tl={tl} total={INTERNAL_STEPS.length} />
    </div>
  );
}

/* ───────── animated application that writes logs ───────── */
type Action = 'login' | 'order' | 'badtoken' | 'slowdb';
const STAGES = [
  { id: 'recv', label: 'Request received' },
  { id: 'valid', label: 'Validation' },
  { id: 'dbq', label: 'Database query' },
  { id: 'dbr', label: 'Database response' },
  { id: 'resp', label: 'Application response' },
];

interface Run {
  action: Action;
  reqId: string;
  traceId: string;
  stage: number;
  failedAt?: number;
  t0: number;
}

function stageLogs(run: Run, stage: number, rng: Rng, ts: number): { level: LogLevel; msg: string }[] {
  const a = run.action;
  const path = a === 'login' ? 'POST /api/v1/login' : 'POST /api/v1/orders';
  switch (STAGES[stage].id) {
    case 'recv':
      return [
        { level: 'INFO', msg: `${path} received from 203.0.113.${rng.int(2, 250)} (request_id=${run.reqId})` },
        { level: 'TRACE', msg: `headers: user-agent=ShopApp/5.2 accept=application/json` },
      ];
    case 'valid':
      if (a === 'badtoken')
        return [
          { level: 'WARN', msg: 'JWT signature verification failed for token kid=2026-11 – rejecting request' },
          { level: 'INFO', msg: `${path} 401 Unauthorized in ${Math.round(ts - run.t0)} ms` },
        ];
      return [{ level: 'DEBUG', msg: a === 'login' ? 'Validating credentials payload (username present, password length OK)' : 'Token valid for customer c-40211, scopes=[orders:write]' }];
    case 'dbq':
      return [{ level: 'DEBUG', msg: a === 'login' ? 'SELECT id, password_hash FROM customers WHERE email = ?' : 'INSERT INTO orders (id, customer_id, sku, quantity, status) VALUES (?, ?, ?, ?, ?)' }];
    case 'dbr':
      if (a === 'slowdb')
        return [
          { level: 'WARN', msg: 'Slow query on orders: 2840 ms (threshold 1000 ms)' },
          { level: 'ERROR', msg: 'Query timeout after 3000 ms – java.sql.SQLTimeoutException: canceling statement due to statement timeout' },
        ];
      return [{ level: 'DEBUG', msg: `1 row ${a === 'login' ? 'returned' : 'inserted'} in ${rng.int(4, 18)} ms` }];
    case 'resp':
      if (a === 'slowdb') return [{ level: 'ERROR', msg: `${path} 500 Internal Server Error in ${Math.round(ts - run.t0)} ms` }];
      return [
        { level: 'INFO', msg: a === 'login' ? 'Customer c-40211 logged in' : 'Order ord-104233 created for customer c-40211' },
        { level: 'INFO', msg: `${path} ${a === 'order' ? '201 Created' : '200 OK'} in ${Math.round(ts - run.t0)} ms` },
      ];
  }
  return [];
}

const ACTIONS: { id: Action; label: string; icon: typeof LogIn; desc: string }[] = [
  { id: 'login', label: 'User logs in', icon: LogIn, desc: 'happy path' },
  { id: 'order', label: 'Place an order', icon: ShoppingCart, desc: 'happy path' },
  { id: 'badtoken', label: 'Expired token', icon: ShieldX, desc: 'fails at validation' },
  { id: 'slowdb', label: 'Slow database', icon: Database, desc: 'fails at DB' },
];

function LoggingApp() {
  const { markExperiment } = useProgress();
  const rng = useRef(new Rng(5));
  const [logs, setLogs] = useState<LogRecord[]>([]);
  const [run, setRun] = useState<Run | null>(null);
  const [auto, setAuto] = useState(false);
  const [speed, setSpeed] = useState(1);
  const clock = useRef(BASE_TIME);
  const id = useRef(1);
  const count = useRef(0);

  const start = (action: Action) => {
    clock.current += 400;
    setRun({ action, reqId: `req-${rng.current.hex(6)}`, traceId: rng.current.traceId(), stage: 0, t0: clock.current });
    count.current++;
    if (count.current >= 3) markExperiment('logs-basics-terminal');
  };

  // advance one stage at a time; each stage emits the logs it would really emit
  useEffect(() => {
    if (!run) return;
    const t = setTimeout(() => {
      clock.current += run.action === 'slowdb' && STAGES[run.stage].id === 'dbr' ? 3000 : rng.current.int(3, 25);
      const lines = stageLogs(run, run.stage, rng.current, clock.current);
      setLogs((prev) =>
        [
          ...prev,
          ...lines.map((l, i) => ({
            id: id.current++,
            ts: clock.current + i,
            level: l.level,
            service: run.action === 'login' ? 'auth-service' : 'order-service',
            host: run.action === 'login' ? 'auth-service-0' : 'order-service-0',
            env: 'demo',
            message: l.msg,
            traceId: run.traceId,
            requestId: run.reqId,
            attributes: {},
          })),
        ].slice(-400),
      );
      const failed = (run.action === 'badtoken' && run.stage === 1) || (run.action === 'slowdb' && run.stage === 4);
      if (failed || run.stage >= STAGES.length - 1) setRun(failed ? { ...run, failedAt: run.stage, stage: STAGES.length } : { ...run, stage: STAGES.length });
      else setRun({ ...run, stage: run.stage + 1 });
    }, 750 / speed);
    return () => clearTimeout(t);
  }, [run, speed]);

  // automatic traffic
  useEffect(() => {
    if (!auto || (run && run.stage < STAGES.length)) return;
    const t = setTimeout(() => {
      const r = rng.current.next();
      start(r < 0.4 ? 'order' : r < 0.7 ? 'login' : r < 0.85 ? 'badtoken' : 'slowdb');
    }, 500 / speed);
    return () => clearTimeout(t);
  }, [auto, run, speed]); // eslint-disable-line react-hooks/exhaustive-deps

  const busy = !!run && run.stage < STAGES.length;
  const nodes: FNode[] = useMemo(() => {
    const st = (i: number): FNode['state'] => {
      if (!run) return 'idle';
      if (run.failedAt !== undefined && i === run.failedAt + 1) return 'error';
      if (run.failedAt !== undefined && i > run.failedAt + 1) return 'dim';
      if (i < run.stage + 1) return 'done';
      if (i === run.stage + 1) return 'active';
      return 'idle';
    };
    return [
      { id: 'user', x: 80, y: 110, w: 120, label: 'User', sub: run?.action ?? 'idle', color: '#94a3b8', state: run ? 'done' : 'idle' },
      { id: 'recv', x: 260, y: 50, label: '1 · Receive', sub: 'HTTP handler', color: '#38bdf8', state: st(1) },
      { id: 'valid', x: 450, y: 50, label: '2 · Validate', sub: 'token / payload', color: '#a78bfa', state: st(2) },
      { id: 'dbq', x: 640, y: 50, label: '3 · Query DB', sub: 'JDBC', color: '#f5b83d', state: st(3) },
      { id: 'db', x: 640, y: 175, w: 130, label: 'PostgreSQL', sub: 'orders-db', color: '#f5b83d', state: st(4) },
      { id: 'resp', x: 380, y: 175, label: '5 · Respond', sub: 'HTTP response', color: '#2fbf71', state: st(5) },
    ] as FNode[];
  }, [run]);
  const order = ['user', 'recv', 'valid', 'dbq', 'db', 'resp'];
  const packets = busy ? [{ from: order[run!.stage], to: order[run!.stage + 1], p: 0.6, color: run!.action === 'badtoken' || run!.action === 'slowdb' ? '#f5b83d' : '#22d3ee', label: STAGES[run!.stage].label }] : [];

  return (
    <div className="space-y-3">
      <div className="card p-3">
        <div className="flex flex-wrap items-center gap-2">
          {ACTIONS.map((a) => (
            <button key={a.id} className="btn" disabled={busy} onClick={() => start(a.id)}>
              <a.icon size={15} /> {a.label} <span className="text-[10.5px] text-faint">{a.desc}</span>
            </button>
          ))}
          <div className="ml-auto flex items-center gap-3">
            <Toggle checked={auto} onChange={setAuto} label={<span className="flex items-center gap-1"><Repeat size={13} /> Continuous traffic</span>} />
            <select className="select" value={speed} onChange={(e) => setSpeed(Number(e.target.value))} aria-label="Speed">
              <option value={0.5}>Slow motion</option>
              <option value={1}>1×</option>
              <option value={2}>2×</option>
            </select>
          </div>
        </div>
        <SvgFlow
          nodes={nodes}
          edges={[
            { from: 'user', to: 'recv' },
            { from: 'recv', to: 'valid' },
            { from: 'valid', to: 'dbq' },
            { from: 'dbq', to: 'db', label: 'SQL' },
            { from: 'db', to: 'resp', label: 'rows' },
          ]}
          packets={packets}
          width={760}
          height={220}
        />
        <div className="flex flex-wrap gap-3 text-[11.5px] text-muted px-1">
          {STAGES.map((s, i) => (
            <span key={s.id} className={run && i === run.stage && busy ? 'text-accent font-semibold' : ''}>
              {i + 1}. {s.label}
            </span>
          ))}
        </div>
      </div>
      <LogTerminal logs={logs} height={300} title="order-service / auth-service stdout (simulated)" />
      <p className="text-[12px] text-muted">
        Every line above was produced by a stage of the request you triggered — notice how failures stop the flow early, and how one request leaves several lines that share the same <code>request_id</code>. Try setting the level filter to <b>≥ WARN</b>: that is roughly what production
        keeps by default.
      </p>
    </div>
  );
}

/* ───────── sync vs async logging ───────── */
function SyncAsync() {
  const [mode, setMode] = useState<'sync' | 'async'>('sync');
  const [diskMs, setDiskMs] = useState(40);
  const work = 30;
  const lines = 3;
  const total = mode === 'sync' ? work + lines * diskMs : work + lines * 0.05;
  return (
    <div className="card p-4 space-y-3">
      <div className="flex flex-wrap items-center gap-3">
        <Tabs tabs={[{ id: 'sync', label: 'Synchronous appender' }, { id: 'async', label: 'Asynchronous appender' }]} value={mode} onChange={setMode} />
        <label className="flex items-center gap-2 text-[12px] text-muted">
          Disk / stdout write latency
          <input type="range" min={1} max={200} value={diskMs} onChange={(e) => setDiskMs(Number(e.target.value))} />
          <span className="mono text-ink">{diskMs} ms</span>
        </label>
      </div>
      <div className="space-y-2 text-[12px]">
        <div>
          <div className="mb-1 text-muted">Request thread (http-nio-exec-7)</div>
          <div className="relative h-7 rounded bg-panel2 overflow-hidden">
            <div className="absolute inset-y-0 left-0 bg-cyan-400/60" style={{ width: `${(work / 700) * 100}%` }} title="business logic" />
            {mode === 'sync' &&
              Array.from({ length: lines }).map((_, i) => (
                <div key={i} className="absolute inset-y-0 bg-amber-400/70 border-l border-black/30" style={{ left: `${((work + i * diskMs) / 700) * 100}%`, width: `${(diskMs / 700) * 100}%` }} title="blocked writing log" />
              ))}
            <span className="absolute right-2 top-1 mono">response after {total.toFixed(0)} ms</span>
          </div>
        </div>
        {mode === 'async' && (
          <div>
            <div className="mb-1 text-muted">Background writer thread (AsyncAppender-Worker)</div>
            <div className="relative h-7 rounded bg-panel2 overflow-hidden">
              {Array.from({ length: lines }).map((_, i) => (
                <div key={i} className="absolute inset-y-0 bg-amber-400/70 border-l border-black/30" style={{ left: `${((work + i * diskMs) / 700) * 100}%`, width: `${(diskMs / 700) * 100}%` }} />
              ))}
              <span className="absolute right-2 top-1 mono text-muted">queue: in-memory, size 8192</span>
            </div>
          </div>
        )}
      </div>
      <Callout kind={mode === 'sync' ? 'warn' : 'tip'}>
        {mode === 'sync'
          ? `The request thread waits for every write. With ${diskMs} ms writes and 3 log lines, logging adds ${lines * diskMs} ms to the response. A slow disk or a blocked stdout pipe slows down your users.`
          : 'The request thread only enqueues the event (microseconds) and returns. Trade-off: if the queue fills up the appender either blocks or discards events, and buffered events are lost if the process crashes.'}
      </Callout>
    </div>
  );
}

const LEVELS: { l: LogLevel; when: string; ex: string; prod: string }[] = [
  { l: 'TRACE', when: 'Extremely detailed step-by-step flow, raw payloads', ex: 'Entering loadCart(cartId=cart-2210)', prod: 'Off' },
  { l: 'DEBUG', when: 'Diagnostic detail for developers', ex: 'Cache miss for price:SKU-1042, loading from DB', prod: 'Off (enable temporarily per logger)' },
  { l: 'INFO', when: 'Normal, noteworthy business or lifecycle events', ex: 'Order ord-104233 created for customer c-40211', prod: 'On – default level' },
  { l: 'WARN', when: 'Something unexpected, but the system handled it', ex: 'Payment processor slow: 2840 ms, retrying (attempt 2/3)', prod: 'On' },
  { l: 'ERROR', when: 'An operation failed and needs attention', ex: 'Payment failed: HTTP 503 from inventory-service', prod: 'On – often alerting' },
  { l: 'FATAL', when: 'The application cannot continue and will stop', ex: 'Cannot bind to port 8080 – shutting down', prod: 'On – page someone' },
];

export default function LogsBasics() {
  return (
    <div>
      <SectionTitle>What is a log?</SectionTitle>
      <Prose>
        <p>
          A <Term>log</Term> is a <strong>timestamped record of something that happened</strong> inside a program. When code reaches an interesting point – a request arrived, a payment failed, a cache was cleared – it writes a short message describing the event. Over time those
          messages form a diary of everything the system did.
        </p>
        <p>
          Logs answer <strong>"what exactly happened, and in what order?"</strong> They carry the rich, specific detail – the error message, the user, the parameters – that numbers on a dashboard cannot.
        </p>
      </Prose>
      <div className="mt-3">
        <CodeBlock
          lang="text"
          title="a few lines from an order service"
          code={`2026-11-26T10:30:00.112Z INFO  [http-nio-8080-exec-7] OrderController  - Order requested cart=cart-2210 customer=c-40211
2026-11-26T10:30:00.391Z WARN  [http-nio-8080-exec-7] PaymentClient    - Slow response from payment processor: 2840 ms
2026-11-26T10:30:04.020Z ERROR [http-nio-8080-exec-3] OrderController  - Unhandled exception: Shopping cart not found`}
        />
      </div>

      <SectionTitle sub="Every line has a cost; every line should have a reason.">Why applications generate logs</SectionTitle>
      <ConceptGrid
        items={[
          { t: 'Troubleshooting', d: 'Reconstruct what happened before an error: inputs, decisions, stack traces.', c: '#f0524d' },
          { t: 'Auditing & security', d: 'Who logged in, who changed a refund limit, which IP was blocked – often a legal requirement.', c: '#a78bfa' },
          { t: 'Business events', d: 'Order placed, refund issued – useful for analytics and reconciliation.', c: '#2fbf71' },
          { t: 'Operations', d: 'Startup/shutdown, configuration loaded, connection pool resized.', c: '#38bdf8' },
          { t: 'Performance hints', d: 'Slow query warnings, retry messages, GC pauses.', c: '#f5b83d' },
          { t: 'Evidence after the fact', d: 'Unlike metrics, logs keep the specific details of individual events for later investigation.', c: '#f472b6' },
        ]}
      />

      <SectionTitle sub="Step through the six stages a single log call goes through.">What happens when an application writes a log?</SectionTitle>
      <InternalsAnimation />

      <SectionTitle sub="Trigger user actions and watch each stage of the request write its logs to a live terminal. Pause, resume and filter it.">Lab: an application that writes logs</SectionTitle>
      <SimNote />
      <div className="mt-3">
        <LoggingApp />
      </div>

      <SectionTitle>Types of logs</SectionTitle>
      <ConceptGrid
        items={[
          { t: 'Application logs', d: <>Written by your code via a logging library (SLF4J/Logback, log4j2, Python logging). <code>Order ord-104233 created</code></>, c: '#22d3ee' },
          { t: 'System logs', d: <>Written by the OS and its daemons: kernel, systemd/journald, syslog. <code>kernel: Out of memory: Killed process 4121 (java)</code></>, c: '#94a3b8' },
          { t: 'Access logs', d: <>One line per HTTP request from web servers, gateways and load balancers: client, method, path, status, bytes, duration.</>, c: '#38bdf8' },
          { t: 'Error logs', d: <>Failures with stack traces. Often a separate file/stream (stderr, error.log) so they are not buried.</>, c: '#f0524d' },
          { t: 'Audit logs', d: <>Who did what, when, from where – immutable, long retention. <code>admin u-7 raised limit for c-40211 to 5000</code></>, c: '#a78bfa' },
          { t: 'Debug logs', d: <>Verbose developer diagnostics, normally disabled in production and turned on temporarily for one logger.</>, c: '#64748b' },
          { t: 'Security logs', d: <>Authentication failures, blocked IPs, WAF decisions, privilege escalation – fed to a SIEM.</>, c: '#e879f9' },
        ]}
      />
      <div className="mt-3">
        <CodeBlock
          lang="text"
          title="the same request seen by three kinds of logs"
          code={`# access log (gateway)
203.0.113.7 - c-40211 [26/Nov/2026:10:30:00 +0000] "POST /api/v1/orders HTTP/1.1" 201 812 "-" "ShopApp/5.2" 0.279

# application log (order-service)
2026-11-26T10:30:00.391Z INFO order-service OrderController - Order ord-104233 created for customer c-40211 in 279 ms

# system log (node)
Nov 26 10:30:00 node-7 kubelet[1203]: I1126 10:30:00.001 pod order-service-0 readiness probe succeeded`}
        />
      </div>

      <SectionTitle>Structured vs unstructured logs</SectionTitle>
      <div className="grid gap-3 md:grid-cols-2">
        <div>
          <div className="label mb-1">Unstructured (free text)</div>
          <CodeBlock lang="text" code={`Payment request failed while connecting to database`} />
          <p className="mt-2 text-[12.5px] text-muted">Easy for humans, hard for machines: to find "all failures of payment-service" you need regexes that break whenever the wording changes.</p>
        </div>
        <div>
          <div className="label mb-1">Structured (JSON)</div>
          <CodeBlock lang="json" code={`{"timestamp":"2026-11-26T10:30:00Z","level":"ERROR","service":"payment-service","message":"Database connection timeout","trace_id":"abc123"}`} />
          <p className="mt-2 text-[12.5px] text-muted">Every field is explicit and indexable: filter by level, group by service, join to traces by trace_id. Module 2 goes deep on this.</p>
        </div>
      </div>

      <SectionTitle sub="Compare how a request thread spends its time in each mode.">Synchronous vs asynchronous logging</SectionTitle>
      <SyncAsync />

      <SectionTitle sub="Each level includes every level above it: a logger set to WARN emits WARN, ERROR and FATAL.">Log levels</SectionTitle>
      <div className="card overflow-x-auto">
        <table className="lab-table">
          <thead>
            <tr>
              <th>Level</th>
              <th>Use it for</th>
              <th>Example</th>
              <th>Typical production setting</th>
            </tr>
          </thead>
          <tbody>
            {LEVELS.map((r) => (
              <tr key={r.l}>
                <td className="mono font-semibold" style={{ color: LEVEL_COLOR[r.l] }}>
                  {r.l}
                </td>
                <td>{r.when}</td>
                <td className="mono text-[12px]">{r.ex}</td>
                <td className="text-muted">{r.prod}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      <div className="mt-3">
        <Callout kind="tip" title="Rules of thumb">
          Log at ERROR only when someone may need to act. Do not log the same failure at every layer (one ERROR, the rest DEBUG). Never log passwords, tokens or full card numbers. Prefer one well-structured line over five chatty ones – volume costs money at ingest, storage and
          search time.
        </Callout>
      </div>
    </div>
  );
}
