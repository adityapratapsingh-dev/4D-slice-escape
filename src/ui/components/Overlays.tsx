import { useState } from 'react';
import { ArrowRight, Check, Gem, Moon, Play, RotateCcw, Share2, Sun, Timer, Volume2, VolumeX, X } from 'lucide-react';
import type { GameMode, HudSnapshot } from '../../engine/types';
import type { RunResult, Settings, ThemeChoice } from '../../engine/persistence';
import { cx, formatTime } from '../format';

export interface VictoryInfo {
  mode: GameMode;
  label: string;
  sublabel: string;
  slices: number;
  timeMs: number;
  par: number;
  shards: number;
  shardTotal: number;
  best: RunResult | null;
  isRecord: boolean;
  streak: number;
  nextIndex: number | null;
}

function Modal({
  children,
  onClose,
  width = 'max-w-[400px]',
}: {
  children: React.ReactNode;
  onClose: () => void;
  width?: string;
}) {
  return (
    <div
      className="fade-in absolute inset-0 z-40 flex items-end justify-center bg-app/70 p-3 backdrop-blur-[3px] sm:items-center sm:p-6"
      onPointerDown={(event) => {
        if (event.target === event.currentTarget) onClose();
      }}
    >
      <div
        role="dialog"
        aria-modal="true"
        className={cx('sheet sheet-in relative max-h-full w-full overflow-y-auto p-5 sm:p-6', width)}
      >
        <button
          className="icon-btn absolute right-2 top-2"
          onClick={onClose}
          aria-label="Close"
          type="button"
        >
          <X size={16} />
        </button>
        {children}
      </div>
    </div>
  );
}

export function PauseSheet({
  hud,
  onResume,
  onRestart,
  onMenu,
}: {
  hud: HudSnapshot;
  onResume: () => void;
  onRestart: () => void;
  onMenu: () => void;
}) {
  return (
    <Modal onClose={onResume}>
      <div className="label-caps">Paused</div>
      <h2 className="mt-1 text-[22px] font-semibold tracking-[-0.02em]">Hold the slice</h2>
      <p className="mt-1.5 text-[12.5px] leading-relaxed text-mute">{hud.hint}</p>

      <div className="mt-5 rounded-[12px] border border-line/80 bg-raised/30 px-3">
        <div className="sheet-row">
          <span className="flex items-center gap-2 text-[12px] text-mute">
            <Timer size={13} /> Time
          </span>
          <span className="num text-[13px]">{formatTime(hud.elapsedMs)}</span>
        </div>
        <div className="sheet-row">
          <span className="flex items-center gap-2 text-[12px] text-mute">
            <Gem size={13} /> Shards
          </span>
          <span className="num text-[13px]">
            {hud.shards}
            <span className="text-mute"> / {hud.shardTotal}</span>
          </span>
        </div>
        <div className="sheet-row">
          <span className="text-[12px] text-mute">Slice moves</span>
          <span className="num text-[13px]">
            {hud.slices}
            <span className="text-mute"> / par {hud.par}</span>
          </span>
        </div>
      </div>

      <div className="mt-5 grid gap-2">
        <button className="btn btn-primary" onClick={onResume}>
          <Play size={15} /> Resume
        </button>
        <div className="grid grid-cols-2 gap-2">
          <button className="btn btn-secondary" onClick={onRestart}>
            <RotateCcw size={15} /> Restart
          </button>
          <button className="btn btn-secondary" onClick={onMenu}>
            Menu
          </button>
        </div>
      </div>

      <div className="mt-4 grid grid-cols-2 gap-1.5 text-[10.5px] text-mute">
        <span className="flex items-center gap-1.5">
          <kbd className="kbd">WASD</kbd> move
        </span>
        <span className="flex items-center gap-1.5">
          <kbd className="kbd">Q</kbd>
          <kbd className="kbd">E</kbd> slice
        </span>
        <span className="flex items-center gap-1.5">
          <kbd className="kbd">Space</kbd> snap to shard
        </span>
        <span className="flex items-center gap-1.5">
          <kbd className="kbd">R</kbd> quick reset
        </span>
      </div>
    </Modal>
  );
}

export function VictorySheet({
  info,
  onNext,
  onReplay,
  onMenu,
  onShare,
}: {
  info: VictoryInfo;
  onNext: () => void;
  onReplay: () => void;
  onMenu: () => void;
  onShare: () => Promise<boolean>;
}) {
  const underPar = info.par > 0 && info.slices <= info.par;
  const [shareStatus, setShareStatus] = useState<'idle' | 'busy' | 'copied' | 'failed'>('idle');

  const share = async () => {
    if (shareStatus !== 'idle') return;
    setShareStatus('busy');
    const ok = await onShare();
    setShareStatus(ok ? 'copied' : 'failed');
    window.setTimeout(() => setShareStatus('idle'), 1800);
  };
  return (
    <Modal onClose={onMenu} width="max-w-[420px]">
      <div className="text-center">
        <div className="label-caps">Room cleared</div>
        <div className="mt-1.5 text-[15px] font-medium tracking-[-0.01em]">
          {info.label}
          <span className="text-mute"> · {info.sublabel}</span>
        </div>
        <div className="num mt-4 text-[42px] font-semibold leading-none tracking-[-0.03em]">
          {formatTime(info.timeMs)}
        </div>
        <div className="mt-2 flex items-center justify-center gap-2">
          {info.isRecord ? (
            <span className="inline-flex items-center gap-1 rounded-full bg-accent/15 px-2 py-0.5 text-[10px] font-medium uppercase tracking-[0.12em] text-accent">
              <Check size={11} /> New best
            </span>
          ) : null}
          {underPar ? (
            <span className="inline-flex items-center gap-1 rounded-full bg-signal/15 px-2 py-0.5 text-[10px] font-medium uppercase tracking-[0.12em] text-signal">
              Par or better
            </span>
          ) : null}
        </div>
      </div>

      <div className="mt-5 rounded-[12px] border border-line/80 bg-raised/30 px-3">
        <div className="sheet-row">
          <span className="text-[12px] text-mute">Slice moves</span>
          <span className="num text-[13px]">
            {info.slices}
            <span className="text-mute"> / par {info.par}</span>
          </span>
        </div>
        <div className="sheet-row">
          <span className="text-[12px] text-mute">Shards</span>
          <span className="num text-[13px]">
            {info.shards}
            <span className="text-mute"> / {info.shardTotal}</span>
          </span>
        </div>
        <div className="sheet-row">
          <span className="text-[12px] text-mute">Best</span>
          <span className="num text-[13px]">
            {info.best ? `${formatTime(info.best.timeMs)} · ${info.best.slices} sl` : '—'}
          </span>
        </div>
        {info.mode === 'daily' ? (
          <div className="sheet-row">
            <span className="text-[12px] text-mute">Daily streak</span>
            <span className="num text-[13px]">{info.streak} days</span>
          </div>
        ) : null}
      </div>

      <div className="mt-5 grid gap-2">
        <button className="btn btn-primary" onClick={onNext}>
          {info.nextIndex === null ? 'New random room' : `Next level · ${String(info.nextIndex + 1).padStart(2, '0')}`}
          <ArrowRight size={15} />
        </button>
        <div className="grid grid-cols-2 gap-2">
          <button className="btn btn-secondary" onClick={share} disabled={shareStatus !== 'idle'}>
            {shareStatus === 'busy' ? (
              <>
                <Share2 size={14} /> Copying
              </>
            ) : shareStatus === 'copied' ? (
              <>
                <Check size={14} /> Copied
              </>
            ) : shareStatus === 'failed' ? (
              <>
                <Share2 size={14} /> Blocked
              </>
            ) : (
              <>
                <Share2 size={14} /> Share result
              </>
            )}
          </button>
          <button className="btn btn-secondary" onClick={onReplay}>
            <RotateCcw size={14} /> Replay
          </button>
        </div>
        <button className="btn btn-quiet h-9 text-[12px]" onClick={onMenu}>
          Back to menu
        </button>
      </div>
    </Modal>
  );
}

export function SettingsSheet({
  settings,
  onTheme,
  onToggleAudio,
  onResetProgress,
  onClose,
}: {
  settings: Settings;
  onTheme: (theme: ThemeChoice) => void;
  onToggleAudio: () => void;
  onResetProgress: () => void;
  onClose: () => void;
}) {
  const [armed, setArmed] = useState(false);

  return (
    <Modal onClose={onClose}>
      <div className="label-caps">Settings</div>
      <h2 className="mt-1 text-[22px] font-semibold tracking-[-0.02em]">Preferences</h2>

      <div className="mt-5">
        <div className="label-caps mb-2">Theme</div>
        <div className="grid grid-cols-2 gap-1 rounded-[10px] border border-line/80 bg-raised/50 p-1">
          <button
            className={cx(
              'flex h-9 items-center justify-center gap-2 rounded-[7px] text-[12px] transition-colors',
              settings.theme === 'dark' ? 'bg-panel text-ink shadow-sm' : 'text-mute hover:text-ink',
            )}
            onClick={() => onTheme('dark')}
          >
            <Moon size={14} /> Charcoal Dark
          </button>
          <button
            className={cx(
              'flex h-9 items-center justify-center gap-2 rounded-[7px] text-[12px] transition-colors',
              settings.theme === 'light' ? 'bg-panel text-ink shadow-sm' : 'text-mute hover:text-ink',
            )}
            onClick={() => onTheme('light')}
          >
            <Sun size={14} /> Soft Light
          </button>
        </div>
      </div>

      <div className="mt-5 flex items-center justify-between rounded-[10px] border border-line/80 bg-raised/30 px-3 py-2.5">
        <span className="flex items-center gap-2 text-[12.5px]">
          {settings.muted ? <VolumeX size={15} /> : <Volume2 size={15} />}
          Audio
        </span>
        <button
          role="switch"
          aria-checked={!settings.muted}
          aria-label="Toggle audio"
          onClick={onToggleAudio}
          className={cx(
            'relative h-6 w-11 rounded-full border transition-colors',
            settings.muted ? 'border-line bg-app' : 'border-accent/60 bg-accent/30',
          )}
        >
          <span
            className={cx(
              'absolute top-[2px] h-[18px] w-[18px] rounded-full transition-transform duration-150',
              settings.muted ? 'translate-x-[3px] bg-mute' : 'translate-x-[22px] bg-accent',
            )}
          />
        </button>
      </div>

      <button
        className={cx(
          'mt-2 flex w-full items-center justify-between rounded-[10px] border px-3 py-2.5 text-left text-[12.5px] transition-colors',
          armed
            ? 'border-signal/70 bg-signal/10 text-signal'
            : 'border-line/80 bg-raised/30 hover:border-mute/60',
        )}
        onClick={() => {
          if (!armed) {
            setArmed(true);
            return;
          }
          onResetProgress();
          setArmed(false);
        }}
      >
        <span>{armed ? 'Tap again to erase everything' : 'Reset progress'}</span>
        <span className="text-[10px] uppercase tracking-[0.12em] text-mute">campaign + daily</span>
      </button>

      <p className="mt-5 text-[10.5px] leading-relaxed text-mute">
        4D Slice Escape runs entirely in your browser. Progress, best times and preferences are
        stored locally — there is no server, no account and no tracking.
      </p>
    </Modal>
  );
}

export function HowToSheet({ onClose }: { onClose: () => void }) {
  const rows: { keys: string[]; action: string }[] = [
    { keys: ['W', 'A', 'S', 'D'], action: 'Move the drone (arrow keys work too)' },
    { keys: ['Q', 'E'], action: 'Scrub the W axis · mouse wheel also works' },
    { keys: ['Space'], action: 'Snap to the nearest shard band' },
    { keys: ['R'], action: 'Restart the room instantly' },
    { keys: ['Esc'], action: 'Pause' },
  ];

  return (
    <Modal onClose={onClose} width="max-w-[460px]">
      <div className="label-caps">How to play</div>
      <h2 className="mt-1 text-[22px] font-semibold tracking-[-0.02em]">One slice at a time</h2>
      <p className="mt-2 text-[12.5px] leading-relaxed text-mute">
        Every wall, span and shard lives at a position along W — a fourth axis you cannot walk.
        What you see is only the cross-section at your current slice. Drag the slider and the room
        reshapes around you.
      </p>

      <div className="mt-4 space-y-2 text-[12px] leading-relaxed">
        <div className="flex gap-2">
          <span className="mt-1.5 h-2 w-2 shrink-0 rounded-[1px] bg-ink" />
          <span>
            <strong className="font-medium">Solid</strong> — intersects your slice. It is real and
            it blocks you.
          </span>
        </div>
        <div className="flex gap-2">
          <span className="mt-1.5 h-2 w-2 shrink-0 rounded-[1px] border border-signal" />
          <span>
            <strong className="font-medium">Ghost</strong> — just outside your slice, drawn as
            wireframe. Move W toward it and it materialises.
          </span>
        </div>
        <div className="flex gap-2">
          <span className="mt-1.5 h-2 w-2 shrink-0 rounded-[1px] bg-accent" />
          <span>
            <strong className="font-medium">Shards</strong> — collect all of them to unlock the
            portal. The cyan marks on the W slider show their bands.
          </span>
        </div>
      </div>

      <div className="mt-5 rounded-[12px] border border-line/80 bg-raised/30 px-3">
        {rows.map((row) => (
          <div className="sheet-row" key={row.action}>
            <span className="flex items-center gap-1">
              {row.keys.map((key) => (
                <kbd className="kbd" key={key}>
                  {key}
                </kbd>
              ))}
            </span>
            <span className="text-right text-[11.5px] text-mute">{row.action}</span>
          </div>
        ))}
        <div className="sheet-row">
          <span className="flex items-center gap-1">
            <kbd className="kbd">drag</kbd>
          </span>
          <span className="text-right text-[11.5px] text-mute">
            On touch: joystick anywhere on the left half, slider on the right
          </span>
        </div>
      </div>

      <p className="mt-4 text-[10.5px] leading-relaxed text-mute">
        A slice move is counted every time you settle on a new slice depth. Beating par means
        solving the room with fewer slice changes than the minimum the solvable route requires…
        or matching it exactly.
      </p>

      <button className="btn btn-primary mt-5 w-full" onClick={onClose}>
        Got it
      </button>
    </Modal>
  );
}

export function Toast({ text }: { text: string }) {
  return (
    <div className="pointer-events-none absolute inset-x-0 bottom-[150px] z-50 flex justify-center px-4">
      <div className="toast-in rounded-full border border-line/80 bg-panel/95 px-3.5 py-2 text-[11.5px] text-ink shadow-sheet backdrop-blur">
        {text}
      </div>
    </div>
  );
}
