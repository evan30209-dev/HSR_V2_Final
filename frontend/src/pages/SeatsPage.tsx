import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { Link, useLocation, useNavigate, useSearchParams } from 'react-router-dom';
import { ArrowRight, Loader2, RefreshCw, Ticket, Trash2, X } from 'lucide-react';
import { createBooking, getTripSeats, getTripStops, isApiError } from '../api';
import { Alert } from '../components/ui/Alert';
import { useAuth } from '../context/AuthContext';
import { getErrorMessage, isWriteOutcomeUncertain } from '../lib/errors';
import {
  formatCents,
  formatMoney,
  moneyToCents,
  parsePositiveInt,
  serviceTypeBadgeClass,
  statusLabel,
} from '../lib/format';
import type { CreateBookingResponse, Seat, SeatsData } from '../types';

const MAX_SEATS = 4;
const DRAFT_KEY = 'hsr_v2_seat_draft';

interface SelectedSeat {
  seatId: number;
  name: string;
}

/** 未登入導向 /auth 前暫存的選位草稿（僅座位 ID 與乘客姓名，不含 token） */
interface SeatDraft {
  tripId: number;
  originId: number;
  destinationId: number;
  seats: SelectedSeat[];
}

function readDraft(): SeatDraft | null {
  try {
    const raw = sessionStorage.getItem(DRAFT_KEY);
    return raw ? (JSON.parse(raw) as SeatDraft) : null;
  } catch {
    return null;
  }
}
function writeDraft(draft: SeatDraft) {
  try {
    sessionStorage.setItem(DRAFT_KEY, JSON.stringify(draft));
  } catch {
    /* 忽略儲存失敗 */
  }
}
function clearDraft() {
  try {
    sessionStorage.removeItem(DRAFT_KEY);
  } catch {
    /* 忽略 */
  }
}

/** 依車廂等級決定欄位配置（依 API 回傳動態判斷，第 6 車為商務 2+2 無 B 座） */
function isBusinessCar(seats: Seat[], carNumber: number): boolean {
  if (seats.some((s) => s.SeatClass === '商務車廂')) return true;
  return carNumber === 6 && seats.every((s) => s.SeatNumber.toUpperCase().indexOf('B') < 0);
}

interface CarLayout {
  rows: number[];
  grid: Map<string, Seat>;
  left: string[];
  right: string[];
}

/** 將單一車廂座位轉為 排×欄 格狀；SeatNumber 無法解析時依 SeatID 順序補位 */
function buildCarLayout(seats: Seat[], business: boolean): CarLayout {
  const left = business ? ['A', 'C'] : ['A', 'B', 'C'];
  const right = ['D', 'E'];
  const cols = [...left, ...right];

  const parsed = seats.map((s) => {
    const m = /^(\d+)([A-Za-z])$/.exec(s.SeatNumber);
    return m ? { seat: s, row: Number(m[1]), col: m[2].toUpperCase() } : null;
  });
  const keys = new Set<string>();
  let valid = parsed.every((p) => {
    if (!p || !cols.includes(p.col) || p.row < 1) return false;
    const k = `${p.row}${p.col}`;
    if (keys.has(k)) return false;
    keys.add(k);
    return true;
  });

  const grid = new Map<string, Seat>();
  let maxRow = 0;
  if (valid) {
    for (const p of parsed) {
      if (!p) continue;
      grid.set(`${p.row}${p.col}`, p.seat);
      maxRow = Math.max(maxRow, p.row);
    }
    if (maxRow > 20) valid = false;
  }
  if (!valid) {
    grid.clear();
    const sorted = [...seats].sort((a, b) => a.SeatID - b.SeatID);
    sorted.forEach((s, i) => {
      const row = Math.floor(i / cols.length) + 1;
      grid.set(`${row}${cols[i % cols.length]}`, s);
      maxRow = row;
    });
  }
  return {
    rows: Array.from({ length: Math.max(maxRow, 1) }, (_, i) => i + 1),
    grid,
    left,
    right,
  };
}

/** 依車廂編號、排數（數值）與座位字母排序，供多座位衝突提示使用 */
function compareSeatOrder(a: Seat, b: Seat): number {
  if (a.CarNumber !== b.CarNumber) return a.CarNumber - b.CarNumber;
  const ma = /^(\d+)([A-Za-z]+)$/.exec(a.SeatNumber);
  const mb = /^(\d+)([A-Za-z]+)$/.exec(b.SeatNumber);
  if (ma && mb) {
    const rowDiff = Number(ma[1]) - Number(mb[1]);
    if (rowDiff !== 0) return rowDiff;
    return ma[2].localeCompare(mb[2]);
  }
  return a.SeatNumber.localeCompare(b.SeatNumber);
}

/** 選位與多座位原子訂票頁 */
export function SeatsPage() {
  const [searchParams] = useSearchParams();
  const navigate = useNavigate();
  const location = useLocation();
  const { isAuthenticated } = useAuth();

  const tripId = parsePositiveInt(searchParams.get('trip_id'));
  const originId = parsePositiveInt(searchParams.get('origin_id'));
  const destinationId = parsePositiveInt(searchParams.get('destination_id'));
  const dateParam = searchParams.get('date');
  const paramsValid = tripId !== null && originId !== null && destinationId !== null;

  const [seatsData, setSeatsData] = useState<SeatsData | null>(null);
  const [loading, setLoading] = useState(false);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [tripInfo, setTripInfo] = useState<{ train: string; type: string } | null>(null);

  const [selected, setSelected] = useState<SelectedSeat[]>([]);
  const [activeCar, setActiveCar] = useState<number>(1);
  const [conflictSeatIds, setConflictSeatIds] = useState<number[]>([]);

  const [submitting, setSubmitting] = useState(false);
  const [submitError, setSubmitError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [nameErrors, setNameErrors] = useState<Record<number, string>>({});
  const [result, setResult] = useState<CreateBookingResponse | null>(null);

  const draftRestored = useRef(false);
  // 以 ref 追蹤最新選位，讓 removed 計算與草稿還原都在 setState updater 之外同步完成
  const selectedRef = useRef<SelectedSeat[]>([]);

  /** 同步更新 ref 與 state（updater 皆為純值，不含副作用） */
  const updateSelected = useCallback((next: SelectedSeat[]) => {
    selectedRef.current = next;
    setSelected(next);
  }, []);

  /** 載入座位圖，並剔除已不可用的已選座位；回傳被剔除的 SeatID 與最新座位清單 */
  const loadSeats = useCallback(
    async (opts?: { restoreDraft?: boolean }): Promise<{ removed: number[]; seats: Seat[] }> => {
      if (tripId === null || originId === null || destinationId === null) {
        return { removed: [], seats: [] };
      }
      setLoading(true);
      setLoadError(null);
      try {
        const res = await getTripSeats(tripId, {
          origin_id: originId,
          destination_id: destinationId,
        });
        const data = res.data; // ok/data 物件
        setSeatsData(data);
        const availableIds = new Set(data.Seats.filter((s) => s.Available).map((s) => s.SeatID));

        let base = selectedRef.current;
        if (opts?.restoreDraft && !draftRestored.current) {
          draftRestored.current = true;
          const draft = readDraft();
          if (
            draft &&
            draft.tripId === tripId &&
            draft.originId === originId &&
            draft.destinationId === destinationId
          ) {
            base = draft.seats.slice(0, MAX_SEATS);
          }
          clearDraft();
        }
        const removed = base.filter((s) => !availableIds.has(s.seatId)).map((s) => s.seatId);
        updateSelected(base.filter((s) => availableIds.has(s.seatId)));
        return { removed, seats: data.Seats };
      } catch (err) {
        setLoadError(getErrorMessage(err));
        return { removed: [], seats: [] };
      } finally {
        setLoading(false);
      }
    },
    [tripId, originId, destinationId, updateSelected],
  );

  useEffect(() => {
    if (!paramsValid) return;
    setConflictSeatIds([]);
    setSubmitError(null);
    setNotice(null);
    void loadSeats({ restoreDraft: true });
    // 取得車次號碼與車種作為標頭資訊（失敗不影響選位）
    getTripStops(tripId)
      .then((s) => setTripInfo({ train: s.TrainNumber, type: s.ServiceType }))
      .catch(() => setTripInfo(null));
  }, [paramsValid, tripId, loadSeats]);

  const cars = useMemo(() => {
    if (!seatsData) return [];
    return [...new Set(seatsData.Seats.map((s) => s.CarNumber))].sort((a, b) => a - b);
  }, [seatsData]);

  useEffect(() => {
    if (cars.length > 0 && !cars.includes(activeCar)) setActiveCar(cars[0]);
  }, [cars, activeCar]);

  const seatById = useMemo(() => {
    const m = new Map<number, Seat>();
    seatsData?.Seats.forEach((s) => m.set(s.SeatID, s));
    return m;
  }, [seatsData]);

  const selectedIds = useMemo(() => new Set(selected.map((s) => s.seatId)), [selected]);
  const conflictSeatIdSet = useMemo(() => new Set(conflictSeatIds), [conflictSeatIds]);

  const priceOf = (seat: Seat): number =>
    seatsData
      ? moneyToCents(seat.SeatClass === '商務車廂' ? seatsData.BusinessPrice : seatsData.StandardPrice)
      : 0;

  const totalCents = selected.reduce((sum, s) => {
    const seat = seatById.get(s.seatId);
    return seat ? sum + priceOf(seat) : sum;
  }, 0);

  const toggleSeat = (seat: Seat) => {
    if (submitting || !seat.Available) return;
    setSubmitError(null);
    setNotice(null);
    setConflictSeatIds((prev) => prev.filter((id) => id !== seat.SeatID));
    const prev = selectedRef.current;
    if (prev.some((s) => s.seatId === seat.SeatID)) {
      updateSelected(prev.filter((s) => s.seatId !== seat.SeatID));
      return;
    }
    if (prev.length >= MAX_SEATS) {
      setSubmitError(`單筆訂單最多可選 ${MAX_SEATS} 席`);
      return;
    }
    updateSelected([...prev, { seatId: seat.SeatID, name: '' }]);
  };

  const setName = (seatId: number, name: string) => {
    updateSelected(selectedRef.current.map((s) => (s.seatId === seatId ? { ...s, name } : s)));
    setNameErrors((prev) => {
      if (!prev[seatId]) return prev;
      const next = { ...prev };
      delete next[seatId];
      return next;
    });
  };

  const handleSubmit = async () => {
    if (!paramsValid || submitting) return;
    setSubmitError(null);
    setNotice(null);

    if (selected.length < 1 || selected.length > MAX_SEATS) {
      setSubmitError(`請選擇 1–${MAX_SEATS} 個座位`);
      return;
    }
    const errs: Record<number, string> = {};
    selected.forEach((s) => {
      const n = s.name.trim();
      if (n.length < 1 || n.length > 50) errs[s.seatId] = '乘客姓名需為 1–50 字元';
    });
    setNameErrors(errs);
    if (Object.keys(errs).length > 0) return;

    // 未登入：暫存選位草稿並導向 /auth，登入後可回到本頁（from）
    if (!isAuthenticated) {
      writeDraft({ tripId, originId, destinationId, seats: selected });
      navigate('/auth', { state: { from: location.pathname + location.search } });
      return;
    }

    setSubmitting(true);
    try {
      // 嚴禁傳送 price 與 user_id；ID 皆為來自 URL／API 的整數
      const res = await createBooking({
        trip_id: tripId,
        origin_station_id: originId,
        destination_station_id: destinationId,
        seats: selected.map((s) => ({ seat_id: s.seatId, passenger_name: s.name.trim() })),
      });
      setResult(res); // 201 flat 物件
      updateSelected([]);
      setConflictSeatIds([]);
      void loadSeats();
    } catch (err) {
      if (isApiError(err) && err.status === 409 && err.code === 'SQL_51007') {
        const backendConflict = typeof err.ConflictSeatID === 'number' ? [err.ConflictSeatID] : [];
        const { removed, seats } = await loadSeats(); // 重抓座位圖，剔除所有已不可用的選擇
        if (backendConflict.length > 0) {
          updateSelected(selectedRef.current.filter((s) => !backendConflict.includes(s.seatId)));
        }

        // 合併後端回傳的 ConflictSeatID 與本次重抓後消失的席次，全數標示紅框衝突
        const mergedConflictIds = [...new Set([...backendConflict, ...removed])];
        setConflictSeatIds(mergedConflictIds);

        const seatLookup = new Map<number, Seat>();
        (seats.length > 0 ? seats : (seatsData?.Seats ?? [])).forEach((s) =>
          seatLookup.set(s.SeatID, s),
        );
        const conflictSeats = mergedConflictIds
          .map((id) => seatLookup.get(id))
          .filter((s): s is Seat => s !== undefined)
          .sort(compareSeatOrder);

        // 單席衝突維持後端精準訊息；多席衝突列出所有衝突車廂與座號
        if (mergedConflictIds.length > 1 && conflictSeats.length > 1) {
          const seatLabels = conflictSeats
            .map((s) => `${s.CarNumber} 車 ${s.SeatNumber}`)
            .join('、');
          setSubmitError(
            `以下座位已被其他旅客預訂：${seatLabels}，整筆訂單已取消，請重新選位`,
          );
        } else {
          setSubmitError(getErrorMessage(err));
        }

        // 若目前停留的車廂無任何衝突座位，自動切換至第一個衝突座位所在車廂
        if (conflictSeats.length > 0) {
          const hasConflictInActiveCar = conflictSeats.some((s) => s.CarNumber === activeCar);
          if (!hasConflictInActiveCar) {
            setActiveCar(conflictSeats[0].CarNumber);
          }
        }

        // 依剩餘已選席次數區分黃色提示文案
        const remainingCount = selectedRef.current.length;
        if (remainingCount === 0) {
          setNotice('座位圖已更新，您原本選取的座位皆已被占用，請重新點選其他可用座位。');
        } else if (mergedConflictIds.length > 0) {
          setNotice(
            '座位圖已更新，已為您移除被占用的座位並保留其他仍可選的座位；請重新確認後再次手動送出。',
          );
        } else {
          setNotice('座位圖已更新，請重新確認您的選擇後再次手動送出。');
        }
      } else if (isWriteOutcomeUncertain(err)) {
        setSubmitError(
          `${getErrorMessage(err)}。請先至「我的訂單」確認是否已訂票成功，切勿重複送出。`,
        );
      } else {
        setSubmitError(getErrorMessage(err));
      }
    } finally {
      setSubmitting(false);
    }
  };

  /* ------------ 渲染 ------------ */

  if (!paramsValid) {
    return (
      <div className="mx-auto max-w-lg space-y-4">
        <Alert kind="warning">
          缺少或無效的班次參數，請先從班次查詢（或 AI 助理推薦）選擇班次後再進入選位。
        </Alert>
        <Link
          to="/"
          className="inline-flex rounded-lg bg-hsr-orange px-4 py-2 text-sm font-semibold text-white hover:bg-hsr-orange-hover"
        >
          前往班次查詢
        </Link>
      </div>
    );
  }

  if (result) {
    return (
      <div className="mx-auto max-w-2xl space-y-5">
        <Alert kind="success">訂票成功！訂單已建立（課堂模擬，無真實扣款）。</Alert>
        <section className="rounded-2xl border border-gray-200 bg-white p-6 shadow-sm">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div>
              <div className="text-xs text-gray-500">訂單編號</div>
              <div className="text-xl font-bold text-gray-900">#{result.BookingID}</div>
            </div>
            <div className="text-right">
              <div className="text-xs text-gray-500">總金額</div>
              <div className="text-xl font-bold text-hsr-orange">
                {formatMoney(result.TotalAmount)}
              </div>
            </div>
          </div>
          <div className="mt-1 text-xs text-gray-500">
            共 {result.TicketCount} 張票｜訂單狀態 {statusLabel(result.Status)}
          </div>
          <ul className="mt-4 divide-y divide-gray-100 rounded-xl border border-gray-200">
            {result.Tickets.map((t) => (
              <li key={t.TicketID} className="flex flex-wrap items-center justify-between gap-2 px-4 py-3 text-sm">
                <div>
                  <span className="font-semibold text-gray-900">
                    第 {t.CarNumber} 車 {t.SeatLabel}
                  </span>
                  <span className="ml-2 text-gray-600">{t.PassengerName}</span>
                </div>
                <div className="flex items-center gap-3">
                  <span className="text-gray-500">票號 {t.TicketID}</span>
                  <span className="font-medium">{formatMoney(t.Price)}</span>
                </div>
              </li>
            ))}
          </ul>
          <div className="mt-5 flex flex-wrap gap-3">
            <Link
              to="/bookings"
              className="inline-flex items-center gap-1.5 rounded-lg bg-hsr-orange px-4 py-2 text-sm font-semibold text-white hover:bg-hsr-orange-hover"
            >
              前往我的訂單 <ArrowRight className="h-4 w-4" />
            </Link>
            <button
              type="button"
              onClick={() => setResult(null)}
              className="cursor-pointer rounded-lg border border-gray-300 bg-white px-4 py-2 text-sm font-medium text-gray-700 hover:bg-gray-50"
            >
              繼續選位
            </button>
          </div>
        </section>
      </div>
    );
  }

  const carSeats = seatsData ? seatsData.Seats.filter((s) => s.CarNumber === activeCar) : [];
  const business = carSeats.length > 0 && isBusinessCar(carSeats, activeCar);
  const layout = carSeats.length > 0 ? buildCarLayout(carSeats, business) : null;

  return (
    <div className="space-y-5">
      <header className="flex flex-col gap-3 sm:flex-row sm:items-end sm:justify-between">
        <div>
          <h1 className="text-2xl font-bold text-gray-900">選位與訂票</h1>
          <div className="mt-1 flex flex-wrap items-center gap-2 text-sm text-gray-600">
            {tripInfo && (
              <>
                <span className="text-lg font-bold tabular-nums text-hsr-iron">{tripInfo.train}</span>
                <span
                  className={`rounded-full px-2 py-0.5 text-xs font-semibold ${serviceTypeBadgeClass(tripInfo.type)}`}
                >
                  {tripInfo.type}
                </span>
              </>
            )}
            {dateParam && <span>{dateParam}</span>}
            {seatsData && (
              <span>
                區間可選 {seatsData.TotalAvailable} 席｜標準 {formatMoney(seatsData.StandardPrice)}｜商務{' '}
                {formatMoney(seatsData.BusinessPrice)}
              </span>
            )}
          </div>
        </div>
        <div className="flex gap-2">
          <button
            type="button"
            onClick={() => {
              setConflictSeatIds([]);
              void loadSeats();
            }}
            disabled={loading || submitting}
            className="inline-flex cursor-pointer items-center gap-1.5 rounded-lg border border-gray-300 bg-white px-3 py-2 text-sm font-medium text-gray-700 hover:bg-gray-50 disabled:cursor-not-allowed disabled:opacity-50"
          >
            <RefreshCw className={`h-4 w-4 ${loading ? 'animate-spin' : ''}`} />
            更新座位圖
          </button>
          <Link
            to="/"
            className="inline-flex items-center rounded-lg border border-gray-300 bg-white px-3 py-2 text-sm font-medium text-gray-700 hover:bg-gray-50"
          >
            返回查詢
          </Link>
        </div>
      </header>

      {loadError && (
        <Alert kind="error">
          <div className="flex flex-wrap items-center gap-3">
            <span>{loadError}</span>
            <button
              type="button"
              onClick={() => void loadSeats()}
              className="cursor-pointer rounded-lg border border-red-300 bg-white px-3 py-1 text-xs font-medium text-red-700 hover:bg-red-50"
            >
              重試
            </button>
          </div>
        </Alert>
      )}

      {!seatsData && loading && (
        <div className="flex items-center justify-center gap-2 py-16 text-sm text-gray-500">
          <Loader2 className="h-5 w-5 animate-spin text-hsr-orange" />
          載入座位圖…
        </div>
      )}

      {seatsData && layout && (
        <div className="grid gap-5 lg:grid-cols-[1fr_360px]">
          {/* 座位圖 */}
          <section className="min-w-0 rounded-2xl border border-gray-200 bg-white p-5 shadow-sm">
            <div className="flex flex-wrap gap-1.5" role="tablist" aria-label="車廂切換">
              {cars.map((car) => {
                const count = selected.filter((s) => seatById.get(s.seatId)?.CarNumber === car).length;
                const active = car === activeCar;
                return (
                  <button
                    key={car}
                    type="button"
                    role="tab"
                    aria-selected={active}
                    onClick={() => setActiveCar(car)}
                    className={`relative cursor-pointer rounded-lg px-3 py-1.5 text-sm font-medium ${
                      active
                        ? 'bg-hsr-orange text-white'
                        : 'border border-gray-300 bg-white text-gray-700 hover:bg-gray-50'
                    }`}
                  >
                    {car} 車
                    {count > 0 && (
                      <span className="absolute -right-1.5 -top-1.5 flex h-4 min-w-4 items-center justify-center rounded-full bg-hsr-iron px-1 text-[10px] text-white">
                        {count}
                      </span>
                    )}
                  </button>
                );
              })}
            </div>

            <div className="mt-4 flex flex-wrap items-center justify-between gap-2">
              <div className="text-sm font-semibold text-gray-800">
                第 {activeCar} 車｜{business ? '商務車廂（2+2，無 B 座）' : '標準車廂（3+2）'}
              </div>
              <Legend />
            </div>

            <div className="mt-3 overflow-x-auto">
              <div className="mx-auto w-fit rounded-xl bg-gray-50 p-4">
                <div className="mb-2 flex items-center gap-1.5 text-xs text-gray-500">
                  <span className="w-6" />
                  {layout.left.map((c) => (
                    <span key={c} className="w-10 text-center">{c}</span>
                  ))}
                  <span className="w-8 text-center">走道</span>
                  {layout.right.map((c) => (
                    <span key={c} className="w-10 text-center">{c}</span>
                  ))}
                </div>
                {layout.rows.map((row) => (
                  <div key={row} className="mb-1.5 flex items-center gap-1.5">
                    <span className="w-6 text-center text-xs text-gray-400">{row}</span>
                    {layout.left.map((c) => renderSeat(layout.grid.get(`${row}${c}`), c))}
                    <span className="w-8" />
                    {layout.right.map((c) => renderSeat(layout.grid.get(`${row}${c}`), c))}
                  </div>
                ))}
              </div>
            </div>
          </section>

          {/* 摘要 */}
          <aside className="h-fit min-w-0 space-y-4 rounded-2xl border border-gray-200 bg-white p-5 shadow-sm lg:sticky lg:top-20">
            <h2 className="flex items-center gap-2 text-base font-bold text-gray-900">
              <Ticket className="h-5 w-5 text-hsr-orange" />
              訂票摘要（{selected.length}/{MAX_SEATS}）
            </h2>

            {selected.length === 0 ? (
              <p className="text-sm text-gray-500">請於左側座位圖點選 1–{MAX_SEATS} 個座位。</p>
            ) : (
              <ul className="space-y-3">
                {selected.map((s) => {
                  const seat = seatById.get(s.seatId);
                  if (!seat) return null;
                  const inputId = `passenger-${s.seatId}`;
                  return (
                    <li key={s.seatId} className="rounded-xl border border-gray-200 p-3">
                      <div className="flex items-center justify-between text-sm">
                        <span className="font-semibold text-gray-900">
                          第 {seat.CarNumber} 車 {seat.SeatNumber}
                          <span className="ml-1.5 text-xs font-normal text-gray-500">{seat.SeatClass}</span>
                        </span>
                        <button
                          type="button"
                          onClick={() => toggleSeat(seat)}
                          disabled={submitting}
                          aria-label={`取消選取 ${seat.CarNumber} 車 ${seat.SeatNumber}`}
                          className="cursor-pointer rounded p-1 text-gray-400 hover:bg-gray-100 hover:text-red-600 disabled:cursor-not-allowed disabled:opacity-50"
                        >
                          <Trash2 className="h-4 w-4" />
                        </button>
                      </div>
                      <label htmlFor={inputId} className="mt-2 block text-xs font-medium text-gray-600">
                        乘客姓名（1–50 字元）
                      </label>
                      <input
                        id={inputId}
                        type="text"
                        value={s.name}
                        maxLength={50}
                        disabled={submitting}
                        onChange={(e) => setName(s.seatId, e.target.value)}
                        className="mt-1 w-full rounded-lg border border-gray-300 px-3 py-1.5 text-sm focus:border-hsr-orange focus:outline-none focus:ring-2 focus:ring-hsr-orange/30 disabled:bg-gray-100"
                      />
                      {nameErrors[s.seatId] && (
                        <p className="mt-1 text-xs text-red-600">{nameErrors[s.seatId]}</p>
                      )}
                      <div className="mt-1.5 text-right text-xs text-gray-600">
                        預估小計 {formatCents(priceOf(seat))}
                      </div>
                    </li>
                  );
                })}
              </ul>
            )}

            <div className="flex items-center justify-between border-t border-gray-200 pt-3">
              <span className="text-sm text-gray-600">預估總額</span>
              <span className="text-lg font-bold text-hsr-orange">{formatCents(totalCents)}</span>
            </div>
            <p className="text-xs text-gray-500">
              預估金額僅供參考，實際票價由系統依區間與車廂計算；課堂模擬系統，無真實金流與扣款。
            </p>

            {submitError && <Alert kind="error">{submitError}</Alert>}
            {notice && <Alert kind="warning">{notice}</Alert>}
            {!isAuthenticated && selected.length > 0 && (
              <Alert kind="info">送出訂票前需登入；系統會保留您目前的選位並引導至登入頁。</Alert>
            )}

            <button
              type="button"
              onClick={() => void handleSubmit()}
              disabled={submitting || loading || selected.length === 0}
              className="inline-flex w-full cursor-pointer items-center justify-center gap-2 rounded-lg bg-hsr-orange px-4 py-2.5 text-sm font-semibold text-white hover:bg-hsr-orange-hover disabled:cursor-not-allowed disabled:opacity-60"
            >
              {submitting && <Loader2 className="h-4 w-4 animate-spin" />}
              {submitting ? '送出中…' : isAuthenticated ? '確認訂票' : '登入後訂票'}
            </button>
          </aside>
        </div>
      )}
    </div>
  );

  function renderSeat(seat: Seat | undefined, slotKey: string) {
    if (!seat) return <span key={slotKey} className="h-10 w-10" />;
    const isSel = selectedIds.has(seat.SeatID);
    const isConflict = conflictSeatIdSet.has(seat.SeatID);
    let cls =
      'border-gray-300 bg-white text-gray-800 hover:border-hsr-orange hover:bg-hsr-orange-light cursor-pointer';
    if (!seat.Available) cls = 'border-gray-200 bg-gray-200 text-gray-400 cursor-not-allowed line-through';
    if (isSel) cls = 'border-hsr-orange bg-hsr-orange text-white cursor-pointer';
    if (isConflict) cls = 'border-red-600 bg-red-100 text-red-700 ring-2 ring-red-500 cursor-not-allowed';
    return (
      <button
        key={seat.SeatID}
        type="button"
        onClick={() => toggleSeat(seat)}
        disabled={!seat.Available || submitting}
        aria-pressed={isSel}
        aria-label={`${seat.CarNumber} 車 ${seat.SeatNumber} ${
          isConflict ? '衝突' : !seat.Available ? '已占用' : isSel ? '已選取' : '可選'
        }`}
        title={`${seat.SeatNumber}｜${seat.SeatClass}`}
        className={`flex h-10 w-10 items-center justify-center rounded-lg border text-xs font-semibold transition-colors ${cls}`}
      >
        {isConflict ? <X className="h-4 w-4" /> : seat.SeatNumber}
      </button>
    );
  }
}

function Legend() {
  const item = (cls: string, label: string) => (
    <span className="inline-flex items-center gap-1 text-xs text-gray-600">
      <span className={`h-4 w-4 rounded border ${cls}`} />
      {label}
    </span>
  );
  return (
    <div className="flex flex-wrap gap-3">
      {item('border-gray-300 bg-white', '可選')}
      {item('border-hsr-orange bg-hsr-orange', '已選取')}
      {item('border-gray-200 bg-gray-200', '已占用')}
      {item('border-red-600 bg-red-100 ring-2 ring-red-500', '衝突')}
    </div>
  );
}
