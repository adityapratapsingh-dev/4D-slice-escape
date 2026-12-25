import { useRef, useState } from 'react';
import { Compass } from 'lucide-react';
import type { SliceMarker } from '../../engine/types';
import { clamp01, cx } from '../format';

interface SliceSliderProps {
  value: number;
  markers: SliceMarker[];
  onChange: (value: number) => void;
  onSnap: () => void;
  disabled?: boolean;
}

const TICKS = [0, 0.1, 0.2, 0.3, 0.4, 0.5, 0.6, 0.7, 0.8, 0.9, 1];

export function SliceSlider({ value, markers, onChange, onSnap, disabled }: SliceSliderProps) {
  const railRef = useRef<HTMLDivElement | null>(null);
  const [dragging, setDragging] = useState(false);
  const [dragValue, setDragValue] = useState(value);
  const display = dragging ? dragValue : value;

  const valueFromPointer = (clientX: number): number => {
    const rect = railRef.current?.getBoundingClientRect();
    if (!rect || rect.width === 0) return value;
    return clamp01((clientX - rect.left) / rect.width);
  };

  const commit = (next: number) => {
    setDragValue(next);
    onChange(next);
  };

  return (
    <section
      aria-label="W axis slice control"
      className={cx(
        'pointer-events-auto mx-auto w-full max-w-[600px] rounded-[14px] border border-line/80 bg-panel/80 px-3.5 pb-2.5 pt-2 shadow-bar backdrop-blur-md transition-opacity sm:px-4',
        disabled && 'opacity-50',
      )}
    >
      <div className="flex items-center justify-between">
        <div className="flex items-baseline gap-2">
          <span className="label-caps">Slice depth</span>
          <span className="hidden text-[10px] text-mute sm:inline">drag to phase geometry</span>
        </div>
        <div className="flex items-baseline gap-1.5">
          <span className="text-[10px] uppercase tracking-[0.16em] text-mute">W</span>
          <span className="num text-[13px] font-medium tabular-nums">{display.toFixed(2)}</span>
        </div>
      </div>

      <div className="mt-1 flex items-center gap-2">
        <div
          ref={railRef}
          role="slider"
          tabIndex={0}
          aria-valuemin={0}
          aria-valuemax={1}
          aria-valuenow={Number(display.toFixed(2))}
          aria-valuetext={`slice ${display.toFixed(2)}`}
          aria-label="W slice"
          className="rail flex-1 cursor-pointer"
          onPointerDown={(event) => {
            if (disabled) return;
            const target = event.currentTarget;
            target.setPointerCapture(event.pointerId);
            setDragging(true);
            commit(valueFromPointer(event.clientX));
          }}
          onPointerMove={(event) => {
            if (!dragging || disabled) return;
            commit(valueFromPointer(event.clientX));
          }}
          onPointerUp={(event) => {
            const target = event.currentTarget;
            if (target.hasPointerCapture(event.pointerId)) {
              target.releasePointerCapture(event.pointerId);
            }
            setDragging(false);
          }}
          onPointerCancel={() => setDragging(false)}
          onKeyDown={(event) => {
            if (disabled) return;
            const step = event.shiftKey ? 0.1 : 0.02;
            if (event.key === 'ArrowLeft' || event.key === 'ArrowDown') {
              event.preventDefault();
              onChange(clamp01(display - step));
            } else if (event.key === 'ArrowRight' || event.key === 'ArrowUp') {
              event.preventDefault();
              onChange(clamp01(display + step));
            } else if (event.key === 'Home') {
              event.preventDefault();
              onChange(0);
            } else if (event.key === 'End') {
              event.preventDefault();
              onChange(1);
            }
          }}
        >
          <div className="rail-track" />
          <div className="rail-fill" style={{ width: `${display * 100}%` }} />
          {TICKS.map((tick) => (
            <span
              key={tick}
              className="rail-tick"
              style={{ left: `${tick * 100}%`, height: Math.abs(tick % 0.5) < 1e-9 ? 12 : 8 }}
            />
          ))}
          {markers.map((marker) => (
            <span
              key={`${marker.kind}-${marker.w.toFixed(3)}`}
              className="rail-marker"
              title={
                marker.kind === 'shard'
                  ? `Shard band at W ${marker.w.toFixed(2)}`
                  : `Geometry band at W ${marker.w.toFixed(2)}`
              }
              style={{
                left: `${clamp01(marker.w) * 100}%`,
                backgroundColor:
                  marker.kind === 'shard' ? 'rgb(var(--accent))' : 'rgb(var(--signal) / 0.85)',
                boxShadow: `0 0 8px ${
                  marker.kind === 'shard' ? 'rgb(var(--accent) / 0.7)' : 'rgb(var(--signal) / 0.5)'
                }`,
              }}
            />
          ))}
          <div className="rail-thumb" style={{ left: `${display * 100}%` }}>
            <span className="absolute -top-[7px] left-1/2 h-[7px] w-[1px] -translate-x-1/2 bg-ink/40" />
          </div>
        </div>

        <button
          type="button"
          onClick={onSnap}
          className="grid h-10 w-10 shrink-0 place-items-center rounded-[9px] border border-line/80 text-mute transition-colors hover:border-mute/60 hover:text-ink sm:h-11 sm:w-11"
          aria-label="Snap to the nearest shard band"
          title="Snap to hint band (Space)"
        >
          <Compass size={16} />
        </button>
      </div>

      <div className="mt-0.5 flex justify-between">
        <span className="num text-[9px] text-mute">0.00</span>
        <span className="num text-[9px] text-mute">0.50</span>
        <span className="num text-[9px] text-mute">1.00</span>
      </div>
    </section>
  );
}
