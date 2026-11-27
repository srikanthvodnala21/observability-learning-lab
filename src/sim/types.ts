/* Core telemetry data model shared by every simulator and visualization. */

export type AttrValue = string | number | boolean;
export type Attrs = Record<string, AttrValue>;

export type SpanKind = 'SERVER' | 'CLIENT' | 'INTERNAL' | 'PRODUCER' | 'CONSUMER';
export type SpanStatus = 'OK' | 'ERROR' | 'UNSET';

export interface SpanEvent {
  time: number; // epoch ms
  name: string;
  attributes?: Attrs;
}

export interface SpanLink {
  traceId: string;
  spanId: string;
  attributes?: Attrs;
}

export interface Span {
  traceId: string;
  spanId: string;
  parentSpanId?: string;
  service: string;
  name: string;
  kind: SpanKind;
  start: number; // epoch ms (float allowed)
  duration: number; // ms
  status: SpanStatus;
  statusMessage?: string;
  attributes: Attrs;
  events: SpanEvent[];
  links: SpanLink[];
  resource: Attrs;
}

export interface Trace {
  traceId: string;
  spans: Span[];
  /** label to show in lists */
  title?: string;
}

export type LogLevel = 'TRACE' | 'DEBUG' | 'INFO' | 'WARN' | 'ERROR' | 'FATAL';
export const LOG_LEVELS: LogLevel[] = ['TRACE', 'DEBUG', 'INFO', 'WARN', 'ERROR', 'FATAL'];

export interface LogRecord {
  id: number;
  ts: number; // epoch ms
  level: LogLevel;
  service: string;
  host: string;
  env: string;
  logger?: string;
  message: string;
  traceId?: string;
  spanId?: string;
  requestId?: string;
  attributes: Attrs;
}

export type Labels = Record<string, string>;

export interface Sample {
  t: number; // epoch ms
  v: number;
}

export interface Series {
  metric: string;
  labels: Labels;
  samples: Sample[];
}

export const LEVEL_COLOR: Record<LogLevel, string> = {
  TRACE: '#64748b',
  DEBUG: '#94a3b8',
  INFO: '#38bdf8',
  WARN: '#f5b83d',
  ERROR: '#f0524d',
  FATAL: '#e879f9',
};
