import { type FormEvent, useState } from 'react';

import { Button } from '../components/ui/Button.js';
import { PixelIcon } from '../components/ui/PixelIcon.js';
import {
  MEDIA_LINK_STORAGE_KEY,
  MEDIA_PLAYER_WIDTH_PX,
  TERMINAL_SIDEBAR_WIDTH_PX,
} from '../constants.js';
import { mediaEmbedUrl, mediaFrameHeight, type MediaLink, parseMediaLink } from './mediaLink.js';

function savedLink(): string {
  try {
    return window.localStorage.getItem(MEDIA_LINK_STORAGE_KEY) ?? '';
  } catch {
    return '';
  }
}

/** YouTube's embed refuses pages served from a bare loopback IP; `localhost` plays. */
function onLoopbackIp(): boolean {
  const host = window.location.hostname;
  return host === '127.0.0.1' || host === '[::1]';
}

/** The URL fragment key that hands the playing link to the reopened page. */
const HANDOFF_KEY = 'media';

/**
 * The same office (path, query and token unchanged) under `localhost`, with
 * the link in the fragment: storage is per origin, so the new page would not
 * know it otherwise. A fragment never reaches a server.
 */
function reopenAtLocalhost(link: string): void {
  const url = new URL(window.location.href);
  url.hostname = 'localhost';
  url.hash = new URLSearchParams({ [HANDOFF_KEY]: link }).toString();
  window.location.replace(url.toString());
}

/**
 * A link handed over by reopenAtLocalhost: saved as this origin's last link
 * and taken out of the address bar. Read once, when the module loads.
 */
function takeHandedLink(): boolean {
  if (typeof window === 'undefined' || !window.location.hash) return false;
  const link = new URLSearchParams(window.location.hash.slice(1)).get(HANDOFF_KEY);
  if (!link || !parseMediaLink(link)) return false;
  try {
    window.localStorage.setItem(MEDIA_LINK_STORAGE_KEY, link);
  } catch {
    return false;
  }
  const url = new URL(window.location.href);
  url.hash = '';
  window.history.replaceState(window.history.state, '', url.toString());
  return true;
}

const handedOver = takeHandedLink();

/**
 * A mini player for a YouTube or Spotify link, top-right of the office: paste
 * a link, play it in the service's own embed. Hiding the panel keeps the
 * player (and its sound) going; × stops it. The last link is remembered per
 * browser and comes back paused. Standalone browser only: VS Code's webview
 * does not load other sites.
 */
export function MediaPlayer() {
  // A link handed over from 127.0.0.1 opens the panel, ready to press play.
  const [open, setOpen] = useState(handedOver);
  const [draft, setDraft] = useState(savedLink);
  // What plays now, and whether the viewer just asked for it (autoplay).
  const [current, setCurrent] = useState<{ link: MediaLink; autoplay: boolean } | null>(() => {
    const link = parseMediaLink(savedLink());
    return link ? { link, autoplay: false } : null;
  });
  const [error, setError] = useState(false);

  const play = (e: FormEvent) => {
    e.preventDefault();
    const link = parseMediaLink(draft);
    if (!link) {
      setError(true);
      return;
    }
    setError(false);
    setCurrent({ link, autoplay: true });
    try {
      window.localStorage.setItem(MEDIA_LINK_STORAGE_KEY, draft.trim());
    } catch {
      // storage unavailable: the link lasts for this page only
    }
  };

  const stop = () => {
    setCurrent(null);
    try {
      window.localStorage.removeItem(MEDIA_LINK_STORAGE_KEY);
    } catch {
      // storage unavailable
    }
  };

  const width = MEDIA_PLAYER_WIDTH_PX;
  return (
    // Left of the agent card column, which overlays the office's right edge.
    <div
      className="absolute top-8 z-20 flex items-start gap-4"
      style={{ right: TERMINAL_SIDEBAR_WIDTH_PX + 8 }}
    >
      {/* Hidden, not unmounted: the embed keeps playing while the panel is shut. */}
      <div
        role="region"
        aria-label="Media player"
        aria-hidden={!open}
        style={{ width }}
        className={
          open
            ? 'flex flex-col bg-bg border-2 border-border shadow-pixel text-text'
            : 'absolute -left-[9999px] opacity-0 pointer-events-none'
        }
      >
        <form onSubmit={play} className="flex items-center gap-4 px-6 py-6">
          <input
            type="text"
            value={draft}
            onChange={(e) => {
              setDraft(e.target.value);
              setError(false);
            }}
            placeholder="YouTube or Spotify link"
            aria-label="YouTube or Spotify link"
            spellCheck={false}
            className="flex-1 min-w-0 px-4 py-2 text-sm bg-bg-dark text-text border-2 border-border rounded-none outline-none focus:border-accent"
          />
          <Button type="submit" size="icon_lg" title="Play this link" className="shadow-pixel">
            <PixelIcon name="next" />
          </Button>
          {current && (
            <Button
              type="button"
              size="icon_lg"
              title="Stop and close the player"
              onClick={stop}
              className="shadow-pixel"
            >
              <PixelIcon name="close" />
            </Button>
          )}
        </form>
        {error && (
          <p className="px-6 pb-6 text-xs text-status-error">
            Not a YouTube or Spotify link (video, playlist, track, album…).
          </p>
        )}
        {current?.link.service === 'youtube' && onLoopbackIp() && (
          <p className="px-6 pb-6 text-xs text-text-muted">
            YouTube refuses to play on a page opened at {window.location.hostname}.{' '}
            <button
              type="button"
              onClick={() => reopenAtLocalhost(savedLink() || draft.trim())}
              className="underline text-accent-bright bg-transparent border-0 p-0 cursor-pointer"
            >
              Open this office at localhost
            </button>
          </p>
        )}
        {current ? (
          <iframe
            key={mediaEmbedUrl(current.link, current.autoplay)}
            src={mediaEmbedUrl(current.link, current.autoplay)}
            title={current.link.service === 'spotify' ? 'Spotify player' : 'YouTube player'}
            width={width - 4}
            height={mediaFrameHeight(current.link, width - 4)}
            allow="autoplay; clipboard-write; encrypted-media; fullscreen; picture-in-picture"
            allowFullScreen
            referrerPolicy="strict-origin-when-cross-origin"
            className="block border-0"
          />
        ) : (
          <p className="px-6 pb-6 text-xs text-text-muted">
            Paste a link and press play. Spotify plays 30-second previews unless you are signed in
            to Spotify in this browser.
          </p>
        )}
      </div>
      <Button
        size="icon_lg"
        variant={open ? 'active' : 'default'}
        onClick={() => setOpen((v) => !v)}
        aria-pressed={open}
        className="relative border-border! shadow-pixel"
        title={open ? 'Hide the player (it keeps playing)' : 'YouTube / Spotify player'}
      >
        <PixelIcon name="next" />
        {current && !open && (
          <span
            className="absolute -top-4 -right-4 w-8 h-8 bg-status-active"
            aria-hidden="true"
          />
        )}
      </Button>
    </div>
  );
}
