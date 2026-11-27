import { Link } from 'react-router-dom';

export default function NotFound() {
  return (
    <div className="card mx-auto max-w-lg p-8 text-center">
      <div className="text-5xl font-bold text-accent mono">404</div>
      <p className="mt-2 text-muted">This span has no parent — the page you are looking for does not exist.</p>
      <Link to="/" className="btn btn-primary mt-4">
        Back to dashboard
      </Link>
    </div>
  );
}
