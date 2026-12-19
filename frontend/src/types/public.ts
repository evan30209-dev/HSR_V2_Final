import type { ApiEnvelope, SeatClass, ServiceType } from './common';

/** API #1：GET /api/health（扁平 JSON） */
export interface HealthResponse {
  Status: string;
  Database: string;
  StationCount: number;
  TripCount: number;
  SeatCount: number;
  LLMEnabled: boolean;
  DailyLLMUsage: number;
  DailyLLMLimit: number;
}

/** API #2：GET /api/stations（ok/data 陣列） */
export interface Station {
  StationID: number;
  StationName: string;
}

export type StationsResponse = ApiEnvelope<Station[]>;

/** API #3：GET /api/dates（ok/data 陣列） */
export interface ServiceDateItem {
  /** YYYY-MM-DD（模擬日期 2026-12-01～2026-12-31） */
  ServiceDate: string;
}

export type DatesResponse = ApiEnvelope<ServiceDateItem[]>;

/** API #4：GET /api/trips 查詢參數（不限制 origin_id < destination_id） */
export interface TripsQuery {
  /** YYYY-MM-DD */
  date: string;
  origin_id: number;
  destination_id: number;
}

export interface Trip {
  TripID: number;
  /** 保留前導零字串，例如 "0105" */
  TrainNumber: string;
  /** YYYY-MM-DD */
  ServiceDate: string;
  ServiceType: ServiceType;
  /** 全班次停靠站數 */
  StopCount: number;
  /** HH:MM */
  DepartureTime: string;
  /** HH:MM */
  ArrivalTime: string;
  DurationMinutes: number;
  /** 兩位小數字串，例如 "700.00" */
  StandardPrice: string;
  /** 兩位小數字串，例如 "1250.00" */
  BusinessPrice: string;
  /** 該乘車區間所有車廂可用空位數 */
  AvailableSeats: number;
}

/** API #4 回傳（專屬清單鍵 Trips） */
export interface TripsResponse {
  Trips: Trip[];
}

/** API #5：GET /api/trips/{trip_id}/stops（扁平 JSON） */
export interface TripStop {
  StopOrder: number;
  StationID: number;
  StationName: string;
  /** HH:MM；首站為 null */
  ArrivalTime: string | null;
  /** HH:MM；末站為 null */
  DepartureTime: string | null;
}

export interface TripStopsResponse {
  TripID: number;
  /** 保留前導零字串 */
  TrainNumber: string;
  ServiceType: ServiceType;
  Stops: TripStop[];
}

/** API #6：GET /api/trips/{trip_id}/seats 查詢參數 */
export interface SeatsQuery {
  origin_id: number;
  destination_id: number;
}

export interface Seat {
  SeatID: number;
  CarNumber: number;
  SeatNumber: string;
  SeatClass: SeatClass;
  Available: boolean;
}

export interface SeatsData {
  TripID: number;
  OriginStationID: number;
  DestinationStationID: number;
  TotalAvailable: number;
  /** 兩位小數字串 */
  StandardPrice: string;
  /** 兩位小數字串 */
  BusinessPrice: string;
  Seats: Seat[];
}

/** API #6 回傳（ok/data 物件） */
export type SeatsResponse = ApiEnvelope<SeatsData>;
