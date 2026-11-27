/**
 * A small, honest PromQL subset: tokenizer → parser → evaluator.
 * It runs against the simulated time series produced by the shared engine.
 * Anything outside the subset raises a clear "unsupported" error rather than
 * silently returning something wrong.
 */
import type { Labels, Sample, Series } from './types';

/* ───────────── AST ───────────── */
export type MatchOp = '=' | '!=' | '=~' | '!~';
export interface Matcher {
  label: string;
  op: MatchOp;
  value: string;
}
export type Node =
  | { type: 'num'; value: number; src: string }
  | { type: 'str'; value: string; src: string }
  | { type: 'sel'; name: string; matchers: Matcher[]; range?: number; rangeSrc?: string; src: string }
  | { type: 'call'; fn: string; args: Node[]; src: string }
  | { type: 'agg'; op: string; by?: string[]; without?: string[]; param?: Node; expr: Node; src: string }
  | { type: 'bin'; op: string; lhs: Node; rhs: Node; on?: string[]; ignoring?: string[]; src: string }
  | { type: 'neg'; expr: Node; src: string }
  | { type: 'paren'; expr: Node; src: string };

export class PromQLError extends Error {
  constructor(
    msg: string,
    public kind: 'syntax' | 'unsupported' | 'type' = 'syntax',
  ) {
    super(msg);
  }
}

/* ───────────── tokenizer ───────────── */
interface Tok {
  t: 'id' | 'num' | 'str' | 'op' | 'dur' | 'eof';
  v: string;
  pos: number;
}
const OPS = ['==', '!=', '=~', '!~', '>=', '<=', '>', '<', '+', '-', '*', '/', '%', '^', '(', ')', '{', '}', '[', ']', ',', '=', ':', '@'];

function tokenize(src: string): Tok[] {
  const out: Tok[] = [];
  let i = 0;
  while (i < src.length) {
    const c = src[i];
    if (/\s/.test(c)) {
      i++;
      continue;
    }
    if (c === '#') break; // comment
    {
      const m = /^(\d+(?:ms|[smhdwy]))+(?![a-zA-Z0-9_])/.exec(src.slice(i));
      if (m) {
        out.push({ t: 'dur', v: m[0], pos: i });
        i += m[0].length;
        continue;
      }
    }
    if (c === '"' || c === "'" || c === '`') {
      let j = i + 1;
      let s = '';
      while (j < src.length && src[j] !== c) {
        if (src[j] === '\\' && j + 1 < src.length) {
          s += src[j + 1];
          j += 2;
        } else s += src[j++];
      }
      if (j >= src.length) throw new PromQLError(`unterminated string starting at position ${i + 1}`);
      out.push({ t: 'str', v: s, pos: i });
      i = j + 1;
      continue;
    }
    const num = /^(\d+\.?\d*(?:e[+-]?\d+)?|\.\d+)/i.exec(src.slice(i));
    if (num && !/[a-zA-Z_]/.test(src[i + num[0].length] ?? '')) {
      out.push({ t: 'num', v: num[0], pos: i });
      i += num[0].length;
      continue;
    }
    const id = /^[a-zA-Z_][a-zA-Z0-9_:]*/.exec(src.slice(i));
    if (id) {
      out.push({ t: 'id', v: id[0], pos: i });
      i += id[0].length;
      continue;
    }
    const op = OPS.find((o) => src.startsWith(o, i));
    if (op) {
      out.push({ t: 'op', v: op, pos: i });
      i += op.length;
      continue;
    }
    throw new PromQLError(`unexpected character "${c}" at position ${i + 1}`);
  }
  out.push({ t: 'eof', v: '', pos: src.length });
  return out;
}

export function parseDuration(d: string): number {
  const re = /(\d+)(ms|[smhdwy])/g;
  const mult: Record<string, number> = { ms: 1, s: 1000, m: 60000, h: 3600000, d: 86400000, w: 604800000, y: 31536000000 };
  let total = 0;
  let m: RegExpExecArray | null;
  while ((m = re.exec(d))) total += Number(m[1]) * mult[m[2]];
  return total;
}

/* ───────────── parser ───────────── */
export const AGGREGATIONS = ['sum', 'avg', 'min', 'max', 'count', 'topk', 'bottomk'];
export const FUNCTIONS: Record<string, { args: ('vector' | 'matrix' | 'scalar')[]; desc: string }> = {
  rate: { args: ['matrix'], desc: 'per-second average rate of increase of a counter over the range' },
  irate: { args: ['matrix'], desc: 'per-second instant rate using only the last two samples in the range' },
  increase: { args: ['matrix'], desc: 'total increase of a counter over the range' },
  delta: { args: ['matrix'], desc: 'difference between first and last value of a gauge over the range' },
  avg_over_time: { args: ['matrix'], desc: 'average of all samples in the range' },
  max_over_time: { args: ['matrix'], desc: 'maximum sample in the range' },
  min_over_time: { args: ['matrix'], desc: 'minimum sample in the range' },
  sum_over_time: { args: ['matrix'], desc: 'sum of all samples in the range' },
  count_over_time: { args: ['matrix'], desc: 'number of samples in the range' },
  histogram_quantile: { args: ['scalar', 'vector'], desc: 'estimated quantile from cumulative histogram buckets (le label)' },
  abs: { args: ['vector'], desc: 'absolute value' },
  ceil: { args: ['vector'], desc: 'round up' },
  floor: { args: ['vector'], desc: 'round down' },
  round: { args: ['vector'], desc: 'round to nearest integer' },
  clamp_min: { args: ['vector', 'scalar'], desc: 'clamp values to a minimum' },
  clamp_max: { args: ['vector', 'scalar'], desc: 'clamp values to a maximum' },
  absent: { args: ['vector'], desc: 'returns 1 if the vector is empty (useful to alert on missing data)' },
  scalar: { args: ['vector'], desc: 'convert a single-element vector to a scalar' },
  vector: { args: ['scalar'], desc: 'convert a scalar to a vector without labels' },
  time: { args: [], desc: 'evaluation timestamp in seconds' },
};
const UNSUPPORTED_KW = ['offset', 'bool', 'group_left', 'group_right', 'and', 'or', 'unless', 'atan2'];

const PREC: Record<string, number> = { '==': 1, '!=': 1, '>': 1, '<': 1, '>=': 1, '<=': 1, '+': 2, '-': 2, '*': 3, '/': 3, '%': 3, '^': 4 };

export function parse(src: string): Node {
  const toks = tokenize(src);
  let p = 0;
  const peek = () => toks[p];
  const next = () => toks[p++];
  const slice = (a: number, b: number) => src.slice(a, b).trim();
  const expect = (v: string) => {
    const t = next();
    if (t.v !== v) throw new PromQLError(`expected "${v}" but found "${t.v || 'end of query'}" at position ${t.pos + 1}`);
    return t;
  };
  const labelList = (): string[] => {
    expect('(');
    const out: string[] = [];
    while (peek().v !== ')') {
      const t = next();
      if (t.t !== 'id') throw new PromQLError(`expected label name at position ${t.pos + 1}`);
      out.push(t.v);
      if (peek().v === ',') next();
    }
    expect(')');
    return out;
  };

  function checkUnsupported(t: Tok) {
    if (t.t === 'id' && UNSUPPORTED_KW.includes(t.v)) throw new PromQLError(`"${t.v}" is valid PromQL but not supported by this playground`, 'unsupported');
    if (t.v === '@') throw new PromQLError('the @ modifier is not supported by this playground', 'unsupported');
  }

  function expr(minPrec: number): Node {
    let lhs = unary();
    while (true) {
      const t = peek();
      checkUnsupported(t);
      const prec = t.t === 'op' ? PREC[t.v] : undefined;
      if (!prec || prec < minPrec) break;
      next();
      let on: string[] | undefined;
      let ignoring: string[] | undefined;
      if (peek().t === 'id' && peek().v === 'on') {
        next();
        on = labelList();
      } else if (peek().t === 'id' && peek().v === 'ignoring') {
        next();
        ignoring = labelList();
      }
      checkUnsupported(peek());
      const rhs = expr(t.v === '^' ? prec : prec + 1);
      const startPos = srcStart(lhs);
      lhs = { type: 'bin', op: t.v, lhs, rhs, on, ignoring, src: slice(startPos, endOf()) };
      posMap.set(lhs, startPos);
    }
    return lhs;
  }
  const posMap = new WeakMap<Node, number>();
  const srcStart = (n: Node) => posMap.get(n) ?? 0;
  const endOf = () => {
    const t = toks[p - 1];
    return t.pos + t.v.length + (t.t === 'str' ? 2 : 0);
  };

  function unary(): Node {
    const t = peek();
    if (t.v === '-' || t.v === '+') {
      next();
      const e = unary();
      const n: Node = t.v === '-' ? { type: 'neg', expr: e, src: slice(t.pos, endOf()) } : e;
      posMap.set(n, t.pos);
      return n;
    }
    return primary();
  }

  function primary(): Node {
    const t = next();
    checkUnsupported(t);
    let n: Node;
    if (t.t === 'num') n = { type: 'num', value: Number(t.v), src: t.v };
    else if (t.t === 'str') n = { type: 'str', value: t.v, src: `"${t.v}"` };
    else if (t.v === '(') {
      const e = expr(1);
      expect(')');
      n = { type: 'paren', expr: e, src: slice(t.pos, endOf()) };
    } else if (t.v === '{') {
      throw new PromQLError('selectors without a metric name (e.g. {job="x"}) are not supported here – start with a metric name', 'unsupported');
    } else if (t.t === 'id') {
      if (AGGREGATIONS.includes(t.v)) {
        let by: string[] | undefined;
        let without: string[] | undefined;
        const mod = () => {
          if (peek().t === 'id' && peek().v === 'by') {
            next();
            by = labelList();
          } else if (peek().t === 'id' && peek().v === 'without') {
            next();
            without = labelList();
          }
        };
        mod();
        expect('(');
        let param: Node | undefined;
        let e = expr(1);
        if (peek().v === ',') {
          next();
          param = e;
          e = expr(1);
        }
        expect(')');
        mod();
        if ((t.v === 'topk' || t.v === 'bottomk') && !param) throw new PromQLError(`${t.v} needs a parameter, e.g. ${t.v}(3, metric)`);
        n = { type: 'agg', op: t.v, by, without, param, expr: e, src: slice(t.pos, endOf()) };
      } else if (peek().v === '(' ) {
        if (!(t.v in FUNCTIONS)) throw new PromQLError(`function "${t.v}" is not supported by this playground`, 'unsupported');
        next();
        const args: Node[] = [];
        while (peek().v !== ')') {
          args.push(expr(1));
          if (peek().v === ',') next();
          else break;
        }
        expect(')');
        const spec = FUNCTIONS[t.v];
        if (args.length !== spec.args.length) throw new PromQLError(`${t.v}() expects ${spec.args.length} argument(s), got ${args.length}`);
        n = { type: 'call', fn: t.v, args, src: slice(t.pos, endOf()) };
      } else {
        // selector
        const matchers: Matcher[] = [];
        if (peek().v === '{') {
          next();
          while (peek().v !== '}') {
            const l = next();
            if (l.t !== 'id') throw new PromQLError(`expected label name at position ${l.pos + 1}`);
            const op = next();
            if (!['=', '!=', '=~', '!~'].includes(op.v)) throw new PromQLError(`expected =, !=, =~ or !~ after "${l.v}" at position ${op.pos + 1}`);
            const v = next();
            if (v.t !== 'str') throw new PromQLError(`label values must be quoted strings, e.g. ${l.v}${op.v}"value" (position ${v.pos + 1})`);
            matchers.push({ label: l.v, op: op.v as MatchOp, value: v.v });
            if (peek().v === ',') next();
            else if (peek().v !== '}') throw new PromQLError(`expected "," or "}" at position ${peek().pos + 1}`);
          }
          expect('}');
        }
        let range: number | undefined;
        let rangeSrc: string | undefined;
        if (peek().v === '[') {
          next();
          const d = next();
          if (d.t !== 'dur') throw new PromQLError(`expected a duration like 5m inside [] at position ${d.pos + 1}`);
          if (peek().v === ':') throw new PromQLError('subqueries ([range:step]) are not supported by this playground', 'unsupported');
          expect(']');
          range = parseDuration(d.v);
          rangeSrc = d.v;
        }
        n = { type: 'sel', name: t.v, matchers, range, rangeSrc, src: slice(t.pos, endOf()) };
      }
    } else throw new PromQLError(t.t === 'eof' ? 'unexpected end of query' : `unexpected "${t.v}" at position ${t.pos + 1}`);
    posMap.set(n, t.pos);
    if (peek().t === 'id' && peek().v === 'offset') throw new PromQLError('the offset modifier is not supported by this playground', 'unsupported');
    return n;
  }

  if (!src.trim()) throw new PromQLError('empty query');
  const root = expr(1);
  if (peek().t !== 'eof') {
    checkUnsupported(peek());
    throw new PromQLError(`unexpected "${peek().v}" at position ${peek().pos + 1}`);
  }
  return root;
}

/* ───────────── evaluator ───────────── */
export interface VecItem {
  labels: Labels; // includes __name__ when present
  v: number;
}
export type Value =
  | { kind: 'scalar'; v: number }
  | { kind: 'string'; v: string }
  | { kind: 'vector'; items: VecItem[] }
  | { kind: 'matrix'; items: { labels: Labels; samples: Sample[] }[] };

const LOOKBACK = 5 * 60 * 1000;

const sigOf = (l: Labels, opts?: { on?: string[]; ignoring?: string[]; dropName?: boolean }) => {
  const e = Object.entries(l).filter(([k]) => {
    if (k === '__name__') return false;
    if (opts?.on) return opts.on.includes(k);
    if (opts?.ignoring) return !opts.ignoring.includes(k);
    return true;
  });
  return JSON.stringify(e.sort(([a], [b]) => (a < b ? -1 : 1)));
};
const dropName = (l: Labels) => {
  const { __name__: _n, ...rest } = l;
  void _n;
  return rest;
};

function match(m: Matcher, v: string | undefined) {
  const val = v ?? '';
  switch (m.op) {
    case '=':
      return val === m.value;
    case '!=':
      return val !== m.value;
    case '=~':
      return new RegExp(`^(?:${m.value})$`).test(val);
    case '!~':
      return !new RegExp(`^(?:${m.value})$`).test(val);
  }
}

export class Evaluator {
  private byName = new Map<string, Series[]>();
  constructor(series: Series[]) {
    for (const s of series) {
      if (!this.byName.has(s.metric)) this.byName.set(s.metric, []);
      this.byName.get(s.metric)!.push(s);
    }
  }
  metricNames() {
    return [...this.byName.keys()].sort();
  }
  labelsFor(name: string) {
    const set = new Map<string, Set<string>>();
    for (const s of this.byName.get(name) ?? []) for (const [k, v] of Object.entries(s.labels)) (set.get(k) ?? set.set(k, new Set()).get(k)!).add(v);
    return set;
  }

  private select(n: Extract<Node, { type: 'sel' }>) {
    const list = this.byName.get(n.name) ?? [];
    for (const m of n.matchers) if (m.op === '=~' || m.op === '!~') {
      try {
        new RegExp(m.value);
      } catch {
        throw new PromQLError(`invalid regular expression "${m.value}"`);
      }
    }
    return list.filter((s) => n.matchers.every((m) => match(m, s.labels[m.label])));
  }

  eval(n: Node, t: number): Value {
    switch (n.type) {
      case 'num':
        return { kind: 'scalar', v: n.value };
      case 'str':
        return { kind: 'string', v: n.value };
      case 'paren':
        return this.eval(n.expr, t);
      case 'neg': {
        const v = this.eval(n.expr, t);
        if (v.kind === 'scalar') return { kind: 'scalar', v: -v.v };
        if (v.kind === 'vector') return { kind: 'vector', items: v.items.map((i) => ({ labels: dropName(i.labels), v: -i.v })) };
        throw new PromQLError('unary minus needs a scalar or instant vector', 'type');
      }
      case 'sel': {
        const list = this.select(n);
        if (n.range) {
          const items = list
            .map((s) => ({ labels: { __name__: s.metric, ...s.labels }, samples: s.samples.filter((x) => x.t > t - n.range! && x.t <= t) }))
            .filter((i) => i.samples.length);
          return { kind: 'matrix', items };
        }
        const items: VecItem[] = [];
        for (const s of list) {
          const last = lastAtOrBefore(s.samples, t);
          if (last && t - last.t <= LOOKBACK) items.push({ labels: { __name__: s.metric, ...s.labels }, v: last.v });
        }
        return { kind: 'vector', items };
      }
      case 'call':
        return this.call(n, t);
      case 'agg':
        return this.agg(n, t);
      case 'bin':
        return this.bin(n, t);
    }
  }

  private call(n: Extract<Node, { type: 'call' }>, t: number): Value {
    const spec = FUNCTIONS[n.fn];
    const args = n.args.map((a) => this.eval(a, t));
    args.forEach((a, i) => {
      const want = spec.args[i];
      const got = a.kind === 'matrix' ? 'matrix' : a.kind === 'vector' ? 'vector' : a.kind === 'scalar' ? 'scalar' : 'string';
      if (want !== got) {
        const hint = want === 'matrix' ? ` – add a range selector, e.g. ${n.args[i].src}[5m]` : want === 'vector' && got === 'matrix' ? ' – this function needs an instant vector, remove the [range] or wrap it in rate()' : '';
        throw new PromQLError(`${n.fn}() argument ${i + 1} must be a ${want === 'matrix' ? 'range vector' : want === 'vector' ? 'instant vector' : want}, got ${got === 'matrix' ? 'range vector' : got === 'vector' ? 'instant vector' : got}${hint}`, 'type');
      }
    });
    const mapV = (f: (x: number) => number): Value => {
      const v = args[0] as Extract<Value, { kind: 'vector' }>;
      return { kind: 'vector', items: v.items.map((i) => ({ labels: dropName(i.labels), v: f(i.v) })) };
    };
    const overTime = (f: (s: Sample[], rangeMs: number) => number | null): Value => {
      const m = args[0] as Extract<Value, { kind: 'matrix' }>;
      const rangeMs = (n.args[0] as Extract<Node, { type: 'sel' }>).range ?? 0;
      const items: VecItem[] = [];
      for (const i of m.items) {
        const r = f(i.samples, rangeMs);
        if (r !== null && Number.isFinite(r)) items.push({ labels: dropName(i.labels), v: r });
      }
      return { kind: 'vector', items };
    };
    switch (n.fn) {
      case 'rate':
      case 'increase':
        return overTime((s, rangeMs) => {
          if (s.length < 2) return null;
          let inc = 0;
          for (let i = 1; i < s.length; i++) inc += s[i].v >= s[i - 1].v ? s[i].v - s[i - 1].v : s[i].v; // counter reset handling
          const sampled = (s[s.length - 1].t - s[0].t) / 1000;
          if (sampled <= 0) return null;
          // extrapolate to the full window, like Prometheus does (simplified)
          const perSec = inc / sampled;
          return n.fn === 'rate' ? perSec : perSec * (rangeMs / 1000);
        });
      case 'irate':
        return overTime((s) => {
          if (s.length < 2) return null;
          const a = s[s.length - 2];
          const b = s[s.length - 1];
          const d = b.v >= a.v ? b.v - a.v : b.v;
          return d / ((b.t - a.t) / 1000);
        });
      case 'delta':
        return overTime((s) => (s.length < 2 ? null : s[s.length - 1].v - s[0].v));
      case 'avg_over_time':
        return overTime((s) => s.reduce((a, b) => a + b.v, 0) / s.length);
      case 'max_over_time':
        return overTime((s) => Math.max(...s.map((x) => x.v)));
      case 'min_over_time':
        return overTime((s) => Math.min(...s.map((x) => x.v)));
      case 'sum_over_time':
        return overTime((s) => s.reduce((a, b) => a + b.v, 0));
      case 'count_over_time':
        return overTime((s) => s.length);
      case 'abs':
        return mapV(Math.abs);
      case 'ceil':
        return mapV(Math.ceil);
      case 'floor':
        return mapV(Math.floor);
      case 'round':
        return mapV(Math.round);
      case 'clamp_min':
        return mapV((x) => Math.max(x, (args[1] as { v: number }).v));
      case 'clamp_max':
        return mapV((x) => Math.min(x, (args[1] as { v: number }).v));
      case 'absent': {
        const v = args[0] as Extract<Value, { kind: 'vector' }>;
        if (v.items.length) return { kind: 'vector', items: [] };
        const labels: Labels = {};
        const sel = n.args[0];
        if (sel.type === 'sel') sel.matchers.filter((m) => m.op === '=').forEach((m) => (labels[m.label] = m.value));
        return { kind: 'vector', items: [{ labels, v: 1 }] };
      }
      case 'scalar': {
        const v = args[0] as Extract<Value, { kind: 'vector' }>;
        return { kind: 'scalar', v: v.items.length === 1 ? v.items[0].v : NaN };
      }
      case 'vector':
        return { kind: 'vector', items: [{ labels: {}, v: (args[0] as { v: number }).v }] };
      case 'time':
        return { kind: 'scalar', v: t / 1000 };
      case 'histogram_quantile': {
        const q = (args[0] as { v: number }).v;
        const v = args[1] as Extract<Value, { kind: 'vector' }>;
        const groups = new Map<string, { labels: Labels; buckets: { le: number; c: number }[] }>();
        for (const i of v.items) {
          if (!('le' in i.labels)) continue;
          const { le, ...rest } = dropName(i.labels);
          const k = sigOf(rest);
          if (!groups.has(k)) groups.set(k, { labels: rest, buckets: [] });
          groups.get(k)!.buckets.push({ le: le === '+Inf' ? Infinity : Number(le), c: i.v });
        }
        if (!groups.size && v.items.length) throw new PromQLError('histogram_quantile() needs series with an "le" label – did you aggregate it away? Use sum by (le) (…)', 'type');
        const items: VecItem[] = [];
        for (const g of groups.values()) {
          const r = bucketQuantile(q, g.buckets);
          if (r !== null) items.push({ labels: g.labels, v: r });
        }
        return { kind: 'vector', items };
      }
    }
    throw new PromQLError(`function ${n.fn} not implemented`, 'unsupported');
  }

  private agg(n: Extract<Node, { type: 'agg' }>, t: number): Value {
    const v = this.eval(n.expr, t);
    if (v.kind !== 'vector') throw new PromQLError(`${n.op}() needs an instant vector${v.kind === 'matrix' ? ' – wrap the range vector in rate() or a *_over_time() function first' : ''}`, 'type');
    const groups = new Map<string, { labels: Labels; items: VecItem[] }>();
    for (const i of v.items) {
      const l = dropName(i.labels);
      let gl: Labels;
      if (n.by) gl = Object.fromEntries(n.by.filter((k) => k in l).map((k) => [k, l[k]]));
      else if (n.without) gl = Object.fromEntries(Object.entries(l).filter(([k]) => !n.without!.includes(k)));
      else gl = {};
      const k = sigOf(gl);
      if (!groups.has(k)) groups.set(k, { labels: gl, items: [] });
      groups.get(k)!.items.push(i);
    }
    const out: VecItem[] = [];
    if (n.op === 'topk' || n.op === 'bottomk') {
      const p = this.eval(n.param!, t);
      if (p.kind !== 'scalar') throw new PromQLError(`${n.op} parameter must be a number`, 'type');
      for (const g of groups.values()) {
        const s = g.items.slice().sort((a, b) => (n.op === 'topk' ? b.v - a.v : a.v - b.v));
        out.push(...s.slice(0, Math.max(0, Math.floor(p.v))));
      }
      return { kind: 'vector', items: out };
    }
    for (const g of groups.values()) {
      const vals = g.items.map((i) => i.v);
      let r = 0;
      if (n.op === 'sum') r = vals.reduce((a, b) => a + b, 0);
      else if (n.op === 'avg') r = vals.reduce((a, b) => a + b, 0) / vals.length;
      else if (n.op === 'min') r = Math.min(...vals);
      else if (n.op === 'max') r = Math.max(...vals);
      else if (n.op === 'count') r = vals.length;
      out.push({ labels: g.labels, v: r });
    }
    return { kind: 'vector', items: out };
  }

  private bin(n: Extract<Node, { type: 'bin' }>, t: number): Value {
    const l = this.eval(n.lhs, t);
    const r = this.eval(n.rhs, t);
    const cmp = ['==', '!=', '>', '<', '>=', '<='].includes(n.op);
    const f = (a: number, b: number): number | boolean => {
      switch (n.op) {
        case '+': return a + b;
        case '-': return a - b;
        case '*': return a * b;
        case '/': return a / b;
        case '%': return a % b;
        case '^': return a ** b;
        case '==': return a === b;
        case '!=': return a !== b;
        case '>': return a > b;
        case '<': return a < b;
        case '>=': return a >= b;
        case '<=': return a <= b;
      }
      return NaN;
    };
    if (l.kind === 'matrix' || r.kind === 'matrix') throw new PromQLError('binary operators need instant vectors or scalars, not range vectors – wrap them in rate() or *_over_time()', 'type');
    if (l.kind === 'string' || r.kind === 'string') throw new PromQLError('strings cannot be used in arithmetic', 'type');
    if (l.kind === 'scalar' && r.kind === 'scalar') {
      if (cmp) throw new PromQLError('comparisons between two scalars need the "bool" modifier, which this playground does not support', 'unsupported');
      return { kind: 'scalar', v: f(l.v, r.v) as number };
    }
    if (l.kind === 'vector' && r.kind === 'scalar') {
      const items: VecItem[] = [];
      for (const i of l.items) {
        const res = f(i.v, r.v);
        if (cmp) {
          if (res) items.push(i);
        } else items.push({ labels: dropName(i.labels), v: res as number });
      }
      return { kind: 'vector', items };
    }
    if (l.kind === 'scalar' && r.kind === 'vector') {
      const items: VecItem[] = [];
      for (const i of r.items) {
        const res = f(l.v, i.v);
        if (cmp) {
          if (res) items.push(i);
        } else items.push({ labels: dropName(i.labels), v: res as number });
      }
      return { kind: 'vector', items };
    }
    // vector ⊕ vector: one-to-one matching on identical label sets (minus __name__)
    const L = l as Extract<Value, { kind: 'vector' }>;
    const R = r as Extract<Value, { kind: 'vector' }>;
    const opts = { on: n.on, ignoring: n.ignoring };
    const rmap = new Map<string, VecItem>();
    for (const i of R.items) {
      const k = sigOf(i.labels, opts);
      if (rmap.has(k)) throw new PromQLError('many-to-many matching: the right-hand side has several series with the same labels. Aggregate it first (e.g. sum by (service) (...)) or use on(...)', 'type');
      rmap.set(k, i);
    }
    const seen = new Set<string>();
    const items: VecItem[] = [];
    for (const i of L.items) {
      const k = sigOf(i.labels, opts);
      if (seen.has(k)) throw new PromQLError('many-to-many matching: the left-hand side has several series with the same labels. Aggregate it first or use on(...)', 'type');
      seen.add(k);
      const m = rmap.get(k);
      if (!m) continue;
      const res = f(i.v, m.v);
      const labels = n.on ? Object.fromEntries(Object.entries(dropName(i.labels)).filter(([kk]) => n.on!.includes(kk))) : dropName(i.labels);
      if (cmp) {
        if (res) items.push(i);
      } else items.push({ labels, v: res as number });
    }
    return { kind: 'vector', items };
  }

  /** range query: evaluate at every step, like the Prometheus graph tab */
  rangeQuery(n: Node, start: number, end: number, step: number) {
    const series = new Map<string, { labels: Labels; points: { t: number; v: number }[] }>();
    let scalarOnly = true;
    for (let t = start; t <= end; t += step) {
      const v = this.eval(n, t);
      if (v.kind === 'matrix') throw new PromQLError('a range vector cannot be graphed. Wrap it in a function such as rate(...) or avg_over_time(...), or remove the [range]', 'type');
      if (v.kind === 'string') throw new PromQLError('a string cannot be graphed', 'type');
      if (v.kind === 'scalar') {
        const k = '{}';
        if (!series.has(k)) series.set(k, { labels: {}, points: [] });
        series.get(k)!.points.push({ t, v: v.v });
        continue;
      }
      scalarOnly = false;
      for (const i of v.items) {
        const k = JSON.stringify(Object.entries(i.labels).sort(([a], [b]) => (a < b ? -1 : 1)));
        if (!series.has(k)) series.set(k, { labels: i.labels, points: [] });
        series.get(k)!.points.push({ t, v: i.v });
      }
    }
    return { series: [...series.values()], scalarOnly };
  }
}

function lastAtOrBefore(s: Sample[], t: number): Sample | undefined {
  let lo = 0;
  let hi = s.length - 1;
  let ans: Sample | undefined;
  while (lo <= hi) {
    const mid = (lo + hi) >> 1;
    if (s[mid].t <= t) {
      ans = s[mid];
      lo = mid + 1;
    } else hi = mid - 1;
  }
  return ans;
}

/** Same linear interpolation Prometheus uses inside the matching bucket. */
export function bucketQuantile(q: number, buckets: { le: number; c: number }[]): number | null {
  if (q < 0) return -Infinity;
  if (q > 1) return Infinity;
  const b = buckets.slice().sort((a, c) => a.le - c.le);
  if (b.length < 2 || b[b.length - 1].le !== Infinity) return null;
  const total = b[b.length - 1].c;
  if (total === 0) return null;
  const rank = q * total;
  let i = b.findIndex((x) => x.c >= rank);
  if (i === b.length - 1) return b[b.length - 2].le; // falls in +Inf bucket → highest finite bound
  if (i < 0) i = b.length - 1;
  const lower = i === 0 ? 0 : b[i - 1].le;
  const lowerCount = i === 0 ? 0 : b[i - 1].c;
  const upper = b[i].le;
  const inBucket = b[i].c - lowerCount;
  if (inBucket <= 0) return upper;
  return lower + (upper - lower) * ((rank - lowerCount) / inBucket);
}

/* ───────────── plain-English explanation ───────────── */
function describeMatchers(ms: Matcher[]) {
  if (!ms.length) return '';
  const words: Record<MatchOp, string> = { '=': 'equals', '!=': 'is not', '=~': 'matches the regex', '!~': 'does not match the regex' };
  return ' where ' + ms.map((m) => `${m.label} ${words[m.op]} "${m.value}"`).join(' and ');
}

export function explain(n: Node): string {
  switch (n.type) {
    case 'num':
      return `the number ${n.value}`;
    case 'str':
      return `the string "${n.value}"`;
    case 'paren':
      return explain(n.expr);
    case 'neg':
      return `the negative of ${explain(n.expr)}`;
    case 'sel':
      return `${n.range ? 'the raw samples from the last ' + n.rangeSrc + ' of ' : 'the latest value of '}every series named ${n.name}${describeMatchers(n.matchers)}`;
    case 'call':
      if (n.fn === 'histogram_quantile') {
        const q = n.args[0].type === 'num' ? `${n.args[0].value * 100}th percentile` : 'quantile';
        return `the estimated ${q} (interpolated from cumulative "le" buckets) of ${explain(n.args[1])}`;
      }
      return `the ${FUNCTIONS[n.fn].desc} — applied to ${n.args.map(explain).join(', ')}`;
    case 'agg': {
      const grp = n.by ? `, keeping one result per distinct ${n.by.join(' + ')}` : n.without ? `, grouped by every label except ${n.without.join(', ')}` : ', collapsing all series into one';
      const op = { sum: 'the sum', avg: 'the average', min: 'the minimum', max: 'the maximum', count: 'the number of series', topk: 'the top-k series', bottomk: 'the bottom-k series' }[n.op];
      return `${op} of ${explain(n.expr)}${grp}`;
    }
    case 'bin': {
      const words: Record<string, string> = { '+': 'plus', '-': 'minus', '*': 'multiplied by', '/': 'divided by', '%': 'modulo', '^': 'to the power of', '>': 'keeping only series greater than', '<': 'keeping only series less than', '>=': 'keeping only series ≥', '<=': 'keeping only series ≤', '==': 'keeping only series equal to', '!=': 'keeping only series not equal to' };
      return `(${explain(n.lhs)}) ${words[n.op]} (${explain(n.rhs)})${n.on ? `, matching series on ${n.on.join(', ')}` : ''}${n.ignoring ? `, ignoring ${n.ignoring.join(', ')}` : ''}`;
    }
  }
}

/** Bottom-up evaluation steps (inner-most first) – shown as "how it is evaluated". */
export function steps(n: Node): { src: string; what: string; type: string }[] {
  const out: { src: string; what: string; type: string }[] = [];
  const rec = (x: Node) => {
    if (x.type === 'paren') return rec(x.expr);
    if (x.type === 'call') x.args.forEach(rec);
    if (x.type === 'agg') {
      if (x.param) rec(x.param);
      rec(x.expr);
    }
    if (x.type === 'bin') {
      rec(x.lhs);
      rec(x.rhs);
    }
    if (x.type === 'neg') rec(x.expr);
    if (x.type === 'num' || x.type === 'str') return;
    const type = x.type === 'sel' ? (x.range ? 'range vector' : 'instant vector') : x.type === 'call' && x.fn === 'scalar' ? 'scalar' : x.type === 'call' && x.fn === 'time' ? 'scalar' : 'instant vector';
    out.push({ src: x.src, what: shortExplain(x), type });
  };
  rec(n);
  return out;
}

function shortExplain(n: Node): string {
  switch (n.type) {
    case 'sel':
      return n.range ? `Fetch every ${n.name} series${describeMatchers(n.matchers)}, with all samples in the last ${n.rangeSrc}.` : `Fetch the most recent sample (≤5m old) of every ${n.name} series${describeMatchers(n.matchers)}.`;
    case 'call':
      return `${n.fn}(): ${FUNCTIONS[n.fn].desc}.`;
    case 'agg':
      return `${n.op}${n.by ? ` by (${n.by.join(', ')})` : n.without ? ` without (${n.without.join(', ')})` : ''}: aggregate across series${n.by ? `, one output series per ${n.by.join('/')}` : ''}.`;
    case 'bin':
      return `Apply "${n.op}" ${['>', '<', '>=', '<=', '==', '!='].includes(n.op) ? '(a filter: only series where the comparison is true survive)' : 'element-wise, matching series by their labels'}.`;
    case 'neg':
      return 'Negate every value.';
    default:
      return '';
  }
}
