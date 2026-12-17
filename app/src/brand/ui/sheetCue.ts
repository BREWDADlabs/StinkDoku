// Told when a sheet opens or closes, so the game can give it a sound. The kit itself stays silent.
type Cue = (what: 'open' | 'close') => void;
let cue: Cue | null = null;

export function setSheetCue(next: Cue | null): void {
  cue = next;
}

export const sheetCue: Cue = (what) => cue?.(what);
