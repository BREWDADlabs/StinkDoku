import type { Clip } from '../../brand/animMath';
import { UNDER_OPACITY, layerStyle, stillBox } from './reviewMath';

export interface SpriteProps {
  base: string;
  clip: Clip;
  frame: number;
  /** Box size in CSS px; leave out to fill the width of the box around it. */
  size?: number;
  /** Onion skin: the previous frame, drawn faintly under the current one. */
  ghost?: number | null;
  /** The still pose (first idle frame), drawn faintly under the clip. */
  still?: { clip: Clip; frame: number } | null;
}

/** One frame of a clip, cut straight from its sprite sheet, with the optional faint layers under it. Decorative. */
export function Sprite({ base, clip, frame, size, ghost = null, still = null }: SpriteProps) {
  return (
    <span class="ar-sprite" style={size ? { width: `${size}px`, height: `${size}px` } : undefined} data-frame={frame} aria-hidden="true">
      {still && <span class="ar-layer" data-layer="still" style={{ ...layerStyle(base, still.clip, still.frame), ...stillBox(clip, still.clip), opacity: UNDER_OPACITY }} />}
      {ghost !== null && <span class="ar-layer" data-layer="onion" style={{ ...layerStyle(base, clip, ghost), opacity: UNDER_OPACITY }} />}
      <span class="ar-layer" data-layer="frame" style={layerStyle(base, clip, frame)} />
    </span>
  );
}
