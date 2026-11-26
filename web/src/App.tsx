import { Suspense, lazy } from 'react';
import { Navigate, Route, Routes, useLocation } from 'react-router-dom';
import { Toasts } from './components/common/Toasts';
import { useT } from './lib/i18n';
import './App.css';

const Landing = lazy(() => import('./pages/Landing'));
const SeniorApp = lazy(() => import('./pages/senior/SeniorApp'));
const FamilyApp = lazy(() => import('./pages/family/FamilyApp'));
const DirectorConsole = lazy(() => import('./pages/demo/DirectorConsole'));
// Memory Book (타치 추억책) — the bootstrapping product
const BookLanding = lazy(() => import('./pages/book/BookLanding'));
const OrderPage = lazy(() => import('./pages/book/OrderPage'));
const OrderDone = lazy(() => import('./pages/book/OrderDone'));
const FamilyWorkspace = lazy(() => import('./pages/book/FamilyWorkspace'));
const SeniorStory = lazy(() => import('./pages/book/SeniorStory'));
const OpsConsole = lazy(() => import('./pages/book/OpsConsole'));
const BOOK_PATHS = /^\/(book|b|s|ops|m)(\/|$)/;
// Tachi Messenger (Telegram-grade, multi-window)
const Messenger = lazy(() => import('./pages/messenger/Messenger'));
const MultiStage = lazy(() => import('./pages/messenger/MultiStage'));
// Memory brain explorer (GBrain-style pages of her life)
const BrainExplorer = lazy(() => import('./pages/brain/BrainExplorer'));

export default function App() {
  const { pathname } = useLocation();
  const t = useT();
  return (
    <>
      <Suspense fallback={<div className="route-loading" role="status">{BOOK_PATHS.test(pathname) ? '불러오는 중…' : t('common.loading')}</div>}>
        <Routes>
          <Route path="/" element={<Landing />} />
          <Route path="/join" element={<Landing />} />
          <Route path="/senior" element={<SeniorApp />} />
          <Route path="/family" element={<FamilyApp />} />
          <Route path="/demo" element={<DirectorConsole />} />
          <Route path="/book" element={<BookLanding />} />
          <Route path="/book/order" element={<OrderPage />} />
          <Route path="/book/order/done" element={<OrderDone />} />
          <Route path="/b/:token" element={<FamilyWorkspace />} />
          <Route path="/s/:token" element={<SeniorStory />} />
          <Route path="/ops" element={<OpsConsole />} />
          <Route path="/m" element={<Messenger />} />
          <Route path="/m/stage" element={<MultiStage />} />
          <Route path="/brain" element={<BrainExplorer />} />
          <Route path="*" element={<Navigate to="/" replace />} />
        </Routes>
      </Suspense>
      {pathname !== '/senior' && !BOOK_PATHS.test(pathname) && <Toasts />}
    </>
  );
}
