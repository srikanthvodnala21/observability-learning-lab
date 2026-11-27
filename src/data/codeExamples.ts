export interface CodeExample {
  id: string;
  title: string;
  lang: string;
  file: string;
  tags: string[];
  what: string;
  code: string;
  hl: number[];
  notes: { line: number; text: string }[];
  output: string;
  outputLang: string;
  fit: string;
  module: string;
}

export const CODE_EXAMPLES: CodeExample[] = [
  {
    id: 'slf4j-logback',
    title: 'Java logging with SLF4J and Logback',
    lang: 'java',
    file: 'OrderController.java',
    tags: ['java', 'slf4j', 'logback', 'logging', 'mdc'],
    module: 'logs-basics',
    what: 'A Spring controller logging at different levels with parameterised messages and an MDC field.',
    code: `package com.example.shop.order;

import org.slf4j.Logger;
import org.slf4j.LoggerFactory;
import org.slf4j.MDC;

@RestController
public class OrderController {
    private static final Logger log = LoggerFactory.getLogger(OrderController.class);

    @PostMapping("/api/v1/orders")
    public OrderResponse create(@RequestBody OrderRequest req, @RequestHeader("X-Customer-Id") String customerId) {
        MDC.put("customer_id", customerId);              // added to every log line on this thread
        try {
            log.debug("Validating cart with {} items", req.items().size());   // cheap when DEBUG is off
            OrderResponse r = orderService.place(req, customerId);
            log.info("Created order {} in {} ms", r.orderId(), r.tookMs());
            return r;
        } catch (PaymentUnavailableException e) {
            log.warn("Payment service unavailable for cart {} – returning 502", req.cartId());
            throw e;
        } catch (Exception e) {
            log.error("Unhandled exception while creating order for cart {}", req.cartId(), e);  // last arg = stack trace
            throw e;
        } finally {
            MDC.remove("customer_id");                     // never leak MDC to the next request
        }
    }
}`,
    hl: [9, 13, 15, 22, 25],
    notes: [
      { line: 9, text: 'One static logger per class, named after the class – lets you tune levels per package.' },
      { line: 13, text: 'MDC (Mapped Diagnostic Context) is a ThreadLocal map whose entries are attached to every log event.' },
      { line: 15, text: '{} placeholders: the string is only built if DEBUG is enabled.' },
      { line: 22, text: 'Passing the exception as the last argument prints the full stack trace.' },
      { line: 25, text: 'Always clean the MDC: threads are pooled and reused by other requests.' },
    ],
    output: `2026-11-26 10:30:00.112 DEBUG [http-nio-8080-exec-7] c.e.s.o.OrderController - Validating cart with 2 items
2026-11-26 10:30:00.391 INFO  [http-nio-8080-exec-7] c.e.s.o.OrderController - Created order ord-104233 in 279 ms
2026-11-26 10:30:04.020 ERROR [http-nio-8080-exec-3] c.e.s.o.OrderController - Unhandled exception while creating order for cart cart-2210
java.lang.IllegalStateException: Shopping cart not found
    at com.example.shop.order.OrderService.loadCart(OrderService.java:88)`,
    outputLang: 'text',
    fit: 'Application → stdout. A log agent tails stdout and ships it. Text like this needs parsing (grok) – the next example makes it structured.',
  },
  {
    id: 'logback-json',
    title: 'Structured JSON logging (logstash-logback-encoder)',
    lang: 'xml',
    file: 'logback-spring.xml',
    tags: ['logback', 'json', 'structured', 'trace_id'],
    module: 'structured-logging',
    what: 'Logback configuration emitting one JSON object per line, including trace_id/span_id from the OpenTelemetry MDC integration.',
    code: `<configuration>
  <appender name="JSON" class="ch.qos.logback.core.ConsoleAppender">
    <encoder class="net.logstash.logback.encoder.LogstashEncoder">
      <fieldNames>
        <timestamp>timestamp</timestamp>
        <message>message</message>
        <logger>logger</logger>
        <level>level</level>
      </fieldNames>
      <customFields>{"service":"order-service","env":"demo"}</customFields>
      <!-- MDC keys trace_id / span_id are filled by the OTel Java agent -->
      <includeMdcKeyName>trace_id</includeMdcKeyName>
      <includeMdcKeyName>span_id</includeMdcKeyName>
      <includeMdcKeyName>customer_id</includeMdcKeyName>
    </encoder>
  </appender>

  <!-- never block request threads on slow stdout -->
  <appender name="ASYNC" class="ch.qos.logback.classic.AsyncAppender">
    <queueSize>8192</queueSize>
    <discardingThreshold>0</discardingThreshold>
    <neverBlock>true</neverBlock>
    <appender-ref ref="JSON" />
  </appender>

  <root level="INFO"><appender-ref ref="ASYNC" /></root>
</configuration>`,
    hl: [3, 10, 12, 19, 22],
    notes: [
      { line: 3, text: 'LogstashEncoder writes each event as a single-line JSON object.' },
      { line: 10, text: 'Static fields shared by every event – service and environment.' },
      { line: 12, text: 'The OTel Java agent puts trace_id/span_id into the MDC while a span is current.' },
      { line: 19, text: 'AsyncAppender: request threads enqueue, a background thread writes.' },
      { line: 22, text: 'neverBlock=true drops events instead of blocking when the queue is full – a deliberate trade-off.' },
    ],
    output: `{"timestamp":"2026-11-26T10:30:00.391Z","level":"INFO","logger":"com.example.shop.order.OrderController","message":"Created order ord-104233 in 279 ms","service":"order-service","env":"demo","trace_id":"4bf92f3577b34da6a3ce929d0e0e4736","span_id":"00f067aa0ba902b8","customer_id":"c-40211"}`,
    outputLang: 'json',
    fit: 'Same stdout path, but the log backend can index every field directly – no parsing rules – and trace_id links each line to its trace.',
  },
  {
    id: 'otel-javaagent',
    title: 'OpenTelemetry Java agent (automatic instrumentation)',
    lang: 'text',
    file: 'Dockerfile / startup',
    tags: ['opentelemetry', 'java', 'agent', 'auto-instrumentation', 'otlp'],
    module: 'java-tracing',
    what: 'Attach the agent to the JVM and configure it with environment variables. No code changes.',
    code: `# Dockerfile
FROM eclipse-temurin:21-jre
ADD https://github.com/open-telemetry/opentelemetry-java-instrumentation/releases/latest/download/opentelemetry-javaagent.jar /otel/agent.jar
COPY target/order-service.jar /app/app.jar

ENV JAVA_TOOL_OPTIONS="-javaagent:/otel/agent.jar"
ENV OTEL_SERVICE_NAME=order-service
ENV OTEL_RESOURCE_ATTRIBUTES=service.version=4.12.3,deployment.environment=prod
ENV OTEL_EXPORTER_OTLP_ENDPOINT=http://otel-collector:4318
ENV OTEL_EXPORTER_OTLP_PROTOCOL=http/protobuf
ENV OTEL_TRACES_SAMPLER=parentbased_traceidratio
ENV OTEL_TRACES_SAMPLER_ARG=0.25
ENV OTEL_PROPAGATORS=tracecontext,baggage
ENV OTEL_LOGS_EXPORTER=otlp
ENV OTEL_METRICS_EXPORTER=otlp

ENTRYPOINT ["java", "-jar", "/app/app.jar"]`,
    hl: [6, 7, 9, 11, 13],
    notes: [
      { line: 6, text: 'The agent instruments bytecode at class-load time: Spring MVC, JDBC, HTTP clients, Kafka, executors…' },
      { line: 7, text: 'service.name is the most important resource attribute – it names the service in every backend.' },
      { line: 9, text: 'Send OTLP to a Collector (port 4318 = OTLP/HTTP, 4317 = OTLP/gRPC).' },
      { line: 11, text: 'Respect the caller\'s sampled flag; sample 25% of new root traces.' },
      { line: 13, text: 'W3C traceparent + baggage headers on every outgoing call.' },
    ],
    output: `[otel.javaagent 2026-11-26 10:00:01:204 +0000] [main] INFO io.opentelemetry.javaagent.tooling.VersionLogger - opentelemetry-javaagent - version: 2.x
… Started OrderServiceApplication in 6.21 seconds
(spans for POST /api/v1/orders, INSERT shop.orders, POST …/v1/charges are now exported automatically)`,
    outputLang: 'text',
    fit: 'Instrumentation layer: produces spans, metrics and logs inside the process and exports them over OTLP to the Collector.',
  },
  {
    id: 'otel-manual-span',
    title: 'Creating manual spans with the OpenTelemetry API',
    lang: 'java',
    file: 'DiscountCalculator.java',
    tags: ['opentelemetry', 'java', 'manual span', 'attributes', 'events', 'status'],
    module: 'java-tracing',
    what: 'A custom INTERNAL span around business logic, with attributes, an event, and proper error status.',
    code: `import io.opentelemetry.api.GlobalOpenTelemetry;
import io.opentelemetry.api.trace.*;
import io.opentelemetry.context.Scope;

public class DiscountCalculator {
    private static final Tracer tracer = GlobalOpenTelemetry.getTracer("com.example.shop.pricing", "1.0");

    public Discount calculate(Customer c, Cart cart) {
        Span span = tracer.spanBuilder("calculateDiscount")
                .setSpanKind(SpanKind.INTERNAL)
                .setAttribute("cart.items", cart.items().size())
                .setAttribute("customer.tier", c.tier().name())
                .startSpan();
        try (Scope scope = span.makeCurrent()) {      // child spans + logs now see this span
            Discount d = rules.evaluate(c, cart);
            span.addEvent("rules.evaluated", Attributes.of(AttributeKey.longKey("rules.count"), (long) rules.size()));
            span.setAttribute("discount.amount", d.amount());
            return d;
        } catch (RuntimeException e) {
            span.recordException(e);                      // adds an "exception" event
            span.setStatus(StatusCode.ERROR, "discount calculation failed");
            throw e;
        } finally {
            span.end();                                   // sets end time; span is queued for export
        }
    }
}`,
    hl: [6, 9, 14, 20, 21, 24],
    notes: [
      { line: 6, text: 'Get a Tracer named after your library/module (instrumentation scope).' },
      { line: 9, text: 'spanBuilder(...).startSpan(): start time = now; parent = the current context (e.g. the Spring server span).' },
      { line: 14, text: 'makeCurrent() puts the span in the thread\'s Context; Scope.close() restores the previous one.' },
      { line: 20, text: 'recordException adds an event with exception.type/message/stacktrace.' },
      { line: 21, text: 'Explicitly mark the span as failed.' },
      { line: 24, text: 'Always end() in finally – an un-ended span is never exported.' },
    ],
    output: `Span calculateDiscount  kind=INTERNAL  parent=POST /api/v1/orders
  attributes: cart.items=2  customer.tier=GOLD  discount.amount=5.0
  events:     +3.1 ms rules.evaluated {rules.count=14}
  status:     UNSET   duration: 4.7 ms`,
    outputLang: 'text',
    fit: 'Adds business-level detail on top of the agent\'s automatic spans, in the same trace.',
  },
  {
    id: 'otel-propagation',
    title: 'Propagating trace context manually (inject / extract)',
    lang: 'java',
    file: 'KafkaTracing.java',
    tags: ['propagation', 'traceparent', 'inject', 'extract', 'kafka', 'executor'],
    module: 'context-propagation',
    what: 'Inject the current context into message headers on the producer, extract it on the consumer, and keep context across a thread pool.',
    code: `TextMapPropagator propagator = GlobalOpenTelemetry.getPropagators().getTextMapPropagator();

// ---- producer side: INJECT ----
ProducerRecord<String, String> record = new ProducerRecord<>("order-events", orderId, json);
propagator.inject(Context.current(), record.headers(),
        (headers, key, value) -> headers.add(key, value.getBytes(UTF_8)));   // adds "traceparent"
producer.send(record);

// ---- consumer side: EXTRACT ----
Context parent = propagator.extract(Context.root(), consumerRecord.headers(), new TextMapGetter<>() {
    public Iterable<String> keys(Headers h) { return () -> StreamSupport.stream(h.spliterator(), false).map(Header::key).iterator(); }
    public String get(Headers h, String key) { Header x = h.lastHeader(key); return x == null ? null : new String(x.value(), UTF_8); }
});
Span span = tracer.spanBuilder("order-events process").setParent(parent).setSpanKind(SpanKind.CONSUMER).startSpan();

// ---- threads: keep context when handing work to an executor ----
ExecutorService pool = Context.taskWrapping(Executors.newFixedThreadPool(8));
pool.submit(() -> inventoryClient.reserve(sku, quantity));   // runs with the caller's context`,
    hl: [5, 10, 14, 17],
    notes: [
      { line: 5, text: 'inject(): serialises trace ID, current span ID and flags into a "traceparent" header.' },
      { line: 10, text: 'extract(): parses the header back into a Context.' },
      { line: 14, text: 'setParent(parent): the consumer span becomes a child of the producer span – same trace.' },
      { line: 17, text: 'Context is a ThreadLocal; taskWrapping captures it at submit() and restores it in the worker.' },
    ],
    output: `producer headers: traceparent=00-4bf92f3577b34da6a3ce929d0e0e4736-a3ce929d0e0e4736-01
consumer span:    trace_id=4bf92f3577b34da6a3ce929d0e0e4736 parent_span_id=a3ce929d0e0e4736 kind=CONSUMER`,
    outputLang: 'text',
    fit: 'Context propagation is what turns separate per-service spans into one trace. Instrumented Kafka clients do this for you; this is what happens underneath.',
  },
  {
    id: 'micrometer-prometheus',
    title: 'Prometheus metrics instrumentation (Micrometer)',
    lang: 'java',
    file: 'OrderMetrics.java',
    tags: ['prometheus', 'micrometer', 'counter', 'gauge', 'histogram', 'java'],
    module: 'metrics-basics',
    what: 'Counter, timer (histogram) and gauge with bounded labels, exposed at /actuator/prometheus.',
    code: `@Component
public class OrderMetrics {
    private final Counter orders;
    private final Timer paymentTimer;

    public OrderMetrics(MeterRegistry registry, OrderQueue queue) {
        this.orders = Counter.builder("orders_created_total")
                .description("Orders created")
                .tag("channel", "web")                      // bounded label values only!
                .register(registry);
        this.paymentTimer = Timer.builder("payment_client_duration")
                .publishPercentileHistogram()                // emit _bucket series for histogram_quantile
                .serviceLevelObjectives(Duration.ofMillis(500), Duration.ofSeconds(2))
                .register(registry);
        Gauge.builder("order_queue_depth", queue, OrderQueue::size).register(registry);
    }

    public OrderResponse timed(Supplier<OrderResponse> call) {
        orders.increment();
        return paymentTimer.record(call);
    }
}
# application.yml
# management.endpoints.web.exposure.include: health,prometheus`,
    hl: [7, 9, 12, 15],
    notes: [
      { line: 7, text: 'Counter: monotonically increasing. Prometheus adds the _total suffix convention.' },
      { line: 9, text: 'Never use customer IDs, order IDs or trace IDs as tags – cardinality explosion.' },
      { line: 12, text: 'Histogram buckets are counters, so they can be aggregated across pods.' },
      { line: 15, text: 'Gauge: sampled at scrape time from a live value.' },
    ],
    output: `# HELP orders_created_total Orders created
# TYPE orders_created_total counter
orders_created_total{channel="web"} 182344.0
# TYPE payment_client_duration_seconds histogram
payment_client_duration_seconds_bucket{le="0.5"} 176102
payment_client_duration_seconds_bucket{le="2.0"} 181877
payment_client_duration_seconds_bucket{le="+Inf"} 182344
payment_client_duration_seconds_count 182344
payment_client_duration_seconds_sum 41230.7
order_queue_depth 3.0`,
    outputLang: 'text',
    fit: 'Exporter/instrumentation layer: Prometheus scrapes this text endpoint every scrape interval.',
  },
  {
    id: 'promql-examples',
    title: 'PromQL queries for a RED dashboard',
    lang: 'promql',
    file: 'queries.promql',
    tags: ['promql', 'rate', 'histogram_quantile', 'red', 'slo'],
    module: 'promql',
    what: 'Rate, error ratio, p95 latency and SLO burn rate – the queries behind most service dashboards and alerts.',
    code: `# Rate: requests per second per service
sum by (service) (rate(http_requests_total[5m]))

# Errors: 5xx ratio for the gateway (0..1)
sum(rate(http_requests_total{service="api-gateway",status=~"5.."}[5m]))
  /
sum(rate(http_requests_total{service="api-gateway"}[5m]))

# Duration: p95 latency per service from histogram buckets
histogram_quantile(0.95, sum by (service, le) (rate(http_request_duration_seconds_bucket[5m])))

# Saturation: share of DB pool in use
hikaricp_connections_active / hikaricp_connections_max

# SLO burn rate for a 99.9% availability SLO (1h window)
( sum(rate(http_requests_total{status=~"5.."}[1h])) / sum(rate(http_requests_total[1h])) ) / 0.001`,
    hl: [2, 5, 10, 16],
    notes: [
      { line: 2, text: 'rate() on a counter, then aggregate away everything except service.' },
      { line: 5, text: '=~ is a regex matcher: any 5xx status.' },
      { line: 10, text: 'Keep le in the by() clause – histogram_quantile needs the buckets.' },
      { line: 16, text: 'Burn rate > 1 means the error budget is being spent faster than planned.' },
    ],
    output: `{service="api-gateway"}  20.1
{service="order-service"}   20.1
error ratio:             0.006
p95 {service="order-service"} 0.231
burn rate:               6.0   (budget burning 6× too fast)`,
    outputLang: 'text',
    fit: 'Query layer: Grafana panels and Alertmanager rules run these against Prometheus. Try them in the PromQL playground (module 8).',
  },
  {
    id: 'grafana-dashboard',
    title: 'Grafana dashboard panel (JSON model)',
    lang: 'json',
    file: 'order-service-red-dashboard.json',
    tags: ['grafana', 'dashboard', 'panel', 'json'],
    module: 'metrics-collection',
    what: 'A time-series panel with a threshold and a data link to traces, as stored in a dashboard JSON model.',
    code: `{
  "title": "Order Service – RED",
  "templating": { "list": [{ "name": "service", "type": "query", "query": "label_values(http_requests_total, service)" }] },
  "panels": [
    {
      "type": "timeseries",
      "title": "p95 latency – $service",
      "datasource": { "type": "prometheus", "uid": "prom" },
      "targets": [{
        "expr": "histogram_quantile(0.95, sum by (le) (rate(http_request_duration_seconds_bucket{service=\\"$service\\"}[$__rate_interval])))",
        "legendFormat": "p95"
      }],
      "fieldConfig": {
        "defaults": {
          "unit": "s",
          "thresholds": { "mode": "absolute", "steps": [{ "color": "green", "value": null }, { "color": "red", "value": 1 }] },
          "links": [{ "title": "Slow traces", "url": "/explore?left={\\"datasource\\":\\"tempo\\",\\"queries\\":[{\\"query\\":\\"{ duration > 1s && resource.service.name = \\\\\\"$service\\\\\\" }\\"}]}" }]
        }
      }
    }
  ]
}`,
    hl: [3, 10, 16, 17],
    notes: [
      { line: 3, text: 'Template variable – one dashboard for every service.' },
      { line: 10, text: '$__rate_interval picks a safe rate window for the current scrape interval.' },
      { line: 16, text: 'Thresholds colour the panel red above 1 s.' },
      { line: 17, text: 'A data link: click the graph → open matching slow traces in Tempo (TraceQL).' },
    ],
    output: `Panel renders one p95 line per selected service with a red threshold at 1 s; clicking a point opens Explore with slow traces for that service.`,
    outputLang: 'text',
    fit: 'Visualisation layer – Grafana queries Prometheus (metrics), Loki/Elasticsearch (logs) and Tempo/Jaeger (traces) and links them.',
  },
  {
    id: 'otel-collector',
    title: 'OpenTelemetry Collector configuration',
    lang: 'yaml',
    file: 'otel-collector.yaml',
    tags: ['opentelemetry', 'collector', 'yaml', 'pipelines', 'tail sampling', 'otlp'],
    module: 'opentelemetry',
    what: 'Receivers, processors (including tail sampling), exporters and pipelines for traces, metrics and logs.',
    code: `receivers:
  otlp:
    protocols:
      grpc: { endpoint: 0.0.0.0:4317 }
      http: { endpoint: 0.0.0.0:4318 }

processors:
  memory_limiter: { check_interval: 1s, limit_percentage: 80, spike_limit_percentage: 20 }
  resource:
    attributes:
      - { key: deployment.environment, value: prod, action: upsert }
  tail_sampling:
    decision_wait: 10s
    policies:
      - { name: errors,  type: status_code, status_code: { status_codes: [ERROR] } }
      - { name: slow,    type: latency,     latency: { threshold_ms: 2000 } }
      - { name: normal,  type: probabilistic, probabilistic: { sampling_percentage: 5 } }
  batch: { send_batch_size: 8192, timeout: 5s }

connectors:
  spanmetrics: {}          # derive RED metrics from spans

exporters:
  otlp/tempo: { endpoint: tempo:4317, tls: { insecure: true } }
  prometheusremotewrite: { endpoint: http://mimir:9009/api/v1/push }
  otlphttp/loki: { endpoint: http://loki:3100/otlp }

service:
  pipelines:
    traces:  { receivers: [otlp], processors: [memory_limiter, resource, tail_sampling, batch], exporters: [otlp/tempo, spanmetrics] }
    metrics: { receivers: [otlp, spanmetrics], processors: [memory_limiter, batch], exporters: [prometheusremotewrite] }
    logs:    { receivers: [otlp], processors: [memory_limiter, resource, batch], exporters: [otlphttp/loki] }`,
    hl: [2, 8, 12, 18, 21, 30],
    notes: [
      { line: 2, text: 'OTLP receiver on the standard ports.' },
      { line: 8, text: 'memory_limiter first: refuse data before the collector runs out of memory (backpressure).' },
      { line: 12, text: 'Tail sampling: buffer each trace for 10 s, then keep errors, slow traces and 5% of the rest.' },
      { line: 18, text: 'batch last: fewer, larger export requests.' },
      { line: 21, text: 'A connector is an exporter for one pipeline and a receiver for another.' },
      { line: 30, text: 'A pipeline wires receivers → processors → exporters for one signal.' },
    ],
    output: `2026-11-26T10:00:02Z info service@v0.x Everything is ready. Begin running and processing data.
2026-11-26T10:00:12Z info tail_sampling: sampled=412 dropped=7588 (errors=37, slow=95, probabilistic=280)`,
    outputLang: 'text',
    fit: 'Collection/processing layer between applications and backends. Changing backends means changing exporters here – not re-instrumenting apps.',
  },
  {
    id: 'fluent-bit',
    title: 'Fluent Bit configuration (Kubernetes)',
    lang: 'ini',
    file: 'fluent-bit.conf',
    tags: ['fluent bit', 'logs', 'kubernetes', 'shipper', 'buffer'],
    module: 'log-pipeline',
    what: 'Tail container logs, parse JSON, enrich with Kubernetes metadata, buffer to disk and ship to OpenSearch.',
    code: `[SERVICE]
    Flush             5
    Log_Level         info
    storage.path      /var/fluent-bit/state/
    storage.max_chunks_up 128

[INPUT]
    Name              tail
    Path              /var/log/containers/*_shop_*.log
    Tag               kube.*
    multiline.parser  cri
    DB                /var/fluent-bit/state/tail.db
    Mem_Buf_Limit     50MB
    storage.type      filesystem

[FILTER]
    Name              kubernetes
    Match             kube.*
    Merge_Log         On
    Keep_Log          Off

[OUTPUT]
    Name              opensearch
    Match             kube.*
    Host              opensearch.logging.svc
    Port              9200
    Logstash_Format   On
    Logstash_Prefix   logs-shop
    Retry_Limit       10
    Suppress_Type_Name On`,
    hl: [2, 9, 12, 13, 14, 19, 29],
    notes: [
      { line: 2, text: 'Flush: send buffered records every 5 s (batching).' },
      { line: 9, text: 'Tail the files where the container runtime writes stdout/stderr.' },
      { line: 12, text: 'Offset DB: after a restart Fluent Bit resumes where it stopped.' },
      { line: 13, text: 'Memory cap; when reached the input is paused (backpressure).' },
      { line: 14, text: 'Filesystem buffering survives restarts and output outages.' },
      { line: 19, text: 'Merge_Log parses JSON log lines into fields.' },
      { line: 29, text: 'Retry failed chunks up to 10 times, then drop – a possible source of log loss.' },
    ],
    output: `[2026/11/26 10:00:05] [ info] [input:tail:tail.0] inotify_fs_add(): inode=1029 name=/var/log/containers/order-service-0_shop_app.log
[2026/11/26 10:00:10] [ info] [output:opensearch:opensearch.0] 2048 records flushed
[2026/11/26 10:07:44] [ warn] [engine] failed to flush chunk '1-1764151664.flb', retry in 9 seconds: task_id=3`,
    outputLang: 'text',
    fit: 'Log agent/shipper running as a DaemonSet on every node, between container stdout and the search backend.',
  },
  {
    id: 'es-query',
    title: 'Elasticsearch / OpenSearch query DSL',
    lang: 'json',
    file: 'POST logs-shop-*/_search',
    tags: ['elasticsearch', 'opensearch', 'query dsl', 'aggregation', 'kql'],
    module: 'log-search',
    what: 'Find ERROR logs from payment-service containing "timeout" in the last 15 minutes and count them per host.',
    code: `{
  "query": {
    "bool": {
      "filter": [
        { "term":  { "level": "ERROR" } },
        { "term":  { "service": "payment-service" } },
        { "range": { "@timestamp": { "gte": "now-15m" } } }
      ],
      "must": [
        { "match": { "message": "timeout" } }
      ]
    }
  },
  "aggs": {
    "by_host": { "terms": { "field": "host", "size": 10 } },
    "per_minute": { "date_histogram": { "field": "@timestamp", "fixed_interval": "1m" } }
  },
  "sort": [{ "@timestamp": "desc" }],
  "size": 50
}`,
    hl: [4, 5, 9, 15, 16],
    notes: [
      { line: 4, text: 'filter: yes/no clauses, cached and not scored – use for exact fields and time ranges.' },
      { line: 5, text: 'term on a keyword field = exact match (case-sensitive).' },
      { line: 9, text: 'must + match: full-text, analysed, scored.' },
      { line: 15, text: 'terms aggregation = "group by host".' },
      { line: 16, text: 'date_histogram = the bar chart above Kibana\'s Discover.' },
    ],
    output: `{ "hits": { "total": { "value": 214 } },
  "aggregations": { "by_host": { "buckets": [ { "key": "payment-service-0", "doc_count": 109 }, { "key": "payment-service-1", "doc_count": 105 } ] } } }

KQL equivalent: level:ERROR and service:payment-service and timeout`,
    outputLang: 'json',
    fit: 'Search layer: Kibana/OpenSearch Dashboards translate KQL into this DSL. The log explorer in module 4 shows the translation live.',
  },
  {
    id: 'datadog-attrs',
    title: 'Datadog trace attributes and log correlation',
    lang: 'java',
    file: 'DatadogTagging.java',
    tags: ['datadog', 'apm', 'tags', 'unified service tagging', 'dd.trace_id'],
    module: 'tracing-tools',
    what: 'Unified service tagging (env/service/version), custom span tags and the log fields Datadog uses to link logs to traces.',
    code: `// Agent: java -javaagent:dd-java-agent.jar -Ddd.service=order-service -Ddd.env=prod -Ddd.version=4.12.3 \\
//            -Ddd.logs.injection=true -jar app.jar
import datadog.trace.api.Trace;
import io.opentracing.util.GlobalTracer;

public class OrderService {
    @Trace(operationName = "order.load_cart", resourceName = "OrderService.loadCart")
    public Cart loadCart(String cartId, String customerId) {
        var span = GlobalTracer.get().activeSpan();
        span.setTag("cart.id", cartId);                     // custom tag – searchable in Trace Explorer
        span.setTag("customer.tier", tierOf(customerId));  // keep cardinality reasonable for facets
        return carts.find(cartId, customerId);
    }
}

// With dd.logs.injection=true every log event gets:
//   dd.trace_id, dd.span_id, dd.service, dd.env, dd.version
// so Datadog can link logs ↔ traces. (Datadog can also ingest OpenTelemetry/OTLP and W3C traceparent.)`,
    hl: [1, 2, 7, 10, 16],
    notes: [
      { line: 1, text: 'Unified service tagging: the same env/service/version on traces, metrics and logs.' },
      { line: 2, text: 'Log injection adds trace IDs to the logging MDC automatically.' },
      { line: 7, text: '@Trace creates a custom span (Datadog\'s own API).' },
      { line: 10, text: 'Span tags become filterable facets in APM.' },
      { line: 16, text: 'These fields are what makes the "View related logs" button work.' },
    ],
    output: `{"message":"Created order ord-104233 in 279 ms","dd.trace_id":"5712918842107366198","dd.span_id":"8163001174823710002","dd.service":"order-service","dd.env":"prod","dd.version":"4.12.3"}`,
    outputLang: 'json',
    fit: 'Vendor-specific instrumentation path (Datadog agent) – an alternative to the OTel SDK → Collector path. Note Datadog shows trace IDs in decimal (64-bit) by default.',
  },
];
