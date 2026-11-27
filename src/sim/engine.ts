/**
 * ─────────────────────────────────────────────────────────────────────────────
 *  SHARED TELEMETRY ENGINE
 * ─────────────────────────────────────────────────────────────────────────────
 * One simulated request → one set of spans. Logs and metrics are *derived from
 * those same spans*, never generated independently. That is what keeps every
 * view in the lab consistent: the slow span in the waterfall is the same event
 * as the WARN log in the log explorer and the latency spike on the dashboard.
 *
 * Simulated architecture: a fictional online shop. Owned services are
 * instrumented with OpenTelemetry; the database, cache, queue and the external
 * payment processor are "virtual" (they appear only through client spans).
 *
 *   customer → api-gateway ─┬─► auth-service
 *                           └─► order-service ─┬─► cache (Redis)                 price lookup
 *                                              ├─► payment-service ─► payment processor (3rd party)
 *                                              ├─► inventory-service             (in parallel with payment)
 *                                              ├─► orders-db (PostgreSQL)        (after both return)
 *                                              └─► kafka "order-events" ─► notification-service (async)
 *
 * All timestamps are simulated ("sim time"), starting at BASE_TIME.
 */
import { Rng } from './rng';
import type { Attrs, LogLevel, LogRecord, Series, Span, Trace, Labels } from './types';

export const BASE_TIME = Date.UTC(2026, 10, 26, 10, 0, 0);

export type ServiceId =
  | 'api-gateway'
  | 'auth-service'
  | 'order-service'
  | 'payment-service'
  | 'inventory-service'
  | 'orders-db'
  | 'payment-processor'
  | 'kafka'
  | 'cache'
  | 'notification-service';

export const SERVICE_INFO: Record<ServiceId, { label: string; color: string; instances: string[]; tech: string; virtual?: boolean }> = {
  'api-gateway': { label: 'API Gateway', color: '#38bdf8', instances: ['api-gateway-0'], tech: 'Envoy / Go' },
  'auth-service': { label: 'Authentication Service', color: '#a78bfa', instances: ['auth-service-0'], tech: 'Java 21 · Spring Boot' },
  'order-service': { label: 'Order Service', color: '#22d3ee', instances: ['order-service-0', 'order-service-1'], tech: 'Java 21 · Spring Boot' },
  'payment-service': { label: 'Payment Service', color: '#f472b6', instances: ['payment-service-0', 'payment-service-1'], tech: 'Java 21 · Spring Boot' },
  'inventory-service': { label: 'Inventory Service', color: '#2fbf71', instances: ['inventory-service-0'], tech: 'Java 21 · Spring Boot' },
  'orders-db': { label: 'Orders DB (PostgreSQL)', color: '#f5b83d', instances: ['orders-db-primary'], tech: 'PostgreSQL 16', virtual: true },
  'payment-processor': { label: 'Payment Processor', color: '#fb7185', instances: ['api.payments.example'], tech: '3rd-party HTTPS', virtual: true },
  kafka: { label: 'Message Queue (Kafka)', color: '#94a3b8', instances: ['kafka-0'], tech: 'Apache Kafka · topic order-events', virtual: true },
  cache: { label: 'Cache (Redis)', color: '#e879f9', instances: ['cache-0'], tech: 'Redis 7', virtual: true },
  'notification-service': { label: 'Notification Service', color: '#2dd4bf', instances: ['notification-service-0'], tech: 'Java 21 · Kafka consumer' },
};

export const OWNED_SERVICES: ServiceId[] = ['api-gateway', 'auth-service', 'order-service', 'payment-service', 'inventory-service', 'notification-service'];

export interface Faults {
  /** the external payment processor refuses every connection */
  paymentDown?: boolean;
  /** inventory-service returns 503 */
  inventoryDown?: boolean;
  /** the log agent (Fluent Bit) on these services has crashed: their logs never reach the backend */
  collectorDown?: ServiceId[];
  /** payment-service does not extract the incoming traceparent → it starts a brand new trace */
  contextLoss?: boolean;
  /** inventory-service has no tracing agent: it produces no spans at all */
  inventoryUninstrumented?: boolean;
}

export interface SimConfig {
  rps: number; // incoming requests per second at the gateway
  gatewayMs: number; // self time per service (ms)
  authMs: number;
  orderMs: number;
  paymentMs: number; // response time of the external payment processor
  inventoryMs: number;
  dbMs: number;
  errorPct: number; // % of order-service requests that fail with an application exception
  paymentErrorPct: number; // % of payment-processor attempts that return HTTP 503
  paymentTimeoutMs: number; // HTTP client timeout used by payment-service
  retries: number; // max retries on a failed payment-processor attempt
  cpuPct: number; // baseline CPU of order-service pods
  memoryPct: number; // JVM heap occupancy of order-service
  dbPoolSize: number; // HikariCP maximumPoolSize
  asyncEvents: boolean; // publish a Kafka event per order
  consumerRate: number; // notification-service messages/second
  faults: Faults;
  /** deployed versions (shown in span resources) */
  versions?: Partial<Record<ServiceId, string>>;
}

export const DEFAULT_CONFIG: SimConfig = {
  rps: 20,
  gatewayMs: 6,
  authMs: 35,
  orderMs: 40,
  paymentMs: 180,
  inventoryMs: 45,
  dbMs: 25,
  errorPct: 0.5,
  paymentErrorPct: 1,
  paymentTimeoutMs: 3000,
  retries: 2,
  cpuPct: 35,
  memoryPct: 55,
  dbPoolSize: 20,
  asyncEvents: false,
  consumerRate: 60,
  faults: {},
};

export const DB_POOL_TIMEOUT_MS = 3000;
export const MAX_THREADS = 200;
export const HIST_BUCKETS = [0.05, 0.1, 0.25, 0.5, 1, 2.5, 5, 10];

/* ───────────────────────── derived engine state ───────────────────────── */

export interface EngineState {
  cpu: number; // effective order-service CPU %
  cpuFactor: number; // latency multiplier due to CPU saturation
  heap: number; // heap %
  gcProb: number; // probability a request is hit by a GC pause
  gcPauseMs: number; // typical pause length
  dbDemand: number; // concurrent connections wanted (Little's law)
  dbActive: number;
  dbPending: number;
  dbWaitMs: number; // expected wait to borrow a connection
  threadsBusy: number; // per order-service pod
  acceptQueueMs: number; // queueing before a Tomcat worker thread is free
  queueDepth: number; // kafka consumer lag
  queueWaitMs: number;
}

export function deriveState(cfg: SimConfig, prev: { orderLatencyMs: number; queueDepth: number }): EngineState {
  const cpu = Math.min(100, cfg.cpuPct + cfg.rps * 0.12);
  const over = Math.max(0, cpu - 70) / 30;
  const cpuFactor = 1 + over * over * 3; // 1× up to 4× when CPU pegged at 100%
  const heap = Math.min(100, cfg.memoryPct);
  const hp = Math.max(0, heap - 75) / 25;
  const gcProb = heap < 75 ? 0.02 : 0.05 + hp * 0.5;
  const gcPauseMs = heap < 75 ? 8 : 20 + hp * hp * 900;
  // Little's law: concurrency = arrival rate × time each request holds a connection
  const dbDemand = (cfg.rps * (cfg.dbMs + 4)) / 1000;
  const dbActive = Math.min(cfg.dbPoolSize, dbDemand);
  const dbPending = Math.max(0, dbDemand - cfg.dbPoolSize);
  const dbWaitMs = dbPending > 0 ? Math.min(DB_POOL_TIMEOUT_MS * 1.4, (dbPending / cfg.dbPoolSize) * cfg.dbMs * 40 + 150) : 0;
  const pods = SERVICE_INFO['order-service'].instances.length;
  const threadsBusy = ((cfg.rps / pods) * prev.orderLatencyMs) / 1000;
  const acceptQueueMs = threadsBusy > MAX_THREADS ? Math.min(8000, (threadsBusy / MAX_THREADS - 1) * prev.orderLatencyMs) : 0;
  const queueDepth = prev.queueDepth;
  const queueWaitMs = cfg.consumerRate > 0 ? (queueDepth / cfg.consumerRate) * 1000 : 0;
  return { cpu, cpuFactor, heap, gcProb, gcPauseMs, dbDemand, dbActive, dbPending, dbWaitMs, threadsBusy: Math.min(threadsBusy, MAX_THREADS), acceptQueueMs, queueDepth, queueWaitMs };
}

/* ───────────────────────── one request ───────────────────────── */

export interface RequestResult {
  requestId: string;
  traceId: string; // the trace started at the gateway
  extraTraceIds: string[]; // traces accidentally started downstream (context loss)
  start: number;
  end: number;
  status: number;
  spans: Span[];
  logs: Omit<LogRecord, 'id'>[];
  orderId: string;
  sku: string;
  customerId: string;
  instance: string; // order-service pod
  paymentAttempts: { outcome: 'success' | 'timeout' | 'error' | 'refused'; ms: number }[];
  dbWaitMs: number;
  gcPauseMs: number;
}

/** fictional product catalogue */
export const PRODUCTS: Record<string, string> = {
  'SKU-1042': 'Trail Running Shoes',
  'SKU-2210': 'Wireless Headphones',
  'SKU-3307': 'Coffee Grinder',
  'SKU-4471': 'Desk Lamp',
  'SKU-5150': 'Yoga Mat',
  'SKU-6019': 'Water Bottle',
};
const SKUS = Object.keys(PRODUCTS);
export const ORDER_ROUTE = 'POST /api/v1/orders';

function resource(service: ServiceId, instance: string, cfg?: SimConfig): Attrs {
  const info = SERVICE_INFO[service];
  return {
    'service.name': service,
    'service.version': cfg?.versions?.[service] ?? (service === 'order-service' ? '4.12.3' : '2.8.0'),
    'service.instance.id': instance,
    'deployment.environment': 'demo',
    'host.name': instance,
    'telemetry.sdk.name': 'opentelemetry',
    'telemetry.sdk.language': info.tech.startsWith('Java') ? 'java' : 'go',
    'k8s.namespace.name': 'shop',
  };
}

export function simulateRequest(cfg: SimConfig, st: EngineState, rng: Rng, start: number, seq: number): RequestResult {
  const f = cfg.faults;
  const traceId = rng.traceId();
  const requestId = `req-${rng.hex(8)}`;
  const sku = rng.pick(SKUS);
  const qty = rng.int(1, 3);
  const orderId = `ord-${rng.int(100000, 999999)}`;
  const customerId = `c-${rng.int(10000, 99999)}`;
  const spans: Span[] = [];
  const logs: Omit<LogRecord, 'id'>[] = [];
  const extraTraceIds: string[] = [];
  const orderInst = SERVICE_INFO['order-service'].instances[seq % 2];
  const paymentInst = SERVICE_INFO['payment-service'].instances[(seq >> 1) % 2];

  const log = (ts: number, level: LogLevel, service: ServiceId, host: string, message: string, span?: Span, attrs: Attrs = {}, logger?: string) => {
    logs.push({
      ts,
      level,
      service,
      host,
      env: 'demo',
      logger: logger ?? (service === 'api-gateway' ? 'access' : `com.example.shop.${service.split('-')[0]}`),
      message,
      traceId: span?.traceId,
      spanId: span?.spanId,
      requestId,
      attributes: attrs,
    });
  };

  const mk = (p: Partial<Span> & Pick<Span, 'service' | 'name' | 'kind' | 'start'>, inst: string): Span => ({
    traceId,
    spanId: rng.spanId(),
    duration: 0,
    status: 'UNSET',
    attributes: {},
    events: [],
    links: [],
    resource: resource(p.service as ServiceId, inst, cfg),
    ...p,
  });

  /* 1. API Gateway (root span) */
  const gw = mk({ service: 'api-gateway', name: ORDER_ROUTE, kind: 'SERVER', start }, 'api-gateway-0');
  gw.attributes = { 'http.request.method': 'POST', 'url.path': '/api/v1/orders', 'http.route': '/api/v1/orders', 'client.address': `203.0.113.${rng.int(2, 250)}`, 'user_agent.original': 'ShopApp/5.2 (iOS 18)', 'http.request.header.x-request-id': requestId };
  spans.push(gw);
  const gwSelf = rng.latency(cfg.gatewayMs, 0.2);
  let t = start + gwSelf * 0.6;
  log(start + 0.2, 'DEBUG', 'api-gateway', 'api-gateway-0', 'Incoming request POST /api/v1/orders', gw, { 'client.address': gw.attributes['client.address'] });

  /* 2. Authentication service */
  const auth = mk({ service: 'auth-service', name: 'POST /internal/auth/validate', kind: 'SERVER', start: t + 0.4, parentSpanId: gw.spanId }, 'auth-service-0');
  auth.duration = rng.latency(cfg.authMs, 0.2);
  auth.status = 'OK';
  auth.attributes = { 'http.request.method': 'POST', 'http.route': '/internal/auth/validate', 'http.response.status_code': 200, 'enduser.id': customerId, 'auth.token.type': 'JWT' };
  spans.push(auth);
  log(auth.start + auth.duration * 0.8, 'INFO', 'auth-service', 'auth-service-0', `Token validated for customer ${customerId}`, auth, { 'enduser.id': customerId });
  t = auth.start + auth.duration + 0.4;

  /* 3. Order service (may wait in the Tomcat accept queue when threads are exhausted) */
  const orderStart = t + st.acceptQueueMs * rng.range(0.7, 1.3);
  const order = mk({ service: 'order-service', name: ORDER_ROUTE, kind: 'SERVER', start: orderStart, parentSpanId: gw.spanId }, orderInst);
  order.attributes = { 'http.request.method': 'POST', 'http.route': '/api/v1/orders', 'order.id': orderId, 'order.item.sku': sku, 'order.item.quantity': qty, 'enduser.id': customerId, 'thread.name': `http-nio-8080-exec-${rng.int(1, 200)}` };
  spans.push(order);
  if (st.acceptQueueMs > 0) {
    log(orderStart - 1, 'WARN', 'order-service', orderInst, `Request waited ${Math.round(orderStart - t)} ms for a free worker thread (busy=${MAX_THREADS}/${MAX_THREADS})`, gw, { 'tomcat.threads.busy': MAX_THREADS }, 'org.apache.tomcat.util.threads');
  }
  const orderSelf = rng.latency(cfg.orderMs, 0.25) * st.cpuFactor;
  log(orderStart + 1, 'INFO', 'order-service', orderInst, `Creating order ${orderId}: ${qty} × ${sku} (${PRODUCTS[sku]}) for customer ${customerId}`, order, { 'order.id': orderId });

  /* 3a. Price lookup in the Redis cache (inside the order service's own work) */
  const cache = mk({ service: 'order-service', name: 'GET product-price', kind: 'CLIENT', start: orderStart + 1.5, parentSpanId: order.spanId }, orderInst);
  const hit = rng.chance(0.92);
  cache.duration = rng.latency(hit ? 0.9 : 1.6, 0.3);
  cache.attributes = { 'db.system': 'redis', 'db.operation.name': 'GET', 'db.query.text': `GET price:${sku}`, 'cache.hit': hit, 'server.address': 'cache-0', 'peer.service': 'cache' };
  spans.push(cache);

  let ct = orderStart + orderSelf * 0.5;
  let status = 200;
  let errMsg = '';

  /* 3b. Application exception (errorPct) */
  if (rng.chance(cfg.errorPct / 100)) {
    status = 500;
    errMsg = 'java.lang.IllegalStateException: Shopping cart not found';
    order.events.push({ time: ct, name: 'exception', attributes: { 'exception.type': 'java.lang.IllegalStateException', 'exception.message': 'Shopping cart not found', 'exception.stacktrace': 'at com.example.shop.order.OrderService.loadCart(OrderService.java:88)' } });
    log(ct, 'ERROR', 'order-service', orderInst, `Unhandled exception while creating order ${orderId}: ${errMsg}`, order, { 'exception.type': 'java.lang.IllegalStateException' });
  }

  /* 3c. Parallel calls: payment-service and inventory-service */
  const paymentAttempts: RequestResult['paymentAttempts'] = [];
  let payEnd = ct;
  let inventoryEnd = ct;
  let paymentFailed = false;
  if (status === 200) {
    // ---- payment-service → external payment processor ----
    const lost = !!f.contextLoss;
    const payTraceId = lost ? rng.traceId() : traceId;
    if (lost) extraTraceIds.push(payTraceId);
    const pay = mk({ service: 'payment-service', name: 'POST /internal/payments/authorize', kind: 'SERVER', start: ct + 0.8, parentSpanId: lost ? undefined : order.spanId, traceId: payTraceId }, paymentInst);
    pay.attributes = { 'http.request.method': 'POST', 'http.route': '/internal/payments/authorize', 'order.id': orderId, 'payment.method': 'card' };
    spans.push(pay);
    if (lost) log(pay.start + 0.1, 'DEBUG', 'payment-service', paymentInst, 'No traceparent header found on incoming request – starting new trace', pay, {}, 'io.opentelemetry.context');
    let pt = pay.start + 2;
    const maxAttempts = 1 + Math.max(0, cfg.retries);
    for (let a = 1; a <= maxAttempts; a++) {
      const ext = mk({ service: 'payment-service', name: 'POST https://api.payments.example/v1/charges', kind: 'CLIENT', start: pt, parentSpanId: pay.spanId, traceId: payTraceId }, paymentInst);
      ext.attributes = { 'http.request.method': 'POST', 'server.address': 'api.payments.example', 'url.full': 'https://api.payments.example/v1/charges', 'peer.service': 'payment-processor', 'http.request.resend_count': a - 1 };
      spans.push(ext);
      let outcome: RequestResult['paymentAttempts'][number]['outcome'];
      if (f.paymentDown) {
        ext.duration = rng.latency(4, 0.3);
        outcome = 'refused';
      } else if (rng.chance(cfg.paymentErrorPct / 100)) {
        ext.duration = rng.latency(30, 0.3);
        outcome = 'error';
      } else {
        const lat = rng.latency(cfg.paymentMs, 0.3);
        if (lat >= cfg.paymentTimeoutMs) {
          ext.duration = cfg.paymentTimeoutMs;
          outcome = 'timeout';
        } else {
          ext.duration = lat;
          outcome = 'success';
        }
      }
      paymentAttempts.push({ outcome, ms: ext.duration });
      const end = ext.start + ext.duration;
      if (outcome === 'success') {
        ext.status = 'UNSET';
        ext.attributes['http.response.status_code'] = 201;
        if (ext.duration > 2000) log(end, 'WARN', 'payment-service', paymentInst, `Slow response from api.payments.example: ${Math.round(ext.duration)} ms (threshold 2000 ms)`, ext, { duration_ms: Math.round(ext.duration) });
        pt = end;
        break;
      }
      ext.status = 'ERROR';
      if (outcome === 'timeout') {
        ext.statusMessage = `Read timed out after ${cfg.paymentTimeoutMs} ms`;
        ext.attributes['error.type'] = 'java.net.SocketTimeoutException';
        ext.events.push({ time: end, name: 'exception', attributes: { 'exception.type': 'java.net.SocketTimeoutException', 'exception.message': 'Read timed out' } });
        log(end, 'WARN', 'payment-service', paymentInst, `Read timeout: api.payments.example did not respond within ${cfg.paymentTimeoutMs} ms (attempt ${a}/${maxAttempts})`, ext, { attempt: a });
      } else if (outcome === 'refused') {
        ext.statusMessage = 'Connection refused';
        ext.attributes['error.type'] = 'java.net.ConnectException';
        ext.events.push({ time: end, name: 'exception', attributes: { 'exception.type': 'java.net.ConnectException', 'exception.message': 'Connection refused' } });
        log(end, 'ERROR', 'payment-service', paymentInst, `Connection refused: api.payments.example:443 (attempt ${a}/${maxAttempts})`, ext, { attempt: a });
      } else {
        ext.statusMessage = 'HTTP 503 Service Unavailable';
        ext.attributes['http.response.status_code'] = 503;
        ext.attributes['error.type'] = '503';
        log(end, 'WARN', 'payment-service', paymentInst, `Payment processor returned HTTP 503 (attempt ${a}/${maxAttempts})`, ext, { attempt: a, 'http.response.status_code': 503 });
      }
      if (a < maxAttempts) {
        const backoff = 100 * 2 ** (a - 1);
        log(end + 0.5, 'INFO', 'payment-service', paymentInst, `Retrying payment authorization in ${backoff} ms (attempt ${a + 1}/${maxAttempts})`, pay, { backoff_ms: backoff });
        pt = end + backoff;
      } else {
        pt = end;
        paymentFailed = true;
      }
    }
    pay.duration = pt + 2 - pay.start;
    if (paymentFailed) {
      pay.status = 'ERROR';
      pay.statusMessage = `Payment processor unavailable after ${maxAttempts} attempt(s)`;
      pay.attributes['http.response.status_code'] = 502;
      log(pay.start + pay.duration, 'ERROR', 'payment-service', paymentInst, `Payment authorization failed after ${maxAttempts} attempt(s) – returning 502`, pay, { attempts: maxAttempts });
    } else {
      pay.status = 'OK';
      pay.attributes['http.response.status_code'] = 200;
      log(pay.start + pay.duration - 0.5, 'INFO', 'payment-service', paymentInst, `Payment authorized for order ${orderId} in ${Math.round(pay.duration)} ms`, pay);
    }
    payEnd = pay.start + pay.duration + 0.8;

    // ---- inventory-service (in parallel) ----
    const iStart = ct + 1.1;
    const iDur = f.inventoryDown ? rng.latency(8, 0.3) : rng.latency(cfg.inventoryMs, 0.2);
    if (!f.inventoryUninstrumented) {
      const inv = mk({ service: 'inventory-service', name: 'POST /internal/inventory/reserve', kind: 'SERVER', start: iStart, parentSpanId: order.spanId }, 'inventory-service-0');
      inv.duration = iDur;
      inv.status = f.inventoryDown ? 'ERROR' : 'OK';
      inv.attributes = { 'http.request.method': 'POST', 'http.route': '/internal/inventory/reserve', 'http.response.status_code': f.inventoryDown ? 503 : 200, 'order.item.sku': sku, 'order.item.quantity': qty };
      if (f.inventoryDown) inv.statusMessage = 'HTTP 503 – inventory store unavailable';
      spans.push(inv);
      if (f.inventoryDown) log(iStart + iDur, 'ERROR', 'inventory-service', 'inventory-service-0', 'Inventory store connection unavailable – returning 503', inv);
      else log(iStart + iDur * 0.9, 'DEBUG', 'inventory-service', 'inventory-service-0', `Reserved ${qty} × ${sku} for order ${orderId}`, inv, { 'order.item.sku': sku });
    }
    inventoryEnd = iStart + iDur + 0.6;
    ct = Math.max(payEnd, inventoryEnd);
    if (paymentFailed) {
      status = 502;
      errMsg = 'Payment service unavailable';
      log(ct, 'ERROR', 'order-service', orderInst, `Failed to place order ${orderId}: upstream payment-service returned 502`, order, { 'order.id': orderId });
    } else if (f.inventoryDown) {
      status = 503;
      errMsg = 'Inventory service unavailable';
      log(ct, 'ERROR', 'order-service', orderInst, `Failed to place order ${orderId}: inventory-service returned 503`, order, { 'order.id': orderId });
    }
  }

  /* 3d. Database write (only if everything above succeeded) */
  let dbWaitMs = 0;
  if (status === 200) {
    const db = mk({ service: 'order-service', name: 'INSERT shop.orders', kind: 'CLIENT', start: ct + 0.3, parentSpanId: order.spanId }, orderInst);
    db.attributes = { 'db.system': 'postgresql', 'db.namespace': 'shop', 'db.operation.name': 'INSERT', 'db.collection.name': 'orders', 'db.query.text': 'INSERT INTO orders (id, customer_id, sku, quantity, status) VALUES (?, ?, ?, ?, ?)', 'server.address': 'orders-db-primary', 'peer.service': 'orders-db' };
    spans.push(db);
    dbWaitMs = st.dbWaitMs > 0 ? rng.latency(st.dbWaitMs, 0.35) : 0;
    if (dbWaitMs >= DB_POOL_TIMEOUT_MS) {
      db.duration = DB_POOL_TIMEOUT_MS;
      db.status = 'ERROR';
      db.statusMessage = `HikariPool-1 - Connection is not available, request timed out after ${DB_POOL_TIMEOUT_MS}ms`;
      db.attributes['error.type'] = 'java.sql.SQLTransientConnectionException';
      db.events.push({ time: db.start + DB_POOL_TIMEOUT_MS, name: 'exception', attributes: { 'exception.type': 'java.sql.SQLTransientConnectionException', 'exception.message': db.statusMessage } });
      log(db.start + 2, 'WARN', 'order-service', orderInst, `Waiting for DB connection: pool exhausted (active=${cfg.dbPoolSize}/${cfg.dbPoolSize}, pending=${Math.round(st.dbPending)})`, db, { 'db.pool.pending': Math.round(st.dbPending) }, 'com.zaxxer.hikari.pool.HikariPool');
      log(db.start + DB_POOL_TIMEOUT_MS, 'ERROR', 'order-service', orderInst, db.statusMessage, db, {}, 'com.zaxxer.hikari.pool.HikariPool');
      status = 500;
      errMsg = 'Database connection unavailable';
    } else {
      const q = rng.latency(cfg.dbMs, 0.3);
      db.duration = dbWaitMs + q;
      db.status = 'UNSET';
      db.attributes['db.response.affected_rows'] = 1;
      if (dbWaitMs > 0) {
        db.attributes['db.pool.wait_ms'] = Math.round(dbWaitMs);
        db.events.push({ time: db.start + dbWaitMs, name: 'connection.acquired', attributes: { 'db.pool.wait_ms': Math.round(dbWaitMs) } });
        if (dbWaitMs > 200) log(db.start + 2, 'WARN', 'order-service', orderInst, `Waiting for DB connection: pool exhausted (active=${cfg.dbPoolSize}/${cfg.dbPoolSize}, pending=${Math.round(st.dbPending)})`, db, { 'db.pool.pending': Math.round(st.dbPending) }, 'com.zaxxer.hikari.pool.HikariPool');
      }
      if (q > 1000) log(db.start + db.duration, 'WARN', 'order-service', orderInst, `Slow query on orders: ${Math.round(q)} ms`, db, { duration_ms: Math.round(q) });
    }
    ct = db.start + db.duration + 0.3;
  }

  /* 3e. GC pause on the order-service JVM */
  let gcPauseMs = 0;
  if (rng.chance(st.gcProb)) {
    gcPauseMs = rng.latency(st.gcPauseMs, 0.3);
    order.events.push({ time: ct, name: 'jvm.gc.pause', attributes: { 'jvm.gc.name': st.heap >= 75 ? 'G1 Old Generation' : 'G1 Young Generation', duration_ms: Math.round(gcPauseMs) } });
    if (gcPauseMs > 100) {
      // GC logs come from the JVM, not from a request – no trace context!
      logs.push({ ts: ct + gcPauseMs, level: 'WARN', service: 'order-service', host: orderInst, env: 'demo', logger: 'gc', message: `GC pause (G1 Evacuation Pause) ${Math.round(gcPauseMs)} ms – heap ${Math.round(st.heap)}% after collection`, attributes: { 'jvm.gc.pause_ms': Math.round(gcPauseMs) } });
    }
    ct += gcPauseMs;
  }

  /* 3f. Async event to the message queue → notification-service */
  if (cfg.asyncEvents && status === 200) {
    const prod = mk({ service: 'order-service', name: 'order-events publish', kind: 'PRODUCER', start: ct + 0.2, parentSpanId: order.spanId }, orderInst);
    prod.duration = rng.latency(2.5, 0.3);
    prod.status = 'UNSET';
    prod.attributes = { 'messaging.system': 'kafka', 'messaging.destination.name': 'order-events', 'messaging.operation.type': 'publish', 'messaging.kafka.message.key': orderId, 'peer.service': 'kafka' };
    spans.push(prod);
    const cons = mk({ service: 'notification-service', name: 'order-events process', kind: 'CONSUMER', start: prod.start + prod.duration + 4 + st.queueWaitMs, parentSpanId: prod.spanId }, 'notification-service-0');
    cons.duration = rng.latency(18, 0.3);
    cons.status = 'OK';
    cons.attributes = { 'messaging.system': 'kafka', 'messaging.destination.name': 'order-events', 'messaging.operation.type': 'process', 'messaging.consumer.group.name': 'notification-service', 'messaging.kafka.consumer.lag': Math.round(st.queueDepth) };
    spans.push(cons);
    log(cons.start + cons.duration, 'INFO', 'notification-service', 'notification-service-0', `Sent order confirmation for ${orderId} (event waited ${Math.round(cons.start - prod.start)} ms in queue)`, cons);
    ct = prod.start + prod.duration + 0.2;
  }

  /* finish order + gateway */
  order.duration = ct + orderSelf * 0.5 - order.start;
  order.attributes['http.response.status_code'] = status;
  order.status = status >= 500 ? 'ERROR' : 'OK';
  if (status >= 500) order.statusMessage = errMsg;
  const end = order.start + order.duration + 0.4 + gwSelf * 0.4;
  gw.duration = end - start;
  gw.attributes['http.response.status_code'] = status;
  gw.status = status >= 500 ? 'ERROR' : 'OK';
  if (status >= 500) gw.statusMessage = `Upstream returned ${status}`;
  log(end, status >= 500 ? 'ERROR' : 'INFO', 'api-gateway', 'api-gateway-0', `POST /api/v1/orders ${status} ${Math.round(gw.duration)}ms`, gw, { 'http.response.status_code': status, duration_ms: Math.round(gw.duration) });

  logs.sort((a, b) => a.ts - b.ts);
  return { requestId, traceId, extraTraceIds, start, end, status, spans, logs, orderId, sku, customerId, instance: orderInst, paymentAttempts, dbWaitMs, gcPauseMs };
}

/* ───────────────────────── metric store (Prometheus-like) ───────────────────────── */

const keyOf = (metric: string, labels: Labels) => metric + JSON.stringify(Object.entries(labels).sort(([a], [b]) => (a < b ? -1 : 1)));

export class MetricStore {
  private values = new Map<string, { metric: string; labels: Labels; v: number }>();
  series = new Map<string, Series>();
  constructor(private maxSamples = 2000) {}
  inc(metric: string, labels: Labels, v = 1) {
    const k = keyOf(metric, labels);
    const cur = this.values.get(k);
    if (cur) cur.v += v;
    else this.values.set(k, { metric, labels, v });
  }
  set(metric: string, labels: Labels, v: number) {
    const k = keyOf(metric, labels);
    const cur = this.values.get(k);
    if (cur) cur.v = v;
    else this.values.set(k, { metric, labels, v });
  }
  observe(base: string, labels: Labels, seconds: number, weight = 1) {
    for (const le of HIST_BUCKETS) if (seconds <= le) this.inc(`${base}_bucket`, { ...labels, le: String(le) }, weight);
    this.inc(`${base}_bucket`, { ...labels, le: '+Inf' }, weight);
    // make sure all buckets exist even if zero
    for (const le of HIST_BUCKETS) this.inc(`${base}_bucket`, { ...labels, le: String(le) }, 0);
    this.inc(`${base}_sum`, labels, seconds * weight);
    this.inc(`${base}_count`, labels, weight);
  }
  /** a scrape: copy every current value into its time series */
  scrape(t: number, skip?: (metric: string, labels: Labels) => boolean) {
    for (const [k, { metric, labels, v }] of this.values) {
      if (skip?.(metric, labels)) continue;
      let s = this.series.get(k);
      if (!s) {
        s = { metric, labels, samples: [] };
        this.series.set(k, s);
      }
      s.samples.push({ t, v });
      if (s.samples.length > this.maxSamples) s.samples.shift();
    }
  }
  all(): Series[] {
    return [...this.series.values()];
  }
}

/* ───────────────────────── dashboard points (derived per interval) ───────────────────────── */

export interface SvcPoint {
  rps: number;
  errPct: number;
  p50: number;
  p95: number;
  p99: number;
  avg: number;
}

export interface DashPoint {
  t: number;
  rps: number;
  errorPct: number;
  p50: number;
  p95: number;
  p99: number;
  svc: Partial<Record<ServiceId, SvcPoint>>;
  edges: Record<string, { rps: number; errPct: number; p95: number }>;
  cpu: number;
  heap: number;
  gcMsPerSec: number;
  threadsBusy: number;
  dbActive: number;
  dbPending: number;
  queueDepth: number;
  retriesPerSec: number;
  paymentTimeoutsPerSec: number;
  logsPerSec: number;
  logsByLevel: Record<LogLevel, number>;
  logsBySvc: Partial<Record<ServiceId, number>>;
  droppedLogsPerSec: number;
  tracesPerSec: number;
}

export function quantile(sorted: number[], q: number) {
  if (!sorted.length) return 0;
  const pos = (sorted.length - 1) * q;
  const lo = Math.floor(pos);
  const hi = Math.ceil(pos);
  return sorted[lo] + (sorted[hi] - sorted[lo]) * (pos - lo);
}

/** Map a span to the "edge" it represents on a service map (caller → callee). */
export function edgeOf(span: Span, parent?: Span): [string, string] | null {
  if (span.kind === 'CLIENT' || span.kind === 'PRODUCER') {
    const peer = span.attributes['peer.service'];
    if (typeof peer === 'string') return [span.service, peer];
    return null;
  }
  if (span.kind === 'CONSUMER') return ['kafka', span.service];
  if (span.kind === 'SERVER') {
    if (!parent) return span.service === 'api-gateway' ? ['user', 'api-gateway'] : null;
    if (parent.service !== span.service) return [parent.service, span.service];
  }
  return null;
}

/* ───────────────────────── the engine ───────────────────────── */

export interface EngineOptions {
  seed?: number;
  scrapeMs?: number;
  maxTraces?: number;
  maxLogs?: number;
  /** cap on simulated requests/second; above it each simulated request is weighted */
  maxSimRps?: number;
  maxSamples?: number;
}

export class TelemetryEngine {
  cfg: SimConfig;
  rng: Rng;
  now = BASE_TIME;
  seq = 0;
  readonly scrapeMs: number;
  private nextScrape: number;
  private acc = 0;
  private pendingSpans: Span[] = [];
  private pendingLogs: (Omit<LogRecord, 'id'> & { _w: number })[] = [];
  private pendingReq: RequestResult[] = [];
  private logId = 1;
  private orderLatencyMs = 80;
  private queueDepth = 0;
  private maxTraces: number;
  private maxLogs: number;
  private maxSimRps: number;
  /** backend storage (what an engineer can see) */
  traces = new Map<string, Trace>();
  requests: RequestResult[] = [];
  logs: LogRecord[] = [];
  metrics: MetricStore;
  points: DashPoint[] = [];
  state: EngineState;
  totals = { requests: 0, errors: 0, logs: 0, droppedLogs: 0, spans: 0 };
  // interval accumulators
  private win = this.emptyWin();

  constructor(cfg: SimConfig = DEFAULT_CONFIG, opts: EngineOptions = {}) {
    this.cfg = cfg;
    this.rng = new Rng(opts.seed ?? 42);
    this.scrapeMs = opts.scrapeMs ?? 1000;
    this.nextScrape = this.now + this.scrapeMs;
    this.maxTraces = opts.maxTraces ?? 400;
    this.maxLogs = opts.maxLogs ?? 4000;
    this.maxSimRps = opts.maxSimRps ?? 60;
    this.metrics = new MetricStore(opts.maxSamples ?? 600);
    this.state = deriveState(cfg, { orderLatencyMs: this.orderLatencyMs, queueDepth: 0 });
  }

  private emptyWin() {
    return {
      reqW: 0,
      errW: 0,
      gwDur: [] as number[],
      svc: {} as Record<string, { w: number; err: number; d: number[] }>,
      edges: {} as Record<string, { w: number; err: number; d: number[] }>,
      gcMs: 0,
      retries: 0,
      timeouts: 0,
      logs: { TRACE: 0, DEBUG: 0, INFO: 0, WARN: 0, ERROR: 0, FATAL: 0 } as Record<LogLevel, number>,
      logsBySvc: {} as Record<string, number>,
      dropped: 0,
      traces: 0,
    };
  }

  setConfig(cfg: SimConfig) {
    this.cfg = cfg;
  }

  get weight() {
    return this.cfg.rps > this.maxSimRps ? this.cfg.rps / this.maxSimRps : 1;
  }

  /** advance simulated time by dtMs */
  advance(dtMs: number) {
    const cfg = this.cfg;
    const w = this.weight;
    const simRps = cfg.rps / w;
    // queue dynamics (kafka consumer lag)
    if (cfg.asyncEvents) {
      this.queueDepth = Math.max(0, this.queueDepth + ((cfg.rps - cfg.consumerRate) * dtMs) / 1000);
    } else this.queueDepth = Math.max(0, this.queueDepth - (cfg.consumerRate * dtMs) / 1000);
    this.state = deriveState(cfg, { orderLatencyMs: this.orderLatencyMs, queueDepth: this.queueDepth });

    this.acc += (simRps * dtMs) / 1000;
    const n = Math.floor(this.acc);
    this.acc -= n;
    for (let i = 0; i < n; i++) {
      const start = this.now + ((i + this.rng.next()) / n) * dtMs;
      const r = simulateRequest(cfg, this.state, this.rng, start, this.seq++);
      (r as RequestResult & { _w?: number })._w = w;
      this.pendingReq.push(r);
      this.pendingSpans.push(...r.spans);
      for (const l of r.logs) this.pendingLogs.push({ ...l, _w: w });
    }
    const target = this.now + dtMs;
    // scrape (and release) in chronological order so each interval sees the right events
    while (this.nextScrape <= target) {
      this.release(this.nextScrape);
      this.scrape(this.nextScrape);
      this.nextScrape += this.scrapeMs;
    }
    this.release(target);
    this.now = target;
  }

  /**
   * Inject ONE extra request right now (the "Place an order" button). It goes through exactly the same
   * code path as background traffic, so its spans, logs and metric increments are indistinguishable
   * from the rest – which is what lets you follow it across all three signals.
   */
  placeOrder(): RequestResult {
    const r = simulateRequest(this.cfg, this.state, this.rng, this.now + 1, this.seq++);
    (r as RequestResult & { _w?: number })._w = 1;
    this.pendingReq.push(r);
    this.pendingSpans.push(...r.spans);
    for (const l of r.logs) this.pendingLogs.push({ ...l, _w: 1 });
    return r;
  }

  private release(t: number) {
    const cfg = this.cfg;
    const dropped = new Set(cfg.faults.collectorDown ?? []);
    // spans → trace backend (each span is exported when it ends)
    if (this.pendingSpans.length) {
      const keep: Span[] = [];
      for (const s of this.pendingSpans) {
        if (s.start + s.duration <= t) {
          let tr = this.traces.get(s.traceId);
          if (!tr) {
            tr = { traceId: s.traceId, spans: [] };
            this.traces.set(s.traceId, tr);
            this.win.traces++;
            if (this.traces.size > this.maxTraces) {
              const first = this.traces.keys().next().value as string;
              this.traces.delete(first);
            }
          }
          tr.spans.push(s);
          this.totals.spans++;
        } else keep.push(s);
      }
      this.pendingSpans = keep;
    }
    // logs → log backend (unless the agent on that host is down)
    if (this.pendingLogs.length) {
      const keep: typeof this.pendingLogs = [];
      for (const l of this.pendingLogs) {
        if (l.ts <= t) {
          const { _w, ...rec } = l;
          if (dropped.has(rec.service as ServiceId)) {
            this.win.dropped += _w;
            this.totals.droppedLogs += _w;
            continue;
          }
          this.logs.push({ ...rec, id: this.logId++ });
          this.win.logs[rec.level] += _w;
          this.win.logsBySvc[rec.service] = (this.win.logsBySvc[rec.service] ?? 0) + _w;
          this.metrics.inc('log_records_ingested_total', { service: rec.service, level: rec.level }, _w);
          this.totals.logs += _w;
        } else keep.push(l);
      }
      this.pendingLogs = keep;
      if (this.logs.length > this.maxLogs) this.logs.splice(0, this.logs.length - this.maxLogs);
    }
    // completed requests → metrics
    if (this.pendingReq.length) {
      const keep: RequestResult[] = [];
      for (const r of this.pendingReq) {
        if (r.end <= t) this.recordMetrics(r);
        else keep.push(r);
      }
      this.pendingReq = keep;
    }
  }

  private recordMetrics(r: RequestResult) {
    const w = (r as RequestResult & { _w?: number })._w ?? 1;
    const m = this.metrics;
    this.requests.push(r);
    if (this.requests.length > this.maxTraces) this.requests.shift();
    this.totals.requests += w;
    if (r.status >= 500) this.totals.errors += w;
    this.win.reqW += w;
    if (r.status >= 500) this.win.errW += w;
    this.win.gwDur.push(r.end - r.start);
    this.win.gcMs += r.gcPauseMs * w;
    const byId = new Map(r.spans.map((s) => [s.spanId, s]));
    for (const s of r.spans) {
      const isErr = s.status === 'ERROR';
      if (s.kind === 'SERVER' || s.kind === 'CONSUMER') {
        const code = String(s.attributes['http.response.status_code'] ?? (isErr ? 500 : 200));
        const inst = String(s.resource['service.instance.id']);
        m.inc('http_requests_total', { service: s.service, instance: inst, route: String(s.attributes['http.route'] ?? s.name), status: code }, w);
        m.observe('http_request_duration_seconds', { service: s.service }, s.duration / 1000, w);
        const ws = (this.win.svc[s.service] ??= { w: 0, err: 0, d: [] });
        ws.w += w;
        if (isErr) ws.err += w;
        ws.d.push(s.duration);
      }
      const e = edgeOf(s, s.parentSpanId ? byId.get(s.parentSpanId) : undefined);
      if (e) {
        const k = `${e[0]}>${e[1]}`;
        const we = (this.win.edges[k] ??= { w: 0, err: 0, d: [] });
        we.w += w;
        if (isErr) we.err += w;
        we.d.push(s.duration);
      }
      if (s.kind === 'CLIENT' && s.attributes['peer.service'] === 'payment-processor') {
        const outcome = s.status === 'ERROR' ? (String(s.statusMessage).includes('timed out') ? 'timeout' : 'error') : 'success';
        m.inc('payment_client_requests_total', { outcome }, w);
        m.observe('payment_client_duration_seconds', {}, s.duration / 1000, w);
        if (outcome === 'timeout') this.win.timeouts += w;
        if (Number(s.attributes['http.request.resend_count']) > 0) {
          m.inc('payment_client_retries_total', {}, w);
          this.win.retries += w;
        }
      }
      if (s.kind === 'CLIENT' && s.attributes['db.system'] === 'postgresql') {
        m.observe('db_client_operation_duration_seconds', { 'db.operation': 'INSERT' }, s.duration / 1000, w);
      }
      if (s.kind === 'CLIENT' && s.attributes['db.system'] === 'redis') {
        m.inc('cache_requests_total', { service: s.service, result: s.attributes['cache.hit'] ? 'hit' : 'miss' }, w);
      }
    }
    if (r.gcPauseMs > 0) {
      m.inc('jvm_gc_pause_seconds_sum', { service: 'order-service', instance: r.instance }, (r.gcPauseMs / 1000) * w);
      m.inc('jvm_gc_pause_seconds_count', { service: 'order-service', instance: r.instance }, w);
    }
    const order = r.spans.find((s) => s.service === 'order-service' && s.kind === 'SERVER');
    if (order) this.orderLatencyMs = this.orderLatencyMs * 0.97 + order.duration * 0.03;
  }

  private scrape(t: number) {
    const st = this.state;
    const cfg = this.cfg;
    const m = this.metrics;
    const sec = this.scrapeMs / 1000;
    const jitter = () => this.rng.range(-1.5, 1.5);
    // gauges
    for (const svc of OWNED_SERVICES) {
      for (const inst of SERVICE_INFO[svc].instances) {
        m.set('up', { job: svc, instance: inst }, 1);
        const cpu = svc === 'order-service' ? st.cpu + jitter() : 12 + cfg.rps * 0.1 + jitter();
        m.set('process_cpu_usage', { service: svc, instance: inst }, Math.max(0, Math.min(1, cpu / 100)));
        const heapMax = 2 * 1024 ** 3;
        const heap = svc === 'order-service' ? st.heap : 45;
        m.set('jvm_memory_used_bytes', { service: svc, instance: inst, area: 'heap' }, (heapMax * Math.min(100, heap + jitter())) / 100);
        m.set('jvm_memory_max_bytes', { service: svc, instance: inst, area: 'heap' }, heapMax);
        m.inc('jvm_gc_pause_seconds_sum', { service: svc, instance: inst }, 0);
        m.inc('jvm_gc_pause_seconds_count', { service: svc, instance: inst }, 0);
      }
    }
    for (const inst of SERVICE_INFO['order-service'].instances) {
      m.set('tomcat_threads_busy_threads', { service: 'order-service', instance: inst }, Math.round(st.threadsBusy));
      m.set('tomcat_threads_config_max_threads', { service: 'order-service', instance: inst }, MAX_THREADS);
    }
    m.set('hikaricp_connections_active', { pool: 'HikariPool-1', service: 'order-service' }, Math.round(st.dbActive));
    m.set('hikaricp_connections_pending', { pool: 'HikariPool-1', service: 'order-service' }, Math.round(st.dbPending));
    m.set('hikaricp_connections_max', { pool: 'HikariPool-1', service: 'order-service' }, cfg.dbPoolSize);
    m.set('kafka_consumergroup_lag', { group: 'notification-service', topic: 'order-events' }, Math.round(this.queueDepth));
    for (const svc of OWNED_SERVICES) m.set('up', { job: 'fluent-bit', instance: `${svc}-node` }, cfg.faults.collectorDown?.includes(svc) ? 0 : 1);
    m.inc('payment_client_requests_total', { outcome: 'success' }, 0);
    m.inc('payment_client_requests_total', { outcome: 'timeout' }, 0);
    m.inc('payment_client_requests_total', { outcome: 'error' }, 0);
    m.inc('payment_client_retries_total', {}, 0);
    m.scrape(t);

    // dashboard point
    const W = this.win;
    const sorted = W.gwDur.slice().sort((a, b) => a - b);
    const svc: DashPoint['svc'] = {};
    for (const [k, v] of Object.entries(W.svc)) {
      const d = v.d.slice().sort((a, b) => a - b);
      svc[k as ServiceId] = { rps: v.w / sec, errPct: v.w ? (v.err / v.w) * 100 : 0, p50: quantile(d, 0.5), p95: quantile(d, 0.95), p99: quantile(d, 0.99), avg: d.reduce((a, b) => a + b, 0) / (d.length || 1) };
    }
    const edges: DashPoint['edges'] = {};
    for (const [k, v] of Object.entries(W.edges)) {
      const d = v.d.slice().sort((a, b) => a - b);
      edges[k] = { rps: v.w / sec, errPct: v.w ? (v.err / v.w) * 100 : 0, p95: quantile(d, 0.95) };
    }
    const logsTotal = Object.values(W.logs).reduce((a, b) => a + b, 0);
    const point: DashPoint = {
      t,
      rps: W.reqW / sec,
      errorPct: W.reqW ? (W.errW / W.reqW) * 100 : 0,
      p50: quantile(sorted, 0.5),
      p95: quantile(sorted, 0.95),
      p99: quantile(sorted, 0.99),
      svc,
      edges,
      cpu: st.cpu,
      heap: st.heap,
      gcMsPerSec: W.gcMs / sec,
      threadsBusy: st.threadsBusy,
      dbActive: st.dbActive,
      dbPending: st.dbPending,
      queueDepth: this.queueDepth,
      retriesPerSec: W.retries / sec,
      paymentTimeoutsPerSec: W.timeouts / sec,
      logsPerSec: logsTotal / sec,
      logsByLevel: { ...W.logs },
      logsBySvc: { ...W.logsBySvc } as DashPoint['logsBySvc'],
      droppedLogsPerSec: W.dropped / sec,
      tracesPerSec: W.traces / sec,
    };
    this.points.push(point);
    if (this.points.length > 600) this.points.shift();
    this.win = this.emptyWin();
  }

  /** traces whose root span has arrived (in-flight traces still miss their parents) */
  traceList(includeIncomplete = false): Trace[] {
    const all = [...this.traces.values()];
    return includeIncomplete ? all : all.filter((t) => t.spans.some((s) => !s.parentSpanId));
  }
}

/* ───────────────────────── batch timelines (incidents, PromQL datasets) ───────────────────────── */

export interface TimelineResult {
  engine: TelemetryEngine;
  start: number;
  end: number;
}

/**
 * Run the same engine over a longer window with a config that changes over time,
 * e.g. "healthy for 10 minutes, then the payment processor slows down".
 */
export function simulateTimeline(opts: {
  seed: number;
  durationSec: number;
  scrapeSec?: number;
  config: (tSec: number) => SimConfig;
  maxSimRps?: number;
  maxTraces?: number;
  maxLogs?: number;
}): TimelineResult {
  const scrapeMs = (opts.scrapeSec ?? 15) * 1000;
  const eng = new TelemetryEngine(opts.config(0), {
    seed: opts.seed,
    scrapeMs,
    maxSimRps: opts.maxSimRps ?? 2,
    maxTraces: opts.maxTraces ?? 3000,
    maxLogs: opts.maxLogs ?? 30000,
    maxSamples: 5000,
  });
  const dt = 1000;
  for (let s = 0; s < opts.durationSec; s++) {
    eng.setConfig(opts.config(s));
    eng.advance(dt);
  }
  return { engine: eng, start: BASE_TIME, end: eng.now };
}
