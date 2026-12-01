import { useRegisterSW } from 'virtual:pwa-register/react';

/**
 * Registers the service worker and, when a new version has been downloaded,
 * offers a reload. Nothing reloads on its own, so an update never interrupts
 * a workout.
 */
export function UpdateBanner() {
  const {
    needRefresh: [needRefresh, setNeedRefresh],
    updateServiceWorker,
  } = useRegisterSW({
    onRegisteredSW(_swUrl, registration) {
      if (!registration) return;
      // iOS usually resumes the app instead of relaunching it, which skips the
      // browser's own update check, so also check when the app comes back.
      document.addEventListener('visibilitychange', () => {
        if (document.visibilityState === 'visible') {
          registration.update().catch(() => {
            // Offline or server unreachable: try again next time.
          });
        }
      });
    },
  });

  if (!needRefresh) return null;

  return (
    <div className="update-banner" role="status">
      <span className="update-banner-text">New version available</span>
      <button type="button" className="button-plain" onClick={() => setNeedRefresh(false)}>
        Later
      </button>
      <button
        type="button"
        className="button-primary"
        onClick={() => void updateServiceWorker(true)}
      >
        Reload
      </button>
    </div>
  );
}
