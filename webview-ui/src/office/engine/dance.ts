/**
 * The karaoke room's dancing: while music plays (the YouTube player or the
 * office radio), cats in the Area named KARAOKE_AREA_LABEL that are not walking
 * or working hop on the beat, and now and then a note floats up from them.
 *
 * DOM-free. The music side reports in with setMusicPlaying; the office
 * reports its layout with setDanceLayout; the renderer asks per cat.
 */

import {
  DANCE_BEAT_SEC,
  DANCE_HOP_PX,
  DANCE_NOTE_CYCLE_SEC,
  DANCE_NOTE_RISE_PX,
  DANCE_NOTE_SHOW_SHARE,
  KARAOKE_AREA_LABEL,
} from '../../constants.js';
import { getCatalogEntry } from '../layout/furnitureCatalog.js';
import { type OfficeLayout, TILE_SIZE, TileType } from '../types.js';

let musicPlaying = false;
let floor: { cols: number; tiles: ReadonlySet<number>; hidden: ReadonlySet<number> } | null =
  null;

/** Music on or off (either player). */
export function setMusicPlaying(playing: boolean): void {
  musicPlaying = playing;
}

export function isMusicPlaying(): boolean {
  return musicPlaying;
}

/** The tiles of the karaoke Area (its label, any case), or none; and which of
 *  them lie behind furniture (its background rows: walkable, but whoever stands
 *  there is hidden, e.g. behind the TV). */
export function setDanceLayout(layout: OfficeLayout): void {
  const label = KARAOKE_AREA_LABEL.toLowerCase();
  const tiles = new Set<number>();
  layout.areaTiles?.forEach((a, i) => {
    if (a && a.toLowerCase() === label) tiles.add(i);
  });
  const hidden = new Set<number>();
  // The row against a wall: a standing cat's head reaches up into the wall's
  // face there, so it looks like it stands on the wall.
  for (const i of tiles) {
    if (i >= layout.cols && layout.tiles[i - layout.cols] === TileType.WALL) hidden.add(i);
  }
  for (const item of layout.furniture) {
    const entry = getCatalogEntry(item.type);
    const rows = entry?.backgroundTiles ?? 0;
    if (!entry || rows <= 0 || entry.canPlaceOnWalls) continue;
    for (let r = item.row; r < item.row + rows; r++) {
      for (let c = item.col; c < item.col + entry.footprintW; c++) {
        hidden.add(r * layout.cols + c);
      }
    }
  }
  floor = tiles.size > 0 ? { cols: layout.cols, tiles, hidden } : null;
}

/** Whether a character may stop on a tile: anywhere outside the karaoke room,
 *  inside it only in plain view (karaokeSpot). */
export function fineToStop(col: number, row: number): boolean {
  return !onKaraokeTile(col, row) || karaokeSpot(col, row);
}

/** A random tile of `tiles` it is fine to stop on (a few tries), or undefined. */
export function randomStopTile<T extends { col: number; row: number }>(
  tiles: readonly T[],
): T | undefined {
  for (let i = 0; i < 8 && tiles.length > 0; i++) {
    const t = tiles[Math.floor(Math.random() * tiles.length)];
    if (fineToStop(t.col, t.row)) return t;
  }
  return undefined;
}

/** Whether a tile is on the karaoke floor in plain view: somewhere to go and dance. */
export function karaokeSpot(col: number, row: number): boolean {
  return onKaraokeTile(col, row) && !floor?.hidden.has(row * floor.cols + col);
}

/** Whether a tile is on the karaoke Area's floor. */
export function onKaraokeTile(col: number, row: number): boolean {
  if (!floor) return false;
  if (col < 0 || col >= floor.cols || row < 0) return false;
  return floor.tiles.has(row * floor.cols + col);
}

/** Whether a point (world px) is on the karaoke Area's floor. */
function onDanceFloor(x: number, y: number): boolean {
  return onKaraokeTile(Math.floor(x / TILE_SIZE), Math.floor(y / TILE_SIZE));
}

/** Whether a cat at (x, y) dances now: music on, on the karaoke floor, at rest. */
export function dances(x: number, y: number, atRest: boolean): boolean {
  return musicPlaying && atRest && onDanceFloor(x, y);
}

/** How high (sprite px) a dancing cat is off the ground now: a hop per beat. */
export function hopPx(nowSec: number): number {
  const phase = (nowSec / DANCE_BEAT_SEC) % 1;
  return Math.round(Math.sin(phase * Math.PI) * DANCE_HOP_PX);
}

/** The note over a dancing cat now: its rise (sprite px), how faded (1 = solid),
 *  which side of the head, and which note of the cat's run it is (`count`, for
 *  its colour), or null between notes. Each cat's notes are offset by its id. */
export function notePhase(
  nowSec: number,
  seed: number,
  cycleSec = DANCE_NOTE_CYCLE_SEC,
): { rise: number; alpha: number; side: number; count: number } | null {
  const t = (nowSec / cycleSec + (Math.abs(seed) * 0.37) % 1) % 1;
  if (t > DANCE_NOTE_SHOW_SHARE) return null;
  const k = t / DANCE_NOTE_SHOW_SHARE;
  const cycle = Math.floor(nowSec / cycleSec + (Math.abs(seed) * 0.37) % 1);
  return {
    rise: Math.round(k * DANCE_NOTE_RISE_PX),
    alpha: k < 0.7 ? 1 : 1 - (k - 0.7) / 0.3,
    side: (cycle + seed) % 2 === 0 ? -1 : 1,
    count: cycle,
  };
}
