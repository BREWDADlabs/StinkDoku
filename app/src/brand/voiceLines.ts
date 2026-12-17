// More lines for each dragon, so a moment does not sound the same every time. The first line of each is in voices.ts.
import { VOICES } from './voices';

export type LineKind = 'win' | 'mistake' | 'hint' | 'marked' | 'yawn';

/** Two more lines per moment, in the order of VOICES. A mistake line is a whole sentence: the reason may follow it. */
export const MORE_LINES: readonly Record<LineKind, readonly [string, string]>[] = [
  { // Edwin, who ends up in charge
    win: ['Good work, all of us.', 'There. Everybody has a spot.'],
    mistake: ['All right, let’s regroup.', 'My call, my fix.'],
    hint: ['I could use a second opinion.', 'Go on, show me.'],
    marked: ['Much better. Thank you.', 'Right, carry on.'],
    yawn: ['I’ll keep watch while you think.', 'Someone has to stay up. I suppose it’s me.'],
  },
  { // Winifred, the slow starter
    win: ['We got there, one square at a time.', 'Oh, that was worth waking up for.'],
    mistake: ['No harm done. Slowly now.', 'I wasn’t quite ready.'],
    hint: ['Yes, please. A small one.', 'That would help me get going.'],
    marked: ['Now I can see my way.', 'Lovely. In my own time.'],
    yawn: ['I like a long think too.', 'No need to rush on my account.'],
  },
  { // Theodore, who asks questions
    win: ['Can we find out why that worked?', 'Is there another one like it?'],
    mistake: ['Interesting. What did we miss?', 'So that square says no. But why?'],
    hint: ['What happens if we try it?', 'Ooh, which way does it point?'],
    marked: ['So that’s how it fits!', 'And what comes next?'],
    yawn: ['Do you think squares ever get tired?', 'I had a question. It dozed off.'],
  },
  { // Gus, who wants to get better
    win: ['A little better than last time!', 'I’m getting good at this.'],
    mistake: ['Hold on. I rushed that.', 'Practice round. That one doesn’t count.'],
    hint: ['Show me once, then I’ve got it.', 'Fine, but watch me learn it.'],
    marked: ['Okay, I’ll remember that one.', 'Next time I’ll spot it first.'],
    yawn: ['I’m practicing patience. How am I doing?', 'Still here. Still ready.'],
  },
  { // Stanley, the joker
    win: ['Take a bow. I’ll take two.', 'I meant to do all of that.'],
    mistake: ['That was a joke. Mostly.', 'Well, that stank.'],
    hint: ['Psst. Don’t tell I needed this.', 'A clue! Is that cheating? Kidding.'],
    marked: ['Team effort. Mostly the team.', 'Nailed it, with help. Lots of help.'],
    yawn: ['Wake me when it gets funny.', 'My eyes are just resting. Loudly.'],
  },
  { // Beatrice, the caretaker
    win: ['Look at you all, tucked in and happy.', 'Well done. Now have a little rest.'],
    mistake: ['Never mind, dear. Try another.', 'It happens to all of us.'],
    hint: ['Here, let’s look together.', 'Nobody has to do it alone.'],
    marked: ['Tidied up for you.', 'There, all sorted.'],
    yawn: ['Have you had a sip of water?', 'Think as long as you like. I’ve packed a blanket.'],
  },
  { // Walter, the careful checker
    win: ['I checked it twice. It’s right.', 'Every row, every column. Yes.'],
    mistake: ['Noted. We check again.', 'Now we know one place it isn’t.'],
    hint: ['Yes, a second look is wise.', 'Let’s be sure before we move.'],
    marked: ['Checked and marked.', 'That one holds up.'],
    yawn: ['I’m counting the squares while you think.', 'A careful think is a good think.'],
  },
  { // Loretta, the show-off
    win: ['Applause, please!', 'And the crowd goes wild!'],
    mistake: ['That was only the rehearsal!', 'Places, everyone. From the top.'],
    hint: ['Cue the spotlight!', 'A plot twist!'],
    marked: ['Ta-da! You’re welcome.', 'Flawless. As rehearsed.'],
    yawn: ['The audience is waiting.', 'Such suspense!'],
  },
  { // Silas, who does it alone
    win: ['Fine. We did that.', 'Not bad. You helped. A bit.'],
    mistake: ['Don’t look. I’ll redo it.', 'That was on purpose. No it wasn’t.'],
    hint: ['I didn’t ask. Fine, what is it?', 'Just this once.'],
    marked: ['I could have done that. Thanks.', 'Good. Don’t mention it.'],
    yawn: ['I’m not waiting for you. I just happen to be here.', 'Take as long as you want. I don’t mind. Much.'],
  },
];

/** The line for the nth time (from 0) a dragon speaks at this moment: the three in turn, so never the same twice running. */
export function lineFor(slot: number, kind: LineKind, nth: number): string {
  const all = [VOICES[slot]?.[kind] ?? '', ...(MORE_LINES[slot]?.[kind] ?? [])];
  return all[Math.max(0, nth) % all.length] ?? '';
}
