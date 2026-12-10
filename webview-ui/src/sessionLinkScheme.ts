import { SESSION_LINK_SCHEMES } from './constants.js';

/** Whether `link` may be followed as a session link: an allowed app scheme only
 *  (SESSION_LINK_SCHEMES). Anything else would hand an arbitrary protocol
 *  handler to the operating system. DOM-free. */
export function isSessionLink(link: string): boolean {
  const match = /^([a-z][a-z0-9+.-]*):\/\/\S+$/i.exec(link);
  return match !== null && SESSION_LINK_SCHEMES.includes(match[1].toLowerCase());
}
