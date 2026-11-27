/** Lightweight incident list (no simulation code) – used by search and the dashboard. */
export const INCIDENT_META = [
  { id: 'high-latency', title: 'Incident 1 · High API latency', alert: 'CheckoutLatencyHigh: p95 of POST /api/v1/orders above 1 s for 5m' },
  { id: 'http-500', title: 'Incident 2 · Increased HTTP 500 errors', alert: 'CheckoutErrorRateHigh: 5xx ratio above 2% for 5m' },
  { id: 'db-pool', title: 'Incident 3 · Database connection pool exhaustion', alert: 'CheckoutErrorRateHigh + latency: 5xx ratio above 2% for 5m' },
  { id: 'jvm-gc', title: 'Incident 4 · JVM memory pressure & garbage collection', alert: 'CheckoutLatencyP99High: p99 above 1.5 s for 10m' },
  { id: 'payment-timeout', title: 'Incident 5 · Payment service timeout', alert: 'CheckoutErrorRateHigh: 5xx ratio above 2% for 5m' },
  { id: 'high-cpu', title: 'Incident 6 · High CPU utilization', alert: 'CheckoutLatencyHigh: p95 of POST /api/v1/orders above 1 s for 5m' },
  { id: 'collector-down', title: 'Incident 7 · Missing logs (collector failure)', alert: 'Support escalation: "the log search shows no logs for the failing checkouts"' },
  { id: 'context-lost', title: 'Incident 8 · Missing traces (context propagation)', alert: 'Developer report: "checkout traces stop at order-service since this morning"' },
  { id: 'retry-storm', title: 'Incident 9 · Increased request retries', alert: 'PaymentProcessorCallRateAnomaly: outbound processor calls 2× baseline' },
  { id: 'queue-backlog', title: 'Incident 10 · Message queue backlog', alert: 'Customer complaints: "order confirmation email arrives 10 minutes late"' },
] as const;
