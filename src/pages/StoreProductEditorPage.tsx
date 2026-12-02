import { useEffect, useMemo, useState } from 'react';
import { ArrowLeft, Check, Download, FileText, ImagePlus, Save, Upload } from 'lucide-react';
import { useNavigate, useParams } from 'react-router-dom';
import { uploadPrivateDigitalProductFile, uploadPublicImage } from '../services/storageService';
import { saveCurrentStorefront } from '../services/storefrontAdminService';
import { useStore, type StorefrontProductItem } from '../store/useStore';
import { confirmInPage } from '../utils/confirmInPage';

type ProductType = 'digital_file' | 'product';

type ProductDraft = {
  name: string;
  description: string;
  imageUrl: string;
  price: number | '';
  discountEnabled: boolean;
  discountRate: number | '';
  stock: number | '';
  shippingFee: number | '';
  fileName: string;
  filePath: string;
  orderNote: string;
  enabled: boolean;
};

const toDraft = (product?: StorefrontProductItem): ProductDraft => {
  const discountRate = product?.price && product.discountPrice != null && product.discountPrice < product.price
    ? Math.round((1 - product.discountPrice / product.price) * 100)
    : '';
  return {
    name: product?.name || '',
    description: product?.description || '',
    imageUrl: product?.imageUrl || '',
    price: product?.price ?? '',
    discountEnabled: discountRate !== '',
    discountRate,
    stock: product?.stock ?? '',
    shippingFee: product?.shippingFee ?? '',
    fileName: product?.fileName || '',
    filePath: product?.filePath || '',
    orderNote: product?.orderNote || '',
    enabled: product?.enabled !== false,
  };
};

const InputField = ({ label, required, hint, children }: { label: string; required?: boolean; hint?: string; children: React.ReactNode }) => (
  <label className="block text-xs font-black text-black/70"><span>{label}{required && <span className="ml-1 text-red-500">*</span>}</span>{children}{hint && <span className="mt-1.5 block text-[11px] font-semibold text-black/40">{hint}</span>}</label>
);

const StoreProductEditorPage = () => {
  const state = useStore();
  const navigate = useNavigate();
  const { productId } = useParams<{ productId: string }>();
  const storefront = state.profile.storefront;
  const existing = storefront?.products?.find((product) => product.id === productId);
  const initialType: ProductType = existing?.productType || 'digital_file';
  const [productType] = useState<ProductType>(initialType);
  const [draft, setDraft] = useState<ProductDraft>(() => toDraft(existing));
  const [saving, setSaving] = useState(false);
  const [uploadingFile, setUploadingFile] = useState(false);
  const [uploadingImage, setUploadingImage] = useState(false);
  const [saved, setSaved] = useState(false);
  const [error, setError] = useState('');
  const editing = Boolean(productId);
  const initialSnapshot = useMemo(() => JSON.stringify({ type: initialType, draft: toDraft(existing) }), [existing, initialType]);
  const dirty = JSON.stringify({ type: productType, draft }) !== initialSnapshot;
  const calculatedDiscountPrice = draft.discountEnabled && Number(draft.price) > 0 && Number(draft.discountRate) > 0
    ? Math.round(Number(draft.price) * (1 - Number(draft.discountRate) / 100))
    : undefined;

  useEffect(() => {
    if (!dirty) return;
    const handleBeforeUnload = (event: BeforeUnloadEvent) => event.preventDefault();
    window.addEventListener('beforeunload', handleBeforeUnload);
    return () => window.removeEventListener('beforeunload', handleBeforeUnload);
  }, [dirty]);

  const goBack = async () => {
    if (dirty && !await confirmInPage('저장하지 않은 상품 정보가 있어요. 나갈까요?', { confirmLabel: '나가기' })) return;
    navigate('/admin/store?section=products');
  };

  const uploadImage = async (file?: File) => {
    if (!file || !state.user?.uid) return;
    if (!file.type.startsWith('image/')) return setError('상품 이미지는 이미지 파일만 업로드할 수 있어요.');
    setUploadingImage(true);
    setError('');
    try {
      const id = existing?.id || `prod-${Date.now()}`;
      const url = await uploadPublicImage(`profiles/${state.user.uid}/storefront/${state.activeProfileId}/products/${id}`, file);
      setDraft((value) => ({ ...value, imageUrl: url }));
    } catch {
      setError('상품 이미지를 업로드하지 못했어요. 다른 파일로 다시 시도해 주세요.');
    } finally {
      setUploadingImage(false);
    }
  };

  const uploadFile = async (file?: File) => {
    if (!file || !state.user?.uid) return;
    setUploadingFile(true);
    setError('');
    try {
      const path = await uploadPrivateDigitalProductFile(state.user.uid, file);
      setDraft((value) => ({ ...value, fileName: file.name, filePath: path }));
    } catch (uploadError) {
      setError(uploadError instanceof Error ? uploadError.message : '파일을 업로드하지 못했어요.');
    } finally {
      setUploadingFile(false);
    }
  };

  const validate = () => {
    if (!draft.name.trim()) return '상품명을 입력해 주세요.';
    if (!Number.isSafeInteger(Number(draft.price)) || Number(draft.price) < 100) return '판매 가격은 100원 이상으로 입력해 주세요.';
    if (!Number.isSafeInteger(Number(draft.stock)) || Number(draft.stock) < 0) return '재고 수량을 0개 이상으로 입력해 주세요.';
    if (productType === 'product' && (!Number.isSafeInteger(Number(draft.shippingFee)) || Number(draft.shippingFee) < 0)) return '배송비를 입력해 주세요. 무료배송은 0원으로 입력할 수 있어요.';
    if (productType === 'digital_file' && !draft.filePath) return '구매자에게 전달할 파일을 업로드해 주세요.';
    if (draft.discountEnabled && (!Number.isInteger(Number(draft.discountRate)) || Number(draft.discountRate) < 1 || Number(draft.discountRate) > 99)) return '할인율은 1~99%로 입력해 주세요.';
    if (calculatedDiscountPrice !== undefined && calculatedDiscountPrice < 100) return '할인 적용가는 100원 이상이어야 해요.';
    return '';
  };

  const save = async () => {
    if (!storefront) return setError('스토어 정보를 찾을 수 없어요. 스토어를 먼저 만들어 주세요.');
    const validationError = validate();
    if (validationError) return setError(validationError);
    setSaving(true);
    setError('');
    const product: StorefrontProductItem = {
      ...existing,
      id: existing?.id || `prod-${Date.now()}`,
      name: draft.name.trim(),
      description: draft.description.trim(),
      imageUrl: draft.imageUrl,
      price: Number(draft.price),
      discountPrice: draft.discountEnabled ? calculatedDiscountPrice : undefined,
      stock: Number(draft.stock),
      shippingFee: productType === 'product' ? Number(draft.shippingFee) : undefined,
      fileName: productType === 'digital_file' ? draft.fileName : undefined,
      filePath: productType === 'digital_file' ? draft.filePath : undefined,
      orderNote: draft.orderNote.trim(),
      productType,
      enabled: productType === 'digital_file' ? draft.enabled : false,
    };
    const products = existing
      ? (storefront.products || []).map((item) => item.id === existing.id ? product : item)
      : [...(storefront.products || []), product];
    try {
      await saveCurrentStorefront({ ...storefront, products });
      setSaved(true);
      window.setTimeout(() => navigate('/admin/store?section=products&saved=1', { replace: true }), 450);
    } catch (saveError) {
      console.error('Product save failed:', saveError);
      setError(saveError instanceof Error ? saveError.message : '상품을 저장하지 못했어요. 잠시 후 다시 시도해 주세요.');
    } finally {
      setSaving(false);
    }
  };

  if (!state.profile.username.trim()) return <main className="flex min-h-screen items-center justify-center bg-[#f2f3f5] p-5"><section className="max-w-lg rounded-3xl border-2 border-black bg-white p-8 text-center"><h1 className="text-2xl font-black">링크집 기본 설정이 먼저 필요해요</h1><button type="button" onClick={() => navigate('/onboarding')} className="mt-6 rounded-2xl bg-black px-6 py-3 text-sm font-black text-white">기본 설정하기</button></section></main>;
  if (!storefront) return <main className="flex min-h-screen items-center justify-center bg-[#f2f3f5] p-5"><section className="max-w-lg rounded-3xl border-2 border-black bg-white p-8 text-center"><h1 className="text-2xl font-black">스토어를 먼저 만들어 주세요</h1><button type="button" onClick={() => navigate('/admin/store')} className="mt-6 rounded-2xl bg-black px-6 py-3 text-sm font-black text-white">스토어 만들기</button></section></main>;
  if (editing && !existing) return <main className="flex min-h-screen items-center justify-center bg-[#f2f3f5] p-5"><section className="max-w-lg rounded-3xl border-2 border-black bg-white p-8 text-center"><h1 className="text-2xl font-black">상품을 찾을 수 없어요</h1><button type="button" onClick={() => navigate('/admin/store?section=products')} className="mt-6 rounded-2xl bg-black px-6 py-3 text-sm font-black text-white">상품 목록으로</button></section></main>;

  return <main className="min-h-screen bg-[#f2f3f5] text-[#171714]">
    <header className="sticky top-0 z-30 border-b border-black/10 bg-white/95 backdrop-blur-xl"><div className="mx-auto flex max-w-6xl flex-wrap items-center justify-between gap-3 px-4 py-3 sm:px-8"><button type="button" onClick={() => void goBack()} className="flex items-center gap-2 rounded-full px-3 py-2 text-sm font-black hover:bg-black/5"><ArrowLeft className="h-5 w-5" /> 상품 목록</button><div className="order-3 flex w-full items-center justify-end gap-3 sm:order-none sm:w-auto"><span className="text-xs font-bold text-black/45">{saving ? '저장 중...' : saved ? '저장 완료' : dirty ? '저장하지 않은 변경사항' : '저장됨'}</span><button type="button" onClick={() => void save()} disabled={saving || uploadingFile || uploadingImage} className="flex flex-1 items-center justify-center gap-2 rounded-full bg-black px-6 py-3 text-sm font-black text-white disabled:opacity-40 sm:flex-none"><Save className="h-4 w-4" /> {saving ? '저장 중...' : '상품 저장'}</button></div></div></header>
    <div className="mx-auto max-w-6xl px-4 py-7 sm:px-8 sm:py-10">
      <div className="mb-7"><span className="text-xs font-black text-black/40">{editing ? '상품 수정' : '새 상품 등록'}</span><h1 className="mt-2 text-3xl font-black tracking-[-0.05em] sm:text-5xl">{editing ? existing?.name : '판매할 상품을 등록해 주세요'}</h1></div>
      {error && <p role="alert" className="mb-5 rounded-2xl border border-red-200 bg-red-50 px-4 py-3 text-sm font-bold text-red-700">{error}</p>}
      <div className="grid gap-5 lg:grid-cols-[minmax(0,1fr)_320px]">
        <div className="space-y-5">
          {!editing && <section className="rounded-[2rem] border border-black/10 bg-white p-5 sm:p-7"><h2 className="text-lg font-black">상품 유형</h2><div className="mt-4 rounded-2xl border-2 border-black bg-[#e9ff9a] p-4 shadow-[3px_3px_0_#171714]"><Download className="h-5 w-5" /><strong className="mt-3 block text-sm font-black">디지털 상품</strong><p className="mt-1 text-xs font-semibold text-black/50">현재 LinkZip 스토어는 파일로 전달하는 디지털 상품만 지원합니다.</p></div></section>}
          <section className="rounded-[2rem] border border-black/10 bg-white p-5 sm:p-7"><h2 className="text-lg font-black">기본 정보</h2><div className="mt-5 space-y-5"><InputField label="상품명" required><input value={draft.name} maxLength={80} onChange={(e) => setDraft({ ...draft, name: e.target.value })} placeholder={productType === 'digital_file' ? '예: 인스타그램 콘텐츠 템플릿' : '예: 링크집 로고 키링'} className="mt-2 w-full rounded-2xl border-2 border-black/10 px-4 py-4 text-sm font-black outline-none focus:border-black" /></InputField><InputField label="상품 설명"><textarea value={draft.description} maxLength={500} onChange={(e) => setDraft({ ...draft, description: e.target.value })} placeholder="구매자가 상품을 이해할 수 있도록 특징과 구성품을 알려주세요." className="mt-2 min-h-36 w-full resize-none rounded-2xl border-2 border-black/10 px-4 py-4 text-sm font-semibold leading-6 outline-none focus:border-black" /></InputField><InputField label="대표 이미지" hint="정사각형 이미지를 권장해요."><label className="mt-2 flex min-h-40 cursor-pointer items-center justify-center overflow-hidden rounded-2xl border-2 border-dashed border-black/20 bg-gray-50">{draft.imageUrl ? <img src={draft.imageUrl} alt="상품 대표" className="max-h-72 w-full object-contain" /> : <span className="flex flex-col items-center gap-2 text-xs font-black text-black/40"><ImagePlus className="h-7 w-7" />{uploadingImage ? '업로드 중...' : '이미지 추가'}</span>}<input type="file" accept="image/*" disabled={uploadingImage} onChange={(e) => { const file = e.target.files?.[0]; e.target.value = ''; void uploadImage(file); }} className="sr-only" /></label></InputField></div></section>
          <section className="rounded-[2rem] border border-black/10 bg-white p-5 sm:p-7"><h2 className="text-lg font-black">가격과 재고</h2><div className="mt-5 grid gap-5 sm:grid-cols-2"><InputField label="판매 가격" required hint="최소 판매가는 100원입니다."><div className="relative mt-2"><input type="number" min={100} step={100} value={draft.price} onChange={(e) => setDraft({ ...draft, price: e.target.value === '' ? '' : Number(e.target.value) })} className="w-full rounded-2xl border-2 border-black/10 px-4 py-4 pr-12 text-sm font-black outline-none focus:border-black" /><span className="absolute right-4 top-1/2 -translate-y-1/2 text-xs font-black">원</span></div></InputField><InputField label="재고 수량" required><div className="relative mt-2"><input type="number" min={0} step={1} value={draft.stock} onChange={(e) => setDraft({ ...draft, stock: e.target.value === '' ? '' : Number(e.target.value) })} className="w-full rounded-2xl border-2 border-black/10 px-4 py-4 pr-12 text-sm font-black outline-none focus:border-black" /><span className="absolute right-4 top-1/2 -translate-y-1/2 text-xs font-black">개</span></div></InputField></div><label className="mt-5 flex items-center gap-2 text-sm font-black"><input type="checkbox" checked={draft.discountEnabled} onChange={(e) => setDraft({ ...draft, discountEnabled: e.target.checked })} className="h-5 w-5 accent-black" /> 할인 가격 설정</label>{draft.discountEnabled && <div className="mt-4 max-w-sm"><InputField label="할인율" required><div className="relative mt-2"><input type="number" min={1} max={99} value={draft.discountRate} onChange={(e) => setDraft({ ...draft, discountRate: e.target.value === '' ? '' : Number(e.target.value) })} className="w-full rounded-2xl border-2 border-black/10 px-4 py-4 pr-12 text-sm font-black" /><span className="absolute right-4 top-1/2 -translate-y-1/2 text-xs font-black">%</span></div></InputField>{calculatedDiscountPrice !== undefined && <p className="mt-2 text-xs font-bold text-black/50">할인 적용가 <strong className="text-black">{calculatedDiscountPrice.toLocaleString()}원</strong></p>}</div>}{productType === 'product' && <div className="mt-5 max-w-sm"><InputField label="배송비" required hint="무료배송은 0원으로 입력하세요."><div className="relative mt-2"><input type="number" min={0} step={100} value={draft.shippingFee} onChange={(e) => setDraft({ ...draft, shippingFee: e.target.value === '' ? '' : Number(e.target.value) })} className="w-full rounded-2xl border-2 border-black/10 px-4 py-4 pr-12 text-sm font-black" /><span className="absolute right-4 top-1/2 -translate-y-1/2 text-xs font-black">원</span></div></InputField></div>}</section>
          {productType === 'digital_file' && <section className="rounded-[2rem] border border-black/10 bg-white p-5 sm:p-7"><h2 className="text-lg font-black">구매자 전달 파일</h2><p className="mt-2 text-xs font-semibold text-black/45">결제가 완료된 구매자에게만 안전하게 전달됩니다.</p><label className="mt-5 flex cursor-pointer items-center justify-center gap-2 rounded-2xl border-2 border-black bg-black px-5 py-4 text-sm font-black text-white"><Upload className="h-4 w-4" /> {uploadingFile ? '업로드 중...' : draft.fileName ? '파일 변경' : '파일 업로드'}<input type="file" disabled={uploadingFile} onChange={(e) => { const file = e.target.files?.[0]; e.target.value = ''; void uploadFile(file); }} className="sr-only" /></label>{draft.fileName && <div className="mt-3 flex items-center gap-2 rounded-2xl bg-gray-100 p-3 text-xs font-bold"><FileText className="h-4 w-4" /><span className="truncate">{draft.fileName}</span><span className="ml-auto text-emerald-600">업로드 완료</span></div>}</section>}
          <section className="rounded-[2rem] border border-black/10 bg-white p-5 sm:p-7"><h2 className="text-lg font-black">구매자 안내</h2><div className="mt-5"><InputField label="주문 전 안내"><textarea value={draft.orderNote} maxLength={300} onChange={(e) => setDraft({ ...draft, orderNote: e.target.value })} placeholder={productType === 'digital_file' ? '예: 결제 후 다운로드 링크를 확인해 주세요.' : '예: 주문 제작 상품은 발송까지 3~5일이 걸립니다.'} className="mt-2 min-h-28 w-full rounded-2xl border-2 border-black/10 px-4 py-4 text-sm font-semibold" /></InputField></div></section>
        </div>
        <aside className="space-y-5 lg:sticky lg:top-28 lg:self-start"><section className="rounded-[2rem] border-2 border-black bg-white p-5 shadow-[5px_5px_0_#cfd3d8]"><h2 className="text-lg font-black">판매 상태</h2><label className="mt-4 flex items-center justify-between gap-3"><span><strong className="block text-sm">상품 공개</strong><span className="mt-1 block text-[11px] font-semibold text-black/45">끄면 목록에는 보관되고 구매자에게 숨겨져요.</span></span><input type="checkbox" checked={draft.enabled} onChange={(e) => setDraft({ ...draft, enabled: e.target.checked })} className="h-5 w-5 accent-black" /></label></section><section className="rounded-[2rem] border border-black/10 bg-white p-5"><h2 className="text-sm font-black">등록 전 확인</h2><ul className="mt-4 space-y-3 text-xs font-semibold text-black/55"><li className="flex gap-2"><Check className="h-4 w-4 shrink-0" /> 상품명과 가격이 정확한가요?</li><li className="flex gap-2"><Check className="h-4 w-4 shrink-0" /> 재고와 배송 정보를 확인했나요?</li><li className="flex gap-2"><Check className="h-4 w-4 shrink-0" /> 구매자에게 필요한 안내를 적었나요?</li></ul></section><button type="button" onClick={() => void save()} disabled={saving || uploadingFile || uploadingImage} className="flex w-full items-center justify-center gap-2 rounded-2xl bg-black px-5 py-4 text-sm font-black text-white disabled:opacity-40"><Save className="h-4 w-4" /> {saving ? '상품 저장 중...' : editing ? '변경사항 저장' : '상품 등록 완료'}</button></aside>
      </div>
    </div>
  </main>;
};

export default StoreProductEditorPage;
