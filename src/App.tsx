import { useEffect, useState, type ReactNode } from 'react';
import { BackupBanner } from './backup/BackupBanner';
import { AbsIcon, DumbbellIcon, ProgressIcon, RunIcon, StretchIcon } from './components/Icons';
import { UpdateBanner } from './components/UpdateBanner';
import type { Id, WorkoutKind } from './db/types';
import { CompareScreen, PhotoScreen } from './progress/PhotoScreens';
import { ProgressScreen, type ProgressView } from './progress/ProgressScreen';
import { WeekScreen } from './progress/WeekScreens';
import { RunsScreen } from './runs/RunsScreen';
import { Settings } from './screens/Settings';
import { GuidedScreen } from './workouts/GuidedScreen';
import { ArchivedProgramScreen, ProgramsScreen } from './workouts/ProgramsScreen';
import { SessionScreen } from './workouts/SessionScreen';
import { WorkoutEditor } from './workouts/WorkoutEditor';
import { WorkoutsScreen } from './workouts/WorkoutsScreen';

type Route =
  | { screen: 'workouts'; kind: WorkoutKind }
  | { screen: 'programs'; kind: WorkoutKind }
  | { screen: 'program'; kind: WorkoutKind; id: Id }
  | { screen: 'workout'; kind: WorkoutKind; id: Id }
  | { screen: 'session'; kind: WorkoutKind; id: Id }
  | { screen: 'guided'; kind: 'stretches'; id: Id }
  | { screen: 'progress'; view: ProgressView }
  | { screen: 'photo'; id: Id }
  | { screen: 'week'; start: string }
  | { screen: 'compare'; id?: Id }
  | { screen: 'runs' }
  | { screen: 'settings' };

const TABS = [
  { tab: 'weights', label: 'Weights', Icon: DumbbellIcon },
  { tab: 'abs', label: 'Abs', Icon: AbsIcon },
  { tab: 'stretches', label: 'Stretches', Icon: StretchIcon },
  { tab: 'runs', label: 'Runs', Icon: RunIcon },
  { tab: 'progress', label: 'Progress', Icon: ProgressIcon },
] as const;
type Tab = (typeof TABS)[number]['tab'];

const KINDS: readonly WorkoutKind[] = ['weights', 'abs', 'stretches'];

/**
 * Routes live in the URL hash, which needs no server-side routing:
 * #/weights, #/weights/session/<id>, #/abs/workout/<id>, #/weights/programs,
 * #/stretches/guided/<sessionId>, #/progress/photo/<id>, #/progress/compare/<id?>,
 * #/progress/week/<YYYY-MM-DD>, #/progress/stats, #/runs, ...
 */
function readRoute(): Route {
  const [first, second, third] = window.location.hash.replace(/^#\/?/, '').split('/');
  if (first === 'progress') {
    if (second === 'photo' && third) return { screen: 'photo', id: decodeURIComponent(third) };
    if (second === 'week' && third && /^\d{4}-\d{2}-\d{2}$/.test(third)) return { screen: 'week', start: third };
    if (second === 'compare') return { screen: 'compare', id: third ? decodeURIComponent(third) : undefined };
    return { screen: 'progress', view: second === 'stats' ? 'stats' : 'weeks' };
  }
  if (first === 'settings') return { screen: 'settings' };
  if (first === 'runs') return { screen: 'runs' };
  const kind = KINDS.find((k) => k === first) ?? 'weights';
  if (second === 'programs') return { screen: 'programs', kind };
  if (kind === 'stretches' && second === 'guided' && third) {
    return { screen: 'guided', kind, id: decodeURIComponent(third) };
  }
  if (third && (second === 'program' || second === 'workout' || second === 'session')) {
    return { screen: second, kind, id: decodeURIComponent(third) };
  }
  return { screen: 'workouts', kind };
}

function useHashRoute(): Route {
  const [route, setRoute] = useState(readRoute);
  useEffect(() => {
    const onHashChange = () => {
      setRoute(readRoute());
      window.scrollTo(0, 0);
    };
    window.addEventListener('hashchange', onHashChange);
    return () => window.removeEventListener('hashchange', onHashChange);
  }, []);
  return route;
}

function tabOf(route: Route): Tab {
  if (route.screen === 'runs') return 'runs';
  if (!('kind' in route)) return 'progress'; // Settings lives under Progress
  return route.kind;
}

export function App() {
  const route = useHashRoute();
  const activeTab = tabOf(route);

  return (
    <div className="app">
      <main className="screen">{renderScreen(route)}</main>
      <div className="floating-banners">
        <UpdateBanner />
        {(route.screen === 'workouts' || route.screen === 'runs' || route.screen === 'progress') && <BackupBanner />}
      </div>
      <nav className="tabbar" aria-label="Sections">
        {TABS.map(({ tab, label, Icon }) => (
          <a key={tab} className="tab" href={`#/${tab}`} aria-current={activeTab === tab ? 'page' : undefined}>
            <Icon />
            <span>{label}</span>
          </a>
        ))}
      </nav>
    </div>
  );
}

function renderScreen(route: Route): ReactNode {
  switch (route.screen) {
    case 'workouts':
      return <WorkoutsScreen key={route.kind} kind={route.kind} />;
    case 'programs':
      return <ProgramsScreen kind={route.kind} />;
    case 'program':
      return <ArchivedProgramScreen kind={route.kind} programId={route.id} />;
    case 'workout':
      return <WorkoutEditor key={route.id} kind={route.kind} workoutId={route.id} />;
    case 'session':
      return <SessionScreen key={route.id} kind={route.kind} sessionId={route.id} />;
    case 'guided':
      return <GuidedScreen key={route.id} sessionId={route.id} />;
    case 'progress':
      return <ProgressScreen view={route.view} />;
    case 'photo':
      return <PhotoScreen key={route.id} photoId={route.id} />;
    case 'week':
      return <WeekScreen key={route.start} start={route.start} />;
    case 'compare':
      return <CompareScreen key={route.id ?? ''} firstId={route.id} />;
    case 'runs':
      return <RunsScreen />;
    case 'settings':
      return <Settings />;
  }
}
