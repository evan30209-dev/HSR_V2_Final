import type { Booking } from './booking';
import type {
  BookingStatus,
  ServiceType,
  TerminalBookingStatus,
} from './common';

export interface DashboardKPI {
  TotalBookings: number;
  ConfirmedBookings: number;
  CompletedBookings: number;
  CancelledBookings: number;
  NoShowBookings: number;
  /** 百分比數值（取消整單數 / 所有訂單數 × 100），非貨幣 */
  CancelRatePercent: number;
  /** Confirmed + Completed 車票金額，兩位小數字串 */
  TotalActiveRevenue: string;
  /** Confirmed + Completed 售出票數（不可直接稱為上座率） */
  TotalTicketsSold: number;
}

export interface PopularRoute {
  Origin: string;
  Destination: string;
  TicketCount: number;
  /** 兩位小數字串 */
  Revenue: string;
}

export interface ServiceTypeStat {
  ServiceType: ServiceType;
  TicketCount: number;
  /** 兩位小數字串 */
  Revenue: string;
}

export interface TopMember {
  UserID: number;
  UserName: string;
  Email: string;
  BookingCount: number;
  /** 兩位小數字串 */
  TotalSpent: string;
}

export type AuditEventType = 'Created' | 'StatusChanged';

export interface AuditLog {
  AuditID: number;
  BookingID: number;
  EventType: AuditEventType;
  /** Created 事件時為 null */
  OldStatus: BookingStatus | null;
  NewStatus: BookingStatus;
  /** YYYY-MM-DD HH:MM:SS */
  ChangedAt: string;
}

export interface AiSystemStatus {
  LLMEnabled: boolean;
  DailyLLMUsage: number;
  DailyLLMLimit: number;
}

/** API #14：GET /api/admin/dashboard（扁平 JSON） */
export interface AdminDashboardResponse {
  KPI: DashboardKPI;
  PopularRoutes: PopularRoute[];
  ServiceTypeStats: ServiceTypeStat[];
  TopMembers: TopMember[];
  RecentAuditLogs: AuditLog[];
  AIStatus: AiSystemStatus;
}

/** API #15：GET /api/admin/bookings 查詢參數（全選填） */
export interface AdminBookingsQuery {
  status?: BookingStatus;
  /** 1–10 位數字字串，保留前導零 */
  train_number?: string;
  /** YYYY-MM-DD */
  service_date?: string;
  /** 不分大小寫子字串搜尋，ASCII <= 100 */
  email?: string;
}

export interface AdminBooking extends Booking {
  UserID: number;
  UserName: string;
  Email: string;
  /** 等同 OriginalAmount（歷史原始票面總額） */
  TotalAmount: string;
  TripID: number | null;
  TrainNumber: string | null;
  ServiceDate: string | null;
  ServiceType: ServiceType | null;
  OriginStationID: number | null;
  OriginStation: string | null;
  DestinationStationID: number | null;
  DestinationStation: string | null;
  DepartureTime: string | null;
  ArrivalTime: string | null;
}

/** API #15 回傳（專屬清單鍵 Bookings） */
export interface AdminBookingsResponse {
  Bookings: AdminBooking[];
}

/** API #16：PATCH /api/admin/bookings/{booking_id}/status 請求 */
export interface UpdateBookingStatusRequest {
  status: TerminalBookingStatus;
}

/** API #16 回傳（扁平 JSON） */
export interface UpdateBookingStatusResponse {
  BookingID: number;
  OldStatus: BookingStatus;
  NewStatus: BookingStatus;
  Message: string;
}

/** API #17：PATCH /api/admin/ai-toggle 請求 */
export interface AiToggleRequest {
  enabled: boolean;
}

/** API #17 回傳（扁平 JSON） */
export interface AiToggleResponse {
  LLMEnabled: boolean;
  DailyLLMUsage: number;
  DailyLLMLimit: number;
  Message: string;
}
