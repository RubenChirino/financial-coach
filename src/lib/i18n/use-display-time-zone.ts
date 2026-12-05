import { useSyncExternalStore } from "react";
import { APP_TIME_ZONE } from "./time-zone";

function browserTimeZone(): string {
  try {
    return Intl.DateTimeFormat().resolvedOptions().timeZone || APP_TIME_ZONE;
  } catch {
    return APP_TIME_ZONE;
  }
}

const subscribe = () => () => {};

/**
 * The zone to show instants (times, days) in. The server render and hydration
 * use {@link APP_TIME_ZONE}, so their text matches; React then re-renders with
 * the browser's own zone. Formatting without a zone instead uses the server's
 * zone on the server and the browser's on the client: a hydration mismatch.
 */
export function useDisplayTimeZone(): string {
  return useSyncExternalStore(subscribe, browserTimeZone, () => APP_TIME_ZONE);
}
