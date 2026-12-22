import { chooseLook } from '../../../../core/src/paletteUtils.js';
import { isCameraFollowEnabled } from '../../cameraFollow.js';
import {
  BEDROOM_AREA_LABELS,
  CAT_TOY_ART_PREFIX,
  CAT_TOY_TYPE,
  CHARACTER_HIT_HALF_WIDTH,
  CHARACTER_HIT_HEIGHT,
  CHARACTER_SITTING_OFFSET_PX,
  DISMISS_BUBBLE_FAST_FADE_SEC,
  FURNITURE_ANIM_INTERVAL_SEC,
  GREETER_ID,
  GREETER_TILE_MARGIN,
  INACTIVE_SEAT_TIMER_MIN_SEC,
  INACTIVE_SEAT_TIMER_RANGE_SEC,
  MAIL_NOTE_RISE_PX,
  MAIL_NOTE_SIDE_PX,
  MAIL_NOTE_Z_LIFT,
  MAIL_RUN_MAX,
  MAIL_VISIT_WAIT_SEC,
  MAX_PET_ID_LENGTH,
  PET_HIT_HALF_WIDTH,
  PET_HIT_HEIGHT,
  SLEEPING_SEAT_TIMER_SEC,
  THEME_ON_FRAMES,
  WAITING_BUBBLE_DURATION_SEC,
} from '../../constants.js';
import { contextUsedShare } from '../contextGauge.js';
import { getAnimationFrames, getCatalogEntry, getOnStateType } from '../layout/furnitureCatalog.js';
import {
  createDefaultLayout,
  getBlockedTiles,
  layoutToFurnitureInstances,
  layoutToSeats,
  layoutToTileMap,
} from '../layout/layoutSerializer.js';
import { type CatToy, placeCatToys } from '../layout/catToys.js';
import { themeArt, themeFurnitureVersion, themeVariants } from '../layout/themeFurniture.js';
import { findPath, getWalkableTiles, isWalkable } from '../layout/tileMap.js';
import { pairWorkstations } from '../layout/workstations.js';
import { getPetCount, getPetName } from '../sprites/petSpriteData.js';
import { getLoadedCharacterCount } from '../sprites/spriteData.js';
import type {
  Character,
  FurnitureInstance,
  OfficeLayout,
  Pet,
  PlacedFurniture,
  PlacedPet,
  Seat,
  TileType as TileTypeVal,
} from '../types.js';
import { CharacterState, Direction, PetState, TILE_SIZE } from '../types.js';
import { tickBlink } from './blink.js';
import { type CatSpot, catSpots, isCatBehaviour } from './catBehaviour.js';
import {
  type CatContext,
  createCharacter,
  restInChair,
  updateCharacter,
  updateHelper,
} from './characters.js';
import { karaokeSpot, onKaraokeTile, setDanceLayout } from './dance.js';
import {
  besideTiles,
  deskTileOf,
  endMailTurn,
  findMailSender,
  flyMail,
  getMailMode,
  layNote,
  mailHandover,
  receiveMail,
  reviewNoteOf,
  takeNote,
} from './mail.js';
import { advanceMatrixEffect, startMatrixEffect } from './matrixEffectState.js';
import { createPet, updatePet } from './petEntity.js';
import { anchorTile, closestFreeSeat } from './seatPlacement.js';

/** Whether a character sits in a chair: helpers stand by their lead, and a
 *  departing character is leaving. */
function takesSeat(ch: Character): boolean {
  return !ch.isSubagent && ch.matrixEffect !== 'despawn';
}

type Tile = { col: number; row: number };

function sameSet<T>(a: ReadonlySet<T>, b: ReadonlySet<T>): boolean {
  return a.size === b.size && [...a].every((x) => b.has(x));
}

/** Score by steps from `from` (Manhattan distance). */
function manhattanFrom(from: Tile): (tile: Tile) => number {
  return (tile) => Math.abs(tile.col - from.col) + Math.abs(tile.row - from.row);
}

/** Score by rings around `home`: the 8 tiles around it before any 2 away, so
 *  helpers surround their lead instead of lining up beside it (a diagonal
 *  neighbour and a tile 2 straight away are equally far in steps). */
function ringsAround(home: Tile): (tile: Tile) => number {
  return (tile) => {
    const dc = Math.abs(tile.col - home.col);
    const dr = Math.abs(tile.row - home.row);
    return Math.max(dc, dr) * 1000 + dc + dr;
  };
}

export class OfficeState {
  layout: OfficeLayout;
  tileMap: TileTypeVal[][];
  seats: Map<string, Seat>;
  /** Seat uid → the uid of the PC that seat works at (workstations.ts). */
  seatWorkstations: Map<string, string> = new Map();
  /** The PCs lit in the current furniture instances. */
  private litPcs: ReadonlySet<string> = new Set();
  /** The theme furniture version the furniture was last built with. */
  private themeVersion = themeFurnitureVersion();
  blockedTiles: Set<string>;
  furniture: FurnitureInstance[];
  walkableTiles: Array<{ col: number; row: number }>;
  characters: Map<number, Character> = new Map();
  pets: Pet[] = [];
  /** Accumulated time for furniture animation frame cycling */
  furnitureAnimTimer = 0;
  private _selectedAgentId: number | null = null;
  private readonly selectionListeners = new Set<(id: number | null) => void>();
  get selectedAgentId(): number | null {
    return this._selectedAgentId;
  }
  set selectedAgentId(id: number | null) {
    if (this._selectedAgentId === id) return;
    this._selectedAgentId = id;
    for (const listener of this.selectionListeners) listener(id);
  }
  /** Observe selectedAgentId changes. React (the card bars) subscribes so
   *  imperative canvas selection can drive card highlights — everything else
   *  about selection stays out of React state. Returns the unsubscribe. */
  subscribeSelection(listener: (id: number | null) => void): () => void {
    this.selectionListeners.add(listener);
    return () => this.selectionListeners.delete(listener);
  }
  /** The agent the camera keeps centred, or null. Every place that follows an
   *  agent assigns here, so the "camera follow" preference is applied in this
   *  one setter: while it is off, nothing is ever followed. */
  private followedId: number | null = null;
  get cameraFollowId(): number | null {
    // Read through the preference too, so switching it off stops a follow in progress.
    return isCameraFollowEnabled() ? this.followedId : null;
  }
  set cameraFollowId(id: number | null) {
    this.followedId = id !== null && !isCameraFollowEnabled() ? null : id;
  }
  hoveredAgentId: number | null = null;
  hoveredTile: { col: number; row: number } | null = null;
  /** Maps "parentId:toolId" → sub-agent character ID (negative) */
  subagentIdMap: Map<string, number> = new Map();
  /** Reverse lookup: sub-agent character ID → parent info */
  subagentMeta: Map<number, { parentAgentId: number; parentToolId: string }> = new Map();
  private nextSubagentId = -1;
  /** Where each sub-agent stood when a resync detached it ("parentId:toolId" →
   *  spot). A sub the resync replay re-creates returns there without a spawn
   *  effect; one it doesn't was stale and stays gone. */
  private resyncSubagentSpots = new Map<
    string,
    { x: number; y: number; tileCol: number; tileRow: number; dir: Character['dir'] }
  >();

  /**
   * directoryName → list of Area labels that Directory belongs to.
   * Populated by useExtensionMessages on `areaMappingsLoaded`. Consulted by
   * `findFreeSeat()` to bias new agents toward seats inside their Directory's Area.
   */
  areaMappings: Record<string, string[]> = {};
  /** Area labels the server uses as project groups (every `zone` it has sent).
   *  An agent with no group keeps out of these Areas while other seats are free. */
  readonly zoneLabels = new Set<string>();
  /** When each agent's last turn ended (ms since epoch, by the server's clock
   *  of the transcript): the label reads "Done · 5m" from it. Kept by agent id
   *  rather than on the character, so it holds whichever arrives first. */
  readonly idleSince = new Map<number, number>();
  /** Agents whose last turn ended on an error: the label reads "Error". */
  readonly errored = new Set<number>();
  /** Agents whose turn ended with background tasks still running, and how
   *  many: the label reads "Waiting · 1 job" instead of "Done". */
  readonly backgroundTasks = new Map<number, number>();

  /**
   * The first-run consent greeter, deliberately NOT in `characters`.
   *
   * `characters` means "agents": everything that iterates it — seat
   * assignment, palette diversity, the wander FSM, hit-testing, the seat
   * payload the webview persists — is asking an agent question the greeter has
   * no answer to. Holding it here instead of tagging it with a flag makes
   * every one of those loops correct by default, rather than correct as long
   * as each remembers an `isGreeter` guard. It is drawn because
   * `getCharacters()` appends it, and that is the only place it joins the
   * others.
   */
  greeter: Character | null = null;

  /** World-space point the camera drifts to while the greeter is up
   *  (the bubble overlay recomputes it every frame: the combined center of the
   *  character and its speech bubble). An explicit cameraFollowId outranks it. */
  greeterCameraTarget: { x: number; y: number } | null = null;
  /** Latched by a manual pan during the ask: the user took the camera, so the
   *  overlay's per-frame updates stop re-centering. Reset on spawn/despawn. */
  private greeterCameraCancelled = false;

  setAreaMappings(mappings: Record<string, string[]>): void {
    this.areaMappings = mappings;
  }

  constructor(layout?: OfficeLayout) {
    this.layout = layout || createDefaultLayout();
    setDanceLayout(this.layout);
    this.tileMap = layoutToTileMap(this.layout);
    this.seats = layoutToSeats(this.layout.furniture);
    this.seatWorkstations = pairWorkstations(this.seats, this.layout.furniture, getCatalogEntry);
    this.blockedTiles = getBlockedTiles(this.layout.furniture);
    this.furniture = layoutToFurnitureInstances(this.layout.furniture);
    this.walkableTiles = getWalkableTiles(this.tileMap, this.blockedTiles);
    // Pets are built last because they need walkableTiles populated for spawn.
    this.rebuildPetsFromLayout(this.layout);
  }

  /** Rebuild all derived state from a new layout. Reassigns existing characters.
   *  @param shift Optional pixel shift to apply when grid expands left/up */
  rebuildFromLayout(layout: OfficeLayout, shift?: { col: number; row: number }): void {
    this.layout = layout;
    setDanceLayout(layout);
    this.tileMap = layoutToTileMap(layout);
    this.seats = layoutToSeats(layout.furniture);
    this.seatWorkstations = pairWorkstations(this.seats, layout.furniture, getCatalogEntry);
    this.blockedTiles = getBlockedTiles(layout.furniture);
    this.rebuildFurnitureInstances();
    this.walkableTiles = getWalkableTiles(this.tileMap, this.blockedTiles);

    // Shift character positions when grid expands left/up
    if (shift && (shift.col !== 0 || shift.row !== 0)) {
      for (const ch of this.characters.values()) {
        ch.tileCol += shift.col;
        ch.tileRow += shift.row;
        ch.x += shift.col * TILE_SIZE;
        ch.y += shift.row * TILE_SIZE;
        // Clear path since tile coords changed
        ch.path = [];
        ch.moveProgress = 0;
      }
    }

    // Shift pet positions when grid expands left/up
    if (shift && (shift.col !== 0 || shift.row !== 0)) {
      for (const pet of this.pets) {
        pet.tileCol += shift.col;
        pet.tileRow += shift.row;
        pet.x += shift.col * TILE_SIZE;
        pet.y += shift.row * TILE_SIZE;
        pet.path = [];
        pet.moveProgress = 0;
      }
    }

    // Reassign characters to new seats, preserving existing assignments when possible
    for (const seat of this.seats.values()) {
      seat.assigned = false;
    }

    // First pass: try to keep characters at their existing seats
    for (const ch of this.characters.values()) {
      if (ch.seatId && this.seats.has(ch.seatId)) {
        const seat = this.seats.get(ch.seatId)!;
        if (!seat.assigned) {
          seat.assigned = true;
          // Up and about on a tile the new layout still lets it stand on: stay
          // there (a reload or a reconnect's resync must not warp everyone back
          // to their chairs); it walks to its seat when it next needs it.
          if (
            ch.state !== CharacterState.TYPE &&
            isWalkable(ch.tileCol, ch.tileRow, this.tileMap, this.blockedTiles)
          ) {
            const cx = ch.tileCol * TILE_SIZE + TILE_SIZE / 2;
            const cy = ch.tileRow * TILE_SIZE + TILE_SIZE / 2;
            ch.x = cx;
            ch.y = cy;
            ch.path = [];
            ch.moveProgress = 0;
            if (ch.state === CharacterState.WALK) {
              ch.state = CharacterState.IDLE;
              ch.frame = 0;
              ch.frameTimer = 0;
            }
            continue;
          }
          // Snap character to seat position
          ch.tileCol = seat.seatCol;
          ch.tileRow = seat.seatRow;
          const cx = seat.seatCol * TILE_SIZE + TILE_SIZE / 2;
          const cy = seat.seatRow * TILE_SIZE + TILE_SIZE / 2;
          ch.x = cx;
          ch.y = cy;
          ch.dir = seat.facingDir;
          continue;
        }
      }
      ch.seatId = null; // will be reassigned below
    }

    // Second pass: assign remaining characters to free seats
    for (const ch of this.characters.values()) {
      if (ch.seatId || !takesSeat(ch)) continue;
      const seatId = this.findFreeSeat(ch.directoryName, ch.zone);
      if (seatId) {
        this.seats.get(seatId)!.assigned = true;
        ch.seatId = seatId;
        const seat = this.seats.get(seatId)!;
        ch.tileCol = seat.seatCol;
        ch.tileRow = seat.seatRow;
        ch.x = seat.seatCol * TILE_SIZE + TILE_SIZE / 2;
        ch.y = seat.seatRow * TILE_SIZE + TILE_SIZE / 2;
        ch.dir = seat.facingDir;
      }
    }

    // Relocate any characters that ended up outside bounds or on non-walkable tiles
    for (const ch of this.characters.values()) {
      if (ch.seatId) continue; // seated characters are fine
      if (
        ch.tileCol < 0 ||
        ch.tileCol >= layout.cols ||
        ch.tileRow < 0 ||
        ch.tileRow >= layout.rows
      ) {
        this.relocateCharacterToWalkable(ch);
      }
    }

    // Relocate any pets that ended up outside bounds or on non-walkable tiles
    for (const pet of this.pets) {
      if (
        pet.tileCol < 0 ||
        pet.tileCol >= layout.cols ||
        pet.tileRow < 0 ||
        pet.tileRow >= layout.rows ||
        !isWalkable(pet.tileCol, pet.tileRow, this.tileMap, this.blockedTiles)
      ) {
        if (this.walkableTiles.length > 0) {
          const spawn = this.walkableTiles[Math.floor(Math.random() * this.walkableTiles.length)];
          pet.tileCol = spawn.col;
          pet.tileRow = spawn.row;
          pet.x = spawn.col * TILE_SIZE + TILE_SIZE / 2;
          pet.y = spawn.row * TILE_SIZE + TILE_SIZE / 2;
          pet.path = [];
          pet.moveProgress = 0;
          pet.state = PetState.IDLE;
          pet.frame = 0;
          pet.frameTimer = 0;
          pet.followTargetId = null;
        }
      }
    }

    // Reconcile pets against the layout roster (handles editor add/remove)
    this.rebuildPetsFromLayout(layout);
  }

  /** Move a character to a random walkable tile */
  private relocateCharacterToWalkable(ch: Character): void {
    if (this.walkableTiles.length === 0) return;
    const spawn = this.walkableTiles[Math.floor(Math.random() * this.walkableTiles.length)];
    ch.tileCol = spawn.col;
    ch.tileRow = spawn.row;
    ch.x = spawn.col * TILE_SIZE + TILE_SIZE / 2;
    ch.y = spawn.row * TILE_SIZE + TILE_SIZE / 2;
    ch.path = [];
    ch.moveProgress = 0;
  }

  getLayout(): OfficeLayout {
    return this.layout;
  }

  /** Get the blocked-tile key for a character's own seat, or null */
  private ownSeatKey(ch: Character): string | null {
    if (!ch.seatId) return null;
    const seat = this.seats.get(ch.seatId);
    if (!seat) return null;
    return `${seat.seatCol},${seat.seatRow}`;
  }

  /** Temporarily unblock a character's own seat, run fn, then re-block */
  private withOwnSeatUnblocked<T>(ch: Character, fn: () => T): T {
    const key = this.ownSeatKey(ch);
    if (key) this.blockedTiles.delete(key);
    const result = fn();
    if (key) this.blockedTiles.add(key);
    return result;
  }

  /** Find the area label assigned to a seat's tile, or null. Public for e2e
   *  observability (getAgentSeats hook reads a seated agent's area). */
  seatZone(uid: string): string | null {
    const seat = this.seats.get(uid);
    if (!seat) return null;
    const tiles = this.layout.areaTiles;
    if (!tiles || tiles.length === 0) return null;
    const idx = seat.seatRow * this.layout.cols + seat.seatCol;
    if (idx < 0 || idx >= tiles.length) return null;
    return tiles[idx] ?? null;
  }

  /**
   * Random-pick a seat from a candidate list, biased toward seats that have a
   * PC of their own (see workstations.ts). Returns null when the list is empty.
   */
  private pickFromSeats(seatUids: string[]): string | null {
    if (seatUids.length === 0) return null;
    const pcSeats: string[] = [];
    const otherSeats: string[] = [];
    for (const uid of seatUids) {
      const seat = this.seats.get(uid);
      if (!seat) continue;
      if (this.seatWorkstations.has(uid)) {
        pcSeats.push(uid);
      } else {
        otherSeats.push(uid);
      }
    }
    if (pcSeats.length > 0) return pcSeats[Math.floor(Math.random() * pcSeats.length)];
    if (otherSeats.length > 0) return otherSeats[Math.floor(Math.random() * otherSeats.length)];
    return null;
  }

  /**
   * 3-stage seat picker for top-level agents.
   *
   *   Stage 1: If `directoryName` is given and `areaMappings[directoryName]` lists
   *            Area labels, prefer free seats whose tile is labeled with one
   *            of those areas.
   *   Stage 2: Prefer free seats whose tile has NO area label (unzoned).
   *   Stage 3: Any free seat.
   *
   * Each stage routes through `pickFromSeats` for the PC-bias rule. Returns
   * null only when every seat is already occupied. Passing `undefined`
   * preserves pre-Areas single-stage behavior (skips Stage 1; Stage 2 picks
   * unzoned seats from a layout without `areaTiles`, which is every seat).
   */
  private findFreeSeat(directoryName?: string, zone?: string): string | null {
    const freeSeats: string[] = [];
    for (const [uid, seat] of this.seats) {
      if (!seat.assigned) freeSeats.push(uid);
    }
    if (freeSeats.length === 0) return null;

    // The server's project group for this agent names its Area outright and
    // wins over the Directory's own mapping.
    const areaLabels = zone
      ? [zone]
      : directoryName
        ? this.areaMappings[directoryName]
        : undefined;

    // Stage 1 — in-area seats for the Directory's mapped Area labels.
    if (areaLabels && areaLabels.length > 0) {
      const wanted = new Set(areaLabels);
      const inArea = freeSeats.filter((uid) => {
        const label = this.seatZone(uid);
        return label !== null && wanted.has(label);
      });
      const pick = this.pickFromSeats(inArea);
      if (pick) return pick;
    }

    // Stage 2 — unzoned seats (no area label, or layout has no areas at all).
    const unzoned = freeSeats.filter((uid) => this.seatZone(uid) === null);
    const pick2 = this.pickFromSeats(unzoned);
    if (pick2) return pick2;

    // Stage 3 — any free seat.
    return this.pickFromSeats(freeSeats);
  }

  /** The way a lead's sub-agents face: its seat's way (how it sits to work),
   *  or, seatless, its own. Not its walking direction while it wanders, or
   *  its helpers would spin with every step. */
  private helperFacing(lead: Character | undefined): Direction | null {
    if (!lead) return null;
    const seat = lead.seatId ? this.seats.get(lead.seatId) : undefined;
    return seat ? seat.facingDir : lead.dir;
  }

  /** Tiles taken, as `col,row` keys: every character's tile, except
   *  character `except`'s; with `destinations`, the tile each is walking to
   *  too; and `plus`, when given. */
  private takenTiles(opts: { except?: number; destinations?: boolean; plus?: Tile }): Set<string> {
    const taken = new Set<string>();
    if (opts.plus) taken.add(`${opts.plus.col},${opts.plus.row}`);
    for (const ch of this.characters.values()) {
      if (ch.id === opts.except) continue;
      taken.add(`${ch.tileCol},${ch.tileRow}`);
      if (!opts.destinations) continue;
      const end = ch.path[ch.path.length - 1];
      if (end) taken.add(`${end.col},${end.row}`);
    }
    return taken;
  }

  /** The walkable tile not in `taken` with the lowest `score`, or null. The
   *  first one found wins a tie. */
  private closestTile(taken: Set<string>, score: (tile: Tile) => number): Tile | null {
    let best: Tile | null = null;
    let bestScore = Infinity;
    for (const tile of this.walkableTiles) {
      if (taken.has(`${tile.col},${tile.row}`)) continue;
      const d = score(tile);
      if (d < bestScore) {
        best = tile;
        bestScore = d;
      }
    }
    return best;
  }

  /** Closest walkable tile to (col,row) not occupied by another character, or null. */
  private closestFreeWalkableTile(col: number, row: number): Tile | null {
    return this.closestTile(this.takenTiles({}), manhattanFrom({ col, row }));
  }

  /** The free walkable tile closest to `home` (the lead's seat) for helper
   *  `ch`: not `home` itself, and not one another character stands on or is
   *  walking to. */
  private helperSpot(ch: Character, home: Tile): Tile | null {
    return this.closestTile(
      this.takenTiles({ except: ch.id, destinations: true, plus: home }),
      ringsAround(home),
    );
  }

  addAgent(
    id: number,
    preferredPalette?: number,
    preferredRepeat?: number,
    preferredSeatId?: string,
    skipSpawnEffect?: boolean,
    directoryName?: string,
    nearAgentId?: number,
    zone?: string,
  ): void {
    if (this.characters.has(id)) return;
    // A remembered seat in another group's Area is not kept: agents regroup
    // into their own Area when the office loads. Nor is a bed: whether the
    // agent is asleep is only known once the server says so (within a stale
    // check), and sleepAgent then walks it to bed. Keeping the bed would leave
    // an agent that has woken up since lying in it, never told to get up.
    if (
      preferredSeatId &&
      (this.isBedSeat(preferredSeatId) || this.seatInWrongZone(preferredSeatId, zone))
    ) {
      preferredSeatId = undefined;
    }

    let palette: number;
    let repeat: number;
    if (preferredPalette !== undefined) {
      palette = preferredPalette;
      repeat = preferredRepeat ?? 0;
    } else {
      // The server gave no look (core chooseLook: a random character, a repeat
      // only once the whole cast is in).
      const worn = [...this.characters.values()].filter((ch) => !ch.isSubagent);
      ({ palette, repeat } = chooseLook({ paletteCount: getLoadedCharacterCount(), worn }));
    }

    // Try preferred seat first, then (for teammates) the seat closest to the
    // anchor agent, then any free seat. anchorTile resolves to the anchor's SEAT
    // (stable from creation) rather than its live tile, so a teammate placed while
    // the lead is still walking to its seat still clusters around the final seat.
    const anchor = nearAgentId !== undefined ? this.characters.get(nearAgentId) : undefined;
    const anchorAt = anchorTile(anchor, this.seats);
    let seatId: string | null = null;
    if (preferredSeatId && this.seats.has(preferredSeatId)) {
      const seat = this.seats.get(preferredSeatId)!;
      if (!seat.assigned) {
        seatId = preferredSeatId;
      }
    }
    if (!seatId && anchorAt) {
      seatId = closestFreeSeat(this.seats, anchorAt.col, anchorAt.row);
    }
    if (!seatId) {
      seatId = this.findFreeSeat(directoryName, zone);
    }

    let ch: Character;
    if (seatId) {
      const seat = this.seats.get(seatId)!;
      seat.assigned = true;
      ch = createCharacter(id, palette, seatId, seat, repeat);
    } else {
      // No seats — teammates spawn beside their anchor, others at a random walkable tile
      let spawn = anchorAt ? this.closestFreeWalkableTile(anchorAt.col, anchorAt.row) : null;
      if (!spawn) {
        spawn =
          this.walkableTiles.length > 0
            ? this.walkableTiles[Math.floor(Math.random() * this.walkableTiles.length)]
            : { col: 1, row: 1 };
      }
      ch = createCharacter(id, palette, null, null, repeat);
      ch.x = spawn.col * TILE_SIZE + TILE_SIZE / 2;
      ch.y = spawn.row * TILE_SIZE + TILE_SIZE / 2;
      ch.tileCol = spawn.col;
      ch.tileRow = spawn.row;
    }

    if (directoryName) {
      ch.directoryName = directoryName;
    }
    if (zone) {
      ch.zone = zone;
      this.zoneLabels.add(zone);
    }
    if (!skipSpawnEffect) {
      startMatrixEffect(ch, 'spawn');
    }
    this.characters.set(id, ch);
  }

  // ── Greeter ───────────────────────────────────────────────────
  // The Intro is diegetic: a character (Suit, by id: see greeterPalette) stands near the office's
  // bottom-left corner and "speaks" the tour through a DOM bubble
  // (IntroBubble). It is not an agent — see the `greeter` field.

  /** Spawn the greeter near the office's bottom-left corner: target tile
   *  GREETER_TILE_MARGIN in from the left and bottom edges, falling
   *  back to the closest walkable tile when the target is a seat, furniture,
   *  a wall, or VOID (seat tiles are in blockedTiles, so closestFreeWalkableTile
   *  covers every one of those). Idempotent; a remount mid-despawn (StrictMode)
   *  revives it. */
  spawnGreeter(): void {
    this.greeterCameraCancelled = false;
    if (this.greeter) {
      if (this.greeter.matrixEffect === 'despawn') startMatrixEffect(this.greeter, 'spawn');
      return;
    }
    const spawn = this.closestFreeWalkableTile(
      GREETER_TILE_MARGIN,
      this.layout.rows - 1 - GREETER_TILE_MARGIN,
    );
    if (!spawn) return; // no walkable tile — IntroBubble falls back to a fixed panel
    const ch = createCharacter(GREETER_ID, 0, null, null, 0);
    ch.isGreeter = true;
    ch.state = CharacterState.IDLE;
    ch.isActive = false;
    ch.dir = Direction.DOWN;
    ch.x = spawn.col * TILE_SIZE + TILE_SIZE / 2;
    ch.y = spawn.row * TILE_SIZE + TILE_SIZE / 2;
    ch.tileCol = spawn.col;
    ch.tileRow = spawn.row;
    startMatrixEffect(ch, 'spawn');
    this.greeter = ch;
  }

  /** Dress the greeter as a cast character (IntroBubble picks which). */
  setGreeterPalette(palette: number): void {
    if (this.greeter) this.greeter.palette = palette;
  }

  /** Start the greeter's despawn effect and release the greeter camera. The
   *  character is dropped once the effect finishes (see update()).
   *  Idempotent — every close path (answer, Escape, hooksStatus) funnels here. */
  despawnGreeter(): void {
    this.greeterCameraTarget = null;
    this.greeterCameraCancelled = false;
    if (!this.greeter || this.greeter.matrixEffect === 'despawn') return;
    startMatrixEffect(this.greeter, 'despawn');
  }

  /** Per-frame update from the bubble overlay; ignored once the user panned. */
  setGreeterCameraTarget(p: { x: number; y: number }): void {
    if (!this.greeterCameraCancelled) this.greeterCameraTarget = p;
  }

  /** Manual pan during the ask: stop re-centering until the next spawn. */
  cancelGreeterCamera(): void {
    this.greeterCameraTarget = null;
    this.greeterCameraCancelled = true;
  }

  /** Every manual pan (mouse, wheel, touch) takes the camera back from both
   *  automatic drivers: character follow and the greeter's ask. */
  breakCameraFollow(): void {
    this.cameraFollowId = null;
    this.cancelGreeterCamera();
  }

  /** Select an agent's character and have the camera follow it — what a card
   *  tap does to the office. No-op for an agent with no character. */
  selectAndFollow(id: number): void {
    if (!this.characters.has(id)) return;
    this.selectedAgentId = id;
    this.cameraFollowId = id;
  }

  /** The agent that owns `id`'s terminal: a sub-agent's parent, else itself. */
  terminalOwnerOf(id: number): number {
    return this.subagentMeta.get(id)?.parentAgentId ?? id;
  }

  removeAgent(id: number): void {
    const ch = this.characters.get(id);
    if (!ch) return;
    if (ch.matrixEffect === 'despawn') return; // already despawning
    // Give the seat up at once: a departing character holds none, so nothing
    // (a layout rebuild included) can mark it taken again during the effect.
    if (ch.seatId) {
      const seat = this.seats.get(ch.seatId);
      if (seat) seat.assigned = false;
      ch.seatId = null;
    }
    this.forgetSelection(id);
    this.deliverCarriedNotes(ch);
    // Start despawn animation instead of immediate delete
    startMatrixEffect(ch, 'despawn');
    ch.bubbleType = null;
  }

  /** A walker leaving the office hands every note it still carries over at once. */
  private deliverCarriedNotes(walker: Character): void {
    const errands = [
      ...(walker.mailVisit?.errand ? [walker.mailVisit.errand] : []),
      ...(walker.mailRun ?? []),
    ];
    walker.mailVisit = undefined;
    walker.mailRun = undefined;
    for (const errand of errands) {
      if (errand.takeId !== undefined) takeNote(walker, errand.takeId);
      const receiver = this.characters.get(errand.receiverId);
      if (!receiver) continue;
      this.refreshDeskSpot(receiver);
      layNote(receiver, errand.note);
    }
  }

  /** Per-agent state kept beside a character, dropped once it has left. */
  private forgetAgentState(id: number): void {
    this.idleSince.delete(id);
    this.errored.delete(id);
    this.backgroundTasks.delete(id);
    this.workFromById.delete(id);
    this.deskAgentIds.delete(id);
    this.restoreNotesFor.delete(id);
  }

  /** Stop selecting and following a character that is leaving. */
  private forgetSelection(id: number): void {
    if (this.selectedAgentId === id) this.selectedAgentId = null;
    if (this.cameraFollowId === id) this.cameraFollowId = null;
  }

  /** Find seat uid at a given tile position, or null */
  getSeatAtTile(col: number, row: number): string | null {
    for (const [uid, seat] of this.seats) {
      if (seat.seatCol === col && seat.seatRow === row) return uid;
    }
    return null;
  }

  /** Give an agent the server's look and seat (a reconnect's snapshot). The
   *  seat is taken only when it exists and no one else sits there. */
  syncAgent(agentId: number, palette?: number, repeat?: number, seatId?: string): void {
    const ch = this.characters.get(agentId);
    if (!ch) return;
    if (palette !== undefined) {
      ch.palette = palette;
      ch.repeat = repeat ?? 0;
    }
    // The server's remembered seat is not followed into the wrong Area, nor
    // out of bed: where a grouped or sleeping agent sits is decided here.
    if (
      seatId !== undefined &&
      seatId !== ch.seatId &&
      !ch.inBed &&
      !this.isBedSeat(seatId) &&
      !this.seatInWrongZone(seatId, ch.zone)
    ) {
      const seat = this.seats.get(seatId);
      if (seat && !seat.assigned) this.reassignSeat(agentId, seatId);
    }
  }

  /** Give an agent a new look (its character moved in the list); its sub-agents wear it too. */
  setAgentLook(agentId: number, palette: number, repeat: number): void {
    for (const ch of this.characters.values()) {
      if (ch.id === agentId || (ch.isSubagent && ch.parentAgentId === agentId)) {
        ch.palette = palette;
        ch.repeat = repeat;
      }
    }
  }

  /** Whether a seat sits in a bedroom Area (see BEDROOM_AREA_LABELS). */
  private isBedSeat(seatId: string | null | undefined): boolean {
    if (!seatId) return false;
    const label = this.seatZone(seatId);
    return label !== null && BEDROOM_AREA_LABELS.includes(label.trim().toLowerCase());
  }

  /** A free seat in the Area labelled `zone` (a PC seat first), or null. */
  private freeSeatInZone(zone: string): string | null {
    const free: string[] = [];
    for (const [uid, seat] of this.seats) {
      if (!seat.assigned && this.seatZone(uid) === zone) free.push(uid);
    }
    return this.pickFromSeats(free);
  }

  /**
   * Whether an agent of project group `zone` should give up a remembered seat.
   * With a group: any seat outside its own Area — another group's, or no
   * Area at all — while its own Area has room. Without a group: a seat in
   * some group's Area. Bedroom seats are never "wrong".
   */
  private seatInWrongZone(seatId: string, zone: string | undefined): boolean {
    if (this.isBedSeat(seatId)) return false;
    const label = this.seatZone(seatId);
    if (!zone) return label !== null && this.zoneLabels.has(label);
    if (label === zone) return false;
    return this.freeSeatInZone(zone) !== null;
  }

  /**
   * Walk an agent that has a project group back to its own Area when it sits
   * elsewhere and a seat there is free. Called whenever the agent starts
   * working, so a seat picked up along the way (a full Area at the time, a
   * seat remembered from before it had a group) does not stick. Sleepers,
   * sub-agents and teammates (who sit by their lead) are left alone.
   */
  regroupAgent(agentId: number): void {
    const ch = this.characters.get(agentId);
    if (!ch || !ch.zone || ch.isSubagent || ch.leadAgentId !== undefined || ch.inBed) return;
    if (ch.seatId && this.seatZone(ch.seatId) === ch.zone) return;
    const seat = this.freeSeatInZone(ch.zone);
    if (seat) this.reassignSeat(agentId, seat);
  }

  /** The agent's project group changed (a title rule and a renamed chat):
   *  remember it; regroupAgent moves the agent once it starts working.
   *  An empty string clears the group. */
  setAgentZone(agentId: number, zone: string): void {
    const ch = this.characters.get(agentId);
    if (!ch) return;
    ch.zone = zone || undefined;
    if (zone) this.zoneLabels.add(zone);
  }

  /** The link that opens an agent's session in its CLI's own app. */
  setAgentLink(agentId: number, link: string | undefined): void {
    const ch = this.characters.get(agentId);
    if (ch) ch.link = link;
  }

  /** The conversation title drawn on an agent's label (undefined clears it). */
  setAgentTitle(agentId: number, title: string | undefined): void {
    const ch = this.characters.get(agentId);
    if (ch) ch.title = title;
  }

  /**
   * A turn started from `from`'s message ('' = the user's prompt). Whether it is
   * work or a report is the server's call (agentStatus.workFrom, which arrives with
   * it): work is carried over as a note (applyWorkFrom → assignWork); a report only
   * flies the envelope. The note goes back, onto the giver's review tray, when the
   * server says the work closed (applyWorkFrom → returnWork).
   */
  receiveMail(agentId: number, from: string): void {
    const ch = this.characters.get(agentId);
    if (!ch) return;
    receiveMail(ch, from);
    if (!from) return;
    const isWork = (this.workFromById.get(agentId) ?? []).some(
      (g) => g.trim().toLowerCase() === from.trim().toLowerCase(),
    );
    if (isWork) return; // assignWork carries it over
    const sender = findMailSender(this.characters.values(), from, agentId);
    if (sender) this.dropCarriedNotes(ch, sender); // a report quicker than the walk
    flyMail(ch, sender);
  }

  /** `ch` was given work by `giver`: the giver walks a note in its colour over to
   *  `ch`'s desk (asleep, not here, or with a long queue: at once, with the envelope;
   *  'visit' mode: `ch` walks over to the giver instead). */
  private assignWork(ch: Character, giver: string): void {
    const sender = findMailSender(this.characters.values(), giver, ch.id);
    this.refreshDeskSpot(ch);
    if (sender) this.refreshDeskSpot(sender);
    const { note } = mailHandover(ch, giver, null);
    const mode = getMailMode();
    if (mode === 'carry' && sender && this.canWalkMail(sender)) {
      const queued = (sender.mailRun?.length ?? 0) + (sender.mailVisit ? 1 : 0);
      if (queued < MAIL_RUN_MAX) {
        sender.mailRun = [...(sender.mailRun ?? []), { receiverId: ch.id, note }];
        if (!sender.mailVisit) this.startNextMailErrand(sender);
        return;
      }
    }
    layNote(ch, note);
    flyMail(ch, sender);
    if (mode === 'visit' && sender && this.canWalkMail(ch)) {
      const tile = this.besideFor(ch, sender);
      if (tile) ch.mailVisit = { ...tile, waitSec: MAIL_VISIT_WAIT_SEC, arrived: false };
    }
  }

  /** Notes `walker` is still carrying to `to` land on `to`'s desk at once. */
  private dropCarriedNotes(walker: Character, to: Character): void {
    const visit = walker.mailVisit;
    if (visit?.errand?.receiverId === to.id) {
      layNote(to, visit.errand.note);
      visit.errand = undefined;
    }
    if (walker.mailRun?.some((e) => e.receiverId === to.id)) {
      for (const e of walker.mailRun) if (e.receiverId === to.id) layNote(to, e.note);
      walker.mailRun = walker.mailRun.filter((e) => e.receiverId !== to.id);
    }
  }

  /** `ch`'s work from `giver` closed: its note goes back onto the giver's review
   *  tray, carried over by `ch` (or at once, as everywhere else). */
  private returnWork(ch: Character, giver: string): void {
    const target = findMailSender(this.characters.values(), giver, ch.id);
    if (target) this.dropCarriedNotes(target, ch); // still on its way here: land it first
    const work = ch.deskNotes?.find(
      (n) => n.kind === 'work' && n.from.trim().toLowerCase() === giver.trim().toLowerCase(),
    );
    if (!work) return;
    if (!target) {
      takeNote(ch, work.id);
      return;
    }
    this.refreshDeskSpot(target);
    const review = reviewNoteOf(work);
    if (getMailMode() === 'carry' && this.canWalkMail(ch)) {
      const queued = (ch.mailRun?.length ?? 0) + (ch.mailVisit ? 1 : 0);
      if (queued < MAIL_RUN_MAX) {
        ch.mailRun = [...(ch.mailRun ?? []), { receiverId: target.id, note: review, takeId: work.id }];
        if (!ch.mailVisit) this.startNextMailErrand(ch);
        return;
      }
    }
    takeNote(ch, work.id);
    layNote(target, review);
    flyMail(target, ch);
  }

  /** Can walk an errand now: a main agent, awake and up, not mid spawn effect. */
  private canWalkMail(ch: Character): boolean {
    return !ch.isSubagent && !ch.sleeping && !ch.inBed && !ch.matrixEffect;
  }

  /** The walker's next note: off to the tile beside its receiver (picking a returned
   *  note up off its own desk as it sets off). One it can't reach is handed over
   *  at once, and so is one for a receiver no longer here (dropped). */
  private startNextMailErrand(walker: Character): void {
    for (let errand = walker.mailRun?.shift(); errand; errand = walker.mailRun?.shift()) {
      const receiver = this.characters.get(errand.receiverId);
      if (errand.takeId !== undefined) takeNote(walker, errand.takeId);
      if (!receiver) continue;
      const tile = this.canWalkMail(walker) ? this.besideFor(walker, receiver) : null;
      if (!tile) {
        this.refreshDeskSpot(receiver);
        layNote(receiver, errand.note);
        flyMail(receiver, walker);
        continue;
      }
      walker.mailVisit = { ...tile, waitSec: MAIL_VISIT_WAIT_SEC, arrived: false, errand };
      return;
    }
  }

  /** Each frame: a walker at its receiver lays the note; one done goes on to the next. */
  private tickMailErrands(ch: Character): void {
    const visit = ch.mailVisit;
    if (visit?.arrived && visit.errand) {
      const receiver = this.characters.get(visit.errand.receiverId);
      if (receiver) {
        this.refreshDeskSpot(receiver);
        layNote(receiver, visit.errand.note);
      }
      visit.errand = undefined;
    }
    if (!ch.mailVisit && ch.mailRun?.length) this.startNextMailErrand(ch);
  }

  /** The reachable tile beside `target`'s chair or the desk in front of it (or beside
   *  `target` itself when it has no seat) with the shortest walk for `walker`, facing
   *  it: work goes to the desk, wherever its owner has wandered off to. */
  private besideFor(
    walker: Character,
    target: Character,
  ): { col: number; row: number; dir: Direction } | null {
    const seat = target.seatId ? this.seats.get(target.seatId) : undefined;
    // Beside the chair or beside the desk it faces (its front too): the nearest.
    const spots = seat
      ? [
          ...besideTiles({ col: seat.seatCol, row: seat.seatRow }),
          ...besideTiles(deskTileOf(seat)),
        ]
      : besideTiles({ col: target.tileCol, row: target.tileRow });
    let best: { col: number; row: number; dir: Direction; steps: number } | null = null;
    this.withOwnSeatUnblocked(walker, () => {
      for (const t of spots) {
        if (seat && t.col === seat.seatCol && t.row === seat.seatRow) continue; // the chair itself
        if (!isWalkable(t.col, t.row, this.tileMap, this.blockedTiles)) continue;
        const here = t.col === walker.tileCol && t.row === walker.tileRow;
        const steps = here
          ? 0
          : findPath(walker.tileCol, walker.tileRow, t.col, t.row, this.tileMap, this.blockedTiles)
              .length;
        if (!here && steps === 0) continue;
        if (!best || steps < best.steps) best = { ...t, steps };
      }
    });
    const found = best as { col: number; row: number; dir: Direction; steps: number } | null;
    return found ? { col: found.col, row: found.row, dir: found.dir } : null;
  }

  /** Where `ch`'s desk notes lie: on the desk its seat faces, in front of whatever is
   *  drawn there (a big table sorts by its own bottom edge, rows below this tile). */
  private refreshDeskSpot(ch: Character): void {
    const seat = ch.seatId ? this.seats.get(ch.seatId) : undefined;
    if (!seat) return;
    const desk = deskTileOf(seat);
    const x = desk.col * TILE_SIZE + TILE_SIZE / 2 + MAIL_NOTE_SIDE_PX;
    const y = desk.row * TILE_SIZE + TILE_SIZE / 2 - MAIL_NOTE_RISE_PX;
    let zY = (desk.row + 1) * TILE_SIZE + MAIL_NOTE_Z_LIFT;
    for (const f of this.furniture) {
      const w = f.sprite[0]?.length ?? 0;
      if (x >= f.x && x < f.x + w && y >= f.y && y < f.y + f.sprite.length) {
        zY = Math.max(zY, f.zY + MAIL_NOTE_Z_LIFT);
      }
    }
    ch.deskSpot = { x, y, zY };
  }

  /** Team agents with a desk of their own (zones.json deskSleepZones): they sit at it
   *  when idle instead of wandering. The whole list (existingAgents) ... */
  private deskAgentIds = new Set<number>();
  setDeskAgents(ids: number[]): void {
    this.deskAgentIds = new Set(ids);
  }
  /** ... and one agent at a time (every agentStatus says). */
  setAgentStayAtDesk(id: number, stay: boolean): void {
    if (stay) this.deskAgentIds.add(id);
    else this.deskAgentIds.delete(id);
  }

  /** Work other sessions handed each agent that it hasn't answered (the server's
   *  account, givers' names): its label says "from …" while any is open. */
  private workFromById = new Map<number, string[]>();
  /** Agents whose desk notes are to be rebuilt from that account (after a page load). */
  private restoreNotesFor = new Set<number>();
  setAgentWorkFrom(id: number, givers: string[], restoreNotes = false): void {
    this.workFromById.set(id, givers);
    if (restoreNotes) this.restoreNotesFor.add(id);
  }

  /** Each frame: the agent's open work, and (once, after a page load) a note on its
   *  desk for each giver whose note isn't there yet. */
  private applyWorkFrom(ch: Character): void {
    const now = this.workFromById.get(ch.id);
    const before = ch.workFrom;
    ch.workFrom = now;
    // Work just given: carried over. Work just closed (answered, the turn over): back.
    // No account before = none open (an agent that arrived after the page loaded,
    // whose first status already carries work).
    if (now && before !== now && !this.restoreNotesFor.has(ch.id)) {
      const key = (g: string) => g.trim().toLowerCase();
      const was = new Set((before ?? []).map(key));
      const open = new Set(now.map(key));
      for (const giver of now) if (!was.has(key(giver))) this.assignWork(ch, giver);
      for (const giver of before ?? []) if (!open.has(key(giver))) this.returnWork(ch, giver);
    }
    if (!this.restoreNotesFor.has(ch.id)) return;
    this.restoreNotesFor.delete(ch.id);
    this.refreshDeskSpot(ch);
    for (const giver of ch.workFrom ?? []) {
      const there = ch.deskNotes?.some(
        (n) => n.kind === 'work' && n.from.trim().toLowerCase() === giver.trim().toLowerCase(),
      );
      if (!there) layNote(ch, mailHandover(ch, giver, null).note);
    }
  }

  /** The agent's turn ended: its "from" label goes, and review notes it read go. */
  endMailTurn(agentId: number): void {
    const ch = this.characters.get(agentId);
    if (ch) endMailTurn(ch);
  }

  /**
   * The server says this agent has been idle past its sleep threshold. Its
   * label reads "Zzz" at once; when the layout has a bedroom Area with a free
   * seat it also walks there and rests until woken. Safe to call repeatedly:
   * the decision is made from the seat the agent actually holds, so a sleeper
   * whose bed disappeared (a layout edit) is sent to bed again. `atDesk`
   * (zones the user keeps at their desks): "Zzz" in its own seat, no bed; one
   * already in bed walks back to a seat of its zone.
   */
  sleepAgent(agentId: number, atDesk = false): void {
    const ch = this.characters.get(agentId);
    if (!ch || ch.isSubagent) return;
    ch.sleeping = true;
    ch.drowsy = false;
    if (atDesk) {
      if (!ch.seatId || this.isBedSeat(ch.seatId) || this.seatInWrongZone(ch.seatId, ch.zone)) {
        const seat = this.findFreeSeat(ch.directoryName, ch.zone);
        if (seat && !this.isBedSeat(seat)) this.reassignSeat(agentId, seat);
      }
      ch.inBed = false;
      ch.homeSeatId = undefined;
      ch.seatTimer = SLEEPING_SEAT_TIMER_SEC;
      return;
    }
    if (this.isBedSeat(ch.seatId)) {
      ch.inBed = true;
      ch.seatTimer = SLEEPING_SEAT_TIMER_SEC;
      return;
    }
    ch.inBed = false;
    let bed: string | null = null;
    for (const [uid, seat] of this.seats) {
      if (!seat.assigned && this.isBedSeat(uid)) {
        bed = uid;
        break;
      }
    }
    if (!bed) return;
    ch.homeSeatId = ch.seatId;
    ch.inBed = true;
    this.reassignSeat(agentId, bed);
    ch.seatTimer = SLEEPING_SEAT_TIMER_SEC;
  }

  /** Idle past most of the sleep threshold: the agent yawns now and then
   *  (characters.ts) until it sleeps or works again. */
  setAgentDrowsy(agentId: number): void {
    const ch = this.characters.get(agentId);
    if (!ch || ch.isSubagent || ch.sleeping || ch.isActive) return;
    ch.drowsy = true;
  }

  /** An agent is working again: clear "Zzz" and walk it back to the seat it left for bed. */
  wakeAgent(agentId: number): void {
    const ch = this.characters.get(agentId);
    if (ch) ch.drowsy = false;
    if (!ch || !ch.sleeping) return;
    ch.sleeping = false;
    if (!ch.inBed) return;
    ch.inBed = false;
    ch.seatTimer = 0;
    const home = ch.homeSeatId;
    ch.homeSeatId = undefined;
    const homeSeat = home ? this.seats.get(home) : undefined;
    if (home && homeSeat && !homeSeat.assigned && !this.seatInWrongZone(home, ch.zone)) {
      if (home !== ch.seatId) this.reassignSeat(agentId, home);
      return;
    }
    // No seat to go back to (it was taken, it is gone, or the agent was
    // already in bed when the office loaded): pick one as a new arrival would,
    // rather than work from the bed.
    if (this.isBedSeat(ch.seatId)) {
      const seat = this.findFreeSeat(ch.directoryName, ch.zone);
      if (seat && !this.isBedSeat(seat)) this.reassignSeat(agentId, seat);
    }
  }

  /** Reassign an agent from their current seat to a new seat */
  reassignSeat(agentId: number, seatId: string): void {
    const ch = this.characters.get(agentId);
    if (!ch) return;
    // Unassign old seat
    if (ch.seatId) {
      const old = this.seats.get(ch.seatId);
      if (old) old.assigned = false;
    }
    // Assign new seat
    const seat = this.seats.get(seatId);
    if (!seat || seat.assigned) return;
    seat.assigned = true;
    ch.seatId = seatId;
    // Pathfind to new seat (unblock own seat tile for this query)
    const path = this.withOwnSeatUnblocked(ch, () =>
      findPath(ch.tileCol, ch.tileRow, seat.seatCol, seat.seatRow, this.tileMap, this.blockedTiles),
    );
    if (path.length > 0) {
      ch.path = path;
      ch.moveProgress = 0;
      ch.state = CharacterState.WALK;
      ch.frame = 0;
      ch.frameTimer = 0;
    } else {
      // Already at seat or no path — sit down
      ch.state = CharacterState.TYPE;
      ch.dir = seat.facingDir;
      ch.frame = 0;
      ch.frameTimer = 0;
      if (!ch.isActive) {
        ch.seatTimer = INACTIVE_SEAT_TIMER_MIN_SEC + Math.random() * INACTIVE_SEAT_TIMER_RANGE_SEC;
      }
    }
  }

  /**
   * Move a just-linked teammate to the free seat closest to its lead, so teams
   * cluster. Only moves when that seat is strictly closer than the teammate's
   * current one — a teammate created as a plain external agent (seated by an
   * arbitrary findFreeSeat) and tagged as a teammate only after tag discovery
   * would otherwise keep its arbitrary seat, unlike an inline teammate seated
   * next to the lead at creation.
   */
  private reseatNextToLead(teammateId: number, leadId: number): void {
    const teammate = this.characters.get(teammateId);
    const lead = this.characters.get(leadId);
    if (!teammate || !lead) return;
    const anchorAt = anchorTile(lead, this.seats);
    if (!anchorAt) return;
    const target = closestFreeSeat(this.seats, anchorAt.col, anchorAt.row);
    if (!target || target === teammate.seatId) return;
    const targetSeat = this.seats.get(target)!;
    const targetDist =
      Math.abs(targetSeat.seatCol - anchorAt.col) + Math.abs(targetSeat.seatRow - anchorAt.row);
    const currentSeat = teammate.seatId ? this.seats.get(teammate.seatId) : undefined;
    const currentDist = currentSeat
      ? Math.abs(currentSeat.seatCol - anchorAt.col) + Math.abs(currentSeat.seatRow - anchorAt.row)
      : Infinity;
    if (targetDist < currentDist) {
      this.reassignSeat(teammateId, target);
    }
  }

  /** Send an agent back to their currently assigned seat */
  sendToSeat(agentId: number): void {
    const ch = this.characters.get(agentId);
    if (!ch || !ch.seatId) return;
    const seat = this.seats.get(ch.seatId);
    if (!seat) return;
    const path = this.withOwnSeatUnblocked(ch, () =>
      findPath(ch.tileCol, ch.tileRow, seat.seatCol, seat.seatRow, this.tileMap, this.blockedTiles),
    );
    if (path.length > 0) {
      ch.path = path;
      ch.moveProgress = 0;
      ch.state = CharacterState.WALK;
      ch.frame = 0;
      ch.frameTimer = 0;
    } else {
      // Already at seat — sit down
      ch.state = CharacterState.TYPE;
      ch.dir = seat.facingDir;
      ch.frame = 0;
      ch.frameTimer = 0;
      if (!ch.isActive) {
        ch.seatTimer = INACTIVE_SEAT_TIMER_MIN_SEC + Math.random() * INACTIVE_SEAT_TIMER_RANGE_SEC;
      }
    }
  }

  /** Walk an agent to an arbitrary walkable tile (right-click command) */
  walkToTile(agentId: number, col: number, row: number): boolean {
    const ch = this.characters.get(agentId);
    if (!ch || ch.isSubagent) return false;
    if (!isWalkable(col, row, this.tileMap, this.blockedTiles)) {
      // Also allow walking to own seat tile (blocked for others but not self)
      const key = this.ownSeatKey(ch);
      if (!key || key !== `${col},${row}`) return false;
    }
    const path = this.withOwnSeatUnblocked(ch, () =>
      findPath(ch.tileCol, ch.tileRow, col, row, this.tileMap, this.blockedTiles),
    );
    if (path.length === 0) return false;
    ch.path = path;
    ch.moveProgress = 0;
    ch.state = CharacterState.WALK;
    ch.frame = 0;
    ch.frameTimer = 0;
    return true;
  }

  /** Create a sub-agent character with the parent's palette. Returns the sub-agent ID. */
  addSubagent(parentAgentId: number, parentToolId: string): number {
    const key = `${parentAgentId}:${parentToolId}`;
    if (this.subagentIdMap.has(key)) return this.subagentIdMap.get(key)!;

    const id = this.nextSubagentId--;
    const parentCh = this.characters.get(parentAgentId);
    const palette = parentCh ? parentCh.palette : 0;
    const repeat = parentCh ? parentCh.repeat : 0;

    // Spawn on the free walkable tile closest to the parent's seat (or to the
    // parent, when it has none) — where the helper will stay.
    const home = anchorTile(parentCh, this.seats) ?? { col: 0, row: 0 };
    let spawn = home;
    if (this.walkableTiles.length > 0) {
      spawn =
        this.closestTile(this.takenTiles({ plus: home }), ringsAround(home)) ??
        this.walkableTiles[0];
    }

    const ch = createCharacter(id, palette, null, null, repeat);
    ch.x = spawn.col * TILE_SIZE + TILE_SIZE / 2;
    ch.y = spawn.row * TILE_SIZE + TILE_SIZE / 2;
    ch.tileCol = spawn.col;
    ch.tileRow = spawn.row;
    // Face the same direction as the parent agent
    ch.dir = this.helperFacing(parentCh) ?? ch.dir;
    ch.isSubagent = true;
    ch.parentAgentId = parentAgentId;
    const spot = this.resyncSubagentSpots.get(key);
    if (spot) {
      // Re-created by a resync replay: it never left, so no spawn effect.
      this.resyncSubagentSpots.delete(key);
      Object.assign(ch, spot);
    } else {
      startMatrixEffect(ch, 'spawn');
    }
    this.characters.set(id, ch);

    this.subagentIdMap.set(key, id);
    this.subagentMeta.set(id, { parentAgentId, parentToolId });
    return id;
  }

  /** Remove a specific sub-agent character and free its seat */
  removeSubagent(parentAgentId: number, parentToolId: string): void {
    const key = `${parentAgentId}:${parentToolId}`;
    const id = this.subagentIdMap.get(key);
    if (id === undefined) return;

    const ch = this.characters.get(id);
    if (ch) {
      if (ch.matrixEffect === 'despawn') {
        // Already despawning — just clean up maps
        this.subagentIdMap.delete(key);
        this.subagentMeta.delete(id);
        return;
      }
      if (ch.seatId) {
        const seat = this.seats.get(ch.seatId);
        if (seat) seat.assigned = false;
      }
      // Start despawn animation — keep character in map for rendering
      startMatrixEffect(ch, 'despawn');
      ch.bubbleType = null;
    }
    // Clean up tracking maps immediately so keys don't collide
    this.subagentIdMap.delete(key);
    this.subagentMeta.delete(id);
    this.forgetSelection(id);
  }

  /**
   * Drop every sub-agent at once, without despawn effects, ahead of a resync
   * snapshot. The snapshot replays the spawns that are still live, and each
   * comes back on the spot it left (see addSubagent); the rest were missed
   * clears and don't return.
   */
  detachSubagentsForResync(): void {
    this.resyncSubagentSpots.clear();
    for (const [key, id] of this.subagentIdMap) {
      const ch = this.characters.get(id);
      if (ch && ch.matrixEffect !== 'despawn') {
        const { x, y, tileCol, tileRow, dir } = ch;
        this.resyncSubagentSpots.set(key, { x, y, tileCol, tileRow, dir });
      }
      if (ch?.seatId) {
        const seat = this.seats.get(ch.seatId);
        if (seat) seat.assigned = false;
      }
      this.characters.delete(id);
      this.forgetSelection(id);
    }
    this.subagentIdMap.clear();
    this.subagentMeta.clear();
  }

  /** Remove all sub-agents belonging to a parent agent */
  removeAllSubagents(parentAgentId: number): void {
    const toRemove: string[] = [];
    for (const [key, id] of this.subagentIdMap) {
      const meta = this.subagentMeta.get(id);
      if (meta && meta.parentAgentId === parentAgentId) {
        const ch = this.characters.get(id);
        if (ch) {
          if (ch.matrixEffect === 'despawn') {
            // Already despawning — just clean up maps
            this.subagentMeta.delete(id);
            toRemove.push(key);
            continue;
          }
          if (ch.seatId) {
            const seat = this.seats.get(ch.seatId);
            if (seat) seat.assigned = false;
          }
          // Start despawn animation
          startMatrixEffect(ch, 'despawn');
          ch.bubbleType = null;
        }
        this.subagentMeta.delete(id);
        this.forgetSelection(id);
        toRemove.push(key);
      }
    }
    for (const key of toRemove) {
      this.subagentIdMap.delete(key);
    }
  }

  /** Look up the sub-agent character ID for a given parent+toolId, or null */
  getSubagentId(parentAgentId: number, parentToolId: string): number | null {
    return this.subagentIdMap.get(`${parentAgentId}:${parentToolId}`) ?? null;
  }

  setAgentActive(id: number, active: boolean): void {
    const ch = this.characters.get(id);
    if (ch) {
      const turnEnded = !active && ch.isActive;
      ch.isActive = active;
      // Only a turn that just ended stands the agent up: one already at rest
      // (restored, or told again on a reconnect) keeps resting.
      if (turnEnded) {
        // Sentinel -1: signals turn just ended, skip next seat rest timer.
        // Prevents the WALK handler from setting a 2-4 min rest on arrival.
        ch.seatTimer = -1;
        // A walk to take mail goes on (mail.ts): a quick reply must not cut it short.
        if (!ch.mailVisit) {
          ch.path = [];
          ch.moveProgress = 0;
        }
      }
      this.rebuildFurnitureInstances();
    }
  }

  /** Start an agent at rest: not working, and seated for a usual rest when it has a chair
   *  (then it gets up and wanders); without one it stands at once. */
  restAgent(id: number): void {
    const ch = this.characters.get(id);
    if (!ch) return;
    ch.isActive = false;
    if (ch.seatId && ch.state === CharacterState.TYPE) restInChair(ch);
    else ch.seatTimer = 0;
    this.rebuildFurnitureInstances();
  }

  /**
   * The PCs whose seat has an agent working at it: active, sitting in that
   * seat and typing. Walking to the seat, resting there between turns, or
   * standing beside it does not count.
   */
  private litWorkstations(): Set<string> {
    const lit = new Set<string>();
    for (const ch of this.characters.values()) {
      if (!ch.isActive || !ch.seatId || ch.state !== CharacterState.TYPE || ch.matrixEffect) {
        continue;
      }
      const seat = this.seats.get(ch.seatId);
      if (!seat || ch.tileCol !== seat.seatCol || ch.tileRow !== seat.seatRow) continue;
      const pc = this.seatWorkstations.get(ch.seatId);
      if (pc) lit.add(pc);
    }
    return lit;
  }

  /** The Cat theme's floor toys, cached per layout and theme art (layout/catToys.ts). */
  private catToyCache: { furniture: unknown; tiles: unknown; theme: number; toys: CatToy[] } | null =
    null;

  /** The floor toys lying about (none unless the theme draws toys). */
  private catToys(): CatToy[] {
    const { furniture, tiles } = this.layout;
    const theme = themeFurnitureVersion();
    const cache = this.catToyCache;
    if (cache && cache.furniture === furniture && cache.tiles === tiles && cache.theme === theme) {
      return cache.toys;
    }
    const kinds = themeVariants(CAT_TOY_ART_PREFIX.slice(0, -1));
    const toys = placeCatToys(this.layout, furniture, getCatalogEntry, kinds);
    this.catToyCache = { furniture, tiles, theme, toys };
    return toys;
  }

  /** The toys as furniture to draw: flat on the floor, under anyone walking over them. */
  private catToyInstances(): FurnitureInstance[] {
    return this.catToys().flatMap((toy) => {
      const sprite = themeArt(toy.kind);
      if (!sprite) return [];
      const x = toy.col * TILE_SIZE + Math.floor((TILE_SIZE - (sprite[0]?.length ?? 0)) / 2);
      const y = (toy.row + 1) * TILE_SIZE - sprite.length;
      return [{ sprite, x, y, zY: toy.row * TILE_SIZE }];
    });
  }

  /** Cat spots, cached per layout and toys (catBehaviour.ts). */
  private catSpotCache: { furniture: unknown; blocked: unknown; toys: unknown; spots: CatSpot[] } | null =
    null;

  /** What idle cats can do this frame: the spots by their things, and which are taken. */
  private catContext(): CatContext {
    const furniture = this.layout.furniture;
    const toys = this.catToys();
    if (
      !this.catSpotCache ||
      this.catSpotCache.furniture !== furniture ||
      this.catSpotCache.blocked !== this.blockedTiles ||
      this.catSpotCache.toys !== toys
    ) {
      // A toy is a 1x1 thing to sit by, like a pot.
      const things: PlacedFurniture[] = [
        ...furniture,
        ...toys.map((t) => ({ uid: `toy-${t.col}-${t.row}`, type: CAT_TOY_TYPE, col: t.col, row: t.row })),
      ];
      const footprint = (type: string) =>
        type === CAT_TOY_TYPE ? { footprintW: 1, footprintH: 1 } : getCatalogEntry(type);
      // In the karaoke room only spots in plain view: not against the wall
      // (a cat by the TV or a speaker looked like it stood on the wall) and not
      // behind furniture.
      const spots = catSpots(
        things,
        footprint,
        (col, row) =>
          isWalkable(col, row, this.tileMap, this.blockedTiles) &&
          (!onKaraokeTile(col, row) || karaokeSpot(col, row)),
      );
      this.catSpotCache = { furniture, blocked: this.blockedTiles, toys, spots };
    }
    const taken = new Set<string>();
    for (const other of this.characters.values()) {
      taken.add(`${other.tileCol},${other.tileRow}`);
      if (other.catSpot) taken.add(`${other.catSpot.col},${other.catSpot.row}`);
    }
    return {
      spots: this.catSpotCache.spots,
      taken: (spot) => taken.has(`${spot.col},${spot.row}`),
    };
  }

  /** Rebuild furniture instances with auto-state applied (a working agent's PC turns ON) */
  private rebuildFurnitureInstances(lit = this.litWorkstations()): void {
    this.litPcs = lit;
    if (lit.size === 0) {
      this.furniture = [
        ...layoutToFurnitureInstances(this.layout.furniture),
        ...this.catToyInstances(),
      ];
      return;
    }

    // Build modified furniture list with auto-state and animation applied
    const animFrame = Math.floor(this.furnitureAnimTimer / FURNITURE_ANIM_INTERVAL_SEC);
    // A type with no ON state in the catalog may get one from the theme
    // (<TYPE>_ON_<n>, e.g. the Cat theme's meeting-table laptop opening on a game).
    const themeArtOf = new Map<string, string>();
    const modifiedFurniture: PlacedFurniture[] = this.layout.furniture.map((item) => {
      if (!lit.has(item.uid)) return item;
      let onType = getOnStateType(item.type);
      if (onType === item.type) {
        const key = `${item.type.split(':')[0]}_ON_${(animFrame % THEME_ON_FRAMES) + 1}`;
        if (themeVariants(key).length > 0 || themeArt(key)) themeArtOf.set(item.uid, key);
        return item;
      }
      // Check if the on-state type has animation frames
      const frames = getAnimationFrames(onType);
      if (frames && frames.length > 1) onType = frames[animFrame % frames.length];
      return { ...item, type: onType };
    });

    this.furniture = [
      ...layoutToFurnitureInstances(modifiedFurniture, themeArtOf),
      ...this.catToyInstances(),
    ];
  }

  setAgentTool(id: number, tool: string | null): void {
    const ch = this.characters.get(id);
    if (ch) {
      ch.currentTool = tool;
    }
  }

  showPermissionBubble(id: number): void {
    const ch = this.characters.get(id);
    if (ch) {
      ch.bubbleType = 'permission';
      ch.bubbleTimer = 0;
    }
  }

  clearPermissionBubble(id: number): void {
    const ch = this.characters.get(id);
    if (ch && ch.bubbleType === 'permission') {
      ch.bubbleType = null;
      ch.bubbleTimer = 0;
    }
  }

  showWaitingBubble(id: number, awaitingInput = false): void {
    const ch = this.characters.get(id);
    if (ch) {
      ch.bubbleType = 'waiting';
      ch.waitingAwaitingInput = awaitingInput;
      ch.bubbleTimer = WAITING_BUBBLE_DURATION_SEC;
    }
  }

  /** Dismiss bubble on click — permission: instant, waiting: quick fade */
  dismissBubble(id: number): void {
    const ch = this.characters.get(id);
    if (!ch || !ch.bubbleType) return;
    if (ch.bubbleType === 'permission') {
      ch.bubbleType = null;
      ch.bubbleTimer = 0;
    } else if (ch.bubbleType === 'waiting') {
      // Trigger immediate fade (0.3s remaining)
      ch.bubbleTimer = Math.min(ch.bubbleTimer, DISMISS_BUBBLE_FAST_FADE_SEC);
    }
  }

  // ── Pets ──────────────────────────────────────────────────────

  /**
   * Add a pet to the live runtime. Spawns at a uniformly-random walkable tile.
   * Mirror in `this.layout.pets` so debounced saveLayout serialises the roster.
   * Bounds-checks petType against the loaded sprite count to defend against stale layouts.
   */
  addPet(placedPet: PlacedPet): void {
    // Defensive guards (upstream 5e6c0a0)
    if (
      typeof placedPet.id !== 'string' ||
      placedPet.id.length === 0 ||
      placedPet.id.length > MAX_PET_ID_LENGTH
    ) {
      return;
    }
    if (
      !Number.isInteger(placedPet.petType) ||
      placedPet.petType < 0 ||
      placedPet.petType >= getPetCount()
    ) {
      return;
    }
    if (this.pets.some((p) => p.id === placedPet.id)) return; // de-dupe
    if (this.walkableTiles.length === 0) return; // no spawn space — silently drop

    const spawn = this.walkableTiles[Math.floor(Math.random() * this.walkableTiles.length)];
    const pet = createPet(placedPet.id, placedPet.petType, spawn.col, spawn.row);
    pet.name = getPetName(placedPet.petType);
    this.pets.push(pet);
    this.syncLayoutPets();
  }

  /** Remove a pet by id. Idempotent. */
  removePet(id: string): void {
    const before = this.pets.length;
    this.pets = this.pets.filter((p) => p.id !== id);
    if (this.pets.length !== before) {
      this.syncLayoutPets();
    }
  }

  /** Shallow snapshot for external consumers (renderer, hooks). */
  getPets(): Pet[] {
    return this.pets.slice();
  }

  /** Unique petType values currently placed. Used by the Pets toolbar to mark active rows. */
  getActivePetTypes(): number[] {
    const seen = new Set<number>();
    for (const p of this.pets) seen.add(p.petType);
    return Array.from(seen);
  }

  /**
   * Hit-test pets at a pixel world position. Sorts back-to-front (largest y wins on tie)
   * so the visually-frontmost pet receives the click.
   * Returns the pet id or null.
   */
  getPetAt(worldX: number, worldY: number): string | null {
    const ordered = this.pets.slice().sort((a, b) => b.y - a.y);
    for (const pet of ordered) {
      const left = pet.x - PET_HIT_HALF_WIDTH;
      const right = pet.x + PET_HIT_HALF_WIDTH;
      const top = pet.y - PET_HIT_HEIGHT;
      const bottom = pet.y;
      if (worldX >= left && worldX <= right && worldY >= top && worldY <= bottom) {
        return pet.id;
      }
    }
    return null;
  }

  /** Show the heart bubble on a pet for WAITING_BUBBLE_DURATION_SEC. */
  showPetBubble(petId: string): void {
    const pet = this.pets.find((p) => p.id === petId);
    if (!pet) return;
    pet.bubbleType = 'heart';
    pet.bubbleTimer = WAITING_BUBBLE_DURATION_SEC;
  }

  /** Dismiss the heart bubble on click; collapses timer to a fast fade. */
  dismissPetBubble(petId: string): void {
    const pet = this.pets.find((p) => p.id === petId);
    if (!pet || !pet.bubbleType) return;
    pet.bubbleTimer = Math.min(pet.bubbleTimer, DISMISS_BUBBLE_FAST_FADE_SEC);
  }

  /**
   * Reconcile `this.pets` to match the layout's placed-pet roster.
   * - Pets in layout but not in runtime → spawn via addPet().
   * - Pets in runtime but not in layout → remove.
   * - Pets in both → keep existing runtime state (position, FSM).
   *
   * Called from constructor and rebuildFromLayout. Always runs AFTER walkableTiles
   * is populated.
   */
  private rebuildPetsFromLayout(layout: OfficeLayout): void {
    const placed = layout.pets ?? [];
    const placedIds = new Set(placed.map((p) => p.id));

    // 1. Remove pets no longer in layout
    this.pets = this.pets.filter((p) => placedIds.has(p.id));

    // 2. Add pets that exist in layout but not in runtime
    const existingIds = new Set(this.pets.map((p) => p.id));
    for (const p of placed) {
      if (existingIds.has(p.id)) continue;
      this.addPet(p); // pushes onto this.pets, calls syncLayoutPets()
    }
    // syncLayoutPets() inside addPet keeps this.layout.pets coherent; one final
    // sync handles the removal-only branch where addPet was never called.
    this.syncLayoutPets();
  }

  /**
   * Re-export the current pet roster into `this.layout.pets`. Called only from
   * mutating methods (addPet / removePet / rebuildPetsFromLayout) — NEVER from
   * getLayout(), which runs on every render frame.
   */
  private syncLayoutPets(): void {
    this.layout.pets = this.pets.map((p) => ({ id: p.id, petType: p.petType }));
  }

  setTeamInfo(
    id: number,
    teamName?: string,
    agentName?: string,
    isTeamLead?: boolean,
    leadAgentId?: number,
    teamUsesTmux?: boolean,
  ): void {
    const ch = this.characters.get(id);
    if (!ch) return;
    const wasUnlinked = ch.leadAgentId === undefined;
    ch.teamName = teamName;
    ch.agentName = agentName;
    ch.isTeamLead = isTeamLead;
    ch.leadAgentId = leadAgentId;
    if (teamUsesTmux !== undefined) {
      ch.teamUsesTmux = teamUsesTmux;
    }
    // A teammate is not a headless agent: clicking it focuses its lead's terminal.
    // Adopted sessions are marked headless at creation and only later discovered
    // to be teammates, so drop the mark once the link lands.
    if (leadAgentId !== undefined) {
      ch.isHeadless = false;
    }
    // A teammate discovered only after its plain external session was adopted is
    // linked here, not at creation, so it never went through the seat-next-to-lead
    // path addAgent runs for inline teammates. Cluster it now, once, on first link.
    if (wasUnlinked && leadAgentId !== undefined && !isTeamLead) {
      this.reseatNextToLead(id, leadAgentId);
    }
  }

  /** Mark an agent as headless (adopted, no terminal to focus). */
  setHeadless(id: number, headless: boolean): void {
    const ch = this.characters.get(id);
    if (!ch) return;
    ch.isHeadless = headless;
  }

  setAgentContext(id: number, contextTokens: number, maxContextTokens: number): void {
    const ch = this.characters.get(id);
    if (!ch || contextUsedShare(contextTokens, maxContextTokens) === null) return;
    ch.contextTokens = contextTokens;
    ch.maxContextTokens = maxContextTokens;
    ch.contextReported = true;
  }

  update(dt: number): void {
    // Furniture animation cycling
    const prevFrame = Math.floor(this.furnitureAnimTimer / FURNITURE_ANIM_INTERVAL_SEC);
    this.furnitureAnimTimer += dt;
    const newFrame = Math.floor(this.furnitureAnimTimer / FURNITURE_ANIM_INTERVAL_SEC);
    // A theme switch redraws furniture too (themeFurniture.ts)
    const themeVersion = themeFurnitureVersion();
    if (newFrame !== prevFrame || themeVersion !== this.themeVersion) {
      this.themeVersion = themeVersion;
      this.rebuildFurnitureInstances();
    }

    // The greeter materializes and dematerializes like anyone else, but runs
    // no FSM — it stands where it spawned for as long as the ask is up.
    if (this.greeter) tickBlink(this.greeter, dt, false);
    if (this.greeter && advanceMatrixEffect(this.greeter, dt) === 'despawned') {
      this.greeter = null;
    }

    const toDelete: number[] = [];
    const cat = isCatBehaviour() ? this.catContext() : null;
    for (const ch of this.characters.values()) {
      tickBlink(ch, dt, ch.state === CharacterState.TYPE);
      const effect = advanceMatrixEffect(ch, dt);
      if (effect !== 'none') {
        if (effect === 'despawned') toDelete.push(ch.id);
        continue; // skip normal FSM while the effect is (or just was) active
      }

      if (ch.isSubagent) {
        const lead = ch.parentAgentId !== null ? this.characters.get(ch.parentAgentId) : undefined;
        // Helpers gather around the lead's seat, not the lead: an idle lead
        // wanders, and its helpers should not trail it around the office.
        const home = anchorTile(lead, this.seats) ?? null;
        updateHelper(
          ch,
          dt,
          home,
          this.helperFacing(lead),
          () => (home ? this.helperSpot(ch, home) : null),
          this.tileMap,
          this.blockedTiles,
        );
      } else {
        ch.stayAtDesk = this.deskAgentIds.has(ch.id);
        this.applyWorkFrom(ch);
        // Temporarily unblock own seat so character can pathfind to it
        this.withOwnSeatUnblocked(ch, () =>
          updateCharacter(
            ch,
            dt,
            this.walkableTiles,
            this.seats,
            this.tileMap,
            this.blockedTiles,
            cat,
          ),
        );
        this.tickMailErrands(ch);
      }

      // Tick bubble timer for waiting bubbles
      if (ch.bubbleType === 'waiting') {
        ch.bubbleTimer -= dt;
        if (ch.bubbleTimer <= 0) {
          ch.bubbleType = null;
          ch.bubbleTimer = 0;
        }
      }
    }
    // Remove characters that finished despawn
    for (const id of toDelete) {
      this.characters.delete(id);
      this.forgetAgentState(id);
    }

    // A PC turns on when its agent sits down to work, not when the turn starts.
    const lit = this.litWorkstations();
    if (!sameSet(lit, this.litPcs)) this.rebuildFurnitureInstances(lit);

    // ── Pet FSM ────────────────────────────────────────────────
    for (const pet of this.pets) {
      updatePet(pet, dt, this.walkableTiles, this.characters, this.tileMap, this.blockedTiles);

      // Tick heart bubble timer (mirrors character waiting-bubble pattern)
      if (pet.bubbleType) {
        pet.bubbleTimer -= dt;
        if (pet.bubbleTimer <= 0) {
          pet.bubbleType = null;
          pet.bubbleTimer = 0;
        }
      }
    }
  }

  /** The `saveAgentSeats` payload: palette, hue and seat for every agent worth
   *  restoring. Sub-agents are excluded because they are derived state the
   *  runtime re-materializes, and the greeter never reaches here at all —
   *  it is not in `characters`. */
  getPersistableSeats(): Record<
    number,
    { palette: number; repeat: number; seatId: string | null }
  > {
    const seats: Record<number, { palette: number; repeat: number; seatId: string | null }> = {};
    for (const ch of this.characters.values()) {
      if (ch.isSubagent) continue;
      seats[ch.id] = { palette: ch.palette, repeat: ch.repeat, seatId: ch.seatId };
    }
    return seats;
  }

  /** Everything the renderer draws: the agents plus, while the first-run ask
   *  is up, the consent greeter. This is the ONE place the greeter joins the
   *  agents — every other consumer reads `characters` and gets agents only. */
  getCharacters(): Character[] {
    const chars = Array.from(this.characters.values());
    if (this.greeter) chars.push(this.greeter);
    return chars;
  }

  /** Get character at pixel position (for hit testing). Returns id or null.
   *  Agents only: clicks pass straight through the consent greeter, which is
   *  a prop, not something to select or follow. */
  getCharacterAt(worldX: number, worldY: number): number | null {
    const chars = Array.from(this.characters.values()).sort((a, b) => b.y - a.y);
    for (const ch of chars) {
      // Skip characters that are despawning
      if (ch.matrixEffect === 'despawn') continue;
      // Character sprite is 16x24, anchored bottom-center
      // Apply sitting offset to match visual position
      const sittingOffset = ch.state === CharacterState.TYPE ? CHARACTER_SITTING_OFFSET_PX : 0;
      const anchorY = ch.y + sittingOffset;
      const left = ch.x - CHARACTER_HIT_HALF_WIDTH;
      const right = ch.x + CHARACTER_HIT_HALF_WIDTH;
      const top = anchorY - CHARACTER_HIT_HEIGHT;
      const bottom = anchorY;
      if (worldX >= left && worldX <= right && worldY >= top && worldY <= bottom) {
        return ch.id;
      }
    }
    return null;
  }
}
