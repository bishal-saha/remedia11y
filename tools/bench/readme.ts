/** Put generated text into a document between `<!-- name:start -->` and `<!-- name:end -->`. */

export class MarkerError extends Error {
  override name = "MarkerError";
}

export function replaceBetweenMarkers(document: string, name: string, content: string): string {
  const start = `<!-- ${name}:start -->`;
  const end = `<!-- ${name}:end -->`;
  const from = document.indexOf(start);
  const to = document.indexOf(end);
  if (from < 0 || to < 0 || to < from) {
    throw new MarkerError(`the document has no ${start} … ${end} section`);
  }
  if (document.indexOf(start, from + 1) >= 0 || document.indexOf(end, to + 1) >= 0) {
    throw new MarkerError(`the document has more than one ${name} section`);
  }
  return `${document.slice(0, from + start.length)}\n${content.trimEnd()}\n${document.slice(to)}`;
}
