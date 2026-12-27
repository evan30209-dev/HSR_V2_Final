import { isApiError } from '../api';

/**
 * 依 HTTP status + code 轉為友善提示（不比對中文錯誤字串）。
 * 不顯示 stack、SQL 內容、JWT 或金鑰。
 */
export function getErrorMessage(err: unknown): string {
  if (!isApiError(err)) return '發生未預期的錯誤，請稍後再試';

  switch (err.code) {
    case 'NETWORK_ERROR':
      return '無法連線至伺服器，請確認後端服務是否啟動';
    case 'BAD_REQUEST':
      return '請求內容或欄位格式有誤，請檢查輸入後再試';
    case 'INVALID_LOGIN':
      return '電子信箱或密碼錯誤，請重新確認';
    case 'EMAIL_EXISTS':
      return '此電子信箱已被註冊，請直接登入或改用其他信箱';
    case 'HTTP_413':
      return '送出內容超過長度上限，請精簡輸入後重試';
    case 'SQL_51001':
      return '座位或班次不合法，請重新選擇';
    case 'SQL_51002':
      return '起訖站未停靠或方向錯誤，請重新選擇起訖站';
    case 'SQL_51005':
      return '座位資料不合法（每筆訂單限 1–4 席）';
    case 'SQL_51006':
      return '班次不存在或尚未開放';
    case 'SQL_51007':
      // 優先顯示後端明確訊息（含車廂與座號），缺少時才用泛用文字
      return err.error || '座位已被預訂，整筆訂單未成立，請重新選位';
    case 'SQL_51008':
      return '找不到該訂單或車票（可能不屬於本人），已為您重新整理';
    case 'INVALID_STATUS_TRANSITION':
      return '此訂單或車票已是終態，無法再變更，已為您重新整理';
    case 'UNAUTHORIZED':
      return '登入憑證已失效或過期，請重新登入';
    case 'FORBIDDEN':
      return '權限不足（403），僅限站務管理員執行此操作';
    case 'TRIP_NOT_FOUND':
      return '班次不存在';
    case 'ROUTE_NOT_FOUND':
      return '此區間不合法或不可售';
    case 'LLM_QUOTA_EXCEEDED':
      return '本機今日 AI 助理外部呼叫額度已達上限，請改用一般班次查詢';
    case 'LLM_QUOTA':
      return 'Gemini 上游服務達額度或速率限制，請稍後手動重試或改用一般班次查詢';
    case 'LLM_BUSY':
      return 'AI 助理目前並行查詢已滿（上限 2 個），請稍候數秒再手動重試';
    case 'LLM_DISABLED':
      return '管理員目前已暫停 Gemini AI 助理服務，請改用一般班次查詢';
    case 'LLM_NOT_CONFIGURED':
    case 'LLM_CONFIG':
      return '後端尚未完成 Gemini 模型或金鑰設定，請先使用一般班次查詢';
    case 'LLM_NETWORK':
      return 'Gemini AI 網路連線或回應逾時，請稍後手動重試或改用一般班次查詢';
    case 'LLM_UPSTREAM':
    case 'LLM_BAD_RESPONSE':
      return 'AI 上游回應失敗或解析不完整，請稍後手動重試或先使用一般班次查詢';
    case 'SQL_51003':
    case 'DATABASE_BUSY':
      return '資料庫忙碌中，請先至「我的訂單」核對後再重試';
    case 'DATABASE_UNAVAILABLE':
      return '資料庫連線逾時，請先至「我的訂單」核對結果後再重試';
    default:
      break;
  }

  if (err.status >= 500) {
    return '伺服器發生錯誤，請稍後再試；若剛送出訂票或退票，請先至「我的訂單」核對結果';
  }
  return err.error || '操作失敗，請稍後再試';
}

/** 寫入類操作是否「結果不明」（逾時／網路／5xx），此時須先核對訂單，不可盲目重送 */
export function isWriteOutcomeUncertain(err: unknown): boolean {
  return isApiError(err) && (err.status === 0 || err.status >= 500);
}
