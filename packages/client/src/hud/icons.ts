interface Icon {
  /** Read out in its place. */
  name: string;
  /** Drawn on a keycap. */
  key: boolean;
  paths: string[];
}

/** Keys, mouse buttons and touch gestures. From Lucide (lucide.dev, ISC
 *  license), but for Jump and Recycle, which are the game's own. */
export const ICONS: Record<string, Icon> = {
  Space: { name: "Space", key: true, paths: ["M22 17v1c0 .5-.5 1-1 1H3c-.5 0-1-.5-1-1v-1"] },
  Shift: { name: "Shift", key: true, paths: ["M9 18v-6H5l7-7 7 7h-4v6H9z"] },
  Enter: { name: "Enter", key: true, paths: ["M20 4v7a4 4 0 0 1-4 4H4", "m9 10-5 5 5 5"] },
  Mouse: {
    name: "Mouse",
    key: false,
    paths: [
      "M4.037 4.688a.495.495 0 0 1 .651-.651l16 6.5a.5.5 0 0 1-.063.947l-6.124 1.58a2 2 0 0 0-1.438 1.435l-1.579 6.126a.5.5 0 0 1-.947.063z",
    ],
  },
  Wheel: {
    name: "Mouse wheel",
    key: false,
    paths: ["M12 2a7 7 0 0 1 7 7v6a7 7 0 0 1-14 0V9a7 7 0 0 1 7-7z", "M12 6v4"],
  },
  Click: {
    name: "Click",
    key: false,
    paths: ["M12 7.318V10", "M5 10v5a7 7 0 0 0 14 0V9c0-3.527-2.608-6.515-6-7", "M5 4a2 2 0 1 0 4 0a2 2 0 1 0-4 0"],
  },
  RightClick: {
    name: "Right-click",
    key: false,
    paths: ["M12 7.318V10", "M19 10v5a7 7 0 0 1-14 0V9c0-3.527 2.608-6.515 6-7", "M15 4a2 2 0 1 0 4 0a2 2 0 1 0-4 0"],
  },
  Hold: {
    name: "Hold",
    key: false,
    paths: ["M2 12a10 10 0 1 0 20 0a10 10 0 1 0-20 0", "M11 12a1 1 0 1 0 2 0a1 1 0 1 0-2 0"],
  },
  Tap: {
    name: "Tap",
    key: false,
    paths: [
      "M22 14a8 8 0 0 1-8 8",
      "M18 11v-1a2 2 0 0 0-2-2 2 2 0 0 0-2 2",
      "M14 10V9a2 2 0 0 0-2-2 2 2 0 0 0-2 2v1",
      "M10 9.5V4a2 2 0 0 0-2-2 2 2 0 0 0-2 2v10",
      "M18 11a2 2 0 1 1 4 0v3a8 8 0 0 1-8 8h-2c-2.8 0-4.5-.86-5.99-2.34l-3.6-3.6a2 2 0 0 1 2.83-2.82L7 15",
    ],
  },
  Pinch: { name: "Pinch", key: false, paths: ["M15 3h6v6", "m21 3-7 7", "m3 21 7-7", "M9 21H3v-6"] },
  Build: {
    name: "Build",
    key: false,
    paths: [
      "m15 12-9.373 9.373a1 1 0 0 1-3.001-3L12 9",
      "m18 15 4-4",
      "m21.5 11.5-1.914-1.914A2 2 0 0 1 19 8.172v-.344a2 2 0 0 0-.586-1.414l-1.657-1.657A6 6 0 0 0 12.516 3H9l1.243 1.243A6 6 0 0 1 12 8.485V10l2 2h1.172a2 2 0 0 1 1.414.586L18.5 14.5",
    ],
  },
  Core: {
    name: "Core",
    key: false,
    paths: [
      "M11 12a1 1 0 1 0 2 0a1 1 0 1 0-2 0",
      "M20.2 20.2c2.04-2.03.02-7.36-4.5-11.9-4.54-4.52-9.87-6.54-11.9-4.5-2.04 2.03-.02 7.36 4.5 11.9 4.54 4.52 9.87 6.54 11.9 4.5",
      "M15.7 15.7c4.52-4.54 6.54-9.87 4.5-11.9-2.03-2.04-7.36-.02-11.9 4.5-4.52 4.54-6.54 9.87-4.5 11.9 2.03 2.04 7.36.02 11.9-4.5",
    ],
  },
  Rank: {
    name: "Rank",
    key: false,
    paths: [
      "M10 14.66V17a1 1 0 0 1-1 1 2 2 0 0 0-2 2v2",
      "M14 14.66V17a1 1 0 0 0 1 1 2 2 0 0 1 2 2v2",
      "M17.916 10H19.5A2.5 2.5 0 0 0 22 7.5V5a1 1 0 0 0-1-1h-3",
      "M4 22h16",
      "M6 9a6 6 0 0 0 12 0V3a1 1 0 0 0-1-1H7a1 1 0 0 0-1 1z",
      "M6.084 10H4.5A2.5 2.5 0 0 1 2 7.5V5a1 1 0 0 1 1-1h3",
    ],
  },
  Jump: { name: "Jump", key: false, paths: ["M5 12h9M10 7l5 5-5 5M17 7l5 5-5 5"] },
  Turn: { name: "Turn", key: false, paths: ["M21 12a9 9 0 1 1-9-9c2.52 0 4.93 1 6.74 2.74L21 8M21 3v5h-5"] },
  Recycle: {
    name: "Recycle",
    key: false,
    paths: ["M4 12a8 8 0 0 1 14-5M20 12a8 8 0 0 1-14 5M18 3v4h-4M6 21v-4h4"],
  },
};
