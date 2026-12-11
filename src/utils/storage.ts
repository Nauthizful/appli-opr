import type { GameState } from '../engine/types';

const STORAGE_GAME_KEY = 'opr_gff_v361_active_game';
const STORAGE_LISTS_KEY = 'opr_gff_v361_saved_lists';
const STORAGE_PREFS_KEY = 'opr_gff_v361_prefs';

export interface SavedArmyList {
  id: string;
  name: string;
  rawText: string;
  savedAt: string;
}

export interface UserPrefs {
  showGrid: boolean;
  aiSpeed: 'normal' | 'fast' | 'instant';
}

export function saveGameState(state: GameState): void {
  try {
    // Strip transient lastEvents before saving
    const serializable: GameState = { ...state, lastEvents: [] };
    localStorage.setItem(STORAGE_GAME_KEY, JSON.stringify(serializable));
  } catch {
    // Ignore quota errors cleanly
  }
}

export function loadGameState(): GameState | null {
  try {
    const raw = localStorage.getItem(STORAGE_GAME_KEY);
    if (!raw) return null;
    const parsed = JSON.parse(raw) as GameState;
    if (!parsed || parsed.version !== 1 || !Array.isArray(parsed.units)) return null;
    return { ...parsed, lastEvents: [] };
  } catch {
    return null;
  }
}

export function clearSavedGameState(): void {
  try {
    localStorage.removeItem(STORAGE_GAME_KEY);
  } catch {
    // ignore
  }
}

export function loadSavedLists(): SavedArmyList[] {
  try {
    const raw = localStorage.getItem(STORAGE_LISTS_KEY);
    if (!raw) return [];
    const parsed = JSON.parse(raw);
    return Array.isArray(parsed) ? parsed : [];
  } catch {
    return [];
  }
}

export function saveArmyList(name: string, rawText: string): SavedArmyList[] {
  const existing = loadSavedLists();
  const entry: SavedArmyList = {
    id: `list_${Date.now()}`,
    name: name.trim() || 'Liste sans nom',
    rawText,
    savedAt: new Date().toISOString(),
  };
  const updated = [entry, ...existing].slice(0, 20);
  try {
    localStorage.setItem(STORAGE_LISTS_KEY, JSON.stringify(updated));
  } catch {
    // ignore
  }
  return updated;
}

export function deleteSavedList(id: string): SavedArmyList[] {
  const updated = loadSavedLists().filter((l) => l.id !== id);
  try {
    localStorage.setItem(STORAGE_LISTS_KEY, JSON.stringify(updated));
  } catch {
    // ignore
  }
  return updated;
}

export function loadPrefs(): UserPrefs {
  try {
    const raw = localStorage.getItem(STORAGE_PREFS_KEY);
    if (!raw) return { showGrid: true, aiSpeed: 'normal' };
    const parsed = JSON.parse(raw);
    return {
      showGrid: parsed.showGrid ?? true,
      aiSpeed: parsed.aiSpeed ?? 'normal',
    };
  } catch {
    return { showGrid: true, aiSpeed: 'normal' };
  }
}

export function savePrefs(prefs: UserPrefs): void {
  try {
    localStorage.setItem(STORAGE_PREFS_KEY, JSON.stringify(prefs));
  } catch {
    // ignore
  }
}
