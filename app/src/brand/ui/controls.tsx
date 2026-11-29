import type { ComponentChildren } from 'preact';
import { useRef } from 'preact/hooks';
import { Icon } from '../Icon';

export interface ToggleProps {
  label: string;
  checked: boolean;
  onChange: (next: boolean) => void;
}

/** An on/off switch: a button with role=switch, so it works with a keyboard and a screen reader. */
export function Toggle({ label, checked, onChange }: ToggleProps) {
  return (
    <button type="button" role="switch" aria-checked={checked} class="toggle" onClick={() => onChange(!checked)}>
      <span class="toggle-label">{label}</span>
      <span class="toggle-track" aria-hidden="true">
        <span class="toggle-knob" />
      </span>
    </button>
  );
}

export interface SegmentedProps<T extends string> {
  label: string;
  value: T;
  options: readonly { value: T; label: string }[];
  onChange: (next: T) => void;
}

/** A row of choices, one selected. Arrow keys move the choice, like a radio group. */
export function Segmented<T extends string>({ label, value, options, onChange }: SegmentedProps<T>) {
  const group = useRef<HTMLDivElement>(null);
  const move = (index: number, step: number): void => {
    const next = options[(index + step + options.length) % options.length];
    if (!next) return;
    onChange(next.value);
    requestAnimationFrame(() => group.current?.querySelector<HTMLElement>('[aria-checked="true"]')?.focus());
  };
  return (
    <div class="segmented" role="radiogroup" aria-label={label} ref={group}>
      {options.map((o, i) => (
        <button
          type="button"
          role="radio"
          key={o.value}
          aria-checked={o.value === value}
          tabIndex={o.value === value ? 0 : -1}
          class="segment"
          onClick={() => onChange(o.value)}
          onKeyDown={(e) => {
            if (e.key === 'ArrowRight' || e.key === 'ArrowDown') {
              e.preventDefault();
              move(i, 1);
            } else if (e.key === 'ArrowLeft' || e.key === 'ArrowUp') {
              e.preventDefault();
              move(i, -1);
            }
          }}
        >
          {o.label}
        </button>
      ))}
    </div>
  );
}

export interface ListRowProps {
  label: string;
  detail?: string;
  icon?: string;
  onClick?: () => void;
  /** What a screen reader says for a button row, when that is more than the label (a count on it, say). */
  ariaLabel?: string;
  children?: ComponentChildren;
}

/** A row in a list. With onClick it is a button (with a chevron); without it is a plain row (children go on the right). */
export function ListRow({ label, detail, icon, onClick, ariaLabel, children }: ListRowProps) {
  const body = (
    <>
      {icon && <Icon name={icon} />}
      <span class="list-row-text">
        <span class="list-row-label">{label}</span>
        {detail && <small class="list-row-detail">{detail}</small>}
      </span>
      {children}
      {onClick && <Icon name="next" class="list-row-chevron" />}
    </>
  );
  return onClick ? (
    <button type="button" class="list-row" aria-label={ariaLabel} onClick={onClick}>
      {body}
    </button>
  ) : (
    <div class="list-row">{body}</div>
  );
}

export interface ProgressBarProps {
  label: string;
  value: number;
  max: number;
}

export function ProgressBar({ label, value, max }: ProgressBarProps) {
  const pct = max > 0 ? Math.max(0, Math.min(100, (value / max) * 100)) : 0;
  return (
    <div class="progress-track" role="progressbar" aria-label={label} aria-valuemin={0} aria-valuemax={max} aria-valuenow={value}>
      <div class="progress-fill" style={{ width: `${pct}%` }} />
    </div>
  );
}

export interface StatCardProps {
  label: string;
  children: ComponentChildren;
}

export function StatCard({ label, children }: StatCardProps) {
  return (
    <div class="stat">
      <span class="stat-label">{label}</span>
      <span class="stat-value">{children}</span>
    </div>
  );
}
