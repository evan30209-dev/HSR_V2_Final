import type { AiChatRequest, AiChatResponse } from '../types';
import { apiRequest } from './client';

/**
 * API #13：POST /api/ai/chat（公開，回傳 ok/data 物件）
 * 明確設定 skipAuth: true，確保不傳送 Authorization token 至 AI 端點。
 */
export function chatWithAi(payload: AiChatRequest): Promise<AiChatResponse> {
  return apiRequest<AiChatResponse>('/api/ai/chat', {
    method: 'POST',
    body: JSON.stringify(payload),
    skipAuth: true,
  });
}
