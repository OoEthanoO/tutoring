/**
 * Makes font-mono fixed-width inside the element. The site-wide --font-mono names a variable that only
 * exists on <body>, so without this, code, tables and tracebacks appear in the ordinary text font.
 */
export const codeFont = "[--font-mono:ui-monospace,SFMono-Regular,Menlo,Consolas,monospace]";
