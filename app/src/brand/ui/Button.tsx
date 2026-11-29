import type { ComponentChildren } from 'preact';
import { Icon } from '../Icon';

export interface ButtonProps {
  variant?: 'primary' | 'go' | 'secondary' | 'text';
  full?: boolean;
  disabled?: boolean;
  onClick?: () => void;
  children: ComponentChildren;
  type?: 'button' | 'submit';
  /** A fuller name for assistive tech when the visible text alone is not enough ("Start" on a list of lessons). */
  'aria-label'?: string;
  /** For a button in a row of choices: whether it is the chosen one. */
  'aria-pressed'?: boolean;
}

/** A text button. Variants: primary (yellow), go (green), secondary, text (a quiet link). */
export function Button({ variant = 'secondary', full = false, disabled, onClick, children, type = 'button', ...rest }: ButtonProps) {
  const cls = ['btn', `btn-${variant}`, full ? 'btn-full' : ''].filter(Boolean).join(' ');
  return (
    <button type={type} class={cls} disabled={disabled} onClick={onClick} aria-label={rest['aria-label']} aria-pressed={rest['aria-pressed']}>
      {children}
    </button>
  );
}

export interface IconButtonProps {
  icon: string;
  /** The accessible name. Required: the icon itself is hidden from assistive tech. */
  label: string;
  onClick?: () => void;
  disabled?: boolean;
  /** For toggle buttons: whether it is on. */
  pressed?: boolean;
}

/** An icon-only button, at least 44 x 44 px. */
export function IconButton({ icon, label, onClick, disabled, pressed }: IconButtonProps) {
  return (
    <button type="button" class="icon-btn" aria-label={label} aria-pressed={pressed} disabled={disabled} onClick={onClick}>
      <Icon name={icon} />
    </button>
  );
}
