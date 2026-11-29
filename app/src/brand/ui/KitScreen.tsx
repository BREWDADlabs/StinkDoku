import { useState } from 'preact/hooks';
import { Dragon } from '../Dragon';
import { Button, Confetti, Flames, IconButton, ListRow, ProgressBar, Puffs, Segmented, Sheet, StatCard, Toast, Toggle, showToast } from './index';

type Theme = 'light' | 'dark';

function ButtonsSection() {
  return (
    <>
      <h2>Buttons</h2>
      <div class="kit-row">
        <Button variant="primary">Primary</Button>
        <Button variant="go">Go</Button>
        <Button>Secondary</Button>
        <Button variant="text">Text</Button>
        <Button disabled>Disabled</Button>
        <IconButton icon="hint" label="Hint" />
        <IconButton icon="pause" label="Pause" pressed />
      </div>
    </>
  );
}

function MetersSection() {
  return (
    <>
      <h2>Meters</h2>
      <div class="kit-row">
        <Flames count={2} />
        <Puffs left={2} />
        <StatCard label="TIME">1:32</StatCard>
        <Dragon slot={2} size={64} />
      </div>
    </>
  );
}

function ControlsSection() {
  const [on, setOn] = useState(true);
  const [tool, setTool] = useState<'tap' | 'switch'>('tap');
  return (
    <>
      <h2>Controls</h2>
      <Toggle label="Game sounds" checked={on} onChange={setOn} />
      <Segmented
        label="Dragon tool"
        value={tool}
        options={[{ value: 'tap', label: 'Tap' }, { value: 'switch', label: 'Switch' }]}
        onChange={setTool}
      />
      <ListRow label="Stats" detail="Games, times and flames" icon="stats" onClick={() => showToast('Stats')} />
      <ListRow label="Version" detail="Not a button" />
      <ProgressBar label="Dragons placed" value={3} max={6} />
    </>
  );
}

function OverlaysSection() {
  const [sheet, setSheet] = useState(false);
  const [party, setParty] = useState(false);
  return (
    <>
      <h2>Overlays</h2>
      <div class="kit-row">
        <Button onClick={() => setSheet(true)}>Open sheet</Button>
        <Button onClick={() => showToast('That dragon says: nope!')}>Show toast</Button>
        <Button onClick={() => setParty(!party)}>Confetti</Button>
      </div>
      {party && <Confetti />}
      <Sheet open={sheet} title="A sheet" onClose={() => setSheet(false)}>
        <p>Focus moves in, the page behind is inert, Esc closes.</p>
        <Button variant="primary" full onClick={() => setSheet(false)}>
          Got it
        </Button>
      </Sheet>
    </>
  );
}

/** Dev-only screen (#/kit in the dev server) that shows every UI kit piece, in light or dark. */
export function KitScreen() {
  const [theme, setTheme] = useState<Theme>('light');
  const pick = (next: Theme): void => {
    setTheme(next);
    document.documentElement.classList.toggle('dark', next === 'dark');
  };
  return (
    <main class="kit">
      <h1>UI kit</h1>
      <Segmented
        label="Theme"
        value={theme}
        options={[{ value: 'light', label: 'Light' }, { value: 'dark', label: 'Dark' }]}
        onChange={pick}
      />
      <ButtonsSection />
      <ControlsSection />
      <MetersSection />
      <OverlaysSection />
      <Toast />
    </main>
  );
}
