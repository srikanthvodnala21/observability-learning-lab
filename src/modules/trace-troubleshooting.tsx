import { useMemo, useState } from 'react';
import { Callout, SectionTitle, SimNote, Badge } from '../components/ui';
import { SvgFlow, type FEdge, type FNode, type FPacket } from '../components/diagram/SvgFlow';
import { TraceWaterfall } from '../components/trace/TraceWaterfall';
import { LogTerminal } from '../components/logs/LogViews';
import { TimeChart } from '../components/metrics/TimeChart';
import { useLoop } from '../animation/useLoop';
import { buildTrace, fmtMs, summarize } from '../sim/traceUtils';
import { BASE_TIME, SERVICE_INFO } from '../sim/engine';
import { Rng } from '../sim/rng';
import type { LogLevel, LogRecord, Trace } from '../sim/types';
import { useProgress } from '../store/progress';

type Node = 'gw' | 'auth' | 'order' | 'payment' | 'ext' | 'inventory' | 'db';
const NODE_SVC: Record<Node, keyof typeof SERVICE_INFO> = { gw: 'api-gateway', auth: 'auth-service', order: 'order-service', payment: 'payment-service', ext: 'payment-processor', inventory: 'inventory-service', db: 'orders-db' };
const POS: Record<Node, [number, number]> = { gw: [90, 200], auth: [300, 70], order: [300, 260], payment: [530, 130], ext: [760, 130], inventory: [530, 270], db: [530, 400] };
const BASE_EDGES: [Node, Node][] = [['gw', 'auth'], ['gw', 'order'], ['order', 'payment'], ['payment', 'ext'], ['order', 'inventory'], ['order', 'db']];

interface LogSpec {
  at: number; // ms after the span's start (negative = from end)
  level: LogLevel;
  svc: string;
  msg: string;
  noTrace?: boolean;
}
interface Scenario {
  id: string;
  title: string;
  symptom: string;
  nodes: Partial<Record<Node, FNode['state']>>;
  path: Node[]; // request path animated in the diagram
  slow?: Node; // packets crawl on the edge into this node
  traces: () => Trace[];
  logs: LogSpec[];
  metric: { title: string; unit?: string; series: { key: string; label: string; color: string; base: number; inc: number }[]; threshold?: number };
  look: string[];
  root: string;
  fix: string[];
}

const T = (spec: Parameters<typeof buildTrace>[0]) => buildTrace({ base: BASE_TIME + 25 * 60000, ...spec });

const SCENARIOS: Scenario[] = [
  {
    id: 'slow-payment', title: '1 · Slow external payment processor',
    symptom: 'Customers report that checkout hangs on "Processing payment…". p95 for POST /api/v1/orders is 3.9 s (SLO: 1 s). Error rate is normal.',
    nodes: { payment: 'warn', ext: 'error' }, path: ['gw', 'order', 'payment', 'ext'], slow: 'ext',
    traces: () => T({ seed: 161, title: 'POST /api/v1/orders (slow)', root: { service: 'api-gateway', name: 'POST /api/v1/orders', at: 0, dur: 3950, children: [
      { service: 'auth-service', name: 'POST /auth/validate', at: 20, dur: 50 },
      { service: 'order-service', name: 'POST /orders', at: 80, dur: 3800, children: [
        { service: 'payment-service', name: 'POST /payments/authorize', at: 180, dur: 3500, attrs: { 'server.address': 'api.payments.example', 'payment.processor.region': 'eu-west' } },
        { service: 'orders-db', name: 'INSERT shop.orders', kind: 'CLIENT', at: 3740, dur: 100 },
      ] },
    ] } }),
    logs: [
      { at: 0, level: 'INFO', svc: 'order-service', msg: 'Creating order ord-58213 for customer-58213' },
      { at: -1, level: 'WARN', svc: 'payment-service', msg: 'Slow response from api.payments.example: 3487 ms (threshold 1000 ms)' },
      { at: -1, level: 'INFO', svc: 'order-service', msg: 'Order ord-58213 created in 3800 ms' },
    ],
    metric: { title: 'p95 latency by service (ms)', series: [{ key: 'gw', label: 'api-gateway', color: '#38bdf8', base: 420, inc: 3900 }, { key: 'pay', label: 'payment-service', color: '#f472b6', base: 190, inc: 3500 }], threshold: 1000 },
    look: ['Self time per span: gateway 100 ms, auth 50 ms, order 200 ms, payment 3500 ms, DB 100 ms.', 'The payment span alone is 89% of the request. Everything else is normal.', 'Grouping slow traces by payment.processor.region shows all of them are eu-west.'],
    root: 'The external payment processor api.payments.example is answering slowly (3.5 s). Our services are healthy; they are waiting.',
    fix: ['Short term: show a clear "processing payment" state and open a ticket with the processor.', 'Add a circuit breaker and a per-dependency SLO; consider a secondary processor for failover.', 'Alert on processor latency (payment_client_duration_seconds) separately from our own latency.'],
  },
  {
    id: 'db-timeout', title: '2 · Database timeout',
    symptom: 'Alert: order-service 5xx ratio 4%. The "My orders" page fails intermittently with "Something went wrong".',
    nodes: { db: 'error', order: 'warn' }, path: ['gw', 'order', 'db'], slow: 'db',
    traces: () => T({ seed: 162, title: 'GET /api/v1/orders/history (500)', root: { service: 'api-gateway', name: 'GET /api/v1/orders/history', at: 0, dur: 3080, status: 'ERROR', msg: 'HTTP 500', attrs: { 'http.response.status_code': 500 }, children: [
      { service: 'auth-service', name: 'POST /auth/validate', at: 10, dur: 35 },
      { service: 'order-service', name: 'GET /orders/history', at: 50, dur: 3020, status: 'ERROR', msg: 'QueryTimeoutException', children: [
        { service: 'orders-db', name: 'SELECT shop.orders WHERE customer_id=?', kind: 'CLIENT', at: 60, dur: 3000, status: 'ERROR', msg: 'canceling statement due to statement timeout', attrs: { 'db.system': 'postgresql', 'db.query.text': 'SELECT * FROM shop.orders WHERE customer_id = ? ORDER BY created_at DESC' }, events: [{ at: 3060, name: 'exception', attrs: { 'exception.type': 'org.postgresql.util.PSQLException', 'exception.message': 'ERROR: canceling statement due to statement timeout' } }] },
      ] },
    ] } }),
    logs: [
      { at: 0, level: 'INFO', svc: 'order-service', msg: 'Fetching order history for customer-58213' },
      { at: -1, level: 'ERROR', svc: 'order-service', msg: 'org.postgresql.util.PSQLException: ERROR: canceling statement due to statement timeout (statement_timeout=3000ms)' },
      { at: -1, level: 'WARN', svc: 'order-service', msg: 'Slow query: SELECT * FROM shop.orders WHERE customer_id = ? took 3000 ms' },
    ],
    metric: { title: 'DB query p95 (ms)', series: [{ key: 'db', label: 'db_client_operation_duration p95', color: '#f5b83d', base: 30, inc: 3000 }], threshold: 1000 },
    look: ['The red DB span ends at exactly 3000 ms. A round number like that means a configured timeout, not natural slowness.', 'The span attribute db.query.text shows a full scan ORDER BY created_at for a business account with 48k orders.', 'The trace links to the ERROR log with the PSQLException.'],
    root: 'The orders table lost its (customer_id, created_at) index in a migration. Queries for customers with many orders scan the table and hit statement_timeout.',
    fix: ['Restore the index: CREATE INDEX CONCURRENTLY ON shop.orders (customer_id, created_at DESC).', 'Paginate the history (LIMIT 50) instead of loading every row.', 'Add a pre-deploy check comparing EXPLAIN plans for critical queries.'],
  },
  {
    id: 'unavailable', title: '3 · Unavailable downstream service',
    symptom: 'Checkout fails for everyone. The gateway returns 502. Inventory pods are restarting in a crash loop.',
    nodes: { inventory: 'error', order: 'warn', gw: 'warn' }, path: ['gw', 'order', 'inventory'],
    traces: () => T({ seed: 163, title: 'POST /api/v1/orders (502)', root: { service: 'api-gateway', name: 'POST /api/v1/orders', at: 0, dur: 75, status: 'ERROR', msg: 'HTTP 502', attrs: { 'http.response.status_code': 502 }, children: [
      { service: 'auth-service', name: 'POST /auth/validate', at: 5, dur: 32 },
      { service: 'order-service', name: 'POST /orders', at: 42, dur: 30, status: 'ERROR', msg: 'InventoryUnavailableException', children: [
        { service: 'order-service', name: 'POST inventory-service/reserve', kind: 'CLIENT', at: 46, dur: 4, status: 'ERROR', msg: 'Connection refused', attrs: { 'server.address': 'inventory-service', 'error.type': 'java.net.ConnectException' }, events: [{ at: 50, name: 'exception', attrs: { 'exception.type': 'java.net.ConnectException', 'exception.message': 'Connection refused: inventory-service:8080' } }] },
      ] },
    ] } }),
    logs: [
      { at: 0, level: 'INFO', svc: 'order-service', msg: 'Reserving stock for order ord-58213 (2 × SKU-2210)' },
      { at: -1, level: 'ERROR', svc: 'order-service', msg: 'java.net.ConnectException: Connection refused: inventory-service:8080' },
      { at: -1, level: 'ERROR', svc: 'api-gateway', msg: 'upstream order-service returned 500 → responding 502' },
      { at: -30000, level: 'ERROR', svc: 'inventory-service', msg: 'APPLICATION FAILED TO START: Failed to bind properties under spring.datasource.url', noTrace: true },
    ],
    metric: { title: 'Error ratio (%)', unit: '%', series: [{ key: 'err', label: 'api-gateway 5xx %', color: '#f0524d', base: 0.4, inc: 96 }], threshold: 2 },
    look: ['The trace is short (75 ms): it fails fast, so latency dashboards look fine.', 'The failing leaf is a CLIENT span from order-service. There is no inventory SERVER span at all, so the request never reached inventory-service.', 'Error propagates upward: inventory (connection refused) → order 500 → gateway 502. Fix the deepest red span first.', 'Inventory logs (no trace ID: the service never started) show the boot failure.'],
    root: 'A config change broke spring.datasource.url for inventory-service; pods crash at startup, so nothing listens on :8080.',
    fix: ['Roll back the config change.', 'Readiness probes plus maxUnavailable=0 so a broken release never replaces healthy pods.', 'Degrade gracefully: accept the order as "pending stock confirmation" and reconcile later, instead of returning a 500.'],
  },
  {
    id: 'retries', title: '4 · Retry storm',
    symptom: 'Payment processor latency got slightly worse, then the processor started rejecting us with 429 Too Many Requests. Our outbound call rate tripled while order traffic was flat.',
    nodes: { payment: 'warn', ext: 'error' }, path: ['gw', 'order', 'payment', 'ext'], slow: 'ext',
    traces: () => T({ seed: 164, title: 'POST /api/v1/orders (retries)', root: { service: 'api-gateway', name: 'POST /api/v1/orders', at: 0, dur: 3480, children: [
      { service: 'order-service', name: 'POST /orders', at: 10, dur: 3460, children: [
        { service: 'payment-service', name: 'POST /payments/authorize', at: 20, dur: 3440, children: [
          { service: 'payment-service', name: 'POST api.payments.example/charges', kind: 'CLIENT', at: 25, dur: 1000, status: 'ERROR', msg: 'Read timeout', attrs: { 'http.request.resend_count': 0 } },
          { service: 'payment-service', name: 'POST api.payments.example/charges', kind: 'CLIENT', at: 1125, dur: 1000, status: 'ERROR', msg: 'Read timeout', attrs: { 'http.request.resend_count': 1 } },
          { service: 'payment-service', name: 'POST api.payments.example/charges', kind: 'CLIENT', at: 2325, dur: 1120, attrs: { 'http.request.resend_count': 2 } },
        ] },
      ] },
    ] } }),
    logs: [
      { at: 0, level: 'WARN', svc: 'payment-service', msg: 'Read timeout: api.payments.example did not respond within 1000 ms (attempt 1/3)' },
      { at: 0, level: 'WARN', svc: 'payment-service', msg: 'Read timeout: api.payments.example did not respond within 1000 ms (attempt 2/3)' },
      { at: -1, level: 'INFO', svc: 'payment-service', msg: 'Payment authorized after 3 attempts' },
    ],
    metric: { title: 'Requests/s: incoming orders vs calls to the processor', series: [{ key: 'in', label: 'incoming orders/s', color: '#22d3ee', base: 20, inc: 0 }, { key: 'out', label: 'calls to processor/s', color: '#f0524d', base: 20, inc: 40 }] },
    look: ['Under one payment span there are three CLIENT spans to the same processor: attempts 0, 1, 2 (http.request.resend_count).', 'Each failed attempt is exactly 1000 ms (the timeout), with 100 ms then 200 ms gaps (backoff).', 'Metrics show outbound rate = 3 × inbound. The retries add load to an already slow processor.'],
    root: 'The timeout (1 s) is below the processor’s current p95, so most first attempts time out and are retried. Retries multiply load on the struggling processor and it starts rate-limiting.',
    fix: ['Retry budget: cap retries to ~10% of traffic, not 2 per request.', 'Exponential backoff with jitter, and always send an idempotency key so a retried charge can never bill the customer twice.', 'Set the timeout from the dependency’s real latency distribution, and use a circuit breaker.'],
  },
  {
    id: 'sequential', title: '5 · Sequential calls that should be parallel',
    symptom: 'The checkout summary page takes 1.3 s. Every dependency is fast (< 350 ms). Nothing is red.',
    nodes: { order: 'warn' }, path: ['gw', 'order', 'payment', 'inventory', 'db'],
    traces: () => [
      ...T({ seed: 165, title: 'BEFORE: GET /api/v1/checkout/summary (sequential)', root: { service: 'api-gateway', name: 'GET /api/v1/checkout/summary', at: 0, dur: 1310, children: [
        { service: 'order-service', name: 'GET /checkout/summary', at: 5, dur: 1300, children: [
          { service: 'payment-service', name: 'GET /payments/methods', at: 10, dur: 340 },
          { service: 'inventory-service', name: 'GET /inventory/availability', at: 355, dur: 310 },
          { service: 'orders-db', name: 'SELECT shop.addresses', kind: 'CLIENT', at: 670, dur: 300 },
          { service: 'orders-db', name: 'SELECT shop.promotions', kind: 'CLIENT', at: 975, dur: 320 },
        ] },
      ] } }),
      ...T({ seed: 166, title: 'AFTER: GET /api/v1/checkout/summary (parallel)', root: { service: 'api-gateway', name: 'GET /api/v1/checkout/summary', at: 0, dur: 360, children: [
        { service: 'order-service', name: 'GET /checkout/summary', at: 5, dur: 350, children: [
          { service: 'payment-service', name: 'GET /payments/methods', at: 10, dur: 340 },
          { service: 'inventory-service', name: 'GET /inventory/availability', at: 11, dur: 310 },
          { service: 'orders-db', name: 'SELECT shop.addresses', kind: 'CLIENT', at: 12, dur: 300 },
          { service: 'orders-db', name: 'SELECT shop.promotions', kind: 'CLIENT', at: 13, dur: 320 },
        ] },
      ] } }),
    ],
    logs: [{ at: 0, level: 'INFO', svc: 'order-service', msg: 'Building checkout summary for customer-58213' }, { at: -1, level: 'INFO', svc: 'order-service', msg: 'Checkout summary built in 1300 ms (4 dependencies)' }],
    metric: { title: 'Checkout summary p95 (ms)', series: [{ key: 'p', label: 'GET /api/v1/checkout/summary p95', color: '#22d3ee', base: 1310, inc: -950 }] },
    look: ['A staircase: each child starts exactly when the previous one ends.', 'The four calls do not depend on each other’s results.', 'The critical path is the sum of all four calls (~1.3 s). Run in parallel it would be the max (~340 ms).'],
    root: 'order-service calls independent dependencies one after another in a blocking loop. (The metric shows the latency drop after the fix.)',
    fix: ['Fan out with CompletableFuture.allOf / reactive zip, using a context-propagating executor so the child spans keep their parent.', 'Set an overall deadline and per-call timeouts.', 'Compare the BEFORE and AFTER traces side by side.'],
  },
  {
    id: 'missing', title: '6 · Missing spans (uninstrumented service)',
    symptom: 'Returns are slow (2.1 s). The trace shows Order Service being slow, but Order Service’s code is trivial.',
    nodes: { inventory: 'dim', order: 'warn' }, path: ['gw', 'order', 'inventory'], slow: 'inventory',
    traces: () => T({ seed: 167, title: 'POST /api/v1/returns', root: { service: 'api-gateway', name: 'POST /api/v1/returns', at: 0, dur: 2150, children: [
      { service: 'auth-service', name: 'POST /auth/validate', at: 5, dur: 38 },
      { service: 'order-service', name: 'POST /returns', at: 50, dur: 2090, events: [{ at: 120, name: 'inventory.request.sent' }, { at: 2060, name: 'inventory.response.received' }], children: [
        { service: 'orders-db', name: 'INSERT shop.returns', kind: 'CLIENT', at: 2070, dur: 50 },
      ] },
    ] } }),
    logs: [
      { at: 0, level: 'INFO', svc: 'order-service', msg: 'Processing return for order ord-58213: restocking via inventory-service' },
      { at: 900, level: 'WARN', svc: 'inventory-service', msg: 'Warehouse stock lookup slow for SKU-2210: 1800 ms', noTrace: true },
      { at: -1, level: 'INFO', svc: 'order-service', msg: 'Return accepted' },
    ],
    metric: { title: 'Returns p95 (ms)', series: [{ key: 'p', label: 'POST /api/v1/returns p95', color: '#22d3ee', base: 300, inc: 1850 }] },
    look: ['order-service has ~1.9 s of self time and no child span explains it.', 'Its own events (inventory.request.sent → inventory.response.received) show the time is spent waiting on inventory-service.', 'Inventory logs have no trace_id: the service has no tracing agent, and the HTTP client call is not recorded either.'],
    root: 'inventory-service is not instrumented, and order-service uses an HTTP client library the agent does not support. The time is real but invisible: the warehouse stock lookup is slow.',
    fix: ['Attach the OTel Java agent to inventory-service.', 'Use a supported HTTP client, or wrap the call in a manual CLIENT span.', 'Track trace coverage: the % of services and client libraries that emit spans.'],
  },
  {
    id: 'lost-context', title: '7 · Context lost between services',
    symptom: 'Order traces look short and end at order-service. In the tracing UI there are many tiny one-service traces for payment-service.',
    nodes: { payment: 'error' }, path: ['gw', 'order', 'payment', 'ext'],
    traces: () => {
      const other = '7e2d1c0b9a8f4e3d2c1b0a9f8e7d6c5b';
      return T({ seed: 168, title: 'POST /api/v1/orders', root: { service: 'api-gateway', name: 'POST /api/v1/orders', at: 0, dur: 980, children: [
        { service: 'order-service', name: 'POST /orders', at: 10, dur: 960, children: [
          { service: 'order-service', name: 'POST payment-service/authorize', kind: 'CLIENT', at: 20, dur: 900 },
          { service: 'payment-service', name: 'POST /payments/authorize', at: 30, dur: 880, traceId: other, children: [{ service: 'payment-service', name: 'POST api.payments.example/charges', kind: 'CLIENT', at: 40, dur: 850 }] },
        ] },
      ] } });
    },
    logs: [
      { at: 0, level: 'INFO', svc: 'order-service', msg: 'Calling payment-service' },
      { at: 0, level: 'INFO', svc: 'payment-service', msg: 'No traceparent header found on incoming request – starting new trace' },
    ],
    metric: { title: 'Traces/s seen by the backend', series: [{ key: 'tr', label: 'distinct trace IDs/s', color: '#a78bfa', base: 20, inc: 20 }] },
    look: ['order-service has a CLIENT span to payment-service, but no matching SERVER span in the same trace.', 'payment-service spans appear as the roots of separate traces (the second waterfall).', 'payment-service logs say no traceparent arrived, yet order-service sent it. Something in between, or payment-service’s extract step, dropped it.'],
    root: 'payment-service was moved to a new Netty-based framework that the agent version in use does not instrument, so the incoming traceparent is never extracted.',
    fix: ['Upgrade the OTel agent, or add a manual extract: propagator.extract(Context.current(), request, getter).', 'Add a test: send a known traceparent and assert the response span has that trace ID.', 'Alert on the "root spans from internal services" ratio.'],
  },
  {
    id: 'slow-success', title: '8 · Slow but successful (no errors)',
    symptom: 'No errors anywhere, all HTTP 2xx. Yet some customers see 2–3 s responses every few seconds. Error-rate alerts are silent.',
    nodes: { order: 'warn' }, path: ['gw', 'order', 'db'],
    traces: () => T({ seed: 169, title: 'POST /api/v1/orders (GC pause)', root: { service: 'api-gateway', name: 'POST /api/v1/orders', at: 0, dur: 2720, children: [
      { service: 'auth-service', name: 'POST /auth/validate', at: 5, dur: 40 },
      { service: 'order-service', name: 'POST /orders', at: 50, dur: 2660, events: [{ at: 300, name: 'jvm.gc.pause', attrs: { 'gc.name': 'G1 Old Generation', 'gc.pause_ms': 2200 } }], children: [
        { service: 'payment-service', name: 'POST /payments/authorize', at: 60, dur: 210 },
        { service: 'orders-db', name: 'INSERT shop.orders', kind: 'CLIENT', at: 2520, dur: 30 },
      ] },
    ] } }),
    logs: [
      { at: 250, level: 'WARN', svc: 'order-service', msg: '[gc] Pause Full (G1 Compaction Pause) 3891M->3702M(4096M) 2201.334ms', noTrace: true },
      { at: -1, level: 'INFO', svc: 'order-service', msg: 'Order ord-58213 created' },
    ],
    metric: { title: 'order-service heap used (%) & GC pause (ms/s)', series: [{ key: 'heap', label: 'heap %', color: '#a78bfa', base: 60, inc: 35 }, { key: 'gc', label: 'gc ms/s', color: '#f472b6', base: 5, inc: 180 }] },
    look: ['Every span is OK; this only shows up on a latency view (p99) or in trace search sorted by duration.', 'order-service has a 2.2 s gap between the payment call and the DB insert, with a jvm.gc.pause event inside it.', 'Same time window: heap is at 95% and GC pause ms/s spikes; the GC log line has no trace ID because GC is not tied to a request.'],
    root: 'An in-memory product cache in order-service grows without bounds; old-gen fills up and G1 falls back to stop-the-world full GCs that freeze every in-flight request.',
    fix: ['Bound the cache (maximumSize, expireAfterWrite) and take a heap dump to confirm.', 'Alert on latency SLO and heap-after-GC, not only on errors.', 'Correlate: always add GC pause events or metrics next to trace views.'],
  },
];

function buildLogs(sc: Scenario, traces: Trace[]): LogRecord[] {
  const spans = traces.flatMap((t) => t.spans);
  return sc.logs.map((l, i) => {
    const sp = spans.find((s) => s.service === l.svc) ?? spans[0];
    const ts = l.at < 0 && l.at > -2 ? sp.start + sp.duration : l.at < 0 ? sp.start + l.at : sp.start + l.at;
    return {
      id: i, ts, level: l.level, service: l.svc, host: SERVICE_INFO[l.svc as keyof typeof SERVICE_INFO]?.instances[0] ?? l.svc, env: 'demo', message: l.msg,
      traceId: l.noTrace || sp.service !== l.svc ? undefined : sp.traceId, spanId: l.noTrace || sp.service !== l.svc ? undefined : sp.spanId, attributes: {},
    };
  }).sort((a, b) => a.ts - b.ts);
}

function metricData(sc: Scenario) {
  const rng = new Rng(sc.id.length * 31);
  const start = BASE_TIME + 10 * 60000;
  return Array.from({ length: 40 }, (_, i) => {
    const row: Record<string, number> = { t: start + i * 30000 };
    for (const s of sc.metric.series) {
      const ramp = i < 20 ? 0 : Math.min(1, (i - 19) / 3);
      const v = s.base + s.inc * ramp;
      row[s.key] = Math.max(0, v * (1 + rng.normal() * 0.05));
    }
    return row;
  });
}

function Flow({ sc }: { sc: Scenario }) {
  const t = useLoop(sc.slow ? 5000 : 3000).t;
  const nodes: FNode[] = (Object.keys(POS) as Node[]).map((n) => ({ id: n, x: POS[n][0], y: POS[n][1], w: 160, label: SERVICE_INFO[NODE_SVC[n]].label.replace(' (PostgreSQL)', ''), color: SERVICE_INFO[NODE_SVC[n]].color, state: sc.nodes[n] ?? (sc.path.includes(n) ? 'done' : 'idle'), badge: sc.nodes[n] === 'error' ? 'problem' : sc.nodes[n] === 'dim' ? 'no spans' : undefined, badgeColor: sc.nodes[n] === 'dim' ? '#64748b' : '#f0524d' }));
  const edges: FEdge[] = BASE_EDGES.map(([a, b]) => ({ from: a, to: b, dashed: sc.id === 'lost-context' && b === 'payment', color: sc.id === 'lost-context' && b === 'payment' ? '#f0524d' : undefined }));
  // walk the path: each hop gets an equal share of the loop, except the slow hop which gets 60%
  const fixedHops = sc.path.slice(1).map((to, i) => {
    const from = sc.path[i];
    return BASE_EDGES.some(([x, y]) => x === from && y === to) ? { from, to } : { from: 'order' as Node, to };
  });
  const weights = fixedHops.map((h) => (h.to === sc.slow ? 4 : 1));
  const total = weights.reduce((a, b) => a + b, 0);
  let acc = 0;
  const packets: FPacket[] = [];
  fixedHops.forEach((h, i) => {
    const a = acc / total;
    acc += weights[i];
    const b = acc / total;
    if (t >= a && t < b) packets.push({ from: h.from, to: h.to, p: (t - a) / (b - a), color: h.to === sc.slow ? '#f5b83d' : sc.nodes[h.to] === 'error' ? '#f0524d' : '#22d3ee', label: h.to === sc.slow ? 'waiting…' : undefined });
  });
  return <SvgFlow nodes={nodes} edges={edges} packets={packets} width={860} height={460} />;
}

function ScenarioView({ sc }: { sc: Scenario }) {
  const traces = useMemo(() => sc.traces(), [sc]);
  const logs = useMemo(() => buildLogs(sc, traces), [sc, traces]);
  const data = useMemo(() => metricData(sc), [sc]);
  const [reveal, setReveal] = useState(false);
  const { markExperiment } = useProgress();
  return (
    <div className="space-y-3">
      <div className="card border-warn/40 p-3 text-[13px]"><Badge tone="warn">Symptom</Badge> <span className="ml-1">{sc.symptom}</span></div>
      <div className="grid gap-3 xl:grid-cols-2">
        <div className="card p-2"><div className="label px-1">Architecture & request flow</div><Flow sc={sc} /></div>
        <div className="space-y-3 min-w-0">
          <TimeChart title={`Metrics · ${sc.metric.title}`} data={data} series={sc.metric.series.map((s) => ({ key: s.key, label: s.label, color: s.color }))} unit={sc.metric.unit} threshold={sc.metric.threshold} height={170} digits={0} marker={data[20].t} />
          <LogTerminal logs={logs} height={190} title="Logs (linked by trace_id)" />
        </div>
      </div>
      {traces.map((t) => {
        const s = summarize(t);
        return (
          <div key={t.traceId}>
            <div className="mb-1 text-[12px] text-muted"><b className="text-ink">{t.title}</b> · trace <span className="mono">{t.traceId.slice(0, 16)}…</span> · {fmtMs(s.duration)} · {t.spans.length} spans</div>
            <TraceWaterfall trace={t} defaultCritical />
          </div>
        );
      })}
      <div className="card p-4">
        <div className="label mb-2">Troubleshooting walk-through</div>
        <ol className="list-decimal pl-5 space-y-1 text-[13px]">{sc.look.map((l) => <li key={l}>{l}</li>)}</ol>
        {!reveal ? (
          <button className="btn btn-primary mt-3" onClick={() => { setReveal(true); markExperiment('trace-scenarios'); }}>Reveal root cause & fix</button>
        ) : (
          <div className="mt-3 grid gap-3 md:grid-cols-2">
            <Callout kind="warn" title="Root cause">{sc.root}</Callout>
            <Callout kind="tip" title="Fix">
              <ul className="list-disc pl-4 space-y-1">{sc.fix.map((f) => <li key={f}>{f}</li>)}</ul>
            </Callout>
          </div>
        )}
      </div>
    </div>
  );
}

export default function TraceTroubleshooting() {
  const [id, setId] = useState(SCENARIOS[0].id);
  const sc = SCENARIOS.find((s) => s.id === id)!;
  return (
    <div>
      <SectionTitle>A method for trace-driven troubleshooting</SectionTitle>
      <div className="grid gap-2 md:grid-cols-5 text-[12.5px]">
        {[
          ['1. Scope', 'From the alert/metric: which endpoint, since when, what share of requests?'],
          ['2. Find exemplars', 'Search traces: that endpoint, duration > SLO, or status = error, in that time window.'],
          ['3. Read the waterfall', 'Follow the critical path; find the span with the largest self time or the deepest error.'],
          ['4. Correlate', 'Jump to that span’s logs (trace_id) and its service/host metrics.'],
          ['5. Confirm', 'Compare with a fast or healthy trace. Is the pattern in all slow traces, or just one?'],
        ].map(([t, d]) => (
          <div key={t} className="card p-3"><div className="font-semibold text-accent">{t}</div><div className="text-muted mt-0.5">{d}</div></div>
        ))}
      </div>

      <SectionTitle sub="Each scenario has an architecture flow, metrics, logs and the trace(s). Investigate first, then reveal the answer.">Lab: eight production scenarios</SectionTitle>
      <SimNote />
      <div className="my-3 flex flex-wrap gap-1.5">
        {SCENARIOS.map((s) => (
          <button key={s.id} className={`btn btn-sm ${id === s.id ? 'btn-active' : ''}`} onClick={() => setId(s.id)}>{s.title}</button>
        ))}
      </div>
      <ScenarioView key={sc.id} sc={sc} />
    </div>
  );
}
