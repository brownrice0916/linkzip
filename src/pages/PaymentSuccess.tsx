import { useEffect, useState } from 'react';
import { Check, CheckCircle2, Copy, Download, LoaderCircle, Search, XCircle } from 'lucide-react';
import { Link, useSearchParams } from 'react-router-dom';
import { parseTossPaymentCallback, redactTossCallbackUrl } from '../domain/paymentCallback';
import { confirmTossSalesPayment, type TossPaymentConfirmation } from '../services/commerceService';
import { clearPendingTossPayment } from '../services/tossPaymentService';

export default function PaymentSuccess() {
  const [params] = useSearchParams();
  const [result, setResult] = useState<TossPaymentConfirmation | null>(null);
  const [error, setError] = useState('');
  const [copied, setCopied] = useState(false);
  const profile = params.get('profile') || '';

  useEffect(() => {
    const callback = parseTossPaymentCallback(params, 'sales');
    if (!callback) {
      setError('결제 승인 정보가 올바르지 않습니다.');
      return;
    }
    window.history.replaceState(window.history.state, '', redactTossCallbackUrl(window.location.href));
    void confirmTossSalesPayment(callback.paymentKey, callback.orderId, callback.amount)
      .then((confirmation) => {
        clearPendingTossPayment(callback.orderId);
        setResult(confirmation);
      })
      .catch((reason) => setError(reason instanceof Error ? reason.message : '결제 승인에 실패했습니다.'));
  }, [params]);

  return (
    <main className="flex min-h-screen items-center justify-center bg-gray-50 p-5">
      <section className="w-full max-w-lg rounded-3xl border border-gray-200 bg-white p-6 text-center shadow-xl sm:p-8">
        {!result && !error && <><LoaderCircle className="mx-auto h-12 w-12 animate-spin" /><h1 className="mt-5 text-xl font-black">결제를 확인하고 있습니다</h1><p className="mt-2 text-sm text-gray-500">창을 닫지 말고 잠시 기다려주세요.</p></>}
        {result && <><CheckCircle2 className="mx-auto h-16 w-16 text-emerald-600" /><h1 className="mt-5 text-3xl font-black tracking-[-0.04em]">결제가 완료되었습니다</h1><div className="mt-6 space-y-3 rounded-2xl bg-gray-50 p-5 text-left text-sm"><div className="flex items-start justify-between gap-5"><span className="shrink-0 text-gray-500">상품</span><strong className="text-right leading-5">{result.productName}</strong></div><div className="flex items-center justify-between gap-5"><span className="text-gray-500">결제 금액</span><strong>{result.amount.toLocaleString()}원</strong></div><div className="flex items-center justify-between gap-3 border-t border-black/5 pt-3"><span className="shrink-0 text-gray-500">주문번호</span><button type="button" onClick={() => void navigator.clipboard.writeText(result.orderNumber).then(() => { setCopied(true); window.setTimeout(() => setCopied(false), 1500); })} className="flex min-w-0 cursor-pointer items-center gap-1.5 rounded-lg bg-white px-2 py-1 font-mono text-xs font-black" aria-label="주문번호 복사"><span className="truncate">{result.orderNumber}</span>{copied ? <Check className="h-3.5 w-3.5 shrink-0 text-emerald-600" /> : <Copy className="h-3.5 w-3.5 shrink-0" />}</button></div></div>{result.downloadUrl && <div className="mt-6"><a href={result.downloadUrl} className="flex min-h-24 w-full flex-col items-center justify-center gap-2 rounded-2xl bg-emerald-600 px-5 py-5 text-white shadow-[0_8px_24px_rgba(5,150,105,0.22)] transition hover:-translate-y-0.5 hover:bg-emerald-700 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-black" download><span className="flex items-center justify-center gap-2 text-lg font-black"><Download className="h-6 w-6 shrink-0" />파일 다운로드</span><span className="max-w-full break-all text-center text-xs font-semibold text-white/80">{result.downloadFileName || '디지털 파일'}</span></a><p className="mt-3 text-xs font-semibold leading-5 text-gray-500">이 링크는 15분 동안 유효해요. 놓쳤거나 만료돼도 주문조회에서 새 링크를 받을 수 있습니다.</p>{profile && <Link to={`/${profile}/shop?orders=1`} className="mt-3 inline-flex items-center justify-center gap-1.5 rounded-full px-3 py-2 text-xs font-black text-emerald-700 underline decoration-2 underline-offset-4"><Search className="h-4 w-4" />주문조회에서 다시 받기</Link>}</div>}{result.downloadError && <p className="mt-4 rounded-2xl bg-amber-50 p-3 text-xs font-semibold text-amber-800">{result.downloadError}</p>}</>}
        {error && <><XCircle className="mx-auto h-14 w-14 text-red-500" /><h1 className="mt-5 text-2xl font-black">결제를 완료하지 못했습니다</h1><p className="mt-3 text-sm leading-relaxed text-gray-600">{error}</p></>}
        {(result || error) && <Link to={profile ? `/${profile}/shop` : '/'} className="mt-6 block rounded-2xl bg-black py-4 text-sm font-black text-white">스토어로 돌아가기</Link>}
      </section>
    </main>
  );
}
