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
 * Kept tiny and dependency-free: it is inlined into every page.
 */
export function prefsScriptSource(): string {
  const k = JSON.stringify(PREF_KEYS);
  return `(function(){try{var k=${k},d=document.documentElement,s=window.localStorage,m=function(q){return window.matchMedia&&window.matchMedia(q).matches};d.setAttribute("data-privacy",s.getItem(k.privacy)==="1"?"on":"off");var mo=s.getItem(k.motion);d.setAttribute("data-motion",mo==="reduce"||(mo!=="full"&&m("(prefers-reduced-motion: reduce)"))?"reduce":"full");var tr=s.getItem(k.transparency),blur=window.CSS&&(CSS.supports("backdrop-filter","blur(1px)")||CSS.supports("-webkit-backdrop-filter","blur(1px)"));d.setAttribute("data-transparency",tr==="reduce"||(tr!=="full"&&(m("(prefers-reduced-transparency: reduce)")||!blur))?"reduce":"full")}catch(e){}})();`;
}
