// Whether a key press belongs to an input method, such as the Enter that picks
// a Japanese or Chinese word. Safari sends that Enter after the composition has
// ended, marked only by key code 229. Takes React and native events.
export function isComposing(event) {
  const native = event.nativeEvent || event;
  return native.isComposing || native.keyCode === 229;
}
