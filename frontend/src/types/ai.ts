import type { ApiEnvelope, ServiceType } from './common';

/** API #13：POST /api/ai/chat 請求（公開，不附帶 token） */
export interface AiChatRequest {
  /** 1–300 UTF-16 字元，單次查詢無多輪記憶 */
  message: string;
}

export type AiStatus =
  | 'recommended'
  | 'no_service'
  | 'clarify'
  | 'help'
  | 'unsupported';

export type AiIntent =
  | 'fastest'
  | 'earliest'
  | 'latest'
  | 'cheapest'
  | 'most_seats';

export interface AiTripCandidate {
  TripID: number;
  /** 保留前導零字串 */
  TrainNumber: string;
  /** YYYY-MM-DD */
  ServiceDate: string;
  OriginStationID: number;
  DestinationStationID: number;
  OriginStation: string;
  DestinationStation: string;
  /** ISO 8601 本地模擬時間（無時區尾碼） */
  DepartureTime: string;
  /** ISO 8601 本地模擬時間（無時區尾碼） */
  ArrivalTime: string;
  TravelMinutes: number;
  DurationMinutes: number;
  ServiceType: ServiceType;
  StopCount: number;
  /** 兩位小數字串 */
  StandardPrice: string;
  /** 兩位小數字串 */
  BusinessPrice: string;
  /** 所有車廂可用空位數 */
  AvailableSeats: number;
  /** 標準車廂可用空位數（不含第 6 車） */
  AvailableStandardSeats: number;
}

export interface AiChatData {
  Model: string;
  Source: string;
  Status: AiStatus;
  Intent: AiIntent | null;
  Preference: string | null;
  OriginStation: string | null;
  DestinationStation: string | null;
  ServiceDate: string | null;
  AvailableDates: string[];
  Recommendation: AiTripCandidate | null;
  Candidates: AiTripCandidate[];
  /** 必須以純文字渲染，嚴禁使用 dangerouslySetInnerHTML */
  Reply: string;
  /** 必須以純文字渲染，嚴禁使用 dangerouslySetInnerHTML */
  Notice: string;
}

/** API #13 回傳（ok/data 物件） */
export type AiChatResponse = ApiEnvelope<AiChatData>;
