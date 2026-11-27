import { useEffect, useState } from 'react';
import { useSearchParams } from 'react-router-dom';
import { CODE_EXAMPLES } from '../data/codeExamples';
import { CodeExampleView } from '../components/CodeExampleView';
import { PageHeader } from '../components/ui';

export default function CodeLibrary() {
  const [params] = useSearchParams();
  const [sel, setSel] = useState(params.get('e') ?? CODE_EXAMPLES[0].id);
  useEffect(() => {
    const e = params.get('e');
    if (e) setSel(e);
  }, [params]);
  const ex = CODE_EXAMPLES.find((e) => e.id === sel) ?? CODE_EXAMPLES[0];
  return (
    <div>
      <PageHeader eyebrow="Practical" title="Code & configuration library" desc="Real, annotated examples for each layer of the telemetry pipeline: what the code does, the important lines, the expected output and where it fits." />
      <div className="grid gap-4 lg:grid-cols-[260px_1fr]">
        <div className="card p-2 h-fit lg:sticky lg:top-2">
          {CODE_EXAMPLES.map((e) => (
            <button key={e.id} onClick={() => setSel(e.id)} className={`block w-full rounded-lg px-3 py-2 text-left text-[13px] ${e.id === ex.id ? 'bg-accent-soft text-accent' : 'hover:bg-panel2'}`}>
              <div className="font-medium">{e.title}</div>
              <div className="text-[11px] text-faint mono">{e.file}</div>
            </button>
          ))}
        </div>
        <CodeExampleView ex={ex} />
      </div>
    </div>
  );
}
