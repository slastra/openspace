import { MEDIA } from "./breakpoints.js";

/** Touch-first device (phone/tablet): no hover, coarse pointer. */
export const isTouch = typeof matchMedia === "function" && matchMedia(MEDIA.touch).matches;
