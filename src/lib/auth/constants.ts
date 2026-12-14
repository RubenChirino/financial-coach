export const SESSION_COOKIE = "fc_session";
export const INACTIVITY_MS = 15 * 60 * 1000;
/**
 * The id of the person who last unlocked in this browser. It only preselects
 * them on the lock screen; it grants nothing.
 */
export const PROFILE_COOKIE = "fc_profile";
/**
 * Who this browser's session belongs to, readable by the page's scripts. All
 * tabs share one session cookie, so a tab compares it with the person it was
 * rendered for and reloads when they differ (`./person-guard.ts`). It grants
 * nothing: the server checks every request against the session itself.
 */
export const PERSON_COOKIE = "fc_person";
/**
 * Request header with the person a page was rendered for, sent with each of
 * its requests (`./person-guard.ts`). The session lookup refuses a request
 * whose header names someone else (`getUnlockedSession`).
 */
export const PERSON_HEADER = "x-fc-person";
