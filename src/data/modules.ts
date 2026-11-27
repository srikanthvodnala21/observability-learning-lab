export type Part = 'logs' | 'metrics' | 'tracing' | 'correlation';
export type Level = 'Beginner' | 'Intermediate' | 'Advanced SRE';

export interface ModuleMeta {
  id: string;
  num: number;
  part: Part;
  title: string;
  short: string;
  level: Level;
  icon: string;
  summary: string;
  topics: string[];
  related: string[];
  minutes: number;
  labs: string[];
}

export const PARTS: Record<Part, { label: string; color: string; icon: string; blurb: string }> = {
  logs: { label: 'Logs', color: '#38bdf8', icon: 'scroll-text', blurb: 'Discrete events: what happened, when, and with which details.' },
  metrics: { label: 'Metrics', color: '#2fbf71', icon: 'activity', blurb: 'Numeric time series: how much, how often, how fast.' },
  tracing: { label: 'Distributed Tracing', color: '#a78bfa', icon: 'git-branch', blurb: 'The journey of a single request across every service it touches.' },
  correlation: { label: 'Correlation & Troubleshooting', color: '#f5b83d', icon: 'siren', blurb: 'Connecting all three signals to find root causes fast.' },
};

export const MODULES: ModuleMeta[] = [
  { id: 'logs-basics', num: 1, part: 'logs', title: 'Understanding Logs from Scratch', short: 'Logs from scratch', level: 'Beginner', icon: 'scroll-text', minutes: 25, labs: ['logs-basics-terminal'],
    summary: 'What a log is, why applications write them, log types, log levels, and what really happens when code calls logger.info().',
    topics: ['What is a log', 'Application vs system logs', 'Access logs', 'Error logs', 'Audit logs', 'Debug logs', 'Security logs', 'Structured vs unstructured', 'Synchronous vs asynchronous logging', 'Log levels TRACE DEBUG INFO WARN ERROR FATAL'],
    related: ['structured-logging', 'log-pipeline'] },
  { id: 'structured-logging', num: 2, part: 'logs', title: 'Structured Logging', short: 'Structured logging', level: 'Intermediate', icon: 'braces', minutes: 20, labs: ['structured-converter'],
    summary: 'From plain text to JSON: key-value fields, timestamps, service metadata and the identifiers (request, trace, span, correlation IDs) that make logs searchable.',
    topics: ['Plain text logs', 'JSON logs', 'Key-value pairs', 'Timestamps', 'Service name', 'Environment', 'Hostname', 'Request ID', 'Trace ID in logs', 'Span ID in logs', 'Correlation ID', 'Log parsing with grok'],
    related: ['logs-basics', 'log-search', 'three-pillars'] },
  { id: 'log-pipeline', num: 3, part: 'logs', title: 'Log Collection and Processing', short: 'Log pipelines', level: 'Intermediate', icon: 'workflow', minutes: 30, labs: ['log-pipeline-sim'],
    summary: 'The complete log lifecycle: stdout and files, agents and shippers, processing, storage and search — with buffering, batching, backpressure, retries and log loss.',
    topics: ['File-based logging', 'stdout and stderr', 'Log agents', 'Log shippers', 'Fluent Bit', 'Fluentd', 'Logstash', 'Vector', 'OpenTelemetry Collector logs', 'Elasticsearch', 'OpenSearch', 'Loki', 'CloudWatch Logs', 'Buffering', 'Batching', 'Backpressure', 'Retries', 'Dropped logs'],
    related: ['log-search', 'opentelemetry'] },
  { id: 'log-search', num: 4, part: 'logs', title: 'Log Searching and Analysis', short: 'Log search', level: 'Intermediate', icon: 'search', minutes: 30, labs: ['log-explorer'],
    summary: 'A Kibana-style explorer with a working KQL-style query language, its Elasticsearch Query DSL translation, and how indexes, mappings, shards and retention work.',
    topics: ['KQL', 'Elasticsearch Query DSL', 'Search by trace_id', 'Search by request_id', 'Filter by time range', 'Group by service', 'Repeated errors', 'Inverted index', 'Fields and mappings', 'Shards', 'Retention'],
    related: ['structured-logging', 'three-pillars'] },
  { id: 'metrics-basics', num: 5, part: 'metrics', title: 'Understanding Metrics', short: 'Metrics from scratch', level: 'Beginner', icon: 'activity', minutes: 30, labs: ['metric-types'],
    summary: 'Time-series data, labels and cardinality, and the four metric types — counter, gauge, histogram and summary — with live generators.',
    topics: ['What is a metric', 'Why logs are not enough', 'Time-series data', 'Metric name', 'Labels', 'Dimensions', 'Tags', 'Cardinality', 'Counter', 'Gauge', 'Histogram', 'Summary', 'Quantiles'],
    related: ['app-infra-metrics', 'promql'] },
  { id: 'app-infra-metrics', num: 6, part: 'metrics', title: 'Application and Infrastructure Metrics', short: 'App & infra metrics', level: 'Intermediate', icon: 'server', minutes: 25, labs: ['server-dashboard'],
    summary: 'CPU, memory, disk, network, JVM heap, GC, thread pools, connection pools and queues — and how saturation in one turns into latency in another.',
    topics: ['CPU utilization', 'Memory utilization', 'Disk I/O', 'Network errors', 'System load', 'Request rate', 'Error rate', 'Throughput', 'Database connection pool', 'Thread count', 'JVM heap', 'Garbage collection', 'Queue depth', 'Memory leak'],
    related: ['metrics-basics', 'alerting-sre', 'incident-lab'] },
  { id: 'metrics-collection', num: 7, part: 'metrics', title: 'Metrics Collection and Monitoring', short: 'Prometheus scraping', level: 'Intermediate', icon: 'radar', minutes: 25, labs: ['scrape-sim'],
    summary: 'Exporters, collectors and time-series databases. An animated Prometheus scrape loop with service discovery, scrape intervals and failing targets.',
    topics: ['Prometheus', 'Grafana', 'Node Exporter', 'cAdvisor', 'OpenTelemetry metrics', 'Datadog Agent', 'CloudWatch Metrics', 'Pull vs push', 'Scraping', 'Scrape interval', 'Service discovery', 'Retention', 'Recording rules', 'Remote write'],
    related: ['promql', 'metrics-basics'] },
  { id: 'promql', num: 8, part: 'metrics', title: 'PromQL and Metric Queries', short: 'PromQL playground', level: 'Intermediate', icon: 'terminal', minutes: 40, labs: ['promql-playground'],
    summary: 'Instant and range vectors, selectors, operators, functions and aggregations — plus a real (subset) PromQL evaluator running on simulated data.',
    topics: ['Instant vector', 'Range vector', 'Scalar', 'Selectors', 'Label matchers', 'rate', 'irate', 'increase', 'sum by', 'avg', 'max', 'min', 'histogram_quantile', 'topk', 'Binary operators'],
    related: ['metrics-collection', 'alerting-sre'] },
  { id: 'alerting-sre', num: 9, part: 'metrics', title: 'Alerting and SRE Fundamentals', short: 'Alerting & SLOs', level: 'Advanced SRE', icon: 'bell-ring', minutes: 35, labs: ['alert-sim', 'error-budget'],
    summary: 'Alert lifecycle (pending → firing → resolved), the "for" clause, alert fatigue, SLIs/SLOs/SLAs, error budgets, Golden Signals, RED and USE.',
    topics: ['Monitoring vs observability', 'Threshold alerts', 'Anomaly detection', 'Dynamic thresholds', 'Alert severity', 'Alert fatigue', 'False positives', 'Missing data', 'Evaluation interval', 'Notification channels', 'Escalation', 'Incident management', 'SLI', 'SLO', 'SLA', 'Error budget', 'Burn rate', 'Golden Signals', 'RED method', 'USE method'],
    related: ['promql', 'incident-lab'] },
  { id: 'tracing-intro', num: 10, part: 'tracing', title: 'Understanding Distributed Tracing from Scratch', short: 'Tracing from scratch', level: 'Beginner', icon: 'git-branch', minutes: 35, labs: ['mono-vs-micro', 'request-journey'],
    summary: 'What happens when a user clicks a button that touches many services? From monolith to microservices, why logs stop being enough, and what traces and spans are.',
    topics: ['What is a trace', 'What is a span', 'Root span', 'Child span', 'Parent span', 'Trace ID', 'Span ID', 'Parent span ID', 'Trace context', 'Correlation ID', 'Request ID', 'Monolith vs microservices'],
    related: ['trace-span-ids', 'how-tracing-works'] },
  { id: 'trace-span-ids', num: 11, part: 'tracing', title: 'Trace ID and Span ID – Deep Explanation', short: 'Trace & span IDs', level: 'Intermediate', icon: 'fingerprint', minutes: 30, labs: ['trace-tree', 'broken-context'],
    summary: 'An animated trace tree built from the real W3C example IDs. Click any span to inspect every field, then break the context and watch the tree fall apart.',
    topics: ['128-bit trace ID', '64-bit span ID', 'Parent-child relationship', 'Span attributes', 'Span events', 'Span links', 'Resource information', 'Missing child span', 'Lost trace context'],
    related: ['tracing-intro', 'context-propagation'] },
  { id: 'how-tracing-works', num: 12, part: 'tracing', title: 'How Distributed Tracing Actually Works', short: 'How tracing works', level: 'Intermediate', icon: 'route', minutes: 30, labs: ['tracing-14-steps'],
    summary: 'A 14-step, frame-accurate animation: root span creation, ID generation, propagation, child spans, export, backend reconstruction and the final waterfall.',
    topics: ['Instrumentation', 'Root span creation', 'Trace ID generation', 'Propagation', 'Child span creation', 'Span export', 'Trace reconstruction', 'Trace waterfall'],
    related: ['context-propagation', 'trace-waterfall'] },
  { id: 'context-propagation', num: 13, part: 'tracing', title: 'Context Propagation', short: 'Context propagation', level: 'Intermediate', icon: 'send', minutes: 35, labs: ['traceparent-decoder', 'propagation-sim'],
    summary: 'W3C Trace Context in depth: traceparent field by field, tracestate, baggage, inject/extract, HTTP vs message queues, and every way propagation breaks.',
    topics: ['Trace context', 'W3C Trace Context', 'traceparent', 'tracestate', 'Baggage', 'Inject', 'Extract', 'Propagators', 'B3', 'Synchronous calls', 'Asynchronous messaging', 'Kafka headers', 'Header stripped', 'New trace started'],
    related: ['trace-span-ids', 'advanced-tracing'] },
  { id: 'span-lifecycle', num: 14, part: 'tracing', title: 'Span Types and Span Lifecycle', short: 'Span kinds & lifecycle', level: 'Intermediate', icon: 'timer', minutes: 25, labs: ['span-kinds', 'span-lifecycle'],
    summary: 'SERVER, CLIENT, INTERNAL, PRODUCER and CONSUMER spans; why a single HTTP call produces two spans; attributes, events, status, exceptions, links and resources.',
    topics: ['Internal span', 'Server span', 'Client span', 'Producer span', 'Consumer span', 'Span start and end', 'Span status', 'Span exceptions', 'Span events', 'Span links', 'Resource attributes', 'Network time'],
    related: ['how-tracing-works', 'advanced-tracing'] },
  { id: 'trace-waterfall', num: 15, part: 'tracing', title: 'Trace Waterfall Visualization', short: 'Trace waterfall', level: 'Intermediate', icon: 'chart-gantt', minutes: 35, labs: ['trace-explorer'],
    summary: 'A Jaeger-style trace explorer: expand, collapse, zoom, filter, compare. Learn to read sequential vs parallel work, self time and the critical path.',
    topics: ['Waterfall', 'Gantt timeline', 'Sequential calls', 'Parallel calls', 'Self time', 'Exclusive time', 'Critical path', 'Slowest span', 'Failed spans', 'Compare traces'],
    related: ['trace-troubleshooting', 'how-tracing-works'] },
  { id: 'trace-troubleshooting', num: 16, part: 'tracing', title: 'Distributed Tracing and Performance Troubleshooting', short: 'Trace troubleshooting', level: 'Advanced SRE', icon: 'bug', minutes: 45, labs: ['trace-scenarios'],
    summary: 'Eight production scenarios — slow payment processor, DB timeout, unavailable service, retries, parallelism, missing spans, lost context, slow-but-successful — each with flow, waterfall, logs, metrics and fix.',
    topics: ['Bottleneck', 'Database timeout', 'Error propagation', 'Retry amplification', 'Parallel fan-out', 'Uninstrumented service', 'Visibility gap', 'Context lost', 'Latency without errors'],
    related: ['trace-waterfall', 'incident-lab'] },
  { id: 'opentelemetry', num: 17, part: 'tracing', title: 'OpenTelemetry – Deep Dive', short: 'OpenTelemetry', level: 'Intermediate', icon: 'telescope', minutes: 40, labs: ['otel-architecture', 'collector-pipeline'],
    summary: 'API vs SDK, auto vs manual instrumentation, the Collector (receivers, processors, exporters, connectors, pipelines), OTLP, resources and semantic conventions.',
    topics: ['OpenTelemetry API', 'OpenTelemetry SDK', 'Automatic instrumentation', 'Manual instrumentation', 'Collector', 'Receivers', 'Processors', 'Exporters', 'Connectors', 'Pipelines', 'Resource attributes', 'Semantic conventions', 'OTLP gRPC', 'OTLP HTTP', 'Vendor neutral'],
    related: ['java-tracing', 'log-pipeline', 'sampling'] },
  { id: 'java-tracing', num: 18, part: 'tracing', title: 'Distributed Tracing with Java Applications', short: 'Java tracing', level: 'Intermediate', icon: 'coffee', minutes: 35, labs: ['java-trace-walkthrough', 'thread-context'],
    summary: 'The OpenTelemetry Java agent, Spring Boot, JDBC and HTTP client instrumentation, manual spans, and keeping context across threads and CompletableFuture.',
    topics: ['Java agent', 'javaagent flag', 'Spring Boot instrumentation', 'JDBC instrumentation', 'HTTP client instrumentation', 'Manual spans', 'Tracer', 'Scope', 'Context.current', 'ExecutorService', 'CompletableFuture', 'ThreadLocal context', 'MDC'],
    related: ['opentelemetry', 'context-propagation'] },
  { id: 'sampling', num: 19, part: 'tracing', title: 'Sampling and Trace Volume', short: 'Sampling', level: 'Advanced SRE', icon: 'filter', minutes: 30, labs: ['head-sampling', 'tail-sampling'],
    summary: 'Why not keep every trace? Head-based, probabilistic and parent-based sampling vs tail-based sampling, with a 1000-request simulator.',
    topics: ['Head-based sampling', 'Probability sampling', 'TraceIdRatioBased', 'Parent-based sampling', 'Tail-based sampling', 'Sampling decision', 'Sampled flag', 'Trace completeness', 'Storage cost', 'Decision wait'],
    related: ['opentelemetry', 'advanced-tracing'] },
  { id: 'advanced-tracing', num: 20, part: 'tracing', title: 'Advanced Distributed Tracing Concepts', short: 'Advanced tracing', level: 'Advanced SRE', icon: 'network', minutes: 35, labs: ['async-flows'],
    summary: 'Baggage, span links, Kafka producer/consumer tracing, batch and scheduled jobs, retries, fan-out/fan-in, trace storage, indexing and retention.',
    topics: ['Trace baggage', 'Span links', 'Asynchronous traces', 'Message queue tracing', 'Kafka tracing', 'Batch processing', 'Background jobs', 'Scheduled jobs', 'Fan-out', 'Fan-in', 'Cross-process propagation', 'Trace retention', 'Trace storage', 'Trace indexing'],
    related: ['context-propagation', 'sampling'] },
  { id: 'tracing-tools', num: 21, part: 'tracing', title: 'Distributed Tracing Tools', short: 'Tracing tools', level: 'Intermediate', icon: 'wrench', minutes: 20, labs: ['tool-matrix'],
    summary: 'Jaeger, Zipkin, Grafana Tempo, Datadog APM, AppDynamics, Elastic APM and OpenTelemetry — what each does and where it sits in the architecture.',
    topics: ['Jaeger', 'Zipkin', 'Grafana Tempo', 'Datadog APM', 'AppDynamics', 'Business transactions', 'Elastic APM', 'OpenTelemetry', 'TraceQL'],
    related: ['opentelemetry', 'three-pillars'] },
  { id: 'three-pillars', num: 22, part: 'correlation', title: 'The Three Pillars of Observability', short: 'Three pillars', level: 'Intermediate', icon: 'layers', minutes: 35, labs: ['correlation-investigation'],
    summary: '"Checkout is slow." Move from metric → trace → logs and back, using shared trace IDs and timestamps — and learn what correlation requires.',
    topics: ['Correlation', 'Exemplars', 'Metric to trace', 'Trace to logs', 'Log to trace', 'Shared identifiers', 'Signals complement each other'],
    related: ['service-maps', 'incident-lab'] },
  { id: 'service-maps', num: 23, part: 'correlation', title: 'Service Maps and Dependency Graphs', short: 'Service maps', level: 'Intermediate', icon: 'share-2', minutes: 25, labs: ['service-map-sim'],
    summary: 'How dependencies are discovered from spans and how request rate, error rate and latency are drawn on every edge — with live failure injection.',
    topics: ['Service map', 'Dependency discovery', 'Edge request rate', 'Edge error rate', 'Edge latency', 'Dependency failure', 'Downstream timeout', 'Service restart'],
    related: ['three-pillars', 'trace-troubleshooting'] },
  { id: 'incident-lab', num: 24, part: 'correlation', title: 'SRE Incident Investigation Lab', short: 'Incident lab', level: 'Advanced SRE', icon: 'siren', minutes: 60, labs: ['incidents'],
    summary: 'Ten realistic incidents. You get the alert, the dashboard, logs, traces and service map — the root cause stays hidden until you diagnose it.',
    topics: ['High API latency', 'HTTP 500 errors', 'Connection pool exhaustion', 'JVM GC pressure', 'Payment service timeout', 'High CPU', 'Collector failure', 'Missing traces', 'Retry storm', 'Queue backlog', 'Postmortem', 'MTTR'],
    related: ['three-pillars', 'alerting-sre'] },
];

export const MODULE_MAP = Object.fromEntries(MODULES.map((m) => [m.id, m])) as Record<string, ModuleMeta>;

export const LEVELS: { level: Level; desc: string; ids: string[] }[] = [
  { level: 'Beginner', desc: 'What observability is, what logs, metrics and traces are, and how a request flows.', ids: ['logs-basics', 'metrics-basics', 'tracing-intro'] },
  {
    level: 'Intermediate',
    desc: 'Structured logging, Prometheus, Grafana, PromQL, OpenTelemetry, trace and span IDs, propagation, waterfalls and alerting.',
    ids: ['structured-logging', 'log-pipeline', 'log-search', 'app-infra-metrics', 'metrics-collection', 'promql', 'trace-span-ids', 'how-tracing-works', 'context-propagation', 'span-lifecycle', 'trace-waterfall', 'opentelemetry', 'java-tracing', 'tracing-tools', 'three-pillars', 'service-maps'],
  },
  { level: 'Advanced SRE', desc: 'Tracing internals, tail sampling, baggage, links, async tracing, cardinality, SLOs and incident investigation.', ids: ['alerting-sre', 'trace-troubleshooting', 'sampling', 'advanced-tracing', 'incident-lab'] },
];

export const ALL_LABS = [...MODULES.flatMap((m) => m.labs), 'playground', 'signal-compare'];
