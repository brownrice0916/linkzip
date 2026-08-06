import React, { useEffect, useState } from 'react';
import { Crown, X } from 'lucide-react';
import { useNavigate } from 'react-router-dom';
import type { UpgradePromptDetail } from './UpgradePromptHost';

export const PANEL_UPGRADE_PROMPT_EVENT = 'linkzip:panel-upgrade-prompt';

export interface PanelUpgradePromptDetail extends UpgradePromptDetail {
  /** When provided, the dialog offers a destructive "discard changes" exit. */
  onDiscard?: () => void;
}

/**
 * Same payload as the global upgrade prompt, but the dialog is clipped to the
 * editor panel it is rendered in instead of covering the whole screen, so the
 * live phone preview on the left stays visible and scrollable.
 */
export const requestPanelUpgradePrompt = (detail: PanelUpgradePromptDetail) => {
  window.dispatchEvent(new CustomEvent<PanelUpgradePromptDetail>(PANEL_UPGRADE_PROMPT_EVENT, { detail }));
};

const PanelUpgradePromptHost: React.FC = () => {
  const navigate = useNavigate();
  const [prompt, setPrompt] = useState<PanelUpgradePromptDetail | null>(null);

  useEffect(() => {
    const handlePrompt = (event: Event) => setPrompt((event as CustomEvent<PanelUpgradePromptDetail>).detail);
    window.addEventListener(PANEL_UPGRADE_PROMPT_EVENT, handlePrompt);
    return () => window.removeEventListener(PANEL_UPGRADE_PROMPT_EVENT, handlePrompt);
  }, []);

  useEffect(() => {
    if (!prompt) return;
    const handleKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape') setPrompt(null);
    };
    window.addEventListener('keydown', handleKeyDown);
    return () => window.removeEventListener('keydown', handleKeyDown);
  }, [prompt]);

  if (!prompt) return null;

  return (
    <div
      className="absolute inset-0 z-[400] flex items-center justify-center overflow-y-auto bg-[#171714]/30 p-6 backdrop-blur-[2px]"
      role="presentation"
      onMouseDown={() => setPrompt(null)}
    >
      <section
        role="dialog"
        aria-modal="true"
        aria-labelledby="panel-upgrade-prompt-title"
        className="relative my-auto w-full max-w-md overflow-hidden rounded-[28px] border-2 border-[#171714] bg-[#fffdf8] p-7 text-center shadow-[8px_8px_0_#171714]"
        onMouseDown={(event) => event.stopPropagation()}
      >
        <button type="button" onClick={() => setPrompt(null)} aria-label="닫기" className="absolute right-5 top-5 flex h-9 w-9 cursor-pointer items-center justify-center rounded-full border-2 border-[#171714] bg-white text-[#171714] transition hover:-translate-y-0.5 hover:bg-[#f4f1e8]"><X className="h-4 w-4" /></button>
        <div className="mx-auto flex h-14 w-14 -rotate-3 items-center justify-center rounded-2xl border-2 border-[#171714] bg-[#ffcf4a] text-[#171714] shadow-[4px_4px_0_#ff5f35]"><Crown className="h-6 w-6" /></div>
        <p className="mt-5 text-[10px] font-black uppercase tracking-[0.2em] text-[#ff5f35]">{prompt.featureLabel || 'Upgrade feature'}</p>
        <h3 id="panel-upgrade-prompt-title" className="mt-2 text-2xl font-black tracking-[-0.04em] break-keep text-gray-950">{prompt.title}</h3>
        <p className="mx-auto mt-3 max-w-sm text-sm font-semibold leading-6 break-keep text-gray-500">{prompt.description}</p>
        <button type="button" onClick={() => { setPrompt(null); navigate('/admin/plan'); }} className="mt-6 h-13 w-full cursor-pointer rounded-full border-2 border-[#171714] bg-[#171714] px-5 text-sm font-black text-white shadow-[4px_4px_0_#ff5f35] transition hover:-translate-y-0.5 hover:shadow-[6px_6px_0_#ff5f35]">한 달 무료로 이용하기</button>
        {prompt.onDiscard && (
          <button
            type="button"
            onClick={() => { const discard = prompt.onDiscard; setPrompt(null); discard?.(); }}
            className="mt-2 h-13 w-full cursor-pointer rounded-full border-2 border-[#e5484d] bg-white px-5 text-sm font-black text-[#e5484d] transition hover:-translate-y-0.5 hover:bg-[#fff5f5]"
          >
            변경사항 되돌리기
          </button>
        )}
        <button type="button" onClick={() => setPrompt(null)} className="mt-2 h-13 w-full cursor-pointer rounded-full border-2 border-gray-200 bg-white px-5 text-sm font-black text-gray-700 transition hover:-translate-y-0.5 hover:bg-gray-50">나중에 결정할게요</button>
      </section>
    </div>
  );
};

export default PanelUpgradePromptHost;
