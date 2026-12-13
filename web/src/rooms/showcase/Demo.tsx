import { ArrowUpRight, Check, Columns2, House, Pause, Play, RotateCcw, Scissors } from 'lucide-react';
import { useEffect, useState } from 'react';
import { Link, useParams } from 'react-router';
import { Button, buttonClass } from '../../components/Button';
import { RoomHeader } from '../../components/RoomHeader';
import angle from '../../../../design-lab/assets/f0.webp';
import detail from '../../../../design-lab/assets/f1.webp';
import front from '../../../../design-lab/assets/f2.webp';
import side from '../../../../design-lab/assets/f3.webp';
import './showcase.css';

const shots = [
  { title: 'Suspensie', src: angle },
  { title: 'Detaliu', src: detail },
  { title: 'Frontal', src: front },
  { title: 'Profil', src: side },
];
const duration = 6;
const format = (index: number) => String(index + 1).padStart(2, '0');
const key = 'gsd.jury.opening';

function initialShot() {
  try {
    const saved = sessionStorage.getItem(key);
    if (saved && /^[0-3]$/.test(saved)) return Number(saved);
  } catch { /* Optional on restricted browsers. */ }
  return null;
}

function Plan({ chosen, select }: { chosen: number | null; select: (id: number) => void }) {
  return <section className="demo-plan" aria-label="Planșă de selecție">
    <div className="demo-meta"><span>FREQ / 01</span> Demo fictiv · Generat cu AI</div>
    <p className="demo-line">Vreau un spot de șase secunde pentru <b>@FREQ</b>. Roșu intens, patru unghiuri și un final pe logo.</p>
    <div className="contact-sheet">
      <div className="demo-caption"><h2 className="sheet-title">Planșă 01</h2><span>Alege primul cadru</span></div>
      <div className="frames">
        {shots.map(({ title, src }, index) => <button key={title} aria-pressed={chosen === index}
          className={'frame-choice' + (chosen === index ? ' chosen' : '')} onClick={() => select(index)}>
          <img alt={'Căști FREQ · ' + title} src={src} width="800" height="480" />
          <span className="frame-caption">{format(index)} / {title}
            {chosen === index ? <strong><Check size={13} />Ales</strong> : <span>3D · AI</span>}
          </span>
        </button>)}
      </div>
    </div>
    <footer className="demo-footer">
      <span role="status">{chosen === null ? 'Poți schimba oricând selecția.' : 'Deschidere · ' + shots[chosen].title}</span>
      {chosen !== null ? <Link className={buttonClass()} to="/demo/montaj">Montează <Scissors size={15}/></Link>
        : <Button disabled>Montează <Scissors size={15}/></Button>}
    </footer>
  </section>;
}

// Both previews sample the same playhead. Only the edit changes.
function Frame({ chosen, version, time }: { chosen: number; version: number; time: number }) {
  const shot = Math.min(3, Math.floor(time / 1.5));
  const progress = (time - shot * 1.5) / 1.5;
  const order = [chosen, ...[2, 0, 3, 1].filter(n => n !== chosen)];
  const current = shots[order[shot]];
  const scale = 1 + .16 * (shot % 2 ? 1 - progress : progress);
  return <figure className="cut">
    <div className="cut-image">
      <img alt={'FREQ · ' + current.title} src={current.src}
        style={{ transform: version === 2 ? 'scale(' + scale + ')' : undefined }} />
      {version === 2 && <div className="cut-type" data-final={shot === 3}>
        <span>FREQ<span className="cut-mark">.</span></span>
        <small>{shot === 3 ? 'DĂ VOLUM.' : 'HI–FI   /   01'}</small>
      </div>}
    </div>
    <figcaption>v{version} · {version === 1 ? 'Montaj simplu' : 'Mișcare și titluri'}</figcaption>
  </figure>;
}

function Player({ chosen }: { chosen: number }) {
  const [version, setVersion] = useState(2);
  const [compare, setCompare] = useState(false);
  const [approved, approve] = useState<number>();
  const [exported, finish] = useState(false);
  const [playing, play] = useState(false);
  const [time, seek] = useState(0);
  useEffect(() => {
    if (!playing) return;
    let previous = performance.now();
    let id: number;
    const step = (now: number) => {
      const dt = Math.max(0, now - previous) / 1000;
      previous = now;
      seek(t => Math.min(duration, t + dt));
      id = requestAnimationFrame(step);
    };
    id = requestAnimationFrame(step);
    return () => cancelAnimationFrame(id);
  }, [playing]);
  useEffect(() => { if (time >= duration) play(false); }, [time]);
  const selected = approved === version;
  return <section className="cut-room" aria-label="Montaj demonstrativ">
    <div className="demo-meta"><span>FREQ / 02</span> Demo fictiv · Generat cu AI</div>
    <div className="cut-actions">
      <Link to="/demo" className="tool"><RotateCcw size={14} />Cadru {format(chosen)}</Link>
      <div className="cut-actions">
        {[1, 2].map(n => <button key={n} className="tool" aria-pressed={version === n}
          onClick={() => { setVersion(n); setCompare(false); }}>v{n}{approved === n && <Check size={12}/>}</button>)}
        <button className="tool" aria-pressed={compare} onClick={() => setCompare(!compare)}>
          <Columns2 size={15} />Compară</button>
      </div>
    </div>
    <div className="cuts" data-compare={compare}>
      {(compare ? [1, 2] : [version]).map(n => <Frame key={n} chosen={chosen} version={n} time={time}/>)}
    </div>
    <div className="cut-transport">
      <button className="tool" aria-label={playing ? 'Pauză' : 'Redă'} onClick={() => {
        if (time >= duration) seek(0);
        play(!playing);
      }}>{playing ? <Pause size={18}/> : <Play size={18} fill="currentColor"/>}</button>
      <input type="range" min="0" max={duration} step=".01" value={time} aria-label="Poziție în montaj"
        aria-valuetext={time.toFixed(1) + ' secunde'} onChange={event => { play(false); seek(event.target.valueAsNumber); }}/>
      <output>{time.toFixed(1)} / 6 s</output>
    </div>
    <footer className="demo-footer">
      <span role="status">{selected ? exported ? 'Export simulat · v' + version + ' · Fără fișier video' : 'v' + version + ' aprobată'
        : 'Versiunea selectată · v' + version}</span>
      {selected ? exported ? <Link to="/retea" className={buttonClass('secondary')}>Vezi rețeaua <ArrowUpRight size={15}/></Link>
        : <Button onClick={() => finish(true)}>Simulează exportul</Button>
        : <Button onClick={() => { approve(version); finish(false); setCompare(false); }}><Check size={16}/>Aprobă v{version}</Button>}
    </footer>
  </section>;
}

export default function Demo() {
  const { room } = useParams();
  const [chosen, choose] = useState<number | null>(initialShot);
  const editing = room === 'montaj';
  return <div className="room-page">
    <RoomHeader demo label="FREQ · Lansare">
      <Link className="tool" to="/acasa" aria-label="Înapoi acasă"><House size={16}/></Link>
    </RoomHeader>
    <div className="jury-scroll" key={room}>
      {!editing ? <Plan chosen={chosen} select={index => {
        choose(index);
        try { sessionStorage.setItem(key, String(index)); } catch { /* Optional. */ }
      }}/> : chosen !== null ? <Player chosen={chosen} /> :
        <section className="m-auto flex flex-col items-center gap-4 text-center">
          <h2 className="t-heading">Alege deschiderea spotului FREQ</h2>
          <p className="text-text-muted">Proiect demo · Simulare AI</p>
          <Link className={buttonClass()} to="/demo">Alege un cadru în AI Studio</Link>
        </section>}
    </div>
  </div>;
}
