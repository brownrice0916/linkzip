import { useStore } from '../../store/useStore';
import React, { useEffect, useState } from 'react';
import {
  Bell,
  CheckCircle2,
  ExternalLink,
  LoaderCircle,
  Send,
  ShieldCheck,
  X,
} from 'lucide-react';

import {
  connectKakaoAlimtalk,
  disconnectKakaoAlimtalk,
  getKakaoAlimtalkConnection,
  saveKakaoAlimtalkAutomation,
  sendKakaoAlimtalkTest,
  type KakaoAlimtalkAutomationEvent,
  type KakaoAlimtalkConnectionInput,
  type KakaoAlimtalkConnectionStatus,
} from '../../services/kakaoAlimtalkService';
import { ConfirmActionButton } from '../ui/ConfirmActionButton';

const emptyConnection: KakaoAlimtalkConnectionStatus = { connected: false };
const emptyForm: KakaoAlimtalkConnectionInput = {
  apiKey: '',
  apiSecret: '',
  senderPhone: '',
  channelId: '',
  templateId: '',
};

const automationOptions: Array<{ value: KakaoAlimtalkAutomationEvent; label: string; description: string }> = [
  { value: 'disabled', label: '자동 발송 안 함', description: '테스트 발송만 사용합니다.' },
  { value: 'customer_data_submitted', label: '고객 정보 등록 완료', description: '고객 정보 수집 폼에 휴대폰 번호를 제출하면 발송합니다.' },
  { value: 'sales_paid', label: '상품 주문 결제 완료', description: '상품 주문이 결제 완료 상태가 되면 구매자에게 발송합니다.' },
  { value: 'donation_paid', label: '후원 결제 완료', description: '후원 결제가 완료되면 후원자에게 발송합니다.' },
];

const automationFields: Record<Exclude<KakaoAlimtalkAutomationEvent, 'disabled'>, Array<{ value: string; label: string }>> = {
  customer_data_submitted: [
    { value: 'name', label: '고객 이름' },
    { value: 'phone', label: '고객 휴대폰 번호' },
    { value: 'email', label: '고객 이메일' },
  ],
  sales_paid: [
    { value: 'orderNumber', label: '주문번호' },
    { value: 'productName', label: '상품명' },
    { value: 'amount', label: '결제금액' },
    { value: 'buyerName', label: '구매자 이름' },
    { value: 'phone', label: '구매자 휴대폰 번호' },
    { value: 'targetUsername', label: '판매자 프로필 ID' },
  ],
  donation_paid: [
    { value: 'orderNumber', label: '후원 주문번호' },
    { value: 'amount', label: '후원금액' },
    { value: 'nickname', label: '후원자 닉네임' },
    { value: 'phone', label: '후원자 휴대폰 번호' },
    { value: 'targetUsername', label: '후원 대상 프로필 ID' },
  ],
};

const readableError = (error: unknown, fallback: string) => {
  if (!(error instanceof Error)) return fallback;
  const message = error.message.replace(/^Firebase:\s*/i, '').replace(/\s*\([^)]*\)\.?$/, '').trim();
  return message && message !== 'internal' ? message : fallback;
};

export const KakaoAlimtalkPanel: React.FC = () => {
  const profileId = useStore((state) => state.activeProfileId);
  const [connection, setConnection] = useState<KakaoAlimtalkConnectionStatus>(emptyConnection);
  const [loading, setLoading] = useState(true);
  const [setupOpen, setSetupOpen] = useState(false);
  const [form, setForm] = useState<KakaoAlimtalkConnectionInput>(emptyForm);
  const [connecting, setConnecting] = useState(false);
  const [connectionError, setConnectionError] = useState('');
  const [recipientPhone, setRecipientPhone] = useState('');
  const [variables, setVariables] = useState<Record<string, string>>({});
  const [automationEvent, setAutomationEvent] = useState<KakaoAlimtalkAutomationEvent>('disabled');
  const [variableMapping, setVariableMapping] = useState<Record<string, string>>({});
  const [savingAutomation, setSavingAutomation] = useState(false);
  const [automationError, setAutomationError] = useState('');
  const [automationSuccess, setAutomationSuccess] = useState('');
  const [sending, setSending] = useState(false);
  const [sendError, setSendError] = useState('');
  const [sendSuccess, setSendSuccess] = useState('');

  useEffect(() => {
    let active = true;
    void getKakaoAlimtalkConnection(profileId)
      .then((status) => {
        if (!active) return;
        setConnection(status);
        setVariables(Object.fromEntries((status.templateVariables || []).map((name) => [name, ''])));
        setAutomationEvent(status.automationEvent || 'disabled');
        setVariableMapping(status.variableMapping || {});
      })
      .catch((error) => {
        if (active) setConnectionError(readableError(error, '카카오 알림톡 연결 상태를 확인하지 못했습니다.'));
      })
      .finally(() => { if (active) setLoading(false); });
    return () => { active = false; };
  }, [profileId]);

  const updateForm = (key: keyof KakaoAlimtalkConnectionInput, value: string) => {
    setForm((current) => ({ ...current, [key]: value }));
  };

  const handleConnect = async () => {
    setConnecting(true);
    setConnectionError('');
    try {
      const status = await connectKakaoAlimtalk(profileId, form);
      setConnection(status);
      setVariables(Object.fromEntries((status.templateVariables || []).map((name) => [name, ''])));
      setAutomationEvent(status.automationEvent || 'disabled');
      setVariableMapping(status.variableMapping || {});
      setForm(emptyForm);
      setSetupOpen(false);
    } catch (error) {
      setConnectionError(readableError(error, 'SOLAPI 연결을 완료하지 못했습니다.'));
    } finally {
      setConnecting(false);
    }
  };

  const handleDisconnect = async () => {
    setLoading(true);
    setConnectionError('');
    try {
      await disconnectKakaoAlimtalk(profileId);
      setConnection(emptyConnection);
      setRecipientPhone('');
      setVariables({});
      setAutomationEvent('disabled');
      setVariableMapping({});
    } catch (error) {
      setConnectionError(readableError(error, '카카오 알림톡 연결을 해제하지 못했습니다.'));
    } finally {
      setLoading(false);
    }
  };

  const handleTestSend = async () => {
    setSending(true);
    setSendError('');
    setSendSuccess('');
    try {
      await sendKakaoAlimtalkTest(profileId, recipientPhone, variables);
      setSendSuccess('SOLAPI가 테스트 알림톡을 정상 접수했습니다. 수신 결과를 확인해주세요.');
    } catch (error) {
      setSendError(readableError(error, '테스트 알림톡을 발송하지 못했습니다.'));
    } finally {
      setSending(false);
    }
  };

  const handleSaveAutomation = async () => {
    setSavingAutomation(true);
    setAutomationError('');
    setAutomationSuccess('');
    try {
      const result = await saveKakaoAlimtalkAutomation(profileId, automationEvent, variableMapping);
      setConnection((current) => ({
        ...current,
        automationEvent: result.automationEvent,
        variableMapping: result.variableMapping,
      }));
      setAutomationSuccess(result.automationEvent === 'disabled'
        ? '자동 발송을 껐습니다. 테스트 발송은 계속 사용할 수 있습니다.'
        : '자동 발송 규칙을 저장했습니다. 같은 이벤트는 중복 발송되지 않습니다.');
    } catch (error) {
      setAutomationError(readableError(error, '자동 발송 규칙을 저장하지 못했습니다.'));
    } finally {
      setSavingAutomation(false);
    }
  };

  const templateVariables = connection.templateVariables || [];
  const testReady = /^\d[\d-]{8,16}$/.test(recipientPhone.trim())
    && templateVariables.every((name) => variables[name]?.trim());
  const automationReady = automationEvent === 'disabled'
    || templateVariables.every((name) => variableMapping[name]);
  const selectedAutomation = automationOptions.find((option) => option.value === automationEvent) || automationOptions[0];
  const selectedAutomationFields = automationEvent === 'disabled' ? [] : automationFields[automationEvent];

  return (
    <section className="relative space-y-5 overflow-hidden rounded-3xl border border-[#f0cf5d] bg-white p-6 shadow-2xs sm:p-8" aria-labelledby="kakao-alimtalk-title">
      <div className="flex flex-wrap items-center justify-between gap-3 border-b border-gray-100 pb-4">
        <div className="flex min-w-0 items-center gap-3">
          <div className="flex h-10 w-10 shrink-0 items-center justify-center rounded-2xl bg-[#FEE500] text-black shadow-xs">
            <Bell className="h-5 w-5" />
          </div>
          <div className="min-w-0">
            <div className="flex flex-wrap items-center gap-2">
              <h3 id="kakao-alimtalk-title" className="text-base font-extrabold text-gray-900">카카오 알림톡</h3>
              <span className={`rounded-full px-2 py-0.5 text-[10px] font-black ${connection.connected ? 'bg-emerald-100 text-emerald-800' : 'bg-gray-100 text-gray-500'}`}>
                {connection.connected ? '● SOLAPI 연결 완료' : '○ 연동 필요'}
              </span>
            </div>
            <p className="mt-1 text-xs font-medium text-gray-500">승인된 카카오 알림톡 템플릿을 실제 고객 번호로 발송합니다.</p>
          </div>
        </div>
        {connection.connected ? (
          <ConfirmActionButton
            label="연동 해제"
            question="SOLAPI 연결과 저장된 비밀키를 제거할까요?"
            onConfirm={() => void handleDisconnect()}
            disabled={loading}
            className="rounded-xl bg-gray-100 px-3 py-2 text-xs font-bold text-gray-600 transition hover:bg-red-50 hover:text-red-600"
          />
        ) : (
          <button type="button" onClick={() => setSetupOpen(true)} disabled={loading} className="cursor-pointer rounded-xl bg-[#FEE500] px-4 py-2.5 text-xs font-black text-black transition hover:bg-[#f6dc00] disabled:cursor-wait disabled:opacity-50">
            {loading ? '상태 확인 중…' : 'SOLAPI 연동 설정'}
          </button>
        )}
      </div>

      {connectionError && <div role="alert" className="rounded-xl border border-red-200 bg-red-50 px-4 py-3 text-xs font-bold text-red-700">{connectionError}</div>}

      {connection.connected ? (
        <>
          <div className="grid gap-3 sm:grid-cols-3">
            <div className="rounded-2xl bg-amber-50 p-4"><p className="text-[10px] font-black text-amber-700">SOLAPI 잔액</p><p className="mt-1 text-sm font-black text-gray-900">{connection.balance === null || connection.balance === undefined ? '확인 안 됨' : `${connection.balance.toLocaleString()}원`}</p></div>
            <div className="rounded-2xl bg-gray-50 p-4"><p className="text-[10px] font-black text-gray-400">발신번호</p><p className="mt-1 text-sm font-black text-gray-900">{connection.senderPhone}</p></div>
            <div className="rounded-2xl bg-gray-50 p-4"><p className="text-[10px] font-black text-gray-400">API Key</p><p className="mt-1 text-sm font-black text-gray-900">{connection.apiKeyMasked}</p></div>
          </div>

          <div className="rounded-2xl border border-amber-200 bg-[#fffdf4] p-4">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div><p className="text-[10px] font-black text-amber-700">승인 템플릿</p><p className="mt-1 text-sm font-black text-gray-900">{connection.templateName || connection.templateId}</p></div>
              <span className="rounded-full bg-emerald-100 px-2.5 py-1 text-[10px] font-black text-emerald-700">카카오 검수 승인</span>
            </div>
            <p className="mt-3 whitespace-pre-wrap rounded-xl bg-white p-3 text-xs font-semibold leading-5 text-gray-700">{connection.templateContent || '템플릿 내용은 SOLAPI 콘솔에서 확인해주세요.'}</p>
            <p className="mt-2 break-all text-[10px] font-bold text-gray-400">채널 {connection.channelId} · 템플릿 {connection.templateId}</p>
          </div>

          <div className="space-y-3 rounded-2xl border-2 border-[#171714] bg-white p-4">
            <div>
              <h4 className="text-sm font-black text-gray-900">자동 발송 규칙</h4>
              <p className="mt-1 text-[11px] font-semibold leading-5 text-gray-500">승인 템플릿을 어떤 고객 이벤트에 연결할지 선택하세요. 이벤트 한 건당 한 번만 발송됩니다.</p>
            </div>
            <label className="block text-xs font-bold text-gray-700">
              자동 발송 시점
              <select
                value={automationEvent}
                onChange={(event) => {
                  setAutomationEvent(event.target.value as KakaoAlimtalkAutomationEvent);
                  setVariableMapping({});
                  setAutomationError('');
                  setAutomationSuccess('');
                }}
                className="mt-1.5 w-full rounded-xl border border-gray-300 bg-white px-3 py-3 text-xs font-bold outline-none focus:ring-2 focus:ring-black"
              >
                {automationOptions.map((option) => <option key={option.value} value={option.value}>{option.label}</option>)}
              </select>
            </label>
            <p className="rounded-xl bg-gray-50 px-3 py-2.5 text-[11px] font-semibold leading-5 text-gray-600">{selectedAutomation.description}</p>
            {automationEvent !== 'disabled' && templateVariables.length > 0 && (
              <div className="space-y-2 rounded-xl bg-amber-50 p-3">
                <p className="text-[11px] font-black text-amber-800">템플릿 변수 자동 입력값</p>
                {templateVariables.map((name) => (
                  <label key={name} className="grid gap-1.5 text-xs font-bold text-gray-700 sm:grid-cols-[minmax(0,1fr)_minmax(0,1.5fr)] sm:items-center">
                    <span className="break-all">{`#{${name}}`}</span>
                    <select
                      value={variableMapping[name] || ''}
                      onChange={(event) => setVariableMapping((current) => ({ ...current, [name]: event.target.value }))}
                      className="w-full rounded-lg border border-amber-200 bg-white px-3 py-2.5 text-xs font-bold outline-none focus:ring-2 focus:ring-black"
                    >
                      <option value="">자동 입력값 선택</option>
                      {selectedAutomationFields.map((field) => <option key={field.value} value={field.value}>{field.label}</option>)}
                    </select>
                  </label>
                ))}
              </div>
            )}
            <button type="button" onClick={() => void handleSaveAutomation()} disabled={savingAutomation || !automationReady} className="flex w-full cursor-pointer items-center justify-center gap-2 rounded-xl bg-[#FEE500] py-3.5 text-xs font-black text-black transition hover:bg-[#f6dc00] disabled:cursor-not-allowed disabled:bg-gray-200 disabled:text-gray-400">
              {savingAutomation && <LoaderCircle className="h-4 w-4 animate-spin" />}{savingAutomation ? '저장 중…' : automationEvent === 'disabled' ? '자동 발송 끄기' : '자동 발송 규칙 저장'}
            </button>
            {automationSuccess && <p role="status" className="rounded-xl bg-emerald-50 px-3 py-2.5 text-xs font-bold text-emerald-700">{automationSuccess}</p>}
            {automationError && <p role="alert" className="rounded-xl bg-red-50 px-3 py-2.5 text-xs font-bold text-red-700">{automationError}</p>}
          </div>

          <div className="space-y-3 rounded-2xl border border-gray-200 bg-gray-50 p-4">
            <div><h4 className="text-sm font-black text-gray-900">실제 테스트 발송</h4><p className="mt-1 text-[11px] font-semibold text-gray-500">카카오 알림톡이 실제로 발송되며 SOLAPI 잔액이 차감될 수 있습니다. 문자 대체발송은 사용하지 않습니다.</p></div>
            <label className="block text-xs font-bold text-gray-700">수신 휴대폰 번호<input value={recipientPhone} onChange={(event) => setRecipientPhone(event.target.value)} inputMode="tel" placeholder="010-1234-5678" className="mt-1.5 w-full rounded-xl border border-gray-300 bg-white px-3 py-3 text-xs font-semibold outline-none focus:ring-2 focus:ring-black" /></label>
            {templateVariables.map((name) => (
              <label key={name} className="block text-xs font-bold text-gray-700">{`#{${name}}`}<input value={variables[name] || ''} onChange={(event) => setVariables((current) => ({ ...current, [name]: event.target.value }))} placeholder={`${name} 치환값`} className="mt-1.5 w-full rounded-xl border border-gray-300 bg-white px-3 py-3 text-xs font-semibold outline-none focus:ring-2 focus:ring-black" /></label>
            ))}
            <button type="button" onClick={() => void handleTestSend()} disabled={sending || !testReady} className="flex w-full cursor-pointer items-center justify-center gap-2 rounded-xl bg-black py-3.5 text-xs font-black text-white transition hover:bg-gray-800 disabled:cursor-not-allowed disabled:bg-gray-300">
              {sending ? <LoaderCircle className="h-4 w-4 animate-spin" /> : <Send className="h-4 w-4" />}{sending ? '발송 중…' : '테스트 알림톡 발송'}
            </button>
            {sendSuccess && <p role="status" className="flex items-start gap-2 rounded-xl bg-emerald-50 px-3 py-2.5 text-xs font-bold text-emerald-700"><CheckCircle2 className="mt-0.5 h-4 w-4 shrink-0" />{sendSuccess}</p>}
            {sendError && <p role="alert" className="rounded-xl bg-red-50 px-3 py-2.5 text-xs font-bold text-red-700">{sendError}</p>}
          </div>
        </>
      ) : !loading && (
        <div className="rounded-2xl border border-dashed border-amber-300 bg-amber-50/60 p-6 text-center">
          <ShieldCheck className="mx-auto h-9 w-9 text-amber-700" />
          <h4 className="mt-3 text-sm font-black text-gray-900">실제 SOLAPI 계정을 안전하게 연결하세요</h4>
          <p className="mx-auto mt-2 max-w-lg text-xs font-semibold leading-5 text-gray-500">발신번호 등록, 카카오 채널 연동, 알림톡 템플릿 승인이 먼저 필요합니다. API Secret은 서버에서 암호화되며 브라우저에 다시 표시되지 않습니다.</p>
          <div className="mt-4 flex flex-wrap justify-center gap-2">
            <button type="button" onClick={() => setSetupOpen(true)} className="cursor-pointer rounded-xl bg-[#FEE500] px-5 py-3 text-xs font-black text-black">연동 시작</button>
            <a href="https://console.solapi.com" target="_blank" rel="noreferrer" className="inline-flex items-center gap-1.5 rounded-xl border border-gray-300 bg-white px-4 py-3 text-xs font-black text-gray-700">SOLAPI 콘솔 <ExternalLink className="h-3.5 w-3.5" /></a>
          </div>
        </div>
      )}

      {setupOpen && (
        <div className="fixed inset-0 z-[300] flex items-center justify-center overflow-y-auto bg-black/60 p-4 backdrop-blur-sm">
          <div role="dialog" aria-modal="true" aria-labelledby="kakao-setup-title" className="my-auto w-full max-w-lg rounded-3xl bg-white p-6 shadow-2xl sm:p-7">
            <div className="flex items-start justify-between gap-3 border-b border-gray-100 pb-4">
              <div><h3 id="kakao-setup-title" className="text-lg font-black text-gray-900">SOLAPI 알림톡 연결</h3><p className="mt-1 text-xs font-semibold text-gray-500">승인된 채널과 템플릿을 확인한 뒤 연결합니다.</p></div>
              <button type="button" onClick={() => setSetupOpen(false)} className="flex h-9 w-9 cursor-pointer items-center justify-center rounded-full bg-gray-100 text-gray-500" aria-label="연동 창 닫기"><X className="h-4 w-4" /></button>
            </div>
            <div className="mt-5 space-y-3">
              <label className="block text-xs font-bold text-gray-700">SOLAPI API Key<input autoComplete="off" value={form.apiKey} onChange={(event) => updateForm('apiKey', event.target.value)} className="mt-1.5 w-full rounded-xl border border-gray-300 px-3 py-3 text-xs font-semibold outline-none focus:ring-2 focus:ring-black" /></label>
              <label className="block text-xs font-bold text-gray-700">SOLAPI API Secret<input type="password" autoComplete="new-password" value={form.apiSecret} onChange={(event) => updateForm('apiSecret', event.target.value)} className="mt-1.5 w-full rounded-xl border border-gray-300 px-3 py-3 text-xs font-semibold outline-none focus:ring-2 focus:ring-black" /></label>
              <label className="block text-xs font-bold text-gray-700">SOLAPI에 등록된 발신번호<input value={form.senderPhone} onChange={(event) => updateForm('senderPhone', event.target.value)} inputMode="tel" placeholder="010-1234-5678" className="mt-1.5 w-full rounded-xl border border-gray-300 px-3 py-3 text-xs font-semibold outline-none focus:ring-2 focus:ring-black" /></label>
              <label className="block text-xs font-bold text-gray-700">카카오 채널 ID (channelId / 구 pfId)<input value={form.channelId} onChange={(event) => updateForm('channelId', event.target.value.trim())} placeholder="KA01PF…" className="mt-1.5 w-full rounded-xl border border-gray-300 px-3 py-3 text-xs font-semibold outline-none focus:ring-2 focus:ring-black" /></label>
              <label className="block text-xs font-bold text-gray-700">승인된 알림톡 템플릿 ID<input value={form.templateId} onChange={(event) => updateForm('templateId', event.target.value.trim())} placeholder="KA01TP…" className="mt-1.5 w-full rounded-xl border border-gray-300 px-3 py-3 text-xs font-semibold outline-none focus:ring-2 focus:ring-black" /></label>
              <div className="rounded-xl bg-blue-50 px-3 py-2.5 text-[11px] font-semibold leading-5 text-blue-700">연결 시 SOLAPI 잔액과 승인 템플릿을 실제 조회합니다. 임의 템플릿이나 검수 중인 템플릿은 연결할 수 없습니다.</div>
              {connectionError && <p role="alert" className="rounded-xl bg-red-50 px-3 py-2.5 text-xs font-bold text-red-700">{connectionError}</p>}
              <button type="button" onClick={() => void handleConnect()} disabled={connecting || Object.values(form).some((value) => !value.trim())} className="flex w-full cursor-pointer items-center justify-center gap-2 rounded-xl bg-black py-3.5 text-xs font-black text-white disabled:cursor-not-allowed disabled:bg-gray-300">
                {connecting && <LoaderCircle className="h-4 w-4 animate-spin" />}{connecting ? 'SOLAPI 확인 중…' : '검증하고 안전하게 연결'}
              </button>
            </div>
          </div>
        </div>
      )}
    </section>
  );
};
