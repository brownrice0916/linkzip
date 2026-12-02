export const isSocialAuthCompletionPath = (pathname: string) => (
  pathname === '/auth/naver/complete' || pathname === '/auth/kakao/complete'
);
