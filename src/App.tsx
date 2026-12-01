import { useEffect, useState, type ReactNode } from 'react';
import { BackupBanner } from './backup/BackupBanner';
import { AbsIcon, DumbbellIcon, GearIcon, ProgressIcon } from './components/Icons';
import { UpdateBanner } from './components/UpdateBanner';
import type { Id, WorkoutKind } from './db/types';
import { Settings } from './screens/Settings';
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
  | { screen: 'progress' }
  | { screen: 'settings' };

// Stretches and Runs get their tabs when they're built (Phase 6).
const TABS = [
  { tab: 'weights', label: 'Weights', Icon: DumbbellIcon },
  { tab: 'abs', label: 'Abs', Icon: AbsIcon },
  { tab: 'progress', label: 'Progress', Icon: ProgressIcon },
] as const;
type Tab = (typeof TABS)[number]['tab'];

const KINDS: readonly WorkoutKind[] = ['weights', 'abs'];

/**
 * Routes live in the URL hash, which needs no server-side routing:
 * #/weights, #/weights/session/<id>, #/abs/workout/<id>, #/weights/programs, ...
 */
function readRoute(): Route {
  const [first, second, third] = window.location.hash.replace(/^#\/?/, '').split('/');
  if (first === 'progress') return { screen: 'progress' };
  if (first === 'settings') return { screen: 'settings' };
  const kind = KINDS.find((k) => k === first) ?? 'weights';
  if (second === 'programs') return { screen: 'programs', kind };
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
  if (route.screen === 'settings' || route.screen === 'progress') return 'progress'; // Settings lives under Progress
  return route.kind === 'abs' ? 'abs' : 'weights';
}

export function App() {
  const route = useHashRoute();
  const activeTab = tabOf(route);

  return (
    <div className="app">
      <main className="screen">{renderScreen(route)}</main>
      <div className="floating-banners">
        <UpdateBanner />
        {(route.screen === 'workouts' || route.screen === 'progress') && <BackupBanner />}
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
    case 'progress':
      return (
        <Placeholder
          title="Progress"
          text="Weekly view, body weight and photos will show up here."
          phase="Phases 4–5"
          action={
            <a className="icon-button" href="#/settings" aria-label="Settings">
              <GearIcon />
            </a>
          }
        />
      );
    case 'settings':
      return <Settings />;
  }
}

function Placeholder(props: { title: string; text: string; phase: string; action?: ReactNode }) {
  return (
    <>
      <header className="screen-header screen-header-end">{props.action}</header>
      <h1 className="screen-title">{props.title}</h1>
      <div className="empty-state">
        <p>{props.text}</p>
        <p className="empty-state-note">Coming in {props.phase}.</p>
      </div>
    </>
  );
}
