import { Button, Sheet } from '../../brand/ui';
import type { TierEndCard } from '../../core/tiers';

/** After a milestone level: the end-of-tier card (or the milestone card), then the next level. */
export function TierCardSheet({ card, onContinue }: { card: TierEndCard; onContinue: () => void }) {
  return (
    <Sheet open title={card.title} onClose={onContinue}>
      <p>{card.text}</p>
      {card.nextText && <p class="note">{card.nextText}</p>}
      <Button variant="go" full onClick={onContinue}>
        {card.button}
      </Button>
    </Sheet>
  );
}
