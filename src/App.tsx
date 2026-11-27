import { lazy, Suspense, useEffect } from 'react';
import { Route, Routes, useLocation } from 'react-router-dom';
import { Layout } from './components/layout/Layout';
import Dashboard from './pages/Dashboard';
import ModulesPage from './pages/ModulesPage';
import ModulePage from './pages/ModulePage';
import LearningPath from './pages/LearningPath';
import NotFound from './pages/NotFound';
import { Loading } from './components/ui';

const Playground = lazy(() => import('./pages/Playground'));
const ComparePage = lazy(() => import('./pages/ComparePage'));
const CodeLibrary = lazy(() => import('./pages/CodeLibrary'));
const GlossaryPage = lazy(() => import('./pages/GlossaryPage'));
const Bookmarks = lazy(() => import('./pages/Bookmarks'));

function ScrollTop() {
  const { pathname } = useLocation();
  useEffect(() => {
    document.getElementById('main-scroll')?.scrollTo({ top: 0 });
  }, [pathname]);
  return null;
}

export default function App() {
  return (
    <Layout>
      <ScrollTop />
      <Suspense fallback={<Loading />}>
        <Routes>
          <Route path="/" element={<Dashboard />} />
          <Route path="/modules" element={<ModulesPage />} />
          <Route path="/modules/:id" element={<ModulePage />} />
          <Route path="/path" element={<LearningPath />} />
          <Route path="/playground" element={<Playground />} />
          <Route path="/compare" element={<ComparePage />} />
          <Route path="/code" element={<CodeLibrary />} />
          <Route path="/glossary" element={<GlossaryPage />} />
          <Route path="/bookmarks" element={<Bookmarks />} />
          <Route path="*" element={<NotFound />} />
        </Routes>
      </Suspense>
    </Layout>
  );
}
