import { isBrowserRuntime } from './runtime.js';
import { isSessionLink } from './sessionLinkScheme.js';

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
