import { useEffect, useRef, useState } from 'react';
import { DEFAULT_CONFIG, TelemetryEngine, type EngineOptions, type SimConfig } from './engine';

/**
 * Runs a live TelemetryEngine on a timer. Every view that reads from the
 * returned engine sees the same simulated events.
 */
export function useEngine(cfg: SimConfig = DEFAULT_CONFIG, opts: EngineOptions & { tickMs?: number; warmupSec?: number } = {}) {
  const engRef = useRef<TelemetryEngine | null>(null);
  if (!engRef.current) {
    engRef.current = new TelemetryEngine(cfg, opts);
    for (let i = 0; i < (opts.warmupSec ?? 20); i++) engRef.current.advance(1000);
  }
  const [running, setRunning] = useState(true);
  const [speed, setSpeed] = useState(1);
  const [version, setVersion] = useState(0);
  const tick = opts.tickMs ?? 250;

  useEffect(() => {
    engRef.current!.setConfig(cfg);
  }, [cfg]);

  useEffect(() => {
    if (!running) return;
    const id = setInterval(() => {
      engRef.current!.advance(tick * speed);
      setVersion((v) => v + 1);
    }, tick);
    return () => clearInterval(id);
  }, [running, speed, tick]);

  const reset = () => {
    engRef.current = new TelemetryEngine(cfg, opts);
    for (let i = 0; i < (opts.warmupSec ?? 20); i++) engRef.current.advance(1000);
    setVersion((v) => v + 1);
  };

  return { engine: engRef.current, running, setRunning, speed, setSpeed, version, reset };
}
