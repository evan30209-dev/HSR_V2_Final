import { useCallback, useEffect, useRef, useState, type FormEvent } from 'react';
import { Link } from 'react-router-dom';
import {
  ArrowRight,
  CalendarDays,
  Clock,
  HelpCircle,
  Loader2,
  RefreshCw,
  Send,
  ShieldAlert,
  Sparkles,
  TrainFront,
} from 'lucide-react';
import { chatWithAi, getHealth, isApiError } from '../api';
import { notifyHealthRefresh } from '../components/layout/Footer';
import { Alert } from '../components/ui/Alert';
import { getErrorMessage } from '../lib/errors';
import {
  formatDuration,
  formatDurationFull,
  formatMoney,
  isoToTime,
  serviceTypeBadgeClass,
} from '../lib/format';
import type {
  AiChatData,
  AiIntent,
  AiStatus,
  AiTripCandidate,
  HealthResponse,
} from '../types';

const MAX_MESSAGE_LENGTH = 300;

/** 4 顆 12 月課堂展示快捷範例 */
const QUICK_EXAMPLES: readonly string[] = [
  '2026-12-30 台北到台中，我想搭車程最短的車',
  '2026-12-30 台北到台中，最便宜的車',
  '2026-12-30 台北到苗栗',
  '2027-01-01 台北到台中',
];

const STATUS_META: Record<
  AiStatus,
  { label: string; badgeClass: string }
> = {
  recommended: {
    label: '已推薦班次',
    badgeClass: 'bg-emerald-50 text-emerald-700 ring-emerald-200',
  },
  no_service: {
    label: '查無可用班次',
    badgeClass: 'bg-amber-50 text-amber-700 ring-amber-200',
  },
  clarify: {
    label: '請補充查詢條件',
    badgeClass: 'bg-sky-50 text-sky-700 ring-sky-200',
  },
  help: {
    label: '查詢說明',
    badgeClass: 'bg-indigo-50 text-indigo-700 ring-indigo-200',
  },
  unsupported: {
    label: '不支援的操作',
    badgeClass: 'bg-gray-100 text-gray-700 ring-gray-300',
  },
};

const INTENT_LABEL: Record<AiIntent, string> = {
  fastest: '最短車程',
  earliest: '最早出發',
  latest: '最晚出發',
  cheapest: '最低票價',
  most_seats: '最多空位',
};

function buildSeatsUrl(trip: AiTripCandidate): string {
  const params = new URLSearchParams({
    trip_id: String(trip.TripID),
    origin_id: String(trip.OriginStationID),
    destination_id: String(trip.DestinationStationID),
    date: trip.ServiceDate,
  });
  return `/seats?${params.toString()}`;
}

/** Gemini AI 智慧助理頁（公開免登入，單輪查詢，純文字渲染） */
export function AiAssistantPage() {
  const [health, setHealth] = useState<HealthResponse | null>(null);
  const [healthLoading, setHealthLoading] = useState(true);
  const [healthError, setHealthError] = useState(false);

  const [message, setMessage] = useState('');
  const [submitting, setSubmitting] = useState(false);
  const [formError, setFormError] = useState<string | null>(null);
  const [apiError, setApiError] = useState<{
    code: string;
    text: string;
    canRetry: boolean;
  } | null>(null);

  const [lastQuery, setLastQuery] = useState<string | null>(null);
  const [result, setResult] = useState<AiChatData | null>(null);
  // 若呼叫時收到 503 LLM_DISABLED，立即鎖定按鈕直到重新檢查為啟用
  const [disabledByServer, setDisabledByServer] = useState(false);

  const inputRef = useRef<HTMLTextAreaElement | null>(null);

  const loadHealth = useCallback(async () => {
    setHealthLoading(true);
    setHealthError(false);
    try {
      const data = await getHealth(); // flat 物件
      setHealth(data);
      setDisabledByServer(!data.LLMEnabled);
    } catch {
      setHealthError(true);
    } finally {
      setHealthLoading(false);
    }
  }, []);

  useEffect(() => {
    void loadHealth();
  }, [loadHealth]);

  const llmEnabled = health ? health.LLMEnabled && !disabledByServer : !disabledByServer;
  const trimmedLength = message.trim().length;

  const handleSelectExample = (example: string) => {
    if (submitting) return;
    setMessage(example);
    setFormError(null);
    setApiError(null);
    inputRef.current?.focus();
  };

  const handleSubmit = async (e: FormEvent) => {
    e.preventDefault();
    if (submitting || !llmEnabled) return;

    setFormError(null);
    setApiError(null);

    const trimmed = message.trim();
    if (trimmed.length < 1 || message.length > MAX_MESSAGE_LENGTH) {
      setFormError(`請輸入 1–${MAX_MESSAGE_LENGTH} 字元的班次查詢需求`);
      return;
    }

    setSubmitting(true);
    setLastQuery(trimmed);
    try {
      // POST /api/ai/chat 回傳 ok/data 物件，且 skipAuth: true 不夾帶 token
      const res = await chatWithAi({ message: trimmed });
      setResult(res.data);
    } catch (err) {
      setResult(null);
      if (isApiError(err)) {
        if (err.status === 503 && err.code === 'LLM_DISABLED') {
          setDisabledByServer(true);
        }
        const canRetry =
          err.code === 'LLM_BUSY' ||
          err.code === 'LLM_QUOTA' ||
          err.code === 'LLM_NETWORK' ||
          err.code === 'LLM_UPSTREAM' ||
          err.code === 'LLM_BAD_RESPONSE' ||
          err.status === 502;
        setApiError({
          code: err.code,
          text: getErrorMessage(err),
          canRetry,
        });
      } else {
        setApiError({
          code: 'UNKNOWN',
          text: getErrorMessage(err),
          canRetry: false,
        });
      }
    } finally {
      setSubmitting(false);
      // 上游成功或失敗皆可能計入當日嘗試次數，靜默同步本頁與頁尾健康狀態（不自動重試 AI）
      void loadHealth();
      notifyHealthRefresh();
    }
  };

  return (
    <div className="space-y-6">
      {/* 頁首與 AI 狀態列 */}
      <header className="flex flex-col gap-3 sm:flex-row sm:items-end sm:justify-between">
        <div>
          <div className="inline-flex items-center gap-1.5 rounded-full bg-hsr-orange-light px-3 py-1 text-xs font-semibold text-hsr-orange ring-1 ring-hsr-orange-border">
            <Sparkles className="h-3.5 w-3.5" />
            Gemini 智慧班次推薦（公開免登入）
          </div>
          <h1 className="mt-2 text-2xl font-bold text-gray-900">
            AI 智慧助理
          </h1>
          <p className="mt-1 text-sm text-gray-600">
            以單句自然語言查詢模擬高鐵班次（單輪查詢、無多輪對話記憶，不會代為訂票或扣款）。
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          {health && (
            <div
              className={`inline-flex items-center gap-2 rounded-xl border px-3.5 py-2 text-xs font-medium ${
                llmEnabled
                  ? 'border-emerald-200 bg-emerald-50 text-emerald-800'
                  : 'border-gray-300 bg-gray-100 text-gray-700'
              }`}
            >
              <span
                className={`h-2 w-2 rounded-full ${
                  llmEnabled ? 'bg-emerald-500' : 'bg-gray-400'
                }`}
              />
              <span>AI 服務：{llmEnabled ? '啟用中' : '已暫停'}</span>
              <span className="text-gray-400">|</span>
              <span>
                當日用量：{health.DailyLLMUsage} / {health.DailyLLMLimit}
              </span>
            </div>
          )}

          {healthError && (
            <span className="rounded-xl border border-red-200 bg-red-50 px-3 py-2 text-xs font-medium text-red-700">
              無法取得 AI 狀態
            </span>
          )}

          <button
            type="button"
            onClick={() => void loadHealth()}
            disabled={healthLoading || submitting}
            className="inline-flex cursor-pointer items-center gap-1.5 rounded-xl border border-gray-300 bg-white px-3 py-2 text-xs font-medium text-gray-700 hover:bg-gray-50 disabled:cursor-not-allowed disabled:opacity-50"
          >
            <RefreshCw
              className={`h-3.5 w-3.5 ${healthLoading ? 'animate-spin' : ''}`}
            />
            更新額度
          </button>

          <Link
            to="/"
            className="inline-flex items-center gap-1.5 rounded-xl border border-gray-300 bg-white px-3.5 py-2 text-xs font-semibold text-gray-800 hover:bg-gray-50"
          >
            前往一般班次查詢
          </Link>
        </div>
      </header>

      {/* 隱私與使用須知 */}
      <section className="flex items-start gap-2.5 rounded-2xl border border-hsr-orange-border bg-hsr-orange-light/60 px-4 py-3.5 text-sm text-gray-800">
        <ShieldAlert className="mt-0.5 h-4 w-4 shrink-0 text-hsr-orange" />
        <div className="space-y-0.5 text-xs leading-relaxed sm:text-sm">
          <p className="font-semibold text-gray-900">
            個資與安全提醒：請勿輸入真實姓名、身分證字號、電話、密碼、信用卡或訂單編號等私人資料。
          </p>
          <p className="text-gray-700">
            所有推薦車次、時刻與票價皆由後端模擬 SQL 資料庫實際查詢產生（僅推薦尚有標準車廂空位之班次），正式座位仍以選位訂票當下交易為準。
          </p>
        </div>
      </section>

      {/* AI 停用提示 */}
      {!llmEnabled && (
        <Alert kind="warning">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <span>
              目前 Gemini AI 助理服務處於暫停狀態（<code className="text-xs">LLMEnabled = false</code>），已停用 AI 送出按鈕；一般班次查詢與訂票功能不受影響。
            </span>
            <Link
              to="/"
              className="shrink-0 rounded-lg bg-hsr-orange px-3.5 py-1.5 text-xs font-semibold text-white hover:bg-hsr-orange-hover"
            >
              改用一般班次查詢
            </Link>
          </div>
        </Alert>
      )}

      {/* 查詢輸入表單與 4 顆快捷範例 */}
      <section className="rounded-2xl border border-gray-200 bg-white p-6 shadow-sm">
        <div>
          <div className="text-xs font-semibold text-gray-600">
            12 月快捷範例（點擊帶入問題）：
          </div>
          <div className="mt-2 flex flex-wrap gap-2">
            {QUICK_EXAMPLES.map((ex) => (
              <button
                key={ex}
                type="button"
                disabled={submitting}
                onClick={() => handleSelectExample(ex)}
                className="cursor-pointer rounded-full border border-gray-300 bg-gray-50 px-3 py-1.5 text-left text-xs font-medium text-gray-700 transition-colors hover:border-hsr-orange hover:bg-hsr-orange-light hover:text-hsr-orange disabled:cursor-not-allowed disabled:opacity-50"
              >
                {ex}
              </button>
            ))}
          </div>
        </div>

        <form onSubmit={handleSubmit} className="mt-4 space-y-3">
          <div>
            <div className="mb-1 flex items-center justify-between">
              <label
                htmlFor="ai-message"
                className="text-sm font-semibold text-gray-800"
              >
                輸入您的乘車需求（單輪 1–300 字）
              </label>
              <span
                className={`text-xs tabular-nums ${
                  message.length > MAX_MESSAGE_LENGTH
                    ? 'font-semibold text-red-600'
                    : 'text-gray-500'
                }`}
              >
                {message.length} / {MAX_MESSAGE_LENGTH}
              </span>
            </div>
            <textarea
              id="ai-message"
              ref={inputRef}
              rows={3}
              maxLength={MAX_MESSAGE_LENGTH}
              value={message}
              disabled={submitting || !llmEnabled}
              onChange={(e) => {
                setMessage(e.target.value);
                if (formError) setFormError(null);
              }}
              placeholder={
                llmEnabled
                  ? '例如：2026-12-30 台北到台中，我想搭車程最短的車'
                  : '目前 AI 智慧助理已暫停服務，請改用一般班次查詢'
              }
              className="w-full rounded-xl border border-gray-300 px-3.5 py-2.5 text-sm focus:border-hsr-orange focus:outline-none focus:ring-2 focus:ring-hsr-orange/30 disabled:cursor-not-allowed disabled:bg-gray-100"
            />
          </div>

          {formError && <Alert kind="error">{formError}</Alert>}

          <div className="flex flex-wrap items-center justify-between gap-3">
            <span className="text-xs text-gray-500">
              支援偏好：最短車程、最早出發、最晚出發、最低票價、最多空位（未指定日期預設採最早模擬日）。
            </span>
            <button
              type="submit"
              disabled={
                submitting ||
                !llmEnabled ||
                trimmedLength < 1 ||
                message.length > MAX_MESSAGE_LENGTH
              }
              className="inline-flex cursor-pointer items-center gap-2 rounded-xl bg-hsr-orange px-5 py-2.5 text-sm font-semibold text-white transition-colors hover:bg-hsr-orange-hover disabled:cursor-not-allowed disabled:opacity-55"
            >
              {submitting ? (
                <Loader2 className="h-4 w-4 animate-spin" />
              ) : (
                <Send className="h-4 w-4" />
              )}
              {submitting ? 'AI 查詢分析中…' : '送出查詢'}
            </button>
          </div>
        </form>
      </section>

      {/* API 錯誤提示（429 / 502 / 503 等，不自動無限重試） */}
      {apiError && (
        <Alert kind="error">
          <div className="space-y-2">
            <div className="font-semibold">
              查詢未能完成（錯誤碼：{apiError.code}）
            </div>
            <p>{apiError.text}</p>
            <div className="flex flex-wrap items-center gap-2 pt-1">
              <Link
                to="/"
                className="inline-flex items-center gap-1 rounded-lg bg-hsr-orange px-3 py-1.5 text-xs font-semibold text-white hover:bg-hsr-orange-hover"
              >
                改用一般班次查詢
              </Link>
              {apiError.canRetry && (
                <span className="text-xs text-red-700">
                  此為暫時性忙碌或上游狀況，您可稍候幾秒後手動點擊「送出查詢」重試（系統不會自動重複送出）。
                </span>
              )}
            </div>
          </div>
        </Alert>
      )}

      {/* AI 回覆結果區（Reply 與 Notice 嚴格以純文字呈現） */}
      {result && (
        <section className="space-y-4 rounded-2xl border border-gray-200 bg-white p-6 shadow-sm">
          <div className="flex flex-wrap items-center justify-between gap-2 border-b border-gray-100 pb-4">
            <div className="flex flex-wrap items-center gap-2">
              <span
                className={`rounded-full px-2.5 py-0.5 text-xs font-semibold ring-1 ring-inset ${
                  STATUS_META[result.Status]?.badgeClass ??
                  'bg-gray-100 text-gray-700 ring-gray-300'
                }`}
              >
                {STATUS_META[result.Status]?.label ?? result.Status}
              </span>

              {(result.Preference || result.Intent) && (
                <span className="rounded-full bg-hsr-orange-light px-2.5 py-0.5 text-xs font-medium text-hsr-orange">
                  偏好：
                  {result.Preference ??
                    (result.Intent ? INTENT_LABEL[result.Intent] : '')}
                </span>
              )}

              {result.OriginStation && result.DestinationStation && (
                <span className="rounded-full bg-gray-100 px-2.5 py-0.5 text-xs font-medium text-gray-700">
                  {result.OriginStation} → {result.DestinationStation}
                </span>
              )}

              {result.ServiceDate && (
                <span className="rounded-full bg-gray-100 px-2.5 py-0.5 text-xs font-medium text-gray-700">
                  日期：{result.ServiceDate}
                </span>
              )}
            </div>

            <div className="text-[11px] text-gray-400">
              模型：{result.Model}｜資料源：{result.Source}
            </div>
          </div>

          {lastQuery && (
            <div className="text-xs text-gray-500">
              查詢內容：<span className="font-medium text-gray-700">{lastQuery}</span>
            </div>
          )}

          {/* 純文字 Reply */}
          <div className="rounded-xl bg-gray-50 p-4 text-sm leading-relaxed whitespace-pre-line text-gray-900">
            {result.Reply}
          </div>

          {/* Status === 'recommended'：首選推薦卡片 + 候選清單 */}
          {result.Status === 'recommended' && result.Recommendation && (
            <div className="space-y-4 pt-1">
              <RecommendedTripCard trip={result.Recommendation} />

              {result.Candidates.length > 0 && (
                <div className="space-y-2.5">
                  <h3 className="text-sm font-bold text-gray-800">
                    符合條件候選班次（共 {result.Candidates.length} 班）
                  </h3>
                  <div className="space-y-2">
                    {result.Candidates.map((cand) => {
                      const isPrimary =
                        cand.TripID === result.Recommendation?.TripID;
                      const mins = cand.TravelMinutes ?? cand.DurationMinutes;
                      return (
                        <div
                          key={cand.TripID}
                          className={`flex flex-col gap-3 rounded-xl border p-4 sm:flex-row sm:items-center sm:justify-between ${
                            isPrimary
                              ? 'border-hsr-orange-border bg-hsr-orange-light/40'
                              : 'border-gray-200 bg-white'
                          }`}
                        >
                          <div className="space-y-1">
                            <div className="flex flex-wrap items-center gap-2">
                              <span className="text-lg font-bold tabular-nums text-hsr-iron">
                                {cand.TrainNumber}
                              </span>
                              <span
                                className={`rounded-full px-2 py-0.5 text-xs font-semibold ${serviceTypeBadgeClass(cand.ServiceType)}`}
                              >
                                {cand.ServiceType}
                              </span>
                              {isPrimary && (
                                <span className="rounded-full bg-hsr-orange px-2 py-0.5 text-[11px] font-semibold text-white">
                                  首選推薦
                                </span>
                              )}
                              <span className="text-xs text-gray-500">
                                {cand.ServiceDate}｜停靠 {cand.StopCount} 站
                              </span>
                            </div>
                            <div className="text-sm font-medium text-gray-800">
                              {cand.OriginStation} {isoToTime(cand.DepartureTime)}{' '}
                              → {cand.DestinationStation}{' '}
                              {isoToTime(cand.ArrivalTime)}
                              <span className="ml-2 text-xs font-normal text-gray-500">
                                （車程 {formatDuration(mins)}）
                              </span>
                            </div>
                            <div className="text-xs text-gray-600">
                              標準 {formatMoney(cand.StandardPrice)}｜商務{' '}
                              {formatMoney(cand.BusinessPrice)}｜標準空位{' '}
                              {cand.AvailableStandardSeats} 席（全車{' '}
                              {cand.AvailableSeats} 席）
                            </div>
                          </div>

                          <Link
                            to={buildSeatsUrl(cand)}
                            className="inline-flex shrink-0 items-center justify-center gap-1.5 rounded-lg border border-hsr-orange bg-white px-3.5 py-2 text-xs font-semibold text-hsr-orange transition-colors hover:bg-hsr-orange hover:text-white"
                          >
                            前往選位
                            <ArrowRight className="h-3.5 w-3.5" />
                          </Link>
                        </div>
                      );
                    })}
                  </div>
                </div>
              )}
            </div>
          )}

          {/* Status === 'no_service' */}
          {result.Status === 'no_service' && (
            <div className="space-y-3 rounded-xl border border-amber-200 bg-amber-50/70 p-4 text-sm text-amber-900">
              <div className="font-semibold">
                指定日期或區間目前無可用模擬班次（或標準車廂已無空位）。
              </div>
              {result.AvailableDates.length > 0 && (
                <div>
                  <div className="mb-1.5 flex items-center gap-1.5 text-xs font-medium text-amber-800">
                    <CalendarDays className="h-3.5 w-3.5" />
                    系統可查詢之模擬營運日期參考：
                  </div>
                  <div className="flex flex-wrap gap-1.5">
                    {result.AvailableDates.map((d) => (
                      <span
                        key={d}
                        className="rounded-md bg-white px-2 py-0.5 text-xs font-mono text-amber-900 ring-1 ring-amber-200"
                      >
                        {d}
                      </span>
                    ))}
                  </div>
                </div>
              )}
              <div>
                <Link
                  to="/"
                  className="inline-flex items-center gap-1.5 rounded-lg bg-hsr-orange px-3.5 py-1.5 text-xs font-semibold text-white hover:bg-hsr-orange-hover"
                >
                  前往一般班次查詢檢視完整時刻表
                </Link>
              </div>
            </div>
          )}

          {/* Status === 'clarify' */}
          {result.Status === 'clarify' && (
            <div className="space-y-2 rounded-xl border border-sky-200 bg-sky-50/70 p-4 text-xs text-sky-900 sm:text-sm">
              <div className="font-semibold">
                建議於單次訊息中同時包含「起站」、「訖站」與「2026-12 模擬乘車日期」：
              </div>
              <p className="text-sky-800">
                例如：「2026-12-30 台北到左營，最晚出發的車」或點擊上方快捷範例修改後再送出。
              </p>
              {result.AvailableDates.length > 0 && (
                <p className="text-xs text-sky-700">
                  可查詢模擬日期：{result.AvailableDates.join('、')}
                </p>
              )}
            </div>
          )}

          {/* Status === 'help' 或 'unsupported' */}
          {(result.Status === 'help' || result.Status === 'unsupported') && (
            <div className="space-y-2.5 rounded-xl border border-gray-200 bg-gray-50 p-4 text-xs text-gray-700 sm:text-sm">
              <div className="flex items-center gap-1.5 font-semibold text-gray-900">
                <HelpCircle className="h-4 w-4 text-hsr-orange" />
                AI 助理服務範圍說明
              </div>
              <p>
                本助理僅提供模擬班次查詢與推薦（南港～左營 12 站，2026-12 模擬營運日），不支援代為訂票、線上付款或取消訂單。
              </p>
              <div className="flex flex-wrap gap-2 pt-1">
                <Link
                  to="/"
                  className="rounded-lg bg-hsr-orange px-3 py-1.5 text-xs font-semibold text-white hover:bg-hsr-orange-hover"
                >
                  一般班次查詢
                </Link>
                <Link
                  to="/bookings"
                  className="rounded-lg border border-gray-300 bg-white px-3 py-1.5 text-xs font-medium text-gray-700 hover:bg-gray-100"
                >
                  前往我的訂單辦理退票
                </Link>
              </div>
            </div>
          )}

          {/* 純文字 Notice */}
          {result.Notice && (
            <p className="border-t border-gray-100 pt-3 text-xs whitespace-pre-line text-gray-500">
              {result.Notice}
            </p>
          )}
        </section>
      )}
    </div>
  );
}

/** 高亮首選推薦班次卡片與一鍵跳轉選位按鈕 */
function RecommendedTripCard({ trip }: { trip: AiTripCandidate }) {
  const mins = trip.TravelMinutes ?? trip.DurationMinutes;
  return (
    <div className="rounded-2xl border-2 border-hsr-orange bg-gradient-to-br from-hsr-orange-light/80 via-white to-white p-5 shadow-xs">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <span className="inline-flex items-center gap-1.5 rounded-full bg-hsr-orange px-3 py-1 text-xs font-bold text-white">
          <Sparkles className="h-3.5 w-3.5" />
          AI 首選推薦車次
        </span>
        <span className="text-xs font-medium text-gray-600">
          乘車日期：{trip.ServiceDate}｜停靠 {trip.StopCount} 站
        </span>
      </div>

      <div className="mt-4 grid gap-4 md:grid-cols-[auto_1fr_auto] md:items-center">
        <div className="flex items-center gap-2.5 md:block">
          <div className="flex items-center gap-1.5 text-2xl font-extrabold tabular-nums text-hsr-iron">
            <TrainFront className="h-5 w-5 text-hsr-orange" />
            {trip.TrainNumber}
          </div>
          <span
            className={`mt-1 inline-block rounded-full px-2.5 py-0.5 text-xs font-semibold ${serviceTypeBadgeClass(trip.ServiceType)}`}
          >
            {trip.ServiceType}
          </span>
        </div>

        <div className="flex items-center gap-4">
          <div className="text-center">
            <div className="text-2xl font-bold tabular-nums text-gray-900">
              {isoToTime(trip.DepartureTime)}
            </div>
            <div className="text-xs font-medium text-gray-600">
              {trip.OriginStation}
            </div>
          </div>
          <div className="flex flex-1 flex-col items-center text-xs text-gray-500">
            <Clock className="mb-0.5 h-3.5 w-3.5 text-hsr-orange" />
            {formatDurationFull(mins)}
            <div className="mt-1 h-0.5 w-full bg-hsr-orange/40" />
          </div>
          <div className="text-center">
            <div className="text-2xl font-bold tabular-nums text-gray-900">
              {isoToTime(trip.ArrivalTime)}
            </div>
            <div className="text-xs font-medium text-gray-600">
              {trip.DestinationStation}
            </div>
          </div>
        </div>

        <div className="space-y-2 md:w-60">
          <div className="grid grid-cols-2 gap-2 text-center text-xs">
            <div className="rounded-lg border border-gray-200 bg-white p-2">
              <div className="text-gray-500">標準車廂</div>
              <div className="mt-0.5 text-sm font-bold text-gray-900">
                {formatMoney(trip.StandardPrice)}
              </div>
            </div>
            <div className="rounded-lg border border-hsr-orange-border bg-white p-2">
              <div className="text-gray-500">商務車廂</div>
              <div className="mt-0.5 text-sm font-bold text-hsr-orange">
                {formatMoney(trip.BusinessPrice)}
              </div>
            </div>
          </div>

          <div className="flex items-center justify-between text-xs text-gray-600">
            <span>標準空位 {trip.AvailableStandardSeats} 席</span>
            <span>全車空位 {trip.AvailableSeats} 席</span>
          </div>

          <Link
            to={buildSeatsUrl(trip)}
            className="flex w-full items-center justify-center gap-1.5 rounded-xl bg-hsr-orange px-4 py-2.5 text-sm font-bold text-white shadow-xs transition-colors hover:bg-hsr-orange-hover"
          >
            一鍵前往選位訂票
            <ArrowRight className="h-4 w-4" />
          </Link>
        </div>
      </div>
    </div>
  );
}
