import type { GameMode } from '../engine/types';

export const cx = (...parts: (string | false | null | undefined)[]): string =>
  parts.filter(Boolean).join(' ');

/** m:ss.t — the timer readout used everywhere in the HUD. */
export function formatTime(ms: number): string {
  const total = Math.max(0, ms);
  const minutes = Math.floor(total / 60_000);
  const seconds = Math.floor((total % 60_000) / 1000);
  const tenths = Math.floor((total % 1000) / 100);
  return `${minutes}:${String(seconds).padStart(2, '0')}.${tenths}`;
}

export function formatDateKey(dateKey: string): string {
  const date = new Date(`${dateKey}T00:00:00Z`);
  if (Number.isNaN(date.getTime())) return dateKey;
  return date.toLocaleDateString(undefined, {
    weekday: 'short',
    month: 'short',
    day: 'numeric',
    timeZone: 'UTC',
  });
}

export function plural(count: number, singular: string, pluralForm?: string): string {
  return count === 1 ? singular : (pluralForm ?? `${singular}s`);
}

export interface SharePayload {
  mode: GameMode;
  label: string;
  sublabel: string;
  shards: number;
  shardTotal: number;
  slices: number;
  par: number;
  timeMs: number;
  streak?: number;
}

/** A compact, paste-anywhere scorecard. No backend, no links, no tracking. */
export function buildShareText(payload: SharePayload): string {
  const header =
    payload.mode === 'daily'
      ? `4D Slice Escape · Daily ${payload.sublabel}`
      : `4D Slice Escape · ${payload.label} — ${payload.sublabel}`;
  const lines = [
    header,
    `Shards ${payload.shards}/${payload.shardTotal} · Slices ${payload.slices} (par ${payload.par}) · ${formatTime(payload.timeMs)}`,
  ];
  if (payload.mode === 'daily' && payload.streak && payload.streak > 1) {
    lines.push(`${payload.streak}-day streak`);
  }
  return lines.join('\n');
}

export async function copyText(text: string): Promise<boolean> {
  try {
    if (navigator.clipboard?.writeText) {
      const written = await Promise.race([
        navigator.clipboard.writeText(text).then(() => true),
        new Promise<boolean>((resolve) => {
          window.setTimeout(() => resolve(false), 900);
        }),
      ]);
      if (written) return true;
    }
  } catch {
    /* fall through to the legacy path */
  }
  try {
    const area = document.createElement('textarea');
    area.value = text;
    area.setAttribute('readonly', '');
    area.style.position = 'fixed';
    area.style.opacity = '0';
    document.body.appendChild(area);
    area.select();
    const ok = document.execCommand('copy');
    document.body.removeChild(area);
    return ok;
  } catch {
    return false;
  }
}

export const clamp01 = (value: number): number => Math.min(1, Math.max(0, value));
