import { useEffect, useRef, useState } from 'react';
import { CheckCircle2, LoaderCircle, XCircle } from 'lucide-react';
import { useSearchParams } from 'react-router-dom';
import { confirmMembershipBillingAuthorization, type MembershipBillingConfirmation } from '../services/membershipService';
import { useStore } from '../store/useStore';
import { redactTossCallbackUrl } from '../domain/paymentCallback';

export default function PlanBillingSuccess() {
  const [params] = useSearchParams();
  const reviewMode = params.get('review') === '1';
  const [result, setResult] = useState<MembershipBillingConfirmation | null>(null);
  const [error, setError] = useState('');
  const confirmationStarted = useRef(false);

  useEffect(() => {
    if (confirmationStarted.current) return;
    confirmationStarted.current = true;
    if (reviewMode) {
      window.history.replaceState(window.history.state, '', '/payment/plan/billing/success?review=1');
      return;
    }
    const authKey = params.get('authKey') || '';
    const customerKey = params.get('customerKey') || '';
    if (!authKey || !customerKey) {
      setError('카드 등록 정보를 확인할 수 없습니다. 다시 시도해주세요.');
      return;
    }
    window.history.replaceState(window.history.state, '', redactTossCallbackUrl(window.location.href));
    void confirmMembershipBillingAuthorization(authKey, customerKey)
      .then((confirmation) => {
        useStore.setState({
          membershipPlan: confirmation.planId,
          membershipPeriodEndsAt: confirmation.periodEndsAt,
        });
        setResult(confirmation);
      })
      .catch((reason) => setError(reason instanceof Error ? reason.message : '자동결제를 시작하지 못했습니다.'));
  }, [params, reviewMode]);

  return (
    <main className="flex min-h-screen items-center justify-center bg-gray-50 p-5">
      <section className="w-full max-w-md rounded-3xl border border-gray-200 bg-white p-8 text-center shadow-xl">
        {reviewMode && <><CheckCircle2 className="mx-auto h-14 w-14 text-blue-600" /><h1 className="mt-5 text-2xl font-black">심사용 카드 등록을 확인했습니다</h1><p className="mt-3 text-sm leading-relaxed text-gray-600">테스트 환경에서는 실제 결제나 플랜 변경이 발생하지 않습니다.</p></>}
        {!reviewMode && !result && !error && <><LoaderCircle className="mx-auto h-12 w-12 animate-spin" /><h1 className="mt-5 text-xl font-black">카드 등록과 최초 결제를 확인하고 있습니다</h1><p className="mt-2 text-sm text-gray-500">창을 닫지 말고 잠시 기다려주세요.</p></>}
        {result && <><CheckCircle2 className="mx-auto h-14 w-14 text-emerald-600" /><h1 className="mt-5 text-2xl font-black">{result.billingCycle === 'annual' ? '연간' : '월간'} 자동결제가 시작되었습니다</h1><div className="mt-5 space-y-2 rounded-2xl bg-gray-50 p-4 text-left text-sm"><p><span className="text-gray-500">플랜</span><strong className="float-right">{result.planName}</strong></p><p><span className="text-gray-500">결제 주기</span><strong className="float-right">{result.billingCycle === 'annual' ? '매년' : '매월'} 자동결제</strong></p><p><span className="text-gray-500">최초 결제</span><strong className="float-right">{result.amount.toLocaleString()}원</strong></p><p><span className="text-gray-500">결제수단</span><strong className="float-right">{result.paymentMethodSummary}</strong></p><p><span className="text-gray-500">다음 결제 예정일</span><strong className="float-right">{new Date(result.nextBillingAt).toLocaleDateString('ko-KR')}</strong></p></div></>}
        {error && <><XCircle className="mx-auto h-14 w-14 text-red-500" /><h1 className="mt-5 text-2xl font-black">자동결제를 시작하지 못했습니다</h1><p className="mt-3 text-sm leading-relaxed text-gray-600">{error}</p></>}
        {(reviewMode || result || error) && <a href="/admin/plan" className="mt-6 block rounded-2xl bg-black py-4 text-sm font-black text-white">플랜 관리로 돌아가기</a>}
      </section>
    </main>
  );
}
