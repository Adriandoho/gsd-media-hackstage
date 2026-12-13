import { useEffect, useState } from 'react';
import { jury } from '../rooms/showcase/mode';
import still from '../assets/clac0.webp';
import pose from '../assets/clac1.webp';
import motion from '../assets/clac-motion.webp';

export function Clac({ animate = false }: { animate?: boolean }) {
  const [take, setTake] = useState(0);
  const [alternate, setAlternate] = useState(false);
  const [moving, setMoving] = useState(false);

  useEffect(() => {
    const media = matchMedia('(prefers-reduced-motion: reduce)');
    const stop = () => setMoving(false);
    if (animate && !media.matches) setMoving(true);
    media.addEventListener('change', stop);
    return () => media.removeEventListener('change', stop);
  }, [animate]);
  useEffect(() => {
    if (!moving) return;
    const timer = setTimeout(() => setMoving(false), 3500);
    return () => clearTimeout(timer);
  }, [moving, take]);

  return (
    <button className="clac" type="button" aria-label="Salută-l pe Clac" title="Salută-l pe Clac" onClick={() => {
      if (matchMedia('(prefers-reduced-motion: reduce)').matches) setAlternate(!alternate);
      else if (!moving) { setTake(take + 1); setMoving(true); }
    }}>
      <img key={take} alt="" draggable={false} src={moving ? motion : alternate ? pose : still} />
    </button>
  );
}

export function Welcome({ animate }: { animate?: boolean }) {
  return (
    <>
      <Clac animate={animate} />
      {jury && <span className="text-[11px] text-text-muted">Clac · 3D creat cu AI</span>}
      <h2 className="welcome">Ce creăm <em>azi?
        <svg viewBox="0 0 100 12" aria-hidden="true"><path fill="currentColor"
          d="M1 9 Q37 -3 98 3 L99 5 Q42 3 2 11Z" /></svg>
      </em></h2>
    </>
  );
}
