// localStorage wrapper. Every access is guarded: private windows, previews and blocked
// storage must not break the game (spec §16: continue in-session and tell the player once).
import { type FloorPuzzle, FLOOR_ORDER } from './puzzle';

export type Phase =
  | 'INTRO' | 'PAID' | 'BLACKOUT' | 'LOCKED' | 'AUTHENTICATED' | 'EXPLORE' | 'INPUT' | 'WARNING'
  | 'TRANSIT' | 'FAIL_REVEAL' | 'GAMEOVER' | 'EXIT' | 'NORMAL_END' | 'SECRET_END' | 'ENCOUNTER';

export interface MemoEntry { id: string; row: string; color: string; type: string; basket: boolean }

export interface SaveData {
  version: 1;
  runId: string;
  seed: number;
  firstRun: boolean;
  generatedFloors: FloorPuzzle[];
  currentFloor: number;
  resumeFloor: number;
  phase: Phase;
  wrongTotal: number;
  warningArmed: boolean;
  hasFailed: boolean;
  flags: {
    bikeUnlocked: boolean;
    paid: boolean;
    receiptAuth: boolean;
    wheelDocked: boolean;
    authenticated: boolean;
    memoUnlocked: boolean;
  };
  memo: Record<string, MemoEntry[]>;
  items: string[];
  savedAt: number;
  /** v2: caretaker encounters survived this night (floor → true) */
  cleared?: Record<string, boolean>;
  /** v2: how many times the caretaker got you (wrong answers or wrong choices) */
  failCount?: number;
}

export interface Settings {
  master: number;
  sfx: number;
  amb: number;
  music: number;
  jumpScare: boolean;
  reduceFlash: boolean;
  subtitles: boolean;
  largeText: boolean;
  /** 'auto' picks the resolution from how fast this device actually draws (v3) */
  quality: 'auto' | 'low' | 'mid' | 'high';
  caretakerHi: boolean;
  /** v3: drag-to-look speed, 0..1 (0.5 = standard) */
  lookSens: number;
  /** v3: slight up-and-down sway while walking */
  headBob: boolean;
  /** v3: touch movement with an analog stick (false = the four buttons) */
  stick: boolean;
  /** v2.2: PC — click captures the mouse to look, A/D step sideways (false = classic: A/D turn, drag to look) */
  pcMouse: boolean;
  /** v4: touch stick left/right = step sideways (false = turn) */
  stickSide: boolean;
  /** v4: vibration on phones and controllers */
  haptics: boolean;
  /** settings revision (v3 resets the graphics choice to 'auto' once) */
  rev?: number;
  /** null = follow the browser language */
  lang: 'ja' | 'en' | null;
  /** the content notice has been shown once */
  warned: boolean;
}

export interface Records { normal: boolean; secret: boolean; completedRuns: number }

const KEY_SAVE = 'parking3.save.v1';
const KEY_SETTINGS = 'parking3.settings.v1';
const KEY_RECORDS = 'parking3.records.v1';

export const DEFAULT_SETTINGS: Settings = {
  master: 0.7, sfx: 1, amb: 1, music: 0.8, jumpScare: true, reduceFlash: true, subtitles: true, largeText: false, quality: 'auto', caretakerHi: false, lang: null, warned: false,
  lookSens: 0.5, headBob: true, stick: true, pcMouse: true, stickSide: false, haptics: true, rev: 3,
};

let storageOk: boolean | null = null;
const memory = new Map<string, string>();

function probe(): boolean {
  if (storageOk !== null) return storageOk;
  try {
    const k = '__p3_probe__';
    localStorage.setItem(k, '1');
    localStorage.removeItem(k);
    storageOk = true;
  } catch { storageOk = false; }
  return storageOk;
}

export function storageAvailable(): boolean { return probe(); }

function read<T>(key: string): T | null {
  let raw: string | null = null;
  if (probe()) { try { raw = localStorage.getItem(key); } catch { raw = null; } }
  if (raw === null) raw = memory.get(key) ?? null;
  if (!raw) return null;
  try { return JSON.parse(raw) as T; } catch { return null; }
}

function write(key: string, value: unknown) {
  const raw = JSON.stringify(value);
  memory.set(key, raw);
  if (probe()) { try { localStorage.setItem(key, raw); } catch { storageOk = false; } }
}

function remove(key: string) {
  memory.delete(key);
  if (probe()) { try { localStorage.removeItem(key); } catch { /* ignore */ } }
}

export function loadSave(): SaveData | null {
  const s = read<SaveData>(KEY_SAVE);
  // a save from the five-storey version (4 checklists) cannot be continued in the ten-storey one
  if (!s || s.version !== 1 || !Array.isArray(s.generatedFloors) || s.generatedFloors.length !== FLOOR_ORDER.length) return null;
  s.cleared ||= {};
  return s;
}
export function writeSave(s: SaveData) { s.savedAt = Date.now(); write(KEY_SAVE, s); }
export function clearSave() { remove(KEY_SAVE); }

export function loadSettings(): Settings {
  const stored = read<Partial<Settings>>(KEY_SETTINGS) || {};
  const s = { ...DEFAULT_SETTINGS, ...stored };
  // settings saved before v3 all carry the old default 'mid': let the new automatic choice take over once
  if (!stored.rev || stored.rev < 3) { s.quality = 'auto'; s.rev = 3; }
  return s;
}
export function writeSettings(s: Settings) { write(KEY_SETTINGS, s); }

export function loadRecords(): Records {
  return { normal: false, secret: false, completedRuns: 0, ...(read<Partial<Records>>(KEY_RECORDS) || {}) };
}
export function writeRecords(r: Records) { write(KEY_RECORDS, r); }
