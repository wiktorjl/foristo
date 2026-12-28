// Whether the passages read of a note, { from, text }, cover all of its text.
// Passages read before the note changed do not count.
export function isFullyRead(reads = [], text) {
  let end = 0;
  for (const read of reads.filter((item) => text.startsWith(item.text, item.from)).sort((a, b) => a.from - b.from)) {
    // A passage may start or end one unit short, at an emoji's edge.
    if (read.from > end + 1) return false;
    end = Math.max(end, read.from + read.text.length);
  }
  return end + 1 >= text.length;
}
