import type {
  BookingsResponse,
  CancelBookingResponse,
  CancelTicketResponse,
  CreateBookingRequest,
  CreateBookingResponse,
} from '../types';
import { apiRequest } from './client';

/** API #9：GET /api/bookings（Bearer，回傳 ok/data 陣列） */
export function getBookings(): Promise<BookingsResponse> {
  return apiRequest<BookingsResponse>('/api/bookings');
}

/** API #10：POST /api/bookings（Bearer，HTTP 201，回傳扁平 JSON，票券座號為 SeatLabel） */
export function createBooking(
  payload: CreateBookingRequest,
): Promise<CreateBookingResponse> {
  return apiRequest<CreateBookingResponse>('/api/bookings', {
    method: 'POST',
    body: JSON.stringify(payload),
  });
}

/** API #11：POST /api/bookings/{booking_id}/cancel（Bearer，回傳 ok/data 物件） */
export function cancelBooking(
  bookingId: number,
): Promise<CancelBookingResponse> {
  return apiRequest<CancelBookingResponse>(`/api/bookings/${bookingId}/cancel`, {
    method: 'POST',
    body: JSON.stringify({}),
  });
}

/** API #12：POST /api/tickets/{ticket_id}/cancel（Bearer，回傳扁平 JSON） */
export function cancelTicket(ticketId: number): Promise<CancelTicketResponse> {
  return apiRequest<CancelTicketResponse>(`/api/tickets/${ticketId}/cancel`, {
    method: 'POST',
    body: JSON.stringify({}),
  });
}
