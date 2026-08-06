import React, { useCallback, useEffect, useRef, useState } from 'react';
import { LoaderCircle, Search, TrendingUp, X } from 'lucide-react';

interface GiphyItem {
  id: string;
  title: string;
  images: {
    fixed_width_small?: { webp?: string; url?: string };
    fixed_width?: { webp?: string; url?: string };
    downsized_medium?: { url?: string };
  };
}

interface GiphyPickerProps {
  kind: 'stickers' | 'gifs';
  onSelect: (url: string) => void;
}

export const GiphyPicker: React.FC<GiphyPickerProps> = ({ kind, onSelect }) => {
  const apiKey = import.meta.env.VITE_GIPHY_API_KEY as string | undefined;
  const [query, setQuery] = useState('');
  const [items, setItems] = useState<GiphyItem[]>([]);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState('');
  const requestIdRef = useRef(0);
  const isSearching = query.trim().length > 0;

  const load = useCallback(async (search = '') => {
    if (!apiKey) return;
    const requestId = ++requestIdRef.current;
    setLoading(true);
    setError('');
    try {
      const endpoint = search.trim() ? 'search' : 'trending';
      // GIPHY's trending endpoint is already ranked by current popularity.
      // Keep that server order intact instead of reshuffling it on the client.
      const params = new URLSearchParams({ api_key: apiKey, limit: '32', rating: 'g', lang: 'ko' });
      if (search.trim()) params.set('q', search.trim());
      const response = await fetch(`https://api.giphy.com/v1/${kind}/${endpoint}?${params.toString()}`);
      if (!response.ok) throw new Error(`GIPHY ${response.status}`);
      const payload = await response.json() as { data?: GiphyItem[] };
      if (requestId === requestIdRef.current) setItems(payload.data || []);
    } catch (cause) {
      console.error('Unable to load GIPHY media', cause);
      if (requestId === requestIdRef.current) setError('GIF를 불러오지 못했습니다. 잠시 후 다시 시도해 주세요.');
    } finally {
      if (requestId === requestIdRef.current) setLoading(false);
    }
  }, [apiKey, kind]);

  useEffect(() => { void load(); }, [load]);

  if (!apiKey) {
    return <div className="rounded-2xl border border-dashed border-gray-300 bg-gray-50 p-4 text-xs font-semibold leading-relaxed text-gray-500">GIF 검색을 사용하려면 배포 환경에 <code className="rounded bg-white px-1.5 py-0.5 text-gray-800">VITE_GIPHY_API_KEY</code>를 등록해 주세요.</div>;
  }

  return <div className="space-y-4">
    <form onSubmit={(event) => { event.preventDefault(); void load(query); }} className="flex gap-2">
      <label className="flex min-w-0 flex-1 items-center gap-2 rounded-2xl border border-gray-200 bg-gray-50 px-3.5 shadow-[inset_0_1px_0_rgba(255,255,255,.9)] transition focus-within:border-gray-400 focus-within:bg-white focus-within:ring-4 focus-within:ring-gray-100">
        <Search className="h-4 w-4 shrink-0 text-gray-400" />
        <input value={query} onChange={(event) => setQuery(event.target.value)} placeholder={kind === 'stickers' ? '스티커 검색' : '움짤 검색'} className="min-w-0 flex-1 border-0 bg-transparent py-3 text-sm font-semibold outline-none placeholder:text-gray-400" />
        {query && <button type="button" onClick={() => { setQuery(''); void load(); }} className="rounded-full p-1 text-gray-400 transition hover:bg-gray-200 hover:text-gray-700" aria-label="검색어 지우기"><X className="h-3.5 w-3.5" /></button>}
      </label>
      <button type="submit" className="rounded-2xl bg-black px-5 text-xs font-black text-white shadow-sm transition hover:-translate-y-0.5 hover:bg-gray-800 hover:shadow-md active:translate-y-0">검색</button>
    </form>

    <div className="flex items-center justify-between gap-3 px-0.5">
      <div className="flex items-center gap-1.5 text-xs font-black text-gray-800">
        {!isSearching && <TrendingUp className="h-3.5 w-3.5" />}
        <span>{isSearching ? `'${query.trim()}' 검색 결과` : kind === 'stickers' ? '지금 인기 있는 스티커' : '지금 인기 있는 움짤'}</span>
      </div>
      {!isSearching && <span className="rounded-full bg-gray-100 px-2.5 py-1 text-[10px] font-black text-gray-500">인기순</span>}
    </div>

    {loading ? <div className="flex h-40 items-center justify-center rounded-3xl bg-gray-50"><LoaderCircle className="h-6 w-6 animate-spin text-gray-400" /></div> : error ? <p className="rounded-2xl bg-red-50 p-4 text-xs font-bold text-red-600">{error}</p> : items.length === 0 ? <div className="flex h-40 items-center justify-center rounded-3xl bg-gray-50 text-xs font-bold text-gray-400">검색 결과가 없습니다.</div> : <div className="giphy-picker-grid grid max-h-96 grid-cols-4 gap-2 overflow-y-auto pr-1">
      {items.map((item) => {
        const url = kind === 'stickers'
          ? item.images.fixed_width?.webp || item.images.fixed_width?.url || item.images.fixed_width_small?.webp || item.images.fixed_width_small?.url
          : item.images.downsized_medium?.url || item.images.fixed_width?.webp || item.images.fixed_width?.url;
        if (!url) return null;
        return <button key={item.id} type="button" onClick={() => onSelect(url)} className="giphy-picker-item group aspect-square overflow-hidden rounded-2xl border border-gray-100 bg-white p-1.5 shadow-[0_1px_3px_rgba(15,23,42,.05)] transition duration-200 hover:-translate-y-1 hover:border-gray-200 hover:shadow-[0_10px_24px_rgba(15,23,42,.10)] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-black focus-visible:ring-offset-2" aria-label={`${item.title || 'GIPHY 스티커'} 선택`}><img src={url} alt="" className="block h-full w-full object-contain transition duration-200 group-hover:scale-105" loading="lazy" decoding="async" /></button>;
      })}
    </div>}
    <p className="text-right text-[9px] font-black tracking-[0.14em] text-gray-400">POWERED BY GIPHY</p>
  </div>;
};
