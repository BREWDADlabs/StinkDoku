import { Icon } from '../../brand/Icon';
import { plural, t } from '../../brand/strings';

export interface ToolButtonProps {
  icon: string;
  label: string;
  onClick: () => void;
  disabled?: boolean;
  /** A small count on the button (hints left). */
  badge?: number;
  /** Mirror the icon (Redo uses the Undo arrow, flipped). */
  flip?: boolean;
  /** A fuller name for assistive tech (the Hint button says how many are left). */
  ariaLabel?: string;
}

function ToolButton({ icon, label, onClick, disabled, badge, flip, ariaLabel }: ToolButtonProps) {
  return (
    <button type="button" class="tool" disabled={disabled} onClick={onClick} aria-label={ariaLabel}>
      <Icon name={icon} class={flip ? 'flip' : undefined} />
      <span class="label">{label}</span>
      {badge !== undefined && (
        <span class="badge" aria-hidden="true">
          {badge}
        </span>
      )}
    </button>
  );
}

export interface ToolbarProps {
  canUndo: boolean;
  canRedo: boolean;
  hintsLeft: number;
  paused: boolean;
  over: boolean;
  /** Race and head-to-head cannot pause. */
  canPause: boolean;
  onUndo: () => void;
  onRedo: () => void;
  onHint: () => void;
  onPause: () => void;
  onRestart: () => void;
  /** A match has no tools. */
  locked?: boolean;
  /** The game is behind the Welcome back cover: the tools are there but do nothing. */
  inert?: boolean;
}

/** Undo, Redo, Hint (with the count left), Pause or Resume, and Restart. */
export function Toolbar(p: ToolbarProps) {
  const idle = p.paused || p.over;
  if (p.locked) return null;
  return (
    <div class="toolbar" role="toolbar" aria-label="Tools" inert={p.inert}>
      <ToolButton icon="undo" label={t('game.undo')} onClick={p.onUndo} disabled={idle || !p.canUndo} />
      <ToolButton icon="undo" flip label={t('game.redo')} onClick={p.onRedo} disabled={idle || !p.canRedo} />
      <ToolButton icon="hint" label={t('game.hint')} onClick={p.onHint} disabled={idle || p.hintsLeft === 0} badge={p.hintsLeft} ariaLabel={`${t('game.hint')}, ${p.hintsLeft === 0 ? t('hint.none') : plural(p.hintsLeft, 'hint.leftOne', 'hint.left')}`} />
      {p.canPause && (
        <ToolButton icon={p.paused ? 'play' : 'pause'} label={p.paused ? t('game.resume') : t('game.pause')} onClick={p.onPause} disabled={p.over} />
      )}
      <ToolButton icon="restart" label={t('game.restart')} onClick={p.onRestart} />
    </div>
  );
}
