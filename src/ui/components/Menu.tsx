import { ArrowRight, Calendar, Grid2x2, Lock, Moon, Settings2, Shuffle, Sun, Volume2, VolumeX, BookOpen } from 'lucide-react';
import type { CampaignProgress, DailyProgress, ThemeChoice } from '../../engine/persistence';
import { CAMPAIGN_INDEX } from '../../engine/levelGenerator';
import { cx, formatDateKey, formatTime, plural } from '../format';

interface MenuProps {
  campaign: CampaignProgress;
  daily: DailyProgress;
  todayKey: string;
  pending: boolean;
  theme: ThemeChoice;
  muted: boolean;
  onDaily: () => void;
  onCampaign: (index: number) => void;
  onPractice: () => void;
  onOpenSettings: () => void;
  onOpenHowTo: () => void;
  onToggleTheme: () => void;
  onToggleAudio: () => void;
}

function SliceDiagram() {
  return (
    <div className="relative overflow-hidden rounded-[14px] border border-line/80 bg-panel/40">
      <div className="flex items-center justify-between border-b border-line/60 px-4 py-2.5">
        <span className="label-caps">Hyper-structure</span>
        <span className="num text-[10px] text-mute">slice w 0.42</span>
      </div>
      <svg
        viewBox="0 0 280 180"
        className="block w-full"
        role="img"
        aria-label="A four-dimensional hyper-cuboid crossed by a slice plane"
      >
        <g
          fill="none"
          strokeLinejoin="round"
          strokeWidth="1"
          style={{ stroke: 'rgb(var(--line))' }}
        >
          <path d="M140 26 L236 68 L140 110 L44 68 Z" />
          <path d="M140 80 L236 122 L140 164 L44 122 Z" />
          <path d="M140 26 L140 80 M236 68 L236 122 M140 110 L140 164 M44 68 L44 122" />
        </g>
        <g
          fill="none"
          strokeLinejoin="round"
          strokeWidth="1"
          style={{ stroke: 'rgb(var(--accent))', strokeOpacity: 0.5 }}
        >
          <path d="M140 59 L190 80 L140 101 L90 80 Z" />
          <path d="M140 87 L190 108 L140 129 L90 108 Z" />
          <path d="M140 59 L140 87 M190 80 L190 108 M140 101 L140 129 M90 80 L90 108" />
        </g>
        <g strokeWidth="0.9" style={{ stroke: 'rgb(var(--mute))', strokeOpacity: 0.4 }}>
          <path d="M140 26 L140 59 M236 68 L190 80 M140 110 L140 101 M44 68 L90 80" />
          <path d="M140 80 L140 87 M236 122 L190 108 M140 164 L140 129 M44 122 L90 108" />
        </g>
        <path
          d="M140 50.3 L236 92.3 L140 134.3 L44 92.3 Z"
          style={{ fill: 'rgb(var(--accent))', fillOpacity: 0.12 }}
        />
        <path
          d="M140 50.3 L236 92.3 L140 134.3 L44 92.3 Z"
          fill="none"
          strokeDasharray="3 4"
          strokeWidth="1"
          style={{ stroke: 'rgb(var(--signal))', strokeOpacity: 0.75 }}
        />
        <circle cx="140" cy="92" r="7" style={{ fill: 'rgb(var(--accent))', fillOpacity: 0.18 }} />
        <circle cx="140" cy="92" r="3.2" style={{ fill: 'rgb(var(--accent))' }} />
      </svg>
    </div>
  );
}

function LauncherRow({
  index,
  title,
  meta,
  detail,
  icon,
  onClick,
  disabled,
}: {
  index: string;
  title: string;
  meta: string;
  detail?: string;
  icon: React.ReactNode;
  onClick: () => void;
  disabled?: boolean;
}) {
  return (
    <button className="launcher-row" onClick={onClick} disabled={disabled}>
      <span className="num w-6 shrink-0 text-[11px] text-mute">{index}</span>
      <span className="grid h-9 w-9 shrink-0 place-items-center rounded-[9px] border border-line/80 text-mute transition-colors group-hover:border-mute/50 group-hover:text-ink">
        {icon}
      </span>
      <span className="min-w-0 flex-1">
        <span className="block truncate text-[14px] font-medium tracking-[-0.01em]">{title}</span>
        <span className="mt-0.5 block truncate text-[11px] text-mute">{meta}</span>
      </span>
      {detail ? <span className="num hidden text-[10px] text-mute sm:block">{detail}</span> : null}
      <ArrowRight
        size={15}
        className="shrink-0 text-mute/50 transition-transform duration-150 group-hover:translate-x-0.5 group-hover:text-ink"
      />
    </button>
  );
}

export function Menu({
  campaign,
  daily,
  todayKey,
  pending,
  theme,
  muted,
  onDaily,
  onCampaign,
  onPractice,
  onOpenSettings,
  onOpenHowTo,
  onToggleTheme,
  onToggleAudio,
}: MenuProps) {
  const cleared = Object.keys(campaign.best).length;
  const dailyBest = daily.bestDate === todayKey ? daily.best : null;

  return (
    <div className="relative h-full w-full overflow-y-auto">
      <div className="pointer-events-none absolute inset-0 grid-paper opacity-80" />
      <div className="pointer-events-none absolute inset-x-0 top-0 h-40 bg-gradient-to-b from-app to-transparent" />

      <div className="relative mx-auto flex min-h-full w-full max-w-[1040px] flex-col gap-10 px-5 py-8 sm:px-8 sm:py-12">
        <div className="my-auto grid items-start gap-10 lg:grid-cols-[1fr_0.92fr] lg:gap-16">
          <div className="fade-up">
            <div className="flex items-center justify-between">
              <div className="flex items-center gap-2.5">
                <span className="h-px w-8 bg-line" />
                <span className="label-caps">Spatial puzzle · zero backend</span>
              </div>
              <div className="flex items-center gap-0.5 lg:hidden">
                <button className="icon-btn" onClick={onToggleTheme} aria-label="Toggle theme">
                  {theme === 'dark' ? <Sun size={16} /> : <Moon size={16} />}
                </button>
                <button
                  className="icon-btn"
                  onClick={onToggleAudio}
                  aria-label={muted ? 'Unmute audio' : 'Mute audio'}
                >
                  {muted ? <VolumeX size={16} /> : <Volume2 size={16} />}
                </button>
              </div>
            </div>

            <h1 className="mt-6 text-[42px] font-semibold leading-[0.92] tracking-[-0.035em] sm:text-[62px]">
              4D Slice
              <br />
              Escape
            </h1>
            <p className="mt-5 max-w-[42ch] text-[13.5px] leading-relaxed text-mute sm:text-[14px]">
              The room is four-dimensional. Your drone only exists in one slice of it. Drag the
              W axis to phase walls into space, cross the spans that appear, collect every
              resonance shard, then reach the portal in as few slice moves as possible.
            </p>

            <div className="mt-6 max-w-[420px]">
              <SliceDiagram />
            </div>

            <div className="mt-6 flex flex-wrap items-center gap-x-7 gap-y-3">
              <div>
                <div className="label-caps">Rooms cleared</div>
                <div className="num mt-1 text-[15px] font-medium">
                  {cleared}
                  <span className="text-mute"> / {CAMPAIGN_INDEX.length}</span>
                </div>
              </div>
              <div>
                <div className="label-caps">Daily streak</div>
                <div className="num mt-1 text-[15px] font-medium">
                  {daily.streak}
                  <span className="text-mute"> {plural(daily.streak, 'day')}</span>
                </div>
              </div>
              <div>
                <div className="label-caps">Today&apos;s best</div>
                <div className="num mt-1 text-[15px] font-medium text-mute">
                  {dailyBest ? formatTime(dailyBest.timeMs) : '—'}
                </div>
              </div>
            </div>
          </div>

          <div className="fade-up" style={{ animationDelay: '70ms' }}>
            <div className="flex items-center justify-between">
              <span className="label-caps">Start a run</span>
              <div className="hidden items-center gap-0.5 lg:flex">
                <button className="icon-btn" onClick={onToggleTheme} aria-label="Toggle theme">
                  {theme === 'dark' ? <Sun size={16} /> : <Moon size={16} />}
                </button>
                <button
                  className="icon-btn"
                  onClick={onToggleAudio}
                  aria-label={muted ? 'Unmute audio' : 'Mute audio'}
                >
                  {muted ? <VolumeX size={16} /> : <Volume2 size={16} />}
                </button>
              </div>
            </div>

            <div className="mt-2 divide-y divide-line/60 rounded-[14px] border border-line/80 bg-panel/50 p-1.5">
              <LauncherRow
                index="01"
                title="Daily Escape"
                meta={`${formatDateKey(todayKey)} · same room worldwide`}
                detail={
                  daily.streak > 0 ? `${daily.streak} day streak` : undefined
                }
                icon={<Calendar size={16} />}
                onClick={onDaily}
                disabled={pending}
              />
              <LauncherRow
                index="02"
                title="Campaign"
                meta={`${cleared} of ${CAMPAIGN_INDEX.length} rooms cleared`}
                icon={<Grid2x2 size={16} />}
                onClick={() => onCampaign(Math.min(campaign.unlocked - 1, CAMPAIGN_INDEX.length - 1))}
                disabled={pending}
              />
              <LauncherRow
                index="03"
                title="Practice"
                meta="Endless procedural rooms · new seed each time"
                icon={<Shuffle size={16} />}
                onClick={onPractice}
                disabled={pending}
              />
            </div>

            <div className="mt-6 flex items-center justify-between">
              <span className="label-caps">Levels</span>
              <span className="num text-[10px] text-mute">
                {cleared}/{CAMPAIGN_INDEX.length}
              </span>
            </div>
            <div className="mt-2 grid grid-cols-6 gap-1.5">
              {CAMPAIGN_INDEX.map((entry) => {
                const locked = entry.index >= campaign.unlocked;
                const best = campaign.best[entry.id];
                return (
                  <button
                    key={entry.id}
                    onClick={() => onCampaign(entry.index)}
                    disabled={locked || pending}
                    title={locked ? 'Clear the previous room to unlock' : `${entry.name}`}
                    className={cx(
                      'group relative flex aspect-square flex-col justify-between rounded-[9px] border px-2 py-1.5 text-left transition-all duration-150',
                      locked
                        ? 'cursor-not-allowed border-line/40 text-mute/40'
                        : 'border-line/80 text-ink hover:border-mute/60 hover:bg-raised/50',
                    )}
                  >
                    <span className="num text-[11px]">{String(entry.index + 1).padStart(2, '0')}</span>
                    {locked ? (
                      <Lock size={11} className="absolute right-1.5 top-1.5" />
                    ) : best ? (
                      <span className="num text-[9px] text-accent">{best.slices} sl</span>
                    ) : (
                      <span className="text-[9px] text-mute">open</span>
                    )}
                  </button>
                );
              })}
            </div>

            <div className="mt-5 flex items-center gap-1.5">
              <button className="btn btn-secondary h-10 flex-1 px-3 text-[12px]" onClick={onOpenHowTo}>
                <BookOpen size={14} />
                How to play
              </button>
              <button className="btn btn-secondary h-10 flex-1 px-3 text-[12px]" onClick={onOpenSettings}>
                <Settings2 size={14} />
                Settings
              </button>
            </div>
          </div>
        </div>

        <div className="flex flex-wrap items-center justify-between gap-2 border-t border-line/60 pt-4 text-[10px] uppercase tracking-[0.16em] text-mute">
          <span>WASD move · Q/E slice · Space snap · R restart</span>
          <span>{pending ? 'Carving room…' : 'Runs entirely offline'}</span>
        </div>
      </div>
    </div>
  );
}
