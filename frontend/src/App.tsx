import { BrowserRouter, Navigate, Route, Routes } from 'react-router-dom';
import { MainLayout } from './components/layout/MainLayout';
import { RequireAdmin, RequireAuth } from './components/routes/RouteGuards';
import { AuthProvider } from './context/AuthContext';
import { AdminPage } from './pages/AdminPage';
import { AiAssistantPage } from './pages/AiAssistantPage';
import { AuthPage } from './pages/AuthPage';
import { BookingsPage } from './pages/BookingsPage';
import { SearchPage } from './pages/SearchPage';
import { SeatsPage } from './pages/SeatsPage';

/** 應用程式根元件與 6 個頁面路由定義（不建立 /about） */
export function App() {
  return (
    <BrowserRouter>
      <AuthProvider>
        <Routes>
          <Route element={<MainLayout />}>
            <Route path="/" element={<SearchPage />} />
            <Route path="/seats" element={<SeatsPage />} />
            <Route path="/ai" element={<AiAssistantPage />} />
            <Route path="/auth" element={<AuthPage />} />

            {/* 需登入會員路由 */}
            <Route element={<RequireAuth />}>
              <Route path="/bookings" element={<BookingsPage />} />
            </Route>

            {/* 需管理員權限路由（一般會員顯示 403 且不登出） */}
            <Route element={<RequireAdmin />}>
              <Route path="/admin" element={<AdminPage />} />
            </Route>

            {/* 未匹配路由統一導回首頁 */}
            <Route path="*" element={<Navigate to="/" replace />} />
          </Route>
        </Routes>
      </AuthProvider>
    </BrowserRouter>
  );
}

export default App;
