import { useRef, type CSSProperties, type PointerEvent } from 'react';
import { motion, useMotionValue, useSpring, useTransform } from 'framer-motion';

export const LOGO_SRC = '/brand/nextform-logo.webp';

// The "N" mark inside the official 1254×1254 logo spans about x 355–900, y 255–755.
// These values crop it with CSS so the original file stays untouched.
const markStyle = (size: number): CSSProperties => ({
  width: size,
  height: size,
  backgroundImage: `url(${LOGO_SRC})`,
  backgroundSize: '224%',
  backgroundPosition: '50% 32%',
  backgroundRepeat: 'no-repeat',
  borderRadius: size * 0.18,
});

/**
 * Official NEXTFORM "N" mark rendered in 3D: stacked layers give it depth, it floats gently,
 * and (when interactive) it tilts toward the pointer.
 */
export function Logo3D({ size = 40, interactive = false, depth = 6, className = '' }: { size?: number; interactive?: boolean; depth?: number; className?: string }) {
  const ref = useRef<HTMLDivElement>(null);
  const px = useMotionValue(0);
  const py = useMotionValue(0);
  const rotateY = useSpring(useTransform(px, [-0.5, 0.5], [-28, 28]), { stiffness: 160, damping: 14 });
  const rotateX = useSpring(useTransform(py, [-0.5, 0.5], [22, -22]), { stiffness: 160, damping: 14 });

  const onMove = (e: PointerEvent<HTMLDivElement>) => {
    if (!interactive || !ref.current) return;
    const r = ref.current.getBoundingClientRect();
    px.set((e.clientX - r.left) / r.width - 0.5);
    py.set((e.clientY - r.top) / r.height - 0.5);
  };
  const onLeave = () => { px.set(0); py.set(0); };
  const step = Math.max(1, size / 40);

  return (
    <div ref={ref} onPointerMove={onMove} onPointerLeave={onLeave} className={'relative inline-block shrink-0 ' + className}
      style={{ width: size, height: size, perspective: size * 8 }} aria-hidden>
      <div className="pointer-events-none absolute inset-0 rounded-full opacity-70"
        style={{ background: 'radial-gradient(circle, rgba(6,216,248,0.45) 0%, rgba(77,158,235,0.15) 45%, transparent 70%)', filter: `blur(${size * 0.25}px)` }} />
      <motion.div
        style={{ rotateX, rotateY, transformStyle: 'preserve-3d', width: size, height: size, willChange: 'transform' }}
        animate={{ y: [0, -size * 0.05, 0], rotateZ: [0, 1.5, 0] }}
        transition={{ duration: 5, repeat: Infinity, ease: 'easeInOut' }}
      >
        {Array.from({ length: depth }, (_, i) => depth - i).map((layer) => (
          <div key={layer} className="absolute inset-0"
            style={{ ...markStyle(size), transform: `translateZ(${-layer * step}px)`, filter: `brightness(${0.35 + 0.08 * (depth - layer)}) saturate(1.3)` }} />
        ))}
        <div className="absolute inset-0" style={{ ...markStyle(size), transform: 'translateZ(0px)', filter: 'drop-shadow(0 0 6px rgba(6,216,248,0.55))' }} />
        <div className="absolute inset-0 mix-blend-screen"
          style={{ borderRadius: size * 0.18, transform: `translateZ(${step}px)`, background: 'linear-gradient(120deg, transparent 30%, rgba(255,255,255,0.22) 48%, transparent 62%)' }} />
      </motion.div>
    </div>
  );
}
