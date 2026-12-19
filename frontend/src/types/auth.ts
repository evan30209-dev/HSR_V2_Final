import type { ApiEnvelope, UserRole } from './common';

/** API #7：POST /api/register 請求 */
export interface RegisterRequest {
  /** 1–50 字元 */
  name: string;
  /** ASCII email，上限 100 字元 */
  email: string;
  /** 8–128 UTF-16 字元 */
  password: string;
}

export interface RegisterData {
  UserID: number;
  UserName: string;
  Email: string;
}

/** API #7 回傳（HTTP 201，ok/data 物件） */
export type RegisterResponse = ApiEnvelope<RegisterData>;

/** API #8：POST /api/login 請求 */
export interface LoginRequest {
  email: string;
  password: string;
}

export interface AuthUser {
  UserID: number;
  UserName: string;
  Email: string;
  Role: UserRole;
}

/** API #8 回傳（扁平 JSON，取 Token / User，非 data.Token） */
export interface LoginResponse {
  Token: string;
  /** 秒數，固定 86400（24 小時） */
  ExpiresIn: number;
  User: AuthUser;
}
