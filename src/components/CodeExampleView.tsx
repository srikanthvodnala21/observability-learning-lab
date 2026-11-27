import { Link } from 'react-router-dom';
import { MODULE_MAP } from '../data/modules';
import { CODE_EXAMPLES, type CodeExample } from '../data/codeExamples';
import { CodeBlock } from './ui';

export function CodeExampleView({ ex, compact }: { ex: CodeExample; compact?: boolean }) {
  return (
    <div className="card p-4 space-y-3">
      <div>
        <div className="text-[15px] font-semibold">{ex.title}</div>
        <div className="text-[13px] text-muted">
          <span className="text-ink">What it does:</span> {ex.what}
        </div>
      </div>
      <div className="grid gap-3 xl:grid-cols-[1fr_320px]">
        <CodeBlock code={ex.code} lang={ex.lang} title={ex.file} hl={ex.hl} />
        <div className="space-y-1.5">
          <div className="label">Important lines</div>
          {ex.notes.map((n) => (
            <div key={n.line} className="rounded-lg border border-cyan-400/25 bg-cyan-400/5 px-2.5 py-1.5 text-[12px] leading-snug">
              <span className="mono text-accent mr-1.5">L{n.line}</span>
              <span className="text-muted">{n.text}</span>
            </div>
          ))}
        </div>
      </div>
      <div>
        <div className="label mb-1">Expected output</div>
        <CodeBlock code={ex.output} lang={ex.outputLang} title="output" />
      </div>
      <div className="rounded-lg border border-line bg-panel2 p-3 text-[12.5px]">
        <span className="font-semibold">Where it fits in the pipeline: </span>
        <span className="text-muted">{ex.fit}</span>
        {!compact && MODULE_MAP[ex.module] && (
          <Link to={`/modules/${ex.module}`} className="ml-2 text-accent">
            Module {MODULE_MAP[ex.module].num} →
          </Link>
        )}
      </div>
    </div>
  );
}

export function CodeRef({ id }: { id: string }) {
  const ex = CODE_EXAMPLES.find((e) => e.id === id);
  return ex ? <CodeExampleView ex={ex} compact /> : null;
}
