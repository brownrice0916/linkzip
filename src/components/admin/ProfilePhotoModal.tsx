import React, { useEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { ImageIcon, Plus, Trash2, X } from "lucide-react";
import { useModalFocusTrap } from "../../hooks/useModalFocusTrap";

interface ProfilePhotoModalProps {
  isOpen: boolean;
  avatarUrl?: string;
  isBusy?: boolean;
  isKo: boolean;
  onClose: () => void;
  onPickImage: () => void;
  onRemoveImage: () => void;
}

/**
 * The enlarged profile-photo screen. Tapping the circle opens an action sheet
 * (pick / remove) the way Instagram does, so the small avatar in the links list
 * no longer needs its own edit and delete badges.
 */
export const ProfilePhotoModal: React.FC<ProfilePhotoModalProps> = ({
  isOpen,
  avatarUrl,
  isBusy = false,
  isKo,
  onClose,
  onPickImage,
  onRemoveImage,
}) => {
  const [isSheetOpen, setIsSheetOpen] = useState(false);
  const [isRemoveConfirmOpen, setIsRemoveConfirmOpen] = useState(false);
  const dialogRef = useRef<HTMLDivElement>(null);
  const sheetRef = useRef<HTMLDivElement>(null);
  const removeConfirmRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (!isOpen) {
      setIsSheetOpen(false);
      setIsRemoveConfirmOpen(false);
    }
  }, [isOpen]);

  useModalFocusTrap(isOpen && !isSheetOpen && !isRemoveConfirmOpen, dialogRef, onClose);
  useModalFocusTrap(isOpen && isSheetOpen, sheetRef, () => setIsSheetOpen(false));
  useModalFocusTrap(isOpen && isRemoveConfirmOpen, removeConfirmRef, () => setIsRemoveConfirmOpen(false));

  if (!isOpen) return null;

  const hasImage = Boolean(avatarUrl);

  return createPortal(
    // Full screen on phones, a compact centered dialog from sm up.
    <div className="fixed inset-0 z-[10000] flex flex-col bg-white/95 backdrop-blur-xl sm:items-center sm:justify-center sm:bg-black/45 sm:p-6 sm:backdrop-blur-[2px]">
      {/* Same max width as ProfileImageCropModal, so stepping from this screen
          into cropping does not resize the dialog under the cursor. */}
      <div
        ref={dialogRef}
        role="dialog"
        aria-modal="true"
        aria-labelledby="profile-photo-title"
        tabIndex={-1}
        className="relative flex min-h-0 flex-1 flex-col sm:h-auto sm:w-full sm:max-w-md sm:flex-none sm:overflow-hidden sm:rounded-3xl sm:border sm:border-gray-200 sm:bg-white sm:shadow-2xl"
      >
        <header className="flex h-16 shrink-0 items-center justify-between px-4 sm:h-14 sm:border-b sm:border-gray-100">
          <button type="button" onClick={onClose} className="flex h-11 w-11 cursor-pointer items-center justify-center rounded-full bg-white text-gray-900 shadow-sm transition hover:bg-gray-100 sm:h-9 sm:w-9 sm:shadow-none" aria-label={isKo ? "닫기" : "Close"}>
            <X className="h-5 w-5" />
          </button>
          <h2 id="profile-photo-title" className="text-base font-black text-gray-950">{isKo ? "프로필 사진" : "Profile photo"}</h2>
          <span className="h-11 w-11 sm:h-9 sm:w-9" aria-hidden="true" />
        </header>

        <div className="flex min-h-0 flex-1 items-center justify-center p-6 sm:flex-none sm:py-8">
          <button
            type="button"
            onClick={() => setIsSheetOpen(true)}
            disabled={isBusy}
            className="group relative flex aspect-square w-full max-w-[320px] cursor-pointer items-center justify-center overflow-hidden rounded-full border border-gray-200 bg-gray-50 shadow-lg transition hover:shadow-xl disabled:cursor-wait disabled:opacity-60 sm:max-w-[200px]"
            aria-label={hasImage ? (isKo ? "프로필 사진 변경 또는 삭제" : "Change or remove profile photo") : (isKo ? "프로필 사진 추가" : "Add profile photo")}
          >
            {hasImage ? (
              <>
                <img src={avatarUrl} alt="" className="h-full w-full object-cover" />
                <span className="absolute inset-0 flex items-center justify-center bg-black/35 text-white opacity-0 transition group-hover:opacity-100">
                  <ImageIcon className="h-9 w-9" />
                </span>
              </>
            ) : (
              <span className="flex flex-col items-center gap-3 text-gray-400 transition group-hover:text-gray-700">
                <span className="flex h-20 w-20 items-center justify-center rounded-full border-2 border-dashed border-current sm:h-14 sm:w-14"><Plus className="h-9 w-9 sm:h-6 sm:w-6" /></span>
                <span className="text-sm font-black">{isKo ? "사진 추가" : "Add photo"}</span>
              </span>
            )}
          </button>
        </div>

        {/* Scoped to the dialog, not the viewport, so on desktop the sheet sits
            inside the card instead of spilling over its edges. */}
        {isSheetOpen && (
          <div className="absolute inset-0 z-10 flex items-end justify-center bg-black/30 p-4 sm:items-center" role="presentation" onMouseDown={() => setIsSheetOpen(false)}>
            <div ref={sheetRef} role="dialog" aria-modal="true" aria-label={isKo ? "프로필 사진 옵션" : "Profile photo options"} tabIndex={-1} className="w-full max-w-sm overflow-hidden rounded-3xl bg-white shadow-2xl" onMouseDown={(event) => event.stopPropagation()}>
              <button
                type="button"
                onClick={() => { setIsSheetOpen(false); onPickImage(); }}
                className="flex w-full cursor-pointer items-center gap-4 px-6 py-4 text-left text-base font-bold text-gray-900 transition hover:bg-gray-50"
              >
                <ImageIcon className="h-6 w-6 shrink-0" />
                {isKo ? "라이브러리에서 선택" : "Choose from library"}
              </button>
              {hasImage && (
                <button
                  type="button"
                  onClick={() => { setIsSheetOpen(false); setIsRemoveConfirmOpen(true); }}
                  className="flex w-full cursor-pointer items-center gap-4 border-t border-gray-100 px-6 py-4 text-left text-base font-bold text-red-600 transition hover:bg-red-50"
                >
                  <Trash2 className="h-6 w-6 shrink-0" />
                  {isKo ? "삭제" : "Remove"}
                </button>
              )}
              <button
                type="button"
                onClick={() => setIsSheetOpen(false)}
                className="w-full cursor-pointer border-t border-gray-100 px-6 py-4 text-base font-black text-gray-500 transition hover:bg-gray-50"
              >
                {isKo ? "취소" : "Cancel"}
              </button>
            </div>
          </div>
        )}

        {isRemoveConfirmOpen && (
          <div className="absolute inset-0 z-20 flex items-end justify-center bg-black/35 p-4 sm:items-center" role="presentation" onMouseDown={() => setIsRemoveConfirmOpen(false)}>
            <div ref={removeConfirmRef} role="alertdialog" aria-modal="true" aria-labelledby="profile-photo-remove-title" aria-describedby="profile-photo-remove-description" tabIndex={-1} className="w-full max-w-sm rounded-3xl bg-white p-6 shadow-2xl" onMouseDown={(event) => event.stopPropagation()}>
              <h3 id="profile-photo-remove-title" className="text-lg font-black text-gray-950">
                {isKo ? "프로필 사진을 삭제할까요?" : "Remove profile photo?"}
              </h3>
              <p id="profile-photo-remove-description" className="mt-2 text-sm font-medium leading-6 text-gray-500">
                {isKo ? "삭제하면 저장하기 전까지 미리보기에서 사진이 사라집니다." : "The photo will disappear from the preview until you save your changes."}
              </p>
              <div className="mt-6 grid grid-cols-2 gap-2">
                <button type="button" onClick={() => setIsRemoveConfirmOpen(false)} className="h-12 cursor-pointer rounded-2xl bg-gray-100 text-sm font-black text-gray-700 transition hover:bg-gray-200">
                  {isKo ? "취소" : "Cancel"}
                </button>
                <button
                  type="button"
                  onClick={() => {
                    setIsRemoveConfirmOpen(false);
                    onRemoveImage();
                  }}
                  className="h-12 cursor-pointer rounded-2xl bg-red-600 text-sm font-black text-white transition hover:bg-red-700"
                >
                  {isKo ? "삭제" : "Remove"}
                </button>
              </div>
            </div>
          </div>
        )}
      </div>
    </div>,
    document.body,
  );
};
