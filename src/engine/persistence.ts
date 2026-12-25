/**
 * All progress lives in localStorage — the game ships without a backend.
 * Every access is guarded because private-mode browsers throw on write.
 */

import type { GameMode } from './types';

export type ThemeChoice = 'dark' | 'light';

export interface Settings {
  theme: ThemeChoice;
  muted: boolean;
}

export interface RunResult {
  slices: number;
  timeMs: number;
}

export interface CampaignProgress {
  /** How many campaign rooms are open (1 = only the first). */
  unlocked: number;
  best: Record<string, RunResult>;
}

export interface DailyProgress {
  lastDate: string;
  streak: number;
  bestDate: string;
  best: RunResult | null;
}

const KEY_SETTINGS = 'slice4d.settings.v1';
const KEY_CAMPAIGN = 'slice4d.campaign.v1';
const KEY_DAILY = 'slice4d.daily.v1';

const readJson = <T,>(key: string, fallback: T): T => {
  try {
    const raw = window.localStorage.getItem(key);
    if (!raw) return fallback;
    const parsed = JSON.parse(raw) as Partial<T>;
    return { ...fallback, ...parsed };
  } catch {
    return fallback;
  }
};

const writeJson = (key: string, value: unknown): void => {
  try {
    window.localStorage.setItem(key, JSON.stringify(value));
  } catch {
    /* storage unavailable — the run still plays, it just will not persist */
  }
};

export const loadSettings = (): Settings => readJson<Settings>(KEY_SETTINGS, { theme: 'dark', muted: false });

export const saveSettings = (settings: Settings): void => writeJson(KEY_SETTINGS, settings);

export const loadCampaign = (): CampaignProgress =>
  readJson<CampaignProgress>(KEY_CAMPAIGN, { unlocked: 1, best: {} });

export const saveCampaign = (progress: CampaignProgress): void => writeJson(KEY_CAMPAIGN, progress);

export const loadDaily = (): DailyProgress =>
  readJson<DailyProgress>(KEY_DAILY, { lastDate: '', streak: 0, bestDate: '', best: null });

export const saveDaily = (progress: DailyProgress): void => writeJson(KEY_DAILY, progress);

export const isBetter = (candidate: RunResult, current: RunResult | null | undefined): boolean => {
  if (!current) return true;
  if (candidate.slices !== current.slices) return candidate.slices < current.slices;
  return candidate.timeMs < current.timeMs;
};

export const levelKey = (mode: GameMode, id: string, sublabel: string): string =>
  mode === 'campaign' ? id : `${mode}:${sublabel}`;

/** Returns the previous best (null when this run is the first). */
export function recordCampaignResult(
  progress: CampaignProgress,
  levelIndex: number,
  levelId: string,
  result: RunResult,
): { progress: CampaignProgress; previous: RunResult | null } {
  const previous = progress.best[levelId] ?? null;
  const best = isBetter(result, previous) ? result : previous;
  const next: CampaignProgress = {
    unlocked: Math.max(progress.unlocked, Math.min(levelIndex + 2, 12)),
    best: { ...progress.best, [levelId]: best as RunResult },
  };
  saveCampaign(next);
  return { progress: next, previous };
}

const dayNumber = (dateKey: string): number => {
  const [year, month, day] = dateKey.split('-').map(Number);
  return Math.floor(Date.UTC(year, month - 1, day) / 86_400_000);
};

export function recordDailyResult(
  progress: DailyProgress,
  dateKey: string,
  result: RunResult,
): { progress: DailyProgress; previous: RunResult | null; streak: number } {
  const previous = progress.bestDate === dateKey ? progress.best : null;
  const streak =
    progress.lastDate === dateKey
      ? Math.max(1, progress.streak)
      : progress.lastDate && dayNumber(dateKey) - dayNumber(progress.lastDate) === 1
        ? Math.max(1, progress.streak) + 1
        : 1;
  const best = isBetter(result, previous) ? result : (previous as RunResult);
  const next: DailyProgress = {
    lastDate: dateKey,
    streak,
    bestDate: dateKey,
    best,
  };
  saveDaily(next);
  return { progress: next, previous, streak };
}

const readRun = (value: unknown): RunResult | null => {
  if (!value || typeof value !== 'object') return null;
  const candidate = value as Partial<RunResult>;
  if (typeof candidate.slices !== 'number' || typeof candidate.timeMs !== 'number') return null;
  return { slices: candidate.slices, timeMs: candidate.timeMs };
};

export const safeRun = readRun;

export function resetProgress(): void {
  try {
    window.localStorage.removeItem(KEY_CAMPAIGN);
    window.localStorage.removeItem(KEY_DAILY);
  } catch {
    /* nothing to clear */
  }
}
