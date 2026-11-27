import { useEffect, useMemo, useRef, useState } from 'react';
import { Link, useSearchParams } from 'react-router-dom';
import { Search } from 'lucide-react';
import { GLOSSARY } from '../data/glossary';
import { MODULE_MAP } from '../data/modules';
import { PageHeader } from '../components/ui';

export default function GlossaryPage() {
  const [params] = useSearchParams();
  const focus = params.get('t');
  const [q, setQ] = useState('');
  const refs = useRef<Record<string, HTMLDivElement | null>>({});
  useEffect(() => {
    if (focus) refs.current[focus]?.scrollIntoView({ block: 'center' });
  }, [focus]);
  const list = useMemo(() => {
    const t = q.toLowerCase();
    return GLOSSARY.filter((g) => !t || `${g.term} ${(g.aka ?? []).join(' ')} ${g.def}`.toLowerCase().includes(t)).sort((a, b) => a.term.localeCompare(b.term));
  }, [q]);
  const letters = [...new Set(list.map((g) => g.term[0].toUpperCase()))];
  return (
    <div>
      <PageHeader eyebrow="Reference" title="Glossary" desc={`${GLOSSARY.length} observability and SRE terms. Dotted-underlined words across the site show these definitions on hover.`} />
      <label className="mb-4 flex items-center gap-2 rounded-lg border border-line bg-panel2 px-3">
        <Search size={15} className="text-muted" />
        <input value={q} onChange={(e) => setQ(e.target.value)} placeholder="Search terms…" className="h-9 flex-1 bg-transparent text-[13px] outline-none" />
      </label>
      {letters.map((L) => (
        <div key={L} className="mb-5">
          <div className="mb-2 text-[13px] font-bold text-accent mono">{L}</div>
          <div className="grid gap-2 md:grid-cols-2">
            {list
              .filter((g) => g.term[0].toUpperCase() === L)
              .map((g) => (
                <div key={g.term} ref={(el) => (refs.current[g.term] = el)} className={`card p-3.5 ${focus === g.term ? 'border-accent' : ''}`}>
                  <div className="font-semibold">
                    {g.term}
                    {g.aka && <span className="ml-2 text-[11px] font-normal text-faint">also: {g.aka.join(', ')}</span>}
                  </div>
                  <div className="mt-1 text-[13px] text-muted leading-relaxed">{g.def}</div>
                  {g.module && MODULE_MAP[g.module] && (
                    <Link to={`/modules/${g.module}`} className="mt-1.5 inline-block text-[12px] text-accent">
                      Learn in module {MODULE_MAP[g.module].num}: {MODULE_MAP[g.module].short} →
                    </Link>
                  )}
                </div>
              ))}
          </div>
        </div>
      ))}
    </div>
  );
}
