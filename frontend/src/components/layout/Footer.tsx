import { useCallback, useEffect, useState } from 'react';
import { Activity, RefreshCw } from 'lucide-react';
import { getHealth } from '../../api';
import type { HealthResponse } from '../../types';

export const HEALTH_REFRESH_EVENT = 'hsr:health-refresh';

/** 通知頁尾重新查詢 /api/health（例如 AI 對話後或管理員切換 AI 開關後） */
export function notifyHealthRefresh(): void {
  if (typeof window !== 'undefined') {
    window.dispatchEvent(new CustomEvent(HEALTH_REFRESH_EVENT));
  }
}

type HealthState =
  | { kind: 'loading' }
  | { kind: 'ok'; data: HealthResponse }
  | { kind: 'error' };

/**
 * 全站共用頁尾
 * - 固定標示「課堂模擬系統，非台灣高鐵官網，無真實金流與扣款」。
 * - 顯示 /api/health 即時連線狀態與 AI 開關／當日額度。
 */
export function Footer() {
  const [health, setHealth] = useState<HealthState>({ kind: 'loading' });

  const checkHealth = useCallback(async () => {
    setHealth({ kind: 'loading' });
    try {
      const data = await getHealth();
      setHealth({ kind: 'ok', data });
    } catch {
      setHealth({ kind: 'error' });
    }
  }, []);

  useEffect(() => {
    void checkHealth();
    const handler = () => {
      void checkHealth();
    };
    window.addEventListener(HEALTH_REFRESH_EVENT, handler);
    return () => window.removeEventListener(HEALTH_REFRESH_EVENT, handler);
  }, [checkHealth]);

  return (
    <footer className="border-t border-gray-200 bg-white text-sm text-gray-600">
      <div className="mx-auto flex max-w-7xl flex-col gap-3 px-4 py-5 sm:flex-row sm:items-center sm:justify-between sm:px-6 lg:px-8">
        {/* 法定模擬系統聲明（嚴禁省略） */}
        <div className="space-y-1">
          <p className="font-semibold text-gray-900">
            課堂模擬系統，非台灣高鐵官網，無真實金流與扣款
          </p>
          <p className="text-xs text-gray-500">
            高鐵線上訂票系統 V2｜模擬營運期間：2026-12-01～2026-12-31（動態載自後端）
          </p>
        </div>

        {/* 後端 /api/health 連線狀態 */}
        <div className="flex flex-wrap items-center gap-2 text-xs">
          {health.kind === 'loading' && (
            <span className="inline-flex items-center gap-1.5 rounded-full bg-gray-100 px-3 py-1 font-medium text-gray-600">
              <Activity className="h-3.5 w-3.5 animate-pulse" />
              系統連線檢查中…
            </span>
          )}

          {health.kind === 'ok' && (
            <>
              <span className="inline-flex items-center gap-1.5 rounded-full bg-emerald-50 px-3 py-1 font-medium text-emerald-700 ring-1 ring-emerald-200">
                <span className="h-2 w-2 rounded-full bg-emerald-500" />
                系統連線正常（{health.data.Database}）
              </span>
              <span
                className={
                  health.data.LLMEnabled
                    ? 'inline-flex items-center gap-1 rounded-full bg-hsr-orange-light px-2.5 py-1 font-medium text-hsr-orange ring-1 ring-hsr-orange-border'
                    : 'inline-flex items-center gap-1 rounded-full bg-gray-100 px-2.5 py-1 font-medium text-gray-600'
                }
                title="AI 關閉時不影響一般班次查詢與訂票功能"
              >
                AI：{health.data.LLMEnabled ? '啟用' : '已暫停'}（
                {health.data.DailyLLMUsage}/{health.data.DailyLLMLimit}）
              </span>
            </>
          )}

          {health.kind === 'error' && (
            <span className="inline-flex items-center gap-1.5 rounded-full bg-red-50 px-3 py-1 font-medium text-red-700 ring-1 ring-red-200">
              <span className="h-2 w-2 rounded-full bg-red-500" />
              後端連線異常（請確認 127.0.0.1:5000）
            </span>
          )}

          <button
            type="button"
            onClick={() => void checkHealth()}
            disabled={health.kind === 'loading'}
            className="inline-flex cursor-pointer items-center gap-1 rounded-lg border border-gray-300 bg-white px-2.5 py-1 font-medium text-gray-700 transition-colors hover:bg-gray-50 disabled:cursor-not-allowed disabled:opacity-50"
            aria-label="重新檢查系統連線狀態"
          >
            <RefreshCw
              className={`h-3.5 w-3.5 ${health.kind === 'loading' ? 'animate-spin' : ''}`}
            />
            重新整理
          </button>
        </div>
      </div>
    </footer>
  );
}
