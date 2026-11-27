import { lazy, Suspense, useEffect, type ComponentType } from 'react';
import { Link, useParams } from 'react-router-dom';
import { ArrowLeft, ArrowRight, Bookmark, BookmarkCheck, CircleCheck, Clock, GraduationCap } from 'lucide-react';
import { MODULES, MODULE_MAP, PARTS } from '../data/modules';
import { QUIZZES } from '../data/quizzes';
import { useProgress } from '../store/progress';
import { Badge, Loading, SectionTitle } from '../components/ui';
import { Quiz } from '../components/Quiz';
import { Icon } from '../components/icons';
import NotFound from './NotFound';

const loaders = import.meta.glob<{ default: ComponentType }>('../modules/*.tsx');
// Create each lazy component once. Creating it during render (e.g. in useMemo) breaks
// navigation: router transitions discard uncommitted renders, so a fresh lazy() would
// suspend forever and the old module would stay on screen.
const LAZY: Record<string, ComponentType> = Object.fromEntries(
  Object.entries(loaders).map(([path, load]) => [path.replace('../modules/', '').replace('.tsx', ''), lazy(load)]),
);

export default function ModulePage() {
  const { id = '' } = useParams();
  const m = MODULE_MAP[id];
  const { completed, toggleComplete, markVisited, bookmarks, toggleBookmark } = useProgress();
  useEffect(() => {
    if (m) markVisited(m.id);
  }, [m, markVisited]);
  const Content = LAZY[id];
  if (!m) return <NotFound />;
  const idx = MODULES.findIndex((x) => x.id === m.id);
  const prev = MODULES[idx - 1];
  const next = MODULES[idx + 1];
  const part = PARTS[m.part];
  const done = completed.includes(m.id);
  const marked = bookmarks.includes(m.id);
  const quiz = QUIZZES[m.id];

  return (
    <div>
      <div className="mb-6 flex flex-wrap items-start justify-between gap-4">
        <div className="max-w-3xl">
          <div className="flex items-center gap-2 text-[11px] font-semibold uppercase tracking-[0.14em]" style={{ color: part.color }}>
            <Icon name={part.icon} size={13} /> Part · {part.label} · Module {m.num}
          </div>
          <h1 className="mt-1 text-2xl sm:text-[28px] font-bold tracking-tight">{m.title}</h1>
          <p className="mt-2 text-[14px] leading-relaxed text-muted">{m.summary}</p>
          <div className="mt-3 flex flex-wrap gap-1.5">
            <Badge tone={m.level === 'Beginner' ? 'ok' : m.level === 'Intermediate' ? 'sky' : 'violet'}>
              <GraduationCap size={11} /> {m.level}
            </Badge>
            <Badge>
              <Clock size={11} /> ~{m.minutes} min
            </Badge>
            {m.part === 'tracing' && <Badge tone="violet">Core module: distributed tracing</Badge>}
          </div>
        </div>
        <div className="flex gap-2">
          <button className={`btn ${marked ? 'btn-active' : ''}`} onClick={() => toggleBookmark(m.id)}>
            {marked ? <BookmarkCheck size={15} /> : <Bookmark size={15} />} {marked ? 'Bookmarked' : 'Bookmark'}
          </button>
          <button className={`btn ${done ? 'btn-active' : 'btn-primary'}`} onClick={() => toggleComplete(m.id)}>
            <CircleCheck size={15} /> {done ? 'Completed' : 'Mark complete'}
          </button>
        </div>
      </div>

      <Suspense key={id} fallback={<Loading />}>{Content ? <Content /> : <div className="card p-6 text-muted">Module content not found.</div>}</Suspense>

      {quiz && (
        <>
          <SectionTitle id="quiz" sub="Answers are explained. Your best score is saved in this browser.">
            Knowledge check
          </SectionTitle>
          <Quiz key={m.id} id={m.id} questions={quiz} />
        </>
      )}

      <SectionTitle sub="Concepts that connect to this module">Related modules</SectionTitle>
      <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-3">
        {m.related.map((r) => {
          const rm = MODULE_MAP[r];
          if (!rm) return null;
          return (
            <Link key={r} to={`/modules/${r}`} className="card p-3 hover:border-faint">
              <div className="flex items-center gap-2 text-[13px] font-semibold">
                <Icon name={rm.icon} size={15} style={{ color: PARTS[rm.part].color }} />
                {rm.num}. {rm.title}
              </div>
              <div className="mt-1 text-[12px] text-muted line-clamp-2">{rm.summary}</div>
            </Link>
          );
        })}
      </div>

      <div className="mt-10 flex flex-wrap justify-between gap-3 border-t border-line pt-5">
        {prev ? (
          <Link to={`/modules/${prev.id}`} className="btn">
            <ArrowLeft size={15} /> {prev.num}. {prev.short}
          </Link>
        ) : (
          <span />
        )}
        {next && (
          <Link to={`/modules/${next.id}`} className="btn btn-primary">
            {next.num}. {next.short} <ArrowRight size={15} />
          </Link>
        )}
      </div>
    </div>
  );
}
