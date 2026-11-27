import { Link } from 'react-router-dom';
import { CircleCheck, Circle } from 'lucide-react';
import { LEVELS, MODULE_MAP, PARTS } from '../data/modules';
import { useProgress } from '../store/progress';
import { PageHeader, ProgressBar } from '../components/ui';
import { Icon } from '../components/icons';

export default function LearningPath() {
  const { completed, quizzes } = useProgress();
  return (
    <div>
      <PageHeader eyebrow="Learning path" title="Beginner → Intermediate → Advanced SRE" desc="Follow the levels in order, or jump straight to distributed tracing if you already know logs and metrics." />
      <div className="space-y-6">
        {LEVELS.map((lv, li) => {
          const done = lv.ids.filter((i) => completed.includes(i)).length;
          return (
            <div key={lv.level} className="card p-5">
              <div className="flex flex-wrap items-center gap-3">
                <div className="grid h-9 w-9 place-items-center rounded-full bg-accent-soft text-accent font-bold">{li + 1}</div>
                <div className="flex-1">
                  <div className="text-lg font-semibold">{lv.level}</div>
                  <div className="text-[13px] text-muted">{lv.desc}</div>
                </div>
                <div className="w-48">
                  <div className="text-right text-[12px] mono mb-1">
                    {done}/{lv.ids.length}
                  </div>
                  <ProgressBar value={done / lv.ids.length} />
                </div>
              </div>
              <ol className="mt-4 grid gap-2 md:grid-cols-2">
                {lv.ids.map((id) => {
                  const m = MODULE_MAP[id];
                  const q = quizzes[id];
                  return (
                    <li key={id}>
                      <Link to={`/modules/${id}`} className="flex items-center gap-3 rounded-lg border border-line px-3 py-2 hover:bg-panel2">
                        {completed.includes(id) ? <CircleCheck size={16} className="text-ok" /> : <Circle size={16} className="text-faint" />}
                        <Icon name={m.icon} size={15} style={{ color: PARTS[m.part].color }} />
                        <span className="flex-1 text-[13px]">
                          <span className="mono text-faint mr-1">{m.num}.</span>
                          {m.title}
                        </span>
                        {q && (
                          <span className="text-[11px] mono text-muted">
                            quiz {q.score}/{q.total}
                          </span>
                        )}
                      </Link>
                    </li>
                  );
                })}
              </ol>
            </div>
          );
        })}
      </div>
    </div>
  );
}
