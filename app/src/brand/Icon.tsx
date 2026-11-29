import { h } from 'preact';
import { ICONS } from './icons';

export interface IconProps {
  name: string;
  /** Sized by the surrounding text (1.25em) instead of the icon-glyph token. */
  inline?: boolean;
  class?: string;
}

/** A line icon. Decorative: it is hidden from assistive tech, so put the label on the button around it. */
export function Icon({ name, inline = false, class: extra }: IconProps) {
  if (name === 'dragon') {
    return <img class={['ii', extra].filter(Boolean).join(' ')} src="art/mascot-head.webp" alt="" draggable={false} />;
  }
  const shapes = ICONS[name] ?? [];
  const cls = ['i', inline ? 'ii' : '', extra ?? ''].filter(Boolean).join(' ');
  return (
    <svg class={cls} viewBox="0 0 24 24" aria-hidden="true">
      {shapes.map((s, i) => h(s.tag, { ...s.attrs, key: i }))}
    </svg>
  );
}
