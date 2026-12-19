import { useCallback, useEffect, useState, type FormEvent } from 'react';
import {
  ArrowRight,
  Award,
  BarChart3,
  ChevronDown,
  ChevronUp,
  ClipboardList,
  FileClock,
  Filter,
  Loader2,
  Power,
  RefreshCw,
  RotateCcw,
  ShieldCheck,
  Sparkles,
  TrendingUp,
} from 'lucide-react';
import {
  getAdminBookings,
  getAdminDashboard,
  isApiError,
  toggleAdminAi,
  updateAdminBookingStatus,
} from '../api';
import { notifyHealthRefresh } from '../components/layout/Footer';
import { Alert } from '../components/ui/Alert';
import { ConfirmDialog } from '../components/ui/ConfirmDialog';
import { getErrorMessage, isWriteOutcomeUncertain } from '../lib/errors';
import {
  formatMoney,
  isoToDate,
  isoToTime,
  moneyToCents,
  serviceTypeBadgeClass,
  statusBadgeClass,
  statusLabel,
} from '../lib/format';
import type {
  AdminBooking,
  AdminBookingsQuery,
  AdminDashboardResponse,
  BookingStatus,
  TerminalBookingStatus,
} from '../types';

type AdminTab = 'dashboard' | 'bookings';

interface FilterFormState {
  status: '' | BookingStatus;
  train_number: string;
  service_date: string;
  email: string;
}

const EMPTY_FILTER: FilterFormState = {
  status: '',
  train_number: '',
  service_date: '',
  email: '',
};

interface PendingStatusChange {
  booking: AdminBooking;
  targetStatus: TerminalBookingStatus;
}

const TERMINAL_ACTION_META: Record<
  TerminalBookingStatus,
  { buttonText: string; title: string; btnClass: string }
> = {
  Completed: {
    buttonText: '標記已完成（Completed）',
    title: '確認將訂單標記為「已完成（Completed）」？',
    btnClass:
      'border-sky-300 bg-sky-50 text-sky-800 hover:bg-sky-100',
  },
  Cancelled: {
    buttonText: '站務取消（Cancelled）',
    title: '確認執行「站務取消（Cancelled）」？',
    btnClass:
      'border-red-300 bg-red-50 text-red-700 hover:bg-red-100',
  },
  NoShow: {
    buttonText: '標記未搭（NoShow）',
    title: '確認將訂單標記為「未搭乘（NoShow）」？',
    btnClass:
      'border-amber-300 bg-amber-50 text-amber-800 hover:bg-amber-100',
  },
};

function toBookingsQuery(f: FilterFormState): AdminBookingsQuery {
  const q: AdminBookingsQuery = {};
  if (f.status) q.status = f.status;
  if (f.train_number.trim()) q.train_number = f.train_number.trim();
  if (f.service_date.trim()) q.service_date = f.service_date.trim();
  if (f.email.trim()) q.email = f.email.trim();
  return q;
}

/** 站務營運管理後台（雙分頁：營運分析 Dashboard / 全站訂單管理） */
export function AdminPage() {
  const [activeTab, setActiveTab] = useState<AdminTab>('dashboard');

  // 分頁一：Dashboard 狀態
  const [dashboard, setDashboard] = useState<AdminDashboardResponse | null>(
    null,
  );
  const [dashLoading, setDashLoading] = useState(true);
  const [dashError, setDashError] = useState<string | null>(null);

  // AI 開關切換狀態
  const [aiToggling, setAiToggling] = useState(false);
  const [aiNotice, setAiNotice] = useState<{
    kind: 'success' | 'error';
    text: string;
  } | null>(null);

  // 分頁二：全站訂單管理狀態
  const [filterInput, setFilterInput] = useState<FilterFormState>(EMPTY_FILTER);
  const [appliedFilter, setAppliedFilter] =
    useState<FilterFormState>(EMPTY_FILTER);
  const [filterValidationErr, setFilterValidationErr] = useState<string | null>(
    null,
  );

  const [bookings, setBookings] = useState<AdminBooking[] | null>(null);
  const [bookingsLoading, setBookingsLoading] = useState(true);
  const [bookingsError, setBookingsError] = useState<string | null>(null);
  const [expandedIds, setExpandedIds] = useState<Set<number>>(new Set());

  // 終態更新二次確認彈窗狀態
  const [pendingChange, setPendingChange] =
    useState<PendingStatusChange | null>(null);
  const [statusUpdating, setStatusUpdating] = useState(false);
  const [bookingActionNotice, setBookingActionNotice] = useState<{
    kind: 'success' | 'error';
    text: string;
  } | null>(null);

  /** 載入營運分析 Dashboard（GET /api/admin/dashboard 回傳扁平 JSON） */
  const loadDashboard = useCallback(async () => {
    setDashLoading(true);
    setDashError(null);
    try {
      const data = await getAdminDashboard();
      setDashboard(data);
    } catch (err) {
      setDashError(getErrorMessage(err));
    } finally {
      setDashLoading(false);
    }
  }, []);

  /** 載入全站訂單清單（GET /api/admin/bookings 回傳 { Bookings: [...] }） */
  const loadBookings = useCallback(async (filter: FilterFormState) => {
    setBookingsLoading(true);
    setBookingsError(null);
    try {
      const res = await getAdminBookings(toBookingsQuery(filter));
      setBookings(res.Bookings);
    } catch (err) {
      setBookingsError(getErrorMessage(err));
    } finally {
      setBookingsLoading(false);
    }
  }, []);

  useEffect(() => {
    void loadDashboard();
    void loadBookings(EMPTY_FILTER);
  }, [loadDashboard, loadBookings]);

  /** 切換 Gemini AI 總開關（PATCH /api/admin/ai-toggle，嚴格以後端回傳值更新） */
  const handleToggleAi = async () => {
    if (!dashboard || aiToggling) return;
    const nextEnabled = !dashboard.AIStatus.LLMEnabled;
    setAiToggling(true);
    setAiNotice(null);
    try {
      const res = await toggleAdminAi({ enabled: nextEnabled });
      setDashboard((prev) =>
        prev
          ? {
              ...prev,
              AIStatus: {
                LLMEnabled: res.LLMEnabled,
                DailyLLMUsage: res.DailyLLMUsage,
                DailyLLMLimit: res.DailyLLMLimit,
              },
            }
          : prev,
      );
      setAiNotice({
        kind: 'success',
        text: `${res.Message}（目前狀態：${res.LLMEnabled ? '啟用中' : '已暫停'}，當日用量 ${res.DailyLLMUsage}/${res.DailyLLMLimit}）`,
      });
      notifyHealthRefresh();
    } catch (err) {
      setAiNotice({ kind: 'error', text: getErrorMessage(err) });
    } finally {
      setAiToggling(false);
    }
  };

  /** 套用訂單組合篩選 */
  const handleSearchBookings = async (e: FormEvent) => {
    e.preventDefault();
    if (bookingsLoading || statusUpdating) return;
    setFilterValidationErr(null);

    const trimmedTrain = filterInput.train_number.trim();
    if (trimmedTrain && !/^\d{1,10}$/.test(trimmedTrain)) {
      setFilterValidationErr('車次號碼須為 1–10 位數字（可保留前導零，例如 0105）');
      return;
    }
    const trimmedDate = filterInput.service_date.trim();
    if (trimmedDate && !/^\d{4}-\d{2}-\d{2}$/.test(trimmedDate)) {
      setFilterValidationErr('乘車日期格式須為 YYYY-MM-DD');
      return;
    }
    const trimmedEmail = filterInput.email.trim();
    if (trimmedEmail.length > 100 || /[^\x20-\x7E]/.test(trimmedEmail)) {
      setFilterValidationErr('Email 關鍵字須為 100 字元以內之 ASCII 字元');
      return;
    }

    setAppliedFilter(filterInput);
    await loadBookings(filterInput);
  };

  /** 重設訂單篩選條件 */
  const handleResetFilter = async () => {
    if (bookingsLoading || statusUpdating) return;
    setFilterValidationErr(null);
    setFilterInput(EMPTY_FILTER);
    setAppliedFilter(EMPTY_FILTER);
    await loadBookings(EMPTY_FILTER);
  };

  /** 展開或收合訂單明細 */
  const toggleExpandBooking = (bookingId: number) => {
    setExpandedIds((prev) => {
      const next = new Set(prev);
      if (next.has(bookingId)) next.delete(bookingId);
      else next.add(bookingId);
      return next;
    });
  };

  /** 確認執行訂單終態更新（PATCH /api/admin/bookings/{id}/status） */
  const handleConfirmStatusChange = async () => {
    if (!pendingChange || statusUpdating) return;
    const { booking, targetStatus } = pendingChange;

    setStatusUpdating(true);
    setBookingActionNotice(null);
    try {
      const res = await updateAdminBookingStatus(booking.BookingID, {
        status: targetStatus,
      });
      setBookingActionNotice({
        kind: 'success',
        text: `訂單 #${res.BookingID} 已由 ${statusLabel(res.OldStatus)}（${res.OldStatus}）更新為 ${statusLabel(res.NewStatus)}（${res.NewStatus}）。`,
      });
      setPendingChange(null);
      await Promise.all([loadBookings(appliedFilter), loadDashboard()]);
    } catch (err) {
      if (isApiError(err) && err.status === 401) {
        setStatusUpdating(false);
        setPendingChange(null);
        return;
      }

      if (
        isApiError(err) &&
        err.status === 400 &&
        err.code === 'INVALID_STATUS_TRANSITION'
      ) {
        setBookingActionNotice({
          kind: 'error',
          text: `訂單 #${booking.BookingID} 已處於終態，無法再次變更（INVALID_STATUS_TRANSITION），已為您重新整理最新列表。`,
        });
      } else if (isWriteOutcomeUncertain(err)) {
        setBookingActionNotice({
          kind: 'error',
          text: `${getErrorMessage(err)}（已重新整理列表供您核對狀態，請勿盲目重送）`,
        });
      } else {
        setBookingActionNotice({
          kind: 'error',
          text: getErrorMessage(err),
        });
      }
      setPendingChange(null);
      await Promise.all([loadBookings(appliedFilter), loadDashboard()]);
    } finally {
      setStatusUpdating(false);
    }
  };

  return (
    <div className="space-y-6">
      {/* 頁首與分頁切換 */}
      <header className="flex flex-col gap-4 sm:flex-row sm:items-end sm:justify-between">
        <div>
          <div className="inline-flex items-center gap-1.5 rounded-full bg-hsr-iron px-3 py-1 text-xs font-semibold text-orange-300">
            <ShieldCheck className="h-3.5 w-3.5 text-hsr-orange" />
            站務管理員專區（Admin）
          </div>
          <h1 className="mt-2 text-2xl font-bold text-gray-900">
            站務營運管理後台
          </h1>
          <p className="mt-1 text-sm text-gray-600">
            所有營收與票數皆為課堂模擬統計資料，非真實金流與扣款。
          </p>
        </div>

        <div
          role="tablist"
          aria-label="後台功能分頁"
          className="inline-flex rounded-xl border border-gray-200 bg-white p-1 shadow-xs"
        >
          <button
            type="button"
            role="tab"
            aria-selected={activeTab === 'dashboard'}
            onClick={() => setActiveTab('dashboard')}
            className={`inline-flex cursor-pointer items-center gap-1.5 rounded-lg px-4 py-2 text-sm font-semibold transition-colors ${
              activeTab === 'dashboard'
                ? 'bg-hsr-orange text-white shadow-xs'
                : 'text-gray-600 hover:bg-gray-50 hover:text-gray-900'
            }`}
          >
            <BarChart3 className="h-4 w-4" />
            營運分析 Dashboard
          </button>
          <button
            type="button"
            role="tab"
            aria-selected={activeTab === 'bookings'}
            onClick={() => setActiveTab('bookings')}
            className={`inline-flex cursor-pointer items-center gap-1.5 rounded-lg px-4 py-2 text-sm font-semibold transition-colors ${
              activeTab === 'bookings'
                ? 'bg-hsr-orange text-white shadow-xs'
                : 'text-gray-600 hover:bg-gray-50 hover:text-gray-900'
            }`}
          >
            <ClipboardList className="h-4 w-4" />
            全站訂單管理
            {bookings && (
              <span
                className={`rounded-full px-1.5 py-0.5 text-xs ${
                  activeTab === 'bookings'
                    ? 'bg-white/20 text-white'
                    : 'bg-gray-100 text-gray-700'
                }`}
              >
                {bookings.length}
              </span>
            )}
          </button>
        </div>
      </header>

      {/* ==================== 分頁一：營運分析 Dashboard ==================== */}
      {activeTab === 'dashboard' && (
        <div className="space-y-6">
          <div className="flex items-center justify-between">
            <h2 className="text-lg font-bold text-gray-900">
              即時營運指標總覽
            </h2>
            <button
              type="button"
              onClick={() => void loadDashboard()}
              disabled={dashLoading || aiToggling}
              className="inline-flex cursor-pointer items-center gap-1.5 rounded-lg border border-gray-300 bg-white px-3 py-1.5 text-xs font-medium text-gray-700 hover:bg-gray-50 disabled:cursor-not-allowed disabled:opacity-50"
            >
              <RefreshCw
                className={`h-3.5 w-3.5 ${dashLoading ? 'animate-spin' : ''}`}
              />
              刷新儀表板
            </button>
          </div>

          {dashError && (
            <Alert kind="error">
              <div className="flex flex-wrap items-center gap-3">
                <span>{dashError}</span>
                <button
                  type="button"
                  onClick={() => void loadDashboard()}
                  className="cursor-pointer rounded-lg border border-red-300 bg-white px-3 py-1 text-xs font-medium text-red-700 hover:bg-red-50"
                >
                  重試
                </button>
              </div>
            </Alert>
          )}

          {dashLoading && !dashboard && (
            <div className="flex items-center justify-center gap-2 py-16 text-sm text-gray-500">
              <Loader2 className="h-5 w-5 animate-spin text-hsr-orange" />
              載入營運儀表板資料…
            </div>
          )}

          {dashboard && (
            <>
              {/* 頂部 4 張 KPI 卡片 */}
              <section className="grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
                <KpiCard
                  label="總訂單數"
                  value={`${dashboard.KPI.TotalBookings} 筆`}
                  hint="包含所有歷史狀態訂單"
                />
                <KpiCard
                  label="有效模擬營收"
                  value={formatMoney(dashboard.KPI.TotalActiveRevenue)}
                  hint="Confirmed + Completed 車票總額（模擬）"
                  accent
                />
                <KpiCard
                  label="訂單取消率"
                  value={`${dashboard.KPI.CancelRatePercent.toFixed(2)}%`}
                  hint={`整單取消 ${dashboard.KPI.CancelledBookings} / 總訂單 ${dashboard.KPI.TotalBookings}`}
                />
                <KpiCard
                  label="售出車票數"
                  value={`${dashboard.KPI.TotalTicketsSold} 張`}
                  hint="有效與已完成票數（區間共用席次，非實體容量比）"
                />
              </section>

              {/* 四態訂單數分佈 + Gemini AI 服務控制卡 */}
              <section className="grid gap-5 lg:grid-cols-[1.2fr_0.8fr]">
                {/* 四態訂單數分佈 */}
                <div className="rounded-2xl border border-gray-200 bg-white p-5 shadow-sm">
                  <div className="flex items-center justify-between">
                    <h3 className="text-base font-bold text-gray-900">
                      四態訂單數分佈
                    </h3>
                    <span className="text-xs text-gray-500">
                      共 {dashboard.KPI.TotalBookings} 筆訂單
                    </span>
                  </div>

                  {/* 比例橫條 */}
                  <div className="mt-4 flex h-3.5 w-full overflow-hidden rounded-full bg-gray-100">
                    {dashboard.KPI.TotalBookings > 0 && (
                      <>
                        <div
                          style={{
                            width: `${(dashboard.KPI.ConfirmedBookings / dashboard.KPI.TotalBookings) * 100}%`,
                          }}
                          className="bg-emerald-500"
                          title={`有效 ${dashboard.KPI.ConfirmedBookings} 筆`}
                        />
                        <div
                          style={{
                            width: `${(dashboard.KPI.CompletedBookings / dashboard.KPI.TotalBookings) * 100}%`,
                          }}
                          className="bg-sky-500"
                          title={`已完成 ${dashboard.KPI.CompletedBookings} 筆`}
                        />
                        <div
                          style={{
                            width: `${(dashboard.KPI.CancelledBookings / dashboard.KPI.TotalBookings) * 100}%`,
                          }}
                          className="bg-gray-400"
                          title={`已取消 ${dashboard.KPI.CancelledBookings} 筆`}
                        />
                        <div
                          style={{
                            width: `${(dashboard.KPI.NoShowBookings / dashboard.KPI.TotalBookings) * 100}%`,
                          }}
                          className="bg-amber-500"
                          title={`未搭乘 ${dashboard.KPI.NoShowBookings} 筆`}
                        />
                      </>
                    )}
                  </div>

                  <div className="mt-4 grid grid-cols-2 gap-3 sm:grid-cols-4">
                    <StatusCountBox
                      status="Confirmed"
                      count={dashboard.KPI.ConfirmedBookings}
                      dotClass="bg-emerald-500"
                    />
                    <StatusCountBox
                      status="Completed"
                      count={dashboard.KPI.CompletedBookings}
                      dotClass="bg-sky-500"
                    />
                    <StatusCountBox
                      status="Cancelled"
                      count={dashboard.KPI.CancelledBookings}
                      dotClass="bg-gray-400"
                    />
                    <StatusCountBox
                      status="NoShow"
                      count={dashboard.KPI.NoShowBookings}
                      dotClass="bg-amber-500"
                    />
                  </div>
                </div>

                {/* Gemini AI 服務控制卡 */}
                <div className="flex flex-col justify-between rounded-2xl border border-gray-200 bg-white p-5 shadow-sm">
                  <div>
                    <div className="flex items-center justify-between gap-2">
                      <div className="flex items-center gap-2 text-base font-bold text-gray-900">
                        <Sparkles className="h-5 w-5 text-hsr-orange" />
                        Gemini AI 服務控制
                      </div>
                      <span
                        className={`inline-flex items-center gap-1.5 rounded-full px-2.5 py-0.5 text-xs font-semibold ring-1 ring-inset ${
                          dashboard.AIStatus.LLMEnabled
                            ? 'bg-emerald-50 text-emerald-700 ring-emerald-200'
                            : 'bg-gray-100 text-gray-600 ring-gray-300'
                        }`}
                      >
                        <span
                          className={`h-2 w-2 rounded-full ${
                            dashboard.AIStatus.LLMEnabled
                              ? 'bg-emerald-500'
                              : 'bg-gray-400'
                          }`}
                        />
                        {dashboard.AIStatus.LLMEnabled ? '啟用中' : '已暫停'}
                      </span>
                    </div>

                    <div className="mt-4">
                      <div className="flex items-center justify-between text-xs text-gray-600">
                        <span>當日外部呼叫用量</span>
                        <span className="font-semibold tabular-nums text-gray-900">
                          {dashboard.AIStatus.DailyLLMUsage} /{' '}
                          {dashboard.AIStatus.DailyLLMLimit}
                        </span>
                      </div>
                      <div className="mt-1.5 h-2.5 w-full overflow-hidden rounded-full bg-gray-100">
                        <div
                          style={{
                            width: `${Math.min(
                              100,
                              dashboard.AIStatus.DailyLLMLimit > 0
                                ? (dashboard.AIStatus.DailyLLMUsage /
                                    dashboard.AIStatus.DailyLLMLimit) *
                                    100
                                : 0,
                            )}%`,
                          }}
                          className="h-full rounded-full bg-hsr-orange transition-all"
                        />
                      </div>
                    </div>

                    {aiNotice && (
                      <div className="mt-3">
                        <Alert kind={aiNotice.kind}>{aiNotice.text}</Alert>
                      </div>
                    )}
                  </div>

                  <div className="mt-4 border-t border-gray-100 pt-3">
                    <button
                      type="button"
                      onClick={() => void handleToggleAi()}
                      disabled={aiToggling}
                      className={`inline-flex w-full cursor-pointer items-center justify-center gap-2 rounded-xl px-4 py-2.5 text-sm font-semibold transition-colors disabled:cursor-not-allowed disabled:opacity-60 ${
                        dashboard.AIStatus.LLMEnabled
                          ? 'border border-gray-300 bg-white text-gray-800 hover:bg-gray-50'
                          : 'bg-hsr-orange text-white hover:bg-hsr-orange-hover'
                      }`}
                    >
                      {aiToggling ? (
                        <Loader2 className="h-4 w-4 animate-spin" />
                      ) : (
                        <Power className="h-4 w-4" />
                      )}
                      {aiToggling
                        ? '切換狀態中…'
                        : dashboard.AIStatus.LLMEnabled
                          ? '暫停 Gemini AI 服務'
                          : '啟用 Gemini AI 服務'}
                    </button>
                  </div>
                </div>
              </section>

              {/* 中段統計視覺化：熱門區間、三種車種、高消費常客榜 */}
              <section className="grid gap-5 lg:grid-cols-3">
                {/* 熱門區間排行 */}
                <div className="rounded-2xl border border-gray-200 bg-white p-5 shadow-sm">
                  <div className="flex items-center gap-2 text-base font-bold text-gray-900">
                    <TrendingUp className="h-5 w-5 text-hsr-orange" />
                    熱門乘車區間排行
                  </div>
                  <p className="mt-0.5 text-xs text-gray-500">
                    依有效售出車票數排序（Confirmed + Completed）
                  </p>

                  {dashboard.PopularRoutes.length === 0 ? (
                    <p className="mt-6 text-center text-sm text-gray-400">
                      目前尚無售票區間資料
                    </p>
                  ) : (
                    <ul className="mt-4 space-y-3">
                      {(() => {
                        const maxTickets = Math.max(
                          ...dashboard.PopularRoutes.map((r) => r.TicketCount),
                          1,
                        );
                        return dashboard.PopularRoutes.map((route, idx) => (
                          <li key={`${route.Origin}-${route.Destination}`} className="space-y-1">
                            <div className="flex items-center justify-between text-sm">
                              <span className="flex items-center gap-1.5 font-semibold text-gray-800">
                                <span className="inline-flex h-5 w-5 items-center justify-center rounded-full bg-hsr-orange-light text-xs font-bold text-hsr-orange">
                                  {idx + 1}
                                </span>
                                {route.Origin}
                                <ArrowRight className="h-3.5 w-3.5 text-gray-400" />
                                {route.Destination}
                              </span>
                              <span className="text-xs font-medium tabular-nums text-gray-600">
                                {route.TicketCount} 張｜{formatMoney(route.Revenue)}
                              </span>
                            </div>
                            <div className="h-2 w-full overflow-hidden rounded-full bg-gray-100">
                              <div
                                style={{
                                  width: `${(route.TicketCount / maxTickets) * 100}%`,
                                }}
                                className="h-full rounded-full bg-hsr-orange"
                              />
                            </div>
                          </li>
                        ));
                      })()}
                    </ul>
                  )}
                </div>

                {/* 三種車種統計 */}
                <div className="rounded-2xl border border-gray-200 bg-white p-5 shadow-sm">
                  <div className="flex items-center gap-2 text-base font-bold text-gray-900">
                    <BarChart3 className="h-5 w-5 text-hsr-orange" />
                    三種車種營運統計
                  </div>
                  <p className="mt-0.5 text-xs text-gray-500">
                    直達／半直達／站站停售票數與模擬營收
                  </p>

                  <ul className="mt-4 space-y-3.5">
                    {(() => {
                      const maxRev = Math.max(
                        ...dashboard.ServiceTypeStats.map((s) =>
                          moneyToCents(s.Revenue),
                        ),
                        1,
                      );
                      return dashboard.ServiceTypeStats.map((stat) => {
                        const revCents = moneyToCents(stat.Revenue);
                        return (
                          <li
                            key={stat.ServiceType}
                            className="rounded-xl border border-gray-100 bg-gray-50/70 p-3"
                          >
                            <div className="flex items-center justify-between">
                              <span
                                className={`rounded-full px-2.5 py-0.5 text-xs font-semibold ${serviceTypeBadgeClass(stat.ServiceType)}`}
                              >
                                {stat.ServiceType}
                              </span>
                              <span className="text-sm font-bold tabular-nums text-gray-900">
                                {formatMoney(stat.Revenue)}
                              </span>
                            </div>
                            <div className="mt-1.5 flex items-center justify-between text-xs text-gray-600">
                              <span>售出車票</span>
                              <span className="font-semibold tabular-nums">
                                {stat.TicketCount} 張
                              </span>
                            </div>
                            <div className="mt-1.5 h-2 w-full overflow-hidden rounded-full bg-gray-200">
                              <div
                                style={{
                                  width: `${(revCents / maxRev) * 100}%`,
                                }}
                                className="h-full rounded-full bg-hsr-iron"
                              />
                            </div>
                          </li>
                        );
                      });
                    })()}
                  </ul>
                </div>

                {/* 高消費常客榜 */}
                <div className="rounded-2xl border border-gray-200 bg-white p-5 shadow-sm">
                  <div className="flex items-center gap-2 text-base font-bold text-gray-900">
                    <Award className="h-5 w-5 text-hsr-orange" />
                    高消費常客榜
                  </div>
                  <p className="mt-0.5 text-xs text-gray-500">
                    篩選自 SQL <code className="rounded bg-gray-100 px-1 py-0.5">HAVING SUM(Price) &gt; 500</code>（排除取消與未搭乘）
                  </p>

                  {dashboard.TopMembers.length === 0 ? (
                    <p className="mt-6 text-center text-sm text-gray-400">
                      目前尚無符合條件之常客資料
                    </p>
                  ) : (
                    <ul className="mt-4 divide-y divide-gray-100">
                      {dashboard.TopMembers.map((member, idx) => (
                        <li
                          key={member.UserID}
                          className="flex items-center justify-between gap-2 py-2.5 first:pt-0 last:pb-0"
                        >
                          <div className="min-w-0">
                            <div className="flex items-center gap-1.5">
                              <span className="inline-flex h-5 w-5 shrink-0 items-center justify-center rounded-full bg-hsr-iron text-[11px] font-bold text-white">
                                {idx + 1}
                              </span>
                              <span className="truncate text-sm font-semibold text-gray-900">
                                {member.UserName}
                              </span>
                              <span className="text-xs text-gray-400">
                                #{member.UserID}
                              </span>
                            </div>
                            <div className="truncate pl-6 text-xs text-gray-500">
                              {member.Email}
                            </div>
                          </div>
                          <div className="shrink-0 text-right">
                            <div className="text-sm font-bold tabular-nums text-hsr-orange">
                              {formatMoney(member.TotalSpent)}
                            </div>
                            <div className="text-[11px] text-gray-500">
                              {member.BookingCount} 筆訂單
                            </div>
                          </div>
                        </li>
                      ))}
                    </ul>
                  )}
                </div>
              </section>

              {/* 底部稽核日誌表（最新 10 筆） */}
              <section className="overflow-hidden rounded-2xl border border-gray-200 bg-white shadow-sm">
                <div className="flex flex-wrap items-center justify-between gap-2 border-b border-gray-200 px-5 py-4">
                  <div className="flex items-center gap-2 text-base font-bold text-gray-900">
                    <FileClock className="h-5 w-5 text-hsr-orange" />
                    最新訂單稽核日誌（RecentAuditLogs）
                  </div>
                  <span className="text-xs text-gray-500">
                    顯示最新 {dashboard.RecentAuditLogs.length} 筆異動紀錄
                  </span>
                </div>

                {dashboard.RecentAuditLogs.length === 0 ? (
                  <p className="p-8 text-center text-sm text-gray-400">
                    尚無稽核日誌紀錄
                  </p>
                ) : (
                  <div className="overflow-x-auto">
                    <table className="min-w-full divide-y divide-gray-200 text-left text-sm">
                      <thead className="bg-gray-50 text-xs font-semibold text-gray-600">
                        <tr>
                          <th className="px-4 py-3">AuditID</th>
                          <th className="px-4 py-3">BookingID</th>
                          <th className="px-4 py-3">事件類型（EventType）</th>
                          <th className="px-4 py-3">狀態流轉（OldStatus → NewStatus）</th>
                          <th className="px-4 py-3">異動時間（ChangedAt）</th>
                        </tr>
                      </thead>
                      <tbody className="divide-y divide-gray-100 bg-white">
                        {dashboard.RecentAuditLogs.map((log) => (
                          <tr key={log.AuditID} className="hover:bg-gray-50/70">
                            <td className="px-4 py-3 font-mono text-xs text-gray-600">
                              #{log.AuditID}
                            </td>
                            <td className="px-4 py-3 font-semibold text-gray-900">
                              #{log.BookingID}
                            </td>
                            <td className="px-4 py-3">
                              <span
                                className={`rounded-full px-2.5 py-0.5 text-xs font-semibold ${
                                  log.EventType === 'Created'
                                    ? 'bg-emerald-50 text-emerald-700'
                                    : 'bg-indigo-50 text-indigo-700'
                                }`}
                              >
                                {log.EventType === 'Created'
                                  ? '建立訂單（Created）'
                                  : '狀態變更（StatusChanged）'}
                              </span>
                            </td>
                            <td className="px-4 py-3">
                              <div className="flex flex-wrap items-center gap-1.5 text-xs">
                                {log.OldStatus ? (
                                  <span
                                    className={`rounded-full px-2 py-0.5 font-medium ring-1 ring-inset ${statusBadgeClass(log.OldStatus)}`}
                                  >
                                    {statusLabel(log.OldStatus)}（{log.OldStatus}）
                                  </span>
                                ) : (
                                  <span className="text-gray-400">
                                    —（新建立）
                                  </span>
                                )}
                                <ArrowRight className="h-3.5 w-3.5 text-gray-400" />
                                <span
                                  className={`rounded-full px-2 py-0.5 font-semibold ring-1 ring-inset ${statusBadgeClass(log.NewStatus)}`}
                                >
                                  {statusLabel(log.NewStatus)}（{log.NewStatus}）
                                </span>
                              </div>
                            </td>
                            <td className="px-4 py-3 font-mono text-xs text-gray-600">
                              {log.ChangedAt}
                            </td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>
                )}
              </section>
            </>
          )}
        </div>
      )}

      {/* ==================== 分頁二：全站訂單管理 ==================== */}
      {activeTab === 'bookings' && (
        <div className="space-y-5">
          {/* 組合篩選列 */}
          <form
            onSubmit={handleSearchBookings}
            className="rounded-2xl border border-gray-200 bg-white p-5 shadow-sm"
          >
            <div className="mb-3 flex items-center justify-between">
              <div className="flex items-center gap-2 text-sm font-bold text-gray-900">
                <Filter className="h-4 w-4 text-hsr-orange" />
                訂單組合篩選（所有條件採 AND 交集查詢）
              </div>
              <button
                type="button"
                onClick={() => void loadBookings(appliedFilter)}
                disabled={bookingsLoading || statusUpdating}
                className="inline-flex cursor-pointer items-center gap-1 text-xs font-medium text-gray-600 hover:text-hsr-orange disabled:opacity-50"
              >
                <RefreshCw
                  className={`h-3.5 w-3.5 ${bookingsLoading ? 'animate-spin' : ''}`}
                />
                重新載入列表
              </button>
            </div>

            <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-[1fr_1fr_1fr_1.3fr_auto]">
              <label className="block">
                <span className="mb-1 block text-xs font-medium text-gray-600">
                  訂單狀態（status）
                </span>
                <select
                  value={filterInput.status}
                  disabled={bookingsLoading || statusUpdating}
                  onChange={(e) =>
                    setFilterInput((prev) => ({
                      ...prev,
                      status: e.target.value as FilterFormState['status'],
                    }))
                  }
                  className="w-full rounded-lg border border-gray-300 bg-white px-3 py-2 text-sm focus:border-hsr-orange focus:outline-none focus:ring-2 focus:ring-hsr-orange/30 disabled:bg-gray-100"
                >
                  <option value="">全部狀態</option>
                  <option value="Confirmed">有效（Confirmed）</option>
                  <option value="Completed">已完成（Completed）</option>
                  <option value="Cancelled">已取消（Cancelled）</option>
                  <option value="NoShow">未搭乘（NoShow）</option>
                </select>
              </label>

              <label className="block">
                <span className="mb-1 block text-xs font-medium text-gray-600">
                  車次號碼（保留前導零）
                </span>
                <input
                  type="text"
                  maxLength={10}
                  value={filterInput.train_number}
                  disabled={bookingsLoading || statusUpdating}
                  onChange={(e) =>
                    setFilterInput((prev) => ({
                      ...prev,
                      train_number: e.target.value,
                    }))
                  }
                  placeholder="例如：0105"
                  className="w-full rounded-lg border border-gray-300 px-3 py-2 text-sm focus:border-hsr-orange focus:outline-none focus:ring-2 focus:ring-hsr-orange/30 disabled:bg-gray-100"
                />
              </label>

              <label className="block">
                <span className="mb-1 block text-xs font-medium text-gray-600">
                  乘車日期（service_date）
                </span>
                <input
                  type="date"
                  value={filterInput.service_date}
                  disabled={bookingsLoading || statusUpdating}
                  onChange={(e) =>
                    setFilterInput((prev) => ({
                      ...prev,
                      service_date: e.target.value,
                    }))
                  }
                  className="w-full rounded-lg border border-gray-300 px-3 py-2 text-sm focus:border-hsr-orange focus:outline-none focus:ring-2 focus:ring-hsr-orange/30 disabled:bg-gray-100"
                />
              </label>

              <label className="block">
                <span className="mb-1 block text-xs font-medium text-gray-600">
                  訂購人 Email 關鍵字
                </span>
                <input
                  type="text"
                  maxLength={100}
                  value={filterInput.email}
                  disabled={bookingsLoading || statusUpdating}
                  onChange={(e) =>
                    setFilterInput((prev) => ({
                      ...prev,
                      email: e.target.value,
                    }))
                  }
                  placeholder="例如：test@example.com"
                  className="w-full rounded-lg border border-gray-300 px-3 py-2 text-sm focus:border-hsr-orange focus:outline-none focus:ring-2 focus:ring-hsr-orange/30 disabled:bg-gray-100"
                />
              </label>

              <div className="flex items-end gap-2 sm:col-span-2 lg:col-span-1">
                <button
                  type="submit"
                  disabled={bookingsLoading || statusUpdating}
                  className="inline-flex h-10 flex-1 cursor-pointer items-center justify-center gap-1.5 rounded-lg bg-hsr-orange px-4 text-sm font-semibold text-white hover:bg-hsr-orange-hover disabled:cursor-not-allowed disabled:opacity-60"
                >
                  {bookingsLoading && (
                    <Loader2 className="h-4 w-4 animate-spin" />
                  )}
                  搜尋
                </button>
                <button
                  type="button"
                  onClick={() => void handleResetFilter()}
                  disabled={bookingsLoading || statusUpdating}
                  className="inline-flex h-10 cursor-pointer items-center justify-center gap-1 rounded-lg border border-gray-300 bg-white px-3 text-sm font-medium text-gray-700 hover:bg-gray-50 disabled:cursor-not-allowed disabled:opacity-50"
                >
                  <RotateCcw className="h-3.5 w-3.5" />
                  重設
                </button>
              </div>
            </div>

            {filterValidationErr && (
              <div className="mt-3">
                <Alert kind="error">{filterValidationErr}</Alert>
              </div>
            )}
          </form>

          {bookingActionNotice && (
            <Alert kind={bookingActionNotice.kind}>
              {bookingActionNotice.text}
            </Alert>
          )}

          {bookingsError && (
            <Alert kind="error">
              <div className="flex flex-wrap items-center gap-3">
                <span>{bookingsError}</span>
                <button
                  type="button"
                  onClick={() => void loadBookings(appliedFilter)}
                  className="cursor-pointer rounded-lg border border-red-300 bg-white px-3 py-1 text-xs font-medium text-red-700 hover:bg-red-50"
                >
                  重試
                </button>
              </div>
            </Alert>
          )}

          {bookingsLoading && !bookings && (
            <div className="flex items-center justify-center gap-2 py-16 text-sm text-gray-500">
              <Loader2 className="h-5 w-5 animate-spin text-hsr-orange" />
              查詢全站訂單中…
            </div>
          )}

          {bookings && bookings.length === 0 && (
            <div className="rounded-2xl border border-dashed border-gray-300 bg-white p-10 text-center text-sm text-gray-500">
              查無符合篩選條件的訂單。
            </div>
          )}

          {bookings?.map((b) => {
            const isOpen = expandedIds.has(b.BookingID);
            const isConfirmed = b.BookingStatus === 'Confirmed';
            return (
              <article
                key={b.BookingID}
                className="overflow-hidden rounded-2xl border border-gray-200 bg-white shadow-sm"
              >
                {/* 訂單頂層摘要 */}
                <div className="flex flex-wrap items-start justify-between gap-3 border-b border-gray-100 bg-gray-50 px-5 py-4">
                  <div className="space-y-1">
                    <div className="flex flex-wrap items-center gap-2">
                      <span className="text-lg font-bold text-gray-900">
                        訂單 #{b.BookingID}
                      </span>
                      <span
                        className={`rounded-full px-2.5 py-0.5 text-xs font-semibold ring-1 ring-inset ${statusBadgeClass(b.BookingStatus)}`}
                      >
                        {statusLabel(b.BookingStatus)}（{b.BookingStatus}）
                      </span>
                      <span className="text-xs text-gray-500">
                        訂購時間：{isoToDate(b.BookingDate)}{' '}
                        {isoToTime(b.BookingDate)}
                      </span>
                    </div>
                    <div className="text-sm text-gray-700">
                      訂購人：<strong className="text-gray-900">{b.UserName}</strong>（
                      <span className="font-mono text-xs">{b.Email}</span>｜會員 #
                      {b.UserID}）
                    </div>
                  </div>

                  {/* 僅對 Confirmed 訂單顯示終態更新按鈕 */}
                  {isConfirmed && (
                    <div className="flex flex-wrap items-center gap-2">
                      {(
                        [
                          'Completed',
                          'Cancelled',
                          'NoShow',
                        ] as TerminalBookingStatus[]
                      ).map((target) => (
                        <button
                          key={target}
                          type="button"
                          disabled={statusUpdating}
                          onClick={() =>
                            setPendingChange({
                              booking: b,
                              targetStatus: target,
                            })
                          }
                          className={`cursor-pointer rounded-lg border px-2.5 py-1.5 text-xs font-semibold transition-colors disabled:cursor-not-allowed disabled:opacity-50 ${TERMINAL_ACTION_META[target].btnClass}`}
                        >
                          {TERMINAL_ACTION_META[target].buttonText}
                        </button>
                      ))}
                    </div>
                  )}
                </div>

                {/* 路線摘要、歷史／有效金額與展開按鈕 */}
                <div className="grid gap-4 px-5 py-4 lg:grid-cols-[1.2fr_1fr_auto] lg:items-center">
                  <div className="space-y-1 text-sm">
                    {b.TrainNumber && b.OriginStation && b.DestinationStation ? (
                      <>
                        <div className="flex flex-wrap items-center gap-2">
                          <span className="text-lg font-bold tabular-nums text-hsr-iron">
                            {b.TrainNumber}
                          </span>
                          {b.ServiceType && (
                            <span
                              className={`rounded-full px-2 py-0.5 text-xs font-semibold ${serviceTypeBadgeClass(b.ServiceType)}`}
                            >
                              {b.ServiceType}
                            </span>
                          )}
                          <span className="text-xs font-medium text-gray-600">
                            乘車日：{b.ServiceDate}
                          </span>
                        </div>
                        <div className="text-gray-800">
                          {b.OriginStation} {isoToTime(b.DepartureTime)} →{' '}
                          {b.DestinationStation} {isoToTime(b.ArrivalTime)}
                        </div>
                      </>
                    ) : (
                      <span className="text-xs text-gray-400">
                        無車票路線資料
                      </span>
                    )}

                    <div className="flex flex-wrap gap-1.5 pt-1 text-xs text-gray-600">
                      <span className="rounded-full bg-gray-100 px-2 py-0.5">
                        總票數 {b.TotalTickets}
                      </span>
                      <span className="rounded-full bg-emerald-50 px-2 py-0.5 text-emerald-700">
                        有效 {b.ActiveTickets}
                      </span>
                      <span className="rounded-full bg-sky-50 px-2 py-0.5 text-sky-700">
                        已完成 {b.CompletedTickets}
                      </span>
                      <span className="rounded-full bg-gray-100 px-2 py-0.5 text-gray-600">
                        已取消 {b.CancelledTickets}
                      </span>
                      <span className="rounded-full bg-amber-50 px-2 py-0.5 text-amber-700">
                        未搭乘 {b.NoShowTickets}
                      </span>
                    </div>
                  </div>

                  <div className="grid grid-cols-2 gap-3 text-sm">
                    <div className="rounded-xl bg-gray-50 p-2.5">
                      <div className="text-[11px] text-gray-500">
                        歷史原始金額（Original）
                      </div>
                      <div className="mt-0.5 font-bold tabular-nums text-gray-900">
                        {formatMoney(b.OriginalAmount)}
                      </div>
                    </div>
                    <div className="rounded-xl bg-hsr-orange-light p-2.5">
                      <div className="text-[11px] text-gray-600">
                        有效模擬金額（Effective）
                      </div>
                      <div className="mt-0.5 font-bold tabular-nums text-hsr-orange">
                        {formatMoney(b.EffectiveAmount)}
                      </div>
                    </div>
                  </div>

                  <button
                    type="button"
                    onClick={() => toggleExpandBooking(b.BookingID)}
                    aria-expanded={isOpen}
                    className="inline-flex cursor-pointer items-center justify-center gap-1 self-start rounded-lg border border-gray-300 bg-white px-3 py-2 text-xs font-medium text-gray-700 hover:bg-gray-50 lg:self-center"
                  >
                    {isOpen ? (
                      <ChevronUp className="h-3.5 w-3.5" />
                    ) : (
                      <ChevronDown className="h-3.5 w-3.5" />
                    )}
                    {isOpen ? '收合車票明細' : `檢視車票明細（${b.Tickets.length}）`}
                  </button>
                </div>

                {/* 展開之車票明細 */}
                {isOpen && (
                  <div className="border-t border-gray-200 bg-gray-50/70 px-5 py-3.5">
                    {b.Tickets.length === 0 ? (
                      <p className="text-xs text-gray-500">此訂單無車票明細。</p>
                    ) : (
                      <ul className="divide-y divide-gray-200/80">
                        {b.Tickets.map((t) => (
                          <li
                            key={t.TicketID}
                            className="flex flex-wrap items-center justify-between gap-2 py-2.5 text-xs first:pt-0 last:pb-0 sm:text-sm"
                          >
                            <div className="flex flex-wrap items-center gap-2">
                              <span className="font-mono text-xs text-gray-500">
                                票號 #{t.TicketID}
                              </span>
                              <span className="font-bold tabular-nums text-hsr-iron">
                                {t.TrainNumber} 次
                              </span>
                              <span className="text-gray-700">
                                {t.ServiceDate}｜{t.OriginStation}{' '}
                                {isoToTime(t.DepartureTime)} →{' '}
                                {t.DestinationStation} {isoToTime(t.ArrivalTime)}
                              </span>
                              <span className="font-medium text-gray-900">
                                第 {t.CarNumber} 車 {t.SeatLabel}（{t.SeatClass}）
                              </span>
                              <span className="text-gray-600">
                                乘客：{t.PassengerName}
                              </span>
                            </div>

                            <div className="flex items-center gap-2.5">
                              <span className="font-semibold tabular-nums text-gray-900">
                                {formatMoney(t.Price)}
                              </span>
                              <span
                                className={`rounded-full px-2 py-0.5 text-xs font-semibold ring-1 ring-inset ${statusBadgeClass(t.TicketStatus)}`}
                              >
                                {statusLabel(t.TicketStatus)}（{t.TicketStatus}）
                              </span>
                            </div>
                          </li>
                        ))}
                      </ul>
                    )}
                  </div>
                )}
              </article>
            );
          })}
        </div>
      )}

      {/* 終態更新二次確認彈窗 */}
      <ConfirmDialog
        open={pendingChange !== null}
        loading={statusUpdating}
        title={
          pendingChange
            ? TERMINAL_ACTION_META[pendingChange.targetStatus].title
            : ''
        }
        message={
          pendingChange
            ? `訂單編號：#${pendingChange.booking.BookingID}（訂購人：${pendingChange.booking.UserName} / ${pendingChange.booking.Email}）\n目標終態：${statusLabel(pendingChange.targetStatus)}（${pendingChange.targetStatus}）\n\n注意：終態更新送出後不可逆（無法改回有效 Confirmed 或轉為其他終態），系統僅會更新此訂單下目前仍為 Confirmed 的 ${pendingChange.booking.ActiveTickets} 張車票，已取消之歷史票券將保留原狀態。`
            : ''
        }
        confirmText="確認更新終態"
        onConfirm={() => void handleConfirmStatusChange()}
        onCancel={() => !statusUpdating && setPendingChange(null)}
      />
    </div>
  );
}

function KpiCard({
  label,
  value,
  hint,
  accent,
}: {
  label: string;
  value: string;
  hint: string;
  accent?: boolean;
}) {
  return (
    <div
      className={`rounded-2xl border p-5 shadow-sm ${
        accent
          ? 'border-hsr-orange-border bg-hsr-orange-light/50'
          : 'border-gray-200 bg-white'
      }`}
    >
      <div className="text-xs font-semibold text-gray-500">{label}</div>
      <div
        className={`mt-1.5 text-2xl font-extrabold tabular-nums ${
          accent ? 'text-hsr-orange' : 'text-gray-900'
        }`}
      >
        {value}
      </div>
      <div className="mt-1 text-xs text-gray-500">{hint}</div>
    </div>
  );
}

function StatusCountBox({
  status,
  count,
  dotClass,
}: {
  status: BookingStatus;
  count: number;
  dotClass: string;
}) {
  return (
    <div className="rounded-xl border border-gray-100 bg-gray-50 p-3">
      <div className="flex items-center gap-1.5 text-xs font-medium text-gray-600">
        <span className={`h-2.5 w-2.5 rounded-full ${dotClass}`} />
        {statusLabel(status)}（{status}）
      </div>
      <div className="mt-1 text-xl font-bold tabular-nums text-gray-900">
        {count}
      </div>
    </div>
  );
}
