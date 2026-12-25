/**
 * Destroy options for a view and everything in it. `context` is the part that
 * is easy to miss: given any options, Pixi keeps a Graphics' geometry alive
 * unless told otherwise, so every explosion and beam would leak.
 */
export const WHOLE = { children: true, context: true } as const;
