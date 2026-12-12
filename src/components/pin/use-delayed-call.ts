import { useCallback, useEffect, useRef } from "react";

/**
 * One pending call at a time, for the short pause after a PIN's last digit
 * (so its dot shows before the step changes). Scheduling again replaces it;
 * editing the PIN, starting over or leaving the screen must cancel it, or it
 * would submit a PIN the person already took back.
 */
export function useDelayedCall() {
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const cancel = useCallback(() => {
    if (timer.current !== null) clearTimeout(timer.current);
    timer.current = null;
  }, []);
  const schedule = useCallback(
    (call: () => void, ms: number) => {
      cancel();
      timer.current = setTimeout(() => {
        timer.current = null;
        call();
      }, ms);
    },
    [cancel],
  );
  useEffect(() => cancel, [cancel]);
  return { schedule, cancel };
}
