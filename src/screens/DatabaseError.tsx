/** Shown instead of the app when the database can't be opened. */
export function DatabaseError({ error }: { error: unknown }) {
  const detail = error instanceof Error ? `${error.name}: ${error.message}` : String(error);
  return (
    <main className="screen fatal" role="alert">
      <h1 className="screen-title">Can't open your data</h1>
      <p>The app couldn't open its database. Nothing has been changed or deleted.</p>
      <p>
        Close the app fully (swipe it away in the app switcher) and open it again. If this keeps
        happening, don't remove the app from your Home Screen: that would erase its data.
      </p>
      <pre className="error-detail">{detail}</pre>
    </main>
  );
}
