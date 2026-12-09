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
 * Kept tiny and dependency-free: it is inlined into every page.
 */
export function prefsScriptSource(): string {
  const k = JSON.stringify(PREF_KEYS);
  return `(function(){try{var k=${k},w=window,d=document.documentElement,s=w.localStorage,q=function(m){return w.matchMedia?w.matchMedia(m):null},rm=q("(prefers-reduced-motion: reduce)"),rt=q("(prefers-reduced-transparency: reduce)"),blur=w.CSS&&(CSS.supports("backdrop-filter","blur(1px)")||CSS.supports("-webkit-backdrop-filter","blur(1px)")),apply=function(){var mo=s.getItem(k.motion),tr=s.getItem(k.transparency);d.setAttribute("data-motion",mo==="reduce"||(mo!=="full"&&rm&&rm.matches)?"reduce":"full");d.setAttribute("data-transparency",tr==="reduce"||(tr!=="full"&&(rt&&rt.matches||!blur))?"reduce":"full")};d.setAttribute("data-privacy",s.getItem(k.privacy)==="1"?"on":"off");apply();w.__fcApplyPrefs=apply;[rm,rt].forEach(function(m){if(m&&m.addEventListener)m.addEventListener("change",apply)})}catch(e){}})();`;
}
