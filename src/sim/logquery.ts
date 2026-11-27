/**
 * A KQL-inspired log query language (subset) with a translation to
 * Elasticsearch Query DSL, so learners can see both styles side by side.
 *
 *   level:ERROR and service:payment-service
 *   timeout                       → full-text search in message
 *   "connection refused"          → phrase search in message
 *   trace_id:4bf92f35*            → wildcard
 *   duration_ms >= 2000           → range on a numeric field
 *   not level:INFO, (a or b)
 */
import type { LogRecord } from './types';

export type LNode =
  | { t: 'and'; a: LNode; b: LNode }
  | { t: 'or'; a: LNode; b: LNode }
  | { t: 'not'; e: LNode }
  | { t: 'term'; field?: string; value: string; wildcard: boolean; phrase: boolean }
  | { t: 'range'; field: string; op: '>' | '>=' | '<' | '<='; value: number };

export class LogQueryError extends Error {}

interface Tok {
  k: 'word' | 'str' | 'op' | 'lp' | 'rp' | 'colon' | 'cmp' | 'eof';
  v: string;
  pos: number;
}

function lex(src: string): Tok[] {
  const out: Tok[] = [];
  let i = 0;
  while (i < src.length) {
    const c = src[i];
    if (/\s/.test(c)) {
      i++;
      continue;
    }
    if (c === '(') out.push({ k: 'lp', v: c, pos: i++ });
    else if (c === ')') out.push({ k: 'rp', v: c, pos: i++ });
    else if (c === ':') out.push({ k: 'colon', v: c, pos: i++ });
    else if (c === '>' || c === '<') {
      const v = src[i + 1] === '=' ? c + '=' : c;
      out.push({ k: 'cmp', v, pos: i });
      i += v.length;
    } else if (c === '"') {
      const j = src.indexOf('"', i + 1);
      if (j < 0) throw new LogQueryError(`Unterminated quote at position ${i + 1}`);
      out.push({ k: 'str', v: src.slice(i + 1, j), pos: i });
      i = j + 1;
    } else if (c === '=') {
      throw new LogQueryError(`"=" is not KQL syntax – use a colon, e.g. level:ERROR (position ${i + 1})`);
    } else {
      const m = /^[^\s():<>"=]+/.exec(src.slice(i))!;
      const w = m[0];
      const lw = w.toLowerCase();
      if (lw === 'and' || lw === 'or' || lw === 'not') out.push({ k: 'op', v: lw, pos: i });
      else out.push({ k: 'word', v: w, pos: i });
      i += w.length;
    }
  }
  out.push({ k: 'eof', v: '', pos: src.length });
  return out;
}

export function parseLogQuery(src: string): LNode | null {
  if (!src.trim()) return null;
  const toks = lex(src);
  let p = 0;
  const peek = () => toks[p];
  const next = () => toks[p++];
  function orExpr(): LNode {
    let a = andExpr();
    while (peek().k === 'op' && peek().v === 'or') {
      next();
      a = { t: 'or', a, b: andExpr() };
    }
    return a;
  }
  function andExpr(): LNode {
    let a = notExpr();
    while (true) {
      const t = peek();
      if (t.k === 'op' && t.v === 'and') {
        next();
        a = { t: 'and', a, b: notExpr() };
      } else if (t.k === 'word' || t.k === 'str' || t.k === 'lp' || (t.k === 'op' && t.v === 'not')) {
        a = { t: 'and', a, b: notExpr() }; // implicit AND
      } else break;
    }
    return a;
  }
  function notExpr(): LNode {
    if (peek().k === 'op' && peek().v === 'not') {
      next();
      return { t: 'not', e: notExpr() };
    }
    return atom();
  }
  function atom(): LNode {
    const t = next();
    if (t.k === 'lp') {
      const e = orExpr();
      if (next().k !== 'rp') throw new LogQueryError(`Missing ")" for "(" at position ${t.pos + 1}`);
      return e;
    }
    if (t.k === 'str') return { t: 'term', value: t.v, wildcard: false, phrase: true };
    if (t.k === 'word') {
      if (peek().k === 'colon') {
        next();
        const v = next();
        if (v.k === 'cmp') {
          const n = next();
          return rangeOf(t.v, v.v, n);
        }
        if (v.k !== 'word' && v.k !== 'str') throw new LogQueryError(`Expected a value after "${t.v}:" (position ${v.pos + 1})`);
        return { t: 'term', field: t.v, value: v.v, wildcard: v.k === 'word' && v.v.includes('*'), phrase: v.k === 'str' };
      }
      if (peek().k === 'cmp') {
        const op = next();
        return rangeOf(t.v, op.v, next());
      }
      return { t: 'term', value: t.v, wildcard: t.v.includes('*'), phrase: false };
    }
    if (t.k === 'eof') throw new LogQueryError('Query ends unexpectedly – is an operand missing after and/or/not?');
    throw new LogQueryError(`Unexpected "${t.v}" at position ${t.pos + 1}`);
  }
  function rangeOf(field: string, op: string, n: Tok): LNode {
    const value = Number(n.v);
    if (n.k !== 'word' || Number.isNaN(value)) throw new LogQueryError(`Range comparison on "${field}" needs a number (position ${n.pos + 1})`);
    return { t: 'range', field, op: op as '>' | '>=' | '<' | '<=', value };
  }
  const root = orExpr();
  if (peek().k !== 'eof') throw new LogQueryError(`Unexpected "${peek().v}" at position ${peek().pos + 1}`);
  return root;
}

export const KEYWORD_FIELDS = ['level', 'service', 'host', 'env', 'logger', 'trace_id', 'span_id', 'request_id'];

export function fieldValue(l: LogRecord, field: string): string | number | boolean | undefined {
  switch (field) {
    case 'level':
      return l.level;
    case 'service':
      return l.service;
    case 'host':
      return l.host;
    case 'env':
      return l.env;
    case 'logger':
      return l.logger;
    case 'message':
      return l.message;
    case 'trace_id':
      return l.traceId;
    case 'span_id':
      return l.spanId;
    case 'request_id':
      return l.requestId;
  }
  return l.attributes[field];
}

const wildRe = (v: string, flags = '') => new RegExp('^' + v.split('*').map((s) => s.replace(/[.+?^${}()|[\]\\]/g, '\\$&')).join('.*') + '$', flags);

export function matches(l: LogRecord, n: LNode): boolean {
  switch (n.t) {
    case 'and':
      return matches(l, n.a) && matches(l, n.b);
    case 'or':
      return matches(l, n.a) || matches(l, n.b);
    case 'not':
      return !matches(l, n.e);
    case 'range': {
      const v = Number(fieldValue(l, n.field));
      if (Number.isNaN(v)) return false;
      return n.op === '>' ? v > n.value : n.op === '>=' ? v >= n.value : n.op === '<' ? v < n.value : v <= n.value;
    }
    case 'term': {
      if (!n.field || n.field === 'message') {
        // "message" is an analyzed text field: case-insensitive token / phrase match
        const msg = l.message.toLowerCase();
        const val = n.value.toLowerCase();
        if (n.wildcard) return msg.split(/[^a-z0-9_.*-]+/).some((tok) => wildRe(val).test(tok));
        if (n.phrase) return msg.includes(val);
        return new RegExp(`(^|[^a-z0-9])${val.replace(/[.+?^${}()|[\]\\]/g, '\\$&')}([^a-z0-9]|$)`).test(msg);
      }
      const v = fieldValue(l, n.field);
      if (v === undefined) return false;
      const s = String(v);
      // keyword fields are exact & case-sensitive (like Elasticsearch keyword type)
      return n.wildcard ? wildRe(n.value).test(s) : s === n.value;
    }
  }
}

/** Translate to Elasticsearch Query DSL */
export function toDsl(n: LNode | null): unknown {
  if (!n) return { query: { match_all: {} } };
  const rec = (x: LNode): unknown => {
    switch (x.t) {
      case 'and': {
        const parts: unknown[] = [];
        const flat = (y: LNode): unknown => (y.t === 'and' ? (flat(y.a), flat(y.b)) : parts.push(rec(y)));
        flat(x);
        return { bool: { filter: parts } };
      }
      case 'or': {
        const parts: unknown[] = [];
        const flat = (y: LNode): unknown => (y.t === 'or' ? (flat(y.a), flat(y.b)) : parts.push(rec(y)));
        flat(x);
        return { bool: { should: parts, minimum_should_match: 1 } };
      }
      case 'not':
        return { bool: { must_not: [rec(x.e)] } };
      case 'range':
        return { range: { [x.field]: { [{ '>': 'gt', '>=': 'gte', '<': 'lt', '<=': 'lte' }[x.op]]: x.value } } };
      case 'term':
        if (!x.field || x.field === 'message') {
          if (x.wildcard) return { wildcard: { message: { value: x.value.toLowerCase() } } };
          return x.phrase ? { match_phrase: { message: x.value } } : { match: { message: x.value } };
        }
        return x.wildcard ? { wildcard: { [x.field]: { value: x.value } } } : { term: { [x.field]: x.value } };
    }
  };
  return { query: rec(n) };
}

export function describe(n: LNode | null): string {
  if (!n) return 'every log record';
  switch (n.t) {
    case 'and':
      return `${describe(n.a)} AND ${describe(n.b)}`;
    case 'or':
      return `(${describe(n.a)} OR ${describe(n.b)})`;
    case 'not':
      return `NOT (${describe(n.e)})`;
    case 'range':
      return `${n.field} ${n.op} ${n.value}`;
    case 'term':
      if (!n.field || n.field === 'message') return n.phrase ? `message contains the phrase "${n.value}"` : `message contains "${n.value}"`;
      return n.wildcard ? `${n.field} matches ${n.value}` : `${n.field} is exactly "${n.value}"`;
  }
}

/** top-level AND clauses – used to show how each filter narrows the result set */
export function andClauses(n: LNode | null): LNode[] {
  if (!n) return [];
  if (n.t === 'and') return [...andClauses(n.a), ...andClauses(n.b)];
  return [n];
}
