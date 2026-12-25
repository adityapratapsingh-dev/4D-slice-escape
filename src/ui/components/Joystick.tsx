import { useRef, useState } from 'react';
import { Move } from 'lucide-react';
import { cx } from '../format';

interface JoystickProps {
  onChange: (x: number, z: number) => void;
  className?: string;
}

const RADIUS = 52;

/** Floating virtual stick — appears wherever a finger lands on the left half. */
export function Joystick({ onChange, className }: JoystickProps) {
  const surfaceRef = useRef<HTMLDivElement | null>(null);
  const pointerRef = useRef<number | null>(null);
  const originRef = useRef<{ x: number; y: number } | null>(null);
  const [origin, setOrigin] = useState<{ x: number; y: number } | null>(null);
  const [knob, setKnob] = useState({ x: 0, y: 0 });

  const release = () => {
    pointerRef.current = null;
    originRef.current = null;
    setOrigin(null);
    setKnob({ x: 0, y: 0 });
    onChange(0, 0);
  };

  const localPoint = (event: React.PointerEvent<HTMLDivElement>) => {
    const rect = event.currentTarget.getBoundingClientRect();
    return { x: event.clientX - rect.left, y: event.clientY - rect.top };
  };

  return (
    <div
      ref={surfaceRef}
      className={cx('pointer-events-auto absolute left-0 w-1/2 touch-none select-none', className)}
      onPointerDown={(event) => {
        if (pointerRef.current !== null) return;
        event.currentTarget.setPointerCapture(event.pointerId);
        pointerRef.current = event.pointerId;
        const point = localPoint(event);
        originRef.current = point;
        setOrigin(point);
        setKnob({ x: 0, y: 0 });
      }}
      onPointerMove={(event) => {
        const start = originRef.current;
        if (pointerRef.current !== event.pointerId || !start) return;
        const point = localPoint(event);
        let dx = point.x - start.x;
        let dy = point.y - start.y;
        const length = Math.hypot(dx, dy);
        if (length > RADIUS) {
          dx = (dx / length) * RADIUS;
          dy = (dy / length) * RADIUS;
        }
        setKnob({ x: dx, y: dy });
        const magnitude = Math.hypot(dx, dy) / RADIUS;
        if (magnitude < 0.14) {
          onChange(0, 0);
          return;
        }
        onChange(dx / RADIUS, dy / RADIUS);
      }}
      onPointerUp={(event) => {
        if (event.currentTarget.hasPointerCapture(event.pointerId)) {
          event.currentTarget.releasePointerCapture(event.pointerId);
        }
        release();
      }}
      onPointerCancel={release}
      onContextMenu={(event) => event.preventDefault()}
      aria-hidden="true"
    >
      {origin ? (
        <>
          <div
            className="absolute rounded-full border border-ink/20 bg-ink/[0.04]"
            style={{
              left: origin.x,
              top: origin.y,
              width: RADIUS * 2,
              height: RADIUS * 2,
              transform: 'translate(-50%, -50%)',
            }}
          />
          <div
            className="absolute rounded-full border border-accent/60 bg-accent/20 backdrop-blur-[1px]"
            style={{
              left: origin.x + knob.x,
              top: origin.y + knob.y,
              width: 46,
              height: 46,
              transform: 'translate(-50%, -50%)',
            }}
          />
        </>
      ) : (
        <div className="pointer-events-none absolute bottom-5 left-5 hidden items-center gap-2 rounded-full border border-line/60 bg-panel/50 px-3 py-2 text-[10px] uppercase tracking-[0.16em] text-mute backdrop-blur-sm sm:flex">
          <Move size={12} />
          Drag to move
        </div>
      )}
    </div>
  );
}
