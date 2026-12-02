import React, { useEffect, useState } from 'react';
import { Check, Crown, Download, LoaderCircle, Sparkles, X } from 'lucide-react';
import { BETA_LIFETIME_PREMIUM_GRANT, MEMBERSHIP_PLANS, entitlementsForMember, type MembershipPlan, type MembershipPlanDefinition } from '../../domain/membershipPlans';
import { useStore } from '../../store/useStore';
import { cancelMembershipSubscription, createMembershipBillingAuthorization, getMembershipSubscription, purchaseInstagramDmAddon, setOwnAdminMembershipPlan, startMembershipTrial, type MembershipSubscription } from '../../services/membershipService';
import { isTossBillingAvailable, isTossBillingReviewMode, requestTossBillingAuth } from '../../services/tossPaymentService';
import { BUSINESS_INFO } from '../../constants/businessInfo';
import { addBillingMonth, addBillingYear, formatBillingDateKo } from '../../domain/membershipSubscription';

const accentStyles: Record<MembershipPlanDefinition['accent'], {
  card: string;
  icon: string;
  check: string;
  button: string;
}> = {
  slate: {
    card: 'border-slate-200 bg-white',
    icon: 'bg-slate-900 text-white',
    check: 'text-slate-700',
    button: 'bg-slate-950 text-white',
  },
  violet: {
    card: 'border-2 border-[#171714] bg-[#fffdf8] shadow-[8px_8px_0_#171714]',
    icon: 'border-2 border-[#171714] bg-[#ff5f35] text-[#171714] shadow-[3px_3px_0_#171714]',
    check: 'text-[#ff5f35]',
    button: 'border-2 border-[#171714] bg-[#171714] text-white shadow-[4px_4px_0_#ff5f35]',
  },
  amber: {
    card: 'border-amber-300 bg-gradient-to-b from-amber-50 to-white',
    icon: 'bg-amber-400 text-amber-950',
    check: 'text-amber-600',
    button: 'bg-amber-400 text-amber-950',
  },
};

const PlanManagementEditor: React.FC = () => {
  const tossBillingAvailable = isTossBillingAvailable();
  const tossBillingReviewMode = isTossBillingReviewMode();
  const [annualBilling, setAnnualBilling] = useState(false);
  const [processingPlan, setProcessingPlan] = useState<MembershipPlan | null>(null);
  const [checkoutError, setCheckoutError] = useState('');
  const [checkoutPlan, setCheckoutPlan] = useState<MembershipPlanDefinition | null>(null);
  const [recurringPaymentAgreed, setRecurringPaymentAgreed] = useState(false);
  const [subscription, setSubscription] = useState<MembershipSubscription | null>(null);
  const [subscriptionBusy, setSubscriptionBusy] = useState(false);
  const [trialBusy, setTrialBusy] = useState(false);
  const [addonBusy, setAddonBusy] = useState(false);
  const [addonMessage, setAddonMessage] = useState('');
  const language = useStore((state) => state.language);
  const membershipPlan = useStore((state) => state.membershipPlan);
  const user = useStore((state) => state.user);
  const loadData = useStore((state) => state.loadData);
  const profile = useStore((state) => state.profile);
  const isKo = language === 'ko';
  const currentPlan = MEMBERSHIP_PLANS.find((plan) => plan.id === membershipPlan) || MEMBERSHIP_PLANS[0];
  const workspaces = useStore((state) => state.profileWorkspaces);
  const membershipPeriodEndsAt = useStore((state) => state.membershipPeriodEndsAt);
  const membershipGrant = useStore((state) => state.membershipGrant);
  const currentEntitlements = entitlementsForMember(membershipPlan, membershipGrant);
  const hasBetaLifetimePremium = membershipGrant === BETA_LIFETIME_PREMIUM_GRANT;
  const currentPlanDisplayedMonthlyPrice = subscription
    && subscription.planId === membershipPlan
    && subscription.amount > 0
    && ['active', 'cancel_at_period_end', 'past_due'].includes(subscription.status)
    ? (subscription.billingCycle === 'annual' ? Math.round(subscription.amount / 12) : subscription.amount)
    : currentPlan.monthlyPrice;
  const dmRulesCount = useStore((state) => state.dmRules.length);
  const profileCount = Math.max(1, workspaces.length);
  const checkoutAmount = (plan: MembershipPlanDefinition) => {
    return annualBilling ? plan.monthlyPrice * 10 : plan.monthlyPrice;
  };
  const displayedPrice = (plan: MembershipPlanDefinition) => annualBilling
    ? Math.round(checkoutAmount(plan) / 12)
    : plan.monthlyPrice;
  const planRank: Record<MembershipPlan, number> = { basic: 0, standard: 1, premium: 2 };
  const isSiteAdmin = user?.email?.trim().toLowerCase() === 'brownrice0916@gmail.com';
  const checkoutStartedAt = new Date();
  const nextBillingAt = annualBilling ? addBillingYear(checkoutStartedAt) : addBillingMonth(checkoutStartedAt);

  useEffect(() => {
    if (!user || isSiteAdmin) return;
    void getMembershipSubscription().then(setSubscription).catch(() => setSubscription(null));
  }, [isSiteAdmin, user]);

  const handleAdminPlanChange = async (plan: MembershipPlanDefinition) => {
    if (!isSiteAdmin || processingPlan !== null || plan.id === membershipPlan) return;
    setCheckoutError('');
    setProcessingPlan(plan.id);
    try {
      const result = await setOwnAdminMembershipPlan(plan.id);
      loadData({membershipPlan: result.planId, membershipPeriodEndsAt: result.periodEndsAt});
    } catch (error) {
      setCheckoutError(error instanceof Error ? error.message : '관리자 플랜을 변경하지 못했습니다.');
    } finally {
      setProcessingPlan(null);
    }
  };

  const handleCheckout = async (plan: MembershipPlanDefinition) => {
    const isCurrentTrialPurchase = plan.id === 'premium' && membershipPlan === 'premium' && subscription?.status === 'trialing';
    if (plan.id === 'basic' || (planRank[plan.id] <= planRank[membershipPlan] && !isCurrentTrialPurchase)) return;
    if (!user) {
      setCheckoutError(isKo ? '로그인 후 플랜을 결제해주세요.' : 'Please sign in before purchasing a plan.');
      return;
    }
    setCheckoutError('');
    setProcessingPlan(plan.id);
    try {
      const billingCycle = annualBilling ? 'annual' : 'monthly';
      if (!tossBillingAvailable) {
        throw new Error(isKo ? '정기결제 설정이 아직 완료되지 않았습니다. 잠시 후 다시 시도해주세요.' : 'Recurring billing is not configured yet.');
      }
      if (!recurringPaymentAgreed) {
        throw new Error(isKo ? '자동결제 내용을 확인하고 동의해주세요.' : 'Please agree to recurring billing.');
      }
      const authorization = tossBillingReviewMode
        ? { customerKey: `review_${crypto.randomUUID()}`, amount: checkoutAmount(plan) }
        : await createMembershipBillingAuthorization(plan.id, billingCycle);
      await requestTossBillingAuth({
        customerKey: authorization.customerKey,
        customerName: profile.name || user.displayName || 'LinkZip 회원',
        customerEmail: user.email || undefined,
        reviewMode: tossBillingReviewMode,
      });
    } catch (error) {
      const paymentError = error as { code?: unknown; message?: unknown };
      const message = typeof paymentError?.message === 'string' && paymentError.message.trim()
        ? paymentError.message.trim()
        : (isKo ? '결제를 시작하지 못했습니다.' : 'Unable to start payment.');
      const code = typeof paymentError?.code === 'string' ? paymentError.code.trim() : '';
      setCheckoutError(code ? `${message} (${code})` : message);
      setProcessingPlan(null);
    }
  };

  const openCheckout = (plan: MembershipPlanDefinition) => {
    setCheckoutError('');
    setRecurringPaymentAgreed(false);
    setCheckoutPlan(plan);
  };

  const closeCheckout = () => {
    if (processingPlan !== null) return;
    setCheckoutPlan(null);
    setRecurringPaymentAgreed(false);
  };

  const confirmCheckout = async () => {
    if (!checkoutPlan) return;
    await handleCheckout(checkoutPlan);
  };

  const cancelSubscription = async () => {
    if (!subscription || subscriptionBusy || !window.confirm('현재 이용기간 종료 시 자동결제를 해지할까요? 다음 결제부터 청구되지 않습니다.')) return;
    setSubscriptionBusy(true);
    setCheckoutError('');
    try {
      setSubscription(await cancelMembershipSubscription());
    } catch (error) {
      setCheckoutError(error instanceof Error ? error.message : '구독을 해지하지 못했습니다.');
    } finally {
      setSubscriptionBusy(false);
    }
  };

  const beginCreatorTrial = async () => {
    if (!user || trialBusy || membershipPlan !== 'basic') return;
    setTrialBusy(true);
    setCheckoutError('');
    try {
      const result = await startMembershipTrial();
      loadData({membershipPlan: result.planId, membershipPeriodEndsAt: result.periodEndsAt});
    } catch (error) {
      setCheckoutError(error instanceof Error ? error.message : '무료 체험을 시작하지 못했습니다.');
    } finally {
      setTrialBusy(false);
    }
  };

  const buyInstagramDmAddon = async () => {
    if (addonBusy || !subscription?.paymentMethodRegistered) return;
    if (!window.confirm('등록된 카드로 1,900원이 즉시 결제되고 자동 DM 2,000건이 30일간 추가됩니다. 구매할까요?')) return;
    setAddonBusy(true);
    setAddonMessage('');
    setCheckoutError('');
    try {
      const result = await purchaseInstagramDmAddon();
      setAddonMessage(`자동 DM ${result.addedDeliveries.toLocaleString()}건이 추가되었습니다. ${new Date(result.expiresAt).toLocaleDateString('ko-KR')}까지 사용할 수 있어요.`);
    } catch (error) {
      setCheckoutError(error instanceof Error ? error.message : '추가 DM을 구매하지 못했습니다.');
    } finally {
      setAddonBusy(false);
    }
  };

  return (
    <div className="space-y-8 pb-20 font-sans">
      <section className="overflow-hidden rounded-[28px] bg-gray-950 px-6 py-8 text-white shadow-sm sm:px-9 sm:py-10">
        <div className="flex flex-wrap items-center justify-between gap-4">
          <div className="flex items-center gap-3">
            <div className="flex h-11 w-11 items-center justify-center rounded-2xl bg-white/10"><Crown className="h-5 w-5" /></div>
            <div>
              <p className="text-[10px] font-black uppercase tracking-[0.18em] text-gray-400">{isKo ? '현재 플랜' : 'Current membership'}</p>
              <h3 className="mt-0.5 text-xl font-black">{isKo ? currentPlan.nameKo : currentPlan.name}</h3>
            </div>
          </div>
          <span className="rounded-full border border-white/15 bg-white/10 px-3 py-1.5 text-[10px] font-black">
            {hasBetaLifetimePremium ? (isKo ? '베타 평생 이용' : 'Lifetime beta access') : `${currentPlanDisplayedMonthlyPrice.toLocaleString()}${isKo ? '원 / 월' : ' KRW / month'}`}
          </span>
        </div>
        <p className="mt-5 max-w-xl text-xs font-medium leading-relaxed text-gray-300">
          {hasBetaLifetimePremium
            ? (isKo ? '비공개 베타 참여 혜택으로 비즈니스 기능을 이 계정에서 평생 이용할 수 있습니다.' : 'Your private beta benefit keeps Business active for the lifetime of this account.')
            : (isKo ? '월간 플랜은 매월, 연간 플랜은 매년 등록한 카드로 자동 결제됩니다.' : 'Monthly plans renew every month, and annual plans renew every year.')}
        </p>
        {hasBetaLifetimePremium && (
          <p className="mt-3 rounded-2xl border border-white/10 bg-white/8 px-4 py-3 text-[11px] font-bold leading-relaxed text-gray-200">
            {isKo
              ? '베타 운영 한도: 공유 파일 업로드 합계 100MB/일 · 공유 파일 다운로드 합계 100회/일'
              : 'Beta usage limits: 100MB of shared-file uploads and 100 shared-file downloads per day.'}
          </p>
        )}
        <div className="mt-5 grid grid-cols-2 gap-2 sm:grid-cols-4">
          <div className="rounded-2xl bg-white/8 px-3 py-2.5"><p className="text-[9px] font-black text-gray-400">프로필</p><strong className="mt-1 block text-sm">{profileCount}/{currentEntitlements.maxProfiles}</strong></div>
          <div className="rounded-2xl bg-white/8 px-3 py-2.5"><p className="text-[9px] font-black text-gray-400">월 자동 DM</p><strong className="mt-1 block text-sm">{currentEntitlements.maxInstagramDeliveriesPerMonth?.toLocaleString() || '무제한'}건</strong></div>
          <div className="rounded-2xl bg-white/8 px-3 py-2.5"><p className="text-[9px] font-black text-gray-400">DM 규칙</p><strong className="mt-1 block text-sm">{dmRulesCount}/{currentEntitlements.maxInstagramRules ?? '무제한'}</strong></div>
          <div className="rounded-2xl bg-white/8 px-3 py-2.5"><p className="text-[9px] font-black text-gray-400">이용 종료</p><strong className="mt-1 block text-xs">{hasBetaLifetimePremium ? '평생 유지' : membershipPeriodEndsAt ? new Date(membershipPeriodEndsAt).toLocaleDateString('ko-KR') : '무료 계속'}</strong></div>
        </div>
      </section>

      {!isSiteAdmin && subscription && subscription.status !== 'none' && subscription.status !== 'trialing' && (
        <section className="rounded-[28px] border border-gray-200 bg-white p-5 sm:p-7" aria-labelledby="subscription-status-title">
          <div className="flex flex-wrap items-start justify-between gap-4">
            <div>
              <p className="text-[10px] font-black uppercase tracking-[.18em] text-gray-400">Recurring subscription</p>
              <h3 id="subscription-status-title" className="mt-1 text-lg font-black">자동결제 관리</h3>
            </div>
            <span className={`rounded-full px-3 py-1.5 text-[10px] font-black ${subscription.status === 'active' ? 'bg-emerald-100 text-emerald-700' : subscription.status === 'past_due' ? 'bg-red-100 text-red-700' : 'bg-amber-100 text-amber-800'}`}>
              {subscription.status === 'active' ? '자동결제 이용 중' : subscription.status === 'cancel_at_period_end' ? '해지 예약됨' : subscription.status === 'past_due' ? '결제 실패' : '종료됨'}
            </span>
          </div>
          <div className="mt-5 grid gap-3 rounded-2xl bg-gray-50 p-4 text-xs sm:grid-cols-2">
            <div><p className="font-bold text-gray-400">현재 플랜</p><strong className="mt-1 block text-sm">{subscription.planName || currentPlan.nameKo}</strong></div>
            <div><p className="font-bold text-gray-400">{subscription.billingCycle === 'annual' ? '연 결제 금액' : '월 결제 금액'}</p><strong className="mt-1 block text-sm">{subscription.amount.toLocaleString()}원</strong></div>
            <div><p className="font-bold text-gray-400">등록 결제수단</p><strong className="mt-1 block text-sm">{subscription.paymentMethodRegistered ? subscription.paymentMethodSummary || '등록된 카드' : '등록되지 않음'}</strong></div>
            <div><p className="font-bold text-gray-400">{subscription.cancelAtPeriodEnd ? '이용 종료일' : '다음 결제 예정일'}</p><strong className="mt-1 block text-sm">{new Date(subscription.cancelAtPeriodEnd ? subscription.periodEndsAt || '' : subscription.nextBillingAt || '').toLocaleDateString('ko-KR')}</strong></div>
          </div>
          {subscription.status === 'past_due' && <p role="alert" className="mt-4 rounded-2xl bg-red-50 px-4 py-3 text-xs font-bold leading-6 text-red-700">등록 카드로 결제하지 못했습니다. 카드 만료·정지·한도를 확인한 뒤 카드를 다시 등록해주세요.{subscription.lastErrorCode ? ` (${subscription.lastErrorCode})` : ''}</p>}
          {subscription.status === 'cancel_at_period_end' ? <p className="mt-4 text-xs font-bold leading-6 text-amber-700">해지가 예약되었습니다. 현재 이용기간 종료 후 Basic 플랜으로 전환되며 다음 결제는 청구되지 않습니다.</p> : (subscription.status === 'active' || subscription.status === 'past_due') && <button type="button" onClick={() => void cancelSubscription()} disabled={subscriptionBusy} className="mt-4 cursor-pointer rounded-xl border border-gray-300 px-4 py-2.5 text-xs font-black text-gray-700 disabled:opacity-40">{subscriptionBusy ? '해지 처리 중' : '자동결제 해지'}</button>}
        </section>
      )}

      {isSiteAdmin && (
        <section className="rounded-[28px] border border-sky-200 bg-sky-50 p-5 sm:p-7">
          <p className="text-sm font-black text-sky-950">관리자 플랜 선택 모드</p>
          <p className="mt-1 text-xs font-semibold leading-relaxed text-sky-700">결제 없이 아래 플랜을 자유롭게 선택할 수 있습니다. 선택 즉시 실제 자동화·고객관리 권한이 변경됩니다.</p>
        </section>
      )}

      {!isSiteAdmin && <section className="rounded-[28px] border border-gray-200 bg-white p-5 sm:p-7">
        <p className="text-xs font-black text-gray-900">결제 방법</p>
        <p className="mt-2 text-[11px] font-semibold leading-5 text-gray-500">월간·연간 플랜 모두 토스페이먼츠에 등록한 카드로 자동 결제됩니다.</p>
        {tossBillingReviewMode && <p className="mt-2 rounded-xl bg-blue-50 px-3 py-2 text-[11px] font-bold leading-5 text-blue-700">카드사 심사용 테스트 모드입니다. 카드 등록창을 확인할 수 있으며 실제 결제와 플랜 변경은 발생하지 않습니다.</p>}
        {!tossBillingAvailable && <p className="mt-2 text-[11px] font-semibold text-amber-700">정기결제 기능을 준비 중입니다.</p>}
      </section>}

      {!isSiteAdmin && membershipPlan === 'basic' && (
        <section className="flex flex-col gap-4 rounded-[28px] border-2 border-[#171714] bg-[#d9ff67] p-5 sm:flex-row sm:items-center sm:justify-between sm:p-7">
          <div>
            <p className="text-[10px] font-black uppercase tracking-[.18em] text-[#5d641f]">7-day Business trial</p>
            <h3 className="mt-1 text-xl font-black text-[#171714]">비즈니스의 모든 기능을 7일 동안 직접 써보세요.</h3>
            <p className="mt-2 text-xs font-bold leading-5 text-[#555b25]">카드 등록 없이 시작하며 체험 종료 후 자동으로 무료 플랜으로 돌아갑니다.</p>
          </div>
          <button type="button" onClick={() => void beginCreatorTrial()} disabled={trialBusy} className="shrink-0 cursor-pointer rounded-2xl bg-[#171714] px-5 py-3 text-sm font-black text-white disabled:cursor-wait disabled:opacity-50">
            {trialBusy ? '체험 준비 중' : '7일 무료 체험 시작'}
          </button>
        </section>
      )}

      {!isSiteAdmin && !tossBillingReviewMode && (
        <section className="flex flex-col gap-4 rounded-[24px] border border-gray-200 bg-white p-5 sm:flex-row sm:items-center sm:justify-between sm:p-6">
          <div>
            <p className="text-[10px] font-black uppercase tracking-[.18em] text-gray-400">DM usage add-on</p>
            <h3 className="mt-1 text-lg font-black text-gray-950">자동 DM 2,000건 추가 · 1,900원</h3>
            <p className="mt-2 text-xs font-semibold leading-5 text-gray-500">구매한 날부터 30일 동안 현재 플랜 한도에 더해집니다. 자동 갱신되지 않습니다.</p>
            {addonMessage && <p className="mt-2 text-xs font-black text-emerald-700">{addonMessage}</p>}
          </div>
          <button
            type="button"
            onClick={() => void buyInstagramDmAddon()}
            disabled={addonBusy || !subscription?.paymentMethodRegistered || !['active', 'cancel_at_period_end'].includes(subscription.status)}
            className="shrink-0 cursor-pointer rounded-2xl bg-gray-950 px-5 py-3 text-sm font-black text-white disabled:cursor-not-allowed disabled:opacity-40"
          >
            {addonBusy ? '결제 확인 중' : subscription?.paymentMethodRegistered ? '2,000건 구매' : '유료 플랜 가입 후 구매'}
          </button>
        </section>
      )}

      {!isSiteAdmin && <div className="flex items-center justify-center gap-3 py-1">
        <span className={`text-sm font-black ${!annualBilling ? 'text-gray-950' : 'text-gray-400'}`}>{isKo ? '월간' : 'Monthly'}</span>
        <button
          type="button"
          role="switch"
          aria-checked={annualBilling}
          onClick={() => setAnnualBilling((value) => !value)}
          className={`relative h-9 w-[68px] rounded-full border-2 border-[#171714] p-1 transition-colors ${annualBilling ? 'bg-[#ff5f35]' : 'bg-gray-950'}`}
        >
          <span className={`block h-7 w-7 rounded-full bg-white shadow-sm transition-transform ${annualBilling ? 'translate-x-8' : 'translate-x-0'}`} />
        </button>
        <span className={`text-sm font-black ${annualBilling ? 'text-gray-950' : 'text-gray-400'}`}>{isKo ? '연간' : 'Annual'}</span>
        <span className="rounded-full bg-orange-100 px-2.5 py-1 text-[10px] font-black text-orange-600">{isKo ? '2개월 무료' : '2 months free'}</span>
      </div>}

      <div className="grid gap-5 lg:grid-cols-3 xl:gap-7">
        {MEMBERSHIP_PLANS.map((plan) => {
          const active = plan.id === membershipPlan;
          const isCurrentTrialPurchase = plan.id === 'premium' && membershipPlan === 'premium' && subscription?.status === 'trialing';
          const canPurchase = isSiteAdmin
            ? plan.id !== membershipPlan
            : plan.id !== 'basic' && (planRank[plan.id] > planRank[membershipPlan] || isCurrentTrialPurchase);
          const isProcessing = processingPlan === plan.id;
          const styles = accentStyles[plan.accent];
          return (
            <article key={plan.id} className={`relative flex min-h-[560px] flex-col rounded-[28px] border p-6 xl:p-7 ${styles.card}`}>
              {plan.recommended && <span className="absolute right-4 top-4 rounded-full border border-[#171714] bg-[#d9ff67] px-2.5 py-1 text-[9px] font-black text-[#171714]">{isKo ? '추천' : 'Recommended'}</span>}
              <div className={`flex h-10 w-10 items-center justify-center rounded-2xl ${styles.icon}`}>
                {plan.id === 'premium' ? <Crown className="h-5 w-5" /> : <Sparkles className="h-5 w-5" />}
              </div>
              <p className="mt-5 text-[10px] font-black uppercase tracking-[0.16em] text-gray-400">{plan.name}</p>
              <h3 className="mt-1 text-xl font-black text-gray-950">{isKo ? plan.nameKo : plan.name}</h3>
              <p className="mt-2 min-h-10 text-xs font-medium leading-relaxed text-gray-500">{isKo ? plan.descriptionKo : plan.description}</p>
              <div className="mt-5 flex items-end gap-1 text-gray-950">
                <strong className="text-3xl font-black tracking-tight">{displayedPrice(plan).toLocaleString()}</strong>
                <span className="pb-1 text-[11px] font-bold text-gray-500">{isKo ? '원 / 월' : 'KRW / mo'}</span>
              </div>
              {annualBilling && plan.monthlyPrice > 0 && <p className="mt-1 text-[10px] font-bold text-gray-400">{isKo ? `연 ${checkoutAmount(plan).toLocaleString()}원 · 매년 자동결제` : `${checkoutAmount(plan).toLocaleString()} KRW billed yearly`}</p>}
              <ul className="mt-5 flex-1 space-y-3">
                {(isKo ? plan.featuresKo : plan.features).map((feature) => (
                  <li key={feature} className="flex items-start gap-2 text-xs font-bold leading-relaxed text-gray-700">{feature.includes('내보내기') || feature.includes('export') ? <Download className={`mt-0.5 h-4 w-4 shrink-0 ${styles.check}`} /> : <Check className={`mt-0.5 h-4 w-4 shrink-0 ${styles.check}`} />}{feature}</li>
                ))}
              </ul>
              <button
                type="button"
                disabled={!canPurchase || processingPlan !== null}
                onClick={() => void (isSiteAdmin ? handleAdminPlanChange(plan) : openCheckout(plan))}
                className={`mt-6 flex w-full items-center justify-center gap-2 rounded-full py-3 text-xs font-black transition ${canPurchase && processingPlan === null ? 'hover:-translate-y-0.5 hover:shadow-lg' : 'cursor-not-allowed opacity-50'} ${styles.button}`}
              >
                {isProcessing && <LoaderCircle className="h-4 w-4 animate-spin" />}
                {isCurrentTrialPurchase
                  ? (isKo ? '체험 종료 후에도 계속 이용' : 'Continue after trial')
                  : active
                  ? (isKo ? '현재 플랜' : 'Current plan')
                  : isSiteAdmin
                    ? (isProcessing ? '변경 중' : `${isKo ? plan.nameKo : plan.name} 선택`)
                  : plan.id === 'basic'
                    ? (isKo ? '무료 플랜' : 'Free plan')
                    : !canPurchase
                      ? (isKo ? '현재 플랜보다 낮음' : 'Lower plan')
                      : isProcessing
                        ? (isKo ? '결제 준비 중' : 'Preparing payment')
                        : annualBilling
                            ? (isKo ? '연간 결제하기' : 'Pay annually')
                            : (isKo ? '월간 결제하기' : 'Pay monthly')}
              </button>
            </article>
          );
        })}
      </div>

      {checkoutError && <p role="alert" className="rounded-2xl bg-red-50 px-4 py-3 text-[11px] font-bold leading-relaxed text-red-700">{checkoutError}</p>}
      {!isSiteAdmin && <p className="rounded-2xl bg-gray-100 px-4 py-3 text-[11px] font-semibold leading-relaxed text-gray-500">
        {annualBilling
          ? (isKo ? '연간 플랜은 카드 등록 후 1년 금액이 결제되고 매년 자동 갱신됩니다. 플랜 관리에서 다음 결제 전까지 해지할 수 있습니다.' : 'Annual plans are charged after card registration and renew automatically every year.')
          : (isKo ? '월간 플랜은 카드 등록 후 매월 자동 결제됩니다. 플랜 관리에서 다음 결제 전까지 해지할 수 있습니다.' : 'Monthly plans are charged automatically each month after card registration.')}
      </p>}

      {!isSiteAdmin && <section className="rounded-[24px] border border-gray-200 bg-white p-5 text-gray-600 sm:p-6">
        <h3 className="text-sm font-black text-gray-950">{isKo ? '결제 및 환불 안내' : 'Payment and refund information'}</h3>
        <div className="mt-3 space-y-2 text-[11px] font-semibold leading-6">
          <p>{isKo ? '월간 플랜은 매월, 연간 플랜은 매년 자동 갱신·결제됩니다.' : 'Monthly plans renew every month, and annual plans renew every year.'}</p>
          <p>
            {isKo ? '결제 진행 시, 아래 ' : 'By proceeding with payment, you agree to the '}
            <a href="/refund-policy" target="_blank" rel="noopener noreferrer" className="font-black text-gray-950 underline underline-offset-2">
              {isKo ? '[환불·취소 정책]' : '[Refund and cancellation policy]'}
            </a>
            {isKo ? '에 동의한 것으로 간주됩니다.' : '.'}
          </p>
          <ul className="list-disc space-y-1 pl-5">
            <li>{isKo ? '서비스 이용 종료 또는 환불 요청은 이용약관과 환불·취소 정책 및 관련 법령에 따라 처리됩니다.' : 'Cancellation and refund requests are handled under the terms, refund policy, and applicable law.'}</li>
            <li>{isKo ? '장기 결제 할인 제공은 별도의 안내 없이 변경되거나 종료될 수 있습니다.' : 'Long-term payment discounts may change or end without separate notice.'}</li>
            <li>
              {isKo ? '기타 결제 및 이용권 관련 문의는 고객센터로 연락해 주세요: ' : 'For billing questions, contact customer support: '}
              <a href={`mailto:${BUSINESS_INFO.customerServiceEmail}`} className="font-black text-gray-950 underline underline-offset-2">{BUSINESS_INFO.customerServiceEmail}</a>
              <span> · </span>
              <a href={`tel:${BUSINESS_INFO.customerServicePhone.replace(/-/g, '')}`} className="font-black text-gray-950 underline underline-offset-2">{BUSINESS_INFO.customerServicePhone}</a>
            </li>
          </ul>
        </div>
      </section>}

      {checkoutPlan && !isSiteAdmin && (
        <div className="fixed inset-0 z-[80] flex items-center justify-center overflow-y-auto bg-black/60 p-4 backdrop-blur-sm" onClick={closeCheckout}>
          <section role="dialog" aria-modal="true" aria-labelledby="membership-checkout-title" className="relative w-full max-w-lg rounded-[28px] border-2 border-gray-950 bg-white p-6 text-gray-950 shadow-[8px_8px_0_#ff5f35] sm:p-8" onClick={(event) => event.stopPropagation()}>
            <button type="button" onClick={closeCheckout} disabled={processingPlan !== null} aria-label="결제 확인 창 닫기" className="absolute right-4 top-4 flex h-9 w-9 cursor-pointer items-center justify-center rounded-full hover:bg-gray-100 disabled:opacity-40"><X className="h-5 w-5" /></button>
            <p className="text-[10px] font-black uppercase tracking-[.18em] text-gray-400">Payment confirmation</p>
            <h2 id="membership-checkout-title" className="mt-2 pr-10 text-2xl font-black">{isKo ? `${checkoutPlan.nameKo} 플랜 결제 확인` : `Confirm ${checkoutPlan.name} plan`}</h2>
            <div className="mt-6 space-y-3 rounded-2xl bg-gray-50 p-4 text-sm">
              <p className="flex justify-between gap-4"><span className="font-semibold text-gray-500">플랜</span><strong>{checkoutPlan.nameKo}</strong></p>
              <p className="flex justify-between gap-4"><span className="font-semibold text-gray-500">결제 방식</span><strong>{annualBilling ? '연간 자동결제' : '월간 자동결제'}</strong></p>
              <p className="flex justify-between gap-4"><span className="font-semibold text-gray-500">결제 금액</span><strong>{checkoutAmount(checkoutPlan).toLocaleString()}원</strong></p>
              <p className="flex justify-between gap-4"><span className="font-semibold text-gray-500">최초 결제일</span><strong>{formatBillingDateKo(checkoutStartedAt)}</strong></p>
              <p className="flex justify-between gap-4"><span className="font-semibold text-gray-500">다음 결제 예정일</span><strong>{formatBillingDateKo(nextBillingAt)}</strong></p>
            </div>
            <label className="mt-4 flex cursor-pointer items-start gap-3 rounded-2xl border-2 border-gray-200 p-4">
              <input type="checkbox" checked={recurringPaymentAgreed} onChange={(event) => setRecurringPaymentAgreed(event.target.checked)} className="mt-1 h-4 w-4 accent-gray-950" />
              <span className="text-xs font-bold leading-6"><strong className="text-red-600">[필수]</strong> {annualBilling ? '매년' : '매월'} 위 금액이 등록한 결제수단으로 자동 결제되는 것에 동의합니다. 해지는 플랜 관리에서 다음 결제 전까지 신청할 수 있으며 이후 청구되지 않습니다.</span>
            </label>
            {tossBillingReviewMode && <p className="mt-4 rounded-2xl bg-blue-50 px-4 py-3 text-xs font-bold leading-6 text-blue-700">심사용 테스트 카드 등록창으로 이동합니다. 승인·청구 및 플랜 변경은 처리하지 않습니다.</p>}
            <p className="mt-4 text-xs font-semibold leading-6 text-gray-500">취소·환불 조건은 <a href="/refund-policy" target="_blank" rel="noopener noreferrer" className="font-black text-gray-950 underline underline-offset-2">환불·취소 정책</a>에서 확인할 수 있습니다.</p>
            {checkoutError && <p role="alert" className="mt-4 rounded-2xl bg-red-50 px-4 py-3 text-xs font-bold leading-6 text-red-700">{checkoutError}</p>}
            <button type="button" onClick={() => void confirmCheckout()} disabled={processingPlan !== null || !recurringPaymentAgreed} className="mt-6 flex w-full cursor-pointer items-center justify-center gap-2 rounded-2xl bg-gray-950 py-4 text-sm font-black text-white disabled:cursor-not-allowed disabled:opacity-40">
              {processingPlan !== null && <LoaderCircle className="h-4 w-4 animate-spin" />}
              카드 등록 후 {annualBilling ? '연간' : '월간'} 자동결제 시작하기
            </button>
          </section>
        </div>
      )}
    </div>
  );
};

export default PlanManagementEditor;
