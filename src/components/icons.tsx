import {
  Activity, BellRing, BookA, BookOpen, Bookmark, Braces, Bug, ChartGantt, Code, Coffee, Funnel, FingerprintPattern, FlaskConical, GitBranch,
  GraduationCap, LayoutDashboard, Layers, Network, Puzzle, Radar, Route, Scale, ScrollText, Search, Send, Server, Share2, Siren, Telescope,
  Terminal, Timer, Workflow, Wrench, Gauge, Database, Cpu, Zap, type LucideProps,
} from 'lucide-react';

const MAP: Record<string, React.ComponentType<LucideProps>> = {
  activity: Activity,
  'bell-ring': BellRing,
  glossary: BookA,
  book: BookOpen,
  bookmark: Bookmark,
  braces: Braces,
  bug: Bug,
  'chart-gantt': ChartGantt,
  code: Code,
  coffee: Coffee,
  filter: Funnel,
  fingerprint: FingerprintPattern,
  flask: FlaskConical,
  'git-branch': GitBranch,
  path: GraduationCap,
  dashboard: LayoutDashboard,
  layers: Layers,
  network: Network,
  puzzle: Puzzle,
  radar: Radar,
  route: Route,
  scale: Scale,
  'scroll-text': ScrollText,
  search: Search,
  send: Send,
  server: Server,
  'share-2': Share2,
  siren: Siren,
  telescope: Telescope,
  terminal: Terminal,
  timer: Timer,
  workflow: Workflow,
  wrench: Wrench,
  gauge: Gauge,
  database: Database,
  cpu: Cpu,
  zap: Zap,
};

export function Icon({ name, ...p }: { name: string } & LucideProps) {
  const C = MAP[name] ?? Activity;
  return <C {...p} />;
}
