/**
 * The same page (port, path, token and fragment unchanged) under `localhost`,
 * or null when it is not open at a bare loopback IP. YouTube's embed refuses
 * to play on a page served from one, so the office always lives at `localhost`:
 * one name also means one set of the browser's saved settings.
 */
export function localhostUrl(href: string): string | null {
  const url = new URL(href);
  if (url.hostname !== '127.0.0.1' && url.hostname !== '[::1]') return null;
  url.hostname = 'localhost';
  return url.toString();
}
