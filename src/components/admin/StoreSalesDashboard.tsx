import { useEffect, useRef, useState } from 'react';
import { Banknote, Clock3, LoaderCircle, PackageCheck, RefreshCw, Search, ShoppingBag, Truck, Users } from 'lucide-react';
import clsx from 'clsx';
import { useStore } from '../../store/useStore';
import {
  fetchSalesOrdersPage,
  listBankTransferOrders,
  manageBankTransferOrder,
  refundTossPayment,
  updateSalesOrderFulfillment,
  updateSalesOrderStatus,
  type BankTransferOrderSummary,
  type SalesOrder,
  type SalesOrderPageCursor,
} from '../../services/commerceService';
import { mergeSalesOrderPages } from '../../domain/salesOrderPagination';
import { confirmInPage } from '../../utils/confirmInPage';
import {
  countSalesOrdersByView,
  matchesSalesOrderView,
  resolveSalesOrderView,
  type SalesOrderView,
} from '../../domain/salesOrderWorkflow';

const orderViewMeta: Record<SalesOrderView, { label: string; tone: string }> = {
  all: { label: '전체', tone: 'bg-gray-100 text-black/60' },
  deposit_reported: { label: '입금 확인 요청', tone: 'bg-emerald-600 text-white' },
  payment_pending: { label: '결제 대기', tone: 'bg-amber-50 text-amber-700' },
  preparing: { label: '상품 준비', tone: 'bg-blue-50 text-blue-700' },
  shipping: { label: '배송 중', tone: 'bg-violet-50 text-violet-700' },
  delivered: { label: '배송 완료', tone: 'bg-emerald-50 text-emerald-700' },
  digital_completed: { label: '디지털 완료', tone: 'bg-cyan-50 text-cyan-700' },
  cancelled: { label: '취소', tone: 'bg-gray-100 text-gray-500' },
};

const orderViews: SalesOrderView[] = ['all', 'deposit_reported', 'payment_pending', 'preparing', 'shipping', 'delivered', 'digital_completed', 'cancelled'];

const StoreSalesDashboard = () => {
  const { user, profile } = useStore();
  const [orders, setOrders] = useState<SalesOrder[]>([]);
  const [bankOrders, setBankOrders] = useState<BankTransferOrderSummary[]>([]);
  const [filter, setFilter] = useState<SalesOrderView>('all');
  const [query, setQuery] = useState('');
  const [cursor, setCursor] = useState<SalesOrderPageCursor | null>(null);
  const [hasMore, setHasMore] = useState(false);
  const [isLoading, setIsLoading] = useState(true);
  const [isLoadingMore, setIsLoadingMore] = useState(false);
  const [ordersError, setOrdersError] = useState('');
  const [reloadKey, setReloadKey] = useState(0);
  const activeOrdersQueryRef = useRef('');
  const loadingMoreRef = useRef(false);

  useEffect(() => {
    if (!user?.uid || !profile.username) {
      activeOrdersQueryRef.current = '';
      setOrders([]);
      setCursor(null);
      setHasMore(false);
      setIsLoading(false);
      return;
    }
    let active = true;
    const queryKey = `${user.uid}:${profile.username}`;
    activeOrdersQueryRef.current = queryKey;
    loadingMoreRef.current = false;
    setIsLoading(true);
    setIsLoadingMore(false);
    setOrders([]);
    setCursor(null);
    setHasMore(false);
    setOrdersError('');
    void fetchSalesOrdersPage(user.uid, profile.username).then((page) => {
      if (!active) return;
      setOrders(page.orders);
      setCursor(page.cursor);
      setHasMore(page.hasMore);
    }).catch((error) => {
      console.error('Error fetching store orders:', error);
      if (!active) return;
      setOrders([]);
      setCursor(null);
      setHasMore(false);
      setOrdersError('주문을 불러오지 못했습니다. 잠시 후 다시 시도해 주세요.');
    }).finally(() => {
      if (active) setIsLoading(false);
    });
    return () => { active = false; };
  }, [profile.username, reloadKey, user?.uid]);

  useEffect(() => {
    if (!user?.uid) {
      setBankOrders([]);
      return;
    }
    let active = true;
    const refresh = () => void listBankTransferOrders(false, profile.username).then((next) => {
      if (active) setBankOrders(next);
    }).catch((error) => console.error('Error fetching bank transfer orders:', error));
    refresh();
    const intervalId = window.setInterval(refresh, 30_000);
    const refreshWhenVisible = () => { if (document.visibilityState === 'visible') refresh(); };
    document.addEventListener('visibilitychange', refreshWhenVisible);
    return () => {
      active = false;
      window.clearInterval(intervalId);
      document.removeEventListener('visibilitychange', refreshWhenVisible);
    };
  }, [user?.uid, profile.username]);

  const profileOrders = orders;
  const paidOrders = profileOrders.filter((order) => order.status === 'paid');
  const pendingOrders = profileOrders.filter((order) => order.status === 'pending');
  const cancelledOrders = profileOrders.filter((order) => order.status === 'cancelled');
  const paidAmount = paidOrders.reduce((sum, order) => sum + order.amount, 0);
  const platformFee = paidOrders.reduce((sum, order) => sum + (order.platformFeeAmount || 0), 0);
  const estimatedSettlement = paidAmount - platformFee;
  const depositReported = new Set(bankOrders.filter((order) => order.kind === 'sales' && order.status === 'DEPOSIT_REPORTED').map((order) => order.orderNumber));
  const viewCounts = Object.fromEntries(orderViews.map((view) => [view, countSalesOrdersByView(profileOrders, view, depositReported)])) as Record<SalesOrderView, number>;

  const productSummary = Array.from(profileOrders.reduce((summary, order) => {
    const key = `${order.blockId}:${order.productId}`;
    const current = summary.get(key) || { key, name: order.productName, amount: 0, count: 0 };
    if (order.status === 'paid') {
      current.amount += order.amount;
      current.count += 1;
    }
    summary.set(key, current);
    return summary;
  }, new Map<string, { key: string; name: string; amount: number; count: number }>()).values())
    .filter((item) => item.count > 0)
    .sort((a, b) => b.amount - a.amount);

  const normalizedQuery = query.trim().toLowerCase();
  const visibleOrders = profileOrders.filter((order) => {
    if (!matchesSalesOrderView(order, filter, depositReported)) return false;
    if (!normalizedQuery) return true;
    return [order.orderNumber, order.productName, order.buyerName, order.buyerContact, order.buyerEmail]
      .some((value) => value?.toLowerCase().includes(normalizedQuery));
  });

  const loadMoreOrders = async () => {
    if (!user?.uid || !profile.username || !cursor || !hasMore || loadingMoreRef.current) return;
    const queryKey = `${user.uid}:${profile.username}`;
    loadingMoreRef.current = true;
    setIsLoadingMore(true);
    setOrdersError('');
    try {
      const page = await fetchSalesOrdersPage(user.uid, profile.username, cursor);
      if (activeOrdersQueryRef.current !== queryKey) return;
      setOrders((current) => mergeSalesOrderPages(current, page.orders));
      setCursor(page.cursor);
      setHasMore(page.hasMore);
    } catch (error) {
      console.error('Error fetching more store orders:', error);
      if (activeOrdersQueryRef.current === queryKey) {
        setOrdersError('이전 주문을 더 불러오지 못했습니다. 잠시 후 다시 시도해 주세요.');
      }
    } finally {
      if (activeOrdersQueryRef.current === queryKey) {
        loadingMoreRef.current = false;
        setIsLoadingMore(false);
      }
    }
  };

  const refreshBankOrders = async () => setBankOrders(await listBankTransferOrders(false, profile.username));

  const changePaymentStatus = async (order: SalesOrder, status: SalesOrder['status']) => {
    if (!user?.uid) return;
    if (status === 'paid' && !await confirmInPage('실제 입금 내역과 입금자명을 확인하셨나요? 확인 후 판매 완료와 파일 전달이 진행됩니다.', { confirmLabel: '입금 확인', destructive: false })) return;
    try {
      if (order.paymentProvider === 'bank_transfer') {
        await manageBankTransferOrder(order.orderNumber, status === 'paid' ? 'confirm' : 'cancel');
        await refreshBankOrders();
      } else {
        await updateSalesOrderStatus(user.uid, order.id, status);
      }
      setOrders((current) => current.map((item) => item.id === order.id ? {
        ...item,
        status,
        ...(status === 'paid' ? { fulfillmentStatus: 'preparing' as const } : {}),
      } : item));
    } catch (error) {
      alert(error instanceof Error ? error.message : '주문 상태를 변경하지 못했습니다.');
    }
  };

  const restoreOrder = async (order: SalesOrder) => {
    if (!user?.uid || !await confirmInPage('취소된 주문을 결제 대기 상태로 되돌릴까요?', { confirmLabel: '결제 대기로 변경', destructive: false })) return;
    try {
      if (order.paymentProvider === 'bank_transfer') {
        await manageBankTransferOrder(order.orderNumber, 'restore');
        await refreshBankOrders();
      } else {
        await updateSalesOrderStatus(user.uid, order.id, 'pending');
      }
      setOrders((current) => current.map((item) => item.id === order.id ? { ...item, status: 'pending' } : item));
    } catch (error) {
      alert(error instanceof Error ? error.message : '주문을 되돌리지 못했습니다.');
    }
  };

  const updateShipping = async (order: SalesOrder, fulfillmentStatus: SalesOrder['fulfillmentStatus']) => {
    if (!user?.uid) return;
    let carrier = order.carrier || '';
    let trackingNumber = order.trackingNumber || '';
    if (fulfillmentStatus === 'shipping') {
      carrier = window.prompt('택배사를 입력해 주세요.', carrier || 'CJ대한통운')?.trim() || '';
      if (!carrier) return;
      trackingNumber = window.prompt('송장번호를 입력해 주세요.', trackingNumber)?.trim() || '';
      if (!trackingNumber) return;
    }
    try {
      await updateSalesOrderFulfillment(user.uid, order.id, { fulfillmentStatus, carrier, trackingNumber });
      setOrders((current) => current.map((item) => item.id === order.id
        ? { ...item, fulfillmentStatus, carrier, trackingNumber }
        : item));
    } catch {
      alert('배송 정보를 변경하지 못했습니다.');
    }
  };

  const refundOrder = async (order: SalesOrder) => {
    const remainingAmount = order.amount - (order.refundedAmount || 0);
    const amountText = window.prompt(
      `환불할 금액을 입력해주세요. 전체 환불(${remainingAmount.toLocaleString()}원)은 비워두세요.`,
      '',
    );
    if (amountText === null) return;
    const amount = amountText.trim() === '' ? undefined : Number(amountText.replace(/[,\s]/g, ''));
    if (amount !== undefined && (!Number.isSafeInteger(amount) || amount < 1 || amount > remainingAmount)) {
      alert(`환불 금액은 1원부터 ${remainingAmount.toLocaleString()}원까지 입력할 수 있습니다.`);
      return;
    }
    const reason = window.prompt('환불 사유를 입력해주세요.', '고객 요청 환불')?.trim();
    if (!reason) return;
    const label = amount === undefined ? '전체 환불' : `${amount.toLocaleString()}원 부분 환불`;
    if (!await confirmInPage(`${order.orderNumber} 주문을 ${label}할까요? 토스 승인 후에는 되돌릴 수 없습니다.`, {
      confirmLabel: label,
      destructive: true,
    })) return;
    try {
      const result = await refundTossPayment(order.orderNumber, amount, reason);
      setOrders((current) => current.map((item) => item.id === order.id ? {
        ...item,
        status: result.status === 'cancelled' ? 'cancelled' : item.status,
        refundedAmount: result.refundedAmount,
        refundStatus: result.remainingAmount === 0 ? 'refunded' : 'partially_refunded',
      } : item));
    } catch (error) {
      alert(error instanceof Error ? error.message : '환불을 완료하지 못했습니다.');
    }
  };

  const metricCards = [
    { label: '불러온 확정 판매액', value: `${paidAmount.toLocaleString()}원`, caption: `불러온 주문 중 결제 완료 ${paidOrders.length}건`, icon: Banknote, tone: 'bg-emerald-100 text-emerald-700' },
    { label: '불러온 예상 정산액', value: `${estimatedSettlement.toLocaleString()}원`, caption: `플랫폼 수수료 ${platformFee.toLocaleString()}원 제외`, icon: PackageCheck, tone: 'bg-blue-100 text-blue-700' },
    { label: '불러온 결제 대기', value: `${pendingOrders.length}건`, caption: viewCounts.deposit_reported ? `입금 확인 요청 ${viewCounts.deposit_reported}건` : '입금 확인 요청이 없어요', icon: Clock3, tone: 'bg-amber-100 text-amber-700' },
    { label: '불러온 주문', value: `${profileOrders.length}건`, caption: `불러온 주문 중 취소 ${cancelledOrders.length}건`, icon: Users, tone: 'bg-violet-100 text-violet-700' },
  ];

  return (
    <div className="mx-auto max-w-7xl space-y-6 px-4 py-7 sm:px-8">
      <section className="overflow-hidden rounded-[2rem] border border-black/10 bg-white shadow-sm">
        <div className="border-b border-black/10 px-5 py-6 sm:px-8">
          <span className="rounded-full bg-black px-3 py-1 text-[10px] font-black text-white">COMMERCE</span>
          <h1 className="mt-4 text-3xl font-black tracking-[-0.05em] sm:text-5xl">주문·매출</h1>
          <p className="mt-2 text-sm font-semibold text-black/50">스토어와 프로필 상품의 주문, 결제, 배송을 한곳에서 관리해요.</p>
        </div>
        <div className="grid gap-3 p-5 sm:grid-cols-2 sm:p-8 xl:grid-cols-4">
          {metricCards.map(({ label, value, caption, icon: Icon, tone }) => <article key={label} className="rounded-3xl border border-black/10 bg-[#faf9f5] p-4"><span className={clsx('flex h-10 w-10 items-center justify-center rounded-2xl', tone)}><Icon className="h-5 w-5" /></span><p className="mt-4 text-[11px] font-black text-black/45">{label}</p><strong className="mt-1 block text-2xl font-black tracking-tight">{value}</strong><p className="mt-1 text-[10px] font-bold text-black/40">{caption}</p></article>)}
        </div>
      </section>

      <section className="grid gap-6 lg:grid-cols-[minmax(0,1fr)_320px]">
        <div className="overflow-hidden rounded-[2rem] border border-black/10 bg-white shadow-sm">
          <div className="flex flex-col gap-4 border-b border-black/10 p-5 sm:flex-row sm:items-center sm:justify-between sm:p-6">
            <div><h2 className="text-lg font-black">주문 관리</h2><p className="mt-1 text-xs font-semibold text-black/45">최근 주문부터 50건씩 불러옵니다. 현재 {profileOrders.length}건을 불러왔어요.</p></div>
            <div className="flex min-w-0 gap-2 sm:w-80">
              <label className="relative min-w-0 flex-1"><Search aria-hidden="true" className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-black/30" /><input value={query} onChange={(event) => setQuery(event.target.value)} placeholder="주문번호·상품·구매자 검색" className="h-11 w-full rounded-2xl border border-black/10 pl-10 pr-4 text-xs font-bold outline-none focus:border-black focus-visible:ring-2 focus-visible:ring-black/20" /></label>
              <button type="button" onClick={() => setReloadKey((key) => key + 1)} aria-label="주문 새로고침" disabled={isLoading} className="flex h-11 w-11 shrink-0 cursor-pointer items-center justify-center rounded-2xl border border-black/10 transition hover:bg-gray-50 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-black disabled:cursor-wait disabled:opacity-50"><RefreshCw aria-hidden="true" className={clsx('h-4 w-4', isLoading && 'animate-spin')} /></button>
            </div>
          </div>
          <div className="flex gap-2 overflow-x-auto border-b border-black/10 px-5 py-3 sm:px-6">
            {orderViews.map((value) => <button key={value} type="button" onClick={() => setFilter(value)} className={clsx('shrink-0 cursor-pointer rounded-full px-3 py-2 text-[11px] font-black transition', filter === value ? 'bg-black text-white' : 'bg-gray-100 text-black/50 hover:text-black')}>{orderViewMeta[value].label} {viewCounts[value]}</button>)}
          </div>
          <div className="space-y-3 p-4 sm:p-6">
            {ordersError && <div role="alert" className="rounded-2xl border border-red-200 bg-red-50 px-4 py-4 text-center text-xs font-bold text-red-700"><p>{ordersError}</p><button type="button" onClick={() => orders.length > 0 ? void loadMoreOrders() : setReloadKey((key) => key + 1)} className="mt-3 min-h-11 cursor-pointer rounded-xl border border-red-200 bg-white px-4 py-2 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-red-700">다시 시도</button></div>}
            {isLoading && <div role="status" className="flex min-h-36 items-center justify-center gap-2 rounded-2xl bg-gray-50 text-xs font-bold text-black/45"><LoaderCircle aria-hidden="true" className="h-5 w-5 animate-spin" />주문을 불러오는 중입니다.</div>}
            {!isLoading && !ordersError && visibleOrders.length === 0 && <div className="rounded-2xl border-2 border-dashed border-black/10 px-4 py-12 text-center text-xs font-bold text-black/35">조건에 맞는 주문이 없습니다.</div>}
            {visibleOrders.map((order) => {
              const reported = depositReported.has(order.orderNumber);
              const workflowView = resolveSalesOrderView(order, depositReported);
              const source = order.blockId.startsWith('store-') ? '스토어' : '프로필 상품';
              const sourceTone = order.blockId.startsWith('store-')
                ? 'border-violet-200 bg-violet-100 text-violet-700'
                : 'border-sky-200 bg-sky-100 text-sky-700';
              return <article key={order.id} className={clsx('rounded-2xl border p-4', reported ? 'border-emerald-300 bg-emerald-50/60' : 'border-black/10 bg-white')}>
                <div className="flex flex-wrap items-start justify-between gap-3">
                  <div className="min-w-0"><div className="flex flex-wrap items-center gap-1.5"><span className={clsx('rounded-full border px-2 py-1 text-[9px] font-black', sourceTone)}>{source}</span><span className={clsx('rounded-full px-2 py-1 text-[9px] font-black', orderViewMeta[workflowView].tone)}>{orderViewMeta[workflowView].label}</span></div><h3 className="mt-2 truncate text-sm font-black">{order.productName}</h3><p className="mt-1 font-mono text-[10px] font-bold text-black/35">{order.orderNumber}</p></div>
                  <strong className="shrink-0 text-base font-black">{order.amount.toLocaleString()}원</strong>
                </div>
                <div className="mt-3 grid gap-1 text-[11px] font-semibold text-black/55 sm:grid-cols-2"><p>{order.buyerName || '이름 없음'} · {order.buyerContact}</p><p className="break-all sm:text-right">{order.buyerEmail || '이메일 없음'}</p></div>
                {order.shippingAddress && <div className="mt-3 rounded-xl bg-gray-50 px-3 py-2.5 text-[10px] font-semibold leading-5 text-black/55"><p>{order.shippingAddress}</p>{order.trackingNumber && <p className="mt-1 font-black text-blue-700">{order.carrier} · {order.trackingNumber}</p>}</div>}
                <div className="mt-3 flex flex-wrap justify-end gap-2">
                  {order.status === 'pending' && <>{order.paymentProvider === 'bank_transfer' && <button type="button" onClick={() => void changePaymentStatus(order, 'paid')} className="cursor-pointer rounded-xl bg-black px-3 py-2 text-[10px] font-black text-white">입금 확인</button>}<button type="button" onClick={() => void changePaymentStatus(order, 'cancelled')} className="cursor-pointer rounded-xl border border-black/10 px-3 py-2 text-[10px] font-black text-black/50">주문 취소</button></>}
                  {order.status === 'paid' && order.paymentProvider === 'toss' && <button type="button" onClick={() => void refundOrder(order)} className="cursor-pointer rounded-xl border border-red-200 bg-red-50 px-3 py-2 text-[10px] font-black text-red-700">{order.refundedAmount ? '추가 환불' : '환불'}</button>}
                  {order.status === 'paid' && order.salesType === 'product' && (order.fulfillmentStatus === 'preparing' || order.fulfillmentStatus === 'payment_pending') && <button type="button" onClick={() => void updateShipping(order, 'shipping')} className="flex cursor-pointer items-center gap-1 rounded-xl bg-blue-600 px-3 py-2 text-[10px] font-black text-white"><Truck className="h-3.5 w-3.5" />배송 시작</button>}
                  {order.status === 'paid' && order.salesType === 'product' && order.fulfillmentStatus === 'shipping' && <><button type="button" onClick={() => void updateShipping(order, 'shipping')} className="flex cursor-pointer items-center gap-1 rounded-xl bg-blue-600 px-3 py-2 text-[10px] font-black text-white"><Truck className="h-3.5 w-3.5" />송장 수정</button><button type="button" onClick={() => void updateShipping(order, 'delivered')} className="cursor-pointer rounded-xl border border-black/10 px-3 py-2 text-[10px] font-black">배송 완료</button></>}
                  {order.status === 'cancelled' && order.refundStatus !== 'refunded' && <button type="button" onClick={() => void restoreOrder(order)} className="cursor-pointer rounded-xl border border-black/10 px-3 py-2 text-[10px] font-black">결제 대기로 복원</button>}
                </div>
              </article>;
            })}
            {!isLoading && !ordersError && hasMore && <button type="button" onClick={() => void loadMoreOrders()} disabled={isLoadingMore} className="flex min-h-11 w-full cursor-pointer items-center justify-center gap-2 rounded-2xl border border-black/10 bg-gray-50 px-4 py-3 text-xs font-black transition hover:bg-gray-100 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-black disabled:cursor-wait disabled:opacity-60">{isLoadingMore && <LoaderCircle aria-hidden="true" className="h-4 w-4 animate-spin" />}{isLoadingMore ? '이전 주문을 불러오는 중입니다.' : '이전 주문 50건 더 보기'}</button>}
            {!isLoading && orders.length > 0 && !hasMore && <p className="py-2 text-center text-[11px] font-bold text-black/35">모든 주문을 불러왔습니다.</p>}
          </div>
        </div>

        <aside className="h-fit rounded-[2rem] border border-black/10 bg-white p-5 shadow-sm sm:p-6 lg:sticky lg:top-28">
          <div className="flex items-center gap-3"><span className="flex h-10 w-10 items-center justify-center rounded-2xl bg-black text-white"><ShoppingBag className="h-5 w-5" /></span><div><h2 className="text-sm font-black">상품별 판매</h2><p className="text-[10px] font-bold text-black/40">불러온 결제 완료 주문 기준</p></div></div>
          <div className="mt-5 space-y-3">
            {productSummary.length === 0 && <p className="rounded-2xl bg-gray-50 px-3 py-8 text-center text-xs font-bold text-black/35">아직 확정된 판매가 없어요.</p>}
            {productSummary.map((item, index) => <div key={item.key} className="flex items-center gap-3 border-b border-black/5 pb-3 last:border-0"><span className="flex h-7 w-7 shrink-0 items-center justify-center rounded-full bg-gray-100 text-[10px] font-black">{index + 1}</span><div className="min-w-0 flex-1"><p className="truncate text-xs font-black">{item.name}</p><p className="mt-0.5 text-[10px] font-bold text-black/40">{item.count}건</p></div><strong className="shrink-0 text-xs font-black">{item.amount.toLocaleString()}원</strong></div>)}
          </div>
          <p className="mt-5 rounded-2xl bg-[#f7f3ea] p-3 text-[10px] font-semibold leading-5 text-black/50">예상 정산액은 LinkZip 플랫폼 수수료를 제외한 값이며, PG 수수료·환불·정산 보류에 따라 실제 금액과 달라질 수 있어요.</p>
        </aside>
      </section>
    </div>
  );
};

export default StoreSalesDashboard;
