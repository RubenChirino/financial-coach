import localFont from "next/font/local";

/*
 * Inter, self-hosted (OFL 1.1, see ./fonts/OFL.txt; from @fontsource-variable/inter
 * 5.3.1). Each file is variable on weight (100–900) and optical size, so big
 * numbers get Inter's Display cut on their own (`font-optical-sizing: auto`).
 *
 * Three loader calls, one font family: next/font gives every file of a call
 * the same `@font-face` descriptors and the same preload setting, and the
 * subsets need different `unicode-range`s. Only latin upright is preloaded;
 * the browser fetches italic and latin-ext the first time a page uses them.
 */

// Every value below is written out in full: next/font reads its options at
// build time and refuses constants. The ranges are fontsource's subsets:
// latin = Basic Latin, Latin-1 (all of Spanish), punctuation, € and a few
// symbols; latin-ext = Central/Eastern European, Vietnamese, other currencies.

// Named `Inter` on purpose: next/font names the CSS variable after the
// constant, and it must match the family the three calls declare.
export const Inter = localFont({
  src: [{ path: "./fonts/inter-latin-opsz-normal.woff2", weight: "100 900", style: "normal" }],
  variable: "--font-inter",
  display: "swap",
  declarations: [
    { prop: "font-family", value: "Inter" },
    {
      prop: "unicode-range",
      value:
        "U+0000-00FF,U+0131,U+0152-0153,U+02BB-02BC,U+02C6,U+02DA,U+02DC,U+0304,U+0308,U+0329,U+2000-206F,U+20AC,U+2122,U+2191,U+2193,U+2212,U+2215,U+FEFF,U+FFFD",
    },
  ],
});

export const InterItalic = localFont({
  src: [{ path: "./fonts/inter-latin-opsz-italic.woff2", weight: "100 900", style: "italic" }],
  variable: "--font-inter-italic",
  display: "swap",
  preload: false,
  declarations: [
    { prop: "font-family", value: "Inter" },
    {
      prop: "unicode-range",
      value:
        "U+0000-00FF,U+0131,U+0152-0153,U+02BB-02BC,U+02C6,U+02DA,U+02DC,U+0304,U+0308,U+0329,U+2000-206F,U+20AC,U+2122,U+2191,U+2193,U+2212,U+2215,U+FEFF,U+FFFD",
    },
  ],
});

export const InterExt = localFont({
  src: [
    { path: "./fonts/inter-latin-ext-opsz-normal.woff2", weight: "100 900", style: "normal" },
    { path: "./fonts/inter-latin-ext-opsz-italic.woff2", weight: "100 900", style: "italic" },
  ],
  variable: "--font-inter-ext",
  display: "swap",
  preload: false,
  declarations: [
    { prop: "font-family", value: "Inter" },
    {
      prop: "unicode-range",
      value:
        "U+0100-02BA,U+02BD-02C5,U+02C7-02CC,U+02CE-02D7,U+02DD-02FF,U+0304,U+0308,U+0329,U+1D00-1DBF,U+1E00-1E9F,U+1EF2-1EFF,U+2020,U+20A0-20AB,U+20AD-20C0,U+2113,U+2C60-2C7F,U+A720-A7FF",
    },
  ],
});

/** Classes for <html>: they define the font variables the theme reads. */
export const fontVariables = [Inter, InterItalic, InterExt]
  .map((f) => f.variable)
  .join(" ");
