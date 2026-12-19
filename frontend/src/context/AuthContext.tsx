import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useState,
  type ReactNode,
} from 'react';
import { useLocation, useNavigate } from 'react-router-dom';
import {
  clearAuthSession,
  getStoredToken,
  getStoredUser,
  registerUnauthorizedHandler,
  saveAuthSession,
} from '../api';
import type { AuthUser } from '../types';

interface AuthContextValue {
  token: string | null;
  user: AuthUser | null;
  isAuthenticated: boolean;
  isAdmin: boolean;
  /** 登入成功後寫入記憶體與 sessionStorage */
  setSession: (token: string, user: AuthUser) => void;
  /** 登出並清除 sessionStorage */
  logout: () => void;
}

const AuthContext = createContext<AuthContextValue | null>(null);

interface AuthProviderProps {
  children: ReactNode;
}

/**
 * 全站認證狀態提供者
 * - 後端無 /api/me 與 refresh token，憑證與使用者資料皆暫存於 sessionStorage。
 * - 註冊全域 401 UNAUTHORIZED 回呼：清除登入態並導回 /auth 提示重新登入。
 */
export function AuthProvider({ children }: AuthProviderProps) {
  const navigate = useNavigate();
  const location = useLocation();

  const [token, setToken] = useState<string | null>(() => getStoredToken());
  const [user, setUser] = useState<AuthUser | null>(() => {
    const storedToken = getStoredToken();
    const storedUser = getStoredUser();
    // 若兩者不一致則視為未登入並清理
    if (!storedToken || !storedUser) {
      clearAuthSession();
      return null;
    }
    return storedUser;
  });

  const setSession = useCallback((nextToken: string, nextUser: AuthUser) => {
    saveAuthSession(nextToken, nextUser);
    setToken(nextToken);
    setUser(nextUser);
  }, []);

  const logout = useCallback(() => {
    clearAuthSession();
    setToken(null);
    setUser(null);
  }, []);

  useEffect(() => {
    registerUnauthorizedHandler(() => {
      clearAuthSession();
      setToken(null);
      setUser(null);
      if (location.pathname !== '/auth') {
        navigate('/auth', {
          replace: true,
          state: { from: location.pathname + location.search, expired: true },
        });
      }
    });

    return () => {
      registerUnauthorizedHandler(null);
    };
  }, [location.pathname, location.search, navigate]);

  const value = useMemo<AuthContextValue>(
    () => ({
      token,
      user,
      isAuthenticated: Boolean(token && user),
      isAdmin: user?.Role === 'Admin',
      setSession,
      logout,
    }),
    [token, user, setSession, logout],
  );

  return <AuthContext.Provider value={value}>{children}</AuthContext.Provider>;
}

/** 取得目前認證狀態與操作方法 */
export function useAuth(): AuthContextValue {
  const context = useContext(AuthContext);
  if (!context) {
    throw new Error('useAuth 必須在 AuthProvider 內部使用');
  }
  return context;
}
