import { ChevronLeft, Gem, Layers, Moon, Pause, RotateCcw, Sun, Timer, Volume2, VolumeX } from 'lucide-react';
import type { HudSnapshot } from '../../engine/types';
import type { ThemeChoice } from '../../engine/persistence';
import { cx, formatTime } from '../format';

interface TopBarProps {
  hud: HudSnapshot;
  theme: ThemeChoice;
  muted: boolean;
  onMenu: () => void;
  onReset: () => void;
  onToggleTheme: () => void;
  onToggleAudio: () => void;
  onPause: () => void;
}

function Stat({
  icon,
  value,
  suffix,
  label,
  tone,
}: {
  icon: React.ReactNode;
  value: string;
  suffix?: string;
  label: string;
  tone?: 'normal' | 'over';
}) {
  return (
    <div className="flex items-center gap-1.5" title={label} aria-label={`${label}: ${value}`}>
      <span className="text-mute">{icon}</span>
      <span className={cx('num text-[13px] font-medium leading-none', tone === 'over' ? 'text-signal' : 'text-ink')}>
        {value}
      </span>
      {suffix ? <span className="num text-[11px] leading-none text-mute">{suffix}</span> : null}
    </div>
  );
}

export function TopBar({
  hud,
  theme,
  muted,
  onMenu,
  onReset,
  onToggleTheme,
  onToggleAudio,
  onPause,
}: TopBarProps) {
  const overPar = hud.par > 0 && hud.slices > hud.par;
  return (
    <header className="pointer-events-none absolute inset-x-0 top-0 z-30 px-2.5 pt-2.5 sm:px-4 sm:pt-4">
      <div className="topbar mx-auto w-full max-w-[840px]">
        <button className="icon-btn shrink-0" onClick={onMenu} aria-label="Back to menu" title="Menu">
          <ChevronLeft size={18} />
        </button>

        <div className="min-w-0 flex-1 leading-tight">
          <div className="truncate text-[13px] font-medium tracking-[-0.01em]">{hud.label}</div>
          <div className="truncate text-[10px] uppercase tracking-[0.16em] text-mute">{hud.sublabel}</div>
        </div>

        <div className="flex items-center gap-3.5 sm:gap-5">
          <Stat
            icon={<Gem size={14} strokeWidth={1.9} />}
            value={`${hud.shards}/${hud.shardTotal}`}
            label="Shards"
          />
          <Stat
            icon={<Layers size={14} strokeWidth={1.9} />}
            value={String(hud.slices)}
            suffix={hud.par > 0 ? `par ${hud.par}` : undefined}
            label="Slice moves"
            tone={overPar ? 'over' : 'normal'}
          />
          <Stat
            icon={<Timer size={14} strokeWidth={1.9} />}
            value={formatTime(hud.elapsedMs)}
            label="Time"
          />
        </div>

        <div className="ml-0.5 flex items-center gap-px border-l border-line/70 pl-1.5">
          <button
            className="icon-btn"
            onClick={onReset}
            aria-label="Reset room"
            title="Reset room (R)"
          >
            <RotateCcw size={16} />
          </button>
          <button
            className="icon-btn hidden sm:grid"
            onClick={onToggleTheme}
            aria-label="Toggle theme"
            title={theme === 'dark' ? 'Switch to Soft Light' : 'Switch to Charcoal Dark'}
          >
            {theme === 'dark' ? <Sun size={16} /> : <Moon size={16} />}
          </button>
          <button
            className="icon-btn"
            onClick={onToggleAudio}
            aria-label={muted ? 'Unmute audio' : 'Mute audio'}
            aria-pressed={!muted}
            title={muted ? 'Unmute' : 'Mute'}
          >
            {muted ? <VolumeX size={16} /> : <Volume2 size={16} />}
          </button>
          <button className="icon-btn" onClick={onPause} aria-label="Pause" title="Pause (Esc)">
            <Pause size={16} />
          </button>
        </div>
      </div>
    </header>
  );
}
