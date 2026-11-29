import { signal } from '@preact/signals';

/** The current toast text; '' hides it. Set it with showToast. */
export const toastMessage = signal('');
/** A small picture beside the text (a badge), or '' for none. */
export const toastPicture = signal('');
let timer: ReturnType<typeof setTimeout> | undefined;

/** Shows a short message for `ms` (default 2.4 s), with a small picture if one is given. A new toast replaces the old one. */
export function showToast(message: string, ms = 2400, picture = ''): void {
  clearTimeout(timer);
  toastMessage.value = message;
  toastPicture.value = picture;
  timer = setTimeout(() => {
    toastMessage.value = '';
  }, ms);
}

/** The toast area. It is always in the page as a polite live region, so a screen reader announces each message. */
export function Toast() {
  const text = toastMessage.value;
  return (
    <div class="toast-host" role="status" aria-live="polite" aria-atomic="true">
      {text && (
        <div class="toast">
          {toastPicture.value && <img class="toast-pic" src={toastPicture.value} alt="" width="32" height="32" draggable={false} onError={(e) => void (e.currentTarget.hidden = true)} />}
          {text}
        </div>
      )}
    </div>
  );
}
