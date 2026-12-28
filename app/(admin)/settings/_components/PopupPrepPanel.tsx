'use client';

import { useCallback, useEffect, useState } from 'react';
import { useRouter } from 'next/navigation';
import { toast } from 'sonner';
import { copyPopupSetup, fetchPopupPrep } from '@/app/actions/popupSetup';
import { Button, FieldRow, Group, Row, Switch } from '@/components/ios';
import type { PrepItem } from '@/lib/popupPrep';
import type { PopupEvent } from '@/types/database';
import { sheetInputCls } from './SettingsSheet';

const PARTS = [
  ['menu', '메뉴와 가격', '파는 메뉴와 이 팝업에서만 받는 가격'],
  ['shifts', '근무 파트', '시간·필요 인원. 이름이 같은 파트는 건너뛰어요'],
  ['fee', '수수료', '지금 값이 있으면 바꿔요'],
  ['weekend', '주말 요일', '지금 값을 바꿔요'],
] as const;
type Part = (typeof PARTS)[number][0];

const STATE_LABEL: Record<PrepItem['state'], string> = { done: '끝남', todo: '필요', check: '확인' };

/** 오픈 준비 — 아직 끝나지 않은 팝업의 시트에서 빠진 설정을 한눈에 보고, 지난 팝업 설정을 가져온다 */
export default function PopupPrepPanel({ popup, others, onTurnOn, onCopied }: {
  popup: PopupEvent;
  others: PopupEvent[];
  onTurnOn: () => void;
  onCopied: (popup: PopupEvent) => void;
}) {
  const router = useRouter();
  const [items, setItems] = useState<PrepItem[] | null>(null);
  const [failed, setFailed] = useState(false);
  const [picking, setPicking] = useState(false);
  const [sourceId, setSourceId] = useState<number | null>(others[0]?.id ?? null);
  const [parts, setParts] = useState<Record<Part, boolean>>({ menu: true, shifts: true, fee: popup.fee_percent == null, weekend: false });
  const [copying, setCopying] = useState(false);

  const load = useCallback(async () => {
    const r = await fetchPopupPrep(popup.id);
    if (r.success && r.data) { setItems(r.data); setFailed(false); } else setFailed(true);
  }, [popup.id]);
  // 켜기·수수료를 바꾸면 준비 상태도 다시 읽는다
  useEffect(() => { void load(); }, [load, popup.is_active, popup.fee_percent]);

  const copy = async () => {
    if (sourceId == null) return;
    setCopying(true);
    const r = await copyPopupSetup({ targetId: popup.id, sourceId, ...parts });
    setCopying(false);
    if (!r.success || !r.data) { toast.error(`오류: ${r.error}`); return; }
    onCopied(r.data.popup);
    setPicking(false);
    toast.success(r.data.copied.length > 0 ? `${r.data.copied.join(', ')}를 가져왔어요` : '새로 가져올 설정이 없어요');
    void load();
  };

  const left = items?.filter(i => i.state === 'todo').length ?? 0;
  return (
    <>
      <Group
        header={items ? (left > 0 ? `오픈 준비 · ${left}개 남음` : '오픈 준비 · 다 됐어요') : '오픈 준비'}
        footer={picking ? undefined : '메뉴와 가격은 메뉴 탭에서, 파트와 배정은 인사에서 바꿔요.'}
      >
        {failed ? <Row label="준비 상태를 불러오지 못했어요" tone="tint" onClick={() => void load()} sub="눌러서 다시 시도" chevron={false} />
          : !items ? <div role="status" aria-label="오픈 준비 불러오는 중" className="m-3 h-[300px] rounded-lg skeleton" />
          : items.map(item => (
            <Row
              key={item.key}
              label={item.label}
              sub={item.detail}
              value={item.key === 'active' && item.state === 'todo'
                ? <Button variant="plain" className="min-h-11 -my-2 px-2 -mr-2" onClick={onTurnOn}>켜기</Button>
                : <span className={item.state === 'todo' ? 'font-semibold text-danger' : item.state === 'done' ? 'text-tint' : ''}>{STATE_LABEL[item.state]}</span>}
            />
          ))}
        {items && popup.is_active !== false && !picking && (
          <Row label="직원 넣고 근무표 짜기" tone="tint" onClick={() => router.push(`/hr?tab=roster&popup=${popup.id}`)} />
        )}
        {others.length > 0 && !picking && <Row label="지난 팝업에서 가져오기" tone="tint" onClick={() => setPicking(true)} chevron={false} />}
      </Group>

      {picking && (
        <Group header="지난 팝업에서 가져오기" footer="메뉴와 파트는 이 팝업에 없는 것만 더해요. 배정된 근무와 매출은 가져오지 않아요.">
          <FieldRow label="팝업">
            <select value={sourceId ?? ''} onChange={e => setSourceId(Number(e.target.value))} className={sheetInputCls}>
              {others.map(p => <option key={p.id} value={p.id}>{p.name} ({p.start_date.slice(2).replace(/-/g, '.')})</option>)}
            </select>
          </FieldRow>
          {PARTS.map(([key, label, sub]) => (
            <Row key={key} label={label} sub={sub} value={<Switch checked={parts[key]} onChange={v => setParts(p => ({ ...p, [key]: v }))} label={`${label} 가져오기`} />} />
          ))}
          <div className="flex gap-2 p-3">
            <Button variant="gray" className="flex-1" onClick={() => setPicking(false)} disabled={copying}>취소</Button>
            <Button className="flex-1" onClick={copy} disabled={copying || !Object.values(parts).some(Boolean)}>{copying ? '가져오는 중' : '가져오기'}</Button>
          </div>
        </Group>
      )}
    </>
  );
}
