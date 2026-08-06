import React, { useEffect } from 'react';
import { Link } from 'react-router-dom';

const NotFoundPage: React.FC = () => {
  useEffect(() => {
    const previousTitle = document.title;
    const robots = document.head.querySelector<HTMLMetaElement>('meta[name="robots"]');
    const previousRobots = robots?.content;
    document.title = '페이지를 찾을 수 없습니다 | LinkZip';
    if (robots) robots.content = 'noindex,nofollow';
    return () => {
      document.title = previousTitle;
      if (robots && previousRobots) robots.content = previousRobots;
    };
  }, []);

  return (
    <main className="flex min-h-[100svh] items-center justify-center bg-[#f5f1e8] px-5 text-center text-[#171714]">
      <section className="w-full max-w-md rounded-[28px] border-2 border-[#171714] bg-[#fffdf8] p-8 shadow-[8px_8px_0_#171714]">
        <p className="text-sm font-black text-[#ff5f35]">404</p>
        <h1 className="mt-2 text-2xl font-black tracking-tight">페이지를 찾을 수 없어요</h1>
        <p className="mt-3 text-sm font-semibold leading-6 text-gray-600">주소가 잘못되었거나 이동된 페이지입니다.</p>
        <Link to="/" className="mt-7 inline-flex min-h-12 items-center justify-center rounded-full bg-[#171714] px-6 text-sm font-black text-white">LinkZip 홈으로</Link>
      </section>
    </main>
  );
};

export default NotFoundPage;
