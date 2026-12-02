import { XCircle } from 'lucide-react';
import { useSearchParams } from 'react-router-dom';

export default function PlanBillingFail() {
  const [params] = useSearchParams();
  const reviewMode = params.get('review') === '1';
  const message = params.get('message') || '카드 등록이 취소되었거나 완료되지 않았습니다.';
  return <main className="flex min-h-screen items-center justify-center bg-gray-50 p-5"><section className="w-full max-w-md rounded-3xl border border-gray-200 bg-white p-8 text-center shadow-xl"><XCircle className="mx-auto h-14 w-14 text-red-500" /><h1 className="mt-5 text-2xl font-black">{reviewMode ? '심사용 카드 등록이 완료되지 않았습니다' : '카드를 등록하지 못했습니다'}</h1><p className="mt-3 text-sm leading-relaxed text-gray-600">{message}</p>{reviewMode && <p className="mt-2 text-xs font-bold text-blue-700">테스트 환경이므로 실제 결제는 발생하지 않았습니다.</p>}<a href="/admin/plan" className="mt-6 block rounded-2xl bg-black py-4 text-sm font-black text-white">플랜 관리로 돌아가기</a></section></main>;
}
