import { useMemo, useState } from 'react';
import { motion } from 'framer-motion';
import { Callout, CodeBlock, SectionTitle, Tabs, Toggle } from '../components/ui';
import { useTimeline } from '../animation/useTimeline';
import { PlaybackControls } from '../animation/PlaybackControls';
import { TraceWaterfall } from '../components/trace/TraceWaterfall';
import { CodeRef } from '../components/CodeExampleView';
import { IDS } from '../data/canonical';
import { buildTrace } from '../sim/traceUtils';
import { useProgress } from '../store/progress';

const JAVA = `@RestController
public class OrderController {
  private final OrderService service;

  @PostMapping("/orders")
  public OrderResponse create(@RequestBody OrderRequest req,
                              @AuthenticationPrincipal Customer c) {
    log.info("Creating order for cart {} ({})", req.cartId(), c.id());
    return service.place(req, c);
  }
}

@Service
public class OrderService {
  @WithSpan("OrderService.place")              // manual span via annotation
  public OrderResponse place(OrderRequest req, Customer c) {
    Span.current().setAttribute("order.item_count", req.items().size());
    PaymentResult p = restClient.post()
        .uri("http://payment-service/payments/authorize")
        .body(new PaymentRequest(req.cartId(), req.total()))
        .retrieve().body(PaymentResult.class);
    Order o = orders.save(Order.from(req, c, p.authorizationId()));
    return new OrderResponse(o.id());
  }
}`;

const WALK = [
  { line: [5], who: 'Tomcat thread http-nio-8080-exec-7', title: 'Request arrives', what: 'Tomcat takes a worker thread from its pool. The agent’s servlet instrumentation runs before your code.', ctx: 'empty', span: null as string | null },
  { line: [5], who: 'agent: servlet instrumentation', title: 'Extract traceparent', what: `The agent reads traceparent: 00-${IDS.trace.slice(0, 8)}…-${IDS.gateway}-01, creates SERVER span ${IDS.order} "POST /orders" and makes it current (ThreadLocal).`, ctx: 'order', span: 'SERVER POST /orders' },
  { line: [8], who: 'your code + Logback MDC', title: 'Log with trace IDs', what: 'The agent copies trace_id and span_id into the SLF4J MDC, so this log line is automatically correlated with the span.', ctx: 'order', span: null },
  { line: [15, 16], who: 'agent: @WithSpan', title: 'Manual INTERNAL span', what: 'The annotation creates a child INTERNAL span "OrderService.place". Inside it, Span.current() is the new span.', ctx: 'service', span: 'INTERNAL OrderService.place' },
  { line: [17], who: 'your code', title: 'Business attribute', what: 'Adds order.item_count to the current span, so you can search and group traces by basket size. Keep attribute values bounded and free of personal data.', ctx: 'service', span: null },
  { line: [18, 19, 20, 21], who: 'agent: HTTP client instrumentation', title: 'Outgoing call: CLIENT span + inject', what: `A CLIENT span is created and its ID is injected as the parent in the outgoing traceparent header. Payment Service continues the trace from here.`, ctx: 'client', span: 'CLIENT POST payment-service' },
  { line: [22], who: 'agent: JDBC instrumentation', title: 'Database call', what: 'Spring Data issues an INSERT. The JDBC instrumentation creates a CLIENT span with db.system=postgresql and the sanitised SQL.', ctx: 'jdbc', span: 'CLIENT INSERT orders' },
  { line: [23], who: 'agent', title: 'Spans end, response returns', what: 'Spans end in reverse order. The servlet span records http.response.status_code=200 and the thread returns to the pool, with the context cleared.', ctx: 'empty', span: null },
];

const CTX_TEXT: Record<string, string> = {
  empty: 'Context: (none)',
  order: `current span: ${IDS.order} (SERVER)`,
  service: 'current span: 5a1c… (INTERNAL OrderService.place) → parent ' + IDS.order.slice(-4),
  client: 'current span: 7d3e… (CLIENT POST payment-service) → parent 5a1c…',
  jdbc: 'current span: 91b0… (CLIENT INSERT) → parent 5a1c…',
};

function Walkthrough() {
  const { markExperiment } = useProgress();
  const tl = useTimeline(WALK.map(() => 2600));
  const w = WALK[tl.step];
  const lines = JAVA.split('\n');
  const opened = WALK.slice(0, tl.step + 1).map((x) => x.span).filter(Boolean) as string[];
  return (
    <div className="card overflow-hidden" onClick={() => markExperiment('java-trace-walkthrough')}>
      <div className="grid gap-3 p-3 lg:grid-cols-[1fr_340px]">
        <pre className="terminal overflow-x-auto rounded-lg p-3 text-[12px] leading-[1.55]">
          {lines.map((l, i) => (
            <div key={i} className={`px-1 ${w.line.includes(i + 1) ? 'bg-accent/15 border-l-2 border-accent' : 'border-l-2 border-transparent'}`}>
              <span className="mr-3 select-none text-faint">{String(i + 1).padStart(2)}</span>
              {l || ' '}
            </div>
          ))}
        </pre>
        <div className="space-y-2 text-[12.5px]">
          <div className="rounded-lg border border-accent/40 bg-accent/5 p-3">
            <div className="label">Step {tl.step + 1}/{WALK.length} · {w.who}</div>
            <div className="font-semibold mt-0.5">{w.title}</div>
            <div className="mt-1 text-muted">{w.what}</div>
          </div>
          <div className="rounded-lg border border-line bg-panel2 p-2.5 mono text-[11.5px]">{CTX_TEXT[w.ctx]}</div>
          {tl.step === 2 && (
            <div className="terminal rounded-lg p-2 mono text-[11px]">10:30:04.071 INFO [exec-7] trace_id={IDS.trace.slice(0, 12)}… span_id={IDS.order} c.e.s.o.OrderController - Creating order for cart cart-2210 (customer-58213)</div>
          )}
          <div className="label">Spans created so far</div>
          {opened.map((s, i) => (
            <motion.div key={s} initial={{ opacity: 0, x: 6 }} animate={{ opacity: 1, x: 0 }} className="rounded-md border border-line px-2 py-1 mono text-[11px]" style={{ marginLeft: Math.min(i, 2) * 14 }}>
              {s}
            </motion.div>
          ))}
        </div>
      </div>
      <PlaybackControls tl={tl} total={WALK.length} />
    </div>
  );
}

function ThreadContext() {
  const { markExperiment } = useProgress();
  const [wrapped, setWrapped] = useState(false);
  const [mode, setMode] = useState<'executor' | 'completable' | 'kafka'>('executor');
  const trace = useMemo(() => {
    const lost = !wrapped;
    return buildTrace({
      traceId: IDS.trace,
      seed: 181,
      title: 'GET /api/v1/checkout/summary',
      root: { service: 'order-service', name: 'GET /checkout/summary', id: IDS.order, at: 0, dur: 420, children: [
        { service: 'order-service', name: mode === 'kafka' ? 'order-events publish' : 'loadPaymentMethods (async)', kind: mode === 'kafka' ? 'PRODUCER' : 'INTERNAL', at: 10, dur: 380, ...(lost ? { traceId: 'a0b1c2d3e4f5061728394a5b6c7d8e9f' } : {}), children: [
          { service: 'payment-service', name: 'GET /payments/methods', at: 20, dur: 350 },
        ] },
      ] },
    });
  }, [wrapped, mode]);
  const code = {
    executor: wrapped
      ? `ExecutorService pool = Context.taskWrapping(Executors.newFixedThreadPool(8));
pool.submit(() -> paymentMethods.load());   // runs with the caller's context`
      : `ExecutorService pool = Executors.newFixedThreadPool(8);   // a custom pool the agent does not wrap
pool.submit(() -> paymentMethods.load());   // the new thread's ThreadLocal is EMPTY`,
    completable: wrapped
      ? `Context ctx = Context.current();
CompletableFuture.supplyAsync(ctx.wrapSupplier(() -> paymentMethods.load()), pool);`
      : `CompletableFuture.supplyAsync(() -> paymentMethods.load(), customPool);  // context not captured`,
    kafka: wrapped
      ? `// agent instruments KafkaProducer: traceparent injected into record headers
producer.send(new ProducerRecord<>("order-events", key, value));`
      : `// hand-rolled producer wrapper that copies the record without headers
producer.send(new ProducerRecord<>("order-events", null, key, value /* headers lost */));`,
  }[mode];
  return (
    <div className="card p-4 space-y-3">
      <div className="flex flex-wrap items-center gap-3">
        <Tabs tabs={[{ id: 'executor', label: 'ExecutorService' }, { id: 'completable', label: 'CompletableFuture' }, { id: 'kafka', label: 'Kafka producer' }]} value={mode} onChange={(v) => { setMode(v); markExperiment('thread-context'); }} />
        <Toggle checked={wrapped} onChange={(v) => { setWrapped(v); markExperiment('thread-context'); }} label="Propagate context correctly" />
      </div>
      <div className="grid gap-3 md:grid-cols-2">
        <div className="space-y-2">
          {[['http-nio-exec-7 (request thread)', true], [mode === 'kafka' ? 'kafka-producer-network-thread' : 'pool-1-thread-3 (worker)', wrapped]].map(([name, has]) => (
            <div key={name as string} className="rounded-lg border border-line p-2 text-[12px]">
              <div className="mono">{name as string}</div>
              <div className={has ? 'text-ok' : 'text-bad'}>ThreadLocal context: {has ? `trace ${IDS.trace.slice(0, 8)}… span ${IDS.order.slice(-6)}` : 'EMPTY → next span becomes a new root'}</div>
            </div>
          ))}
          <CodeBlock lang="java" code={code} />
        </div>
        <div className="space-y-2">
          {trace.map((t) => (
            <div key={t.traceId}>
              <div className="text-[11.5px] mono text-muted mb-1">trace {t.traceId.slice(0, 16)}…</div>
              <TraceWaterfall trace={t} toolbar={false} details={false} defaultSlowest={false} />
            </div>
          ))}
        </div>
      </div>
    </div>
  );
}

export default function JavaTracing() {
  return (
    <div>
      <SectionTitle>Automatic vs manual instrumentation</SectionTitle>
      <div className="card overflow-x-auto">
        <table className="lab-table">
          <thead><tr><th></th><th>Automatic (Java agent)</th><th>Manual (API / annotations)</th></tr></thead>
          <tbody>
            <tr><td>Setup</td><td className="mono text-[12px]">-javaagent:opentelemetry-javaagent.jar</td><td className="mono text-[12px]">@WithSpan, tracer.spanBuilder()</td></tr>
            <tr><td>Covers</td><td>Spring MVC/WebFlux, Tomcat/Netty, RestTemplate/WebClient/OkHttp, JDBC/Hibernate, Kafka, Redis, gRPC, executors, Logback MDC</td><td>Business steps: pricing, discount rules, fraud checks</td></tr>
            <tr><td>Strength</td><td>Zero code, consistent semantic conventions, propagation done for you</td><td>Domain names and attributes (order.item_count, payment.method)</td></tr>
            <tr><td>Weakness</td><td>Startup overhead; only knows libraries, not business meaning; unsupported libs = gaps</td><td>Code to maintain; easy to forget span.end() or context in async code</td></tr>
          </tbody>
        </table>
      </div>
      <p className="mt-2 text-[12.5px] text-muted">Use both: the agent for plumbing, plus a few manual spans and attributes where business logic matters. Micrometer Tracing (Spring Boot 3) is an alternative facade that can bridge to OpenTelemetry.</p>

      <SectionTitle sub="Step through one request inside order-service and watch the agent and your code create spans">Lab: Spring Boot request walkthrough</SectionTitle>
      <Walkthrough />

      <SectionTitle sub="Context lives in a ThreadLocal. See what happens when work moves to another thread.">Lab: thread context</SectionTitle>
      <ThreadContext />
      <div className="mt-3">
        <Callout kind="info" title="Virtual threads (Java 21)">
          Context propagation works with virtual threads because ThreadLocals are per virtual thread. With millions of virtual threads, keep context objects small, and prefer scoped values in your own code when they become stable.
        </Callout>
      </div>

      <SectionTitle>Code</SectionTitle>
      <div className="space-y-4">
        <CodeRef id="otel-javaagent" />
        <CodeRef id="otel-manual-span" />
        <CodeRef id="slf4j-logback" />
      </div>
    </div>
  );
}
