import { Link } from 'react-router-dom';
import { ArrowRight, CircleCheck, FlaskConical, Trophy, Siren, RotateCcw } from 'lucide-react';
import { ALL_LABS, LEVELS, MODULES, MODULE_MAP, PARTS, type Part } from '../data/modules';
import { INCIDENT_META } from '../data/incidentMeta';
import { useProgress } from '../store/progress';
import { Badge, ProgressBar } from '../components/ui';
import { Icon } from '../components/icons';
import { LiveHero } from './LiveHero';

export default function Dashboard() {
  const { completed, experiments, quizzes, visited, incidents, reset } = useProgress();
  const next = MODULES.find((m) => !completed.includes(m.id)) ?? MODULES[0];
  const currentLevel = LEVELS.find((l) => l.ids.some((id) => !completed.includes(id))) ?? LEVELS[2];
  const quizCount = Object.keys(quizzes).length;
  const avgQuiz = quizCount ? Object.values(quizzes).reduce((a, q) => a + q.score / q.total, 0) / quizCount : 0;
  const solved = Object.values(incidents).filter((i) => i.solved).length;
  const recent = visited.map((v) => MODULE_MAP[v.id]).filter(Boolean).slice(0, 4);

  return (
    <div className="space-y-6">
      <div className="grid gap-4 lg:grid-cols-[minmax(0,1.25fr)_minmax(0,1fr)]">
        <div className="card relative overflow-hidden p-6">
          <div className="absolute inset-0 grid-bg opacity-40 pointer-events-none" />
          <div className="relative">
            <div className="text-[11px] font-semibold uppercase tracking-[0.14em] text-accent">Observability Learning Lab</div>
            <h1 className="mt-1 text-[28px] sm:text-[34px] font-bold leading-tight tracking-tight">
              See every request.
              <br />
              <span className="text-accent">Logs, metrics &amp; distributed traces</span>
            </h1>
            <p className="mt-3 max-w-xl text-[14px] leading-relaxed text-muted">
              An interactive training environment for engineers who run production systems. Each animation and dashboard on this site is drawn from one shared simulation engine, so the slow span in a waterfall is the same event as the WARN log and the latency spike on the graph.
            </p>
            <div className="mt-5 flex flex-wrap gap-2">
              <Link to={`/modules/${next.id}`} className="btn btn-primary">
                {completed.length ? 'Continue' : 'Start learning'}: {next.num}. {next.short} <ArrowRight size={15} />
              </Link>
              <Link to="/modules/tracing-intro" className="btn">
                <Icon name="git-branch" size={15} /> Jump to distributed tracing
              </Link>
              <Link to="/playground" className="btn">
                <Icon name="puzzle" size={15} /> Open the playground
              </Link>
            </div>
          </div>
        </div>
        <LiveHero />
      </div>

      <div className="grid gap-3 grid-cols-2 lg:grid-cols-5">
        <div className="card p-4 col-span-2 lg:col-span-1">
          <div className="label">Overall progress</div>
          <div className="mt-1 text-2xl font-bold">{Math.round((completed.length / MODULES.length) * 100)}%</div>
          <ProgressBar value={completed.length / MODULES.length} className="mt-2" />
          <div className="mt-1 text-[11px] text-muted">
            {completed.length}/{MODULES.length} modules
          </div>
        </div>
        {(Object.keys(PARTS) as Part[]).map((p) => {
          const mods = MODULES.filter((m) => m.part === p);
          const d = mods.filter((m) => completed.includes(m.id)).length;
          const topics = mods.filter((m) => completed.includes(m.id)).reduce((a, m) => a + m.topics.length, 0);
          const allTopics = mods.reduce((a, m) => a + m.topics.length, 0);
          return (
            <div key={p} className="card p-4" style={{ borderTop: `2px solid ${PARTS[p].color}` }}>
              <div className="label flex items-center gap-1.5">
                <Icon name={PARTS[p].icon} size={12} style={{ color: PARTS[p].color }} /> {PARTS[p].label}
              </div>
              <div className="mt-1 text-2xl font-bold">
                {d}
                <span className="text-[13px] text-muted font-medium">/{mods.length} modules</span>
              </div>
              <div className="mt-1 text-[11px] text-muted">
                {topics}/{allTopics} concepts covered
              </div>
            </div>
          );
        })}
      </div>

      <div className="grid gap-3 sm:grid-cols-3">
        <div className="card flex items-center gap-3 p-4">
          <FlaskConical className="text-violet" />
          <div>
            <div className="text-xl font-bold">
              {experiments.length}
              <span className="text-[13px] font-medium text-muted">/{ALL_LABS.length}</span>
            </div>
            <div className="text-[12px] text-muted">practical experiments completed</div>
          </div>
        </div>
        <div className="card flex items-center gap-3 p-4">
          <Trophy className="text-warn" />
          <div>
            <div className="text-xl font-bold">
              {quizCount}
              <span className="text-[13px] font-medium text-muted"> quizzes · avg {Math.round(avgQuiz * 100)}%</span>
            </div>
            <div className="text-[12px] text-muted">knowledge checks taken</div>
          </div>
        </div>
        <Link to="/modules/incident-lab" className="card flex items-center gap-3 p-4 hover:border-faint">
          <Siren className="text-bad" />
          <div>
            <div className="text-xl font-bold">
              {solved}
              <span className="text-[13px] font-medium text-muted">/{INCIDENT_META.length}</span>
            </div>
            <div className="text-[12px] text-muted">incidents diagnosed</div>
          </div>
        </Link>
      </div>

      <div className="grid gap-4 lg:grid-cols-[1fr_340px]">
        <div className="space-y-4">
          <div className="flex items-end justify-between">
            <div>
              <h2 className="text-lg font-semibold">Learning categories</h2>
              <p className="text-[13px] text-muted">Four parts, 24 modules, beginner to advanced SRE.</p>
            </div>
            <Link to="/path" className="text-[13px] text-accent">
              View learning path →
            </Link>
          </div>
          <div className="grid gap-4 md:grid-cols-2">
            {(Object.keys(PARTS) as Part[]).map((p) => {
              const mods = MODULES.filter((m) => m.part === p);
              return (
                <div key={p} className={`card p-4 ${p === 'tracing' ? 'md:row-span-2' : ''}`} style={{ borderLeft: `3px solid ${PARTS[p].color}` }}>
                  <div className="flex items-center gap-2">
                    <div className="grid h-8 w-8 place-items-center rounded-lg" style={{ background: `${PARTS[p].color}22`, color: PARTS[p].color }}>
                      <Icon name={PARTS[p].icon} size={17} />
                    </div>
                    <div>
                      <div className="font-semibold">{PARTS[p].label}</div>
                      <div className="text-[12px] text-muted">{PARTS[p].blurb}</div>
                    </div>
                  </div>
                  <div className="mt-3 space-y-0.5">
                    {mods.map((m) => (
                      <Link key={m.id} to={`/modules/${m.id}`} className="flex items-center gap-2 rounded-md px-2 py-1 text-[13px] hover:bg-panel2">
                        <span className="w-5 text-right mono text-[11px] text-faint">{m.num}</span>
                        <span className="flex-1 truncate">{m.title}</span>
                        {completed.includes(m.id) ? <CircleCheck size={14} className="text-ok" /> : <span className="text-[10.5px] text-faint">{m.level === 'Advanced SRE' ? 'ADV' : m.level === 'Intermediate' ? 'INT' : 'BEG'}</span>}
                      </Link>
                    ))}
                  </div>
                </div>
              );
            })}
          </div>
        </div>
        <div className="space-y-4">
          <div className="card p-4">
            <div className="label">Recommended next</div>
            <Link to={`/modules/${next.id}`} className="mt-2 block rounded-lg border border-accent/40 bg-accent-soft p-3 hover:brightness-110">
              <div className="flex items-center gap-2 font-semibold">
                <Icon name={next.icon} size={16} className="text-accent" /> {next.num}. {next.title}
              </div>
              <div className="mt-1 text-[12px] text-muted">{next.summary}</div>
            </Link>
          </div>
          <div className="card p-4">
            <div className="label">Current learning path</div>
            <div className="mt-2 flex items-center gap-2">
              <Badge tone={currentLevel.level === 'Beginner' ? 'ok' : currentLevel.level === 'Intermediate' ? 'sky' : 'violet'}>{currentLevel.level}</Badge>
              <span className="text-[12px] text-muted">
                {currentLevel.ids.filter((i) => completed.includes(i)).length}/{currentLevel.ids.length} done
              </span>
            </div>
            <ProgressBar value={currentLevel.ids.filter((i) => completed.includes(i)).length / currentLevel.ids.length} className="mt-2" />
            <p className="mt-2 text-[12px] text-muted">{currentLevel.desc}</p>
          </div>
          {recent.length > 0 && (
            <div className="card p-4">
              <div className="label mb-2">Recently viewed</div>
              {recent.map((m) => (
                <Link key={m.id} to={`/modules/${m.id}`} className="flex items-center gap-2 rounded px-1 py-1 text-[13px] hover:bg-panel2">
                  <Icon name={m.icon} size={14} className="text-muted" /> {m.title}
                </Link>
              ))}
            </div>
          )}
          <button
            className="btn btn-sm btn-danger"
            onClick={() => {
              if (confirm('Reset all learning progress stored in this browser?')) reset();
            }}
          >
            <RotateCcw size={13} /> Reset progress
          </button>
        </div>
      </div>
    </div>
  );
}
