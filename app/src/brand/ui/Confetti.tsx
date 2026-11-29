import { hashString, rng } from '../../core/rng';

/** The nine area colors and --region-9, a tenth color that no board area uses (tokens.css). */
const CONFETTI_COLORS = 10;

/** Falling colored pieces for a celebration. Decorative; hidden when motion is reduced (see ui.css). */
export function Confetti({ count = 36, seed = 'confetti' }: { count?: number; seed?: string }) {
  const random = rng(hashString(seed));
  const pieces = Array.from({ length: count }, (_, i) => ({
    left: Math.round(random() * 100),
    delay: Math.round(random() * 600),
    duration: 1400 + Math.round(random() * 1200),
    turn: Math.round(random() * 720),
    color: `var(--region-${i % CONFETTI_COLORS})`,
  }));
  return (
    <div class="confetti" aria-hidden="true">
      {pieces.map((p, i) => (
        <span
          key={i}
          class="confetti-piece"
          style={{
            left: `${p.left}%`,
            background: p.color,
            animationDelay: `${p.delay}ms`,
            animationDuration: `${p.duration}ms`,
            '--turn': `${p.turn}deg`,
          }}
        />
      ))}
    </div>
  );
}
