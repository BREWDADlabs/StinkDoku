import { Dragon } from '../../brand/Dragon';
import { VOICES } from '../../brand/voices';
import type { Voiced } from '../feedback';

/** A dragon talking: a small picture, the name and the line, floating over the bottom of the board. Never takes taps. */
export function SpeechBubble({ voice }: { voice: Voiced | null }) {
  if (!voice) return null;
  const v = VOICES[voice.slot];
  return (
    <div class="speech" key={voice.id} role="status" aria-live="polite" data-slot={voice.slot}>
      <Dragon slot={voice.slot} size="2.75rem" state={voice.clip ? `clip:${voice.clip}` : 'idle'} />
      <p>
        <strong>{v?.name}</strong> {voice.text}
      </p>
    </div>
  );
}
