import { useCallback, useEffect, useMemo, useState } from 'react';
import {
  ArrowLeft, ArrowRight, Check, ClipboardList, Download, ExternalLink, ImagePlus, LayoutDashboard,
  Monitor, Package, PackagePlus, Palette, Pencil, Save, Settings2, ShoppingBag, Smartphone,
  Store, Trash2, UserRound, WalletCards,
} from 'lucide-react';
import { useNavigate, useSearchParams } from 'react-router-dom';
import SellerVerificationPanel from '../components/admin/SellerVerificationPanel';
import { uploadPublicImage } from '../services/storageService';
import { saveCurrentStorefront } from '../services/storefrontAdminService';
import type { SellerVerificationState, SellerVerificationStatus } from '../services/sellerVerificationService';
import { useStore, type StorefrontSettings } from '../store/useStore';
import { confirmInPage } from '../utils/confirmInPage';

type Section = 'overview' | 'basic' | 'products' | 'seller' | 'public' | 'design';
type ProductType = 'digital_file' | 'product';

const normalizeAccent = (value?: string) => !value || value.toLowerCase() === '#ceff4f' ? '#374151' : value;
const normalizeBackground = (value?: string) => !value || value.toLowerCase() === '#f7f3ea' ? '#f5f5f3' : value;

const createDraft = (current: StorefrontSettings | undefined, name = '', email = ''): StorefrontSettings => ({
  enabled: current?.enabled ?? false,
  showOnProfile: current ? current.showOnProfile !== false : false,
  name: current?.name || '',
  description: current?.description || '',
  announcement: current?.announcement || '',
  sellerName: current?.sellerName || name,
  sellerType: current?.sellerType,
  representativeName: current?.representativeName || '',
  businessRegistrationNumber: current?.businessRegistrationNumber || '',
  businessAddress: current?.businessAddress || '',
  mailOrderRegistrationNumber: current?.mailOrderRegistrationNumber || '',
  mailOrderExemptionReason: current?.mailOrderExemptionReason || '',
  contactEmail: current?.contactEmail || email,
  contactPhone: current?.contactPhone || '',
  shippingPolicy: current?.shippingPolicy || '',
  thumbnailUrl: current?.thumbnailUrl || '',
  accentColor: normalizeAccent(current?.accentColor),
  backgroundColor: normalizeBackground(current?.backgroundColor),
  cardStyle: current?.cardStyle || 'soft',
  checkoutAvailability: current?.checkoutAvailability === 'internal' ? 'internal' : 'external_only',
  sellerVerificationStatus: current?.sellerVerificationStatus,
  products: (current?.products || []).map(({ externalPurchaseUrl: _legacy, ...product }) => product.productType === 'digital_file'
    ? product
    : {...product, enabled: false}),
});

const sectionItems: Array<{ id: Section; label: string; icon: typeof Store }> = [
  { id: 'overview', label: '개요', icon: LayoutDashboard },
  { id: 'basic', label: '기본 정보', icon: Settings2 },
  { id: 'products', label: '상품', icon: Package },
  { id: 'seller', label: '판매 설정', icon: WalletCards },
  { id: 'public', label: '공개 정보', icon: UserRound },
  { id: 'design', label: '디자인', icon: Palette },
];

const Field = ({ label, children }: { label: string; children: React.ReactNode }) => (
  <label className="block text-xs font-black text-black/70"><span>{label}</span>{children}</label>
);

const StoreEditorPage = () => {
  const state = useStore();
  const navigate = useNavigate();
  const [params, setParams] = useSearchParams();
  const current = state.profile.storefront;
  const [draft, setDraft] = useState(() => createDraft(current, state.profile.name, state.profile.email || state.user?.email || ''));
  const [setupStep, setSetupStep] = useState<1 | 2>(1);
  const [setupType] = useState<ProductType>('digital_file');
  const [saving, setSaving] = useState(false);
  const [saved, setSaved] = useState(params.get('saved') === '1');
  const [error, setError] = useState('');
  const [uploading, setUploading] = useState(false);
  const [previewDevice, setPreviewDevice] = useState<'mobile' | 'desktop'>('mobile');
  const [sellerVerificationStatus, setSellerVerificationStatus] = useState<SellerVerificationStatus>('not_submitted');
  const requestedSection = params.get('section') as Section | null;
  const activeSection = sectionItems.some((item) => item.id === requestedSection) ? requestedSection! : 'overview';
  const products = draft.products || [];
  const previewProducts = products.filter((product) => product.enabled !== false);
  const defaultStoreName = `${state.profile.username || 'my-linkzip'}의 스토어`;
  const dirty = Boolean(current) && JSON.stringify(draft) !== JSON.stringify(createDraft(current, state.profile.name, state.profile.email || state.user?.email || ''));

  useEffect(() => {
    if (!dirty) return;
    const handleBeforeUnload = (event: BeforeUnloadEvent) => event.preventDefault();
    window.addEventListener('beforeunload', handleBeforeUnload);
    return () => window.removeEventListener('beforeunload', handleBeforeUnload);
  }, [dirty]);

  useEffect(() => {
    if (!saved) return;
    const timer = window.setTimeout(() => setSaved(false), 2200);
    return () => window.clearTimeout(timer);
  }, [saved]);

  const selectSection = (section: Section) => setParams({ section });

  const persist = async (next = draft, showSuccess = true) => {
    if (!next.name.trim()) {
      setError('스토어 이름을 입력해 주세요.');
      selectSection('basic');
      return false;
    }
    const approved = sellerVerificationStatus === 'approved';
    if (next.enabled && !approved) {
      setError('크리에이터 판매 정보를 승인받은 뒤 스토어를 공개할 수 있어요.');
      selectSection('seller');
      return false;
    }
    const safeNext: StorefrontSettings = {
      ...next,
      enabled: approved ? next.enabled : false,
      showOnProfile: approved ? next.showOnProfile : false,
      checkoutAvailability: approved ? 'internal' : 'external_only',
      sellerVerificationStatus: approved ? 'approved' : sellerVerificationStatus,
      products: (next.products || []).map((product) => product.productType === 'digital_file'
        ? product
        : {...product, enabled: false}),
    };
    setSaving(true);
    setError('');
    try {
      await saveCurrentStorefront(safeNext);
      setDraft(safeNext);
      if (showSuccess) setSaved(true);
      return true;
    } catch (saveError) {
      console.error('Store save failed:', saveError);
      setError(saveError instanceof Error ? saveError.message : '저장하지 못했어요. 잠시 후 다시 시도해 주세요.');
      return false;
    } finally {
      setSaving(false);
    }
  };

  const leave = async (destination: string) => {
    if (dirty && !await confirmInPage('저장하지 않은 변경사항이 있어요. 이 페이지를 나갈까요?', { confirmLabel: '나가기' })) return;
    navigate(destination);
  };

  const finishSetup = async (registerProduct: boolean) => {
    if (!setupType) return;
    const next = { ...draft, enabled: false, showOnProfile: false };
    if (!await persist(next, false)) return;
    navigate(registerProduct
      ? `/admin/store/products/new?type=${setupType}`
      : '/admin/store?section=products&saved=1', { replace: true });
  };

  const uploadThumbnail = async (file?: File) => {
    if (!file || !state.user?.uid) return;
    if (!file.type.startsWith('image/')) return setError('이미지 파일만 선택해 주세요.');
    setUploading(true);
    setError('');
    try {
      const url = await uploadPublicImage(`profiles/${state.user.uid}/storefront/${state.activeProfileId}`, file);
      setDraft((value) => ({ ...value, thumbnailUrl: url }));
    } catch {
      setError('대표 이미지를 업로드하지 못했어요. 다른 파일로 다시 시도해 주세요.');
    } finally {
      setUploading(false);
    }
  };

  const deleteProduct = async (id: string, name: string) => {
    if (!await confirmInPage(`'${name}' 상품을 삭제할까요?\n삭제한 상품은 복구할 수 없습니다.`, { confirmLabel: '상품 삭제' })) return;
    const next = { ...draft, products: products.filter((product) => product.id !== id) };
    if (await persist(next, false)) setSaved(true);
  };

  const sellerVerificationDefaults = useMemo(() => ({
    sellerType: 'individual_creator' as const,
    businessRegistrationNumber: '',
    businessName: '',
    representativeName: draft.representativeName || state.profile.name,
    businessAddress: '',
    contactPhone: draft.contactPhone || '',
    contactEmail: draft.contactEmail || state.profile.email || state.user?.email || '',
    mailOrderRegistrationNumber: '',
    bankName: state.profile.verifiedAccount?.bankName || '',
    accountHolder: state.profile.verifiedAccount?.accountOwnerName || '',
    accountNumber: state.profile.verifiedAccount?.accountNumber || '',
    shippingPolicy: draft.shippingPolicy || '',
  }), [draft.contactEmail, draft.contactPhone, draft.representativeName, draft.shippingPolicy, state.profile.email, state.profile.name, state.profile.verifiedAccount, state.user?.email]);

  const handleSellerVerificationStatus = useCallback((status: SellerVerificationStatus, verification?: SellerVerificationState) => {
    setSellerVerificationStatus(status);
    if (status !== 'approved' || !verification) return;
    setDraft((value) => ({
      ...value,
      sellerName: verification.representativeName || value.sellerName,
      sellerType: 'individual_creator',
      representativeName: verification.representativeName || value.representativeName,
      businessRegistrationNumber: verification.businessRegistrationNumber || value.businessRegistrationNumber,
      businessAddress: verification.businessAddress || value.businessAddress,
      mailOrderRegistrationNumber: verification.mailOrderRegistrationNumber || value.mailOrderRegistrationNumber,
      mailOrderExemptionReason: verification.mailOrderExemptionReason || value.mailOrderExemptionReason,
      contactEmail: verification.contactEmail || value.contactEmail,
      contactPhone: verification.contactPhone || value.contactPhone,
      shippingPolicy: verification.shippingPolicy || value.shippingPolicy,
      checkoutAvailability: 'internal',
      sellerVerificationStatus: 'approved',
    }));
  }, []);

  const readiness = useMemo(() => [
    { label: '스토어 기본 정보', done: Boolean(draft.name.trim() && draft.description?.trim()), section: 'basic' as Section },
    { label: '판매 상품', done: products.length > 0, section: 'products' as Section },
    { label: '판매 설정', done: sellerVerificationStatus === 'approved', section: 'seller' as Section },
    { label: '공개 문의 정보', done: Boolean(draft.sellerName?.trim() && draft.contactEmail?.trim()), section: 'public' as Section },
  ], [draft, products.length, sellerVerificationStatus]);
  const sellerReady = sellerVerificationStatus === 'approved';
  const publicProductReady = products.some((product) => product.productType === 'digital_file' && product.enabled !== false && Boolean(product.filePath));
  const storeReady = sellerReady && Boolean(draft.name.trim()) && publicProductReady;

  const toggleStorePublication = async () => {
    if (!storeReady) {
      setError(!sellerReady
        ? '크리에이터 판매 정보를 먼저 입력해 주세요.'
        : !publicProductReady
          ? '판매할 디지털 상품을 한 개 이상 공개해 주세요.'
          : '스토어 이름을 입력해 주세요.');
      selectSection(!sellerReady ? 'seller' : !publicProductReady ? 'products' : 'basic');
      return;
    }
    await persist({ ...draft, enabled: !draft.enabled });
  };

  if (!state.profile.username.trim()) {
    return <main className="flex min-h-screen items-center justify-center bg-[#f2f3f5] px-4"><section className="w-full max-w-xl rounded-[2rem] border-2 border-black bg-white p-7 text-center shadow-[8px_8px_0_#cfd3d8] sm:p-10"><ShoppingBag className="mx-auto h-12 w-12" /><h1 className="mt-5 text-3xl font-black tracking-[-0.05em]">링크집 기본 설정이 먼저 필요해요</h1><p className="mt-3 text-sm font-semibold leading-6 text-black/55">스토어 주소를 만들려면 먼저 링크집 아이디를 설정해야 해요.</p><button type="button" onClick={() => navigate('/onboarding')} className="mt-7 w-full rounded-2xl bg-black px-5 py-4 text-sm font-black text-white">링크집 기본 설정하기</button></section></main>;
  }

  if (!current) {
    return <main className="min-h-screen bg-[#f2f3f5] text-[#171714]">
      <header className="border-b border-black/10 bg-white"><div className="mx-auto flex h-20 max-w-5xl items-center justify-between px-4 sm:px-8"><button type="button" onClick={() => navigate('/admin')} className="flex items-center gap-2 rounded-full px-3 py-2 text-sm font-black hover:bg-black/5"><ArrowLeft className="h-5 w-5" /> 내 링크집</button><span className="rounded-full bg-black px-3 py-1.5 text-[11px] font-black text-white">스토어 시작하기</span></div></header>
      <div className="mx-auto max-w-3xl px-4 py-10 sm:px-8 sm:py-14">
        <div className="mb-7 flex items-center gap-3" aria-label={`스토어 설정 ${setupStep}단계 중 2단계`}>{[1, 2].map((step) => <div key={step} className="contents"><span className={`flex h-9 w-9 shrink-0 items-center justify-center rounded-full border-2 border-black text-xs font-black ${setupStep >= step ? 'bg-black text-white' : 'bg-white text-black/35'}`}>{setupStep > step ? <Check className="h-4 w-4" /> : step}</span>{step === 1 && <div className={`h-1 flex-1 rounded-full ${setupStep === 2 ? 'bg-black' : 'bg-black/10'}`} />}</div>)}</div>
        <section className="rounded-[2rem] border-2 border-black bg-white p-5 shadow-[8px_8px_0_#cfd3d8] sm:p-10">
          {setupStep === 1 ? <><span className="text-xs font-black text-black/45">1 / 2 · 판매 상품</span><h1 className="mt-3 text-3xl font-black tracking-[-0.05em] sm:text-5xl">디지털 상품을 판매해요</h1><p className="mt-3 text-sm font-semibold leading-6 text-black/50">현재 LinkZip 스토어는 PDF, 템플릿, 이미지처럼 파일로 전달하는 디지털 상품만 지원합니다.</p><div className="mt-8 rounded-3xl border-2 border-black bg-[#e9ff9a] p-5 shadow-[4px_4px_0_#171714]"><span className="flex h-12 w-12 items-center justify-center rounded-2xl border-2 border-black bg-white"><Download className="h-6 w-6" /></span><strong className="mt-5 block text-lg font-black">디지털 상품</strong><span className="mt-1 block text-xs font-semibold leading-5 text-black/50">결제 완료 후 구매자에게 등록한 파일을 전달해요.</span></div><button type="button" onClick={() => setSetupStep(2)} className="mt-8 flex w-full items-center justify-center gap-2 rounded-2xl bg-black px-5 py-4 text-sm font-black text-white">다음 <ArrowRight className="h-4 w-4" /></button></> : <><span className="text-xs font-black text-black/45">2 / 2 · 기본 정보</span><h1 className="mt-3 text-3xl font-black tracking-[-0.05em] sm:text-5xl">스토어를 소개해 주세요</h1><p className="mt-3 text-sm font-semibold leading-6 text-black/50">판매 정보 승인이 끝날 때까지 비공개로 생성됩니다.</p><div className="mt-8 space-y-5"><Field label="스토어 이름"><input autoFocus value={draft.name} maxLength={40} onChange={(event) => setDraft({ ...draft, name: event.target.value })} placeholder={`예: ${defaultStoreName}`} className="mt-2 w-full rounded-2xl border-2 border-black/10 px-4 py-4 text-base font-black outline-none focus:border-black" /></Field><Field label="스토어 소개"><textarea value={draft.description} maxLength={140} onChange={(event) => setDraft({ ...draft, description: event.target.value })} placeholder="판매하는 디지털 상품과 스토어를 소개해 주세요." className="mt-2 min-h-28 w-full resize-none rounded-2xl border-2 border-black/10 px-4 py-4 text-sm font-semibold outline-none focus:border-black" /></Field></div>{error && <p role="alert" className="mt-4 rounded-xl bg-red-50 px-4 py-3 text-xs font-bold text-red-600">{error}</p>}<div className="mt-8 grid gap-2 sm:grid-cols-[120px_1fr_1.2fr]"><button type="button" onClick={() => setSetupStep(1)} disabled={saving} className="rounded-2xl border-2 border-black px-4 py-4 text-sm font-black">이전</button><button type="button" onClick={() => void finishSetup(false)} disabled={saving || !draft.name.trim()} className="rounded-2xl border-2 border-black px-4 py-4 text-sm font-black disabled:opacity-30">상품은 나중에 등록</button><button type="button" onClick={() => void finishSetup(true)} disabled={saving || !draft.name.trim()} className="rounded-2xl bg-black px-4 py-4 text-sm font-black text-white disabled:opacity-30">{saving ? '스토어 만드는 중...' : '스토어 만들고 상품 등록하기'}</button></div></>}
        </section>
      </div>
    </main>;
  }

  return <main className="min-h-screen bg-[#f2f3f5] text-[#171714]">
    <header className="sticky top-0 z-30 border-b border-black/10 bg-white/95 backdrop-blur-xl"><div className="mx-auto flex max-w-7xl flex-wrap items-center justify-between gap-3 px-4 py-3 sm:px-8"><button type="button" onClick={() => void leave('/admin')} className="flex items-center gap-2 rounded-full px-3 py-2 text-sm font-black hover:bg-black/5"><ArrowLeft className="h-5 w-5" /> 내 링크집</button><div className="order-3 grid w-full grid-cols-2 gap-2 sm:order-none sm:flex sm:w-auto"><button type="button" onClick={() => void leave('/admin/store/orders')} className="flex items-center justify-center gap-1.5 rounded-full border-2 border-black bg-white px-3 py-2.5 text-[11px] font-black sm:px-4 sm:text-xs"><ClipboardList className="h-4 w-4" /> 주문 관리</button><button type="button" onClick={() => void leave('/admin/store/products/new')} className="flex items-center justify-center gap-1.5 rounded-full border-2 border-black bg-white px-3 py-2.5 text-[11px] font-black sm:px-4 sm:text-xs"><PackagePlus className="h-4 w-4" /> 상품 등록</button><button type="button" onClick={() => draft.enabled ? window.open(`/${state.profile.username}/shop`, '_blank', 'noopener,noreferrer') : (setError('스토어를 공개한 뒤 미리보기를 열 수 있어요.'), selectSection('basic'))} className="flex items-center justify-center gap-1.5 rounded-full border-2 border-black bg-white px-3 py-2.5 text-[11px] font-black sm:px-4 sm:text-xs"><ExternalLink className="h-4 w-4" /> 미리보기</button><button type="button" onClick={() => void persist()} disabled={saving || !dirty} className="flex items-center justify-center gap-1.5 rounded-full bg-black px-3 py-2.5 text-[11px] font-black text-white disabled:opacity-35 sm:px-5 sm:text-xs"><Save className="h-4 w-4" /> {saving ? '저장 중...' : saved ? '저장 완료' : '변경사항 저장'}</button></div></div></header>
    <div className="mx-auto max-w-7xl px-4 py-6 sm:px-8">
      <div className="mb-5"><span className="text-[11px] font-black tracking-[0.16em] text-black/40">LINKZIP STORE</span><h1 className="mt-1 text-3xl font-black tracking-[-0.05em] sm:text-4xl">{draft.name}</h1></div>
      <nav className="mb-6 flex gap-2 overflow-x-auto pb-2" aria-label="스토어 관리 메뉴">{sectionItems.map(({ id, label, icon: Icon }) => <button key={id} type="button" aria-current={activeSection === id ? 'page' : undefined} onClick={() => selectSection(id)} className={`flex shrink-0 items-center gap-2 rounded-full border-2 px-4 py-2.5 text-xs font-black ${activeSection === id ? 'border-black bg-black text-white' : 'border-black/10 bg-white hover:border-black/35'}`}><Icon className="h-4 w-4" /> {label}</button>)}</nav>
      <section className={`mb-6 rounded-[2rem] border-2 p-5 sm:p-6 ${draft.enabled && storeReady ? 'border-black bg-[#e9ff9a] shadow-[4px_4px_0_#171714]' : 'border-black/15 bg-white'}`} aria-labelledby="store-publication-title">
        <div className="flex flex-wrap items-center justify-between gap-4">
          <div className="min-w-0">
            <div className="flex flex-wrap items-center gap-2"><h2 id="store-publication-title" className="text-xl font-black">스토어 공개</h2><span className={`rounded-full px-3 py-1 text-[10px] font-black ${draft.enabled && storeReady ? 'bg-black text-white' : storeReady ? 'bg-gray-100 text-gray-600' : 'bg-amber-100 text-amber-800'}`}>{draft.enabled && storeReady ? '공개 중' : storeReady ? '비공개' : '판매 준비 필요'}</span></div>
            <p className="mt-2 text-xs font-semibold leading-5 text-black/50">{!sellerReady ? '크리에이터 판매 정보와 필수 약관을 입력하면 공개할 수 있어요.' : !publicProductReady ? '파일이 등록된 디지털 상품을 한 개 이상 공개해 주세요.' : draft.enabled ? '스토어 주소 접속과 결제가 가능합니다.' : '준비가 완료됐어요. 원할 때 직접 공개해 주세요.'}</p>
          </div>
          <div className="flex items-center gap-3">
            {!storeReady && <button type="button" onClick={() => selectSection(!sellerReady ? 'seller' : !publicProductReady ? 'products' : 'basic')} className="rounded-full border-2 border-black bg-white px-4 py-2.5 text-xs font-black">{!sellerReady ? '판매 정보 입력' : !publicProductReady ? '상품 등록' : '기본 정보 입력'}</button>}
            <button type="button" role="switch" aria-checked={storeReady && draft.enabled} aria-label="스토어 공개" disabled={!storeReady || saving} onClick={() => void toggleStorePublication()} className={`relative h-9 w-16 shrink-0 rounded-full border-2 transition disabled:cursor-not-allowed disabled:border-black/20 disabled:bg-gray-200 disabled:opacity-50 ${draft.enabled && storeReady ? 'border-black bg-black' : 'border-black bg-gray-200'}`}><span className={`absolute left-1 top-1 h-6 w-6 rounded-full bg-white shadow-sm transition-transform ${draft.enabled && storeReady ? 'translate-x-7' : ''}`} /></button>
          </div>
        </div>
      </section>
      {activeSection === 'seller' && <div className="mb-5 max-w-3xl"><SellerVerificationPanel defaults={sellerVerificationDefaults} onStatusChange={handleSellerVerificationStatus} /></div>}
      {error && <p role="alert" className="mb-5 rounded-2xl border border-red-200 bg-red-50 px-4 py-3 text-sm font-bold text-red-700">{error}</p>}

      {activeSection === 'overview' && <div className="grid gap-5 lg:grid-cols-[1fr_360px]"><section className="rounded-[2rem] border border-black/10 bg-white p-6 sm:p-8"><h2 className="text-2xl font-black">스토어 준비 현황</h2><p className="mt-2 text-sm font-semibold text-black/50">필수 정보를 채우고 상품을 등록한 뒤 스토어를 공개해 보세요.</p><div className="mt-6 space-y-3">{readiness.map((item) => <button key={item.label} type="button" onClick={() => selectSection(item.section)} className="flex w-full items-center justify-between rounded-2xl border-2 border-black/10 p-4 text-left hover:border-black/30"><span className="font-black">{item.label}</span><span className={`rounded-full px-3 py-1 text-[11px] font-black ${item.done ? 'bg-emerald-100 text-emerald-700' : 'bg-gray-100 text-gray-500'}`}>{item.done ? '완료' : '확인 필요'}</span></button>)}</div></section><aside className="rounded-[2rem] border-2 border-black bg-[#e9ff9a] p-6 shadow-[5px_5px_0_#171714]"><ShoppingBag className="h-8 w-8" /><p className="mt-5 text-sm font-black">등록 상품</p><strong className="mt-1 block text-4xl font-black">{products.length}개</strong><button type="button" onClick={() => void leave('/admin/store/products/new')} className="mt-7 flex w-full items-center justify-center gap-2 rounded-2xl bg-black px-4 py-3.5 text-sm font-black text-white"><PackagePlus className="h-4 w-4" /> 새 상품 등록</button></aside></div>}

      {activeSection === 'basic' && <section className="max-w-3xl rounded-[2rem] border border-black/10 bg-white p-5 sm:p-8"><h2 className="text-2xl font-black">기본 정보</h2><p className="mt-2 text-sm font-semibold text-black/45">공개 여부는 스토어 상단의 공개 설정에서 관리해요.</p><div className="mt-6 space-y-5"><div><p className="mb-2 text-xs font-black">대표 이미지</p><label className="flex h-32 w-32 cursor-pointer items-center justify-center overflow-hidden rounded-3xl border-2 border-dashed border-black/25 bg-gray-50">{draft.thumbnailUrl ? <img src={draft.thumbnailUrl} alt="스토어 대표" className="h-full w-full object-cover" /> : <ImagePlus className="h-7 w-7 text-black/30" />}<input type="file" accept="image/*" disabled={uploading} onChange={(e) => { const file = e.target.files?.[0]; e.target.value = ''; void uploadThumbnail(file); }} className="sr-only" /></label>{draft.thumbnailUrl && <button type="button" onClick={() => setDraft({ ...draft, thumbnailUrl: '' })} className="mt-2 text-xs font-black underline">이미지 삭제</button>}</div><Field label="스토어 이름"><input value={draft.name} maxLength={40} onChange={(e) => setDraft({ ...draft, name: e.target.value })} className="mt-2 w-full rounded-2xl border-2 border-black/10 px-4 py-3.5 text-sm font-black outline-none focus:border-black" /></Field><Field label="스토어 소개"><textarea value={draft.description || ''} maxLength={140} onChange={(e) => setDraft({ ...draft, description: e.target.value })} className="mt-2 min-h-28 w-full resize-none rounded-2xl border-2 border-black/10 px-4 py-3.5 text-sm font-semibold outline-none focus:border-black" /></Field><Field label="스토어 공지"><input value={draft.announcement || ''} maxLength={80} onChange={(e) => setDraft({ ...draft, announcement: e.target.value })} className="mt-2 w-full rounded-2xl border-2 border-black/10 px-4 py-3.5 text-sm font-semibold outline-none focus:border-black" placeholder="예: 새 디지털 상품 소식을 알려주세요." /></Field></div></section>}

      {activeSection === 'products' && <section className="rounded-[2rem] border border-black/10 bg-white p-5 sm:p-8"><div className="flex flex-wrap items-center justify-between gap-3"><div><h2 className="text-2xl font-black">상품 {products.length}개</h2><p className="mt-1 text-sm font-semibold text-black/45">스토어에 판매할 상품을 관리해요.</p></div><button type="button" onClick={() => void leave('/admin/store/products/new')} className="flex items-center gap-2 rounded-full bg-black px-5 py-3 text-xs font-black text-white"><PackagePlus className="h-4 w-4" /> 상품 등록</button></div>{products.length === 0 ? <div className="mt-7 rounded-3xl border-2 border-dashed border-black/15 px-5 py-14 text-center"><Package className="mx-auto h-10 w-10 text-black/25" /><h3 className="mt-4 text-xl font-black">아직 등록된 상품이 없어요</h3><p className="mx-auto mt-2 max-w-md text-sm font-semibold leading-6 text-black/45">PDF, 템플릿, 이미지처럼 파일로 전달하는 디지털 상품을 등록할 수 있어요.</p><button type="button" onClick={() => void leave('/admin/store/products/new')} className="mt-6 rounded-2xl bg-black px-6 py-3.5 text-sm font-black text-white">첫 상품 등록하기</button></div> : <div className="mt-7 space-y-3">{products.map((product) => <article key={product.id} className="grid gap-3 rounded-2xl border-2 border-black/10 p-3 sm:grid-cols-[76px_1fr_auto]"><div className="flex h-[76px] w-[76px] items-center justify-center overflow-hidden rounded-2xl bg-gray-100">{product.imageUrl ? <img src={product.imageUrl} alt="" className="h-full w-full object-cover" /> : <ShoppingBag className="h-6 w-6 text-black/25" />}</div><div className="min-w-0 self-center"><div className="flex flex-wrap gap-2"><span className="rounded-full bg-gray-100 px-2 py-1 text-[10px] font-black">{product.productType === 'digital_file' ? '디지털' : '실물 상품'}</span><span className={`rounded-full px-2 py-1 text-[10px] font-black ${product.enabled === false ? 'bg-gray-100 text-gray-500' : 'bg-emerald-100 text-emerald-700'}`}>{product.enabled === false ? '비공개' : '공개'}</span></div><p className="mt-2 truncate text-sm font-black">{product.name}</p><p className="mt-1 text-xs font-bold">{(product.discountPrice ?? product.price).toLocaleString()}원 · {product.productType === 'digital_file' ? (product.fileName || '파일 없음') : `재고 ${product.stock ?? 0}개`}</p></div><div className="flex items-center gap-1 self-center"><button type="button" onClick={() => navigate(`/admin/store/products/${product.id}/edit`)} aria-label={`${product.name} 수정`} className="flex h-10 w-10 items-center justify-center rounded-full hover:bg-gray-100"><Pencil className="h-4 w-4" /></button><button type="button" onClick={() => void deleteProduct(product.id, product.name)} aria-label={`${product.name} 삭제`} className="flex h-10 w-10 items-center justify-center rounded-full text-red-500 hover:bg-red-50"><Trash2 className="h-4 w-4" /></button></div></article>)}</div>}</section>}

      {activeSection === 'public' && <section className="max-w-3xl rounded-[2rem] border border-black/10 bg-white p-5 sm:p-8"><h2 className="text-2xl font-black">크리에이터 공개 정보</h2><p className="mt-2 text-sm font-semibold text-black/45">디지털 상품 구매자가 확인할 이름과 문의 정보만 관리해요. 정산 계좌와 본인 인증 정보는 공개되지 않습니다.</p><div className="mt-6 grid gap-4 sm:grid-cols-2"><Field label="크리에이터명"><input value={draft.sellerName || ''} onChange={(e) => setDraft({ ...draft, sellerName: e.target.value })} className="mt-2 w-full rounded-xl border-2 border-black/10 px-4 py-3 text-sm font-semibold" /></Field><Field label="문의 이메일"><input type="email" value={draft.contactEmail || ''} onChange={(e) => setDraft({ ...draft, contactEmail: e.target.value })} className="mt-2 w-full rounded-xl border-2 border-black/10 px-4 py-3 text-sm font-semibold" /></Field><Field label="문의 연락처"><input value={draft.contactPhone || ''} onChange={(e) => setDraft({ ...draft, contactPhone: e.target.value })} className="mt-2 w-full rounded-xl border-2 border-black/10 px-4 py-3 text-sm font-semibold" /></Field><div className="sm:col-span-2"><Field label="환불·이용 안내"><textarea value={draft.shippingPolicy || ''} onChange={(e) => setDraft({ ...draft, shippingPolicy: e.target.value })} className="mt-2 min-h-28 w-full rounded-xl border-2 border-black/10 px-4 py-3 text-sm font-semibold" /></Field></div></div></section>}

      {activeSection === 'design' && <div className="grid gap-5 lg:grid-cols-[330px_minmax(0,1fr)]">
        <section className="rounded-[2rem] border border-black/10 bg-white p-5 sm:p-7 lg:sticky lg:top-28 lg:self-start">
          <h2 className="text-2xl font-black">디자인 설정</h2>
          <p className="mt-2 text-sm font-semibold leading-6 text-black/45">색상과 상품 카드 모양을 바꾸면 미리보기에 바로 반영돼요.</p>
          <div className="mt-6 space-y-4">
            <Field label="포인트 색상"><input type="color" value={draft.accentColor} onChange={(e) => setDraft({ ...draft, accentColor: e.target.value })} className="mt-2 h-14 w-full rounded-xl border-2 border-black/10 p-2" /></Field>
            <Field label="배경 색상"><input type="color" value={draft.backgroundColor} onChange={(e) => setDraft({ ...draft, backgroundColor: e.target.value })} className="mt-2 h-14 w-full rounded-xl border-2 border-black/10 p-2" /></Field>
          </div>
          <p className="mb-3 mt-6 text-xs font-black">상품 카드</p>
          <div className="grid grid-cols-3 gap-2">{([['soft', '부드럽게'], ['outlined', '깔끔한 선'], ['bold', '또렷하게']] as const).map(([value, label]) => <button key={value} type="button" onClick={() => setDraft({ ...draft, cardStyle: value })} className={`rounded-2xl border-2 px-2 py-4 text-[11px] font-black ${draft.cardStyle === value ? 'border-black bg-black text-white' : 'border-black/10'}`}>{label}</button>)}</div>
        </section>

        <section className="min-w-0 rounded-[2rem] border border-black/10 bg-white p-4 sm:p-6" aria-labelledby="store-design-preview-title">
          <div className="mb-5 flex flex-wrap items-center justify-between gap-3">
            <div><h2 id="store-design-preview-title" className="text-lg font-black">스토어 미리보기</h2><p className="mt-1 text-xs font-semibold text-black/40">실제 공개 화면과 비슷한 비율로 확인해 보세요.</p></div>
            <div className="grid grid-cols-2 rounded-full border-2 border-black bg-gray-100 p-1" aria-label="미리보기 화면 선택">
              <button type="button" aria-pressed={previewDevice === 'mobile'} onClick={() => setPreviewDevice('mobile')} className={`flex items-center gap-1.5 rounded-full px-3 py-2 text-xs font-black ${previewDevice === 'mobile' ? 'bg-black text-white' : 'text-black/55'}`}><Smartphone className="h-4 w-4" /> 모바일</button>
              <button type="button" aria-pressed={previewDevice === 'desktop'} onClick={() => setPreviewDevice('desktop')} className={`flex items-center gap-1.5 rounded-full px-3 py-2 text-xs font-black ${previewDevice === 'desktop' ? 'bg-black text-white' : 'text-black/55'}`}><Monitor className="h-4 w-4" /> PC</button>
            </div>
          </div>
          <div className="overflow-x-auto rounded-3xl bg-[#e5e7eb] p-3 sm:p-5">
            <div className={`mx-auto overflow-hidden border-[5px] border-[#171714] bg-white shadow-[0_18px_45px_rgba(15,23,42,0.2)] transition-all duration-300 ${previewDevice === 'mobile' ? 'max-w-[390px] rounded-[2.5rem]' : 'max-w-[860px] rounded-2xl'}`} style={{ backgroundColor: draft.backgroundColor }}>
              {previewDevice === 'desktop' && <div className="flex h-8 items-center gap-1.5 border-b border-black/10 bg-white/80 px-3"><span className="h-2 w-2 rounded-full bg-[#ff6b55]" /><span className="h-2 w-2 rounded-full bg-[#ffd45a]" /><span className="h-2 w-2 rounded-full bg-[#84d87a]" /><span className="mx-auto h-4 w-1/2 rounded-full bg-black/5" /></div>}
              <div className={`${previewDevice === 'mobile' ? 'min-h-[650px] p-4' : 'min-h-[500px] p-6 sm:p-8'}`}>
                <div className="flex items-center justify-between"><span className="text-[9px] font-black tracking-[0.16em]">LINKZIP STORE</span><span className="flex items-center gap-1 rounded-full border border-black/10 bg-white/70 px-2 py-1 text-[8px] font-black"><ShoppingBag className="h-3 w-3" /> 스토어</span></div>
                <div className={previewDevice === 'mobile' ? 'mt-7' : 'mt-10'}>
                  {draft.thumbnailUrl ? <img src={draft.thumbnailUrl} alt="" className={`${previewDevice === 'mobile' ? 'h-28' : 'h-52'} w-full rounded-3xl object-cover`} /> : <div className={`${previewDevice === 'mobile' ? 'h-28' : 'h-52'} flex w-full items-center justify-center rounded-3xl`} style={{ backgroundColor: draft.accentColor }}><ShoppingBag className="h-9 w-9" /></div>}
                  <div className={`${previewDevice === 'desktop' ? 'mt-5 flex items-end justify-between gap-6' : ''}`}>
                    <div className="min-w-0 flex-1">
                      <h3 className={`${previewDevice === 'mobile' ? 'mt-4 text-2xl' : 'text-4xl'} truncate font-black tracking-[-0.05em]`}>{draft.name || '스토어 이름'}</h3>
                      <p className="mt-2 line-clamp-2 text-[11px] font-semibold leading-5 text-black/55">{draft.description || '스토어 소개가 여기에 표시됩니다.'}</p>
                    </div>
                    {previewDevice === 'desktop' && <div className="flex shrink-0 gap-1.5"><span className="rounded-full bg-black px-3 py-2 text-[9px] font-black text-white">전체</span><span className="rounded-full border border-black px-3 py-2 text-[9px] font-black">디지털</span><span className="rounded-full border border-black px-3 py-2 text-[9px] font-black">실물</span></div>}
                  </div>
                </div>
                {draft.announcement && <div className="mt-4 rounded-xl border border-black bg-white/80 px-3 py-2 text-[9px] font-bold">● {draft.announcement}</div>}
                <div className={`mt-6 grid gap-2.5 ${previewDevice === 'mobile' ? 'grid-cols-2' : 'grid-cols-3'}`}>
                  {(previewProducts.length ? previewProducts.slice(0, previewDevice === 'mobile' ? 4 : 6) : [null, null, null, null, null, null].slice(0, previewDevice === 'mobile' ? 4 : 6)).map((product, index) => <article key={product?.id || index} className={`overflow-hidden rounded-2xl bg-white ${draft.cardStyle === 'bold' ? 'border-2 border-black shadow-[3px_3px_0_#171714]' : draft.cardStyle === 'outlined' ? 'border-2 border-black' : 'border border-black/5 shadow-md'}`}>
                    <div className="flex aspect-square items-center justify-center bg-black/5">{product?.imageUrl ? <img src={product.imageUrl} alt="" className="h-full w-full object-cover" /> : <Package className="h-6 w-6 text-black/20" />}</div>
                    <div className="p-2.5"><span className="text-[7px] font-black text-black/35">{product ? (product.productType === 'digital_file' ? '디지털' : '실물 상품') : '상품 유형'}</span><p className="mt-1 truncate text-[9px] font-black">{product?.name || `상품 ${index + 1}`}</p><p className="mt-1 text-[9px] font-black" style={{ color: draft.accentColor }}>{product ? `${(product.discountPrice ?? product.price).toLocaleString()}원` : '0원'}</p></div>
                  </article>)}
                </div>
              </div>
            </div>
          </div>
        </section>
      </div>}
    </div>
    {saved && <div className="fixed bottom-6 left-1/2 z-50 flex -translate-x-1/2 items-center gap-2 rounded-full bg-black px-5 py-3 text-sm font-black text-white shadow-xl"><Check className="h-4 w-4" /> 저장했어요</div>}
  </main>;
};

export default StoreEditorPage;
