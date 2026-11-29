import { Component, type ComponentChildren } from 'preact';
import { t } from '../brand/strings';
import { Button } from '../brand/ui';
import { recordError } from './errors';

interface State {
  failed: boolean;
}

/** Catches a screen that throws and shows a "Reload" screen. Errors are kept in memory only (never reported). */
export class ErrorBoundary extends Component<{ children: ComponentChildren; onReload?: () => void }, State> {
  state: State = { failed: false };

  componentDidCatch(error: unknown): void {
    recordError(error, 'screen');
    this.setState({ failed: true });
  }

  render() {
    if (!this.state.failed) return this.props.children;
    return (
      <main class="error-screen">
        <div role="alert">
          <h1>{t('error.title')}</h1>
          <p>{t('error.body')}</p>
        </div>
        <Button variant="primary" onClick={() => (this.props.onReload ?? ((): void => location.reload()))()}>
          {t('error.reload')}
        </Button>
      </main>
    );
  }
}
