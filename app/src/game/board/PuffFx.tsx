import { useEffect, useRef, useState } from 'preact/hooks';
import { sharedAnimator, type Animator } from '../../brand/anim';

/**
 * The stink puff over a square after a wrong dragon: a small hop and a cloud from under the tail, drawn from the
 * dragon sheet of that area's color. It fades in as it starts and out after its last frame. It draws nothing when
 * motion is reduced or the sheet is not loaded.
 */
export function PuffFx({ slot, animator }: { slot: number; animator?: Animator }) {
  const anim = animator ?? sharedAnimator();
  const [, setTick] = useState(0);
  const start = useRef(performance.now());
  useEffect(() => {
    void anim.want(slot, 'stink-puff');
    void anim.want(slot, 'stink-puff-cloud');
    return anim.subscribe(() => setTick((n) => n + 1));
  }, [anim, slot]);
  const view = anim.view(slot, 'puff', start.current, 0);
  if (!view || view.clip !== 'stink-puff') return null;
  const layer = (l: { src: string; size: string; pos: string; origin?: string }, cloud: boolean) => (
    <span
      class={cloud ? 'anim cloud' : 'anim'}
      style={{ backgroundImage: `url("${l.src}")`, backgroundSize: l.size, backgroundPosition: l.pos, transformOrigin: l.origin }}
    />
  );
  return (
    <span class="puff-fx" aria-hidden="true" style={{ opacity: view.mix }}>
      {layer(view.body, false)}
      {view.cloud && layer(view.cloud, true)}
    </span>
  );
}
