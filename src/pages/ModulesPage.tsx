import { useMemo, useState } from 'react';
import { Link } from 'react-router-dom';
import { CircleCheck, Search } from 'lucide-react';
import { MODULES, PARTS, type Level, type Part } from '../data/modules';
import { useProgress } from '../store/progress';
import { Badge, PageHeader } from '../components/ui';
import { Icon } from '../components/icons';

export default function ModulesPage() {
  const { completed } = useProgress();
  const [q, setQ] = useState('');
  const [part, setPart] = useState<Part | 'all'>('all');
  const [level, setLevel] = useState<Level | 'all'>('all');
  const list = useMemo(() => {
    const t = q.toLowerCase();
    return MODULES.filter((m) => (part === 'all' || m.part === part) && (level === 'all' || m.level === level) && (!t || `${m.title} ${m.summary} ${m.topics.join(' ')}`.toLowerCase().includes(t)));
  }, [q, part, level]);
  return (
    <div>
      <PageHeader eyebrow="Curriculum" title="All learning modules" desc="Search across module titles, summaries and every sub-topic." />
      <div className="mb-4 flex flex-wrap gap-2">
        <label className="flex flex-1 min-w-[220px] items-center gap-2 rounded-lg border border-line bg-panel2 px-3">
          <Search size={15} className="text-muted" />
          <input value={q} onChange={(e) => setQ(e.target.value)} placeholder="Filter modules, e.g. traceparent, cardinality, Kafka…" className="h-9 flex-1 bg-transparent text-[13px] outline-none" />
        </label>
        <select className="select" value={part} onChange={(e) => setPart(e.target.value as Part | 'all')}>
          <option value="all">All parts</option>
          {(Object.keys(PARTS) as Part[]).map((p) => (
            <option key={p} value={p}>
              {PARTS[p].label}
            </option>
          ))}
        </select>
        <select className="select" value={level} onChange={(e) => setLevel(e.target.value as Level | 'all')}>
          <option value="all">All levels</option>
          <option>Beginner</option>
          <option>Intermediate</option>
          <option>Advanced SRE</option>
        </select>
      </div>
      <div className="grid gap-3 sm:grid-cols-2 xl:grid-cols-3">
        {list.map((m) => {
          const matched = q ? m.topics.filter((t) => t.toLowerCase().includes(q.toLowerCase())) : [];
          return (
            <Link key={m.id} to={`/modules/${m.id}`} className="card p-4 hover:border-faint" style={{ borderTop: `2px solid ${PARTS[m.part].color}` }}>
              <div className="flex items-center gap-2">
                <Icon name={m.icon} size={17} style={{ color: PARTS[m.part].color }} />
                <span className="text-[11px] mono text-faint">#{m.num}</span>
                <span className="ml-auto">{completed.includes(m.id) && <CircleCheck size={15} className="text-ok" />}</span>
              </div>
              <div className="mt-1.5 font-semibold">{m.title}</div>
              <div className="mt-1 text-[12.5px] text-muted line-clamp-3">{m.summary}</div>
              <div className="mt-2 flex flex-wrap gap-1">
                <Badge tone={m.level === 'Beginner' ? 'ok' : m.level === 'Intermediate' ? 'sky' : 'violet'}>{m.level}</Badge>
                <Badge>{PARTS[m.part].label}</Badge>
                {matched.slice(0, 3).map((t) => (
                  <Badge key={t} tone="accent">
                    {t}
                  </Badge>
                ))}
              </div>
            </Link>
          );
        })}
        {!list.length && <div className="text-muted text-sm">No modules match.</div>}
      </div>
    </div>
  );
}
