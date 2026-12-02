import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import { App } from './App';
import { db } from './db/db';
import { installRestAlerts } from './lib/restAlerts';
import { requestPersistentStorage } from './lib/storage';
import { DatabaseError } from './screens/DatabaseError';
import { seedCoreTemplate } from './workouts/abs';
import './styles.css';

const root = createRoot(document.getElementById('root')!);

// Ask iOS to keep our data. Settings shows whether it was granted.
void requestPersistentStorage();
// "Rest over" push notifications while the app is in the background.
installRestAlerts();

// Open (or create) the database before showing anything. If that fails, show
// the error and stop: never delete or recreate the database to "recover".
db.open().then(
  () => {
    // Adds the Core abs workout once. Only adds templates; a failure is logged
    // and doesn't stop the app.
    seedCoreTemplate(db).catch((error: unknown) => console.error('Failed to add the Core workout', error));
    root.render(
      <StrictMode>
        <App />
      </StrictMode>,
    );
  },
  (error: unknown) => {
    console.error('Failed to open the database', error);
    root.render(
      <StrictMode>
        <DatabaseError error={error} />
      </StrictMode>,
    );
  },
);
