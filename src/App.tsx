import { useEffect, useState, type ReactNode } from 'react';
import { AbsIcon, DumbbellIcon, GearIcon, ProgressIcon } from './components/Icons';
import { UpdateBanner } from './components/UpdateBanner';
import { Settings } from './screens/Settings';

const ROUTES = ['weights', 'abs', 'progress', 'settings'] as const;
type Route = (typeof ROUTES)[number];

// Stretches and Runs get their tabs when they're built (Phase 6).
const TABS = [
  { route: 'weights', label: 'Weights', Icon: DumbbellIcon },
  { route: 'abs', label: 'Abs', Icon: AbsIcon },
  { route: 'progress', label: 'Progress', Icon: ProgressIcon },
] as const;

/** Routes live in the URL hash (#/abs), which needs no server-side routing. */
function readRoute(): Route {
  const hash = window.location.hash.replace(/^#\/?/, '');
  return ROUTES.find((route) => route === hash) ?? 'weights';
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

export function App() {
  const route = useHashRoute();
  const activeTab = route === 'settings' ? 'progress' : route; // Settings lives under Progress

  return (
    <div className="app">
      <main className="screen">{renderScreen(route)}</main>
      <UpdateBanner />
      <nav className="tabbar" aria-label="Sections">
        {TABS.map(({ route: tab, label, Icon }) => (
          <a
            key={tab}
            className="tab"
            href={`#/${tab}`}
            aria-current={activeTab === tab ? 'page' : undefined}
          >
            <Icon />
            <span>{label}</span>
          </a>
        ))}
      </nav>
    </div>
  );
}

function renderScreen(route: Route): ReactNode {
  switch (route) {
    case 'weights':
      return (
        <Placeholder title="Weights" text="Your workouts will show up here." phase="Phase 2" />
      );
    case 'abs':
      return (
        <Placeholder title="Abs" text="Your abs workouts will show up here." phase="Phase 2" />
      );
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
