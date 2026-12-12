import { PREF_KEYS } from "./storage-keys";

/**
 * Source of the inline script that runs before first paint and sets, on
 * <html>:
 *
 * - `data-privacy`: "on" | "off", so `.sensitive` amounts are blurred from
 *   the first frame instead of only after React hydrates;
 * - `data-motion`: "reduce" | "full", from the saved choice or the OS;
 * - `data-transparency`: "reduce" | "full", from the saved choice, the OS,
 *   or "reduce" when the browser can't blur behind an element.
 *
 * Motion and transparency follow the OS live: when the OS setting changes,
 * they are worked out again, and a saved choice still wins. The same routine
 * is kept as `window.__fcApplyPrefs`, for a settings toggle to call after it
 * saves a choice.
 *
 * Storage is read through `g`, on its own: a browser that blocks it still
 * gets the OS motion and transparency settings, as if nothing had been saved.
 *
 * Kept tiny and dependency-free: it is inlined into every page.
 */
export function prefsScriptSource(): string {
  return `(function(){try{var k=${scriptLiteral(PREF_KEYS)},w=window,d=document.documentElement,g=function(n){try{return w.localStorage.getItem(n)}catch(e){return null}},q=function(m){return w.matchMedia?w.matchMedia(m):null},rm=q("(prefers-reduced-motion: reduce)"),rt=q("(prefers-reduced-transparency: reduce)"),blur=w.CSS&&(CSS.supports("backdrop-filter","blur(1px)")||CSS.supports("-webkit-backdrop-filter","blur(1px)")),apply=function(){var mo=g(k.motion),tr=g(k.transparency);d.setAttribute("data-motion",mo==="reduce"||(mo!=="full"&&rm&&rm.matches)?"reduce":"full");d.setAttribute("data-transparency",tr==="reduce"||(tr!=="full"&&(rt&&rt.matches||!blur))?"reduce":"full")};d.setAttribute("data-privacy",g(k.privacy)==="1"?"on":"off");apply();w.__fcApplyPrefs=apply;[rm,rt].forEach(function(m){if(m&&m.addEventListener)m.addEventListener("change",apply)})}catch(e){}})();`;
}

/** Characters that could end a <script> or a line of one when written into it. */
const UNSAFE_IN_SCRIPT = /[<>/\u2028\u2029]/g;

/**
 * A value as a JavaScript literal that is safe inside a <script> element:
 * JSON, with every character that could close the tag or end a line written
 * as a \u escape.
 */
export function scriptLiteral(value: unknown): string {
  return JSON.stringify(value).replace(
    UNSAFE_IN_SCRIPT,
    (c) => `\\u${c.charCodeAt(0).toString(16).padStart(4, "0")}`,
  );
}
