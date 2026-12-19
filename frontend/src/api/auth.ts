import type {
  LoginRequest,
  LoginResponse,
  RegisterRequest,
  RegisterResponse,
} from '../types';
import { apiRequest } from './client';

/** API #7：POST /api/register（HTTP 201，回傳 ok/data 物件） */
export function register(payload: RegisterRequest): Promise<RegisterResponse> {
  return apiRequest<RegisterResponse>('/api/register', {
    method: 'POST',
    body: JSON.stringify(payload),
    skipAuth: true,
  });
}

/** API #8：POST /api/login（回傳扁平 JSON：Token / ExpiresIn / User） */
export function login(payload: LoginRequest): Promise<LoginResponse> {
  return apiRequest<LoginResponse>('/api/login', {
    method: 'POST',
    body: JSON.stringify(payload),
    skipAuth: true,
  });
}
