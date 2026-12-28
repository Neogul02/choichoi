'use client';

import { useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import { fetchPopupMaterialCost, setPopupMaterialCost } from '@/app/actions/popupCosts';
import { showMsg } from '@/lib/toast';
import { fetchPopupLaborCost } from '@/app/actions/payroll';
import { popupProfit } from '@/lib/popupProfit';
import { feePercentOf } from '@/lib/popupSettlement';
import { salesSourceLabel } from '@/lib/salesSource';
import { formatPrice } from '@/lib/utils';
import type { DailySalesItem } from '@/types/api';
import type { PopupEvent } from '@/types/database';

const won = (n: number) => `${n < 0 ? '−' : ''}₩${formatPrice(Math.abs(n))}`;

/** 팝업 하나로 지금까지 얼마 남았는지 — 매출 − 수수료 − 캐셔 인건비 − 재료비 */
export default function PopupProfitCard({ popup, dailySales }: { popup: PopupEvent; dailySales: DailySalesItem[] }) {
  const labor = useQuery({
    queryKey: ['popup-labor-cost', popup.id],
    queryFn: async () => {
      const r = await fetchPopupLaborCost(popup.id);
      if (!r.success || !r.data) throw new Error(r.error ?? '인건비를 불러오지 못했습니다');
      return r.data;
    },
  });

  const material = useQuery({
    queryKey: ['popup-material-cost', popup.id],
    queryFn: async () => {
      const r = await fetchPopupMaterialCost(popup.id);
      if (!r.success || !r.data) throw new Error(r.error ?? '재료비를 불러오지 못했습니다');
      return r.data;
    },
  });
  const [draft, setDraft] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);
  const saveMaterial = async () => {
    if (draft == null) return;
    setSaving(true);
    const r = await setPopupMaterialCost(popup.id, draft === '' ? null : Number(draft));
    if (r.success) await material.refetch();
    setSaving(false);
    if (!r.success) { showMsg(r.error ?? '저장하지 못했어요'); return; }
    setDraft(null);
    showMsg('재료비를 저장했어요');
  };

  const soldDays = dailySales.filter(d => d.revenue > 0);
  const revenue = dailySales.reduce((s, d) => s + d.revenue, 0);
  const feePercent = feePercentOf(popup);
  const source = salesSourceLabel(soldDays.filter(d => d.corrected).length, soldDays.length);
  const p = labor.data ? popupProfit(revenue, feePercent, labor.data.cost, material.data?.cost ?? 0) : null;

  const rows = [
    { label: '매출', note: source, value: won(revenue) },
    { label: '수수료', note: feePercent != null ? `${feePercent}%` : '설정에서 수수료를 입력하면 빼 드려요', value: p?.fee != null ? won(-p.fee) : feePercent != null ? '' : '미설정' },
    {
      label: '캐셔 인건비',
      note: labor.data ? `${labor.data.hours}시간, 수당·공제 전${labor.data.missingRate.length > 0 ? ` · 시급이 없는 ${labor.data.missingRate.join(', ')} 빠짐` : ''}` : '',
      value: p ? won(-p.labor) : '',
    },
  ];

  return (
    <section aria-label="팝업 손익" className="mb-3 rounded-xl border border-hairline bg-canvas p-3">
      <div className="flex flex-wrap items-baseline justify-between gap-x-3">
        <h4 className="m-0 text-sm font-bold text-ink-secondary">지금까지 남은 돈</h4>
        {labor.isError
          ? <button type="button" onClick={() => void labor.refetch()} className="border-none bg-transparent p-0 text-[12px] font-semibold text-primary-700 cursor-pointer">인건비를 못 불러왔어요. 다시 시도</button>
          : p
            ? <span className={`text-[20px] font-extrabold tabular-nums ${p.left < 0 ? 'text-danger' : 'text-primary-700'}`}>
                {won(p.left)}
                {p.ratio != null && <span className="ml-1.5 text-[12px] font-semibold text-ink-muted">매출의 {Math.round(p.ratio * 100)}%</span>}
              </span>
            : <span className="h-[30px] w-32 rounded skeleton" />}
      </div>
      <dl className="m-0 mt-2">
        {rows.map(r => (
          <div key={r.label} className="flex items-baseline justify-between gap-3 border-t border-hairline py-1.5">
            <dt className="min-w-0 text-[12px] text-ink-secondary break-keep">{r.label} <span className="text-[11px] text-ink-faint">{r.note}</span></dt>
            <dd className="m-0 shrink-0 text-[13px] font-bold tabular-nums text-ink">{r.value}</dd>
          </div>
        ))}
        {material.data?.available && (
          <div className="flex items-center justify-between gap-3 border-t border-hairline py-1.5">
            <dt className="min-w-0 text-[12px] text-ink-secondary break-keep">재료비 <span className="text-[11px] text-ink-faint">팝업 전체 금액</span></dt>
            <dd className="m-0 flex shrink-0 items-center gap-1.5">
              {draft == null ? (
                <button type="button" onClick={() => setDraft(material.data.cost?.toString() ?? '')} className="min-h-8 border-none bg-transparent p-0 text-[13px] font-bold tabular-nums text-primary-700 cursor-pointer">
                  {material.data.cost != null ? won(-material.data.cost) : '입력'}
                </button>
              ) : (
                <form className="flex items-center gap-1.5" onSubmit={e => { e.preventDefault(); void saveMaterial(); }}>
                  <input autoFocus inputMode="numeric" aria-label="재료비" value={draft ? formatPrice(Number(draft)) : ''} placeholder="0"
                    onChange={e => setDraft(e.target.value.replace(/\D/g, '').slice(0, 9))}
                    className="h-9 w-28 rounded-lg border border-hairline bg-canvas px-2 text-right text-[16px] tabular-nums outline-none focus:border-primary-700" />
                  <button type="submit" disabled={saving} className="h-9 rounded-lg border-none bg-primary-700 px-3 text-[13px] font-bold text-white cursor-pointer disabled:opacity-50">저장</button>
                </form>
              )}
            </dd>
          </div>
        )}
      </dl>
      <p className="m-0 border-t border-hairline pt-1.5 text-[11px] text-ink-faint">{material.data?.cost != null ? '주방 인건비는' : '재료비와 주방 인건비는'} 빠져 있어요.</p>
    </section>
  );
}
