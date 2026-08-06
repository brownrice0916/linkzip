interface ConfirmInPageOptions {
  title?: string;
  confirmLabel?: string;
  cancelLabel?: string;
  destructive?: boolean;
}

export const confirmInPage = (
  message: string,
  options: ConfirmInPageOptions = {},
): Promise<boolean> => new Promise((resolve) => {
  const overlay = document.createElement('div');
  const dialog = document.createElement('div');
  const title = document.createElement('h2');
  const description = document.createElement('p');
  const actions = document.createElement('div');
  const cancelButton = document.createElement('button');
  const confirmButton = document.createElement('button');
  const previousFocus = document.activeElement instanceof HTMLElement ? document.activeElement : null;

  overlay.className = 'fixed inset-0 z-[1000] flex items-center justify-center bg-black/55 p-4 backdrop-blur-sm';
  dialog.className = 'w-full max-w-sm rounded-3xl border-2 border-black bg-white p-6 text-left shadow-[6px_6px_0_#171714]';
  dialog.setAttribute('role', 'alertdialog');
  dialog.setAttribute('aria-modal', 'true');
  title.className = 'text-lg font-black text-gray-950';
  title.textContent = options.title || '확인해 주세요';
  description.className = 'mt-3 whitespace-pre-line text-sm font-semibold leading-6 text-gray-600';
  description.textContent = message;
  actions.className = 'mt-6 flex justify-end gap-2';
  cancelButton.type = 'button';
  cancelButton.className = 'rounded-xl border border-gray-300 px-4 py-2.5 text-sm font-black text-gray-700 hover:bg-gray-100';
  cancelButton.textContent = options.cancelLabel || '취소';
  confirmButton.type = 'button';
  confirmButton.className = options.destructive === false
    ? 'rounded-xl bg-black px-4 py-2.5 text-sm font-black text-white hover:bg-gray-800'
    : 'rounded-xl bg-red-600 px-4 py-2.5 text-sm font-black text-white hover:bg-red-700';
  confirmButton.textContent = options.confirmLabel || '확인';

  const finish = (result: boolean) => {
    document.removeEventListener('keydown', handleKeyDown);
    overlay.remove();
    previousFocus?.focus();
    resolve(result);
  };
  const handleKeyDown = (event: KeyboardEvent) => {
    if (event.key === 'Escape') finish(false);
    if (event.key === 'Tab') {
      event.preventDefault();
      (document.activeElement === cancelButton ? confirmButton : cancelButton).focus();
    }
  };

  cancelButton.addEventListener('click', () => finish(false));
  confirmButton.addEventListener('click', () => finish(true));
  overlay.addEventListener('click', (event) => {
    if (event.target === overlay) finish(false);
  });
  document.addEventListener('keydown', handleKeyDown);

  actions.append(cancelButton, confirmButton);
  dialog.append(title, description, actions);
  overlay.append(dialog);
  document.body.append(overlay);
  cancelButton.focus();
});
