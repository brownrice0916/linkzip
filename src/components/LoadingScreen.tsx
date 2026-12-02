import React from 'react';
import { LoaderCircle } from 'lucide-react';

type LoadingScreenProps = {
  message?: string;
};

const LoadingScreen = ({ message = '페이지를 불러오는 중입니다.' }: LoadingScreenProps) => (
  <main
    className="flex min-h-[100svh] w-full items-center justify-center bg-[#f7f7f4] px-5"
    aria-busy="true"
  >
    <div
      role="status"
      aria-live="polite"
      className="flex flex-col items-center gap-3 text-center text-[#171714]"
    >
      <span className="flex h-11 w-11 items-center justify-center rounded-full bg-white shadow-[0_6px_24px_rgba(23,23,20,0.08)]">
        <LoaderCircle aria-hidden="true" className="h-5 w-5 animate-spin" />
      </span>
      <span className="text-xs font-bold text-black/45">{message}</span>
    </div>
  </main>
);

export default LoadingScreen;
