// Turn a caught error into a sentence the person using Ray can act on.
export function errorText(error: unknown) {
  const name = error instanceof Error ? error.name : '', text = error instanceof Error ? error.message : String(error);
  if (name === 'TimeoutError') return 'This took too long. Try again.';
  if (name === 'SyntaxError') return 'This could not be read. The file or reply is not valid JSON.';
  // Browsers word a refused connection differently.
  if (/failed to fetch|networkerror|load failed/i.test(text)) return 'Ray is not responding. Close Ray and open it again.';
  return text;
}
