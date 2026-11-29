/** What the egg is doing. Each mood is one still picture, moved with CSS (no frames to download). */
export type EggMood = 'calm' | 'wobble' | 'bounce' | 'peek' | 'droop' | 'happy' | 'crack1' | 'crack2' | 'crack3' | 'crack4';

const STILL: Record<EggMood, string> = {
  calm: 'egg-design',
  wobble: 'egg-design',
  bounce: 'egg-bounce-key',
  peek: 'egg-peek-key',
  droop: 'egg-droop-key',
  happy: 'egg-happy-bounce-key',
  crack1: 'egg-crack1-key',
  crack2: 'egg-crack2-key',
  crack3: 'egg-crack3-key',
  crack4: 'egg-crack4-key',
};

/** The shared egg every dragon starts as. The movement stops under reduced motion (the setting, or the device). */
export function Egg({ mood = 'wobble', size = '3.5rem' }: { mood?: EggMood; size?: string }) {
  return (
    <span class={`egg egg-${mood}`} data-mood={mood} style={{ width: size, height: size }} aria-hidden="true">
      <img src={`art/egg/${STILL[mood]}.webp`} alt="" draggable={false} decoding="async" />
    </span>
  );
}
