import type {
  AdminBookingsQuery,
  AdminBookingsResponse,
  AdminDashboardResponse,
  AiToggleRequest,
  AiToggleResponse,
  UpdateBookingStatusRequest,
  UpdateBookingStatusResponse,
} from '../types';
import { apiRequest } from './client';

/** API #14：GET /api/admin/dashboard（Admin Bearer，回傳扁平 JSON） */
export function getAdminDashboard(): Promise<AdminDashboardResponse> {
  return apiRequest<AdminDashboardResponse>('/api/admin/dashboard');
}

/** API #15：GET /api/admin/bookings（Admin Bearer，回傳 { Bookings: [...] }） */
export function getAdminBookings(
  query: AdminBookingsQuery = {},
): Promise<AdminBookingsResponse> {
  const params = new URLSearchParams();
  if (query.status) params.set('status', query.status);
  if (query.train_number) params.set('train_number', query.train_number);
  if (query.service_date) params.set('service_date', query.service_date);
  if (query.email) params.set('email', query.email);

  const qs = params.toString();
  const path = qs ? `/api/admin/bookings?${qs}` : '/api/admin/bookings';
  return apiRequest<AdminBookingsResponse>(path);
}

/** API #16：PATCH /api/admin/bookings/{booking_id}/status（Admin Bearer，回傳扁平 JSON） */
export function updateAdminBookingStatus(
  bookingId: number,
  payload: UpdateBookingStatusRequest,
): Promise<UpdateBookingStatusResponse> {
  return apiRequest<UpdateBookingStatusResponse>(
    `/api/admin/bookings/${bookingId}/status`,
    {
      method: 'PATCH',
      body: JSON.stringify(payload),
    },
  );
}

/** API #17：PATCH /api/admin/ai-toggle（Admin Bearer，回傳扁平 JSON） */
export function toggleAdminAi(
  payload: AiToggleRequest,
): Promise<AiToggleResponse> {
  return apiRequest<AiToggleResponse>('/api/admin/ai-toggle', {
    method: 'PATCH',
    body: JSON.stringify(payload),
  });
}
