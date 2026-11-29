import { t, type StringKey } from '../../brand/strings';
import { Button, Sheet } from '../../brand/ui';

export interface ConfirmProps {
  open: boolean;
  /** String keys: `<prefix>.title`, `<prefix>.body`, `<prefix>.go` and the keep button. */
  prefix: 'reset' | 'delete';
  keepKey: StringKey;
  onConfirm: () => void;
  onClose: () => void;
}

/** A confirmation for a step that cannot be undone: the primary button does it, the other one backs out. */
export function ConfirmSheet({ open, prefix, keepKey, onConfirm, onClose }: ConfirmProps) {
  return (
    <Sheet open={open} title={t(`${prefix}.title` as StringKey)} onClose={onClose}>
      <p>{t(`${prefix}.body` as StringKey)}</p>
      <div class="btn-row">
        <Button variant="primary" onClick={onConfirm}>
          {t(`${prefix}.go` as StringKey)}
        </Button>
        <Button variant="secondary" onClick={onClose}>
          {t(keepKey)}
        </Button>
      </div>
    </Sheet>
  );
}

export interface PlatformSheetProps {
  open: boolean;
  title: string;
  text: string;
  onClose: () => void;
}

/** What Game Center or Play Games sign-in did. */
export function PlatformSheet({ open, title, text, onClose }: PlatformSheetProps) {
  return (
    <Sheet open={open} title={title} onClose={onClose}>
      <p>{text}</p>
      <Button variant="primary" full onClick={onClose}>
        {t('platform.great')}
      </Button>
    </Sheet>
  );
}
