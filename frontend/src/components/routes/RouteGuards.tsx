import { ShieldAlert } from 'lucide-react';
import { Link, Navigate, Outlet, useLocation } from 'react-router-dom';
import { useAuth } from '../../context/AuthContext';

/** 需要會員登入的路由守衛 */
export function RequireAuth() {
  const { isAuthenticated } = useAuth();
  const location = useLocation();

  if (!isAuthenticated) {
    return (
      <Navigate
        to="/auth"
        replace
        state={{ from: location.pathname + location.search }}
      />
    );
  }

  return <Outlet />;
}

/**
 * 需要管理員角色的路由守衛
 * - 一般會員或未登入者直接進入 /admin 皆顯示 403 權限不足提示頁。
 * - 嚴禁登出目前已登入的一般會員。
 */
export function RequireAdmin() {
  const { isAuthenticated, isAdmin, user } = useAuth();
  const location = useLocation();

  if (!isAuthenticated || !isAdmin) {
    return (
      <section className="mx-auto max-w-lg rounded-2xl border border-red-200 bg-white p-8 text-center shadow-sm">
        <div className="mx-auto flex h-12 w-12 items-center justify-center rounded-full bg-red-50 text-red-600">
          <ShieldAlert className="h-6 w-6" />
        </div>
        <h1 className="mt-4 text-xl font-bold text-gray-900">
          403 權限不足
        </h1>
        <p className="mt-2 text-sm text-gray-600">
          {isAuthenticated && user
            ? `此頁面僅限站務管理員帳號存取。您目前以一般會員（${user.UserName}）登入中，系統不會將您登出，仍可繼續使用班次查詢、訂票與我的訂單功能。`
            : '此頁面僅限站務管理員帳號存取。您目前尚未以管理員身分登入，無權檢視營運管理後台。'}
        </p>
        <div className="mt-6 flex flex-wrap justify-center gap-3">
          <Link
            to="/"
            className="rounded-lg bg-hsr-orange px-4 py-2 text-sm font-semibold text-white transition-colors hover:bg-hsr-orange-hover"
          >
            返回班次查詢
          </Link>
          {isAuthenticated ? (
            <Link
              to="/bookings"
              className="rounded-lg border border-gray-300 bg-white px-4 py-2 text-sm font-medium text-gray-700 transition-colors hover:bg-gray-50"
            >
              前往我的訂單
            </Link>
          ) : (
            <Link
              to="/auth"
              state={{ from: location.pathname + location.search }}
              className="rounded-lg border border-gray-300 bg-white px-4 py-2 text-sm font-medium text-gray-700 transition-colors hover:bg-gray-50"
            >
              前往管理員登入
            </Link>
          )}
        </div>
      </section>
    );
  }

  return <Outlet />;
}
