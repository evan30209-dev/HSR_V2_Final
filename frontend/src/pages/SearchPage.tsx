import { useCallback, useEffect, useState, type FormEvent } from 'react';
import { Link } from 'react-router-dom';
import {
  ArrowRight,
  ArrowRightLeft,
  ChevronDown,
  ChevronUp,
  Clock,
  Loader2,
  MapPin,
  Search,
  TrainFront,
} from 'lucide-react';
import { getDates, getStations, getTripStops, getTrips } from '../api';
import { Alert } from '../components/ui/Alert';
import { getErrorMessage } from '../lib/errors';
import {
  formatDuration,
  formatMoney,
  serviceTypeBadgeClass,
} from '../lib/format';
import type { Station, Trip, TripStopsResponse } from '../types';

type StopsState =
  | { status: 'loading' }
  | { status: 'ok'; data: TripStopsResponse }
  | { status: 'error'; message: string };

interface SearchedQuery {
  date: string;
  originId: number;
  destinationId: number;
  originName: string;
  destinationName: string;
}

/** 班次查詢首頁 */
export function SearchPage() {
  const [stations, setStations] = useState<Station[]>([]);
  const [dates, setDates] = useState<string[]>([]);
  const [initLoading, setInitLoading] = useState(true);
  const [initError, setInitError] = useState<string | null>(null);

  const [date, setDate] = useState('');
  const [originId, setOriginId] = useState('');
  const [destinationId, setDestinationId] = useState('');

  const [searching, setSearching] = useState(false);
  const [searchError, setSearchError] = useState<string | null>(null);
  const [formError, setFormError] = useState<string | null>(null);
  const [trips, setTrips] = useState<Trip[] | null>(null);
  const [searched, setSearched] = useState<SearchedQuery | null>(null);

  const [expanded, setExpanded] = useState<Set<number>>(new Set());
  const [stopsMap, setStopsMap] = useState<Record<number, StopsState>>({});

  const loadInitial = useCallback(async () => {
    setInitLoading(true);
    setInitError(null);
    try {
      // stations / dates 皆為 ok/data 格式，各自取 .data
      const [stationsRes, datesRes] = await Promise.all([getStations(), getDates()]);
      const stationList = stationsRes.data;
      const dateList = datesRes.data.map((d) => d.ServiceDate);
      setStations(stationList);
      setDates(dateList);
      setDate((prev) => prev || dateList[0] || '');
      if (stationList.length >= 2) {
        setOriginId((prev) => prev || String(stationList[0].StationID));
        setDestinationId(
          (prev) => prev || String(stationList[stationList.length - 1].StationID),
        );
      }
    } catch (err) {
      setInitError(getErrorMessage(err));
    } finally {
      setInitLoading(false);
    }
  }, []);

  useEffect(() => {
    void loadInitial();
  }, [loadInitial]);

  const stationName = (id: number) =>
    stations.find((s) => s.StationID === id)?.StationName ?? String(id);

  const handleSwap = () => {
    setOriginId(destinationId);
    setDestinationId(originId);
  };

  const handleSearch = async (e: FormEvent) => {
    e.preventDefault();
    setFormError(null);

    const o = Number(originId);
    const d = Number(destinationId);
    if (!date || !Number.isInteger(o) || !Number.isInteger(d) || o <= 0 || d <= 0) {
      setFormError('請選擇乘車日期、起站與訖站');
      return;
    }
    // 僅限制起訖站不同，不限制 origin_id < destination_id（南北向由後端判斷）
    if (o === d) {
      setFormError('起站與訖站不可相同');
      return;
    }

    setSearching(true);
    setSearchError(null);
    try {
      const res = await getTrips({ date, origin_id: o, destination_id: d });
      setTrips(res.Trips);
      setSearched({
        date,
        originId: o,
        destinationId: d,
        originName: stationName(o),
        destinationName: stationName(d),
      });
      setExpanded(new Set());
      setStopsMap({});
    } catch (err) {
      setTrips(null);
      setSearchError(getErrorMessage(err));
    } finally {
      setSearching(false);
    }
  };

  const loadStops = async (tripId: number) => {
    setStopsMap((prev) => ({ ...prev, [tripId]: { status: 'loading' } }));
    try {
      const data = await getTripStops(tripId); // flat 物件
      setStopsMap((prev) => ({ ...prev, [tripId]: { status: 'ok', data } }));
    } catch (err) {
      setStopsMap((prev) => ({
        ...prev,
        [tripId]: { status: 'error', message: getErrorMessage(err) },
      }));
    }
  };

  const toggleStops = (tripId: number) => {
    const next = new Set(expanded);
    if (next.has(tripId)) {
      next.delete(tripId);
      setExpanded(next);
      return;
    }
    next.add(tripId);
    setExpanded(next);
    const cur = stopsMap[tripId];
    if (!cur || cur.status === 'error') void loadStops(tripId);
  };

  return (
    <div className="space-y-6">
      <section className="rounded-2xl bg-gradient-to-r from-hsr-iron via-hsr-iron-soft to-hsr-iron px-6 py-8 text-white shadow-sm sm:px-10">
        <div className="inline-flex items-center gap-2 rounded-full bg-hsr-orange/20 px-3 py-1 text-xs font-semibold text-orange-300">
          <TrainFront className="h-3.5 w-3.5" />
          南港 ⇄ 左營
        </div>
        <h1 className="mt-3 text-2xl font-bold tracking-tight sm:text-3xl">班次查詢</h1>
        <p className="mt-1 text-sm text-gray-300">
          選擇模擬乘車日與起訖站，查詢區間班次與空位。
        </p>

        {initError && (
          <div className="mt-4 text-gray-900">
            <Alert kind="error">
              <div className="flex flex-wrap items-center gap-3">
                <span>{initError}</span>
                <button
                  type="button"
                  onClick={() => void loadInitial()}
                  className="cursor-pointer rounded-lg border border-red-300 bg-white px-3 py-1 text-xs font-medium text-red-700 hover:bg-red-50"
                >
                  重新載入
                </button>
              </div>
            </Alert>
          </div>
        )}

        <form
          onSubmit={handleSearch}
          className="mt-5 grid gap-3 rounded-xl bg-white p-4 text-gray-900 shadow-sm sm:grid-cols-2 lg:grid-cols-[1fr_auto_1fr_1fr_auto] lg:items-end"
        >
          <label className="block">
            <span className="mb-1 block text-xs font-medium text-gray-600">起站</span>
            <select
              value={originId}
              onChange={(e) => setOriginId(e.target.value)}
              disabled={initLoading || searching}
              className="w-full rounded-lg border border-gray-300 bg-white px-3 py-2 text-sm focus:border-hsr-orange focus:outline-none focus:ring-2 focus:ring-hsr-orange/30 disabled:bg-gray-100"
            >
              {stations.map((s) => (
                <option key={s.StationID} value={s.StationID}>
                  {s.StationName}
                </option>
              ))}
            </select>
          </label>

          <button
            type="button"
            onClick={handleSwap}
            disabled={initLoading || searching}
            aria-label="互換起訖站"
            className="inline-flex h-10 w-10 cursor-pointer items-center justify-center self-end justify-self-center rounded-full border border-gray-300 text-hsr-orange hover:bg-hsr-orange-light disabled:cursor-not-allowed disabled:opacity-50"
          >
            <ArrowRightLeft className="h-4 w-4" />
          </button>

          <label className="block">
            <span className="mb-1 block text-xs font-medium text-gray-600">訖站</span>
            <select
              value={destinationId}
              onChange={(e) => setDestinationId(e.target.value)}
              disabled={initLoading || searching}
              className="w-full rounded-lg border border-gray-300 bg-white px-3 py-2 text-sm focus:border-hsr-orange focus:outline-none focus:ring-2 focus:ring-hsr-orange/30 disabled:bg-gray-100"
            >
              {stations.map((s) => (
                <option key={s.StationID} value={s.StationID}>
                  {s.StationName}
                </option>
              ))}
            </select>
          </label>

          <label className="block">
            <span className="mb-1 block text-xs font-medium text-gray-600">
              乘車日期（模擬日，共 {dates.length} 天）
            </span>
            <select
              value={date}
              onChange={(e) => setDate(e.target.value)}
              disabled={initLoading || searching}
              className="w-full rounded-lg border border-gray-300 bg-white px-3 py-2 text-sm focus:border-hsr-orange focus:outline-none focus:ring-2 focus:ring-hsr-orange/30 disabled:bg-gray-100"
            >
              {dates.map((d) => (
                <option key={d} value={d}>
                  {d}
                </option>
              ))}
            </select>
          </label>

          <button
            type="submit"
            disabled={initLoading || searching || stations.length === 0}
            className="inline-flex h-10 cursor-pointer items-center justify-center gap-1.5 rounded-lg bg-hsr-orange px-5 text-sm font-semibold text-white hover:bg-hsr-orange-hover disabled:cursor-not-allowed disabled:opacity-60 sm:col-span-2 lg:col-span-1"
          >
            {searching || initLoading ? (
              <Loader2 className="h-4 w-4 animate-spin" />
            ) : (
              <Search className="h-4 w-4" />
            )}
            {searching ? '查詢中…' : initLoading ? '載入中…' : '查詢班次'}
          </button>

          {formError && (
            <p className="text-sm text-red-600 sm:col-span-2 lg:col-span-5" role="alert">
              {formError}
            </p>
          )}
        </form>
      </section>

      {searchError && <Alert kind="error">{searchError}</Alert>}

      {searching && (
        <div className="flex items-center justify-center gap-2 py-10 text-sm text-gray-500">
          <Loader2 className="h-5 w-5 animate-spin text-hsr-orange" />
          正在查詢班次…
        </div>
      )}

      {!searching && trips && searched && (
        <section className="space-y-4">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <h2 className="flex items-center gap-2 text-lg font-bold text-gray-900">
              <MapPin className="h-5 w-5 text-hsr-orange" />
              {searched.originName}
              <ArrowRight className="h-4 w-4 text-gray-400" />
              {searched.destinationName}
              <span className="text-sm font-normal text-gray-500">
                {searched.date}
              </span>
            </h2>
            <span className="text-sm text-gray-500">共 {trips.length} 班</span>
          </div>

          {trips.length === 0 && (
            <Alert kind="info">此日期與區間沒有符合的班次，請更換日期或起訖站。</Alert>
          )}

          {trips.map((trip) => {
            const isOpen = expanded.has(trip.TripID);
            const stops = stopsMap[trip.TripID];
            const noSeats = trip.AvailableSeats <= 0;
            const seatsHref = `/seats?trip_id=${trip.TripID}&origin_id=${searched.originId}&destination_id=${searched.destinationId}&date=${searched.date}`;
            return (
              <article
                key={trip.TripID}
                className="overflow-hidden rounded-2xl border border-gray-200 bg-white shadow-sm"
              >
                <div className="grid gap-4 p-5 md:grid-cols-[auto_1fr_auto] md:items-center">
                  <div className="flex items-center gap-3 md:block md:w-28">
                    <div className="text-2xl font-bold tabular-nums text-hsr-iron">
                      {trip.TrainNumber}
                    </div>
                    <div className="flex items-center gap-2 md:mt-1">
                      <span
                        className={`rounded-full px-2.5 py-0.5 text-xs font-semibold ${serviceTypeBadgeClass(trip.ServiceType)}`}
                      >
                        {trip.ServiceType}
                      </span>
                    </div>
                    <div className="text-xs text-gray-500 md:mt-1">
                      停靠 {trip.StopCount} 站
                    </div>
                  </div>

                  <div className="flex items-center gap-4">
                    <div className="text-center">
                      <div className="text-2xl font-bold tabular-nums text-gray-900">
                        {trip.DepartureTime}
                      </div>
                      <div className="text-xs text-gray-500">{searched.originName}</div>
                    </div>
                    <div className="flex flex-1 flex-col items-center text-xs text-gray-500">
                      <Clock className="mb-0.5 h-3.5 w-3.5" />
                      {formatDuration(trip.DurationMinutes)}（{trip.DurationMinutes} 分）
                      <div className="mt-1 h-px w-full bg-gray-300" />
                    </div>
                    <div className="text-center">
                      <div className="text-2xl font-bold tabular-nums text-gray-900">
                        {trip.ArrivalTime}
                      </div>
                      <div className="text-xs text-gray-500">
                        {searched.destinationName}
                      </div>
                    </div>
                  </div>

                  <div className="grid grid-cols-2 gap-3 text-sm md:w-64">
                    <div className="rounded-lg bg-gray-50 p-2 text-center">
                      <div className="text-xs text-gray-500">標準車廂</div>
                      <div className="font-bold text-gray-900">
                        {formatMoney(trip.StandardPrice)}
                      </div>
                    </div>
                    <div className="rounded-lg bg-hsr-orange-light p-2 text-center">
                      <div className="text-xs text-gray-500">商務車廂</div>
                      <div className="font-bold text-hsr-orange">
                        {formatMoney(trip.BusinessPrice)}
                      </div>
                    </div>
                    <div className="col-span-2 flex items-center justify-between">
                      <span
                        className={`text-xs font-medium ${noSeats ? 'text-red-600' : 'text-gray-600'}`}
                      >
                        區間空位 {trip.AvailableSeats}
                      </span>
                      <div className="flex gap-2">
                        <button
                          type="button"
                          onClick={() => toggleStops(trip.TripID)}
                          aria-expanded={isOpen}
                          className="inline-flex cursor-pointer items-center gap-1 rounded-lg border border-gray-300 px-2.5 py-1.5 text-xs font-medium text-gray-700 hover:bg-gray-50"
                        >
                          {isOpen ? (
                            <ChevronUp className="h-3.5 w-3.5" />
                          ) : (
                            <ChevronDown className="h-3.5 w-3.5" />
                          )}
                          查看沿途停靠站
                        </button>
                        <Link
                          to={seatsHref}
                          className="inline-flex items-center rounded-lg bg-hsr-orange px-3 py-1.5 text-xs font-semibold text-white hover:bg-hsr-orange-hover"
                        >
                          選位
                        </Link>
                      </div>
                    </div>
                  </div>
                </div>

                {isOpen && (
                  <div className="border-t border-gray-200 bg-gray-50 px-5 py-4">
                    {(!stops || stops.status === 'loading') && (
                      <div className="flex items-center gap-2 text-sm text-gray-500">
                        <Loader2 className="h-4 w-4 animate-spin text-hsr-orange" />
                        載入停靠站…
                      </div>
                    )}
                    {stops?.status === 'error' && (
                      <Alert kind="error">
                        <div className="flex flex-wrap items-center gap-3">
                          <span>{stops.message}</span>
                          <button
                            type="button"
                            onClick={() => void loadStops(trip.TripID)}
                            className="cursor-pointer rounded-lg border border-red-300 bg-white px-3 py-1 text-xs font-medium text-red-700 hover:bg-red-50"
                          >
                            重試
                          </button>
                        </div>
                      </Alert>
                    )}
                    {stops?.status === 'ok' && (
                      <StopsTimeline
                        data={stops.data}
                        originId={searched.originId}
                        destinationId={searched.destinationId}
                      />
                    )}
                  </div>
                )}
              </article>
            );
          })}
        </section>
      )}
    </div>
  );
}

interface StopsTimelineProps {
  data: TripStopsResponse;
  originId: number;
  destinationId: number;
}

/** 沿途停靠站時間軸：高亮起迄站與乘車區間；首站無到站、末站無離站 */
function StopsTimeline({ data, originId, destinationId }: StopsTimelineProps) {
  const oIdx = data.Stops.findIndex((s) => s.StationID === originId);
  const dIdx = data.Stops.findIndex((s) => s.StationID === destinationId);
  const lo = oIdx >= 0 && dIdx >= 0 ? Math.min(oIdx, dIdx) : -1;
  const hi = oIdx >= 0 && dIdx >= 0 ? Math.max(oIdx, dIdx) : -1;

  return (
    <div>
      <div className="mb-3 text-sm font-semibold text-gray-800">
        車次 {data.TrainNumber}｜{data.ServiceType}｜共 {data.Stops.length} 站
      </div>
      <ol className="space-y-0">
        {data.Stops.map((stop, i) => {
          const isOrigin = stop.StationID === originId;
          const isDest = stop.StationID === destinationId;
          const inRange = lo >= 0 && i >= lo && i <= hi;
          const highlight = isOrigin || isDest;
          return (
            <li key={stop.StopOrder} className="flex gap-3">
              <div className="flex w-4 flex-col items-center">
                <div
                  className={`mt-1.5 h-3 w-3 shrink-0 rounded-full border-2 ${
                    highlight
                      ? 'border-hsr-orange bg-hsr-orange'
                      : inRange
                        ? 'border-hsr-orange bg-white'
                        : 'border-gray-400 bg-white'
                  }`}
                />
                {i < data.Stops.length - 1 && (
                  <div
                    className={`w-0.5 flex-1 ${inRange && i < hi ? 'bg-hsr-orange' : 'bg-gray-300'}`}
                  />
                )}
              </div>
              <div
                className={`mb-1 flex flex-1 flex-wrap items-center justify-between gap-2 rounded-lg px-3 py-1.5 text-sm ${
                  highlight ? 'bg-hsr-orange-light ring-1 ring-hsr-orange-border' : ''
                }`}
              >
                <div className="flex items-center gap-2">
                  <span className="text-xs text-gray-400">{stop.StopOrder}</span>
                  <span className={highlight ? 'font-bold text-hsr-orange' : 'font-medium text-gray-800'}>
                    {stop.StationName}
                  </span>
                  {isOrigin && (
                    <span className="rounded bg-hsr-orange px-1.5 py-0.5 text-[10px] font-semibold text-white">
                      上車
                    </span>
                  )}
                  {isDest && (
                    <span className="rounded bg-hsr-iron px-1.5 py-0.5 text-[10px] font-semibold text-white">
                      下車
                    </span>
                  )}
                </div>
                <div className="flex gap-4 text-xs tabular-nums text-gray-600">
                  <span>到站 {stop.ArrivalTime ?? '—（起點站）'}</span>
                  <span>離站 {stop.DepartureTime ?? '—（終點站）'}</span>
                </div>
              </div>
            </li>
          );
        })}
      </ol>
    </div>
  );
}
