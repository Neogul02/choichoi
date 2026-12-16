'use client'

import { useMemo } from 'react'
import { createPortal } from 'react-dom'
import { PdfPreview } from '@/components/PDFPreviewPanel'
import { PayslipDocument, type PayslipProps } from '@/components/PayslipDocument'
import { useBodyScrollLock } from '@/lib/useBodyScrollLock'

/** 급여명세서 미리보기 — 미리보기 창에서 저장·인쇄한다. react-pdf를 끌고 오므로 dynamic import로만 쓴다 */
export default function PayslipModal({ onClose, ...props }: PayslipProps & { onClose: () => void }) {
  useBodyScrollLock()
  const { name, year, month, details, numbers, issuedAt } = props
  const document = useMemo(
    () => <PayslipDocument name={name} year={year} month={month} details={details} numbers={numbers} issuedAt={issuedAt} />,
    [name, year, month, details, numbers, issuedAt],
  )
  return createPortal(
    <div className="fixed inset-0 z-50 flex flex-col bg-black/50" role="dialog" aria-modal="true" aria-label="급여명세서">
      <div className="flex items-center justify-between px-4 h-12 bg-white border-b border-separator">
        <span className="text-[16px] font-semibold text-label">{month + 1}월 급여명세서</span>
        <button type="button" onClick={onClose} className="border-0 bg-transparent text-[16px] text-tint cursor-pointer">닫기</button>
      </div>
      <div className="flex-1 min-h-0 overflow-auto bg-fill p-2">
        <PdfPreview document={document} title={`${month + 1}월 급여명세서`} />
      </div>
    </div>,
    window.document.body,
  )
}
