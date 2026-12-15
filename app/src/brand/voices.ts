// What each dragon says. Every dragon has a friendly, old-fashioned name, and everyone is "they".
// A line is spoken in a bubble when a dragon is wrong, when a hint points at their area, when that hint is marked, and when the board is won.
export interface Voice {
  name: string;
  win: string;
  mistake: string;
  hint: string;
  /** Said, nodding, when the player taps Mark it for me on this dragon's hint. */
  marked: string;
}

/** One voice per palette slot, 0-based, in palette order (dragons 01 to 09; the eighth, on the mint area, is the pocket dragon). */
export const VOICES: readonly Voice[] = [
  { name: 'Edwin', win: 'We did that together. Well done, everyone.', mistake: 'Okay, new plan.', hint: 'Good idea. I’ll take some help.', marked: 'There. That helps.' },
  { name: 'Winifred', win: 'Ahh. That was nice.', mistake: 'That’s okay. I’ll try again in a minute.', hint: 'A little nudge, please. No rush.', marked: 'Thank you. That’s clearer.' },
  { name: 'Theodore', win: 'Wait, how did that work?', mistake: 'Hm, why did that happen?', hint: 'Ooh, a clue. What does it mean?', marked: 'Oh! I think I see it.' },
  { name: 'Gus', win: 'Again!', mistake: 'I can do it faster. No, better.', hint: 'A hint? Okay, then I’ll beat my best.', marked: 'Got it. Now watch me.' },
  { name: 'Stanley', win: 'Victory dance, everybody!', mistake: 'Oops. Okay, really, oops.', hint: 'A hint! I was just about to say that.', marked: 'There! I helped, right?' },
  { name: 'Beatrice', win: 'You did it! Everyone gets a snack.', mistake: 'Oh, I should have double-checked. It’s fine.', hint: 'Let me help with that one.', marked: 'All set. There you go.' },
  { name: 'Walter', win: 'Phew. That was right.', mistake: 'Okay. Good to know.', hint: 'Good, let’s check that together.', marked: 'Good. That checks out.' },
  { name: 'Loretta', win: 'And for the grand finale!', mistake: 'Gasp! Ha. Again, again!', hint: 'A hint! Drumroll, please.', marked: 'And... ta-da!' },
  { name: 'Silas', win: 'Not bad. I did that.', mistake: 'I’ll fix it myself.', hint: 'Fine. One hint.', marked: 'Fine. Done.' },
];
