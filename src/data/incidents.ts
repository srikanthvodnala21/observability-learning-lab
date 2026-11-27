import { DEFAULT_CONFIG, type SimConfig } from '../sim/engine';
import { INCIDENT_META } from './incidentMeta';

export interface Panel {
  title: string;
  /** one or more PromQL queries – all result series are drawn on the panel */
  query: string | string[];
  unit?: string;
  threshold?: number;
  digits?: number;
}

/** The same broad dashboard for every incident, so it never gives the answer away. */
export const STANDARD_PANELS: Panel[] = [
  { title: 'Request rate by service (req/s)', query: 'sum by (service) (rate(http_requests_total[1m]))', digits: 1 },
  { title: 'Gateway 5xx error ratio (%)', query: '100 * sum(rate(http_requests_total{service="api-gateway",status=~"5.."}[1m])) / sum(rate(http_requests_total{service="api-gateway"}[1m]))', unit: '%', threshold: 2, digits: 1 },
  { title: 'p95 latency by service (s)', query: 'histogram_quantile(0.95, sum by (service, le) (rate(http_request_duration_seconds_bucket[1m])))', unit: 's', threshold: 1, digits: 2 },
  { title: 'CPU usage by service (%)', query: '100 * max by (service) (process_cpu_usage)', unit: '%', digits: 0 },
  { title: 'JVM heap used (%)', query: '100 * sum by (service) (jvm_memory_used_bytes) / sum by (service) (jvm_memory_max_bytes)', unit: '%', digits: 0 },
  { title: 'GC pause time (seconds per second)', query: 'sum by (service) (rate(jvm_gc_pause_seconds_sum[1m]))', digits: 3 },
  { title: 'DB pool: active vs pending connections', query: ['hikaricp_connections_active', 'hikaricp_connections_pending', 'hikaricp_connections_max'], digits: 0 },
  { title: 'Payment processor calls by outcome (calls/s)', query: 'sum by (outcome) (rate(payment_client_requests_total[1m]))', digits: 1 },
  { title: 'Kafka consumer lag (messages)', query: 'kafka_consumergroup_lag', digits: 0 },
  { title: 'Log records ingested by service (lines/s)', query: 'sum by (service) (rate(log_records_ingested_total[1m]))', digits: 0 },
  { title: 'Log shipper targets up (Fluent Bit)', query: 'up{job="fluent-bit"}', digits: 0 },
];

export interface Incident {
  id: string;
  title: string;
  severity: 'SEV-1' | 'SEV-2' | 'SEV-3';
  alert: string;
  report: string;
  durationSec: number;
  faultAtSec: number;
  seed: number;
  config: (t: number) => SimConfig;
  options: string[];
  answer: number;
  wrongWhy: Record<number, string>;
  steps: string[];
  rootCause: string;
  resolution: string[];
  lessons: string[];
  logHint: string;
  down?: string[];
}

const base = (o: Partial<SimConfig> = {}): SimConfig => ({ ...DEFAULT_CONFIG, ...o, faults: { ...(o.faults ?? {}) } });
const ramp = (t: number, at: number, over: number) => Math.max(0, Math.min(1, (t - at) / over));

const meta = (id: string) => INCIDENT_META.find((m) => m.id === id)!;

const COMMON = [
  'Slow external payment processor',
  'Bad deployment of order-service (application exception)',
  'Database connection pool exhausted',
  'JVM heap exhaustion / long GC pauses',
  'CPU saturation on order-service',
  'Log shipper (collector) outage',
  'Trace context not propagated by payment-service',
  'Retry amplification against a flaky payment processor',
  'Kafka consumer cannot keep up (queue backlog)',
  'Slow database query',
];

export const INCIDENTS: Incident[] = [
  {
    id: 'high-latency',
    title: meta('high-latency').title,
    severity: 'SEV-2',
    alert: meta('high-latency').alert,
    report: 'Customers say placing an order takes "forever" since about 10:10. No errors are shown; the order eventually goes through.',
    durationSec: 1200,
    faultAtSec: 600,
    seed: 101,
    config: (t) => base({ dbMs: 25 + 650 * ramp(t, 600, 60), versions: { 'order-service': t >= 600 ? '4.13.0' : '4.12.3' } }),
    options: COMMON,
    answer: 9,
    wrongWhy: { 0: 'The payment span durations did not change – look at what is slow inside order-service.', 2: 'Pending connections stay at 0, so callers are not waiting for the pool; each query itself is slow.', 3: 'Heap and GC pause metrics are flat.' },
    steps: ['Confirm the symptom: p95 latency for api-gateway and order-service jumps at 10:10, error ratio stays near zero.', 'Open a slow trace: the INSERT shop.orders client span grows from ~25 ms to ~650 ms.', 'Check the pool panel: active connections rise, but pending stays ~0 – queries are slow, not starved.', 'Search logs for "Slow query" – WARN lines appear only after 10:10, the same minute order-service 4.13.0 rolled out (see resource service.version on spans).'],
    rootCause: 'Release 4.13.0 of order-service added a duplicate-order check on the orders table that filters on a column without an index. Every checkout now does a sequential scan (~650 ms) inside the INSERT transaction.',
    resolution: ['Roll back order-service to 4.12.3 to restore latency immediately.', 'Add the missing index (CREATE INDEX CONCURRENTLY …) and re-release.', 'Add a CI check with EXPLAIN on hot queries and a DB-span latency SLO.'],
    lessons: ['Latency without errors is still an incident – users feel p95/p99, not averages.', 'The trace pinpoints which span grew; span resource attributes (service.version) tie it to a deploy.', 'Pool "active" up but "pending" flat means slow queries, not pool starvation.'],
    logHint: 'service:order-service and level:WARN',
  },
  {
    id: 'http-500',
    title: meta('http-500').title,
    severity: 'SEV-1',
    alert: meta('http-500').alert,
    report: 'About one in eight checkouts fails with "Something went wrong". Started a few minutes after the 10:10 change window.',
    durationSec: 1200,
    faultAtSec: 600,
    seed: 102,
    config: (t) => base({ errorPct: t >= 600 ? 12 : 0.5, versions: { 'order-service': t >= 600 ? '4.12.4' : '4.12.3' } }),
    options: COMMON,
    answer: 1,
    wrongWhy: { 0: 'Payment calls succeed and their duration is normal – the failing requests never even reach payment-service.', 2: 'No pool waits or SQL exceptions in the logs.', 6: 'Traces are complete; that is a visibility problem, not an error source.' },
    steps: ['Error ratio jumps from ~0.5% to ~12% at 10:10; latency is unchanged.', 'Filter traces by errors: the failing order-service span has an "exception" event, and there are NO payment/inventory/DB child spans – the request failed before calling dependencies.', 'Logs: level:ERROR and service:order-service → "IllegalStateException: Shopping cart not found".', 'Span resource shows service.version=4.12.4 on failing spans; earlier spans are 4.12.3.'],
    rootCause: 'order-service 4.12.4 introduced a cart-cache bug that throws IllegalStateException for ~12% of checkouts. Dependencies are healthy.',
    resolution: ['Roll back to 4.12.3 (error ratio returns to baseline within one rollout).', 'Fix and add a regression test for the cart lookup path.', 'Use canary releases with an automated error-ratio gate.'],
    lessons: ['Missing child spans on an error trace tell you where the request stopped.', 'Exception events on spans + ERROR logs with the same trace_id give the stack trace in seconds.', 'Correlating errors with service.version is the fastest way to spot a bad deploy.'],
    logHint: 'level:ERROR and service:order-service',
  },
  {
    id: 'db-pool',
    title: meta('db-pool').title,
    severity: 'SEV-1',
    alert: meta('db-pool').alert,
    report: 'A flash-sale email went out at 10:10. Since then checkouts are slow and some fail with HTTP 500.',
    durationSec: 1200,
    faultAtSec: 600,
    seed: 103,
    config: (t) => base({ rps: t >= 600 ? 40 : 20, dbMs: t >= 600 ? 300 : 25, dbPoolSize: 10 }),
    options: COMMON,
    answer: 2,
    wrongWhy: { 9: 'The queries are slower, but the decisive symptom is requests waiting for a connection and failing after 3000 ms.', 4: 'CPU rises a little with traffic but stays well below saturation.' },
    steps: ['Traffic doubles at 10:10 (request-rate panel).', 'DB pool panel: active pinned at max (10) and pending > 0.', 'Error traces: the DB client span lasts exactly 3000 ms and ends with SQLTransientConnectionException.', 'Logs: "HikariPool-1 - Connection is not available, request timed out after 3000ms" and "pool exhausted (active=10/10…)".'],
    rootCause: 'Traffic doubled while each query held its connection for ~300 ms. By Little\'s law the pool needed ≈12 connections but only had 10, so callers queued and timed out after 3 s.',
    resolution: ['Short term: raise maximumPoolSize carefully (check DB max_connections) and scale order-service pods.', 'Reduce connection hold time: fix the slow query, avoid doing remote calls while holding a connection.', 'Alert on hikaricp_connections_pending > 0 for 2m – it fires before the errors do.'],
    lessons: ['Saturation (USE method) shows up in pool metrics before it shows up as errors.', 'A span that always ends at exactly the timeout value is a strong clue.', 'Little\'s law: concurrency = throughput × time held.'],
    logHint: 'logger:com.zaxxer.hikari.pool.HikariPool',
  },
  {
    id: 'jvm-gc',
    title: meta('jvm-gc').title,
    severity: 'SEV-2',
    alert: meta('jvm-gc').alert,
    report: 'Random checkouts freeze for half a second or more. It is getting worse over the last 10 minutes. The team suspects the network.',
    durationSec: 1200,
    faultAtSec: 500,
    seed: 104,
    config: (t) => base({ memoryPct: 55 + 43 * ramp(t, 500, 600) }),
    options: COMMON,
    answer: 3,
    wrongWhy: { 0: 'Payment spans are normal; the extra time is inside order-service itself (self time).', 4: 'CPU stays moderate. GC can burn CPU too, but here heap and GC pause metrics are what grow.' },
    steps: ['p99 latency climbs steadily, errors stay low.', 'Heap panel: order-service heap grows from ~55% to ~98% and never drops back – a leak.', 'GC pause time per second climbs at the same time.', 'Slow traces: order-service has a large self time and a "jvm.gc.pause" span event; GC WARN logs have no trace_id because the JVM, not a request, writes them.'],
    rootCause: 'A memory leak (an unbounded in-memory cache of product details) fills the old generation. G1 runs long stop-the-world collections that freeze all request threads.',
    resolution: ['Rolling-restart order-service pods to buy time (heap resets).', 'Take a heap dump, fix the unbounded cache (add size limit / TTL).', 'Alert on old-gen occupancy after GC and on GC pause time per second.'],
    lessons: ['When self time grows but no child span explains it, look at the runtime: GC, CPU, locks.', 'Not every log carries a trace_id – runtime logs must be correlated by host and timestamp.', 'Monotonically growing heap after each GC is the signature of a leak.'],
    logHint: 'logger:gc',
  },
  {
    id: 'payment-timeout',
    title: meta('payment-timeout').title,
    severity: 'SEV-1',
    alert: meta('payment-timeout').alert,
    report: 'Many checkouts fail after a long wait (~9 seconds) with "Payment could not be processed".',
    durationSec: 1200,
    faultAtSec: 600,
    seed: 105,
    config: (t) => base({ paymentMs: t >= 600 ? 3200 : 180 }),
    options: COMMON,
    answer: 0,
    wrongWhy: { 7: 'Retries are a symptom here – they only happen because every attempt times out. The root cause is the payment processor being slower than the 3 s client timeout.', 2: 'The DB is never reached on failed requests.' },
    steps: ['Error ratio and latency jump together at 10:10.', 'Payment processor calls by outcome: "timeout" dominates.', 'Trace: payment-service has 3 CLIENT spans to api.payments.example, each exactly 3000 ms, plus 100 ms and 200 ms back-off gaps → ~9.3 s, then 502.', 'Logs: "Read timeout: api.payments.example did not respond within 3000 ms (attempt n/3)".'],
    rootCause: 'The third-party payment processor\'s response time rose to ~3.2 s, above our 3 s client timeout. Every attempt times out; the retry policy multiplies the wait to ~9 s before failing.',
    resolution: ['Open an incident with the payment processor; switch traffic to their secondary region or a backup processor if available.', 'Add a circuit breaker so we fail fast instead of waiting 9 s, and make retries safe with an idempotency key.', 'Set an overall deadline (timeout budget) rather than per-attempt timeouts only.'],
    lessons: ['A CLIENT span duration equal to the timeout setting means "no answer", not "slow answer".', 'Retries without a budget turn one slow dependency into user-visible 9-second waits.', 'Outcome-labelled client metrics separate timeouts from errors.'],
    logHint: 'timeout and service:payment-service',
  },
  {
    id: 'high-cpu',
    title: meta('high-cpu').title,
    severity: 'SEV-2',
    alert: meta('high-cpu').alert,
    report: 'The whole shop feels sluggish since 10:10. Nothing in the error logs.',
    durationSec: 1200,
    faultAtSec: 600,
    seed: 106,
    config: (t) => base({ cpuPct: 35 + 60 * ramp(t, 600, 30), orderMs: 40 }),
    options: COMMON,
    answer: 4,
    wrongWhy: { 3: 'Heap and GC are flat – the extra time is CPU contention.', 9: 'The DB span is unchanged.' },
    steps: ['Latency rises, errors stay flat, logs are quiet.', 'CPU panel: order-service at ~95–100% while others are normal.', 'Traces: only order-service self time grows (×3–4); its children are unchanged.', 'Correlate with the change log: a new fraud-scoring regex was enabled via feature flag at 10:10.'],
    rootCause: 'A feature flag enabled an expensive per-request regex in order-service. CPU saturated, so every request waits for CPU and order-service self time multiplied.',
    resolution: ['Disable the feature flag (instant mitigation).', 'Scale out order-service / raise CPU limits while fixing.', 'Profile the regex (catastrophic backtracking) and add CPU-based autoscaling.'],
    lessons: ['Quiet logs do not mean a healthy service – check saturation metrics.', 'Self time is the trace-level fingerprint of local work (CPU, locks, GC).', 'Feature flags are changes too; include them in your change timeline.'],
    logHint: 'service:order-service',
  },
  {
    id: 'collector-down',
    title: meta('collector-down').title,
    severity: 'SEV-3',
    alert: meta('collector-down').alert,
    report: 'Support sees ~5% failed checkouts in the metrics, but the log search has no order-service or payment-service logs at all since around 10:10.',
    durationSec: 1200,
    faultAtSec: 600,
    seed: 107,
    config: (t) => base({ paymentErrorPct: 8, retries: 1, faults: { collectorDown: t >= 600 ? ['order-service', 'payment-service'] : [] } }),
    options: COMMON,
    answer: 5,
    wrongWhy: { 7: 'There are some payment-processor 503s and retries, but they existed before 10:10 too. What changed at 10:10 is log volume, not error behaviour.', 1: 'Error ratio is constant across the whole window.' },
    steps: ['Metrics: errors are steady before and after 10:10 – the application did not change.', 'Log ingest panel: order-service and payment-service drop to 0 lines/s at 10:10 while other services continue.', 'Traces still arrive for those services (they use the OTel SDK → collector path, not Fluent Bit), so the apps are running.', 'up{job="fluent-bit"} for those nodes = 0.'],
    rootCause: 'The Fluent Bit DaemonSet pods on the node running order-service and payment-service crash-looped after a config change (OOMKilled with a too-small memory limit). Logs were written to stdout but never shipped.',
    resolution: ['Roll back the Fluent Bit config / raise its memory limit.', 'Logs still on the node may be re-read from the file offset (if not rotated away) – check the DB/offset file.', 'Alert on log ingest rate per service dropping to 0 and on up{job="fluent-bit"}.'],
    lessons: ['Absence of logs is not absence of errors – monitor your telemetry pipeline itself.', 'Metrics and traces reaching the backend proved the app was alive.', 'Use absent() / rate-drop alerts for "silence".'],
    logHint: 'service:order-service',
  },
  {
    id: 'context-lost',
    title: meta('context-lost').title,
    severity: 'SEV-3',
    alert: meta('context-lost').alert,
    report: 'Checkout latency is a bit higher today and developers want to see where. But every checkout trace stops at order-service, and the tracing UI shows lots of new short "payment-service" root traces.',
    durationSec: 1200,
    faultAtSec: 600,
    seed: 108,
    config: (t) => base({ paymentMs: 650, faults: { contextLoss: t >= 600 }, versions: { 'payment-service': t >= 600 ? '3.0.0' : '2.8.0' } }),
    options: COMMON,
    answer: 6,
    wrongWhy: { 5: 'Logs are arriving – but notice their trace_id does not match the gateway trace.', 0: 'The payment processor is a bit slow (650 ms), but that is not why traces are broken.' },
    steps: ['Trace count doubles at 10:10 although request rate is flat.', 'Gateway traces: order-service has a gap with no child spans where payment-service used to be.', 'Separate traces rooted at payment-service POST /internal/payments/authorize (no parent) appear with the matching timestamps.', 'payment-service logs: "No traceparent header found on incoming request – starting new trace"; spans show service.version=3.0.0.'],
    rootCause: 'payment-service 3.0.0 migrated to a new HTTP framework and the OpenTelemetry instrumentation for it was not enabled, so the incoming traceparent header is ignored and a new trace is started.',
    resolution: ['Enable the matching instrumentation module (or configure the W3C propagator) in payment-service.', 'Add a contract test: call the service with a traceparent and assert the span\'s parent.', 'Track the ratio of root spans per service – an internal service should almost never be a root.'],
    lessons: ['A new root span in the middle of a request is the signature of lost context.', 'Request IDs in logs can still link the two halves (same request_id, different trace_id).', 'Tracing is only as good as the weakest hop.'],
    logHint: 'service:payment-service',
  },
  {
    id: 'retry-storm',
    title: meta('retry-storm').title,
    severity: 'SEV-2',
    alert: meta('retry-storm').alert,
    report: 'The payment processor says we are sending twice our usual volume and threatens to rate-limit us. Our incoming order traffic is flat.',
    durationSec: 1200,
    faultAtSec: 600,
    seed: 109,
    config: (t) => base({ paymentErrorPct: t >= 600 ? 45 : 1, retries: 4 }),
    options: COMMON,
    answer: 7,
    wrongWhy: { 0: 'Successful payment calls are fast; the problem is the number of attempts.', 4: 'CPU is unaffected.' },
    steps: ['Incoming request rate is flat, but payment processor calls/s more than doubles at 10:10.', 'Processor outcome panel: many "error" (HTTP 503) outcomes.', 'Traces show up to 5 sibling CLIENT spans to the processor in one request, with growing back-off gaps.', 'Logs: "Payment processor returned HTTP 503 (attempt n/5)" and "Retrying payment authorization in … ms".'],
    rootCause: 'The payment processor started returning intermittent 503s. Our client retries up to 4 times per request with no retry budget, so outbound traffic multiplied (retry amplification) – making the processor\'s overload worse.',
    resolution: ['Reduce max retries and add jitter; respect Retry-After.', 'Add a retry budget (e.g. retries ≤ 10% of requests) and a circuit breaker.', 'Alert on the ratio of outbound to inbound calls.'],
    lessons: ['Retries trade latency and load for success probability – budget them.', 'Each retry is visible as a sibling span; counting them in traces reveals amplification.', 'Compare inbound vs outbound rates to spot multiplication.'],
    logHint: 'attempt >= 2',
  },
  {
    id: 'queue-backlog',
    title: meta('queue-backlog').title,
    severity: 'SEV-3',
    alert: meta('queue-backlog').alert,
    report: 'Checkout works fine, but order confirmation emails that should arrive immediately arrive many minutes later.',
    durationSec: 1200,
    faultAtSec: 600,
    seed: 110,
    config: (t) => base({ asyncEvents: true, consumerRate: t >= 600 ? 12 : 60, versions: { 'notification-service': t >= 600 ? '1.9.0' : '1.8.2' } }),
    options: COMMON,
    answer: 8,
    wrongWhy: { 0: 'Checkout latency and errors are normal; the delay is after the HTTP response.', 2: 'The DB pool is healthy.' },
    steps: ['API latency/error panels are healthy – this is not a request-path problem.', 'Kafka consumer lag grows linearly from 10:10 (producer 20 msg/s, consumer only ~12 msg/s).', 'Traces: the CONSUMER span "order-events process" starts minutes after the PRODUCER span ends; the gap grows over time.', 'notification-service logs show "waited … ms in queue" increasing; spans carry service.version=1.9.0.'],
    rootCause: 'notification-service 1.9.0 added a synchronous call to the email gateway per message, dropping throughput from 60 to ~12 msg/s – below the 20 msg/s produced. Lag grows without bound.',
    resolution: ['Scale consumers (more partitions/instances) or roll back 1.9.0.', 'Alert on consumer lag and on "time in queue", not just on consumer errors.', 'Make the per-message call asynchronous or batch it.'],
    lessons: ['Async work is invisible to HTTP latency SLOs – give queues their own SLIs.', 'Producer → consumer tracing makes queue wait time visible.', 'If arrival rate > service rate, the queue grows forever (no steady state).'],
    logHint: 'service:notification-service',
  },
];
