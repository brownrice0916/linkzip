import React, { useCallback, useEffect, useState } from 'react';
import { Navigate } from 'react-router-dom';
import { RefreshCw, ShieldAlert, ShieldX } from 'lucide-react';
import { classifySiteAdminAccessError, hasSiteAdminAccess } from '../domain/siteAdminAccess';
import { useStore } from '../store/useStore';

type AccessState = 'checking' | 'allowed' | 'denied' | 'network-error' | 'check-error';
type UserAccessState = { userUid: string; status: AccessState };

const StatusScreen = ({
  kind,
  onRetry,
}: {
  kind: Exclude<AccessState, 'allowed'>;
  onRetry?: () => void;
}) => {
  if (kind === 'checking') {
    return <main className="flex min-h-[100svh] items-center justify-center bg-[#f5f6f8] px-5">
      <div role="status" aria-live="polite" className="text-center text-slate-700">
        <RefreshCw aria-hidden="true" className="mx-auto h-7 w-7 animate-spin" />
        <p className="mt-4 text-sm font-black">관리자 권한을 확인하고 있습니다.</p>
      </div>
    </main>;
  }

  const denied = kind === 'denied';
  const network = kind === 'network-error';
  return <main className="flex min-h-[100svh] items-center justify-center bg-[#f5f6f8] px-5">
    <section role="alert" aria-labelledby="site-admin-access-title" className="w-full max-w-md rounded-[28px] border border-slate-200 bg-white p-7 text-center shadow-sm sm:p-9">
      <span className={`mx-auto flex h-14 w-14 items-center justify-center rounded-2xl ${denied ? 'bg-red-50 text-red-600' : 'bg-amber-50 text-amber-700'}`}>
        {denied ? <ShieldX aria-hidden="true" className="h-7 w-7" /> : <ShieldAlert aria-hidden="true" className="h-7 w-7" />}
      </span>
      <p className="mt-5 text-xs font-black uppercase tracking-[0.18em] text-slate-400">{denied ? '403' : 'Access check'}</p>
      <h1 id="site-admin-access-title" className="mt-2 text-xl font-black text-slate-950">
        {denied ? '사이트 관리자 권한이 없습니다.' : network ? '네트워크 연결을 확인해주세요.' : '관리자 권한을 확인하지 못했습니다.'}
      </h1>
      <p className="mt-3 text-sm font-medium leading-6 text-slate-500">
        {denied
          ? '이 계정으로는 사이트 관리자 화면을 이용할 수 없습니다.'
          : network
            ? '연결이 일시적으로 불안정합니다. 잠시 후 다시 시도해주세요.'
            : '일시적인 오류가 발생했습니다. 잠시 후 다시 시도해주세요.'}
      </p>
      {!denied && onRetry && <button
        type="button"
        onClick={onRetry}
        className="mt-6 inline-flex min-h-11 cursor-pointer items-center justify-center gap-2 rounded-full bg-slate-950 px-6 py-3 text-sm font-black text-white outline-none transition hover:bg-slate-800 focus-visible:ring-4 focus-visible:ring-slate-300"
      >
        <RefreshCw aria-hidden="true" className="h-4 w-4" /> 다시 시도
      </button>}
    </section>
  </main>;
};

const SiteAdminRoute = ({ children }: { children: React.ReactNode }) => {
  const user = useStore((state) => state.user);
  const [access, setAccess] = useState<UserAccessState>({ userUid: '', status: 'checking' });
  const [attempt, setAttempt] = useState(0);
  const retry = useCallback(() => setAttempt((current) => current + 1), []);

  useEffect(() => {
    if (!user) return;
    let active = true;
    setAccess({ userUid: user.uid, status: 'checking' });
    void user.getIdTokenResult().then((token) => {
      if (active) setAccess({
        userUid: user.uid,
        status: hasSiteAdminAccess(token.claims) ? 'allowed' : 'denied',
      });
    }).catch((error: unknown) => {
      if (!active) return;
      setAccess({
        userUid: user.uid,
        status: classifySiteAdminAccessError(error) === 'network' ? 'network-error' : 'check-error',
      });
    });
    return () => { active = false; };
  }, [attempt, user]);

  if (!user) return <Navigate to="/login" replace />;
  const status = access.userUid === user.uid ? access.status : 'checking';
  if (status !== 'allowed') return <StatusScreen kind={status} onRetry={retry} />;
  return <>{children}</>;
};

export default SiteAdminRoute;
