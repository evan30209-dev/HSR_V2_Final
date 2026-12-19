import type { ApiError } from '../types';
import { getStoredToken } from './storage';

export interface ApiRequestOptions extends RequestInit {
  /** 手動指定 Bearer token；未指定時預設自 sessionStorage 讀取 */
  token?: string;
  /** 設為 true 時不附加 Authorization header（用於公開 API 與 AI 端點） */
  skipAuth?: boolean;
}

type UnauthorizedHandler = () => void;

let unauthorizedHandler: UnauthorizedHandler | null = null;

/** 註冊全域 401 UNAUTHORIZED 處理函式（由 AuthContext 掛載） */
export function registerUnauthorizedHandler(
  handler: UnauthorizedHandler | null,
): void {
  unauthorizedHandler = handler;
}

/** 判斷未知例外是否為本專案統一的 ApiError 形狀 */
export function isApiError(error: unknown): error is ApiError {
  return (
    typeof error === 'object' &&
    error !== null &&
    typeof (error as ApiError).status === 'number' &&
    typeof (error as ApiError).error === 'string' &&
    typeof (error as ApiError).code === 'string'
  );
}

/**
 * 共用 API 請求函式（依規格書第 8.2 節）
 * - 嚴格保留各 API 不同的成功回傳形狀，絕不統一解包 .data。
 * - 自動於有 body 時補上 Content-Type: application/json。
 * - 預設自動附加 Authorization: Bearer <token>（skipAuth 為 true 時略過）。
 * - 錯誤統一拋出 { status, error, code, ConflictSeatID? }。
 */
export async function apiRequest<T>(
  path: string,
  options: ApiRequestOptions = {},
): Promise<T> {
  const { token, skipAuth = false, headers: rawHeaders, ...fetchOptions } = options;
  const headers = new Headers(rawHeaders);

  if (fetchOptions.body != null && !headers.has('Content-Type')) {
    headers.set('Content-Type', 'application/json');
  }

  if (!skipAuth) {
    const resolvedToken = token ?? getStoredToken();
    if (resolvedToken) {
      headers.set('Authorization', `Bearer ${resolvedToken}`);
    }
  }

  let response: Response;
  try {
    response = await fetch(path, { ...fetchOptions, headers });
  } catch {
    const networkError: ApiError = {
      status: 0,
      error: '無法連線至伺服器，請確認後端服務是否已啟動',
      code: 'NETWORK_ERROR',
    };
    throw networkError;
  }

  let parsedBody: unknown = null;
  let hasValidJson = false;
  try {
    const text = await response.text();
    if (text.length > 0) {
      parsedBody = JSON.parse(text);
      hasValidJson = true;
    }
  } catch {
    hasValidJson = false;
  }

  if (!response.ok) {
    const bodyObj =
      typeof parsedBody === 'object' && parsedBody !== null
        ? (parsedBody as Record<string, unknown>)
        : {};

    const apiError: ApiError = {
      status: response.status,
      error:
        typeof bodyObj.error === 'string' && bodyObj.error.length > 0
          ? bodyObj.error
          : '伺服器回應異常，請稍後再試',
      code:
        typeof bodyObj.code === 'string' && bodyObj.code.length > 0
          ? bodyObj.code
          : `HTTP_${response.status}`,
    };

    if (typeof bodyObj.ConflictSeatID === 'number') {
      apiError.ConflictSeatID = bodyObj.ConflictSeatID;
    }

    // 僅針對 JWT 無效／過期／未登入觸發登出與導回 /auth，排除登入頁 401 INVALID_LOGIN
    if (
      apiError.status === 401 &&
      apiError.code === 'UNAUTHORIZED' &&
      unauthorizedHandler
    ) {
      unauthorizedHandler();
    }

    throw apiError;
  }

  if (!hasValidJson) {
    const formatError: ApiError = {
      status: response.status,
      error: '伺服器回應格式異常',
      code: `HTTP_${response.status}`,
    };
    throw formatError;
  }

  return parsedBody as T;
}
