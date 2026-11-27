import { Link } from 'react-router-dom';
import { BookmarkX } from 'lucide-react';
import { MODULE_MAP, PARTS } from '../data/modules';
import { useProgress } from '../store/progress';
import { PageHeader } from '../components/ui';
import { Icon } from '../components/icons';

export default function Bookmarks() {
  const { bookmarks, toggleBookmark } = useProgress();
  const list = bookmarks.map((b) => MODULE_MAP[b]).filter(Boolean);
  return (
    <div>
      <PageHeader eyebrow="Saved" title="Bookmarked topics" desc="Use the Bookmark button at the top of any module. Bookmarks are stored in this browser only." />
      {!list.length && <div className="card p-8 text-center text-muted text-sm">No bookmarks yet.</div>}
      <div className="grid gap-3 md:grid-cols-2">
        {list.map((m) => (
          <div key={m.id} className="card flex items-start gap-3 p-4">
            <Icon name={m.icon} size={18} style={{ color: PARTS[m.part].color }} />
            <Link to={`/modules/${m.id}`} className="flex-1">
              <div className="font-semibold">
                {m.num}. {m.title}
              </div>
              <div className="text-[12.5px] text-muted">{m.summary}</div>
            </Link>
            <button className="btn btn-sm" onClick={() => toggleBookmark(m.id)} aria-label="Remove bookmark">
              <BookmarkX size={14} />
            </button>
          </div>
        ))}
      </div>
    </div>
  );
}
