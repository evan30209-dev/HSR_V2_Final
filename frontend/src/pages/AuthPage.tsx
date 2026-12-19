import { useState, type FormEvent } from 'react';
import { Link, useLocation, useNavigate } from 'react-router-dom';
import {
  CheckCircle2,
  KeyRound,
  Loader2,
  LogIn,
  ShieldCheck,
  UserCheck,
  UserPlus,
} from 'lucide-react';
import { isApiError, login, register } from '../api';
import { Alert } from '../components/ui/Alert';
import { useAuth } from '../context/AuthContext';
import { getErrorMessage } from '../lib/errors';

interface AuthLocationState {
  from?: string;
  expired?: boolean;
}

type AuthTab = 'login' | 'register';

interface DemoAccount {
  label: string;
  roleBadge: '管理員' | '一般會員';
  email: string;
  demoPass: string;
}

/** 規格書第 3.3 節提供之課堂展示用模擬帳號（實際驗證全數交由後端 API，前端不做密碼比對） */
const DEMO_ACCOUNTS: DemoAccount[] = [
  {
    label: '測試會員 1',
    roleBadge: '一般會員',
    email: 'test@example.com',
    demoPass: 'Demo1234!',
  },
  {
    label: '測試會員 2',
    roleBadge: '一般會員',
    email: 'demo2@example.com',
    demoPass: 'Demo1234!',
  },
  {
    label: '測試會員 3',
    roleBadge: '一般會員',
    email: 'demo3@example.com',
    demoPass: 'Demo1234!',
  },
  {
    label: '站務管理員',
    roleBadge: '管理員',
    email: 'admin@example.com',
    demoPass: 'Admin1234!',
  },
];

const CONTROL_CHAR_RE = /[\u0000-\u001F\u007F]/;
const ASCII_EMAIL_RE = /^[\x21-\x7E]+$/;
const EMAIL_FORMAT_RE = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

function validateEmailInput(rawEmail: string): string | null {
  const email = rawEmail.trim();
  if (!email) return '請輸入電子信箱';
  if (email.length > 100) return '電子信箱長度不得超過 100 字元';
  if (CONTROL_CHAR_RE.test(email) || !ASCII_EMAIL_RE.test(email)) {
    return '電子信箱僅限標準 ASCII 字元，不可包含空白或控制字元';
  }
  if (!EMAIL_FORMAT_RE.test(email)) return '請輸入有效的電子信箱格式';
  return null;
}

/** 解析登入成功後的導回目標：若來自受保護頁或選位頁則導回原頁，否則導回首頁 */
function resolveRedirectTarget(from: string | undefined): string {
  if (
    typeof from === 'string' &&
    from.startsWith('/') &&
    !from.startsWith('//') &&
    !from.startsWith('/auth')
  ) {
    return from;
  }
  return '/';
}

/** 會員登入與註冊頁 */
export function AuthPage() {
  const location = useLocation();
  const navigate = useNavigate();
  const { user, isAuthenticated, isAdmin, setSession, logout } = useAuth();
  const state = (location.state as AuthLocationState | null) ?? null;

  const [tab, setTab] = useState<AuthTab>('login');

  // 登入表單狀態
  const [loginEmail, setLoginEmail] = useState('');
  const [loginPassword, setLoginPassword] = useState('');
  const [loginLoading, setLoginLoading] = useState(false);
  const [loginError, setLoginError] = useState<string | null>(null);

  // 註冊表單狀態
  const [regName, setRegName] = useState('');
  const [regEmail, setRegEmail] = useState('');
  const [regPassword, setRegPassword] = useState('');
  const [regLoading, setRegLoading] = useState(false);
  const [regError, setRegError] = useState<string | null>(null);

  // 註冊成功後切換至登入頁籤的提示訊息
  const [successBanner, setSuccessBanner] = useState<string | null>(null);

  const busy = loginLoading || regLoading;
  const redirectTarget = resolveRedirectTarget(state?.from);

  const switchTab = (next: AuthTab) => {
    if (busy) return;
    setTab(next);
    setLoginError(null);
    setRegError(null);
  };

  /** 一鍵帶入課堂示範帳號至登入表單 */
  const handleFillDemo = (acc: DemoAccount) => {
    if (busy) return;
    setTab('login');
    setLoginEmail(acc.email);
    setLoginPassword(acc.demoPass);
    setLoginError(null);
    setSuccessBanner(null);
  };

  /** 送出登入（POST /api/login 回傳扁平物件 Token / ExpiresIn / User） */
  const handleLoginSubmit = async (e: FormEvent) => {
    e.preventDefault();
    if (busy) return;
    setLoginError(null);
    setSuccessBanner(null);

    const emailErr = validateEmailInput(loginEmail);
    if (emailErr) {
      setLoginError(emailErr);
      return;
    }
    if (!loginPassword || CONTROL_CHAR_RE.test(loginPassword)) {
      setLoginError('請輸入有效密碼（不可含控制字元）');
      return;
    }

    setLoginLoading(true);
    try {
      const res = await login({
        email: loginEmail.trim(),
        password: loginPassword,
      });
      setSession(res.Token, res.User);
      navigate(redirectTarget, { replace: true });
    } catch (err) {
      setLoginError(getErrorMessage(err));
    } finally {
      setLoginLoading(false);
    }
  };

  /** 送出註冊（POST /api/register 回傳 ok/data 物件，成功後切回登入頁籤） */
  const handleRegisterSubmit = async (e: FormEvent) => {
    e.preventDefault();
    if (busy) return;
    setRegError(null);
    setSuccessBanner(null);

    const trimmedName = regName.trim();
    if (trimmedName.length < 1 || trimmedName.length > 50) {
      setRegError('姓名長度須為 1–50 字元');
      return;
    }
    if (CONTROL_CHAR_RE.test(trimmedName)) {
      setRegError('姓名不可包含控制字元');
      return;
    }

    const emailErr = validateEmailInput(regEmail);
    if (emailErr) {
      setRegError(emailErr);
      return;
    }

    // 規格書 §3.1：password 8–128 UTF-16 code units，禁止控制字元
    if (regPassword.length < 8 || regPassword.length > 128) {
      setRegError('密碼長度須為 8–128 字元');
      return;
    }
    if (CONTROL_CHAR_RE.test(regPassword)) {
      setRegError('密碼不可包含控制字元');
      return;
    }

    setRegLoading(true);
    try {
      const res = await register({
        name: trimmedName,
        email: regEmail.trim(),
        password: regPassword,
      });
      const created = res.data;
      setSuccessBanner(
        `會員「${created.UserName}」（${created.Email}）註冊成功！請輸入密碼完成登入。`,
      );
      setLoginEmail(created.Email);
      setLoginPassword('');
      setRegName('');
      setRegEmail('');
      setRegPassword('');
      setTab('login');
    } catch (err) {
      if (isApiError(err) && err.status === 409 && err.code === 'EMAIL_EXISTS') {
        setRegError('此電子信箱已被註冊（EMAIL_EXISTS），請直接切換至登入或更換信箱');
      } else {
        setRegError(getErrorMessage(err));
      }
    } finally {
      setRegLoading(false);
    }
  };

  return (
    <div className="mx-auto max-w-4xl space-y-6">
      <header className="text-center">
        <div className="mx-auto flex h-12 w-12 items-center justify-center rounded-xl bg-hsr-orange-light text-hsr-orange">
          <KeyRound className="h-6 w-6" />
        </div>
        <h1 className="mt-3 text-2xl font-bold text-gray-900">
          會員登入／註冊
        </h1>
        <p className="mt-1 text-sm text-gray-600">
          登入後可預訂高鐵模擬車票、管理個人訂單；站務管理員亦由此登入營運後台。
        </p>
      </header>

      {state?.expired && (
        <Alert kind="warning">
          您的登入憑證已過期或失效，請重新登入以繼續剛才的操作。
        </Alert>
      )}

      {!state?.expired && redirectTarget !== '/' && (
        <Alert kind="info">
          登入成功後將自動返回您剛才瀏覽的頁面（
          <code className="rounded bg-gray-100 px-1.5 py-0.5 text-xs">
            {redirectTarget.split('?')[0]}
          </code>
          ），若先前已有選位草稿將自動還原。
        </Alert>
      )}

      {isAuthenticated && user && (
        <div className="flex flex-wrap items-center justify-between gap-3 rounded-2xl border border-emerald-200 bg-emerald-50/70 px-5 py-4 text-sm text-emerald-900">
          <div className="flex items-center gap-2">
            <UserCheck className="h-5 w-5 shrink-0 text-emerald-600" />
            <span>
              目前登入身分：<strong>{user.UserName}</strong>（{user.Email}｜
              {isAdmin ? '站務管理員' : '一般會員'}）
            </span>
          </div>
          <div className="flex flex-wrap gap-2">
            {isAdmin ? (
              <Link
                to="/admin"
                className="rounded-lg bg-hsr-orange px-3 py-1.5 text-xs font-semibold text-white hover:bg-hsr-orange-hover"
              >
                前往營運後台
              </Link>
            ) : (
              <Link
                to="/bookings"
                className="rounded-lg bg-hsr-orange px-3 py-1.5 text-xs font-semibold text-white hover:bg-hsr-orange-hover"
              >
                前往我的訂單
              </Link>
            )}
            <button
              type="button"
              onClick={logout}
              disabled={busy}
              className="cursor-pointer rounded-lg border border-emerald-300 bg-white px-3 py-1.5 text-xs font-medium text-emerald-800 hover:bg-emerald-50 disabled:opacity-50"
            >
              登出目前帳號
            </button>
          </div>
        </div>
      )}

      <div className="grid gap-6 lg:grid-cols-[1.15fr_0.85fr]">
        {/* 左側：登入／註冊頁籤卡片 */}
        <section className="rounded-2xl border border-gray-200 bg-white p-6 shadow-sm">
          <div
            role="tablist"
            aria-label="登入與註冊切換"
            className="grid grid-cols-2 rounded-xl bg-gray-100 p-1"
          >
            <button
              type="button"
              role="tab"
              aria-selected={tab === 'login'}
              disabled={busy}
              onClick={() => switchTab('login')}
              className={`inline-flex cursor-pointer items-center justify-center gap-1.5 rounded-lg py-2 text-sm font-semibold transition-colors ${
                tab === 'login'
                  ? 'bg-white text-hsr-orange shadow-xs'
                  : 'text-gray-600 hover:text-gray-900'
              }`}
            >
              <LogIn className="h-4 w-4" />
              會員登入
            </button>
            <button
              type="button"
              role="tab"
              aria-selected={tab === 'register'}
              disabled={busy}
              onClick={() => switchTab('register')}
              className={`inline-flex cursor-pointer items-center justify-center gap-1.5 rounded-lg py-2 text-sm font-semibold transition-colors ${
                tab === 'register'
                  ? 'bg-white text-hsr-orange shadow-xs'
                  : 'text-gray-600 hover:text-gray-900'
              }`}
            >
              <UserPlus className="h-4 w-4" />
              註冊新帳號
            </button>
          </div>

          {successBanner && (
            <div className="mt-4">
              <Alert kind="success">{successBanner}</Alert>
            </div>
          )}

          {tab === 'login' ? (
            <form onSubmit={handleLoginSubmit} className="mt-5 space-y-4" noValidate>
              <div>
                <label
                  htmlFor="login-email"
                  className="mb-1 block text-sm font-medium text-gray-700"
                >
                  電子信箱（Email）
                </label>
                <input
                  id="login-email"
                  type="email"
                  autoComplete="username"
                  maxLength={100}
                  value={loginEmail}
                  disabled={loginLoading}
                  onChange={(e) => setLoginEmail(e.target.value)}
                  placeholder="test@example.com"
                  className="w-full rounded-lg border border-gray-300 px-3.5 py-2 text-sm focus:border-hsr-orange focus:outline-none focus:ring-2 focus:ring-hsr-orange/30 disabled:bg-gray-100"
                />
              </div>

              <div>
                <label
                  htmlFor="login-password"
                  className="mb-1 block text-sm font-medium text-gray-700"
                >
                  密碼
                </label>
                <input
                  id="login-password"
                  type="password"
                  autoComplete="current-password"
                  maxLength={128}
                  value={loginPassword}
                  disabled={loginLoading}
                  onChange={(e) => setLoginPassword(e.target.value)}
                  placeholder="請輸入密碼"
                  className="w-full rounded-lg border border-gray-300 px-3.5 py-2 text-sm focus:border-hsr-orange focus:outline-none focus:ring-2 focus:ring-hsr-orange/30 disabled:bg-gray-100"
                />
              </div>

              {loginError && <Alert kind="error">{loginError}</Alert>}

              <button
                type="submit"
                disabled={loginLoading}
                className="inline-flex w-full cursor-pointer items-center justify-center gap-2 rounded-lg bg-hsr-orange px-4 py-2.5 text-sm font-semibold text-white transition-colors hover:bg-hsr-orange-hover disabled:cursor-not-allowed disabled:opacity-60"
              >
                {loginLoading ? (
                  <Loader2 className="h-4 w-4 animate-spin" />
                ) : (
                  <LogIn className="h-4 w-4" />
                )}
                {loginLoading ? '驗證登入中…' : '登入'}
              </button>
            </form>
          ) : (
            <form
              onSubmit={handleRegisterSubmit}
              className="mt-5 space-y-4"
              noValidate
            >
              <div>
                <label
                  htmlFor="reg-name"
                  className="mb-1 block text-sm font-medium text-gray-700"
                >
                  會員姓名（1–50 字元）
                </label>
                <input
                  id="reg-name"
                  type="text"
                  autoComplete="name"
                  maxLength={50}
                  value={regName}
                  disabled={regLoading}
                  onChange={(e) => setRegName(e.target.value)}
                  placeholder="例如：王小明"
                  className="w-full rounded-lg border border-gray-300 px-3.5 py-2 text-sm focus:border-hsr-orange focus:outline-none focus:ring-2 focus:ring-hsr-orange/30 disabled:bg-gray-100"
                />
              </div>

              <div>
                <label
                  htmlFor="reg-email"
                  className="mb-1 block text-sm font-medium text-gray-700"
                >
                  電子信箱（ASCII Email，上限 100 字元）
                </label>
                <input
                  id="reg-email"
                  type="email"
                  autoComplete="email"
                  maxLength={100}
                  value={regEmail}
                  disabled={regLoading}
                  onChange={(e) => setRegEmail(e.target.value)}
                  placeholder="newuser@example.com"
                  className="w-full rounded-lg border border-gray-300 px-3.5 py-2 text-sm focus:border-hsr-orange focus:outline-none focus:ring-2 focus:ring-hsr-orange/30 disabled:bg-gray-100"
                />
              </div>

              <div>
                <label
                  htmlFor="reg-password"
                  className="mb-1 block text-sm font-medium text-gray-700"
                >
                  設定密碼（8–128 字元）
                </label>
                <input
                  id="reg-password"
                  type="password"
                  autoComplete="new-password"
                  maxLength={128}
                  value={regPassword}
                  disabled={regLoading}
                  onChange={(e) => setRegPassword(e.target.value)}
                  placeholder="請輸入 8–128 字元密碼"
                  className="w-full rounded-lg border border-gray-300 px-3.5 py-2 text-sm focus:border-hsr-orange focus:outline-none focus:ring-2 focus:ring-hsr-orange/30 disabled:bg-gray-100"
                />
                <p className="mt-1 text-xs text-gray-500">
                  新註冊帳號角色固定為一般會員（User）；註冊完成後需再登入。
                </p>
              </div>

              {regError && <Alert kind="error">{regError}</Alert>}

              <button
                type="submit"
                disabled={regLoading}
                className="inline-flex w-full cursor-pointer items-center justify-center gap-2 rounded-lg bg-hsr-orange px-4 py-2.5 text-sm font-semibold text-white transition-colors hover:bg-hsr-orange-hover disabled:cursor-not-allowed disabled:opacity-60"
              >
                {regLoading ? (
                  <Loader2 className="h-4 w-4 animate-spin" />
                ) : (
                  <CheckCircle2 className="h-4 w-4" />
                )}
                {regLoading ? '送出註冊中…' : '建立帳號'}
              </button>
            </form>
          )}
        </section>

        {/* 右側：課堂測試帳號提示卡片 */}
        <aside className="flex flex-col justify-between rounded-2xl border border-gray-200 bg-white p-6 shadow-sm">
          <div>
            <div className="flex items-center gap-2 text-base font-bold text-gray-900">
              <ShieldCheck className="h-5 w-5 text-hsr-orange" />
              課堂測試帳號快速填入
            </div>
            <p className="mt-1.5 text-xs text-gray-600">
              供課堂驗收快速帶入表單欄位，點擊「一鍵填入」後請按左側「登入」由後端驗證取得 JWT（效期 24 小時）。
            </p>

            <ul className="mt-4 space-y-2.5">
              {DEMO_ACCOUNTS.map((acc) => {
                const isAdminAcc = acc.roleBadge === '管理員';
                return (
                  <li
                    key={acc.email}
                    className={`flex items-center justify-between gap-2 rounded-xl border p-3 ${
                      isAdminAcc
                        ? 'border-hsr-orange-border bg-hsr-orange-light/50'
                        : 'border-gray-200 bg-gray-50/70'
                    }`}
                  >
                    <div className="min-w-0">
                      <div className="flex items-center gap-1.5">
                        <span className="text-sm font-semibold text-gray-900">
                          {acc.label}
                        </span>
                        <span
                          className={`rounded-full px-2 py-0.5 text-[11px] font-semibold ${
                            isAdminAcc
                              ? 'bg-hsr-orange text-white'
                              : 'bg-gray-200 text-gray-700'
                          }`}
                        >
                          {acc.roleBadge}
                        </span>
                      </div>
                      <div className="mt-0.5 truncate text-xs font-mono text-gray-600">
                        {acc.email}
                      </div>
                      <div className="text-[11px] text-gray-500">
                        示範密碼：<code className="font-mono">{acc.demoPass}</code>
                      </div>
                    </div>

                    <button
                      type="button"
                      disabled={busy}
                      onClick={() => handleFillDemo(acc)}
                      className="shrink-0 cursor-pointer rounded-lg border border-gray-300 bg-white px-2.5 py-1.5 text-xs font-semibold text-gray-800 transition-colors hover:border-hsr-orange hover:bg-hsr-orange-light hover:text-hsr-orange disabled:cursor-not-allowed disabled:opacity-50"
                    >
                      一鍵填入
                    </button>
                  </li>
                );
              })}
            </ul>
          </div>

          <p className="mt-4 rounded-xl bg-gray-50 p-3 text-[11px] leading-relaxed text-gray-500">
            安全性說明：本系統不在前端比對密碼；所有密碼皆由後端以 PBKDF2-SHA256 加鹽雜湊驗證，前端僅將登入回傳的 Token 與角色暫存於 sessionStorage。
          </p>
        </aside>
      </div>
    </div>
  );
}
