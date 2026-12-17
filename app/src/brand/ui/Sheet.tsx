import type { ComponentChildren } from 'preact';
import { useEffect, useId, useRef } from 'preact/hooks';
import { pushBack } from './back';
import { focusables, inertOutside, trapTab } from './focus';
import { sheetCue } from './sheetCue';

export interface SheetProps {
  open: boolean;
  title: string;
  onClose: () => void;
  children: ComponentChildren;
}

/**
 * A bottom sheet on phones and a centered dialog on larger screens. When it opens, focus moves in and
 * the page behind becomes inert; Esc, a tap on the backdrop and Android back close it; Tab stays inside;
 * on close, focus returns to what opened it.
 */
export function Sheet({ open, title, onClose, children }: SheetProps) {
  const titleId = useId();
  const backdrop = useRef<HTMLDivElement>(null);
  const panel = useRef<HTMLDivElement>(null);
  const close = useRef(onClose);
  close.current = onClose;

  useEffect(() => {
    if (!open || !backdrop.current || !panel.current) return undefined;
    const opener = document.activeElement as HTMLElement | null;
    const undoInert = inertOutside(backdrop.current);
    const undoBack = pushBack(() => close.current());
    // Without scrolling: a tall sheet on a short screen must still open at its title.
    (focusables(panel.current)[0] ?? panel.current).focus({ preventScroll: true });
    sheetCue('open');
    return () => {
      sheetCue('close');
      undoInert();
      undoBack();
      opener?.focus?.();
    };
  }, [open]);

  if (!open) return null;
  const onKeyDown = (e: KeyboardEvent): void => {
    if (e.key === 'Escape') {
      e.stopPropagation();
      onClose();
    } else if (panel.current) trapTab(panel.current, e);
  };
  return (
    <div class="sheet-backdrop" ref={backdrop} onClick={(e) => e.target === backdrop.current && onClose()}>
      <div class="sheet" role="dialog" aria-modal="true" aria-labelledby={titleId} tabIndex={-1} ref={panel} onKeyDown={onKeyDown}>
        <h2 id={titleId} class="sheet-title">
          {title}
        </h2>
        {children}
      </div>
    </div>
  );
}
