import { useCallback, useEffect, useRef, useState } from 'react';
import { GameAudio } from '../engine/audio';
import { GameEngine, type EngineEvent } from '../engine/GameEngine';
import {
  CAMPAIGN_COUNT,
  CAMPAIGN_INDEX,
  getCampaignLevel,
  getDailyLevel,
  getPracticeLevel,
} from '../engine/levelGenerator';
import {
  isBetter,
  loadCampaign,
  loadDaily,
  loadSettings,
  recordCampaignResult,
  recordDailyResult,
  resetProgress,
  saveCampaign,
  saveDaily,
  saveSettings,
  type CampaignProgress,
  type DailyProgress,
  type RunResult,
  type Settings,
  type ThemeChoice,
} from '../engine/persistence';
import { utcDateKey } from '../engine/seededRng';
import type { HudSnapshot, LevelData } from '../engine/types';
import { Joystick } from './components/Joystick';
import { Menu } from './components/Menu';
import {
  HowToSheet,
  PauseSheet,
  SettingsSheet,
  Toast,
  VictorySheet,
  type VictoryInfo,
} from './components/Overlays';
import { SliceSlider } from './components/SliceSlider';
import { TopBar } from './components/TopBar';
import { buildShareText, copyText } from './format';

type View = 'menu' | 'game';
type Overlay = 'none' | 'paused' | 'victory';
type Sheet = 'none' | 'settings' | 'how';

const MOVE_KEYS = new Set([
  'w',
  'a',
  's',
  'd',
  'arrowup',
  'arrowdown',
  'arrowleft',
  'arrowright',
]);

export function App() {
  const canvasRef = useRef<HTMLDivElement | null>(null);
  const engineRef = useRef<GameEngine | null>(null);
  const audioRef = useRef<GameAudio | null>(null);
  const hudRef = useRef<HudSnapshot | null>(null);
  const levelRef = useRef<LevelData | null>(null);
  const loadedRef = useRef<LevelData | null>(null);
  const overlayRef = useRef<Overlay>('none');
  const timerRef = useRef<number | null>(null);

  const [settings, setSettings] = useState<Settings>(() => loadSettings());
  const [campaign, setCampaign] = useState<CampaignProgress>(() => loadCampaign());
  const [daily, setDaily] = useState<DailyProgress>(() => loadDaily());
  const settingsRef = useRef(settings);
  const campaignRef = useRef(campaign);
  const dailyRef = useRef(daily);

  const [view, setView] = useState<View>('menu');
  const [level, setLevel] = useState<LevelData | null>(null);
  const [hud, setHud] = useState<HudSnapshot | null>(null);
  const [overlay, setOverlay] = useState<Overlay>('none');
  const [sheet, setSheet] = useState<Sheet>('none');
  const [victory, setVictory] = useState<VictoryInfo | null>(null);
  const [toast, setToast] = useState<{ id: number; text: string } | null>(null);
  const [pending, setPending] = useState(false);
  const [isTouch, setIsTouch] = useState(
    () => typeof window !== 'undefined' && window.matchMedia('(pointer: coarse)').matches,
  );

  const todayKey = utcDateKey();

  const notify = useCallback((text: string) => {
    setToast({ id: Date.now(), text });
    if (timerRef.current) window.clearTimeout(timerRef.current);
    timerRef.current = window.setTimeout(() => setToast(null), 2400);
  }, []);

  useEffect(
    () => () => {
      if (timerRef.current) window.clearTimeout(timerRef.current);
    },
    [],
  );

  useEffect(() => {
    settingsRef.current = settings;
    campaignRef.current = campaign;
    dailyRef.current = daily;
  }, [settings, campaign, daily]);

  const ensureAudio = useCallback((): GameAudio => {
    if (!audioRef.current) audioRef.current = new GameAudio(settingsRef.current.muted);
    const audio = audioRef.current;
    audio.setMuted(settingsRef.current.muted);
    audio.unlock();
    return audio;
  }, []);

  const handleEngineEvent = useCallback((event: EngineEvent) => {
    if (event.type !== 'victory') return;
    const current = levelRef.current;
    if (!current) return;

    const slices = event.index ?? 0;
    const timeMs = Math.round(event.value ?? 0);
    const result: RunResult = { slices, timeMs };
    const shardTotal = current.blocks.filter((block) => block.kind === 'shard').length;

    let previous: RunResult | null = null;
    let best: RunResult | null = result;
    let streak = dailyRef.current.streak;
    let nextIndex: number | null = null;
    let recorded = false;

    if (current.mode === 'campaign') {
      const index = CAMPAIGN_INDEX.findIndex((entry) => entry.id === current.id);
      const outcome = recordCampaignResult(campaignRef.current, index, current.id, result);
      campaignRef.current = outcome.progress;
      setCampaign(outcome.progress);
      previous = outcome.previous;
      best = outcome.progress.best[current.id] ?? result;
      recorded = previous === null || isBetter(result, previous);
      nextIndex = index >= 0 && index + 1 < CAMPAIGN_COUNT ? index + 1 : null;
    } else if (current.mode === 'daily' && current.dateKey) {
      const outcome = recordDailyResult(dailyRef.current, current.dateKey, result);
      dailyRef.current = outcome.progress;
      setDaily(outcome.progress);
      previous = outcome.previous;
      best = outcome.progress.best;
      streak = outcome.streak;
      recorded = previous === null || isBetter(result, previous);
    }

    setVictory({
      mode: current.mode,
      label: current.label,
      sublabel: current.sublabel,
      slices,
      timeMs,
      par: current.par,
      shards: shardTotal,
      shardTotal,
      best,
      isRecord: recorded,
      streak,
      nextIndex,
    });
    setOverlay('victory');
  }, []);

  useEffect(() => {
    document.documentElement.dataset.theme = settings.theme;
    engineRef.current?.setTheme(settings.theme);
    document
      .querySelector('meta[name="theme-color"]')
      ?.setAttribute('content', settings.theme === 'dark' ? '#121417' : '#F4F5F7');
    saveSettings(settings);
    audioRef.current?.setMuted(settings.muted);
  }, [settings]);

  useEffect(() => {
    overlayRef.current = overlay;
    engineRef.current?.setPaused(overlay === 'paused');
  }, [overlay]);

  useEffect(() => {
    const query = window.matchMedia('(pointer: coarse)');
    const handler = () => setIsTouch(query.matches);
    query.addEventListener('change', handler);
    return () => query.removeEventListener('change', handler);
  }, []);

  useEffect(() => {
    if (view !== 'game') return;
    const host = canvasRef.current;
    if (!host) return;
    const audio = ensureAudio();
    const engine = new GameEngine({
      container: host,
      audio,
      theme: settingsRef.current.theme,
      onHud: (snapshot) => {
        hudRef.current = snapshot;
        setHud(snapshot);
      },
      onEvent: handleEngineEvent,
    });
    engineRef.current = engine;
    loadedRef.current = null;
    if (levelRef.current) {
      engine.loadLevel(levelRef.current);
      loadedRef.current = levelRef.current;
    }
    return () => {
      engine.dispose();
      engineRef.current = null;
      loadedRef.current = null;
      audio.stopHum();
    };
  }, [view, ensureAudio, handleEngineEvent]);

  useEffect(() => {
    const engine = engineRef.current;
    if (!engine || !level) return;
    if (loadedRef.current === level) return;
    engine.loadLevel(level);
    loadedRef.current = level;
  }, [level, view]);

  const beginWith = useCallback(
    (factory: () => LevelData) => {
      ensureAudio();
      setPending(true);
      window.setTimeout(() => {
        let next: LevelData;
        try {
          next = factory();
        } catch (error) {
          console.error(error);
          setPending(false);
          notify('Could not build that room');
          return;
        }
        setPending(false);
        levelRef.current = next;
        setLevel(next);
        hudRef.current = null;
        setHud(null);
        setVictory(null);
        setOverlay('none');
        setSheet('none');
        setView('game');
      }, 40);
    },
    [ensureAudio, notify],
  );

  const startDaily = useCallback(() => beginWith(() => getDailyLevel(utcDateKey())), [beginWith]);
  const startPractice = useCallback(() => beginWith(() => getPracticeLevel()), [beginWith]);
  const startCampaign = useCallback(
    (index: number) => beginWith(() => getCampaignLevel(index)),
    [beginWith],
  );

  const resetCurrent = useCallback(() => {
    engineRef.current?.resetLevel();
    hudRef.current = null;
    setVictory(null);
    setOverlay('none');
  }, []);

  const togglePause = useCallback(() => {
    setOverlay((current) => (current === 'paused' ? 'none' : current === 'none' ? 'paused' : current));
  }, []);

  const backToMenu = useCallback(() => {
    setView('menu');
    setOverlay('none');
    setVictory(null);
    setSheet('none');
    hudRef.current = null;
    setHud(null);
  }, []);

  const handleShare = useCallback(async (): Promise<boolean> => {
    if (!victory) return false;
    const text = buildShareText({
      mode: victory.mode,
      label: victory.label,
      sublabel: victory.sublabel,
      shards: victory.shards,
      shardTotal: victory.shardTotal,
      slices: victory.slices,
      par: victory.par,
      timeMs: victory.timeMs,
      streak: victory.streak,
    });
    const copied = await copyText(text);
    if (!copied) notify('Clipboard blocked by the browser');
    return copied;
  }, [notify, victory]);

  const handleVictoryNext = useCallback(() => {
    if (!victory) return;
    if (victory.nextIndex !== null) {
      const index = victory.nextIndex;
      beginWith(() => getCampaignLevel(index));
    } else {
      beginWith(() => getPracticeLevel());
    }
  }, [beginWith, victory]);

  const handleResetProgress = useCallback(() => {
    resetProgress();
    const freshCampaign: CampaignProgress = { unlocked: 1, best: {} };
    const freshDaily: DailyProgress = { lastDate: '', streak: 0, bestDate: '', best: null };
    campaignRef.current = freshCampaign;
    dailyRef.current = freshDaily;
    setCampaign(freshCampaign);
    setDaily(freshDaily);
    saveCampaign(freshCampaign);
    saveDaily(freshDaily);
    notify('Progress cleared');
  }, [notify]);

  useEffect(() => {
    if (view !== 'game') return;
    const onVisibility = () => {
      if (document.hidden && overlayRef.current === 'none') setOverlay('paused');
    };
    document.addEventListener('visibilitychange', onVisibility);
    return () => document.removeEventListener('visibilitychange', onVisibility);
  }, [view]);

  useEffect(() => {
    if (view !== 'game') return;
    const pressed = new Set<string>();
    let scrub = 0;
    let raf = 0;
    let last = performance.now();

    const sendMove = () => {
      const x =
        (pressed.has('d') || pressed.has('arrowright') ? 1 : 0) -
        (pressed.has('a') || pressed.has('arrowleft') ? 1 : 0);
      const z =
        (pressed.has('s') || pressed.has('arrowdown') ? 1 : 0) -
        (pressed.has('w') || pressed.has('arrowup') ? 1 : 0);
      engineRef.current?.setMoveInput(x, z);
    };

    const loop = (now: number) => {
      const dt = Math.min(0.05, Math.max(0, (now - last) / 1000));
      last = now;
      const engine = engineRef.current;
      if (engine && scrub !== 0 && overlayRef.current === 'none') {
        engine.setSliceTarget(engine.sliceTarget + scrub * dt * 0.95);
      }
      raf = requestAnimationFrame(loop);
    };
    raf = requestAnimationFrame(loop);

    const isTyping = (target: EventTarget | null) =>
      target instanceof HTMLElement &&
      (target.tagName === 'INPUT' || target.tagName === 'TEXTAREA' || target.isContentEditable);

    const onKeyDown = (event: KeyboardEvent) => {
      if (event.metaKey || event.ctrlKey || event.altKey || isTyping(event.target)) return;
      const key = event.key.toLowerCase();

      if (key === 'escape' || key === 'p') {
        event.preventDefault();
        togglePause();
        return;
      }
      if (key === 'r') {
        event.preventDefault();
        resetCurrent();
        return;
      }
      if (key === 'q' || key === 'e') {
        event.preventDefault();
        scrub = key === 'q' ? -1 : 1;
        return;
      }
      if (key === ' ' || key === 'spacebar') {
        event.preventDefault();
        if (overlayRef.current !== 'none') return;
        const snapped = engineRef.current?.snapToHint();
        if (typeof snapped === 'number') notify(`Slice snapped to ${snapped.toFixed(2)}`);
        return;
      }
      if (MOVE_KEYS.has(key)) {
        if (overlayRef.current !== 'none') return;
        event.preventDefault();
        if (!pressed.has(key)) {
          pressed.add(key);
          sendMove();
        }
      }
    };

    const onKeyUp = (event: KeyboardEvent) => {
      const key = event.key.toLowerCase();
      if (key === 'q' || key === 'e') {
        scrub = 0;
        return;
      }
      if (MOVE_KEYS.has(key)) {
        pressed.delete(key);
        sendMove();
      }
    };

    const onBlur = () => {
      pressed.clear();
      scrub = 0;
      engineRef.current?.setMoveInput(0, 0);
    };

    window.addEventListener('keydown', onKeyDown);
    window.addEventListener('keyup', onKeyUp);
    window.addEventListener('blur', onBlur);
    return () => {
      cancelAnimationFrame(raf);
      window.removeEventListener('keydown', onKeyDown);
      window.removeEventListener('keyup', onKeyUp);
      window.removeEventListener('blur', onBlur);
      engineRef.current?.setMoveInput(0, 0);
    };
  }, [view, notify, resetCurrent, togglePause]);

  useEffect(() => {
    if (view !== 'game') return;
    const host = canvasRef.current;
    if (!host) return;
    const onWheel = (event: WheelEvent) => {
      if (overlayRef.current !== 'none') return;
      event.preventDefault();
      const step = event.deltaMode === 1 ? event.deltaY * 0.02 : event.deltaY * 0.0009;
      engineRef.current?.nudgeSlice(step);
    };
    host.addEventListener('wheel', onWheel, { passive: false });
    return () => host.removeEventListener('wheel', onWheel);
  }, [view]);

  // __DEMO_HOOK__
  useEffect(() => {
    if (!import.meta.env.DEV) return;
    const params = new URLSearchParams(window.location.search);
    if (params.get('touch')) setIsTouch(true);
    const requested = params.get('level');
    if (requested) startCampaign(Math.max(0, Number(requested) - 1));
  }, [startCampaign]);

  useEffect(() => {
    if (!import.meta.env.DEV) return;
    const demo = new URLSearchParams(window.location.search).get('demo');
    const engine = engineRef.current;
    if (!demo || !engine || !level) return;
    const params = new URLSearchParams(window.location.search);
    const target = Number(demo.split(',')[0]);
    const mx = Number(params.get('mx') ?? '1');
    const mz = Number(params.get('mz') ?? '0');
    const hold = Number(params.get('hold') ?? '3500');
    const timers: number[] = [];
    timers.push(
      window.setTimeout(() => engine.setSliceTarget(Number.isFinite(target) ? target : 0.2), 500),
    );
    timers.push(
      window.setTimeout(() => engine.setMoveInput(Number.isFinite(mx) ? mx : 1, Number.isFinite(mz) ? mz : 0), 1100),
    );
    timers.push(window.setTimeout(() => engine.setMoveInput(0, 0), 1100 + hold));
    const mx2 = Number(params.get('mx2') ?? '0');
    const mz2 = Number(params.get('mz2') ?? '0');
    if (mx2 !== 0 || mz2 !== 0) {
      const hold2 = Number(params.get('hold2') ?? '900');
      timers.push(
        window.setTimeout(() => engine.setMoveInput(mx2, mz2), 1150 + hold),
      );
      timers.push(window.setTimeout(() => engine.setMoveInput(0, 0), 1150 + hold + hold2));
    }
    if (demo.includes('pause')) {
      timers.push(window.setTimeout(() => setOverlay('paused'), 5200));
    }
    return () => timers.forEach((timer) => window.clearTimeout(timer));
  }, [level, view]);

  const toggleTheme = useCallback(() => {
    setSettings((current) => ({ ...current, theme: current.theme === 'dark' ? 'light' : 'dark' }));
  }, []);

  const toggleAudio = useCallback(() => {
    setSettings((current) => ({ ...current, muted: !current.muted }));
    audioRef.current?.unlock();
  }, []);

  const chooseTheme = useCallback((theme: ThemeChoice) => {
    setSettings((current) => ({ ...current, theme }));
  }, []);

  return (
    <div className="relative h-full w-full overflow-hidden bg-app">
      {view === 'game' ? (
        <>
          <div ref={canvasRef} className="absolute inset-0" />

          {hud ? (
            <TopBar
              hud={hud}
              theme={settings.theme}
              muted={settings.muted}
              onMenu={backToMenu}
              onReset={resetCurrent}
              onToggleTheme={toggleTheme}
              onToggleAudio={toggleAudio}
              onPause={() => setOverlay('paused')}
            />
          ) : null}

          {isTouch ? (
            <Joystick
              className="bottom-[168px] top-[72px]"
              onChange={(x, z) => engineRef.current?.setMoveInput(x, z)}
            />
          ) : null}

          {hud ? (
            <div className="pointer-events-none absolute inset-x-0 bottom-0 z-30 px-2.5 pb-2.5 safe-bottom sm:px-4 sm:pb-4">
              <SliceSlider
                value={hud.w}
                markers={hud.markers}
                onChange={(value) => engineRef.current?.setSliceTarget(value)}
                onSnap={() => {
                  const snapped = engineRef.current?.snapToHint();
                  if (typeof snapped === 'number') notify(`Slice snapped to ${snapped.toFixed(2)}`);
                }}
              />
            </div>
          ) : null}

          {overlay === 'paused' && hud ? (
            <PauseSheet
              hud={hud}
              onResume={() => setOverlay('none')}
              onRestart={resetCurrent}
              onMenu={backToMenu}
            />
          ) : null}

          {overlay === 'victory' && victory ? (
            <VictorySheet
              info={victory}
              onNext={handleVictoryNext}
              onReplay={resetCurrent}
              onMenu={backToMenu}
              onShare={handleShare}
            />
          ) : null}
        </>
      ) : (
        <Menu
          campaign={campaign}
          daily={daily}
          todayKey={todayKey}
          pending={pending}
          theme={settings.theme}
          muted={settings.muted}
          onDaily={startDaily}
          onCampaign={startCampaign}
          onPractice={startPractice}
          onOpenSettings={() => setSheet('settings')}
          onOpenHowTo={() => setSheet('how')}
          onToggleTheme={toggleTheme}
          onToggleAudio={toggleAudio}
        />
      )}

      {sheet === 'settings' ? (
        <SettingsSheet
          settings={settings}
          onTheme={chooseTheme}
          onToggleAudio={toggleAudio}
          onResetProgress={handleResetProgress}
          onClose={() => setSheet('none')}
        />
      ) : null}

      {sheet === 'how' ? <HowToSheet onClose={() => setSheet('none')} /> : null}

      {toast ? <Toast key={toast.id} text={toast.text} /> : null}
    </div>
  );
}
