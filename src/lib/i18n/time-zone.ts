/**
 * The zone the server renders instants in. It can't know the browser's, so
 * the server render (and hydration) uses this one; next-intl's request config
 * uses it too. Client-safe.
 */
export const APP_TIME_ZONE = "Europe/Madrid";
