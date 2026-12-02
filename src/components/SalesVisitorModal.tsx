import React, { useEffect, useRef, useState } from 'react';
import { ArrowLeft, Check, Download, MapPin, Minus, Package, Plus, Search, ShoppingBag, X } from 'lucide-react';
import { useStore, type CustomLink, type UserProfile } from '../store/useStore';
import {
  createSalesOrder,
  lookupSalesOrders,
  requestSalesAftercare,
  type PaymentOrderResult,
  type PublicOrderLookupResult,
} from '../services/commerceService';
import { isTossPaymentAvailable, requestTossPayment } from '../services/tossPaymentService';
import { openKakaoPostcode } from '../lib/kakaoPostcode';
import BankTransferInstructions from './BankTransferInstructions';
import { useModalFocusTrap } from '../hooks/useModalFocusTrap';
import { resolveCheckoutProductIndex } from '../domain/salesCheckout';

interface SalesVisitorModalProps {
  isOpen: boolean;
  onClose: () => void;
  block: CustomLink;
  profile: UserProfile;
  ownerUid?: string;
  initialProductId?: string;
  beforeCreateOrder?: () => Promise<'ready' | 'cancelled' | 'failed'>;
  isBlockAvailable?: boolean;
  initialView?: 'detail' | 'lookup';
}

const paymentLabel: Record<PublicOrderLookupResult['status'], string> = { pending: '결제 대기', paid: '결제 완료', cancelled: '주문 취소' };
const fulfillmentLabel: Record<PublicOrderLookupResult['fulfillmentStatus'], string> = { payment_pending: '결제 대기', preparing: '상품 준비 중', shipping: '배송 중', delivered: '배송 완료' };
const aftercareLabel: Record<string, string> = { exchange_requested: '교환 요청 접수', exchange_processing: '교환 처리 중', exchange_completed: '교환 완료', return_requested: '반품 요청 접수', return_processing: '반품 처리 중', return_completed: '반품 완료', refund_requested: '환불 요청 접수', refund_processing: '환불 처리 중', refund_completed: '환불 완료' };
const fulfillmentText = (order: PublicOrderLookupResult) => order.salesType === 'digital_file'
  ? order.status === 'paid' ? '다운로드 가능' : order.status === 'cancelled' ? '다운로드 종료' : '결제 대기'
  : fulfillmentLabel[order.fulfillmentStatus];

export const SalesVisitorModal: React.FC<SalesVisitorModalProps> = ({ isOpen, onClose, block, profile, ownerUid, initialProductId, beforeCreateOrder, isBlockAvailable = true, initialView = 'detail' }) => {
  const signedInUser = useStore((state) => state.user);
  const tossPaymentAvailable = isTossPaymentAvailable();
  const config = block.salesConfig || { mainText: block.title || '실물 상품 판매', description: '상품 설명을 확인해주세요.', products: [] };
  const storefront = profile.storefront;
  const sellerName = storefront?.sellerName?.trim()
    || config.sellerInfo?.sellerName?.trim()
    || profile.name?.trim()
    || profile.username;
  const sellerContact = [storefront?.contactEmail, storefront?.contactPhone].filter(Boolean).join(' · ')
    || config.sellerInfo?.contactInfo?.trim();
  const sellerAddress = storefront?.businessAddress?.trim() || config.sellerInfo?.address?.trim();
  const isPhysical = config.salesType !== 'digital_file';
  const [view, setView] = useState<'detail' | 'checkout' | 'lookup'>(initialView);
  const [detailTab, setDetailTab] = useState<'info' | 'reviews' | 'seller'>('info');
  const [selectedProductIndex, setSelectedProductIndex] = useState(0);
  const [quantity, setQuantity] = useState(1);
  const [paymentProvider, setPaymentProvider] = useState<'toss' | 'bank_transfer'>(() => tossPaymentAvailable ? 'toss' : 'bank_transfer');
  const [submitting, setSubmitting] = useState(false);
  const [preparingCheckout, setPreparingCheckout] = useState(false);
  const [buyerName, setBuyerName] = useState('');
  const [buyerContact, setBuyerContact] = useState('');
  const [buyerEmail, setBuyerEmail] = useState('');
  const [postalCode, setPostalCode] = useState('');
  const [baseAddress, setBaseAddress] = useState('');
  const [detailAddress, setDetailAddress] = useState('');
  const [orderRequest, setOrderRequest] = useState('');
  const [agreed, setAgreed] = useState(false);
  const [lookupOrderNumber, setLookupOrderNumber] = useState('');
  const [lookupContact, setLookupContact] = useState('');
  const [lookupEmail, setLookupEmail] = useState('');
  const [lookupMode, setLookupMode] = useState<'account' | 'contact'>(signedInUser ? 'account' : 'contact');
  const [lookupLoading, setLookupLoading] = useState(false);
  const [lookupResults, setLookupResults] = useState<PublicOrderLookupResult[] | null>(null);
  const [aftercareOrderNumber, setAftercareOrderNumber] = useState('');
  const [aftercareType, setAftercareType] = useState<'exchange' | 'return' | 'refund'>('exchange');
  const [aftercareReason, setAftercareReason] = useState('');
  const [aftercareDetail, setAftercareDetail] = useState('');
  const [aftercareSubmitting, setAftercareSubmitting] = useState(false);
  const [aftercareSuccess, setAftercareSuccess] = useState('');
  const [purchaseError, setPurchaseError] = useState<{ message: string; field?: string } | null>(null);
  const [lookupError, setLookupError] = useState('');
  const [bankOrder, setBankOrder] = useState<PaymentOrderResult | null>(null);
  const detailAddressRef = useRef<HTMLInputElement>(null);
  const dialogRef = useRef<HTMLElement>(null);
  const checkoutRequestRef = useRef(0);
  const checkoutPendingRef = useRef(false);
  const initializedBlockIdRef = useRef<string | null>(null);
  const automaticLookupRef = useRef('');
  const latestBlockRef = useRef(block);
  const isBlockAvailableRef = useRef(isBlockAvailable);
  latestBlockRef.current = block;
  isBlockAvailableRef.current = isBlockAvailable;
  useModalFocusTrap(isOpen, dialogRef, onClose);

  useEffect(() => {
    if (!isOpen || initializedBlockIdRef.current === block.id) return;
    initializedBlockIdRef.current = block.id;
    const requestedIndex = config.products?.findIndex((product) => product.id === initialProductId) ?? -1;
    setSelectedProductIndex(requestedIndex >= 0 ? requestedIndex : 0);
    setView(initialView);
    setDetailTab('info');
    setQuantity(1);
    setLookupResults(null);
    setPurchaseError(null);
    setLookupError('');
    setAftercareOrderNumber('');
    setAftercareReason('');
    setAftercareDetail('');
    setAftercareSuccess('');
    setBankOrder(null);
    automaticLookupRef.current = '';
  }, [isOpen, block.id, config.products, initialProductId, initialView]);

  useEffect(() => () => {
    checkoutRequestRef.current += 1;
  }, []);

  const activeProduct = config.products?.[selectedProductIndex] || { id: 'prod-1', name: config.mainText || '상품', price: 50000, fileName: 'digital_content.pdf' };
  const unitPrice = activeProduct.discountPrice ?? activeProduct.price;
  const shippingFee = isPhysical ? Math.max(0, activeProduct.shippingFee ?? 0) : 0;
  const productAmount = unitPrice * quantity;
  const totalAmount = productAmount + shippingFee;
  const maxQuantity = Math.max(1, Math.min(activeProduct.stock || 10, 10));

  const closeModal = () => {
    checkoutRequestRef.current += 1;
    checkoutPendingRef.current = false;
    setPreparingCheckout(false);
    onClose();
  };

  const handleStartCheckout = async () => {
    if (checkoutPendingRef.current) return;
    checkoutPendingRef.current = true;
    const requestId = checkoutRequestRef.current + 1;
    checkoutRequestRef.current = requestId;
    const requestedProductId = activeProduct.id;
    setPreparingCheckout(true);
    setPurchaseError(null);
    try {
      const preparationResult = beforeCreateOrder ? await beforeCreateOrder() : 'ready';
      if (preparationResult === 'cancelled') return;
      if (preparationResult === 'failed') {
        throw new Error('변경사항을 저장하지 못했습니다. 다시 시도해주세요.');
      }
      if (checkoutRequestRef.current !== requestId) return;
      if (!isBlockAvailableRef.current) {
        throw new Error('저장 후 선택한 상품을 확인할 수 없습니다. 상품 공개 상태를 확인해주세요.');
      }
      const latestBlock = latestBlockRef.current;
      const latestProductIndex = resolveCheckoutProductIndex(latestBlock, requestedProductId);
      if (latestProductIndex < 0) {
        throw new Error('저장 후 선택한 상품을 확인할 수 없습니다. 상품 공개 상태를 확인해주세요.');
      }
      setSelectedProductIndex(latestProductIndex);
      setView('checkout');
    } catch (error) {
      if (checkoutRequestRef.current !== requestId) return;
      setPurchaseError({ message: error instanceof Error ? error.message : '변경사항을 저장하지 못했습니다. 다시 시도해주세요.' });
    } finally {
      if (checkoutRequestRef.current === requestId) {
        checkoutPendingRef.current = false;
        setPreparingCheckout(false);
      }
    }
  };

  const handleAddressSearch = async () => {
    try {
      await openKakaoPostcode((result) => {
        setPostalCode(result.zonecode);
        setBaseAddress(result.userSelectedType === 'R' ? result.roadAddress : result.jibunAddress || result.address);
        window.setTimeout(() => detailAddressRef.current?.focus(), 0);
      });
    } catch (error) {
      alert(error instanceof Error ? error.message : '주소 검색을 열지 못했습니다.');
    }
  };

  const handlePurchaseRequest = async () => {
    const showError = (message: string, field?: string) => {
      setPurchaseError({ message, field });
      if (field) window.requestAnimationFrame(() => document.getElementById(field)?.focus());
    };
    if (!buyerName.trim()) return showError('받는 분을 입력해주세요.', 'sales-buyer-name');
    if (!buyerContact.trim()) return showError('휴대폰 번호를 입력해주세요.', 'sales-buyer-contact');
    if (!/^01\d{8,9}$/.test(buyerContact.replace(/\D/g, ''))) return showError('국내 휴대폰 번호를 정확히 입력해주세요.', 'sales-buyer-contact');
    if (buyerEmail && !/^\S+@\S+\.\S+$/.test(buyerEmail)) return showError('이메일 주소를 정확히 입력해주세요.', 'sales-buyer-email');
    if (!isPhysical && !buyerEmail.trim()) return showError('이메일을 입력해주세요.', 'sales-buyer-email');
    if (isPhysical && (!postalCode || !baseAddress.trim())) return showError('주소 검색으로 배송지 주소를 선택해주세요.', 'sales-address-search');
    if (isPhysical && !detailAddress.trim()) return showError('상세주소를 입력해주세요.', 'sales-detail-address');
    if (!agreed) return showError('주문 및 개인정보 수집·이용에 동의해주세요.', 'sales-order-agreement');
    if (!ownerUid) return showError('판매자 정보를 확인할 수 없습니다.');
    try {
      setSubmitting(true);
      setPurchaseError(null);
      const result = await createSalesOrder(ownerUid, {
        blockId: block.id,
        targetUsername: profile.username,
        productId: activeProduct.id,
        productName: activeProduct.name,
        amount: totalAmount,
        quantity,
        productAmount,
        shippingFee,
        salesType: config.salesType || 'product',
        buyerName: buyerName.trim(),
        buyerContact: buyerContact.trim(),
        buyerEmail: buyerEmail.trim(),
        shippingAddress: isPhysical ? `[${postalCode}] ${baseAddress.trim()} ${detailAddress.trim()}` : '',
        postalCode: isPhysical ? postalCode : '',
        orderRequest: orderRequest.trim(),
        paymentProvider,
        depositorName: buyerName.trim(),
      });
      if (paymentProvider === 'bank_transfer') {
        if (!result.bankTransfer) throw new Error('계좌이체 안내를 불러오지 못했습니다.');
        setBankOrder(result);
        return;
      }
      await requestTossPayment({
        orderId: result.orderNumber,
        orderName: result.orderName,
        amount: result.amount,
        customerName: buyerName.trim(),
        customerEmail: buyerEmail.trim() || undefined,
        customerMobilePhone: buyerContact,
        targetUsername: profile.username,
        paymentKind: 'sales',
      });
    } catch (error) {
      console.error('Failed to create sales order:', error);
      setPurchaseError({ message: error instanceof Error ? error.message : '주문을 시작하지 못했습니다. 잠시 후 다시 시도해주세요.' });
    } finally {
      setSubmitting(false);
    }
  };

  const handleLookup = async (mode: 'account' | 'contact' = signedInUser ? 'account' : 'contact') => {
    if (mode === 'contact' && !/^\S+@\S+\.\S+$/.test(lookupEmail.trim())) {
      setLookupError('주문할 때 입력한 이메일을 정확히 입력해주세요.');
      return window.requestAnimationFrame(() => document.getElementById('sales-lookup-email')?.focus());
    }
    if (mode === 'contact' && !/^\d{9,15}$/.test(lookupContact.replace(/\D/g, ''))) {
      setLookupError('주문할 때 입력한 휴대폰 번호를 정확히 입력해주세요.');
      return window.requestAnimationFrame(() => document.getElementById('sales-lookup-contact')?.focus());
    }
    if (!ownerUid) return setLookupError('판매자 정보를 확인할 수 없습니다.');
    try {
      setLookupLoading(true);
      setLookupError('');
      setLookupMode(mode);
      setLookupResults(await lookupSalesOrders(ownerUid, mode === 'account'
        ? { accountOnly: true }
        : { orderNumber: lookupOrderNumber, buyerContact: lookupContact, buyerEmail: lookupEmail }));
    } catch (error) {
      setLookupError(error instanceof Error ? error.message : '주문 정보를 조회하지 못했습니다.');
    } finally {
      setLookupLoading(false);
    }
  };

  const handleAftercareRequest = async (order: PublicOrderLookupResult) => {
    if (!ownerUid || aftercareSubmitting) return;
    if (!aftercareReason.trim()) {
      setLookupError('교환·반품·환불 요청 사유를 입력해주세요.');
      return;
    }
    try {
      setAftercareSubmitting(true); setLookupError(''); setAftercareSuccess('');
      await requestSalesAftercare(ownerUid, order.orderNumber, lookupContact, {
        type: order.salesType === 'digital_file' ? 'refund' : aftercareType,
        reason: aftercareReason.trim(), detail: aftercareDetail.trim(),
      });
      setLookupResults(await lookupSalesOrders(ownerUid, lookupMode === 'account'
        ? { accountOnly: true }
        : { orderNumber: lookupOrderNumber, buyerContact: lookupContact, buyerEmail: lookupEmail }));
      setAftercareOrderNumber(''); setAftercareReason(''); setAftercareDetail('');
      setAftercareSuccess('요청이 판매자에게 접수됐어요. 처리 상태는 주문조회에서 확인할 수 있어요.');
    } catch (error) {
      setLookupError(error instanceof Error ? error.message : '요청을 접수하지 못했습니다.');
    } finally { setAftercareSubmitting(false); }
  };

  useEffect(() => {
    if (!isOpen || view !== 'lookup' || !signedInUser || !ownerUid) return;
    const lookupKey = `${ownerUid}:${signedInUser.uid}`;
    if (automaticLookupRef.current === lookupKey) return;
    automaticLookupRef.current = lookupKey;
    void handleLookup('account');
  }, [isOpen, view, signedInUser, ownerUid]);

  if (!isOpen) return null;
  const image = config.image || block.icon;
  const fieldClass = 'w-full rounded-2xl border border-gray-200 bg-white px-4 py-4 text-sm font-semibold outline-none transition focus:border-black';

  return (
    <div className="fixed inset-0 z-[70] overflow-y-auto bg-black/60 font-sans backdrop-blur-sm">
      <div className="min-h-full p-0 sm:flex sm:items-center sm:justify-center sm:p-5">
        <section ref={dialogRef} role="dialog" aria-modal="true" aria-label={`${activeProduct.name} 구매`} tabIndex={-1} className="relative min-h-screen w-full bg-white sm:min-h-0 sm:max-w-5xl sm:overflow-hidden sm:rounded-[2rem] sm:border sm:border-gray-200 sm:shadow-2xl">
          <header className="sticky top-0 z-20 flex h-16 items-center justify-between border-b border-gray-100 bg-white/95 px-4 backdrop-blur-xl sm:px-6">
            <button type="button" onClick={() => view === 'detail' ? closeModal() : setView('detail')} className="flex cursor-pointer items-center gap-2 rounded-full p-2 text-sm font-black hover:bg-gray-100" aria-label="뒤로 가기">{view === 'detail' ? <X className="h-5 w-5" /> : <ArrowLeft className="h-5 w-5" />}<span className="hidden sm:inline">{view === 'detail' ? '닫기' : '상품으로'}</span></button>
            <strong className="text-sm font-black">{view === 'checkout' ? '주문·결제' : view === 'lookup' ? '주문 조회' : '상품 정보'}</strong>
            <button type="button" onClick={() => setView('lookup')} className="cursor-pointer rounded-full px-3 py-2 text-xs font-black hover:bg-gray-100">주문조회</button>
          </header>

          {view === 'lookup' ? <div className="mx-auto max-w-xl space-y-4 p-5 sm:p-8">
            {signedInUser && <section className="rounded-2xl border-2 border-black bg-[#f6f4ee] p-4">
              <p className="text-xs font-semibold leading-5 text-black/60"><strong className="text-black">{signedInUser.displayName || signedInUser.email || '로그인 계정'}</strong>으로 구매한 주문을 자동으로 불러옵니다.</p>
              <button type="button" onClick={() => void handleLookup('account')} disabled={lookupLoading} className="mt-3 w-full cursor-pointer rounded-xl bg-black px-4 py-3 text-xs font-black text-white disabled:opacity-50">{lookupLoading && lookupMode === 'account' ? '내 주문 불러오는 중...' : '내 주문 새로고침'}</button>
            </section>}
            <section className="space-y-3 rounded-2xl bg-gray-50 p-4">
              <div><h3 className="text-sm font-black">{signedInUser ? '다른 정보로 주문했나요?' : '비회원 주문 조회'}</h3><p className="mt-1 text-xs font-semibold leading-5 text-gray-500">주문번호가 없어도 주문할 때 입력한 이메일과 휴대폰 번호로 찾을 수 있어요.</p></div>
              <label htmlFor="sales-lookup-email" className="block text-xs font-black text-gray-700">주문자 이메일 *<input id="sales-lookup-email" type="email" autoComplete="email" value={lookupEmail} onChange={(event) => { setLookupEmail(event.target.value); setLookupError(''); }} placeholder="name@example.com" aria-invalid={Boolean(lookupError)} aria-describedby={lookupError ? 'sales-lookup-error' : undefined} className={`mt-2 ${fieldClass}`} /></label>
              <label htmlFor="sales-lookup-contact" className="block text-xs font-black text-gray-700">주문자 휴대폰 번호 *<input id="sales-lookup-contact" type="tel" inputMode="tel" autoComplete="tel" value={lookupContact} onChange={(event) => { setLookupContact(event.target.value); setLookupError(''); }} placeholder="010-0000-0000" aria-invalid={Boolean(lookupError)} aria-describedby={lookupError ? 'sales-lookup-error' : undefined} className={`mt-2 ${fieldClass}`} /></label>
              <label htmlFor="sales-lookup-order" className="block text-xs font-black text-gray-700">주문번호 <span className="font-semibold text-gray-400">(선택)</span><input id="sales-lookup-order" value={lookupOrderNumber} onChange={(event) => { setLookupOrderNumber(event.target.value); setLookupError(''); }} placeholder="알고 있다면 입력해주세요" autoComplete="off" aria-invalid={Boolean(lookupError)} aria-describedby={lookupError ? 'sales-lookup-error' : undefined} className={`mt-2 ${fieldClass}`} /></label>
              <button type="button" onClick={() => void handleLookup('contact')} disabled={lookupLoading} aria-busy={lookupLoading} className="flex w-full cursor-pointer items-center justify-center gap-2 rounded-2xl bg-black px-5 py-4 text-sm font-black text-white disabled:opacity-50"><Search className="h-4 w-4" />{lookupLoading && lookupMode === 'contact' ? '조회 중...' : '주문 조회'}</button>
            </section>
            {lookupError && <p id="sales-lookup-error" role="alert" aria-live="assertive" className="rounded-2xl bg-red-50 px-4 py-3 text-xs font-bold text-red-600">{lookupError}</p>}
            {aftercareSuccess && <p role="status" className="rounded-2xl bg-emerald-50 px-4 py-3 text-xs font-bold text-emerald-700">{aftercareSuccess}</p>}
            <div aria-live="polite" aria-busy={lookupLoading}>{lookupResults?.map((order) => <article key={order.orderNumber} className="mb-4 rounded-2xl border border-gray-200 p-4 text-xs"><div className="flex justify-between gap-3"><strong>{order.productName}</strong><strong>{order.amount.toLocaleString()}원</strong></div><p className="mt-1 font-mono text-gray-400">{order.orderNumber}</p><div className="mt-3 flex flex-wrap gap-2"><span className="rounded-full bg-gray-100 px-2 py-1 font-bold">{paymentLabel[order.status]}</span><span className="rounded-full bg-emerald-50 px-2 py-1 font-bold text-emerald-700">{fulfillmentText(order)}</span>{order.afterSalesStatus && order.afterSalesStatus !== 'none' && <span className="rounded-full bg-amber-50 px-2 py-1 font-bold text-amber-700">{aftercareLabel[order.afterSalesStatus] || '요청 처리 중'}</span>}</div>{order.trackingNumber && <p className="mt-3 rounded-xl bg-gray-50 px-3 py-2 font-semibold">{order.carrier} · {order.trackingNumber}</p>}{order.afterSalesRequest?.sellerResponse && <p className="mt-3 rounded-xl bg-blue-50 px-3 py-2 font-semibold text-blue-800">판매자 답변: {order.afterSalesRequest.sellerResponse}</p>}{order.downloadUrl && <div className="mt-4 rounded-2xl bg-emerald-50 p-3"><a href={order.downloadUrl} download className="flex min-h-14 w-full items-center justify-center gap-2 rounded-xl bg-emerald-600 px-4 py-3 text-sm font-black text-white transition hover:bg-emerald-700 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-black"><Download className="h-5 w-5 shrink-0" />파일 다시 다운로드</a><p className="mt-2 text-center font-semibold leading-5 text-emerald-800">새 다운로드 링크가 발급됐어요. 15분 안에 받아주세요.</p></div>}{order.downloadError && <p className="mt-3 rounded-xl bg-amber-50 px-3 py-2 font-semibold text-amber-800">{order.downloadError}</p>}{order.status === 'paid' && order.salesType === 'digital_file' && !order.downloadUrl && !order.downloadError && <p className="mt-3 rounded-xl bg-gray-50 px-3 py-2 font-semibold text-gray-600">다운로드 링크를 준비하고 있어요. 잠시 후 다시 조회해주세요.</p>}{order.status === 'paid' && (!order.afterSalesStatus || order.afterSalesStatus === 'none') && (aftercareOrderNumber !== order.orderNumber ? <button type="button" onClick={() => { setAftercareOrderNumber(order.orderNumber); setAftercareType(order.salesType === 'digital_file' ? 'refund' : 'exchange'); setLookupError(''); }} className="mt-4 w-full rounded-xl border-2 border-black px-3 py-3 font-black">{order.salesType === 'digital_file' ? '환불 요청하기' : '교환·반품·환불 요청'}</button> : <div className="mt-4 space-y-2 rounded-2xl bg-gray-50 p-3"><label className="block font-black">요청 유형<select aria-label="요청 유형" value={order.salesType === 'digital_file' ? 'refund' : aftercareType} onChange={(event) => setAftercareType(event.target.value as typeof aftercareType)} disabled={order.salesType === 'digital_file'} className="mt-1 h-11 w-full rounded-xl border border-gray-200 bg-white px-3 font-bold"><option value="exchange">교환</option><option value="return">반품</option><option value="refund">환불</option></select></label><label className="block font-black">요청 사유 *<input value={aftercareReason} maxLength={200} onChange={(event) => { setAftercareReason(event.target.value); setLookupError(''); }} className="mt-1 h-11 w-full rounded-xl border border-gray-200 bg-white px-3 font-semibold" /></label><label className="block font-black">상세 내용<textarea value={aftercareDetail} maxLength={1000} onChange={(event) => setAftercareDetail(event.target.value)} className="mt-1 min-h-20 w-full rounded-xl border border-gray-200 bg-white p-3 font-semibold" /></label><div className="grid grid-cols-2 gap-2"><button type="button" onClick={() => setAftercareOrderNumber('')} disabled={aftercareSubmitting} className="rounded-xl border border-gray-300 px-3 py-3 font-black">취소</button><button type="button" onClick={() => void handleAftercareRequest(order)} disabled={aftercareSubmitting} className="rounded-xl bg-black px-3 py-3 font-black text-white disabled:opacity-50">{aftercareSubmitting ? '접수 중...' : '요청 접수'}</button></div></div>)}</article>)}
            {lookupResults?.length === 0 && <p className="py-8 text-center text-sm font-bold text-gray-400">일치하는 주문이 없어요.</p>}{lookupLoading && <span className="sr-only">주문 정보를 조회하고 있습니다.</span>}</div>
          </div> : view === 'detail' ? <div className="grid sm:grid-cols-2">
            <div className="aspect-square bg-[#f2f1ed] sm:min-h-[560px] sm:aspect-auto">{image ? <img src={image} alt={activeProduct.name} className="h-full w-full object-cover" /> : <div className="flex h-full items-center justify-center"><ShoppingBag className="h-16 w-16 text-black/20" /></div>}</div>
            <div className="flex min-h-[560px] flex-col p-5 sm:p-8">
              <div className="flex-1"><p className="text-xs font-black text-gray-400">{profile.name || profile.username}의 스토어</p><h1 className="mt-2 text-3xl font-black tracking-tight">{activeProduct.name}</h1><p className="mt-3 text-2xl font-black">{unitPrice.toLocaleString()}원</p>
                {config.products.length > 1 && <div className="mt-6"><p className="mb-2 text-xs font-black text-gray-500">상품 선택</p><div className="max-h-48 space-y-2 overflow-y-auto pr-1">{config.products.map((product, index) => <button key={product.id} type="button" onClick={() => { setSelectedProductIndex(index); setQuantity(1); }} className={`flex w-full cursor-pointer items-center justify-between gap-3 rounded-2xl border-2 p-3.5 text-left transition ${selectedProductIndex === index ? 'border-black bg-black text-white' : 'border-gray-200 bg-white hover:border-gray-400'}`} aria-pressed={selectedProductIndex === index}><span className="min-w-0"><strong className="block truncate text-sm">{product.name}</strong>{product.fileName && <span className="mt-0.5 block truncate text-[10px] opacity-60">{product.fileName}</span>}</span><strong className="shrink-0 text-sm">{(product.discountPrice ?? product.price).toLocaleString()}원</strong></button>)}</div></div>}
                <div className="mt-8 border-y border-gray-200 py-5"><div className="flex items-center justify-between"><span className="text-sm font-black">수량</span><div className="flex items-center overflow-hidden rounded-xl border border-gray-300"><button type="button" onClick={() => setQuantity(Math.max(1, quantity - 1))} className="cursor-pointer p-3 hover:bg-gray-100" aria-label="수량 줄이기"><Minus className="h-4 w-4" /></button><span className="min-w-12 text-center text-sm font-black">{quantity}</span><button type="button" onClick={() => setQuantity(Math.min(maxQuantity, quantity + 1))} className="cursor-pointer p-3 hover:bg-gray-100" aria-label="수량 늘리기"><Plus className="h-4 w-4" /></button></div></div>
                  <div className="mt-4 flex justify-between text-sm"><span className="font-semibold text-gray-500">상품 금액</span><strong>{productAmount.toLocaleString()}원</strong></div>{isPhysical && <div className="mt-2 flex justify-between text-sm"><span className="font-semibold text-gray-500">배송비</span><strong>{shippingFee === 0 ? '무료' : `${shippingFee.toLocaleString()}원`}</strong></div>}<div className="mt-4 flex justify-between border-t border-gray-100 pt-4"><span className="font-black">총 결제금액</span><strong className="text-xl">{totalAmount.toLocaleString()}원</strong></div></div>
                <div className="mt-8 flex border-b border-gray-200">{([['info', '상품 정보'], ['reviews', '후기 (0)'], ['seller', '판매자 정보']] as const).map(([key, label]) => <button key={key} type="button" onClick={() => setDetailTab(key)} className={`flex-1 cursor-pointer border-b-2 px-1 py-3 text-xs font-black ${detailTab === key ? 'border-black text-black' : 'border-transparent text-gray-400'}`}>{label}</button>)}</div>
                <div className="min-h-28 py-5 text-sm font-semibold leading-7 text-gray-600">{detailTab === 'info' ? (config.description || activeProduct.orderNote || '상품 설명이 아직 등록되지 않았어요.') : detailTab === 'reviews' ? '아직 작성된 후기가 없어요.' : <div className="space-y-2">
                  <p><strong className="text-black">판매자</strong> {sellerName}{storefront?.representativeName ? ` · 대표 ${storefront.representativeName}` : ''}</p>
                  {storefront?.businessRegistrationNumber && <p><strong className="text-black">사업자등록번호</strong> {storefront.businessRegistrationNumber}</p>}
                  {(storefront?.mailOrderRegistrationNumber || storefront?.mailOrderExemptionReason) && <p><strong className="text-black">통신판매업</strong> {storefront.mailOrderRegistrationNumber || storefront.mailOrderExemptionReason}</p>}
                  {sellerContact && <p className="break-all"><strong className="text-black">문의</strong> {sellerContact}</p>}
                  {sellerAddress && <p><strong className="text-black">소재지</strong> {sellerAddress}</p>}
                  {storefront?.shippingPolicy && <p className="whitespace-pre-line"><strong className="text-black">배송·교환·환불</strong><br />{storefront.shippingPolicy}</p>}
                  <p className="rounded-xl bg-gray-50 px-3 py-2 text-xs leading-5">LinkZip은 통신판매중개자로서 거래 당사자가 아닙니다. 상품 정보, 배송, 교환 및 환불에 대한 책임은 위 판매자에게 있습니다.</p>
                </div>}</div>
              </div>
              {purchaseError && <p id="sales-checkout-preparation-error" role="alert" aria-live="assertive" className="mb-3 rounded-2xl bg-red-50 px-4 py-3 text-xs font-bold text-red-600">{purchaseError.message}</p>}
              <button type="button" onClick={() => void handleStartCheckout()} disabled={preparingCheckout} aria-busy={preparingCheckout} aria-describedby={purchaseError ? 'sales-checkout-preparation-error' : undefined} className="w-full cursor-pointer rounded-2xl bg-black py-4 text-base font-black text-white transition hover:bg-gray-800 disabled:cursor-not-allowed disabled:opacity-50">{preparingCheckout ? '변경사항을 저장하고 있어요' : `${totalAmount.toLocaleString()}원 구매하기`}</button>
            </div>
          </div> : bankOrder?.bankTransfer ? <div className="mx-auto max-w-xl p-5 sm:p-8"><BankTransferInstructions orderNumber={bankOrder.orderNumber} amount={bankOrder.amount} instructions={bankOrder.bankTransfer} buyerContact={buyerContact} onDone={() => setView('lookup')} /></div> : <div className="mx-auto max-w-2xl p-5 pb-10 sm:p-8">
            <div className="rounded-3xl bg-[#f6f4ee] p-4"><div className="flex items-center justify-between gap-3"><div className="flex min-w-0 items-center gap-3">{image ? <img src={image} alt="" className="h-16 w-16 rounded-2xl object-cover" /> : <div className="flex h-16 w-16 items-center justify-center rounded-2xl bg-white"><Package className="h-5 w-5" /></div>}<div className="min-w-0"><p className="truncate text-sm font-black">{activeProduct.name}</p><p className="mt-1 text-xs font-semibold text-gray-500">수량 {quantity}개</p></div></div><strong className="shrink-0 text-sm">{totalAmount.toLocaleString()}원</strong></div></div>
            <h2 className="mt-7 text-lg font-black">{isPhysical ? '주문자·배송 정보' : '주문자 정보'}</h2><div className="mt-3 grid gap-3 sm:grid-cols-2"><label htmlFor="sales-buyer-name" className="text-xs font-black text-gray-700">받는 분 *<input id="sales-buyer-name" value={buyerName} onChange={(event) => { setBuyerName(event.target.value); setPurchaseError(null); }} autoComplete="name" aria-invalid={purchaseError?.field === 'sales-buyer-name'} aria-describedby={purchaseError?.field === 'sales-buyer-name' ? 'sales-purchase-error' : undefined} className={`mt-2 ${fieldClass}`} /></label><label htmlFor="sales-buyer-contact" className="text-xs font-black text-gray-700">휴대폰 번호 *<input id="sales-buyer-contact" type="tel" inputMode="tel" value={buyerContact} onChange={(event) => { setBuyerContact(event.target.value); setPurchaseError(null); }} placeholder="010-0000-0000" autoComplete="tel" aria-invalid={purchaseError?.field === 'sales-buyer-contact'} aria-describedby={purchaseError?.field === 'sales-buyer-contact' ? 'sales-purchase-error' : undefined} className={`mt-2 ${fieldClass}`} /></label><label htmlFor="sales-buyer-email" className="text-xs font-black text-gray-700 sm:col-span-2">{isPhysical ? '이메일 (선택)' : '이메일 *'}<input id="sales-buyer-email" type="email" value={buyerEmail} onChange={(event) => { setBuyerEmail(event.target.value); setPurchaseError(null); }} autoComplete="email" aria-invalid={purchaseError?.field === 'sales-buyer-email'} aria-describedby={purchaseError?.field === 'sales-buyer-email' ? 'sales-purchase-error' : undefined} className={`mt-2 ${fieldClass}`} /></label>{isPhysical && <><div className="sm:col-span-2"><span className="mb-2 block text-xs font-black text-gray-700">배송지 주소 *</span><div className="flex gap-2"><button id="sales-address-search" type="button" onClick={() => void handleAddressSearch()} aria-invalid={purchaseError?.field === 'sales-address-search'} aria-describedby={purchaseError?.field === 'sales-address-search' ? 'sales-purchase-error' : undefined} className="flex min-w-0 flex-1 cursor-pointer items-center gap-2 rounded-2xl border border-gray-200 px-4 py-4 text-left text-sm font-semibold"><MapPin className="h-4 w-4 shrink-0" /><span className={baseAddress ? 'text-black' : 'text-gray-400'}>{baseAddress ? `[${postalCode}] ${baseAddress}` : '우편번호·주소 검색'}</span></button><button type="button" onClick={() => void handleAddressSearch()} className="cursor-pointer rounded-2xl border border-black px-4 text-xs font-black">주소 검색</button></div></div><label htmlFor="sales-detail-address" className="text-xs font-black text-gray-700 sm:col-span-2">상세주소 *<input id="sales-detail-address" ref={detailAddressRef} value={detailAddress} onChange={(event) => { setDetailAddress(event.target.value); setPurchaseError(null); }} autoComplete="address-line2" aria-invalid={purchaseError?.field === 'sales-detail-address'} aria-describedby={purchaseError?.field === 'sales-detail-address' ? 'sales-purchase-error' : undefined} className={`mt-2 ${fieldClass}`} /></label><label htmlFor="sales-order-request" className="text-xs font-black text-gray-700 sm:col-span-2">배송 요청사항 (선택)<input id="sales-order-request" value={orderRequest} maxLength={100} onChange={(event) => setOrderRequest(event.target.value)} autoComplete="off" className={`mt-2 ${fieldClass}`} /></label></>}</div>
            <h2 id="sales-payment-method-heading" className="mt-8 text-lg font-black">결제 방법</h2><div role="radiogroup" aria-labelledby="sales-payment-method-heading" className="mt-3 grid grid-cols-2 gap-3"><button type="button" role="radio" aria-checked={paymentProvider === 'toss'} disabled={!tossPaymentAvailable} onClick={() => setPaymentProvider('toss')} className={`rounded-2xl border-2 px-3 py-4 text-sm font-black ${!tossPaymentAvailable ? 'cursor-not-allowed border-gray-200 text-gray-400 opacity-60' : `cursor-pointer ${paymentProvider === 'toss' ? 'border-black bg-black text-white' : 'border-gray-200'}`}`}><span className="mr-2 inline-flex h-6 w-6 items-center justify-center rounded-full bg-[#3182f6] text-xs font-black text-white">T</span>{tossPaymentAvailable ? '토스페이먼츠' : '토스 · 준비 중'}</button><button type="button" role="radio" aria-checked={paymentProvider === 'bank_transfer'} onClick={() => setPaymentProvider('bank_transfer')} className={`cursor-pointer rounded-2xl border-2 px-3 py-4 text-sm font-black ${paymentProvider === 'bank_transfer' ? 'border-black bg-black text-white' : 'border-gray-200'}`}>계좌이체</button></div><p className="mt-2 text-[11px] font-semibold leading-5 text-gray-400">{tossPaymentAvailable ? '토스 결제창에서 신용·체크카드와 지원되는 간편결제를 선택할 수 있어요.' : '카드 결제 설정 전까지 계좌이체로 주문할 수 있어요.'}</p>
            <section className="mt-7 rounded-2xl border border-gray-200 p-4 text-xs font-semibold leading-5 text-gray-600" aria-labelledby="sales-checkout-seller-title">
              <h2 id="sales-checkout-seller-title" className="text-sm font-black text-black">판매자 및 거래 책임 안내</h2>
              <p className="mt-2"><strong className="text-black">판매자</strong> {sellerName}{storefront?.representativeName ? ` · 대표 ${storefront.representativeName}` : ''}</p>
              {sellerContact && <p className="break-all"><strong className="text-black">문의</strong> {sellerContact}</p>}
              {(storefront?.businessRegistrationNumber || storefront?.mailOrderRegistrationNumber || storefront?.mailOrderExemptionReason) && <p><strong className="text-black">사업자·통신판매업 정보</strong> {[storefront.businessRegistrationNumber, storefront.mailOrderRegistrationNumber || storefront.mailOrderExemptionReason].filter(Boolean).join(' · ')}</p>}
              {sellerAddress && <p><strong className="text-black">소재지</strong> {sellerAddress}</p>}
              {storefront?.shippingPolicy && <p className="mt-2 whitespace-pre-line"><strong className="text-black">배송·교환·환불</strong><br />{storefront.shippingPolicy}</p>}
              <p className="mt-2 rounded-xl bg-gray-50 px-3 py-2">LinkZip은 통신판매중개자이며 이 거래의 당사자가 아닙니다. 상품 정보, 배송, 교환 및 환불 책임은 판매자에게 있습니다.</p>
            </section>
            <label className="mt-4 flex cursor-pointer items-start gap-3 rounded-2xl bg-gray-50 p-4"><span aria-hidden="true" className={`mt-0.5 flex h-5 w-5 shrink-0 items-center justify-center rounded border ${agreed ? 'border-black bg-black text-white' : 'border-gray-300 bg-white'}`}>{agreed && <Check className="h-3.5 w-3.5" />}</span><input id="sales-order-agreement" type="checkbox" checked={agreed} onChange={(event) => { setAgreed(event.target.checked); setPurchaseError(null); }} aria-invalid={purchaseError?.field === 'sales-order-agreement'} aria-describedby={purchaseError?.field === 'sales-order-agreement' ? 'sales-purchase-error' : undefined} className="sr-only" /><span className="text-xs font-bold leading-5 text-gray-600"><strong className="text-black">[필수]</strong> 주문 내용과 판매자·거래 책임 안내를 확인했으며, 결제 및 배송을 위한 개인정보 수집·이용에 동의합니다.</span></label>
            {purchaseError && <p id="sales-purchase-error" role="alert" aria-live="assertive" className="mt-4 rounded-2xl bg-red-50 px-4 py-3 text-xs font-bold text-red-600">{purchaseError.message}</p>}
            <div className="mt-7 rounded-2xl border border-gray-200 p-4 text-sm"><div className="flex justify-between"><span className="text-gray-500">상품 금액</span><strong>{productAmount.toLocaleString()}원</strong></div><div className="mt-2 flex justify-between"><span className="text-gray-500">배송비</span><strong>{shippingFee.toLocaleString()}원</strong></div><div className="mt-4 flex justify-between border-t pt-4 text-base"><strong>총 결제금액</strong><strong>{totalAmount.toLocaleString()}원</strong></div></div>
            <button type="button" onClick={() => void handlePurchaseRequest()} disabled={submitting} aria-busy={submitting} className="mt-4 w-full cursor-pointer rounded-2xl bg-black py-4 text-base font-black text-white disabled:cursor-not-allowed disabled:opacity-40">{submitting ? '주문을 준비하고 있어요' : paymentProvider === 'toss' ? `${totalAmount.toLocaleString()}원 결제하기` : `${totalAmount.toLocaleString()}원 입금 안내 받기`}</button><span className="sr-only" aria-live="polite">{submitting ? '주문을 생성하고 있습니다.' : ''}</span>
          </div>}
        </section>
      </div>
    </div>
  );
};
