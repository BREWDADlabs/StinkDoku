import { t } from '../brand/strings';
import { Button } from '../brand/ui';
import { applyUpdate, updateReady } from '../platform/swRegister';

/** "Update ready" with a Reload button, shown when a new version has installed in the background. */
export function UpdateBar() {
  if (!updateReady.value) return null;
  return (
    <div class="update-bar" role="status">
      <span>{t('update.ready')}</span>
      <Button variant="primary" onClick={() => applyUpdate()}>
        {t('update.reload')}
      </Button>
    </div>
  );
}
