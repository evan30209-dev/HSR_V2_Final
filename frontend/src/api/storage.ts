import type { AuthUser } from '../types';

const TOKEN_KEY = 'hsr_v2_token';
const USER_KEY = 'hsr_v2_user';

/** 讀取暫存於 sessionStorage 的 JWT（不輸出至 console） */
export function getStoredToken(): string | null {
  try {
    return sessionStorage.getItem(TOKEN_KEY);
  } catch {
    return null;
  }
}

/** 讀取暫存於 sessionStorage 的使用者資訊 */
export function getStoredUser(): AuthUser | null {
  try {
    const raw = sessionStorage.getItem(USER_KEY);
    if (!raw) return null;
    const parsed: unknown = JSON.parse(raw);
    if (
      typeof parsed === 'object' &&
      parsed !== null &&
      typeof (parsed as AuthUser).UserID === 'number' &&
      typeof (parsed as AuthUser).UserName === 'string' &&
      typeof (parsed as AuthUser).Email === 'string' &&
      ((parsed as AuthUser).Role === 'User' || (parsed as AuthUser).Role === 'Admin')
    ) {
      return parsed as AuthUser;
    }
    return null;
  } catch {
    return null;
  }
}

/** 寫入登入憑證與使用者資訊至 sessionStorage */
export function saveAuthSession(token: string, user: AuthUser): void {
  try {
    sessionStorage.setItem(TOKEN_KEY, token);
    sessionStorage.setItem(USER_KEY, JSON.stringify(user));
  } catch {
    // 忽略隱私模式或儲存空間受限錯誤，狀態仍維持於 React 記憶體
  }
}

/** 清除 sessionStorage 中的登入狀態 */
export function clearAuthSession(): void {
  try {
    sessionStorage.removeItem(TOKEN_KEY);
    sessionStorage.removeItem(USER_KEY);
  } catch {
    // 忽略儲存區存取例外
  }
}
