import { useMemo } from 'preact/hooks';
import { Dragon } from './Dragon';
import { sharedAnimator } from './anim';
import { REGION_SLOTS } from './artSlots';
import { VOICES } from './voices';

export interface PerformerProps {
  /** The library move to play (sad, dance, wave, bow, ...). */
  clip: string;
  /** Show this kind of line from the dragon's voice beside it; leave out for the dragon alone. */
  line?: 'win' | 'mistake' | 'hint';
  size?: string;
}

/** A dragon that makes one move, chosen from the dragons that have it today (any dragon if none loaded yet: it idles). */
export function Performer({ clip, line, size = '4rem' }: PerformerProps) {
  const slot = useMemo(() => {
    const have = sharedAnimator().slotsWith(clip);
    const pool = have.length ? have : Array.from({ length: REGION_SLOTS }, (_, i) => i);
    return pool[Math.floor(Math.random() * pool.length)] as number;
  }, [clip]);
  const v = VOICES[slot];
  return (
    <div class="performer" data-slot={slot}>
      <Dragon slot={slot} size={size} state={`clip:${clip}`} />
      {line && v && (
        <p>
          <strong>{v.name}</strong> {v[line]}
        </p>
      )}
    </div>
  );
}
