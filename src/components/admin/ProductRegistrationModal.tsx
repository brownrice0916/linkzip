import React, { useEffect, useRef, useState } from 'react';
import { X, Plus, FileText } from 'lucide-react';
import { useStore, type ProductItem } from '../../store/useStore';
import { uploadPrivateDigitalProductFile } from '../../services/storageService';
import { useModalFocusTrap } from '../../hooks/useModalFocusTrap';

interface ProductRegistrationModalProps {
  isOpen: boolean;
  onClose: () => void;
  onRegister: (product: ProductItem) => void;
  initialProduct?: ProductItem;
  salesType?: 'digital_file' | 'product';
}

export const ProductRegistrationModal: React.FC<ProductRegistrationModalProps> = ({
  isOpen,
  onClose,
  onRegister,
  initialProduct,
  salesType = 'digital_file',
}) => {
  const language = useStore((state) => state.language);
  const user = useStore((state) => state.user);
  const tr = (ko: string, en: string) => language === 'ko' ? ko : en;
  const [name, setName] = useState(initialProduct?.name ?? '');
  const [price, setPrice] = useState<number | ''>(initialProduct?.price ?? '');
  const [fileName, setFileName] = useState(initialProduct?.fileName || '');
  const [filePath, setFilePath] = useState(initialProduct?.filePath || '');
  const [shippingFee, setShippingFee] = useState<number | ''>(initialProduct?.shippingFee ?? '');
  const [stock, setStock] = useState<number | ''>(initialProduct?.stock ?? '');
  const [isUploading, setIsUploading] = useState(false);
  const dialogRef = useRef<HTMLDivElement>(null);

  // Optional checkbox states matching Screenshot 3
  const getDiscountRate = (product?: ProductItem) => {
    if (!product?.price || product.discountPrice == null || product.discountPrice >= product.price) return 0;
    return Math.round((1 - product.discountPrice / product.price) * 100);
  };
  const [showDiscount, setShowDiscount] = useState(getDiscountRate(initialProduct) > 0);
  const [discountRate, setDiscountRate] = useState<number | ''>(getDiscountRate(initialProduct));

  const [showOrderNotes, setShowOrderNotes] = useState(!!initialProduct?.orderNote);
  const [orderNote, setOrderNote] = useState(initialProduct?.orderNote || '');

  useEffect(() => {
    if (!isOpen) return;

    setName(initialProduct?.name ?? '');
    setPrice(initialProduct?.price ?? '');
    setFileName(initialProduct?.fileName || '');
    setFilePath(initialProduct?.filePath || '');
    setShippingFee(initialProduct?.shippingFee ?? '');
    setStock(initialProduct?.stock ?? '');
    const initialDiscountRate = getDiscountRate(initialProduct);
    setShowDiscount(initialDiscountRate > 0);
    setDiscountRate(initialDiscountRate);
    setShowOrderNotes(!!initialProduct?.orderNote);
    setOrderNote(initialProduct?.orderNote || '');
  }, [initialProduct, isOpen, salesType]);

  useModalFocusTrap(isOpen, dialogRef, onClose);

  const handleFileUpload = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file) return;
    if (!user) {
      alert('파일을 업로드하려면 먼저 로그인해 주세요.');
      return;
    }
    try {
      setIsUploading(true);
      const uploadedPath = await uploadPrivateDigitalProductFile(user.uid, file);
      setFileName(file.name);
      setFilePath(uploadedPath);
    } catch (error) {
      alert(error instanceof Error ? error.message : '파일 업로드에 실패했습니다.');
    } finally {
      setIsUploading(false);
    }
  };

  const handleSave = () => {
    const normalizedPrice = Number(price);
    const normalizedDiscountRate = Number(discountRate);
    const normalizedStock = Number(stock);
    const normalizedShippingFee = Number(shippingFee);
    if (!name.trim()) {
      alert('상품명을 입력해주세요.');
      return;
    }
    if (price === '' || !Number.isSafeInteger(normalizedPrice) || normalizedPrice < 100) {
      alert('상품 가격은 100원 이상으로 입력해주세요.');
      return;
    }
    if (salesType === 'digital_file' && !filePath) {
      alert('구매자에게 전달할 파일을 업로드해주세요.');
      return;
    }
    if (showDiscount && (discountRate === '' || normalizedDiscountRate < 1 || normalizedDiscountRate > 99)) {
      alert('할인율은 1~99% 사이로 입력해주세요.');
      return;
    }
    if (stock === '' || !Number.isSafeInteger(normalizedStock) || normalizedStock < 0) {
      alert('재고 수량을 0개 이상으로 입력해주세요.');
      return;
    }
    if (salesType === 'product' && (shippingFee === '' || !Number.isSafeInteger(normalizedShippingFee) || normalizedShippingFee < 0)) {
      alert('배송비를 0원 이상으로 입력해주세요.');
      return;
    }

    const calculatedDiscountPrice = showDiscount
      ? Math.round(normalizedPrice * (1 - normalizedDiscountRate / 100))
      : undefined;

    if (calculatedDiscountPrice !== undefined && calculatedDiscountPrice < 100) {
      alert('할인 적용가는 100원 이상이어야 합니다.');
      return;
    }

    onRegister({
      id: initialProduct?.id || `prod-${Date.now()}`,
      name,
      price: normalizedPrice,
      fileName,
      filePath,
      discountPrice: calculatedDiscountPrice,
      stock: normalizedStock,
      shippingFee: salesType === 'product' ? normalizedShippingFee : undefined,
      orderNote: showOrderNotes ? orderNote : undefined
    });
    onClose();
  };

  if (!isOpen) return null;

  return (
    <div className="fixed inset-0 bg-black/60 backdrop-blur-xs z-50 flex items-center justify-center p-4 font-sans overflow-y-auto">
      <div
        ref={dialogRef}
        role="dialog"
        aria-modal="true"
        aria-labelledby="product-registration-title"
        tabIndex={-1}
        className="bg-white rounded-3xl w-full max-w-lg shadow-2xl relative overflow-hidden animate-in fade-in zoom-in-95 border border-gray-200 my-auto p-6 sm:p-8 space-y-6"
      >
        
        {/* Modal Header */}
        <div className="flex items-center justify-between border-b border-gray-100 pb-4">
          <h2 id="product-registration-title" className="text-xl font-black text-gray-900 tracking-tight">
            {initialProduct ? tr('상품 수정', 'Edit product') : tr('상품 등록', 'Product registration')}
          </h2>
          <button
            type="button"
            onClick={onClose}
            aria-label={tr('상품 등록창 닫기', 'Close product registration')}
            className="p-1.5 text-gray-400 hover:text-black rounded-full hover:bg-gray-100 transition cursor-pointer"
          >
            <X className="w-5 h-5" />
          </button>
        </div>

        {/* Inputs (Matching Screenshot 3) */}
        <div className="space-y-4">
          
          {/* Product Name* */}
          <div className="space-y-1">
            <label htmlFor="product-name" className="block text-xs font-bold text-gray-600">{tr('상품명', 'Product name')}<span className="text-red-500">*</span></label>
            <input
              id="product-name"
              type="text"
              value={name}
              onChange={(e) => setName(e.target.value)}
              placeholder={salesType === 'digital_file' ? tr('예: 전자책', 'e.g. E-book') : tr('상품명을 입력하세요', 'Enter a product name')}
              className="w-full p-3.5 border border-gray-300 rounded-xl text-xs font-bold text-gray-900 focus:ring-2 focus:ring-black placeholder-gray-400"
            />
          </div>

          {/* Sales Price* */}
          <div className="space-y-1">
            <div className="flex items-center gap-1">
              <label htmlFor="product-price" className="block text-xs font-bold text-gray-600">{tr('판매 가격', 'Sales price')}<span className="text-red-500">*</span></label>
              <span className="w-4 h-4 rounded-full border border-gray-300 text-gray-400 flex items-center justify-center text-[10px]">i</span>
            </div>
            <div className="relative">
              <input
                id="product-price"
                type="number"
                min={100}
                step={100}
                value={price}
                onChange={(e) => setPrice(e.target.value === '' ? '' : Number(e.target.value))}
                placeholder={tr('가격 입력', 'Enter price')}
                className="w-full p-3.5 border border-gray-300 rounded-xl text-xs font-bold text-gray-900 focus:ring-2 focus:ring-black pr-14 placeholder-gray-400"
              />
              <span className="absolute right-3.5 top-3 text-xs font-extrabold text-gray-800 pointer-events-none">KRW</span>
            </div>
            <p className="text-[10px] font-semibold text-gray-400">최소 판매가는 100원입니다.</p>
          </div>

          {/* Upload Files* */}
          {salesType === 'digital_file' && (
          <div className="space-y-1.5">
            <div className="flex items-center gap-1">
              <span className="block text-xs font-bold text-gray-600">{tr('파일 업로드', 'Upload files')}<span className="text-red-500">*</span></span>
              <span className="w-4 h-4 rounded-full border border-gray-300 text-gray-400 flex items-center justify-center text-[10px]">i</span>
            </div>

            <label className={`w-full py-3.5 bg-[#2B2D31] hover:bg-black text-white rounded-xl text-xs font-bold transition flex items-center justify-center gap-2 shadow-xs ${isUploading ? 'cursor-wait opacity-60' : 'cursor-pointer'}`}>
              <Plus className="w-4 h-4" />
              <span>{isUploading ? '업로드 중...' : tr('+ 파일 추가', '+ Add file')}</span>
              <input type="file" onChange={handleFileUpload} disabled={isUploading} aria-label={tr('상품 파일 선택', 'Choose product file')} className="sr-only" />
            </label>

            {fileName && (
              <div className="flex items-center justify-between p-2.5 bg-gray-50 border border-gray-200 rounded-xl text-xs font-semibold text-gray-700">
                <div className="flex items-center gap-2 truncate">
                  <FileText className="w-4 h-4 text-[#e94f2b] shrink-0" />
                  <span className="truncate">{fileName}</span>
                </div>
                <span className="text-[10px] text-emerald-600 font-bold">업로드 됨</span>
              </div>
            )}
          </div>
          )}

          {/* Options Checkboxes */}
          <div className="space-y-3 pt-2 text-xs font-semibold text-gray-700">
            {/* 1. Discount & Promotion */}
            <div>
              <label className="flex items-center gap-2 cursor-pointer">
                <input
                  type="checkbox"
                  checked={showDiscount}
                  onChange={(e) => setShowDiscount(e.target.checked)}
                  className="w-4 h-4 rounded border-gray-300 text-black focus:ring-black cursor-pointer"
                />
                <span>{tr('할인 및 프로모션', 'Discount & promotion')}</span>
                <span className="w-4 h-4 rounded-full border border-gray-300 text-gray-400 flex items-center justify-center text-[10px]">i</span>
              </label>

              {showDiscount && (
                <div className="mt-2 space-y-2 pl-6">
                  <div className="relative">
                    <input
                      type="number"
                      aria-label="할인율"
                      min={1}
                      max={99}
                      value={discountRate}
                      onChange={(e) => setDiscountRate(e.target.value === '' ? '' : Number(e.target.value))}
                      placeholder="할인율 입력"
                      className="w-full rounded-xl border border-gray-300 p-2.5 pr-10 text-xs font-bold text-gray-900"
                    />
                    <span className="pointer-events-none absolute right-3 top-1/2 -translate-y-1/2 text-xs font-black text-gray-700">%</span>
                  </div>
                  {Number(discountRate) > 0 && Number(price) > 0 && (
                    <p className="text-[11px] font-semibold text-gray-500">
                      할인 적용가 <span className="font-black text-gray-900">{Math.round(Number(price) * (1 - Number(discountRate) / 100)).toLocaleString()}원</span>
                    </p>
                  )}
                </div>
              )}
            </div>

            {/* 2. Stock Quantity / Shipping */}
            <div className="grid grid-cols-2 gap-3">
              <label className="space-y-1">
                <span className="block text-xs font-bold text-gray-600">{tr('재고 수량', 'Stock quantity')}<span className="text-red-500">*</span></span>
                <div className="relative">
                  <input type="number" aria-label="재고 수량" min={0} step={1} value={stock} onChange={(event) => setStock(event.target.value === '' ? '' : Number(event.target.value))} placeholder={tr('직접 입력', 'Enter stock')} className="w-full rounded-xl border border-gray-300 p-3 pr-9 text-right text-xs font-bold text-gray-900 placeholder:text-gray-300 focus:ring-2 focus:ring-black" />
                  <span className="pointer-events-none absolute right-3 top-1/2 -translate-y-1/2 text-[10px] font-bold text-gray-400">개</span>
                </div>
              </label>
              {salesType === 'product' && <label className="space-y-1">
                <span className="block text-xs font-bold text-gray-600">{tr('배송비', 'Shipping fee')}<span className="text-red-500">*</span></span>
                <div className="relative">
                  <input type="number" aria-label="배송비" min={0} step={100} value={shippingFee} onChange={(event) => setShippingFee(event.target.value === '' ? '' : Number(event.target.value))} placeholder={tr('무료배송은 0', '0 for free shipping')} className="w-full rounded-xl border border-gray-300 p-3 pr-9 text-right text-xs font-bold text-gray-900 placeholder:text-gray-300 focus:ring-2 focus:ring-black" />
                  <span className="pointer-events-none absolute right-3 top-1/2 -translate-y-1/2 text-[10px] font-bold text-gray-400">원</span>
                </div>
              </label>}
            </div>

            {/* 3. Order Notes */}
            <div>
              <label className="flex items-center gap-2 cursor-pointer">
                <input
                  type="checkbox"
                  checked={showOrderNotes}
                  onChange={(e) => setShowOrderNotes(e.target.checked)}
                  className="w-4 h-4 rounded border-gray-300 text-black focus:ring-black cursor-pointer"
                />
                <span>{tr('주문 요청사항', 'Order notes')}</span>
              </label>

              {showOrderNotes && (
                <div className="mt-2 pl-6">
                  <input
                    type="text"
                    value={orderNote}
                    onChange={(e) => setOrderNote(e.target.value)}
                    placeholder="구매자 요청사항 유의문구"
                    className="w-full p-2.5 border border-gray-300 rounded-xl text-xs font-bold text-gray-900"
                  />
                </div>
              )}
            </div>
          </div>

        </div>

        {/* Footer Buttons (Matching Screenshot 3) */}
        <div className="flex items-center justify-between gap-3 pt-4 border-t border-gray-100">
          <button
            type="button"
            onClick={onClose}
            className="flex-1 py-3.5 bg-white border border-gray-300 hover:bg-gray-50 text-gray-800 rounded-2xl font-bold text-xs transition cursor-pointer"
          >
            {tr('취소', 'Cancel')}
          </button>

          <button
            type="button"
            onClick={handleSave}
            disabled={isUploading}
            className="flex-1 py-3.5 bg-[#3B82F6] hover:bg-blue-600 disabled:cursor-wait disabled:opacity-60 text-white rounded-2xl font-bold text-xs transition cursor-pointer shadow-md"
          >
            {initialProduct ? tr('수정 완료', 'Save changes') : tr('등록', 'Register')}
          </button>
        </div>

      </div>
    </div>
  );
};
