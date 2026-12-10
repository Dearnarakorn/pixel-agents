import { SESSION_LINK_SCHEMES } from './constants.js';
import { isBrowserRuntime } from './runtime.js';

/** Whether `link` may be followed as a session link: an allowed app scheme only
 *  (SESSION_LINK_SCHEMES). Anything else would hand an arbitrary protocol
 *  handler to the operating system. */
export function isSessionLink(link: string): boolean {
  const match = /^([a-z][a-z0-9+.-]*):\/\/\S+$/i.exec(link);
  return match !== null && SESSION_LINK_SCHEMES.includes(match[1].toLowerCase());
}

/**
 * Follow an agent's session link (see Character.link): the browser passes the
 * custom-scheme URL to the operating system, which brings the session to the
 * front in the CLI's own app. The page itself does not navigate.
 *
 * Standalone browser only — a VS Code webview cannot open external schemes.
 * Returns whether the link was handed over.
 */
export function openSessionLink(link: string): boolean {
  if (!isBrowserRuntime || !isSessionLink(link)) return false;
  window.location.assign(link);
  return true;
}
