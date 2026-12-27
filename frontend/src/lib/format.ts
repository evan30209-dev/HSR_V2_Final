import type { BookingStatus, TicketStatus } from '../types';

/** 將兩位小數金額字串轉為「分」整數，避免浮點誤差 */
export function moneyToCents(value: string): number {
  const n = Number.parseFloat(value);
  return Number.isFinite(n) ? Math.round(n * 100) : 0;
}

/** 將「分」整數格式化為 NT$ 兩位小數字串（僅用於前端預估顯示） */
export function formatCents(cents: number): string {
  return `NT$ ${(cents / 100).toFixed(2)}`;
}

/** 後端金額字串（如 "700.00"）加上 NT$ 前綴，不改動數值 */
export function formatMoney(value: string): string {
  return `NT$ ${value}`;
}

/** ISO 8601 本地時間（YYYY-MM-DDTHH:MM:SS[.fff]）取 HH:MM，不做時區轉換 */
export function isoToTime(iso: string | null | undefined): string {
  if (!iso || iso.length < 16) return '—';
  return iso.slice(11, 16);
}

/** ISO 8601 本地時間取 YYYY-MM-DD */
export function isoToDate(iso: string | null | undefined): string {
  if (!iso || iso.length < 10) return '—';
  return iso.slice(0, 10);
}

/** 車程分鐘數轉「X 小時 Y 分」 */
export function formatDuration(minutes: number): string {
  const h = Math.floor(minutes / 60);
  const m = minutes % 60;
  if (h === 0) return `${m} 分`;
  return m === 0 ? `${h} 小時` : `${h} 小時 ${m} 分`;
}

/** 完整車程文字：< 60 分僅顯示「47 分」；≥ 60 分顯示「X 小時 Y 分（N 分）」 */
export function formatDurationFull(minutes: number): string {
  return minutes < 60 ? formatDuration(minutes) : `${formatDuration(minutes)}（${minutes} 分）`;
}

/** 訂單／車票狀態中文標籤（僅供顯示，送出仍用英文原值） */
export const STATUS_LABEL: Record<BookingStatus, string> = {
  Confirmed: '有效',
  Completed: '已完成',
  Cancelled: '已取消',
  NoShow: '未搭乘',
};

export function statusLabel(status: BookingStatus | TicketStatus): string {
  return STATUS_LABEL[status] ?? status;
}

/** 狀態徽章樣式 */
export function statusBadgeClass(status: BookingStatus | TicketStatus): string {
  switch (status) {
    case 'Confirmed':
      return 'bg-emerald-50 text-emerald-700 ring-emerald-200';
    case 'Completed':
      return 'bg-sky-50 text-sky-700 ring-sky-200';
    case 'Cancelled':
      return 'bg-gray-100 text-gray-600 ring-gray-300';
    case 'NoShow':
      return 'bg-amber-50 text-amber-700 ring-amber-200';
    default:
      return 'bg-gray-100 text-gray-600 ring-gray-300';
  }
}

/** 車種徽章樣式 */
export function serviceTypeBadgeClass(type: string): string {
  switch (type) {
    case '直達':
      return 'bg-hsr-orange text-white';
    case '半直達':
      return 'bg-hsr-iron-muted text-white';
    default:
      return 'bg-gray-200 text-gray-800';
  }
}

/** 將 query 字串解析為正整數，無效則回傳 null */
export function parsePositiveInt(value: string | null): number | null {
  if (!value || !/^\d+$/.test(value)) return null;
  const n = Number(value);
  return Number.isSafeInteger(n) && n > 0 ? n : null;
}
