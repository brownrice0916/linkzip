import { useEffect, useState } from 'react';
import { CheckCircle2, Landmark, LoaderCircle, ReceiptText, ShieldCheck, UserRound, WalletCards } from 'lucide-react';
import { verifyBankAccount } from '../../services/accountVerificationService';
import {
  getSellerVerification,
  getTossPayoutStatus,
  registerTossPayoutSeller,
  submitSellerVerification,
  type SellerVerificationApplication,
  type SellerVerificationState,
  type SellerVerificationStatus,
  type TossPayoutStatusState,
} from '../../services/sellerVerificationService';

const emptyApplication: SellerVerificationApplication = {
  sellerType: 'individual_creator',
  businessRegistrationNumber: '', businessName: '', representativeName: '', businessAddress: '',
  contactPhone: '', contactEmail: '', mailOrderRegistrationNumber: '', mailOrderExemptionReason: '',
  bankName: '', accountHolder: '', accountNumber: '', shippingPolicy: '', prohibitedGoodsAgreed: false,
  privacyTermsAgreed: false, sellerTermsAgreed: false,
  creatorDigitalOnlyAgreed: false, creatorBusinessTransitionAgreed: false, creatorTaxResponsibilityAgreed: false,
};

const agreementKeys = [
  'prohibitedGoodsAgreed', 'privacyTermsAgreed', 'sellerTermsAgreed',
  'creatorDigitalOnlyAgreed', 'creatorBusinessTransitionAgreed', 'creatorTaxResponsibilityAgreed',
] as const;

const banks = [
  'KB국민은행', '신한은행', 'NH농협은행', '카카오뱅크', '토스뱅크', '우리은행',
  '하나은행', 'IBK기업은행', '새마을금고', '우체국', 'SC제일은행',
];

interface Props {
  defaultEmail?: string;
  defaultShippingPolicy?: string;
  defaults?: Partial<SellerVerificationApplication>;
  onStatusChange: (status: SellerVerificationStatus, verification?: SellerVerificationState) => void;
}

const messageFromError = (error: unknown) => {
  const raw = error instanceof Error ? error.message : '판매자 신청을 접수하지 못했습니다.';
  return raw.replace(/^Firebase:\s*/i, '').replace(/^Error:\s*/i, '').replace(/^\[functions\/[^\]]+\]\s*/i, '');
};

export default function SellerVerificationPanel({ defaultEmail = '', defaultShippingPolicy = '', defaults, onStatusChange }: Props) {
  const [verification, setVerification] = useState<SellerVerificationState>({ status: 'not_submitted' });
  const [application, setApplication] = useState<SellerVerificationApplication>({ ...emptyApplication, contactEmail: defaultEmail, shippingPolicy: defaultShippingPolicy });
  const [loading, setLoading] = useState(true);
  const [submitting, setSubmitting] = useState(false);
  const [verifyingAccount, setVerifyingAccount] = useState(false);
  const [accountVerified, setAccountVerified] = useState(false);
  const [identityNumber, setIdentityNumber] = useState('');
  const [editing, setEditing] = useState(false);
  const [error, setError] = useState('');
  const [showValidation, setShowValidation] = useState(false);
  const [payout, setPayout] = useState<TossPayoutStatusState | null>(null);
  const [payoutLoading, setPayoutLoading] = useState(false);

  useEffect(() => {
    let active = true;
    void getSellerVerification().then((value) => {
      if (!active) return;
      setVerification(value);
      setApplication({
        ...emptyApplication,
        contactEmail: defaultEmail,
        shippingPolicy: defaultShippingPolicy,
        ...defaults,
        ...(value.status === 'not_submitted' ? {} : value),
      });
      setAccountVerified(value.status === 'approved');
      setEditing(value.status !== 'approved');
      onStatusChange(value.status, value);
    }).catch((loadError) => setError(messageFromError(loadError))).finally(() => active && setLoading(false));
    return () => { active = false; };
  }, [defaultEmail, defaultShippingPolicy, defaults, onStatusChange]);

  useEffect(() => {
    let active = true;
    void getTossPayoutStatus().then((value) => {
      if (active) setPayout(value);
    }).catch(() => {
      // The payout callable is intentionally absent until the payout contract
      // deployment is configured. Seller verification must keep working.
    });
    return () => { active = false; };
  }, [verification.status]);

  const set = <K extends keyof SellerVerificationApplication>(key: K, value: SellerVerificationApplication[K]) =>
    setApplication((current) => ({ ...current, [key]: value }));

  const allAgreed = agreementKeys.every((key) => application[key]);
  const setAllAgreements = (checked: boolean) => setApplication((current) => ({
    ...current,
    ...Object.fromEntries(agreementKeys.map((key) => [key, checked])),
  }));

  const changeAccountField = (key: 'bankName' | 'accountHolder' | 'accountNumber', value: string) => {
    setAccountVerified(false);
    set(key, value);
  };

  const validationMessages = {
    representativeName: application.representativeName.trim() ? '' : '필수 입력',
    contactPhone: /^\d{9,15}$/.test(application.contactPhone.replace(/\D/g, '')) ? '' : application.contactPhone.trim() ? '전화번호를 확인해 주세요' : '필수 입력',
    contactEmail: /^\S+@\S+\.\S+$/.test(application.contactEmail.trim()) ? '' : application.contactEmail.trim() ? '이메일 형식을 확인해 주세요' : '필수 입력',
    bankName: application.bankName ? '' : '필수 선택',
    accountHolder: application.accountHolder.trim() ? '' : '필수 입력',
    accountNumber: application.accountNumber.length >= 8 ? '' : application.accountNumber ? '계좌번호를 확인해 주세요' : '필수 입력',
    shippingPolicy: application.shippingPolicy.trim() ? '' : '필수 입력',
  } as const;
  type ValidationKey = keyof typeof validationMessages;
  const invalidFields = (Object.keys(validationMessages) as ValidationKey[]).filter((key) => validationMessages[key]);
  const fieldError = (key: ValidationKey) => showValidation ? validationMessages[key] : '';
  const focusFirstInvalid = (keys: ValidationKey[]) => {
    const first = keys[0];
    if (!first) return;
    window.setTimeout(() => document.getElementById(`seller-${first}`)?.focus(), 0);
  };

  const verifyAccount = async () => {
    setShowValidation(true);
    const accountKeys: ValidationKey[] = ['bankName', 'accountHolder', 'accountNumber'];
    const invalidAccountFields = accountKeys.filter((key) => validationMessages[key]);
    if (invalidAccountFields.length > 0 || identityNumber.length !== 6) {
      setError('계좌 인증에 필요한 항목을 확인해 주세요. 입력하지 않은 칸을 빨간색으로 표시했어요.');
      focusFirstInvalid(invalidAccountFields);
      return;
    }
    setVerifyingAccount(true);
    setAccountVerified(false);
    setError('');
    try {
      const holderName = await verifyBankAccount({
        bankName: application.bankName,
        accountNumber: application.accountNumber,
        holderName: application.accountHolder,
        identityNumber,
      });
      set('accountHolder', holderName);
      setAccountVerified(true);
      setIdentityNumber('');
    } catch (verificationError) {
      setError(messageFromError(verificationError));
    } finally {
      setVerifyingAccount(false);
    }
  };

  const submit = async () => {
    setShowValidation(true);
    if (invalidFields.length > 0 || !allAgreed) {
      setError('필수 정보와 동의를 모두 확인해 주세요. 입력하지 않은 항목을 빨간색으로 표시했어요.');
      focusFirstInvalid(invalidFields);
      return;
    }
    if (!accountVerified) {
      setError('정산 계좌의 예금주 인증을 먼저 완료해 주세요.');
      return;
    }
    setSubmitting(true); setError('');
    try {
      const next = await submitSellerVerification({
        ...application,
        sellerType: 'individual_creator',
        businessRegistrationNumber: '',
        businessName: '',
        businessAddress: '',
        mailOrderRegistrationNumber: '',
        mailOrderExemptionReason: '',
      });
      setVerification(next); setEditing(false); onStatusChange(next.status, next);
    } catch (submitError) {
      setError(messageFromError(submitError));
    } finally {
      setSubmitting(false);
    }
  };

  const connectPayout = async () => {
    setPayoutLoading(true);
    setError('');
    try {
      setPayout(await registerTossPayoutSeller());
    } catch (payoutError) {
      setError(messageFromError(payoutError));
    } finally {
      setPayoutLoading(false);
    }
  };

  if (loading) return <div className="rounded-[1.75rem] border border-black/10 bg-white p-6 text-sm font-bold text-black/45">판매자 자격을 확인하고 있어요.</div>;
  if (!editing) return (
    <div className="space-y-4">
    <section className="rounded-[1.75rem] border-2 border-black bg-white p-5 shadow-[5px_5px_0_#171714] sm:p-6">
      <div className="flex flex-wrap items-start justify-between gap-4">
        <div className="flex min-w-0 items-start gap-3">
          <span className="flex h-12 w-12 shrink-0 items-center justify-center rounded-2xl border-2 border-black bg-[#ceff4f]"><CheckCircle2 className="h-6 w-6" /></span>
          <div className="min-w-0"><span className="inline-flex rounded-full bg-emerald-100 px-2.5 py-1 text-[10px] font-black text-emerald-700">판매 가능</span><h2 className="mt-2 text-lg font-black">판매 정보 승인이 완료됐어요</h2><p className="mt-1 text-xs font-semibold leading-5 text-black/50">디지털 상품을 판매할 수 있습니다. 연락처와 환불 안내는 언제든 수정할 수 있어요.</p></div>
        </div>
        <button type="button" onClick={() => { setEditing(true); setAccountVerified(true); setShowValidation(false); setError(''); }} className="shrink-0 rounded-full border-2 border-black bg-white px-4 py-2.5 text-xs font-black transition hover:bg-black hover:text-white">판매 정보 수정</button>
      </div>
    </section>
    <section className="rounded-[1.75rem] border border-black/10 bg-white p-5 sm:p-6">
      <div className="flex flex-col gap-4 sm:flex-row sm:items-center sm:justify-between">
        <div className="flex min-w-0 items-start gap-3"><span className="flex h-11 w-11 shrink-0 items-center justify-center rounded-2xl bg-black text-white"><WalletCards className="h-5 w-5" /></span><div><h3 className="text-sm font-black">토스 정산 연결</h3><p className="mt-1 text-[11px] font-semibold leading-5 text-black/50">판매대금은 환불 보호기간 이후 토스 지급대행으로 안전하게 정산합니다.</p></div></div>
        {payout ? payout.configured ? <span className={`shrink-0 rounded-full px-3 py-2 text-[10px] font-black ${payout.canReceivePayout && !payout.needsSync ? 'bg-emerald-100 text-emerald-700' : 'bg-amber-100 text-amber-800'}`}>{payout.needsSync ? '정보 재연동 필요' : payout.status === 'APPROVAL_REQUIRED' ? '토스 본인인증 필요' : payout.canReceivePayout ? '정산 연결 완료' : '토스 심사 필요'}</span> : <button type="button" onClick={() => void connectPayout()} disabled={payoutLoading} className="shrink-0 rounded-2xl bg-black px-4 py-3 text-xs font-black text-white disabled:opacity-50">{payoutLoading ? '연결 중...' : '토스 정산 연결하기'}</button> : <span className="shrink-0 rounded-full bg-gray-100 px-3 py-2 text-[10px] font-black text-black/45">지급대행 계약 연결 전</span>}
      </div>
      {payout?.identityVerificationRequired && <p className="mt-4 rounded-2xl bg-amber-50 px-4 py-3 text-[11px] font-bold leading-5 text-amber-800">토스에서 발송한 문자로 본인인증을 마치면 주 1천만원 미만 정산이 열립니다.</p>}
      {payout?.needsSync && <p className="mt-4 rounded-2xl bg-amber-50 px-4 py-3 text-[11px] font-bold leading-5 text-amber-800">판매자 또는 계좌 정보가 변경됐습니다. 실제 지급 전에 토스 셀러 정보를 다시 연동해야 합니다.</p>}
      {payout && <div className="mt-4 grid grid-cols-2 gap-2 sm:grid-cols-4">{([['보호기간', payout.summary.holding], ['지급 가능', payout.summary.ready], ['지급 처리 중', payout.summary.processing], ['지급 완료', payout.summary.completed]] as const).map(([label, amount]) => <div key={label} className="rounded-2xl bg-[#f5f5f2] p-3"><p className="text-[10px] font-black text-black/40">{label}</p><strong className="mt-1 block text-sm font-black">{amount.toLocaleString()}원</strong></div>)}</div>}
      {error && <p role="alert" className="mt-4 rounded-2xl border border-red-200 bg-red-50 px-4 py-3 text-xs font-bold text-red-700">{error}</p>}
    </section>
    </div>
  );

  const field = 'mt-2 w-full rounded-2xl border-2 px-4 py-3.5 text-sm font-semibold outline-none transition focus:border-black focus:bg-white';
  const fieldClass = (key: ValidationKey, extra = '') => `${field} ${fieldError(key) ? 'border-red-500 bg-red-50/40' : 'border-transparent bg-[#f3f4f6]'} ${extra}`;
  const validationText = (key: ValidationKey) => fieldError(key) && <span id={`seller-${key}-error`} className="mt-1.5 block text-[11px] font-black text-red-600">{fieldError(key)}</span>;
  const required = <span className="ml-1 text-red-600">*</span>;
  return (
    <section className="space-y-4">
      <header className="rounded-[1.75rem] border-2 border-black bg-white p-5 shadow-[5px_5px_0_#d7dbe0] sm:p-6">
        <div className="flex items-start gap-3"><span className="flex h-12 w-12 shrink-0 items-center justify-center rounded-2xl border-2 border-black bg-[#ceff4f]"><UserRound className="h-6 w-6" /></span><div><span className="text-[10px] font-black tracking-[0.14em] text-black/40">CREATOR SALES</span><h2 className="mt-1 text-xl font-black">크리에이터 판매 정보</h2><p className="mt-1 text-xs font-semibold leading-5 text-black/50">정산과 구매자 안내에 필요한 정보예요. 별표 항목을 모두 입력해 주세요.</p></div></div>
        {verification.status === 'rejected' && <p className="mt-4 rounded-2xl bg-red-50 px-4 py-3 text-xs font-bold text-red-700">반려 사유: {verification.rejectionReason || '입력 정보를 다시 확인해주세요.'}</p>}
      </header>

      <section className="rounded-[1.75rem] border border-black/10 bg-white p-5 sm:p-6">
        <div className="mb-5 flex items-center gap-3"><span className="flex h-9 w-9 items-center justify-center rounded-xl bg-black text-sm font-black text-white">1</span><div><h3 className="font-black">기본 연락처</h3><p className="mt-0.5 text-[11px] font-semibold text-black/40">구매 문의와 거래 안내에 사용합니다.</p></div></div>
        <div className="grid gap-4 sm:grid-cols-2">
          <label className="text-xs font-black">실명{required}<input id="seller-representativeName" value={application.representativeName} onChange={(e) => set('representativeName', e.target.value)} aria-invalid={Boolean(fieldError('representativeName'))} aria-describedby={fieldError('representativeName') ? 'seller-representativeName-error' : undefined} className={fieldClass('representativeName')} />{validationText('representativeName')}</label>
          <label className="text-xs font-black">고객 문의 전화번호{required}<input id="seller-contactPhone" value={application.contactPhone} inputMode="tel" onChange={(e) => set('contactPhone', e.target.value)} aria-invalid={Boolean(fieldError('contactPhone'))} aria-describedby={fieldError('contactPhone') ? 'seller-contactPhone-error' : undefined} className={fieldClass('contactPhone')} />{validationText('contactPhone')}</label>
          <label className="text-xs font-black sm:col-span-2">고객 문의 이메일{required}<input id="seller-contactEmail" type="email" value={application.contactEmail} onChange={(e) => set('contactEmail', e.target.value)} aria-invalid={Boolean(fieldError('contactEmail'))} aria-describedby={fieldError('contactEmail') ? 'seller-contactEmail-error' : undefined} className={fieldClass('contactEmail')} />{validationText('contactEmail')}</label>
        </div>
      </section>

      <section className="rounded-[1.75rem] border border-black/10 bg-white p-5 sm:p-6">
        <div className="mb-5 flex items-center gap-3"><span className="flex h-9 w-9 items-center justify-center rounded-xl bg-[#ceff4f]"><Landmark className="h-4 w-4" /></span><div><h3 className="font-black">정산 계좌</h3><p className="mt-0.5 text-[11px] font-semibold text-black/40">판매 대금을 받을 본인 명의 계좌를 입력해 주세요.</p></div></div>
        <div className="grid gap-4 sm:grid-cols-2">
          <label className="text-xs font-black">정산 은행{required}<select id="seller-bankName" value={application.bankName} onChange={(e) => changeAccountField('bankName', e.target.value)} aria-invalid={Boolean(fieldError('bankName'))} aria-describedby={fieldError('bankName') ? 'seller-bankName-error' : undefined} className={fieldClass('bankName')}><option value="">은행 선택</option>{banks.map((bank) => <option key={bank} value={bank}>{bank}</option>)}</select>{validationText('bankName')}</label>
          <label className="text-xs font-black">예금주{required}<input id="seller-accountHolder" value={application.accountHolder} onChange={(e) => changeAccountField('accountHolder', e.target.value)} aria-invalid={Boolean(fieldError('accountHolder'))} aria-describedby={fieldError('accountHolder') ? 'seller-accountHolder-error' : undefined} className={fieldClass('accountHolder')} />{validationText('accountHolder')}</label>
          <label className="text-xs font-black sm:col-span-2">정산 계좌번호{required}<input id="seller-accountNumber" value={application.accountNumber} inputMode="numeric" onChange={(e) => changeAccountField('accountNumber', e.target.value.replace(/\D/g, ''))} aria-invalid={Boolean(fieldError('accountNumber'))} aria-describedby={fieldError('accountNumber') ? 'seller-accountNumber-error' : undefined} className={fieldClass('accountNumber')} placeholder="하이픈 없이 입력" />{validationText('accountNumber')}</label>
        </div>
        {accountVerified ? <div className="mt-4 flex items-start gap-3 rounded-2xl border border-emerald-200 bg-emerald-50 p-4"><CheckCircle2 className="mt-0.5 h-5 w-5 shrink-0 text-emerald-600" /><div><strong className="block text-sm font-black text-emerald-800">계좌 인증 완료</strong><p className="mt-1 text-[11px] font-semibold leading-5 text-emerald-800/70">인증에 사용한 생년월일은 저장하지 않았어요. 계좌 정보를 변경하면 다시 인증해야 합니다.</p></div></div> : <div className="mt-4 rounded-2xl bg-[#f3f4f6] p-4"><label className="text-xs font-black">계좌 실명 인증용 생년월일{required}<input id="seller-identityNumber" type="password" value={identityNumber} inputMode="numeric" maxLength={6} onChange={(e) => setIdentityNumber(e.target.value.replace(/\D/g, '').slice(0, 6))} className={`${field} ${showValidation && identityNumber.length !== 6 ? 'border-red-500 bg-red-50/40' : 'border-transparent bg-white'}`} placeholder="생년월일 6자리" /></label>{showValidation && identityNumber.length !== 6 && <span className="mt-1.5 block text-[11px] font-black text-red-600">생년월일 6자리를 입력해 주세요</span>}<button type="button" disabled={verifyingAccount} onClick={() => void verifyAccount()} className="mt-3 flex w-full items-center justify-center gap-2 rounded-2xl bg-black px-4 py-3.5 text-xs font-black text-white disabled:cursor-not-allowed disabled:opacity-50">{verifyingAccount ? <><LoaderCircle className="h-4 w-4 animate-spin" /> 인증 중...</> : '예금주 인증하기'}</button><p className="mt-2 text-center text-[10px] font-semibold text-black/40">생년월일은 인증 요청에만 사용하고 즉시 삭제합니다.</p></div>}
      </section>

      <section className="rounded-[1.75rem] border border-black/10 bg-white p-5 sm:p-6">
        <div className="mb-5 flex items-center gap-3"><span className="flex h-9 w-9 items-center justify-center rounded-xl bg-[#ffddd4]"><ReceiptText className="h-4 w-4" /></span><div><h3 className="font-black">환불·이용 안내</h3><p className="mt-0.5 text-[11px] font-semibold text-black/40">구매 전에 고객이 확인할 정책입니다.</p></div></div>
        <label className="text-xs font-black">안내 내용{required}<textarea id="seller-shippingPolicy" value={application.shippingPolicy} onChange={(e) => set('shippingPolicy', e.target.value)} aria-invalid={Boolean(fieldError('shippingPolicy'))} aria-describedby={fieldError('shippingPolicy') ? 'seller-shippingPolicy-error' : undefined} className={fieldClass('shippingPolicy', 'min-h-32 resize-none leading-6')} placeholder="예: 디지털 상품 특성상 다운로드 이후에는 단순 변심에 의한 환불이 어렵습니다." />{validationText('shippingPolicy')}</label>
      </section>

      <section className="rounded-[1.75rem] border border-black/10 bg-white p-5 sm:p-6">
        <div className="mb-4 flex items-center gap-3"><span className="flex h-9 w-9 items-center justify-center rounded-xl bg-black text-sm font-black text-white">4</span><div><h3 className="font-black">필수 확인 및 동의</h3><p className="mt-0.5 text-[11px] font-semibold text-black/40">디지털 상품 판매 기준을 확인해 주세요.</p></div></div>
        <label className="flex cursor-pointer items-center gap-3 rounded-2xl border-2 border-black bg-[#ceff4f] p-4 text-sm font-black"><input type="checkbox" checked={allAgreed} onChange={(e) => setAllAgreements(e.target.checked)} className="h-5 w-5 accent-black" /><span>필수 항목 모두 동의</span></label>
        <div className="mt-3 space-y-2">{([
          ['prohibitedGoodsAgreed', '판매 금지 상품 정책을 확인하고 동의합니다.'],
          ['privacyTermsAgreed', '판매자 정보 수집·이용 및 심사에 동의합니다.'],
          ['sellerTermsAgreed', '판매자 약관과 환불·분쟁 처리 책임을 확인했습니다.'],
          ['creatorDigitalOnlyAgreed', 'LinkZip 스토어에서는 전자책·PDF·템플릿 등 디지털 상품만 판매합니다.'],
          ['creatorBusinessTransitionAgreed', '사업자등록 등 판매에 필요한 법적 의무는 크리에이터가 직접 확인합니다.'],
          ['creatorTaxResponsibilityAgreed', '판매 소득의 신고·납부 책임과 환불·분쟁 처리 의무를 확인했습니다.'],
        ] as const).map(([key, label]) => <label key={key} className={`flex cursor-pointer items-start gap-3 rounded-2xl border p-3.5 text-xs font-bold ${showValidation && !application[key] ? 'border-red-500 bg-red-50' : 'border-black/10 bg-[#f8f8f6]'}`}><input type="checkbox" checked={application[key]} onChange={(e) => set(key, e.target.checked)} className="mt-0.5 h-4 w-4 shrink-0 accent-black" /><span className="leading-5">{label}{showValidation && !application[key] && <span className="ml-2 text-red-600">필수 동의</span>}</span></label>)}</div>
        <div className="mt-4 flex items-start gap-2 rounded-2xl bg-blue-50 p-4 text-[11px] font-semibold leading-5 text-blue-900/65"><ShieldCheck className="mt-0.5 h-4 w-4 shrink-0" /><p>정보를 제출하면 자동 승인됩니다. 승인 전에는 공개 스토어와 결제가 열리지 않습니다.</p></div>
      </section>

      {error && <p role="alert" className="rounded-2xl border border-red-200 bg-red-50 px-4 py-3 text-xs font-bold text-red-700">{error}</p>}
      <div className={`grid gap-2 rounded-[1.75rem] border border-black/10 bg-white p-4 ${verification.status === 'approved' ? 'sm:grid-cols-[140px_1fr]' : ''}`}>
        {verification.status === 'approved' && <button type="button" disabled={submitting || verifyingAccount} onClick={() => {
          setApplication({ ...emptyApplication, contactEmail: defaultEmail, shippingPolicy: defaultShippingPolicy, ...defaults, ...verification });
          setAccountVerified(true);
          setShowValidation(false);
          setError('');
          setEditing(false);
        }} className="rounded-2xl border-2 border-black bg-white py-4 text-sm font-black disabled:opacity-50">취소</button>}
        <button type="button" disabled={submitting || verifyingAccount || !accountVerified} onClick={() => void submit()} className="w-full cursor-pointer rounded-2xl bg-black py-4 text-sm font-black text-white shadow-[3px_3px_0_#ceff4f] disabled:cursor-not-allowed disabled:opacity-50 disabled:shadow-none">{submitting ? '판매 정보를 저장하고 있어요' : verification.status === 'approved' ? '변경사항 저장' : accountVerified ? '크리에이터 판매 시작하기' : '계좌 인증 후 판매 시작하기'}</button>
      </div>
    </section>
  );
}
