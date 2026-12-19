import type {
  DatesResponse,
  HealthResponse,
  SeatsQuery,
  SeatsResponse,
  StationsResponse,
  TripsQuery,
  TripsResponse,
  TripStopsResponse,
} from '../types';
import { apiRequest } from './client';

/** API #1：GET /api/health（回傳扁平 JSON） */
export function getHealth(): Promise<HealthResponse> {
  return apiRequest<HealthResponse>('/api/health', { skipAuth: true });
}

/** API #2：GET /api/stations（回傳 ok/data 陣列） */
export function getStations(): Promise<StationsResponse> {
  return apiRequest<StationsResponse>('/api/stations', { skipAuth: true });
}

/** API #3：GET /api/dates（回傳 ok/data 陣列） */
export function getDates(): Promise<DatesResponse> {
  return apiRequest<DatesResponse>('/api/dates', { skipAuth: true });
}

/** API #4：GET /api/trips（回傳 { Trips: [...] }） */
export function getTrips(query: TripsQuery): Promise<TripsResponse> {
  const params = new URLSearchParams({
    date: query.date,
    origin_id: String(query.origin_id),
    destination_id: String(query.destination_id),
  });
  return apiRequest<TripsResponse>(`/api/trips?${params.toString()}`, {
    skipAuth: true,
  });
}

/** API #5：GET /api/trips/{trip_id}/stops（回傳扁平 JSON） */
export function getTripStops(tripId: number): Promise<TripStopsResponse> {
  return apiRequest<TripStopsResponse>(`/api/trips/${tripId}/stops`, {
    skipAuth: true,
  });
}

/** API #6：GET /api/trips/{trip_id}/seats（回傳 ok/data 物件） */
export function getTripSeats(
  tripId: number,
  query: SeatsQuery,
): Promise<SeatsResponse> {
  const params = new URLSearchParams({
    origin_id: String(query.origin_id),
    destination_id: String(query.destination_id),
  });
  return apiRequest<SeatsResponse>(
    `/api/trips/${tripId}/seats?${params.toString()}`,
    { skipAuth: true },
  );
}
