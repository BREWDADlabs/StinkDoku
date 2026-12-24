// Every player-facing string, keyed (English). The tables for single screens are in the en*.ts files beside this
// one and are spread in below. Placeholders look like {name}. Wording rules (strings.test.ts checks them): "level",
// "daily" and "race"; the word "den" only in story copy (keys starting story.); never "kids" or "family-friendly";
// no mention of the number puzzle that is not part of the game. Keep the voice: "Out of puff",
// "That dragon says: nope!".
import { enFriends } from './enFriends';
import { enH2h } from './enH2h';
import { enLessons } from './enLessons';
import { enLive } from './enLive';
import { enRace } from './enRace';
import { enAccount } from './enAccount';
import { enSettings } from './enSettings';
import { enTester } from './enTester';

export const en = {
  // app
  'app.name': 'StinkDoku',

  // hints: one sentence per technique
  'hint.single': 'Only one square is left for this one.',
  'hint.line': 'This color only fits in this row, so the rest of the row is out.',
  'hint.reach': 'A dragon here would leave another color with nowhere to go.',
  'hint.set': 'These colors need exactly these rows, so nothing else fits in them.',
  'hint.chain': 'Imagine a dragon here. Soon a row, column or color has nowhere to go, so this square is out.',
  'hint.chain.0': 'A dragon here would leave {line} with no place left. So this square is out.',
  'hint.chain.1': 'A dragon here would force a dragon at 1. Then {line} has no place left, so this square is out.',
  'hint.chain.2': 'A dragon here would force dragons at 1 and 2. Then {line} has no place left, so this square is out.',
  'hint.chain.many': 'A dragon here would force dragons at 1 to {n}{more}. Then {line} has no place left, so this square is out.',
  'hint.chain.more': ' first',
  'hint.single.row': 'This row has one open square left.',
  'hint.single.col': 'This column has one open square left.',
  'hint.single.area': 'This color has one open square left.',
  'hint.line.row.colors': 'This color only fits in this row, so the rest of the row is out.',
  'hint.line.col.colors': 'This color only fits in this column, so the rest of the column is out.',
  'hint.line.row.lines': 'This row’s open squares are all one color, so that color’s dragon goes in this row. The rest of the color is out.',
  'hint.line.col.lines': 'This column’s open squares are all one color, so that color’s dragon goes in this column. The rest of the color is out.',
  'hint.set.row.colors': 'These {n} colors only fit in these {n} rows. They fill those rows, so nothing else fits in them.',
  'hint.set.col.colors': 'These {n} colors only fit in these {n} columns. They fill those columns, so nothing else fits in them.',
  'hint.set.row.lines': 'These {n} rows only have open squares in these {n} colors. They use up those colors, so the rest of each color is out.',
  'hint.set.col.lines': 'These {n} columns only have open squares in these {n} colors. They use up those colors, so the rest of each color is out.',
  'hint.reach.why': 'A dragon here would leave {line} with no place left. So this square is out.',
  'hint.chain.quiet.0': 'Imagine a dragon here and play on with the easy moves. Soon {line} runs out of places, so this square is out.',
  'hint.chain.quiet.1': 'A dragon here leads to a dragon at 1. Play on and {line} runs out of places, so this square is out.',
  'hint.chain.quiet.2': 'A dragon here leads to dragons at 1 and 2. Play on and {line} runs out of places, so this square is out.',
  'hint.chain.quiet.many': 'A dragon here leads to dragons at 1 to {n}{more}. Play on and {line} runs out of places, so this square is out.',
  'hint.fixMark': 'This scratch is hiding a good spot. Clear it.',
  'hint.fallback': 'No dragon can go here.',
  'hint.markIt': 'Mark it for me',
  'hint.gotIt': 'Got it',
  'hint.left': '{n} hints left',
  'hint.leftOne': '1 hint left',
  'hint.none': 'No hints left',

  ...enLessons,
  ...enSettings,
  ...enAccount,
  ...enFriends,
  ...enRace,
  ...enH2h,
  ...enLive,
  ...enTester,

  // tips
  'tip.doubleTap': 'Tip: double-tap a square to place a dragon.',

  // messages after an action (shown in a toast or under a form)
  'msg.friend': 'Friend',
  'msg.youAre': 'You are {name}.',
  'msg.nameFetchFail': 'Could not fetch a name right now.',
  'msg.linkCodeLength': 'Link codes are 8 letters and numbers.',
  'msg.linked': 'Linked! You are now {name}.',
  'msg.unlinked': 'Device unlinked.',
  'msg.resetEverywhere': 'Progress reset on every device.',
  'msg.resetHere': 'Progress reset. Your settings are kept.',
  'msg.dataDeleted': 'Your data was deleted.',
  'msg.deviceFull': 'Your device is full, so dragons cannot save your progress right now. Free up some space, then keep playing.',
  'msg.gcUnconfirmed': 'Game Center could not confirm who you are. Try again in a moment.',
  'msg.platformNotSetUp': 'Platform sign-in is not set up yet.',
  'msg.needInternet': 'Dragons need internet for that.',
  'msg.nameUpdated': 'Name updated to {name}!',
  'msg.nameKept': 'That name was not allowed. Keeping yours.',
  'msg.friendCodeLength': 'Friend codes are 6 letters and numbers.',
  'msg.friendAdded': '{name} added!',
  'msg.friendRequested': 'Request sent',
  'msg.requestDeclined': 'Request declined.',
  'msg.requestGone': 'That request is gone.',
  'msg.friendRemoved': '{name} removed.',
  'msg.newFriendCode': 'New friend code: {code}',
  'msg.challengeSent': 'Challenge sent to {name}!',
  'msg.raceNeedInternet': 'Dragons need internet for the race.',
  'msg.raceTooFast': 'That time couldn’t be counted.',
  'msg.raceAlready': 'You already raced today!',
  'msg.raceGo': 'Go! The race clock is running.',

  // game
  'game.puff': 'PUFF POWER',
  'game.time': 'TIME',
  'game.skipTutorial': 'Skip the tutorial',
  'game.practiceLabel': 'Practice',
  'game.raceLabel': 'Daily Race',
  'game.h2hLabel': 'Head to head',
  'game.paused': 'Paused. Tap to resume.',
  'game.cancel': 'Cancel',
  'game.restartTitle': 'Start over?',
  'game.restartBody': 'Clears the board. Your puffs, hints and time stay.',
  'game.restartBodyRace': 'Clears the board. Your mistakes, hints and race time still count.',
  'game.hint': 'Hint',
  'game.undo': 'Undo',
  'game.redo': 'Redo',
  'game.pause': 'Pause',
  'game.resume': 'Resume',
  'game.restart': 'Restart',
  'game.nextLevel': 'Next level',
  'game.share': 'Share',
  'game.wrong.touch': 'Too close to a dragon!',
  'game.wrong.row': 'This row already has its dragon.',
  'game.wrong.col': 'This column already has its dragon.',
  'game.wrong.color': 'This color already has its dragon.',
  'game.wrong.nudge': 'Not here. A hint can show where to look.',
  'game.wrong.tutorial': 'No puff lost while you learn. Try the outlined square!',

  // win and lose sheets
  'win.time': 'You finished in {time}.',
  'win.par': 'Par is {par}.',
  'win.underPar': 'You beat par!',
  'win.overPar': 'Beat it next time!',
  'win.flames': 'Flames',
  'win.timeLabel': 'Time',
  'win.cozy': 'The dragons are cozy.',
  'win.missHints': 'For 3 flames: use no hints.',
  'win.missPuffs': 'For 3 flames: lose no puffs.',
  'win.missBoth': 'For 3 flames: use no hints and lose no puffs.',
  'win.missRelaxed': 'Relaxed play earns one flame at most.',
  'lose.title': 'Out of puff',
  'lose.body': 'Those dragons were too picky. Try again?',
  'lose.secondWind': 'Keep going with 1 puff (worth 1 flame)',
  'lose.tryAgain': 'Try again',
  'lose.skip': 'Skip this level',
  'lose.skipped': 'Skipped. You can find {name} under All levels.',
  'lose.skipNote': 'Move on. You can come back to it from All levels.',

  'win.bestTime': 'Best time',
  'win.newBest': 'New best time!',
  'win.parLine': 'Par is {par}',
  'win.shareText': 'StinkDoku {name} {flames} {time}',
  'win.levels': 'See all levels',
  'win.done': 'Done',
  'reveal.skip': 'Skip',
  'reveal.replay': 'Replay',
  'reveal.continue': 'Continue',
  'reveal.shown': 'Picture revealed: {alt}',

  // home
  'home.play': 'Play {name}',
  'home.resume': 'Resume {name}',
  'home.practiceResume': 'Resume practice',
  'home.skipTutorial': 'Skip the tutorial',
  'home.dailyTitle': 'Daily',
  'home.streak': '{n}-day streak',
  'home.streakOne': '1-day streak',
  'home.noStreak': 'Start a streak today',
  'home.dailyDone': 'Done today. Nice!',
  'home.nextIn': 'Next daily in {time}',
  'home.dailyPlay': 'Play today’s daily',
  'home.friend': 'Play a friend',
  'home.scrapbook': 'Scrapbook',
  'home.family': 'Dragons',
  'home.stats': 'Stats',
  'home.settings': 'Settings',

  // map and tiers
  'map.title': 'Levels',
  'map.flamesNote': 'Flames: 3 for a win with no hints and no puffs lost, 2 for at most one of each, 1 for any other win.',
  'map.tileDone': '{name}, {flames}',
  'map.tileNext': '{name}, play next',
  'map.tileOpen': '{name}',
  'map.tutorialDone': '{done} of {count} done',
  'map.tutorialNote': 'Ten short levels that teach the rules. Skip them whenever you like.',
  'map.skippedTutorial': 'Tutorial skipped. You can still play it from All levels.',
  'nav.back': 'Back',

  // daily and race
  'daily.practice': 'Daily practice',
  'daily.reminderOn': 'Daily reminder on. One nudge a day.',
  'daily.reminderOff': 'Daily reminder off.',

  // identity, link and friends
  'link.copied': 'Code copied!',
  'link.noLongerLinked': 'This device is no longer linked. Your progress here is kept.',
  'friends.newCode': 'New friend code: {code}',

  // head-to-head
  'h2h.roomCode': 'Enter the 6-letter room code.',
  'h2h.rematch': 'Rematch requested. Waiting for the other dragon.',

  // game center and platform sign-in
  'platform.signedIn': 'Signed in!',

  // tester menu
  'tester.unlocked': 'Tester options unlocked',
  'tester.badPassword': 'Not the password',
  'tester.levelRange': 'Enter a level from 1 to 9999',
  'tester.testPlay': 'Test play: {name} is not saved',
  'tester.saved': 'Saved. Reloading…',

  // settings
  'settings.title': 'Settings',
  'settings.sound': 'Game sounds',
  'settings.soundVolume': 'Game sounds volume',
  'settings.music': 'Music',
  'settings.musicVolume': 'Music volume',
  'settings.haptics': 'Haptics',
  'settings.shade': 'Shade blocked squares',
  'settings.patterns': 'Color-blind patterns',
  'settings.theme': 'Theme',
  'settings.play': 'Play',
  'settings.leftHanded': 'Left-handed layout',
  'settings.textSize': 'Text size',
  'settings.motion': 'Motion',
  'settings.relaxed': 'Relaxed play',
  'settings.reminder': 'Daily reminder',

  // screen titles and the error screen
  'screen.stats': 'Stats',
  'screen.scrapbook': 'Scrapbook',
  'screen.family': 'Meet the dragons',
  'error.title': 'That did not go to plan',
  'error.body': 'Something broke on this screen. Your progress is saved. Reload to carry on.',
  'error.reload': 'Reload',

  // offline
  'offline.body': 'Solo play works without a connection. Online play needs one.',
  'update.ready': 'Update ready',
  'update.reload': 'Reload',
} as const;

export type StringKey = keyof typeof en;
