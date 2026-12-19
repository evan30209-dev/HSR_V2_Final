import type {
  ApiEnvelope,
  BookingStatus,
  SeatClass,
  ServiceType,
  TicketStatus,
} from './common';

/** 訂單詳情中的單張車票（同時包含 SeatNumber 與 SeatLabel） */
export interface BookingTicket {
  BookingID: number;
  TicketID: number;
  PassengerName: string;
  TripID: number;
  /** 保留前導零字串 */
  TrainNumber: string;
  /** YYYY-MM-DD */
  ServiceDate: string;
  ServiceType: ServiceType;
  OriginStationID: number;
  OriginStation: string;
  DestinationStationID: number;
  DestinationStation: string;
  /** ISO 8601 本地模擬時間（無時區尾碼，可能含小數秒） */
  DepartureTime: string;
  /** ISO 8601 本地模擬時間（無時區尾碼，可能含小數秒） */
  ArrivalTime: string;
  SeatID: number;
  CarNumber: number;
  SeatNumber: string;
  SeatLabel: string;
  SeatClass: SeatClass;
  /** 兩位小數字串 */
  Price: string;
  TicketStatus: TicketStatus;
  Status: TicketStatus;
}

/** API #9：GET /api/bookings 單筆訂單 */
export interface Booking {
  BookingID: number;
  /** ISO 8601 本地模擬時間（無時區尾碼） */
  BookingDate: string;
  BookingStatus: BookingStatus;
  Status: BookingStatus;
  TotalTickets: number;
  ActiveTickets: number;
  CompletedTickets: number;
  CancelledTickets: number;
  NoShowTickets: number;
  /** 所有原始票面總額（含歷史退票），兩位小數字串 */
  OriginalAmount: string;
  /** 仍 Confirmed 之票面總額，兩位小數字串 */
  ConfirmedTicketAmount: string;
  /** Confirmed + Completed 之有效模擬營收，兩位小數字串 */
  EffectiveAmount: string;
  Tickets: BookingTicket[];
}

/** API #9 回傳（ok/data 陣列） */
export type BookingsResponse = ApiEnvelope<Booking[]>;

/** API #10：POST /api/bookings 單席輸入（嚴禁傳送 price） */
export interface CreateBookingSeatInput {
  /** 必須為 JSON 整數 */
  seat_id: number;
  /** 1–50 字元 */
  passenger_name: string;
}

/** API #10：POST /api/bookings 請求（嚴禁傳送 price 與 user_id） */
export interface CreateBookingRequest {
  /** 必須為 JSON 整數 */
  trip_id: number;
  /** 必須為 JSON 整數 */
  origin_station_id: number;
  /** 必須為 JSON 整數 */
  destination_station_id: number;
  /** 1–4 席不重複座位 */
  seats: CreateBookingSeatInput[];
}

/** API #10 建單回傳票券（注意：座號欄位為 SeatLabel，沒有 SeatNumber） */
export interface CreatedTicket {
  TicketID: number;
  SeatID: number;
  CarNumber: number;
  SeatLabel: string;
  PassengerName: string;
  /** 兩位小數字串 */
  Price: string;
  Status: TicketStatus;
}

/** API #10 回傳（HTTP 201，扁平 JSON） */
export interface CreateBookingResponse {
  BookingID: number;
  Status: BookingStatus;
  /** 兩位小數字串 */
  TotalAmount: string;
  TicketCount: number;
  Tickets: CreatedTicket[];
}

/** API #11：POST /api/bookings/{booking_id}/cancel（ok/data 物件） */
export interface CancelBookingData {
  BookingID: number;
  BookingStatus: BookingStatus;
  /** 本次更新為 Cancelled 的票數 */
  CancelledTickets: number;
  Result: string;
}

export type CancelBookingResponse = ApiEnvelope<CancelBookingData>;

/** API #12：POST /api/tickets/{ticket_id}/cancel（扁平 JSON） */
export interface CancelTicketResponse {
  TicketID: number;
  TicketStatus: TicketStatus;
  BookingID: number;
  BookingStatus: BookingStatus;
  RemainingActiveTickets: number;
  /** 兩位小數字串 */
  ConfirmedTicketAmount: string;
}
