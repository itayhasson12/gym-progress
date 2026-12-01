import { useState } from 'react';
import { act } from '../components/ui';
import { db } from '../db/db';
import { backupShrinkage, createBackup, markBackedUp, type BackupFile } from './backup';

type SaveResult = 'shared' | 'downloaded' | 'cancelled' | 'needs-tap';

/**
 * Hands the file to the iOS share sheet (Save to Files → iCloud Drive), or
 * downloads it where sharing files isn't supported (desktop browsers).
 * Must be called straight from a tap: iOS only opens the share sheet then.
 */
function saveFile(file: File): Promise<SaveResult> {
  if (typeof navigator.canShare === 'function' && navigator.canShare({ files: [file] })) {
    return navigator.share({ files: [file] }).then(
      () => 'shared',
      (error: unknown) => {
        if (error instanceof DOMException && error.name === 'AbortError') return 'cancelled';
        // Building the zip took long enough that iOS no longer counts it as
        // coming from the tap: the file is ready, one more tap shares it.
        if (error instanceof DOMException && error.name === 'NotAllowedError') return 'needs-tap';
        throw error;
      },
    );
  }
  const url = URL.createObjectURL(file);
  const link = document.createElement('a');
  link.href = url;
  link.download = file.name;
  document.body.append(link);
  link.click();
  link.remove();
  setTimeout(() => URL.revokeObjectURL(url), 60_000);
  return Promise.resolve('downloaded');
}

export type ExportStep = 'idle' | 'working' | 'ready' | 'done';

/**
 * "Back up now": builds the backup and opens the share sheet. The backup only
 * counts as saved (lastBackupAt) once the share sheet completes.
 */
export function useBackupExport(): { step: ExportStep; run: () => void } {
  const [state, setState] = useState<{ step: ExportStep; backup?: BackupFile }>({ step: 'idle' });

  const save = async (backup: BackupFile) => {
    const result = await saveFile(backup.file);
    if (result === 'needs-tap') {
      setState({ step: 'ready', backup });
    } else if (result === 'cancelled') {
      setState({ step: 'idle' });
    } else {
      await markBackedUp(db, backup.exportedAt, backup.counts);
      setState({ step: 'done' });
    }
  };

  const run = () => {
    if (state.step === 'working') return;
    const ready = state.backup;
    act(async () => {
      try {
        if (state.step === 'ready' && ready) {
          await save(ready); // no await before this: keeps the tap's permission
          return;
        }
        setState({ step: 'working' });
        const backup = await createBackup(db);
        const missing = await backupShrinkage(db, backup);
        if (
          missing.length > 0 &&
          !window.confirm(
            `This backup has less than your last one: ${missing.join(', ')} missing from this phone.\n\n` +
              "Don't replace the old backup file with this one; choose Keep Both. Continue?",
          )
        ) {
          setState({ step: 'idle' });
          return;
        }
        await save(backup);
      } catch (error) {
        setState({ step: 'idle' });
        throw error;
      }
    });
  };

  return { step: state.step, run };
}

export const EXPORT_LABELS: Record<ExportStep, string> = {
  idle: 'Back up now',
  working: 'Preparing…',
  ready: 'Save file',
  done: 'Saved',
};
