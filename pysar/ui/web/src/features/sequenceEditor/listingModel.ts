// Labels of the host's read-only sequence listing
// (pysar/ui/sequences/listings.py). A label line is a six-digit hex offset, the
// name and a colon. An example is "000017 SE_000017:".

const LABEL_LINE = /^[0-9A-F]{6} (\S+):$/;

/** The listing's labels in order, with 1-based line numbers. */
export function listingLabels(text: string): { name: string; line: number }[] {
  const labels: { name: string; line: number }[] = [];
  text.split("\n").forEach((line, index) => {
    const found = LABEL_LINE.exec(line);
    if (found) {
      labels.push({ name: found[1]!, line: index + 1 });
    }
  });
  return labels;
}
