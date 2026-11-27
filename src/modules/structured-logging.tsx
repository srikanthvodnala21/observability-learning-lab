import { useMemo, useState } from 'react';
import { ArrowRight, CircleCheck, CircleX } from 'lucide-react';
import { CodeBlock, ConceptGrid, Prose, SectionTitle, Term, Callout, Toggle } from '../components/ui';
import { CodeRef } from '../components/CodeExampleView';
import { useProgress } from '../store/progress';

/* grok-like patterns: what a log pipeline must do when apps log plain text */
const PATTERNS: { name: string; re: RegExp; fields: string[]; sample: string }[] = [
  {
    name: 'Logback pattern  %d %level [%thread] %logger - %msg',
    re: /^(?<timestamp>\d{4}-\d{2}-\d{2}[ T][\d:.]+Z?)\s+(?<level>TRACE|DEBUG|INFO|WARN|ERROR|FATAL)\s+\[(?<thread>[^\]]+)\]\s+(?<logger>\S+)\s+-\s+(?<message>.*)$/,
    fields: ['timestamp', 'level', 'thread', 'logger', 'message'],
    sample: '2026-11-26T10:30:00.000Z ERROR [http-nio-8080-exec-3] c.c.payment.PaymentService - Database connection timeout after 3000 ms (request_id=req789)',
  },
  {
    name: 'NGINX / combined access log',
    re: /^(?<client_ip>\S+) \S+ (?<user>\S+) \[(?<timestamp>[^\]]+)\] "(?<method>[A-Z]+) (?<path>\S+) (?<protocol>[^"]+)" (?<status>\d{3}) (?<bytes>\d+) "(?<referer>[^"]*)" "(?<user_agent>[^"]*)"\s*(?<duration_s>[\d.]+)?$/,
    fields: ['client_ip', 'user', 'timestamp', 'method', 'path', 'protocol', 'status', 'bytes', 'referer', 'user_agent', 'duration_s'],
    sample: '203.0.113.7 - c-40211 [26/Nov/2026:10:30:00 +0000] "POST /api/v1/orders HTTP/1.1" 502 162 "-" "ShopApp/5.2" 9.312',
  },
  {
    name: 'key=value pairs',
    re: /^(?<kv>(?:\w[\w.]*=(?:"[^"]*"|\S+)\s*)+)$/,
    fields: ['kv'],
    sample: 'ts=2026-11-26T10:30:00Z level=warn service=payment-service msg="Payment processor returned HTTP 503" attempt=2 trace_id=4bf92f3577b34da6a3ce929d0e0e4736',
  },
  { name: 'free text (no pattern)', re: /^(?<message>.+)$/, fields: ['message'], sample: 'Payment request failed while connecting to database' },
];

function parseLine(line: string) {
  for (const p of PATTERNS) {
    const m = p.re.exec(line.trim());
    if (!m?.groups) continue;
    let fields: Record<string, string | number> = {};
    if (p.fields[0] === 'kv') {
      for (const mm of line.matchAll(/(\w[\w.]*)=("([^"]*)"|\S+)/g)) fields[mm[1]] = mm[3] ?? mm[2];
      if (fields.msg) {
        fields.message = fields.msg;
        delete fields.msg;
      }
      if (fields.ts) {
        fields.timestamp = fields.ts;
        delete fields.ts;
      }
      if (typeof fields.level === 'string') fields.level = fields.level.toUpperCase();
    } else {
      fields = Object.fromEntries(Object.entries(m.groups).filter(([, v]) => v !== undefined));
      if (fields.status) fields.status = Number(fields.status);
      if (fields.bytes) fields.bytes = Number(fields.bytes);
      if (fields.duration_s) fields.duration_ms = Math.round(Number(fields.duration_s) * 1000);
      delete fields.duration_s;
    }
    // pull identifiers out of the message when they are embedded in text
    const msg = String(fields.message ?? '');
    const rid = /request_id=(\S+?)\)?$/.exec(msg) ?? /\b(req-?\w+)\b/.exec(msg);
    if (rid && !fields.request_id) fields.request_id = rid[1];
    return { pattern: p.name, fields, unstructured: p.name.startsWith('free') };
  }
  return { pattern: 'none', fields: { message: line }, unstructured: true };
}

function Converter() {
  const { markExperiment } = useProgress();
  const [line, setLine] = useState(PATTERNS[0].sample);
  const [ctx, setCtx] = useState({ service: true, env: true, host: true, trace: true });
  const parsed = useMemo(() => parseLine(line), [line]);
  const out: Record<string, unknown> = { ...parsed.fields };
  if (parsed.unstructured) out.level = out.level ?? 'UNKNOWN';
  if (ctx.service) out.service = out.service ?? 'payment-service';
  if (ctx.env) out.environment = 'production';
  if (ctx.host) out.hostname = 'payment-service-6d9f7-xk2lp';
  if (ctx.trace) {
    out.trace_id = out.trace_id ?? '4bf92f3577b34da6a3ce929d0e0e4736';
    out.span_id = out.span_id ?? '00f067aa0ba902b7';
  }
  return (
    <div className="card p-4 space-y-3">
      <div className="flex flex-wrap gap-1.5">
        {PATTERNS.map((p) => (
          <button key={p.name} className={`btn btn-sm ${line === p.sample ? 'btn-active' : ''}`} onClick={() => setLine(p.sample)}>
            {p.name.split('  ')[0]}
          </button>
        ))}
      </div>
      <label className="block">
        <div className="label mb-1">Plain text log line (edit me)</div>
        <textarea
          value={line}
          onChange={(e) => {
            setLine(e.target.value);
            markExperiment('structured-converter');
          }}
          rows={2}
          className="input w-full mono !text-[12px]"
          spellCheck={false}
        />
      </label>
      <div className="flex flex-wrap items-center gap-4 text-[12px]">
        <span className="text-muted">Context the application adds (it knows these; the text does not):</span>
        <Toggle checked={ctx.service} onChange={(v) => setCtx({ ...ctx, service: v })} label="service" />
        <Toggle checked={ctx.env} onChange={(v) => setCtx({ ...ctx, env: v })} label="environment" />
        <Toggle checked={ctx.host} onChange={(v) => setCtx({ ...ctx, host: v })} label="hostname" />
        <Toggle checked={ctx.trace} onChange={(v) => setCtx({ ...ctx, trace: v })} label="trace_id / span_id" />
      </div>
      <div className="grid gap-3 md:grid-cols-[1fr_auto_1fr] items-start">
        <div className="rounded-lg border border-line bg-panel2 p-3 text-[12px]">
          <div className="label mb-1">Parsing</div>
          <div>
            Matched pattern: <span className={`mono ${parsed.unstructured ? 'text-warn' : 'text-ok'}`}>{parsed.pattern}</span>
          </div>
          <div className="mt-2 space-y-1">
            {Object.entries(parsed.fields).map(([k, v]) => (
              <div key={k} className="flex gap-2">
                <span className="mono text-sky w-24 shrink-0">{k}</span>
                <span className="mono break-all">{String(v)}</span>
              </div>
            ))}
          </div>
          {parsed.unstructured && <p className="mt-2 text-warn">No structure could be recovered: the level, service and IDs are unknown. You can only full-text search this line.</p>}
        </div>
        <ArrowRight className="hidden md:block mt-10 text-accent" />
        <CodeBlock lang="json" title="structured representation" code={JSON.stringify(out, null, 2)} />
      </div>
      <Callout kind="info">
        A log pipeline can <i>try</i> to recover structure with patterns like these (Logstash grok, Fluent Bit parsers, Vector VRL). But every format change breaks a regex, and context such as <code>trace_id</code> is often simply not in the text. Writing JSON at the
        source avoids the whole problem.
      </Callout>
    </div>
  );
}

const CORPUS = [
  { level: 'INFO', service: 'payment-service', message: 'Payment pay-881 authorised in 120 ms' },
  { level: 'ERROR', service: 'payment-service', message: 'Database connection timeout' },
  { level: 'INFO', service: 'order-service', message: 'Retrying after ERROR response from payment-service' },
  { level: 'WARN', service: 'payment-service', message: 'Card declined by issuer (not an ERROR)' },
  { level: 'ERROR', service: 'inventory-service', message: 'Ledger unavailable while calling payment-service' },
  { level: 'ERROR', service: 'payment-service', message: 'Fraud check failed: upstream 503' },
  { level: 'INFO', service: 'auth-service', message: 'User logged in' },
];

function SearchComparison() {
  const grep = CORPUS.map((l) => ({ l, hit: /ERROR/.test(`${l.level} ${l.service} ${l.message}`) && /payment-service/.test(`${l.level} ${l.service} ${l.message}`) }));
  const field = CORPUS.map((l) => ({ l, hit: l.level === 'ERROR' && l.service === 'payment-service' }));
  return (
    <div className="grid gap-3 md:grid-cols-2">
      {[
        { title: 'Text search:  grep "ERROR" | grep "payment-service"', rows: grep },
        { title: 'Field query:  level:ERROR and service:payment-service', rows: field },
      ].map((col, ci) => (
        <div key={ci} className="card p-3">
          <div className="mono text-[12px] mb-2">{col.title}</div>
          {col.rows.map(({ l, hit }, i) => {
            const truth = l.level === 'ERROR' && l.service === 'payment-service';
            return (
              <div key={i} className={`flex items-start gap-2 rounded px-2 py-1 text-[12px] ${hit ? (truth ? 'bg-ok/10' : 'bg-bad/10') : ''}`}>
                {hit ? truth ? <CircleCheck size={14} className="text-ok mt-0.5 shrink-0" /> : <CircleX size={14} className="text-bad mt-0.5 shrink-0" /> : <span className="w-3.5 shrink-0" />}
                <span className="mono w-12 shrink-0">{l.level}</span>
                <span className="mono w-32 shrink-0 text-muted">{l.service}</span>
                <span>{l.message}</span>
              </div>
            );
          })}
          <div className="mt-2 text-[12px] text-muted">
            {ci === 0 ? (
              <>
                <span className="text-bad">{grep.filter((g) => g.hit && !(g.l.level === 'ERROR' && g.l.service === 'payment-service')).length} false positives</span> – the words appear in other services' messages.
              </>
            ) : (
              <span className="text-ok">Exactly the 2 relevant records.</span>
            )}
          </div>
        </div>
      ))}
    </div>
  );
}

export default function StructuredLogging() {
  return (
    <div>
      <SectionTitle>Plain text vs structured logs</SectionTitle>
      <div className="grid gap-3 md:grid-cols-2">
        <div>
          <div className="label mb-1">Plain text</div>
          <CodeBlock lang="text" code="Payment request failed while connecting to database" />
          <ul className="mt-2 space-y-1 text-[12.5px] text-muted list-disc pl-5">
            <li>Which service? Which environment? When exactly?</li>
            <li>Which request or user? Which trace?</li>
            <li>Is it an error or just informational?</li>
          </ul>
        </div>
        <div>
          <div className="label mb-1">Structured JSON</div>
          <CodeBlock
            lang="json"
            code={`{
  "timestamp": "2026-11-26T10:30:00Z",
  "level": "ERROR",
  "service": "payment-service",
  "message": "Database connection timeout",
  "trace_id": "abc123",
  "span_id": "span456",
  "request_id": "req789"
}`}
          />
        </div>
      </div>
      <div className="mt-3">
        <Prose>
          <p>
            <Term>Structured log</Term>s are records of <strong>key-value pairs</strong>. The message is still there for humans, but everything a machine needs – level, service, IDs, durations – is a separate, typed field. Backends index each field, so you can filter, group,
            aggregate and join instead of grepping.
          </p>
        </Prose>
      </div>

      <SectionTitle sub="The fields that turn a line of text into searchable evidence">Anatomy of a structured log record</SectionTitle>
      <ConceptGrid
        items={[
          { t: 'timestamp', d: 'When it happened. Use ISO-8601 in UTC with milliseconds (2026-11-26T10:30:00.123Z). Mixed time zones break cross-service timelines.', c: '#22d3ee' },
          { t: 'level', d: 'Severity (TRACE … FATAL). Lets you filter noise and route ERRORs to alerting.', c: '#f0524d' },
          { t: 'service', d: 'Logical service name (payment-service). Same value as service.name in traces and metrics, so the three signals line up.', c: '#a78bfa' },
          { t: 'environment', d: 'prod / staging / dev. Prevents test noise from polluting production investigations.', c: '#2fbf71' },
          { t: 'hostname / pod', d: 'Which instance wrote it. Essential when only one of ten pods is misbehaving.', c: '#f5b83d' },
          { t: 'message', d: 'Human-readable summary. Keep variable data in fields too (orderId, duration_ms) so it is aggregatable.', c: '#94a3b8' },
          { t: 'request_id', d: 'ID for one HTTP request, usually created at the edge (X-Request-ID) and passed downstream.', c: '#38bdf8' },
          { t: 'trace_id', d: '32-hex-char ID of the distributed trace this log belongs to – the join key to the tracing backend.', c: '#e879f9' },
          { t: 'span_id', d: 'ID of the exact operation (span) that was running when the line was written.', c: '#f472b6' },
          { t: 'correlation_id', d: 'Generic business/process ID linking related events, possibly across requests (e.g. one refund workflow).', c: '#2dd4bf' },
        ]}
      />

      <SectionTitle sub="Pick a format or type your own line, then add the context only the application knows.">Lab: convert plain text into a structured log</SectionTitle>
      <Converter />

      <SectionTitle sub="Same 7 log records, two ways to ask: 'ERROR logs of payment-service'.">Why structure matters for search and troubleshooting</SectionTitle>
      <SearchComparison />

      <SectionTitle>Request ID vs trace ID vs correlation ID</SectionTitle>
      <div className="card overflow-x-auto">
        <table className="lab-table">
          <thead>
            <tr>
              <th>Identifier</th>
              <th>Created by</th>
              <th>Scope</th>
              <th>Carries timing / hierarchy?</th>
              <th>Example</th>
            </tr>
          </thead>
          <tbody>
            <tr>
              <td className="font-semibold">request_id</td>
              <td>Edge (gateway / load balancer), X-Request-ID header</td>
              <td>One HTTP request</td>
              <td>No</td>
              <td className="mono text-[12px]">req-7f3a91c2</td>
            </tr>
            <tr>
              <td className="font-semibold">trace_id</td>
              <td>Tracing SDK in the first instrumented service</td>
              <td>One distributed operation, across all services</td>
              <td>Yes – via spans (span_id, parent_span_id, timestamps)</td>
              <td className="mono text-[12px]">4bf92f3577b34da6a3ce929d0e0e4736</td>
            </tr>
            <tr>
              <td className="font-semibold">span_id</td>
              <td>Tracing SDK, per operation</td>
              <td>One operation inside a trace</td>
              <td>Yes</td>
              <td className="mono text-[12px]">00f067aa0ba902b7</td>
            </tr>
            <tr>
              <td className="font-semibold">correlation_id</td>
              <td>Application / business process</td>
              <td>Possibly many requests (a workflow, a refund, a batch)</td>
              <td>No</td>
              <td className="mono text-[12px]">refund-2026-11-26-0042</td>
            </tr>
          </tbody>
        </table>
      </div>
      <div className="mt-3">
        <Callout kind="tip">
          In practice: let the tracing agent put <code>trace_id</code>/<code>span_id</code> into the logging MDC automatically, keep <code>request_id</code> for customer support ("please quote this ID"), and add a <code>correlation_id</code> only for multi-request business processes.
        </Callout>
      </div>

      <SectionTitle sub="Production configuration that emits JSON with trace context">Code: JSON logging in Java</SectionTitle>
      <CodeRef id="logback-json" />
    </div>
  );
}
