const isLow = (value, at) => value.charCodeAt(at) >= 0xdc00 && value.charCodeAt(at) <= 0xdfff
  && value.charCodeAt(at - 1) >= 0xd800 && value.charCodeAt(at - 1) <= 0xdbff;

// value.slice(from, to) for nonnegative bounds, never keeping half of an emoji
// or other character that JavaScript stores as two units. Half a character is
// invalid Unicode, which AI providers may reject.
export function sliceText(value, from, to = value.length) {
  const start = isLow(value, from) ? from + 1 : from;
  const end = to < value.length && isLow(value, to) ? to - 1 : to;
  return value.slice(start, Math.max(start, end));
}
