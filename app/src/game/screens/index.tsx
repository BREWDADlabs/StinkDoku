// The screen registry: one real screen for every route.
import type { JSX } from 'preact';
import type { Screen } from '../store/types';
import { DailyScreen } from './Daily';
import { FamilyScreen } from './Family';
import { FriendsScreen } from './Friends';
import { FriendsClassicScreen } from './FriendsClassic';
import { liveOn } from '../live/liveSwitch';
import { H2hScreen } from './H2h';
import { HomeScreen } from './Home';
import { LevelsScreen } from './Levels';
import { PlayScreen } from './Play';
import { SchoolScreen } from './School';
import { SettingsScreen } from './Settings';
import { StatsScreen } from './Stats';
import { ScrapbookScreen } from './Scrapbook';

export const SCREENS: Record<Screen, () => JSX.Element> = {
  home: () => <HomeScreen />,
  play: () => <PlayScreen />,
  levels: () => <LevelsScreen />,
  daily: () => <DailyScreen />,
  friends: () => (liveOn() ? <FriendsScreen /> : <FriendsClassicScreen />),
  h2h: () => <H2hScreen />,
  settings: () => <SettingsScreen />,
  stats: () => <StatsScreen />,
  scrapbook: () => <ScrapbookScreen />,
  family: () => <FamilyScreen />,
  school: () => <SchoolScreen />,
};
