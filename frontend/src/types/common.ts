/**
 * 舊版成功回應的外層包裝結構
 * 注意：僅適用於 7 支指定 API，嚴禁對所有 API 統一解包 .data。
 */
export interface ApiEnvelope<T> {
  ok: true;
  data: T;
}

/** 會員角色 */
export type UserRole = 'User' | 'Admin';

/** 訂單與車票狀態枚舉（送往後端必須維持英文原值） */
export type BookingStatus = 'Confirmed' | 'Completed' | 'Cancelled' | 'NoShow';
export type TicketStatus = BookingStatus;

/** 管理員可執行的終態轉換目標 */
export type TerminalBookingStatus = 'Completed' | 'Cancelled' | 'NoShow';

/** 車種（停靠模式） */
export type ServiceType = '直達' | '半直達' | '站站停';

/** 車廂等級 */
export type SeatClass = '標準車廂' | '商務車廂';

/** 規格書第 7 節定義之錯誤碼 */
export type ApiErrorCode =
  | 'BAD_REQUEST'
  | 'SQL_51001'
  | 'SQL_51002'
  | 'SQL_51003'
  | 'SQL_51005'
  | 'SQL_51006'
  | 'SQL_51007'
  | 'SQL_51008'
  | 'INVALID_STATUS_TRANSITION'
  | 'INVALID_LOGIN'
  | 'UNAUTHORIZED'
  | 'FORBIDDEN'
  | 'TRIP_NOT_FOUND'
  | 'ROUTE_NOT_FOUND'
  | 'EMAIL_EXISTS'
  | 'LLM_QUOTA_EXCEEDED'
  | 'LLM_QUOTA'
  | 'LLM_BUSY'
  | 'LLM_UPSTREAM'
  | 'LLM_BAD_RESPONSE'
  | 'LLM_DISABLED'
  | 'LLM_NOT_CONFIGURED'
  | 'LLM_CONFIG'
  | 'LLM_NETWORK'
  | 'DATABASE_BUSY'
  | 'DATABASE_UNAVAILABLE'
  | 'NO_RESULT'
  | 'DATABASE_ERROR'
  | 'INTERNAL_ERROR'
  | 'NETWORK_ERROR'
  | `HTTP_${number}`;

/** 共用呼叫層統一拋出的錯誤形狀（409 撞位可能附帶 ConflictSeatID） */
export interface ApiError {
  status: number;
  error: string;
  code: ApiErrorCode | string;
  ConflictSeatID?: number;
}
