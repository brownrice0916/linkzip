import { useCallback, useEffect, useState } from 'react';
import { ArrowLeft, Clock3, CreditCard, LoaderCircle, MapPin, Package, RotateCcw, Save, Truck, UserRound } from 'lucide-react';
import { useNavigate, useParams } from 'react-router-dom';
import {
  cancelPendingSalesOrder, completeSalesAftercare, fetchSalesOrder, manageBankTransferOrder, refundTossPayment, shipSalesOrder, updateSalesOrderManagement,
  updateSalesOrderStatus, type SalesOrder, type SalesOrderManagementUpdates,
} from '../services/commerceService';
import {
  afterSalesLabels, canMoveAfterSales, canMoveFulfillment, fulfillmentLabels, normalizeAfterSalesState,
  orderPrimaryStatus, paymentLabels, type AfterSalesState, type OrderStatusHistoryEntry,
} from '../domain/salesOrderManagement';
import { useStore } from '../store/useStore';
import { confirmInPage } from '../utils/confirmInPage';
import { isE2ERuntime } from '../lib/e2eRuntime';

const dateText = (value: SalesOrder['createdAt'] | string | null | undefined) => {
  const date = typeof value === 'string' ? new Date(value) : new Date((value?.seconds || 0) * 1000);
  return Number.isNaN(date.getTime()) ? '-' : new Intl.DateTimeFormat('ko-KR', { dateStyle: 'medium', timeStyle: 'short' }).format(date);
};

const Card = ({ title, icon: Icon, children }: { title: string; icon: typeof Package; children: React.ReactNode }) => <section className="rounded-[2rem] border border-black/10 bg-white p-5 sm:p-7"><div className="flex items-center gap-2"><Icon className="h-5 w-5" /><h2 className="text-lg font-black">{title}</h2></div><div className="mt-5">{children}</div></section>;
const Row = ({ label, value }: { label: string; value?: React.ReactNode }) => <div className="flex items-start justify-between gap-5 border-b border-black/5 py-3 last:border-0"><dt className="shrink-0 text-xs font-bold text-black/40">{label}</dt><dd className="min-w-0 break-words text-right text-xs font-black">{value || '-'}</dd></div>;

export default function StoreOrderDetailPage() {
  const navigate = useNavigate();
  const { orderId = '' } = useParams();
  const { user, profile } = useStore();
  const [order, setOrder] = useState<SalesOrder | null>(null);
  const [loading, setLoading] = useState(true);
  const [processing, setProcessing] = useState('');
  const [error, setError] = useState('');
  const [success, setSuccess] = useState('');
  const [carrier, setCarrier] = useState('');
  const [trackingNumber, setTrackingNumber] = useState('');
  const [notifyBuyer, setNotifyBuyer] = useState(true);
  const [memo, setMemo] = useState('');
  const [requestType, setRequestType] = useState<'exchange' | 'return' | 'refund'>('exchange');
  const [requestReason, setRequestReason] = useState('');
  const [requestDetail, setRequestDetail] = useState('');
  const [sellerResponse, setSellerResponse] = useState('');

  const load = useCallback(async () => {
    if (!user?.uid || !profile.username) return;
    setLoading(true); setError('');
    try {
      const next = await fetchSalesOrder(user.uid, profile.username, orderId);
      setOrder(next);
      if (next) { setCarrier(next.carrier || ''); setTrackingNumber(next.trackingNumber || ''); setMemo(next.sellerMemo || ''); }
    } catch (cause) {
      console.error('Order detail load failed:', cause);
      setError('주문 상세 정보를 불러오지 못했어요. 잠시 후 다시 시도해 주세요.');
    } finally { setLoading(false); }
  }, [orderId, profile.username, user?.uid]);

  useEffect(() => { void load(); }, [load]);

  const history = (from: string, to: string, reason: string, note = ''): OrderStatusHistoryEntry => ({
    id: crypto.randomUUID(), from, to, reason, note, actorUid: user?.uid || '', actorLabel: '판매자', createdAt: new Date().toISOString(),
  });

  const saveManagement = async (label: string, updates: SalesOrderManagementUpdates, entry: OrderStatusHistoryEntry) => {
    if (!user?.uid || !order || processing) return null;
    setProcessing(label); setError(''); setSuccess('');
    try {
      const next = await updateSalesOrderManagement(user.uid, order.id, {
        status: order.status, fulfillmentStatus: order.fulfillmentStatus, afterSalesStatus: normalizeAfterSalesState(order.afterSalesStatus),
      }, updates, entry);
      setOrder(next); setSuccess(`${label} 처리가 완료됐어요.`); return next;
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : `${label} 처리에 실패했어요. 입력 내용은 유지되며 다시 시도할 수 있어요.`);
      return null;
    } finally { setProcessing(''); }
  };

  const changePayment = async (nextStatus: 'paid' | 'cancelled') => {
    if (!user?.uid || !order || processing) return;
    if (nextStatus === 'paid' && order.paymentProvider !== 'bank_transfer') { setError('카드 결제는 토스페이먼츠 승인 결과로만 결제 완료 처리할 수 있어요.'); return; }
    const confirmed = await confirmInPage(nextStatus === 'paid' ? '실제 입금 내역과 입금자명을 확인하셨나요?' : '이 주문을 취소할까요?', { confirmLabel: nextStatus === 'paid' ? '입금 확인' : '주문 취소', destructive: nextStatus === 'cancelled' });
    if (!confirmed) return;
    setProcessing(nextStatus === 'paid' ? '입금 확인' : '주문 취소'); setError('');
    try {
      if (order.paymentProvider === 'bank_transfer') {
        await manageBankTransferOrder(order.orderNumber, nextStatus === 'paid' ? 'confirm' : 'cancel');
        if (isE2ERuntime) await updateSalesOrderStatus(user.uid, order.id, nextStatus);
      } else {
        if (nextStatus === 'cancelled') await cancelPendingSalesOrder(user.uid, order.id);
        else await updateSalesOrderStatus(user.uid, order.id, nextStatus);
      }
      const refreshed = await fetchSalesOrder(user.uid, profile.username, order.id);
      if (!refreshed) throw new Error('변경된 주문을 다시 불러오지 못했어요.');
      const withHistory = await updateSalesOrderManagement(user.uid, order.id, {
        status: refreshed.status, fulfillmentStatus: refreshed.fulfillmentStatus, afterSalesStatus: normalizeAfterSalesState(refreshed.afterSalesStatus),
      }, {}, history(paymentLabels[order.status], paymentLabels[nextStatus], nextStatus === 'paid' ? '판매자 입금 확인' : '판매자 주문 취소'));
      setOrder(withHistory); setSuccess(`${nextStatus === 'paid' ? '입금 확인' : '주문 취소'} 처리가 완료됐어요.`);
    } catch (cause) { setError(cause instanceof Error ? cause.message : '주문 상태를 변경하지 못했어요.'); }
    finally { setProcessing(''); }
  };

  const ship = async () => {
    if (!user?.uid || !order || !canMoveFulfillment(order, 'shipping') || processing) return;
    if (!carrier.trim() || !trackingNumber.trim()) { setError('택배사와 운송장 번호를 모두 입력해 주세요.'); return; }
    setProcessing('발송'); setError(''); setSuccess('');
    try {
      const result = await shipSalesOrder(user.uid, order.id, carrier.trim(), trackingNumber.trim(), notifyBuyer);
      const refreshed = await fetchSalesOrder(user.uid, profile.username, order.id);
      if (!refreshed) throw new Error('발송된 주문을 다시 불러오지 못했어요.');
      setOrder(refreshed);
      setSuccess(result.notificationStatus === 'sent' ? '발송 처리와 구매자 이메일 안내가 완료됐어요.'
        : result.notificationStatus === 'failed' ? '발송 처리는 완료됐지만 이메일 안내 전송에 실패했어요. 구매자에게 별도로 안내해 주세요.'
          : result.notificationStatus === 'no_email' ? '발송 처리는 완료됐지만 구매자 이메일이 없어 안내를 보내지 않았어요.' : '발송 처리가 완료됐어요.');
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : '발송 처리에 실패했어요.');
    } finally { setProcessing(''); }
  };

  const completeDelivery = async () => {
    if (!order || !canMoveFulfillment(order, 'delivered')) return;
    await saveManagement('배송 완료', { fulfillmentStatus: 'delivered', deliveredAt: new Date().toISOString() }, history(fulfillmentLabels[order.fulfillmentStatus], fulfillmentLabels.delivered, '판매자 배송 완료 처리'));
  };

  const recordRequest = async () => {
    if (!order || !requestReason.trim()) { setError('고객 요청 사유를 입력해 주세요.'); return; }
    const next = `${requestType}_requested` as AfterSalesState;
    if (!canMoveAfterSales(normalizeAfterSalesState(order.afterSalesStatus), next)) { setError('현재 주문 상태에서는 새 요청을 접수할 수 없어요.'); return; }
    const saved = await saveManagement('고객 요청 접수', {
      afterSalesStatus: next,
      afterSalesRequest: { type: requestType, reason: requestReason.trim(), detail: requestDetail.trim(), requestedAt: new Date().toISOString() },
    }, history(afterSalesLabels[normalizeAfterSalesState(order.afterSalesStatus)], afterSalesLabels[next], '고객 요청 기록', requestReason.trim()));
    if (saved) { setRequestReason(''); setRequestDetail(''); }
  };

  const moveAfterSales = async (next: AfterSalesState, reason: string) => {
    if (!order) return;
    const current = normalizeAfterSalesState(order.afterSalesStatus);
    if (!canMoveAfterSales(current, next)) { setError('허용되지 않은 상태 변경이에요. 새로고침 후 다시 확인해 주세요.'); return; }
    if (next === 'none' && !sellerResponse.trim()) { setError('요청을 거절하는 사유를 입력해 주세요.'); return; }
    if ((next === 'return_completed' || next === 'exchange_completed') && user?.uid) {
      setProcessing('요청 처리 완료'); setError(''); setSuccess('');
      try {
        await completeSalesAftercare(user.uid, order.id, next, sellerResponse.trim());
        const refreshed = await fetchSalesOrder(user.uid, profile.username, order.id);
        if (!refreshed) throw new Error('처리된 주문을 다시 불러오지 못했어요.');
        setOrder(refreshed);
        setSuccess(next === 'return_completed' ? '반품 완료 처리와 재고 복구가 완료됐어요.' : '교환 완료 처리가 완료됐어요.');
      } catch (cause) { setError(cause instanceof Error ? cause.message : '요청을 완료 처리하지 못했어요.'); }
      finally { setProcessing(''); }
      return;
    }
    await saveManagement(reason, {
      afterSalesStatus: next,
      afterSalesRequest: order.afterSalesRequest ? { ...order.afterSalesRequest, sellerResponse: sellerResponse.trim(), ...(next.endsWith('_completed') ? { completedAt: new Date().toISOString() } : {}) } : undefined,
    }, history(afterSalesLabels[current], afterSalesLabels[next], reason, sellerResponse.trim()));
  };

  const processRefund = async () => {
    if (!order || processing || (order.afterSalesStatus !== 'refund_requested' && order.afterSalesStatus !== 'refund_processing')) return;
    if (order.paymentProvider !== 'toss') { setError('계좌이체 주문은 자동 환불할 수 없어요. 실제 송금 후 별도의 환불 완료 기록 기능이 필요합니다.'); return; }
    const confirmed = await confirmInPage(`${order.orderNumber} 주문의 남은 결제금액을 전액 환불할까요? 토스 승인 후에는 되돌릴 수 없습니다.`, { confirmLabel: '전액 환불', destructive: true });
    if (!confirmed) return;
    let working = order;
    if (order.afterSalesStatus === 'refund_requested') {
      const next = await saveManagement('환불 처리 시작', { afterSalesStatus: 'refund_processing' }, history(afterSalesLabels.refund_requested, afterSalesLabels.refund_processing, '토스 환불 처리 시작'));
      if (!next) return;
      working = next;
    }
    setProcessing('환불'); setError('');
    try {
      const result = await refundTossPayment(working.orderNumber, undefined, working.afterSalesRequest?.reason || '고객 요청 환불');
      const refreshed = await fetchSalesOrder(user!.uid, profile.username, working.id);
      const base = refreshed || { ...working, status: result.remainingAmount === 0 ? 'cancelled' as const : working.status, refundedAmount: result.refundedAmount };
      const completed = await updateSalesOrderManagement(user!.uid, working.id, { status: base.status, fulfillmentStatus: base.fulfillmentStatus, afterSalesStatus: 'refund_processing' }, {
        afterSalesStatus: 'refund_completed', afterSalesRequest: base.afterSalesRequest ? { ...base.afterSalesRequest, completedAt: new Date().toISOString() } : undefined,
      }, history(afterSalesLabels.refund_processing, afterSalesLabels.refund_completed, '토스페이먼츠 환불 완료', `${result.refundedAmount.toLocaleString()}원 환불`));
      setOrder({ ...completed, refundedAmount: result.refundedAmount }); setSuccess('토스페이먼츠 환불이 완료됐어요.');
    } catch (cause) { setError(cause instanceof Error ? cause.message : '환불 결과를 확인하지 못했어요. 중복 요청하지 말고 주문 상태를 다시 확인해 주세요.'); }
    finally { setProcessing(''); }
  };

  if (loading) return <main className="flex min-h-screen items-center justify-center bg-[#f2f3f5]"><LoaderCircle className="h-7 w-7 animate-spin" /><span className="ml-3 text-sm font-black">주문을 불러오는 중...</span></main>;
  if (!order) return <main className="flex min-h-screen items-center justify-center bg-[#f2f3f5] p-5"><section className="rounded-3xl border-2 border-black bg-white p-8 text-center"><h1 className="text-2xl font-black">주문을 찾을 수 없어요</h1><p className="mt-2 text-sm font-semibold text-black/45">다른 스토어의 주문이거나 삭제된 주문일 수 있어요.</p><button type="button" onClick={() => navigate('/admin/store/orders')} className="mt-6 rounded-2xl bg-black px-6 py-3 text-sm font-black text-white">주문 목록으로</button></section></main>;

  const afterSales = normalizeAfterSalesState(order.afterSalesStatus);
  const requestPending = afterSales.endsWith('_requested');
  const requestProcessing = afterSales.endsWith('_processing');
  return <main className="min-h-screen bg-[#f2f3f5] text-[#171714]">
    <header className="sticky top-0 z-30 border-b border-black/10 bg-white/95 backdrop-blur-xl"><div className="mx-auto flex max-w-6xl items-center justify-between px-4 py-3 sm:px-8"><button type="button" onClick={() => navigate('/admin/store/orders')} className="flex items-center gap-2 rounded-full px-3 py-2 text-sm font-black hover:bg-black/5"><ArrowLeft className="h-5 w-5" /> 주문 목록</button><span className="rounded-full bg-black px-3 py-2 text-[11px] font-black text-white">{orderPrimaryStatus(order)}</span></div></header>
    <div className="mx-auto max-w-6xl px-4 py-7 sm:px-8"><p className="font-mono text-xs font-black text-black/35">{order.orderNumber}</p><h1 className="mt-2 text-3xl font-black tracking-[-0.05em] sm:text-5xl">{order.productName}</h1><p className="mt-2 text-sm font-semibold text-black/45">{dateText(order.createdAt)} 주문</p>
      {(error || success) && <div role={error ? 'alert' : 'status'} className={`mt-5 rounded-2xl border px-4 py-3 text-sm font-bold ${error ? 'border-red-200 bg-red-50 text-red-700' : 'border-emerald-200 bg-emerald-50 text-emerald-700'}`}>{error || success}</div>}
      <div className="mt-6 grid gap-5 lg:grid-cols-[minmax(0,1fr)_360px]">
        <div className="space-y-5">
          <Card title="주문 정보" icon={Package}><dl><Row label="상품 유형" value={order.salesType === 'digital_file' ? '디지털 상품' : '실물 상품'} /><Row label="수량" value={`${order.quantity || 1}개`} /><Row label="상품 금액" value={`${(order.productAmount ?? order.amount - (order.shippingFee || 0)).toLocaleString()}원`} />{order.salesType === 'product' && <Row label="배송비" value={`${(order.shippingFee || 0).toLocaleString()}원`} />}<Row label="최종 결제 금액" value={<strong className="text-base">{order.amount.toLocaleString()}원</strong>} /></dl></Card>
          <Card title="구매자 정보" icon={UserRound}><dl><Row label="이름" value={order.buyerName} /><Row label="연락처" value={order.buyerContact} /><Row label="이메일" value={order.buyerEmail} /></dl></Card>
          {order.salesType === 'product' && <Card title="배송 정보" icon={MapPin}><dl><Row label="수령인" value={order.buyerName} /><Row label="연락처" value={order.buyerContact} /><Row label="주소" value={`${order.postalCode || ''} ${order.shippingAddress || ''}`} /><Row label="배송 요청사항" value={order.orderRequest} /><Row label="택배사·운송장" value={order.trackingNumber ? `${order.carrier} · ${order.trackingNumber}` : '발송 전'} /><Row label="발송일" value={dateText(order.shippedAt)} /><Row label="배송 완료일" value={dateText(order.deliveredAt)} /></dl></Card>}
          <Card title="처리 이력" icon={Clock3}>{!order.statusHistory?.length ? <p className="rounded-2xl bg-gray-50 px-4 py-8 text-center text-xs font-bold text-black/35">아직 기록된 처리 이력이 없어요. 기존 주문도 다음 변경부터 기록됩니다.</p> : <ol className="space-y-4">{[...order.statusHistory].reverse().map((entry) => <li key={entry.id} className="border-l-2 border-black/15 pl-4"><p className="text-xs font-black">{entry.from} → {entry.to}</p><p className="mt-1 text-[11px] font-semibold text-black/50">{entry.reason}{entry.note ? ` · ${entry.note}` : ''}</p><p className="mt-1 text-[10px] font-bold text-black/30">{dateText(entry.createdAt)} · {entry.actorLabel}</p></li>)}</ol>}</Card>
        </div>
        <aside className="space-y-5">
          <Card title="결제 정보" icon={CreditCard}><dl><Row label="결제 방식" value={order.paymentMethod || (order.paymentProvider === 'bank_transfer' ? '계좌이체' : '토스페이먼츠')} /><Row label="결제 상태" value={paymentLabels[order.status]} /><Row label="결제 완료일" value={dateText(order.paidAt)} /><Row label="환불 금액" value={`${(order.refundedAmount || 0).toLocaleString()}원`} /></dl>{order.status === 'pending' && <div className="mt-4 grid grid-cols-2 gap-2">{order.paymentProvider === 'bank_transfer' && <button type="button" disabled={Boolean(processing)} onClick={() => void changePayment('paid')} className="rounded-2xl bg-black px-3 py-3 text-xs font-black text-white disabled:opacity-40">입금 확인</button>}<button type="button" disabled={Boolean(processing)} onClick={() => void changePayment('cancelled')} className="rounded-2xl border-2 border-black px-3 py-3 text-xs font-black disabled:opacity-40">주문 취소</button></div>}</Card>

          {order.salesType === 'product' && order.status === 'paid' && <Card title="배송 처리" icon={Truck}><p className="text-xs font-black">현재 {fulfillmentLabels[order.fulfillmentStatus]}</p>{(order.fulfillmentStatus === 'preparing' || order.fulfillmentStatus === 'payment_pending') && <div className="mt-4 space-y-3"><label className="block text-xs font-black">택배사<input value={carrier} onChange={(event) => setCarrier(event.target.value)} className="mt-2 w-full rounded-xl border-2 border-black/10 px-3 py-3 text-sm" /></label><label className="block text-xs font-black">운송장 번호<input value={trackingNumber} onChange={(event) => setTrackingNumber(event.target.value)} className="mt-2 w-full rounded-xl border-2 border-black/10 px-3 py-3 text-sm" /></label><label className={`flex items-center gap-2 text-[11px] font-bold ${order.buyerEmail ? 'text-black/60' : 'text-black/30'}`}><input type="checkbox" checked={notifyBuyer && Boolean(order.buyerEmail)} onChange={(event) => setNotifyBuyer(event.target.checked)} disabled={!order.buyerEmail} /> {order.buyerEmail ? '구매자 이메일로 발송 안내 보내기' : '구매자 이메일이 없어 발송 안내를 보낼 수 없어요'}</label><button type="button" disabled={Boolean(processing)} onClick={() => void ship()} className="w-full rounded-2xl bg-black px-4 py-3 text-xs font-black text-white disabled:opacity-40">{processing === '발송' ? '처리 중...' : '운송장 등록 및 발송'}</button></div>}{order.fulfillmentStatus === 'shipping' && <button type="button" disabled={Boolean(processing)} onClick={() => void completeDelivery()} className="mt-4 w-full rounded-2xl bg-black px-4 py-3 text-xs font-black text-white disabled:opacity-40">배송 완료 처리</button>}</Card>}

          <Card title="교환·반품·환불" icon={RotateCcw}>{afterSales === 'none' ? <div className="space-y-3"><p className="text-xs font-semibold leading-5 text-black/45">전화나 문의로 접수된 고객 요청을 주문에 기록해 주세요.</p><select aria-label="요청 유형" value={requestType} onChange={(event) => setRequestType(event.target.value as typeof requestType)} className="h-11 w-full rounded-xl border-2 border-black/10 px-3 text-xs font-black"><option value="exchange">교환 요청</option><option value="return">반품 요청</option><option value="refund">환불 요청</option></select><input aria-label="요청 사유" value={requestReason} onChange={(event) => setRequestReason(event.target.value)} placeholder="요청 사유 (필수)" className="h-11 w-full rounded-xl border-2 border-black/10 px-3 text-xs font-bold" /><textarea aria-label="요청 상세 내용" value={requestDetail} onChange={(event) => setRequestDetail(event.target.value)} placeholder="상세 내용" className="min-h-20 w-full rounded-xl border-2 border-black/10 p-3 text-xs font-bold" /><button type="button" disabled={Boolean(processing) || order.status !== 'paid'} onClick={() => void recordRequest()} className="w-full rounded-2xl border-2 border-black px-4 py-3 text-xs font-black disabled:opacity-35">고객 요청 기록하기</button></div> : <div><span className="rounded-full bg-amber-100 px-3 py-1.5 text-[11px] font-black text-amber-800">{afterSalesLabels[afterSales]}</span><dl className="mt-4"><Row label="요청 사유" value={order.afterSalesRequest?.reason} /><Row label="상세 내용" value={order.afterSalesRequest?.detail} /><Row label="요청일" value={dateText(order.afterSalesRequest?.requestedAt)} /></dl>{(requestPending || requestProcessing) && <textarea aria-label="판매자 답변" value={sellerResponse} onChange={(event) => setSellerResponse(event.target.value)} placeholder="거절 사유 또는 처리 메모" className="mt-3 min-h-20 w-full rounded-xl border-2 border-black/10 p-3 text-xs font-bold" />}{requestPending && afterSales !== 'refund_requested' && <div className="mt-3 grid grid-cols-2 gap-2"><button type="button" disabled={Boolean(processing)} onClick={() => void moveAfterSales(afterSales.replace('_requested', '_processing') as AfterSalesState, `${afterSales.startsWith('exchange') ? '교환' : '반품'} 승인`)} className="rounded-xl bg-black px-3 py-3 text-xs font-black text-white">승인</button><button type="button" disabled={Boolean(processing)} onClick={() => void moveAfterSales('none', '요청 거절')} className="rounded-xl border-2 border-black px-3 py-3 text-xs font-black">거절</button></div>}{requestProcessing && afterSales !== 'refund_processing' && <button type="button" disabled={Boolean(processing)} onClick={() => void moveAfterSales(afterSales.replace('_processing', '_completed') as AfterSalesState, '요청 처리 완료')} className="mt-3 w-full rounded-xl bg-black px-3 py-3 text-xs font-black text-white">처리 완료</button>}{(afterSales === 'refund_requested' || afterSales === 'refund_processing') && <div className="mt-3 space-y-2"><button type="button" disabled={Boolean(processing)} onClick={() => void processRefund()} className="w-full rounded-xl bg-red-600 px-3 py-3 text-xs font-black text-white disabled:opacity-40">{processing ? '처리 중...' : '토스 전액 환불 처리'}</button>{afterSales === 'refund_requested' && <button type="button" disabled={Boolean(processing)} onClick={() => void moveAfterSales('none', '환불 요청 거절')} className="w-full rounded-xl border-2 border-black px-3 py-3 text-xs font-black">환불 요청 거절</button>}</div>}</div>}</Card>

          <Card title="판매자 메모" icon={Save}><textarea aria-label="판매자 메모" value={memo} onChange={(event) => setMemo(event.target.value)} maxLength={1000} placeholder="구매자에게 공개되지 않는 메모" className="min-h-24 w-full rounded-xl border-2 border-black/10 p-3 text-xs font-bold" /><button type="button" disabled={Boolean(processing) || memo === (order.sellerMemo || '')} onClick={() => void saveManagement('메모 저장', { sellerMemo: memo }, history('판매자 메모', '판매자 메모', '판매자 메모 변경'))} className="mt-3 flex w-full items-center justify-center gap-2 rounded-xl bg-black px-3 py-3 text-xs font-black text-white disabled:opacity-35"><Save className="h-4 w-4" /> {processing === '메모 저장' ? '저장 중...' : '메모 저장'}</button></Card>
        </aside>
      </div>
    </div>
    {processing && <div className="fixed bottom-5 left-1/2 z-50 flex -translate-x-1/2 items-center gap-2 rounded-full bg-black px-5 py-3 text-xs font-black text-white shadow-xl"><LoaderCircle className="h-4 w-4 animate-spin" /> {processing} 처리 중...</div>}
  </main>;
}
