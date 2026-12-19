import { useState } from 'react';
import { Link, NavLink, useNavigate } from 'react-router-dom';
import {
  LogIn,
  LogOut,
  Menu,
  ShieldCheck,
  Sparkles,
  Ticket,
  TrainFront,
  X,
} from 'lucide-react';
import { useAuth } from '../../context/AuthContext';

interface NavItem {
  to: string;
  label: string;
  end?: boolean;
  highlight?: boolean;
  icon: typeof TrainFront;
}

const BASE_NAV_ITEMS: NavItem[] = [
  { to: '/', label: '班次查詢', end: true, icon: TrainFront },
  { to: '/bookings', label: '我的訂單', icon: Ticket },
  { to: '/ai', label: 'AI 智慧助理', icon: Sparkles },
];

/** 全站共用頂部導覽列（深鐵灰底搭配高鐵橘強調色） */
export function Navbar() {
  const { user, isAuthenticated, isAdmin, logout } = useAuth();
  const navigate = useNavigate();
  const [mobileOpen, setMobileOpen] = useState(false);

  const navItems: NavItem[] = isAdmin
    ? [
        ...BASE_NAV_ITEMS,
        {
          to: '/admin',
          label: '營運後台',
          highlight: true,
          icon: ShieldCheck,
        },
      ]
    : BASE_NAV_ITEMS;

  const handleLogout = () => {
    logout();
    setMobileOpen(false);
    navigate('/');
  };

  const getLinkClass =
    (highlight?: boolean) =>
    ({ isActive }: { isActive: boolean }) => {
      if (highlight) {
        return [
          'inline-flex items-center gap-1.5 rounded-lg px-3 py-2 text-sm font-semibold transition-colors',
          isActive
            ? 'bg-hsr-orange text-white shadow-sm ring-1 ring-orange-300'
            : 'bg-hsr-orange/15 text-orange-300 ring-1 ring-hsr-orange/60 hover:bg-hsr-orange hover:text-white',
        ].join(' ');
      }
      return [
        'inline-flex items-center gap-1.5 rounded-lg px-3 py-2 text-sm font-medium transition-colors',
        isActive
          ? 'bg-hsr-orange text-white'
          : 'text-gray-200 hover:bg-hsr-iron-soft hover:text-white',
      ].join(' ');
    };

  return (
    <header className="sticky top-0 z-40 border-b border-gray-800 bg-hsr-iron text-white shadow-sm">
      <div className="mx-auto flex h-16 max-w-7xl items-center justify-between px-4 sm:px-6 lg:px-8">
        {/* 品牌識別 */}
        <Link
          to="/"
          onClick={() => setMobileOpen(false)}
          className="flex items-center gap-2.5 text-white"
        >
          <span className="flex h-9 w-9 items-center justify-center rounded-lg bg-hsr-orange text-white shadow-sm">
            <TrainFront className="h-5 w-5" />
          </span>
          <div className="leading-tight">
            <div className="text-base font-bold tracking-tight">
              高鐵線上訂票系統
              <span className="ml-1.5 rounded bg-hsr-orange/20 px-1.5 py-0.5 text-xs font-semibold text-orange-300">
                V2
              </span>
            </div>
            <div className="text-[11px] text-gray-400">課堂模擬系統</div>
          </div>
        </Link>

        {/* 桌面版導覽連結 */}
        <nav className="hidden items-center gap-1.5 md:flex" aria-label="主導覽">
          {navItems.map((item) => {
            const Icon = item.icon;
            return (
              <NavLink
                key={item.to}
                to={item.to}
                end={item.end}
                className={getLinkClass(item.highlight)}
              >
                <Icon className="h-4 w-4" />
                {item.label}
              </NavLink>
            );
          })}
        </nav>

        {/* 桌面版會員狀態 */}
        <div className="hidden items-center gap-3 md:flex">
          {isAuthenticated && user ? (
            <>
              <div className="flex items-center gap-2 text-sm text-gray-200">
                <span className="max-w-[140px] truncate font-medium">
                  {user.UserName}
                </span>
                <span
                  className={
                    isAdmin
                      ? 'rounded-full bg-hsr-orange/20 px-2 py-0.5 text-xs font-medium text-orange-300'
                      : 'rounded-full bg-gray-700 px-2 py-0.5 text-xs font-medium text-gray-200'
                  }
                >
                  {isAdmin ? '管理員' : '會員'}
                </span>
              </div>
              <button
                type="button"
                onClick={handleLogout}
                className="inline-flex cursor-pointer items-center gap-1.5 rounded-lg border border-gray-600 px-3 py-1.5 text-sm font-medium text-gray-200 transition-colors hover:border-gray-500 hover:bg-hsr-iron-soft hover:text-white"
              >
                <LogOut className="h-4 w-4" />
                登出
              </button>
            </>
          ) : (
            <Link
              to="/auth"
              className="inline-flex items-center gap-1.5 rounded-lg bg-hsr-orange px-3.5 py-2 text-sm font-semibold text-white transition-colors hover:bg-hsr-orange-hover"
            >
              <LogIn className="h-4 w-4" />
              登入／註冊
            </Link>
          )}
        </div>

        {/* 行動版選單切換按鈕 */}
        <button
          type="button"
          onClick={() => setMobileOpen((prev) => !prev)}
          className="inline-flex cursor-pointer items-center justify-center rounded-lg p-2 text-gray-300 hover:bg-hsr-iron-soft hover:text-white md:hidden"
          aria-label={mobileOpen ? '關閉選單' : '開啟選單'}
          aria-expanded={mobileOpen}
        >
          {mobileOpen ? <X className="h-6 w-6" /> : <Menu className="h-6 w-6" />}
        </button>
      </div>

      {/* 行動版下拉選單 */}
      {mobileOpen && (
        <div className="border-t border-gray-800 bg-hsr-iron px-4 pb-4 pt-2 md:hidden">
          <nav className="flex flex-col gap-1.5" aria-label="行動版主導覽">
            {navItems.map((item) => {
              const Icon = item.icon;
              return (
                <NavLink
                  key={item.to}
                  to={item.to}
                  end={item.end}
                  onClick={() => setMobileOpen(false)}
                  className={getLinkClass(item.highlight)}
                >
                  <Icon className="h-4 w-4" />
                  {item.label}
                </NavLink>
              );
            })}
          </nav>

          <div className="mt-3 border-t border-gray-800 pt-3">
            {isAuthenticated && user ? (
              <div className="flex items-center justify-between gap-2">
                <div className="flex items-center gap-2 text-sm text-gray-200">
                  <span className="font-medium">{user.UserName}</span>
                  <span
                    className={
                      isAdmin
                        ? 'rounded-full bg-hsr-orange/20 px-2 py-0.5 text-xs text-orange-300'
                        : 'rounded-full bg-gray-700 px-2 py-0.5 text-xs text-gray-200'
                    }
                  >
                    {isAdmin ? '管理員' : '會員'}
                  </span>
                </div>
                <button
                  type="button"
                  onClick={handleLogout}
                  className="inline-flex cursor-pointer items-center gap-1.5 rounded-lg border border-gray-600 px-3 py-1.5 text-sm text-gray-200 hover:bg-hsr-iron-soft"
                >
                  <LogOut className="h-4 w-4" />
                  登出
                </button>
              </div>
            ) : (
              <Link
                to="/auth"
                onClick={() => setMobileOpen(false)}
                className="flex w-full items-center justify-center gap-1.5 rounded-lg bg-hsr-orange px-3.5 py-2 text-sm font-semibold text-white hover:bg-hsr-orange-hover"
              >
                <LogIn className="h-4 w-4" />
                登入／註冊
              </Link>
            )}
          </div>
        </div>
      )}
    </header>
  );
}
