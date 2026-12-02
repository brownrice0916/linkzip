import { useEffect, useMemo, useState } from 'react';
import { ArrowLeft, CalendarDays, ChevronRight, Clock3, PackageCheck, RefreshCw, RotateCcw, Search, ShoppingBag, Truck } from 'lucide-react';
import { useNavigate } from 'react-router-dom';
import { fetchSalesOrdersPage, listBankTransferOrders, type SalesOrder } from '../services/commerceService';
import { afterSalesLabels, matchesOrderFilter, orderPrimaryStatus, type OrderFilter } from '../domain/salesOrderManagement';
import { useStore } from '../store/useStore';

const filters: Array<[OrderFilter, string]> = [
  ['all', '전체'], ['pending', '입금 대기'], ['paid', '결제 완료'], ['preparing', '상품 준비'],
  ['shipping', '배송 중'], ['delivered', '배송 완료'], ['cancelled', '취소'],
  ['exchange', '교환'], ['return', '반품'], ['refund', '환불'],
];

const orderDate = (value: SalesOrder['createdAt']) => {
  if (typeof value === 'string') return new Date(value);
  return new Date((value?.seconds || 0) * 1000);
};

const formatDate = (value: SalesOrder['createdAt']) => {
  const date = orderDate(value);
  return Number.isNaN(date.getTime()) ? '-' : new Intl.DateTimeFormat('ko-KR', { dateStyle: 'medium', timeStyle: 'short' }).format(date);
};

const toneFor = (label: string) => {
  if (label.includes('완료')) return 'bg-emerald-100 text-emerald-700';
  if (label.includes('대기') || label.includes('요청')) return 'bg-amber-100 text-amber-800';
  if (label.includes('배송') || label.includes('준비')) return 'bg-blue-100 text-blue-700';
  if (label.includes('취소') || label.includes('환불') || label.includes('반품')) return 'bg-red-50 text-red-700';
  return 'bg-gray-100 text-black/55';
};

export default function StoreOrdersPage() {
  const navigate = useNavigate();
  const { user, profile } = useStore();
  const [orders, setOrders] = useState<SalesOrder[]>([]);
  const [depositReported, setDepositReported] = useState<Set<string>>(new Set());
  const [filter, setFilter] = useState<OrderFilter>('all');
  const [period, setPeriod] = useState<'all' | 'today' | '7' | '30' | 'custom'>('30');
  const [from, setFrom] = useState('');
  const [to, setTo] = useState('');
  const [query, setQuery] = useState('');
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [reloadKey, setReloadKey] = useState(0);

  useEffect(() => {
    if (!user?.uid || !profile.username) { setLoading(false); return; }
    let active = true;
    setLoading(true);
    setError('');
    void fetchSalesOrdersPage(user.uid, profile.username)
      .then((page) => { if (active) setOrders(page.orders); })
      .catch((cause) => {
        console.error('Order list load failed:', cause);
        if (active) setError('주문을 불러오지 못했어요. 입력하거나 변경된 내용은 없으며, 잠시 후 다시 시도해 주세요.');
      })
      .finally(() => { if (active) setLoading(false); });
    void listBankTransferOrders().then((bankOrders) => {
      if (active) setDepositReported(new Set(bankOrders.filter((order) => order.kind === 'sales' && order.status === 'DEPOSIT_REPORTED').map((order) => order.orderNumber)));
    }).catch((cause) => console.error('Deposit report list load failed:', cause));
    return () => { active = false; };
  }, [profile.username, reloadKey, user?.uid]);

  const visible = useMemo(() => {
    const normalized = query.trim().toLowerCase();
    const now = new Date();
    const start = period === 'today' ? new Date(now.getFullYear(), now.getMonth(), now.getDate())
      : period === '7' ? new Date(now.getTime() - 7 * 86400000)
        : period === '30' ? new Date(now.getTime() - 30 * 86400000)
          : period === 'custom' && from ? new Date(`${from}T00:00:00`) : null;
    const end = period === 'custom' && to ? new Date(`${to}T23:59:59.999`) : null;
    return orders.filter((order) => {
      const date = orderDate(order.createdAt);
      if (!matchesOrderFilter(order, filter)) return false;
      if (start && date < start) return false;
      if (end && date > end) return false;
      if (!normalized) return true;
      return [order.orderNumber, order.productName, order.buyerName, order.buyerContact, order.buyerEmail]
        .some((value) => value?.toLowerCase().includes(normalized));
    });
  }, [filter, from, orders, period, query, to]);

  const metrics = [
    { label: '신규 주문', value: orders.filter((order) => order.status === 'paid' && order.fulfillmentStatus === 'preparing').length, icon: ShoppingBag },
    { label: '입금 대기', value: orders.filter((order) => order.status === 'pending').length, icon: Clock3 },
    { label: '상품 준비 중', value: orders.filter((order) => order.salesType === 'product' && order.status === 'paid' && order.fulfillmentStatus === 'preparing').length, icon: PackageCheck },
    { label: '배송 중', value: orders.filter((order) => order.fulfillmentStatus === 'shipping').length, icon: Truck },
    { label: '교환·반품 요청', value: orders.filter((order) => /^(exchange|return)_requested$/.test(order.afterSalesStatus || '')).length, icon: RotateCcw },
    { label: '환불 요청', value: orders.filter((order) => order.afterSalesStatus === 'refund_requested').length, icon: RefreshCw },
  ];

  return <main className="min-h-screen bg-[#f2f3f5] text-[#171714]">
    <header className="sticky top-0 z-30 border-b border-black/10 bg-white/95 backdrop-blur-xl"><div className="mx-auto flex max-w-7xl items-center justify-between px-4 py-3 sm:px-8"><button type="button" onClick={() => navigate('/admin/store')} className="flex items-center gap-2 rounded-full px-3 py-2 text-sm font-black hover:bg-black/5"><ArrowLeft className="h-5 w-5" /> 스토어 관리</button><button type="button" onClick={() => setReloadKey((key) => key + 1)} disabled={loading} className="flex items-center gap-2 rounded-full border-2 border-black px-4 py-2 text-xs font-black disabled:opacity-40"><RefreshCw className={`h-4 w-4 ${loading ? 'animate-spin' : ''}`} /> 새로고침</button></div></header>
    <div className="mx-auto max-w-7xl px-4 py-7 sm:px-8">
      <p className="text-[10px] font-black tracking-[0.2em] text-black/40">LINKZIP STORE</p><h1 className="mt-2 text-4xl font-black tracking-[-0.06em] sm:text-6xl">주문·배송 관리</h1><p className="mt-3 text-sm font-semibold text-black/50">결제부터 배송, 교환·반품·환불 요청까지 주문별로 확인하고 처리해요.</p>

      <section className="mt-7 grid grid-cols-2 gap-3 sm:grid-cols-3 xl:grid-cols-6" aria-label="주문 현황">{metrics.map(({ label, value, icon: Icon }) => <article key={label} className="rounded-3xl border border-black/10 bg-white p-4"><Icon className="h-5 w-5" /><p className="mt-4 text-[10px] font-black text-black/45">{label}</p><strong className="mt-1 block text-2xl font-black">{value}건</strong></article>)}</section>

      <section className="mt-6 overflow-hidden rounded-[2rem] border border-black/10 bg-white">
        <div className="grid gap-3 border-b border-black/10 p-4 lg:grid-cols-[minmax(240px,1fr)_auto] lg:p-6">
          <label className="relative"><span className="sr-only">주문 검색</span><Search className="absolute left-4 top-1/2 h-4 w-4 -translate-y-1/2 text-black/30" /><input value={query} onChange={(event) => setQuery(event.target.value)} placeholder="주문번호·상품·구매자 검색" className="h-12 w-full rounded-2xl border-2 border-black/10 pl-11 pr-4 text-sm font-bold outline-none focus:border-black" /></label>
          <div className="flex flex-wrap items-center gap-2"><CalendarDays className="h-4 w-4 text-black/40" /><select aria-label="주문 기간" value={period} onChange={(event) => setPeriod(event.target.value as typeof period)} className="h-12 rounded-2xl border-2 border-black/10 bg-white px-3 text-xs font-black"><option value="today">오늘</option><option value="7">최근 7일</option><option value="30">최근 30일</option><option value="all">전체 기간</option><option value="custom">직접 선택</option></select>{period === 'custom' && <><input aria-label="시작일" type="date" value={from} onChange={(event) => setFrom(event.target.value)} className="h-12 min-w-0 rounded-2xl border-2 border-black/10 px-3 text-xs font-bold" /><input aria-label="종료일" type="date" value={to} onChange={(event) => setTo(event.target.value)} className="h-12 min-w-0 rounded-2xl border-2 border-black/10 px-3 text-xs font-bold" /></>}</div>
        </div>
        <div className="flex gap-2 overflow-x-auto border-b border-black/10 px-4 py-3 sm:px-6">{filters.map(([value, label]) => { const count = orders.filter((order) => matchesOrderFilter(order, value)).length; return <button key={value} type="button" onClick={() => setFilter(value)} aria-pressed={filter === value} className={`shrink-0 rounded-full px-3 py-2 text-[11px] font-black ${filter === value ? 'bg-black text-white' : 'bg-gray-100 text-black/55'}`}>{label} {count}</button>; })}</div>

        <div className="space-y-3 p-4 sm:p-6">
          {loading && <div role="status" className="flex min-h-48 items-center justify-center gap-2 text-sm font-bold text-black/40"><RefreshCw className="h-5 w-5 animate-spin" /> 주문을 불러오는 중...</div>}
          {!loading && error && <div role="alert" className="rounded-3xl border border-red-200 bg-red-50 p-6 text-center text-sm font-bold text-red-700"><p>{error}</p><button type="button" onClick={() => setReloadKey((key) => key + 1)} className="mt-4 rounded-2xl bg-black px-5 py-3 text-xs font-black text-white">다시 시도</button></div>}
          {!loading && !error && visible.length === 0 && <div className="rounded-3xl border-2 border-dashed border-black/10 px-5 py-14 text-center"><ShoppingBag className="mx-auto h-9 w-9 text-black/20" /><h2 className="mt-4 text-xl font-black">{orders.length ? '조건에 맞는 주문이 없어요' : '아직 접수된 주문이 없어요'}</h2><p className="mt-2 text-sm font-semibold text-black/45">스토어 공개 여부와 판매 상품 상태를 확인해 주세요.</p><div className="mt-5 flex flex-wrap justify-center gap-2"><button type="button" onClick={() => navigate('/admin/store?section=products')} className="rounded-2xl border-2 border-black px-5 py-3 text-xs font-black">상품 관리</button><button type="button" onClick={() => navigate('/admin/store?section=design')} className="rounded-2xl bg-black px-5 py-3 text-xs font-black text-white">스토어 미리보기</button></div></div>}
          {visible.map((order) => { const primary = depositReported.has(order.orderNumber) ? '입금 확인 요청' : orderPrimaryStatus(order); const after = order.afterSalesStatus && order.afterSalesStatus !== 'none' ? afterSalesLabels[order.afterSalesStatus] : ''; return <article key={order.id} className="grid gap-4 rounded-3xl border-2 border-black/10 p-4 transition hover:border-black/30 sm:grid-cols-[minmax(0,1fr)_auto] sm:p-5"><div className="min-w-0"><div className="flex flex-wrap gap-2"><span className={`rounded-full px-2.5 py-1 text-[10px] font-black ${toneFor(primary)}`}>{primary}</span><span className="rounded-full bg-gray-100 px-2.5 py-1 text-[10px] font-black">{order.salesType === 'digital_file' ? '디지털' : '실물 상품'}</span>{after && after !== primary && <span className="rounded-full bg-red-50 px-2.5 py-1 text-[10px] font-black text-red-700">{after}</span>}</div><h2 className="mt-3 truncate text-base font-black">{order.productName}</h2><p className="mt-1 font-mono text-[10px] font-bold text-black/35">{order.orderNumber} · {formatDate(order.createdAt)}</p><p className="mt-3 text-xs font-semibold text-black/55">{order.buyerName || '이름 없음'} · {order.buyerContact || '연락처 없음'} · {order.buyerEmail || '이메일 없음'}</p></div><div className="flex items-center justify-between gap-4 sm:flex-col sm:items-end"><strong className="text-lg font-black">{order.amount.toLocaleString()}원</strong><button type="button" onClick={() => navigate(`/admin/store/orders/${order.id}`)} className="flex items-center gap-1 rounded-2xl bg-black px-4 py-3 text-xs font-black text-white">주문 상세 <ChevronRight className="h-4 w-4" /></button></div></article>; })}
        </div>
      </section>
    </div>
  </main>;
}
