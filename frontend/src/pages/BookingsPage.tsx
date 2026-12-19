import { useCallback, useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import { Loader2, RefreshCw, Ticket } from 'lucide-react';
import { cancelBooking, cancelTicket, getBookings, isApiError } from '../api';
import { Alert } from '../components/ui/Alert';
import { ConfirmDialog } from '../components/ui/ConfirmDialog';
import { useAuth } from '../context/AuthContext';
import { getErrorMessage, isWriteOutcomeUncertain } from '../lib/errors';
import {
  formatMoney,
  isoToDate,
  isoToTime,
  serviceTypeBadgeClass,
  statusBadgeClass,
  statusLabel,
} from '../lib/format';
import type { Booking, BookingTicket } from '../types';

type PendingAction =
  | { kind: 'ticket'; booking: Booking; ticket: BookingTicket }
  | { kind: 'booking'; booking: Booking };

function StatusBadge({ status }: { status: Booking['Status'] }) {
  return (
    <span
      className={`rounded-full px-2.5 py-0.5 text-xs font-semibold ring-1 ring-inset ${statusBadgeClass(status)}`}
    >
      {statusLabel(status)}（{status}）
    </span>
  );
}

/** 我的訂單頁（路由已由 RequireAuth 保護，未登入會導向 /auth） */
export function BookingsPage() {
  const { user } = useAuth();
  const [bookings, setBookings] = useState<Booking[] | null>(null);
  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState<string | null>(null);

  const [pending, setPending] = useState<PendingAction | null>(null);
  const [acting, setActing] = useState(false);
  const [actionMsg, setActionMsg] = useState<{ kind: 'success' | 'error'; text: string } | null>(null);

  const load = useCallback(async () => {
    setLoading(true);
    setLoadError(null);
    try {
      const res = await getBookings(); // ok/data 陣列
      setBookings(res.data);
    } catch (err) {
      setLoadError(getErrorMessage(err));
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void load();
  }, [load]);

  const handleConfirm = async () => {
    if (!pending || acting) return;
    setActing(true);
    setActionMsg(null);
    try {
      if (pending.kind === 'ticket') {
        const res = await cancelTicket(pending.ticket.TicketID); // flat 物件
        setActionMsg({
          kind: 'success',
          text:
            res.RemainingActiveTickets === 0
              ? `票號 ${res.TicketID} 已退票，訂單 #${res.BookingID} 已無有效車票（${statusLabel(res.BookingStatus)}）。`
              : `票號 ${res.TicketID} 已退票，訂單 #${res.BookingID} 尚餘 ${res.RemainingActiveTickets} 張有效車票。`,
        });
      } else {
        const res = await cancelBooking(pending.booking.BookingID); // ok/data 物件
        setActionMsg({
          kind: 'success',
          text: `訂單 #${res.data.BookingID} 已取消，本次取消 ${res.data.CancelledTickets} 張車票。`,
        });
      }
    } catch (err) {
      const uncertain = isWriteOutcomeUncertain(err);
      setActionMsg({
        kind: 'error',
        text: uncertain
          ? `${getErrorMessage(err)}（已重新載入訂單供您核對，請勿重複送出）`
          : getErrorMessage(err),
      });
      // 401 由全域處理導回 /auth，其餘皆重抓以核對最新狀態
      if (isApiError(err) && err.status === 401) {
        setActing(false);
        setPending(null);
        return;
      }
    }
    setPending(null);
    setActing(false);
    await load();
  };

  return (
    <div className="space-y-5">
      <header className="flex flex-wrap items-end justify-between gap-3">
        <div>
          <h1 className="text-2xl font-bold text-gray-900">我的訂單</h1>
          <p className="mt-1 text-sm text-gray-600">
            {user ? `${user.UserName} 的歷史訂單與車票（課堂模擬，無真實扣款）` : '歷史訂單與車票'}
          </p>
        </div>
        <button
          type="button"
          onClick={() => void load()}
          disabled={loading || acting}
          className="inline-flex cursor-pointer items-center gap-1.5 rounded-lg border border-gray-300 bg-white px-3 py-2 text-sm font-medium text-gray-700 hover:bg-gray-50 disabled:cursor-not-allowed disabled:opacity-50"
        >
          <RefreshCw className={`h-4 w-4 ${loading ? 'animate-spin' : ''}`} />
          重新整理
        </button>
      </header>

      {actionMsg && <Alert kind={actionMsg.kind}>{actionMsg.text}</Alert>}
      {loadError && (
        <Alert kind="error">
          <div className="flex flex-wrap items-center gap-3">
            <span>{loadError}</span>
            <button
              type="button"
              onClick={() => void load()}
              className="cursor-pointer rounded-lg border border-red-300 bg-white px-3 py-1 text-xs font-medium text-red-700 hover:bg-red-50"
            >
              重試
            </button>
          </div>
        </Alert>
      )}

      {loading && !bookings && (
        <div className="flex items-center justify-center gap-2 py-16 text-sm text-gray-500">
          <Loader2 className="h-5 w-5 animate-spin text-hsr-orange" />
          載入訂單…
        </div>
      )}

      {bookings && bookings.length === 0 && (
        <div className="rounded-2xl border border-dashed border-gray-300 bg-white p-10 text-center">
          <Ticket className="mx-auto h-8 w-8 text-gray-400" />
          <p className="mt-2 text-sm text-gray-600">目前沒有任何訂單。</p>
          <Link
            to="/"
            className="mt-4 inline-flex rounded-lg bg-hsr-orange px-4 py-2 text-sm font-semibold text-white hover:bg-hsr-orange-hover"
          >
            前往查詢班次
          </Link>
        </div>
      )}

      {bookings?.map((b) => (
        <article key={b.BookingID} className="overflow-hidden rounded-2xl border border-gray-200 bg-white shadow-sm">
          <div className="flex flex-wrap items-start justify-between gap-3 border-b border-gray-200 bg-gray-50 px-5 py-4">
            <div>
              <div className="flex flex-wrap items-center gap-2">
                <span className="text-lg font-bold text-gray-900">訂單 #{b.BookingID}</span>
                <StatusBadge status={b.BookingStatus} />
              </div>
              <div className="mt-1 text-xs text-gray-500">
                訂購時間 {isoToDate(b.BookingDate)} {isoToTime(b.BookingDate)}
              </div>
            </div>
            {b.BookingStatus === 'Confirmed' && b.ActiveTickets > 0 && (
              <button
                type="button"
                disabled={acting}
                onClick={() => setPending({ kind: 'booking', booking: b })}
                className="cursor-pointer rounded-lg border border-red-300 bg-white px-3 py-1.5 text-sm font-medium text-red-700 hover:bg-red-50 disabled:cursor-not-allowed disabled:opacity-50"
              >
                整筆取消
              </button>
            )}
          </div>

          <div className="grid gap-3 px-5 py-4 sm:grid-cols-3">
            <Amount label="原始票面總額" hint="含歷史退票" value={b.OriginalAmount} />
            <Amount label="有效中票面金額" hint="仍 Confirmed" value={b.ConfirmedTicketAmount} />
            <Amount label="有效營收" hint="Confirmed + Completed" value={b.EffectiveAmount} highlight />
          </div>

          <div className="flex flex-wrap gap-2 px-5 pb-4 text-xs">
            <Count label="總票數" n={b.TotalTickets} />
            <Count label="有效" n={b.ActiveTickets} />
            <Count label="已完成" n={b.CompletedTickets} />
            <Count label="已取消" n={b.CancelledTickets} />
            <Count label="未搭乘" n={b.NoShowTickets} />
          </div>

          <ul className="divide-y divide-gray-100 border-t border-gray-200">
            {b.Tickets.map((t) => (
              <li key={t.TicketID} className="flex flex-col gap-3 px-5 py-4 md:flex-row md:items-center md:justify-between">
                <div className="space-y-1">
                  <div className="flex flex-wrap items-center gap-2">
                    <span className="text-lg font-bold tabular-nums text-hsr-iron">{t.TrainNumber}</span>
                    <span
                      className={`rounded-full px-2 py-0.5 text-xs font-semibold ${serviceTypeBadgeClass(t.ServiceType)}`}
                    >
                      {t.ServiceType}
                    </span>
                    <span
                      className={`rounded-full px-2 py-0.5 text-xs font-semibold ring-1 ring-inset ${statusBadgeClass(t.TicketStatus)}`}
                    >
                      {statusLabel(t.TicketStatus)}
                    </span>
                    <span className="text-xs text-gray-400">票號 {t.TicketID}</span>
                  </div>
                  <div className="text-sm text-gray-800">
                    {t.ServiceDate}｜{t.OriginStation} {isoToTime(t.DepartureTime)} → {t.DestinationStation}{' '}
                    {isoToTime(t.ArrivalTime)}
                  </div>
                  <div className="text-sm text-gray-600">
                    第 {t.CarNumber} 車 {t.SeatLabel}（{t.SeatClass}）｜乘客 {t.PassengerName}｜
                    {formatMoney(t.Price)}
                  </div>
                </div>
                {t.TicketStatus === 'Confirmed' && (
                  <button
                    type="button"
                    disabled={acting}
                    onClick={() => setPending({ kind: 'ticket', booking: b, ticket: t })}
                    className="cursor-pointer self-start rounded-lg border border-gray-300 bg-white px-3 py-1.5 text-sm font-medium text-gray-700 hover:border-red-300 hover:bg-red-50 hover:text-red-700 disabled:cursor-not-allowed disabled:opacity-50 md:self-center"
                  >
                    單張退票
                  </button>
                )}
              </li>
            ))}
          </ul>
        </article>
      ))}

      <ConfirmDialog
        open={pending !== null}
        loading={acting}
        title={pending?.kind === 'ticket' ? '確認單張退票？' : '確認整筆取消訂單？'}
        message={
          pending?.kind === 'ticket'
            ? `將退掉票號 ${pending.ticket.TicketID}（${pending.ticket.TrainNumber} 次，第 ${pending.ticket.CarNumber} 車 ${pending.ticket.SeatLabel}，乘客 ${pending.ticket.PassengerName}）。\n此操作無法復原。`
            : pending
              ? `將取消訂單 #${pending.booking.BookingID} 底下所有仍有效的車票（共 ${pending.booking.ActiveTickets} 張）。\n此操作無法復原。`
              : ''
        }
        confirmText={pending?.kind === 'ticket' ? '確認退票' : '確認取消訂單'}
        onConfirm={() => void handleConfirm()}
        onCancel={() => !acting && setPending(null)}
      />
    </div>
  );
}

function Amount({
  label,
  hint,
  value,
  highlight,
}: {
  label: string;
  hint: string;
  value: string;
  highlight?: boolean;
}) {
  return (
    <div className={`rounded-xl p-3 ${highlight ? 'bg-hsr-orange-light' : 'bg-gray-50'}`}>
      <div className="text-xs text-gray-500">
        {label}
        <span className="ml-1 text-gray-400">（{hint}）</span>
      </div>
      <div className={`mt-0.5 text-lg font-bold ${highlight ? 'text-hsr-orange' : 'text-gray-900'}`}>
        {formatMoney(value)}
      </div>
    </div>
  );
}

function Count({ label, n }: { label: string; n: number }) {
  return (
    <span className="rounded-full bg-gray-100 px-2.5 py-1 text-gray-700">
      {label} <span className="font-semibold">{n}</span>
    </span>
  );
}
