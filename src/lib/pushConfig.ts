// Where rest-over push notifications come from (push-server/). Neither value
// is secret: the server URL is public and this is the VAPID *public* key.
// Empty = rest alerts are not set up, and the Settings row says so.

export const PUSH_SERVER_URL: string = 'https://gym-progress-push.gym-progress-push.workers.dev';
export const VAPID_PUBLIC_KEY: string =
  'BHFwqcSeog4OGKjMdC4d_CehnJUbwSxGBX7NihKTsJ4NmTpiVDFeO5-94F1K_gcf7wcyreKx4_6S4PqT6dmMu_Y';
