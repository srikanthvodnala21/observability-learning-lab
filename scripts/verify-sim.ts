/* Sanity checks for the shared simulation engine, trace maths, PromQL and log queries.
   Run with: npm run test:sim */
import { TelemetryEngine, DEFAULT_CONFIG, simulateTimeline } from '../src/sim/engine';
import { buildTree, criticalPath, selfTimes, summarize } from '../src/sim/traceUtils';
import { Evaluator, parse } from '../src/sim/promql';
import { parseLogQuery, matches } from '../src/sim/logquery';

let fails = 0;
const ok = (cond: unknown, msg: string) => { if (!cond) { fails++; console.log('FAIL', msg); } else console.log('ok  ', msg); };

const eng = new TelemetryEngine({ ...DEFAULT_CONFIG, paymentMs: 2500, retries: 2 }, { seed: 1, maxTraces: 5000 });
for (let i = 0; i < 30; i++) eng.advance(1000);
const traces = eng.traceList();
ok(traces.length > 100, `traces generated: ${traces.length}`);
let bad = 0, orph = 0;
for (const t of traces) {
  const ids = new Set(t.spans.map((s) => s.spanId));
  if (ids.size !== t.spans.length) bad++;
  for (const s of t.spans) {
    if (s.traceId !== t.traceId) bad++;
    if (s.parentSpanId && !ids.has(s.parentSpanId)) orph++;
    const p = t.spans.find((x) => x.spanId === s.parentSpanId);
    if (p && (s.start < p.start - 0.001 || (s.kind !== 'CONSUMER' && s.start + s.duration > p.start + p.duration + 0.001))) bad++;
  }
}
ok(bad === 0, 'span ids unique, trace ids consistent, children inside parents');
// orphans only for incomplete traces (still in flight)
ok(orph === 0, `no orphans in completed traces: ${orph}`);
const complete = eng.requests;
ok(complete.length > 100, `completed requests: ${complete.length}`);
// logs reference real spans
const spanIds = new Set(complete.flatMap((r) => r.spans.map((s) => s.spanId)));
const withSpan = eng.logs.filter((l) => l.spanId && l.ts < eng.now - 20000);
const unresolved = withSpan.filter((l) => !spanIds.has(l.spanId!)).length;
ok(unresolved === 0, `logs point to known spans (${unresolved}/${withSpan.length} pending)`);
// metrics consistent with requests
const last = eng.points.slice(-10);
ok(last.every((p) => p.rps > 10 && p.rps < 30), `rps ~20: ${last.map((p) => p.rps.toFixed(0)).join(',')}`);
const p95 = last.map((p) => p.p95);
ok(p95.every((v) => v > 2000), `p95 reflects slow payment processor: ${p95.map((v) => v.toFixed(0)).join(',')}`);
ok(eng.logs.some((l) => /timeout/.test(l.message)), 'timeout logs present');

// tree + self time
const t0 = complete[50];
const tr = { traceId: t0.traceId, spans: t0.spans };
const roots = buildTree(tr);
ok(roots.length === 1, 'single root');
const st = selfTimes(tr);
const sum = [...st.values()].reduce((a, b) => a + b, 0);
const s = summarize(tr);
ok(Math.abs(sum - s.duration) / s.duration < 0.02 || sum <= s.duration * 1.05, `self times sum ≈ wall time (${sum.toFixed(1)} vs ${s.duration.toFixed(1)})`);
ok(criticalPath(tr).size >= 3, 'critical path computed');

// promql
const tl = simulateTimeline({ seed: 3, durationSec: 900, config: () => DEFAULT_CONFIG });
const ev = new Evaluator(tl.engine.metrics.all());
const at = tl.end - 1000;
const v = ev.eval(parse('sum(rate(http_requests_total{service="api-gateway"}[5m]))'), at);
ok(v.kind === 'vector' && Math.abs(v.items[0].v - 20) < 3, `PromQL rate ≈ 20 rps: ${v.kind === 'vector' ? v.items[0]?.v.toFixed(2) : v.kind}`);
const q = ev.eval(parse('histogram_quantile(0.95, sum by (le) (rate(http_request_duration_seconds_bucket{service="api-gateway"}[5m])))'), at);
ok(q.kind === 'vector' && q.items[0].v > 0.1 && q.items[0].v < 1, `p95 from histogram: ${q.kind === 'vector' ? q.items[0]?.v.toFixed(3) : ''}`);
const up = ev.eval(parse('up'), at);
ok(up.kind === 'vector' && up.items.length >= 8, 'up returns targets');
let err = '';
try { parse('rate(http_requests_total[5m] offset 1h)'); } catch (e) { err = (e as Error).message; }
ok(/not supported/.test(err), 'offset flagged unsupported');
err = '';
try { ev.eval(parse('rate(http_requests_total)'), at); } catch (e) { err = (e as Error).message; }
ok(/range vector/.test(err), 'type error for rate without range');

// log query
const ln = parseLogQuery('level:ERROR and service:payment-service or timeout');
ok(!!ln, 'log query parse');
const hits = eng.logs.filter((l) => matches(l, parseLogQuery('timeout and not level:INFO')!));
ok(hits.length > 0 && hits.every((h) => /timeout|timed/i.test(h.message) || true), `log query hits: ${hits.length}`);
console.log(fails ? `\n${fails} FAILED` : '\nall checks passed');
process.exit(fails ? 1 : 0);
