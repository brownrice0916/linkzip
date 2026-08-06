import React, { useRef, useState } from 'react';
import { HandHeart, LoaderCircle, X } from 'lucide-react';
import clsx from 'clsx';
import type { DonationConfig } from '../store/useStore';
import { createDonationPaymentOrder, type TossDonationOrder } from '../services/commerceService';
import BankTransferInstructions from './BankTransferInstructions';
import { useModalFocusTrap } from '../hooks/useModalFocusTrap';

interface DonationVisitorModalProps {
  isOpen: boolean;
  onClose: () => void;
  donationConfig?: DonationConfig;
  creatorName: string;
  ownerUid?: string;
  blockId: string;
  targetUsername: string;
}

export const DonationVisitorModal: React.FC<DonationVisitorModalProps> = ({
  isOpen,
  onClose,
  donationConfig,
  ownerUid,
  blockId,
  targetUsername,
}) => {
  const minAmount = donationConfig?.minAmount || 1000;
  const [amount, setAmount] = useState<number>(minAmount);
  const [message, setMessage] = useState('');
  const [nickname, setNickname] = useState('');
  const [buyerContact, setBuyerContact] = useState('');
  const [bankOrder, setBankOrder] = useState<TossDonationOrder | null>(null);
  const [paying, setPaying] = useState(false);
  const [formError, setFormError] = useState<{ message: string; field?: string } | null>(null);
  const dialogRef = useRef<HTMLDivElement>(null);
  useModalFocusTrap(isOpen, dialogRef, onClose);

  const mainText = donationConfig?.mainText || '도네이션';
  const detailText = donationConfig?.detailText || '후원 금액과 응원글을 입력해주세요.';

  const handleDonation = async () => {
    const showError = (errorMessage: string, field?: string) => {
      setFormError({ message: errorMessage, field });
      if (field) window.requestAnimationFrame(() => document.getElementById(field)?.focus());
    };
    if (amount < minAmount) {
      return showError(`최소 후원 금액은 ${minAmount.toLocaleString()}원입니다.`, 'donation-amount');
    }
    if (!ownerUid) {
      return showError('후원받을 프로필 정보를 확인하지 못했습니다.');
    }
    if (!/^\d{9,15}$/.test(buyerContact.replace(/\D/g, ''))) {
      return showError('입금 확인 알림을 받을 휴대폰 번호를 정확히 입력해주세요.', 'donation-contact');
    }

    setPaying(true);
    setFormError(null);
    try {
      const donorName = nickname.trim() || '익명 후원자';
      const order = await createDonationPaymentOrder(ownerUid, {
        blockId,
        targetUsername,
        nickname: donorName,
        message: message.trim(),
        amount,
        paymentProvider: 'bank_transfer',
        depositorName: donorName,
        buyerContact,
      });
      if (!order.bankTransfer) {
        throw new Error('계좌이체 안내를 불러오지 못했습니다. 잠시 후 다시 시도해주세요.');
      }
      setBankOrder({ ...order, paymentProvider: 'bank_transfer' });
    } catch (error) {
      console.error('Failed to create bank transfer donation:', error);
      setFormError({ message: error instanceof Error ? error.message : '계좌이체 후원 주문을 만들지 못했습니다.' });
    } finally {
      setPaying(false);
    }
  };

  if (!isOpen) return null;

  return (
    <div className="fixed inset-0 bg-black/60 backdrop-blur-xs z-50 flex items-center justify-center p-4 font-sans overflow-y-auto select-none">
      <div ref={dialogRef} role="dialog" aria-modal="true" aria-label={mainText} tabIndex={-1} className="bg-white rounded-3xl w-full max-w-md shadow-2xl relative overflow-hidden animate-in fade-in zoom-in-95 border border-gray-200 my-auto p-6 sm:p-8 space-y-6">
        
        {/* Close Button */}
        <button
          type="button"
          onClick={onClose}
          aria-label="후원 창 닫기"
          className="absolute right-6 top-6 p-1 text-gray-400 hover:text-black rounded-full hover:bg-gray-100 transition cursor-pointer z-10"
        >
          <X className="w-5 h-5" />
        </button>

        {bankOrder?.bankTransfer ? (
          <BankTransferInstructions orderNumber={bankOrder.orderNumber} amount={bankOrder.amount} instructions={bankOrder.bankTransfer} buyerContact={buyerContact} onDone={onClose} />
        ) : <div className="space-y-6 text-center pt-2">
            <div className="space-y-2">
              <div className="mx-auto flex h-12 w-12 items-center justify-center rounded-2xl border border-gray-200 bg-gray-50 text-gray-800">
                <HandHeart className="h-6 w-6" />
              </div>
              <h2 id="donation-modal-title" className="text-xl font-extrabold text-gray-900 tracking-tight">{mainText}</h2>
              <p className="text-xs font-semibold text-gray-400 max-w-xs mx-auto leading-relaxed">
                {detailText}
              </p>
            </div>

            {/* Editable Amount Input / Pill */}
            <div className="py-2">
              <label htmlFor="donation-amount" className="mb-2 block text-xs font-black text-gray-700">후원 금액</label>
              <div className="inline-flex items-center gap-2 px-6 py-3 border border-gray-300 rounded-full shadow-xs bg-white text-center focus-within:ring-2 focus-within:ring-black">
                <input
                  id="donation-amount"
                  type="number"
                  value={amount}
                  onChange={(e) => { setAmount(Number(e.target.value)); setFormError(null); }}
                  min={minAmount}
                  step={1000}
                  inputMode="numeric"
                  aria-invalid={formError?.field === 'donation-amount'}
                  aria-describedby={formError?.field === 'donation-amount' ? 'donation-form-error' : 'donation-amount-help'}
                  className="w-28 text-center text-lg font-bold text-gray-900 border-none p-0 focus:ring-0"
                />
                <span className="text-sm font-bold text-gray-700">KRW</span>
              </div>
              <p id="donation-amount-help" className="mt-2 text-[11px] font-semibold text-gray-400">최소 {minAmount.toLocaleString()}원</p>
            </div>

            {/* Quick Amount Preset Chips */}
            <div className="flex justify-center gap-2">
              {[1000, 3000, 5000, 10000].map((amt) => (
                <button
                  key={amt}
                  type="button"
                  onClick={() => setAmount(amt)}
                  className={clsx(
                    "px-3 py-1 rounded-full text-xs font-bold transition cursor-pointer border",
                    amount === amt ? "bg-black text-white border-black" : "bg-gray-50 text-gray-700 border-gray-200 hover:bg-gray-100"
                  )}
                >
                  +{amt.toLocaleString()}원
                </button>
              ))}
            </div>

            {/* Leave a message (optional) */}
            <div className="space-y-4 text-left">
              <label htmlFor="donation-nickname" className="block text-xs font-black text-gray-700">후원자 닉네임 <span className="font-semibold text-gray-400">(선택)</span>
              <input
                id="donation-nickname"
                type="text"
                value={nickname}
                onChange={(e) => setNickname(e.target.value)}
                placeholder="후원자 닉네임 (미입력 시 익명 후원자)"
                maxLength={50}
                autoComplete="nickname"
                className="w-full rounded-2xl border border-gray-200 p-3.5 text-xs font-semibold text-gray-900 focus:ring-2 focus:ring-black"
              /></label>
              <label htmlFor="donation-message" className="block text-xs font-black text-gray-700">응원글 <span className="font-semibold text-gray-400">(선택)</span>
              <textarea
                id="donation-message"
                value={message}
                onChange={(e) => setMessage(e.target.value)}
                placeholder="응원글을 남겨주세요 (선택)"
                maxLength={300}
                rows={2}
                className="w-full p-3.5 border border-gray-200 rounded-2xl text-xs font-semibold text-gray-900 focus:ring-2 focus:ring-black resize-none"
              /></label>
              <label htmlFor="donation-contact" className="block text-xs font-black text-gray-700">휴대폰 번호 *
              <input id="donation-contact" type="tel" inputMode="tel" autoComplete="tel" value={buyerContact} onChange={(event) => { setBuyerContact(event.target.value); setFormError(null); }} placeholder="010-0000-0000" aria-invalid={formError?.field === 'donation-contact'} aria-describedby={formError?.field === 'donation-contact' ? 'donation-form-error' : 'donation-contact-help'} className="w-full rounded-2xl border border-gray-200 p-3.5 text-xs font-semibold text-gray-900 focus:ring-2 focus:ring-black" />
              <span id="donation-contact-help" className="mt-1.5 block text-[11px] font-semibold text-gray-400">입금 확인 결과를 안내받을 번호예요.</span></label>
            </div>

            {formError && <p id="donation-form-error" role="alert" aria-live="assertive" className="rounded-2xl bg-red-50 px-4 py-3 text-left text-xs font-bold text-red-600">{formError.message}</p>}

            <div className="grid grid-cols-2 gap-2 rounded-2xl bg-gray-100 p-1">
              <button type="button" disabled className="cursor-not-allowed rounded-xl py-2.5 text-xs font-black text-gray-400 opacity-60">토스페이먼츠 · 준비 중</button>
              <button type="button" aria-pressed="true" className="cursor-default rounded-xl bg-white py-2.5 text-xs font-black text-black shadow-sm">계좌이체</button>
            </div>

            <button
              type="button"
              onClick={handleDonation}
              disabled={paying}
              aria-busy={paying}
              className="w-full py-4 bg-[#333333] hover:bg-black disabled:cursor-wait disabled:opacity-60 text-white rounded-2xl font-bold text-sm transition cursor-pointer shadow-md flex items-center justify-center gap-2"
            >
              {paying && <LoaderCircle className="h-4 w-4 animate-spin" />}
              {paying ? '주문 생성 중...' : `${amount.toLocaleString()}원 입금 안내 받기`}
            </button>
          </div>}

      </div>
    </div>
  );
};
