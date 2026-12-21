import { type FormEvent, type RefObject, useEffect, useRef, useState } from 'react';

import { PanelResizeHandles } from '../components/PanelResizeHandles.js';
import { Button } from '../components/ui/Button.js';
import { PixelIcon } from '../components/ui/PixelIcon.js';
import { PixelText } from '../components/ui/PixelText.js';
import { useFloatingPanel } from '../components/useFloatingPanel.js';
import {
  KARAOKE_TV_TYPE,
  MEDIA_HISTORY_STORAGE_KEY,
  MEDIA_LINK_STORAGE_KEY,
  MEDIA_ON_TV_STORAGE_KEY,
  MEDIA_PLAYER_MIN_HEIGHT_PX,
  MEDIA_PLAYER_MIN_WIDTH_PX,
  MEDIA_PLAYER_RECT_STORAGE_KEY,
  MEDIA_PLAYER_WIDTH_PX,
  TERMINAL_SIDEBAR_WIDTH_PX,
  TV_SCREEN_RECT,
} from '../constants.js';
import { officeRadio } from '../music/musicEngine.js';
import { setMusicPlaying } from '../office/engine/dance.js';
import type { OfficeState } from '../office/engine/officeState.js';
import { overlayProjection } from '../office/projection.js';
import { TILE_SIZE } from '../office/types.js';
import {
  addToHistory,
  historyKind,
  type MediaHistoryEntry,
  parseHistory,
  removeFromHistory,
  withHistoryTitle,
} from './mediaHistory.js';
import { mediaEmbedUrl, mediaFrameHeight, type MediaLink, parseMediaLink } from './mediaLink.js';
import { useYouTube, youtubeBridge } from './youtubeBridge.js';
import { resumedLink, savedResume, storeResume } from './youtubeResume.js';
import { requestYouTubeTitles, useYouTubeTitles, youTubeTitle } from './youtubeTitles.js';

/**
 * The playlist's songs in play order (shuffled when shuffle is on), the
 * playing one marked; a press plays that song. Titles are looked up as the
 * list opens (youtubeTitles.ts); one not known yet shows its number only.
 */
function SongList({ songs, playing }: { songs: readonly string[]; playing: number }) {
  useYouTubeTitles();
  const playingRef = useRef<HTMLLIElement>(null);
  useEffect(() => {
    requestYouTubeTitles(songs);
  }, [songs]);
  // The playing song in view when the list opens or the song changes. Braces:
  // newer browsers return a promise from scrollIntoView, which React would
  // take for the effect's cleanup and call.
  useEffect(() => {
    void playingRef.current?.scrollIntoView({ block: 'nearest' });
  }, [playing]);
  if (songs.length === 0) {
    return (
      <p className="mx-6 mb-6 px-6 py-4 text-xs text-text-muted border-2 border-border bg-bg-dark">
        Loading the song order…
      </p>
    );
  }
  return (
    <ol
      aria-label="Playlist songs"
      className="mx-6 mb-6 max-h-[220px] overflow-y-auto border-2 border-border bg-bg-dark"
    >
      {songs.map((id, i) => {
        const title = youTubeTitle(id);
        const now = i === playing;
        return (
          <li
            key={`${i}:${id}`}
            ref={now ? playingRef : undefined}
            aria-current={now ? 'true' : undefined}
            className="border-b-2 border-border last:border-b-0"
          >
            <button
              type="button"
              onClick={() => youtubeBridge.playAt(i)}
              title={title ?? `Song ${i + 1}`}
              className={`w-full flex items-center gap-6 px-6 py-4 text-left border-0 cursor-pointer hover:bg-bg ${now ? 'bg-bg text-accent-bright' : 'bg-transparent text-text'}`}
            >
              <span className="w-24 shrink-0 text-2xs text-text-muted text-right">
                <PixelText text={String(i + 1)} />
              </span>
              <span className="flex-1 min-w-0 text-xs truncate">{title ?? '…'}</span>
              {now && <PixelIcon name="next" scale={1} />}
            </button>
          </li>
        );
      })}
    </ol>
  );
}

/** The player button's distance from the office's right edge: clear of the card column. */
const BUTTON_RIGHT_PX = TERMINAL_SIDEBAR_WIDTH_PX + 8;

function savedLink(): string {
  try {
    return window.localStorage.getItem(MEDIA_LINK_STORAGE_KEY) ?? '';
  } catch {
    return '';
  }
}

function savedHistory(): MediaHistoryEntry[] {
  try {
    return parseHistory(window.localStorage.getItem(MEDIA_HISTORY_STORAGE_KEY));
  } catch {
    return [];
  }
}

function storeHistory(list: MediaHistoryEntry[]): void {
  try {
    window.localStorage.setItem(MEDIA_HISTORY_STORAGE_KEY, JSON.stringify(list));
  } catch {
    // storage unavailable: the list lasts for this page only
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

function savedOnTv(): boolean {
  try {
    return window.localStorage.getItem(MEDIA_ON_TV_STORAGE_KEY) !== 'false';
  } catch {
    return true;
  }
}

/** A box in the office region's CSS px. */
interface Box {
  left: number;
  top: number;
  width: number;
  height: number;
}

/** The karaoke TV's screen in the office region (CSS px), or null with no TV in the office. */
function tvScreenBox(
  officeState: OfficeState,
  region: DOMRect,
  zoom: number,
  pan: { x: number; y: number },
): Box | null {
  const layout = officeState.getLayout();
  const tv = layout.furniture.find((f) => f.type === KARAOKE_TV_TYPE);
  if (!tv) return null;
  const dpr = window.devicePixelRatio || 1;
  const project = overlayProjection(layout, region, zoom, pan, dpr);
  const x = tv.col * TILE_SIZE + TV_SCREEN_RECT.x;
  const y = tv.row * TILE_SIZE + TV_SCREEN_RECT.y;
  return {
    left: project.toScreenX(x),
    top: project.toScreenY(y),
    width: (TV_SCREEN_RECT.w * zoom) / dpr,
    height: (TV_SCREEN_RECT.h * zoom) / dpr,
  };
}

function sameBox(a: Box | null, b: Box | null): boolean {
  return (
    a === b ||
    (a !== null &&
      b !== null &&
      a.left === b.left &&
      a.top === b.top &&
      a.width === b.width &&
      a.height === b.height)
  );
}

interface MediaPlayerProps {
  officeState: OfficeState;
  zoom: number;
  panRef: RefObject<{ x: number; y: number }>;
  /** Editing the layout: the TV's video lets clicks through to the TV. */
  isEditMode: boolean;
}

/**
 * A mini player for a YouTube or Spotify link, top-right of the office: paste
 * a link, play it in the service's own embed. Hiding the panel keeps the
 * player (and its sound) going; × stops it. The last link is remembered per
 * browser and comes back paused. Standalone browser only: VS Code's webview
 * does not load other sites.
 *
 * With a karaoke TV in the office, a YouTube video plays on its screen (it
 * follows the camera) unless the viewer moves it back to the panel. The embed
 * never moves in the page (that would reload it): it is one element laid over
 * either the panel's video slot or the TV's screen, re-placed every frame.
 */
export function MediaPlayer({ officeState, zoom, panRef, isEditMode }: MediaPlayerProps) {
  // A link handed over from 127.0.0.1 opens the panel, ready to press play.
  const [open, setOpen] = useState(handedOver);
  const [draft, setDraft] = useState(savedLink);
  // What plays now, and whether the viewer just asked for it (autoplay). The
  // link restored from last time reopens where it was (a YouTube video and
  // second, youtubeResume.ts), paused: a reload may not start sound by itself.
  const [current, setCurrent] = useState<{
    link: MediaLink;
    autoplay: boolean;
    resumed?: boolean;
  } | null>(() => {
    const text = savedLink();
    const link = parseMediaLink(text);
    return link ? { ...resumedLink(link, text, savedResume()), autoplay: false } : null;
  });
  const [error, setError] = useState(false);
  // Recent links (newest first), and whether their list is showing.
  // The link restored from last time counts as the latest (lists from before
  // the history existed start with it).
  const [history, setHistory] = useState(() => addToHistory(savedHistory(), savedLink()));
  const [showHistory, setShowHistory] = useState(false);
  const updateHistory = (change: (list: MediaHistoryEntry[]) => MediaHistoryEntry[]) => {
    setHistory((list) => {
      const next = change(list);
      storeHistory(next);
      return next;
    });
  };

  const playText = (text: string) => {
    const link = parseMediaLink(text);
    if (!link) {
      setError(true);
      return;
    }
    setError(false);
    setShowHistory(false);
    setCurrent({ link, autoplay: true });
    updateHistory((list) => addToHistory(list, text));
    try {
      window.localStorage.setItem(MEDIA_LINK_STORAGE_KEY, text.trim());
    } catch {
      // storage unavailable: the link lasts for this page only
    }
  };

  const play = (e: FormEvent) => {
    e.preventDefault();
    playText(draft);
  };

  // A YouTube video's title names its history entry: taken when the title
  // changes (a new embed starts from none), for the link that is playing (the
  // stored last link; × clears it).
  const yt = useYouTube();
  // A YouTube playlist playing here: shuffle it, or pick a song from it.
  const ytPlaylist = current?.link.service === 'youtube' && yt.attached && yt.playlist;
  const [showSongs, setShowSongs] = useState(false);
  useEffect(() => {
    const text = savedLink();
    if (!yt.title || !text) return;
    setHistory((list) => {
      const next = withHistoryTitle(list, text, yt.title);
      if (next.some((e, i) => e !== list[i])) storeHistory(next);
      return next;
    });
  }, [yt.title]);

  const stop = () => {
    setCurrent(null);
    storeResume(null);
    try {
      window.localStorage.removeItem(MEDIA_LINK_STORAGE_KEY);
    } catch {
      // storage unavailable
    }
  };

  // Moved by its grip, resized by its edges and corner, remembered per browser.
  // First time: top-right, just left of its button (which sits left of the card column).
  const panel = useFloatingPanel(
    MEDIA_PLAYER_RECT_STORAGE_KEY,
    (office) => ({
      x: office.w - BUTTON_RIGHT_PX - 40 - 4 - MEDIA_PLAYER_WIDTH_PX,
      y: 8,
      w: MEDIA_PLAYER_WIDTH_PX,
    }),
    { w: MEDIA_PLAYER_MIN_WIDTH_PX, h: MEDIA_PLAYER_MIN_HEIGHT_PX },
  );
  const rect = panel.rect;
  // A panel the viewer made taller lets the frame fill it; else the service's own height.
  const frameWidth = (rect?.w ?? MEDIA_PLAYER_WIDTH_PX) - 4;
  const fillsPanel = rect?.h !== undefined;
  // YouTube's postMessage API on, for the radio bar (youtubeBridge).
  const embedUrl = current
    ? mediaEmbedUrl(current.link, current.autoplay, window.location.origin)
    : '';
  // The embed gone (stopped, another link): the radio bar lets go of it.
  useEffect(() => () => youtubeBridge.detach(null), [embedUrl]);

  // Music on (the YouTube player or the office radio): the karaoke room dances.
  useEffect(() => {
    const update = () =>
      setMusicPlaying(youtubeBridge.getState().playing || officeRadio.getState().playing);
    update();
    const offYouTube = youtubeBridge.subscribe(update);
    const offRadio = officeRadio.subscribe(update);
    return () => {
      offYouTube();
      offRadio();
      setMusicPlaying(false);
    };
  }, []);

  // A YouTube video on the karaoke TV, or in the panel (the viewer's choice, per browser).
  const [onTv, setOnTv] = useState(savedOnTv);
  const toggleOnTv = () => {
    const next = !onTv;
    setOnTv(next);
    try {
      window.localStorage.setItem(MEDIA_ON_TV_STORAGE_KEY, String(next));
    } catch {
      // storage unavailable: the choice lasts for this page only
    }
  };
  const [hasTv, setHasTv] = useState(false);
  const isYouTube = current?.link.service === 'youtube';
  const onTvNow = isYouTube && onTv && hasTv;

  // The embed laid over the TV's screen or the panel's video slot, every frame
  // (the camera pans and zooms, the panel moves and resizes). Off-screen while
  // neither shows it: it keeps playing.
  const markerRef = useRef<HTMLSpanElement>(null);
  const frameRef = useRef<HTMLIFrameElement>(null);
  const slotRef = useRef<HTMLDivElement>(null);
  const songListRef = useRef<HTMLDivElement>(null);
  const live = useRef({ zoom, open, onTv, isYouTube, isEditMode });
  useEffect(() => {
    live.current = { zoom, open, onTv, isYouTube, isEditMode };
  });
  useEffect(() => {
    let raf = 0;
    let lastBox: Box | null = null;
    let lastOnTv = false;
    let lastEdit = false;
    let lastClip = 0;
    let lastHasTv = false;
    const tick = () => {
      raf = requestAnimationFrame(tick);
      const region = markerRef.current?.offsetParent;
      if (!(region instanceof HTMLElement)) return;
      const r = region.getBoundingClientRect();
      const v = live.current;
      const tv = tvScreenBox(officeState, r, v.zoom, panRef.current ?? { x: 0, y: 0 });
      if ((tv !== null) !== lastHasTv) {
        lastHasTv = tv !== null;
        setHasTv(lastHasTv);
      }
      const frame = frameRef.current;
      if (!frame) return;
      const slot = slotRef.current?.getBoundingClientRect();
      const showOnTv = v.isYouTube && v.onTv && tv !== null;
      let box: Box;
      if (showOnTv && tv) {
        box = tv;
      } else if (v.open && slot && slot.width > 0) {
        box = {
          left: slot.left - r.left,
          top: slot.top - r.top,
          width: slot.width,
          height: slot.height,
        };
      } else {
        box = {
          left: -9999,
          top: 0,
          width: lastBox?.width ?? 320,
          height: lastBox?.height ?? 180,
        };
      }
      // The song list floats over the panel's video: the embed is cut where it lies.
      const list = showOnTv ? undefined : songListRef.current?.getBoundingClientRect();
      const clip = list && slot ? Math.max(0, Math.min(slot.height, list.bottom - slot.top)) : 0;
      if (
        sameBox(box, lastBox) &&
        showOnTv === lastOnTv &&
        v.isEditMode === lastEdit &&
        clip === lastClip
      ) {
        return;
      }
      lastBox = box;
      lastOnTv = showOnTv;
      lastEdit = v.isEditMode;
      lastClip = clip;
      frame.style.clipPath = clip > 0 ? `inset(${clip}px 0 0 0)` : '';
      frame.style.left = `${box.left}px`;
      frame.style.top = `${box.top}px`;
      frame.style.width = `${box.width}px`;
      frame.style.height = `${box.height}px`;
      // On the TV: among the office's own drawings (under the labels and every
      // panel); in the panel: over it.
      frame.style.zIndex = showOnTv ? '0' : '21';
      frame.style.pointerEvents = showOnTv && v.isEditMode ? 'none' : '';
    };
    tick();
    return () => cancelAnimationFrame(raf);
  }, [officeState, panRef, embedUrl]);

  return (
    <>
      <span ref={markerRef} className="absolute w-0 h-0" aria-hidden="true" />
      {/* Hidden, not unmounted: the embed keeps playing while the panel is shut.
          inert while hidden: Tab must not land in a field nobody can see. */}
      <div
        ref={panel.ref}
        role="region"
        aria-label="Media player"
        inert={!open}
        style={
          // Playing on the TV, the panel holds only the link row and a line of
          // text: it shrinks to them (the saved height returns with the video).
          open && rect
            ? { left: rect.x, top: rect.y, width: rect.w, height: onTvNow ? undefined : rect.h }
            : { left: -9999, top: 0, width: rect?.w ?? MEDIA_PLAYER_WIDTH_PX }
        }
        className={
          open && rect
            ? 'absolute z-20 flex flex-col bg-bg border-2 border-border shadow-pixel text-text'
            : 'absolute opacity-0 pointer-events-none'
        }
      >
        <PanelResizeHandles panel={panel} label="player" widthOnly={onTvNow} />
        {/* The grip: drag to move; its button hides the panel (the sound keeps going). */}
        <div
          onPointerDown={panel.startMove}
          title="Drag to move"
          className="h-20 shrink-0 flex items-center justify-end pr-2 cursor-move touch-none bg-bg-dark border-b-2 border-border"
        >
          <Button
            size="icon"
            variant="ghost"
            onClick={() => setOpen(false)}
            title="Hide the player (it keeps playing)"
            aria-label="Hide the player (it keeps playing)"
          >
            <PixelIcon name="hide" />
          </Button>
        </div>
        <form onSubmit={play} className="flex flex-wrap items-center gap-4 px-6 py-6">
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
            className="flex-1 min-w-[120px] px-4 py-2 text-sm bg-bg-dark text-text border-2 border-border rounded-none outline-none focus:border-accent"
          />
          <Button type="submit" size="icon_lg" title="Play this link" className="shadow-pixel">
            <PixelIcon name="next" />
          </Button>
          <Button
            type="button"
            size="icon_lg"
            variant={showHistory ? 'active' : 'default'}
            title="Recent links"
            aria-label="Recent links"
            aria-pressed={showHistory}
            onClick={() => {
              setShowHistory((v) => !v);
              setShowSongs(false);
            }}
            className="shadow-pixel"
          >
            <PixelIcon name="history" />
          </Button>
          {/* A YouTube playlist: shuffle it, or pick a song. In this row, not one of
              their own, so a panel sized by hand keeps its video as tall as before. */}
          {ytPlaylist && (
            <>
              <Button
                type="button"
                size="icon_lg"
                variant={yt.shuffle ? 'active' : 'default'}
                aria-label="Shuffle"
                aria-pressed={yt.shuffle}
                title={yt.shuffle ? 'Shuffle is on: play in order' : 'Shuffle the playlist'}
                onClick={() => youtubeBridge.toggleShuffle()}
                className="shadow-pixel"
              >
                <PixelIcon name="shuffle" />
              </Button>
              <Button
                type="button"
                size="icon_lg"
                variant={showSongs ? 'active' : 'default'}
                aria-label="Songs"
                aria-pressed={showSongs}
                title={`Pick a song (${yt.songs.length} in the playlist)`}
                onClick={() => {
                  setShowSongs((v) => !v);
                  setShowHistory(false);
                }}
                className="shadow-pixel"
              >
                <PixelIcon name="list" />
              </Button>
            </>
          )}
          {isYouTube && hasTv && (
            <Button
              type="button"
              size="icon_lg"
              variant={onTv ? 'active' : 'default'}
              aria-label="Play on the karaoke TV"
              aria-pressed={onTv}
              title={onTv ? 'On the karaoke TV: play it here instead' : 'Play it on the karaoke TV'}
              onClick={toggleOnTv}
              className="shadow-pixel"
            >
              <PixelIcon name="tv" />
            </Button>
          )}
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
        {/* Over the video, not above it: a panel sized by hand has a fixed
            height, and a list taking room of its own squeezes the frame. */}
        {ytPlaylist && showSongs && (
          <div className="relative h-0 shrink-0 z-10">
            <div ref={songListRef} className="absolute inset-x-0 top-0">
              <SongList songs={yt.songs} playing={yt.songIndex} />
            </div>
          </div>
        )}
        {showHistory && (
          <ul
            aria-label="Recent links"
            className="mx-6 mb-6 max-h-[220px] overflow-y-auto border-2 border-border bg-bg-dark"
          >
            {history.length === 0 && (
              <li className="px-6 py-4 text-xs text-text-muted">No recent links yet.</li>
            )}
            {history.map((entry) => (
              <li
                key={entry.link}
                className="flex items-center gap-4 border-b-2 border-border last:border-b-0"
              >
                <button
                  type="button"
                  onClick={() => {
                    setDraft(entry.link);
                    playText(entry.link);
                  }}
                  title={entry.link}
                  className="flex-1 min-w-0 flex flex-col gap-2 px-6 py-4 text-left bg-transparent border-0 cursor-pointer text-text hover:bg-bg"
                >
                  <span className="text-xs truncate">{entry.title ?? entry.link}</span>
                  <span className="text-2xs text-text-muted">{historyKind(entry)}</span>
                </button>
                <Button
                  type="button"
                  size="icon"
                  variant="ghost"
                  title="Remove from recent links"
                  aria-label={`Remove ${entry.title ?? entry.link} from recent links`}
                  onClick={() => updateHistory((list) => removeFromHistory(list, entry.link))}
                  className="mr-4"
                >
                  <PixelIcon name="close" scale={1} />
                </Button>
              </li>
            ))}
          </ul>
        )}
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
        {current && onTvNow ? (
          <p className="px-6 pb-6 text-xs text-text-muted">
            Playing on the karaoke TV.{' '}
            <button
              type="button"
              onClick={toggleOnTv}
              className="underline text-accent-bright bg-transparent border-0 p-0 cursor-pointer"
            >
              Play it here instead
            </button>
          </p>
        ) : current ? (
          // The video's place in the panel: the embed (below) is laid over it.
          <div
            ref={slotRef}
            style={{
              width: frameWidth,
              height: fillsPanel ? undefined : mediaFrameHeight(current.link, frameWidth),
            }}
            className={`block shrink-0 ${fillsPanel ? 'flex-1 min-h-0' : ''}`}
          />
        ) : (
          <p className="px-6 pb-6 text-xs text-text-muted">
            Paste a link and press play. Spotify plays 30-second previews unless you are signed in
            to Spotify in this browser.
          </p>
        )}
      </div>
      {/* The embed itself: one element, never moved in the page (that would
          reload it), placed every frame over the TV's screen or the panel's slot. */}
      {current && (
        <iframe
          ref={frameRef}
          key={embedUrl}
          src={embedUrl}
          onLoad={(e) => {
            if (current.link.service === 'youtube') {
              youtubeBridge.attach(
                e.currentTarget,
                current.link.listId !== undefined,
                current.resumed === true,
              );
            }
          }}
          title={current.link.service === 'spotify' ? 'Spotify player' : 'YouTube player'}
          allow="autoplay; clipboard-write; encrypted-media; fullscreen; picture-in-picture"
          allowFullScreen
          referrerPolicy="strict-origin-when-cross-origin"
          style={{ left: -9999, top: 0 }}
          className="absolute block border-0"
        />
      )}
      {/* The button: top-right, left of the agent card column (which overlays the office's right edge). */}
      <Button
        size="icon_lg"
        variant={open ? 'active' : 'default'}
        onClick={() => setOpen((v) => !v)}
        aria-pressed={open}
        style={{ right: BUTTON_RIGHT_PX }}
        className="absolute top-8 z-20 border-border! shadow-pixel"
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
    </>
  );
}
