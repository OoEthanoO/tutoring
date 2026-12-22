/** Focusing on a touch screen opens its keyboard, so only do it with a mouse or trackpad. */
export const canAutoFocus = () => !!window.matchMedia?.("(pointer: fine)").matches;
