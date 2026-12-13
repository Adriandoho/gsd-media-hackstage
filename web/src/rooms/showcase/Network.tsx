import { ArrowLeft, ArrowRight, Check, Database, Globe2, KeyRound, Maximize2, Server, ShieldCheck, X } from 'lucide-react';
import { useRef, useState } from 'react';
import { Link } from 'react-router';
import { RoomHeader } from '../../components/RoomHeader';
import topology from '../../../../docs/network/topologie.jpg';
import './showcase.css';

const zones = [
  { title: 'DMZ', icon: Globe2, detail: 'Cele două proxy-uri primesc trafic HTTPS doar de la CDN. Niciunul nu poate accesa direct baza de date.' },
  { title: 'Aplicație', icon: Server, detail: 'API-ul primește cereri de la proxy-uri. Workerii randează aici și pot apela servicii externe prin HTTPS.' },
  { title: 'Date', icon: Database, detail: 'Baza de date și seiful de secrete acceptă conexiuni numai din zona aplicației. Nu pot iniția trafic spre internet.' },
  { title: 'Administrare', icon: KeyRound, detail: 'Administratorul ajunge la servere printr-un bastion SSH. Accesul direct la baza de date este blocat.' },
];

// Recorded by Răzvan in Packet Tracer. These are reports, never live requests.
export const checks = [
  ['CDN / WAF', 'Proxy 1', true],
  ['CDN / WAF', 'Proxy 2', true],
  ['Vizitator', 'Proxy 1 direct', false],
  ['Vizitator', 'Site prin CDN', true],
  ['Proxy 1', 'API', true],
  ['Proxy 1', 'Bază de date', false],
  ['API', 'Bază de date', true],
  ['API', 'Furnizor extern', true],
  ['Bază de date', 'Internet', false],
  ['Administrator', 'Bază de date', false],
] as const;

export default function Network() {
  const [zone, select] = useState(2);
  const [filter, show] = useState('Toate');
  const dialog = useRef<HTMLDialogElement>(null);
  const selected = zones[zone];
  const shown = checks.filter(([, , allow]) => filter === 'Toate' || allow === (filter === 'Permise'));
  return <div className="room-page">
    <RoomHeader home>
      <Link to="/acasa" className="tool"><ArrowLeft size={16}/> Acasă</Link>
    </RoomHeader>
    <div className="jury-scroll">
      <article className="network-page">
        <div className="demo-meta"><span>GSD / SISTEME</span> Cisco Packet Tracer 9.0.1</div>
        <h1>Rețea și <em>securitate</em></h1>
        <p>Răzvan a proiectat și testat în simulator rețeaua pentru o versiune găzduită a GSD Media.
          Demo-ul de pe Vercel rulează în browser. Motorul și proiectele creatorului rămân pe Mac.</p>
        <section className="network-layout">
          <div className="zones">
            <div className="demo-caption"><h2 className="sheet-title">Patru zone izolate</h2>
              <button onClick={() => dialog.current?.showModal()} className="tool">Topologie <Maximize2 size={14}/></button>
            </div>
            <div className="zone-map">
              <div className="router"><ShieldCheck size={18}/> R1 + R2 <span>HSRP / OSPF</span></div>
              <div className="zone-keys">
                {zones.map(({ title, icon: Icon }, index) => <button key={title} aria-pressed={zone === index}
                  onClick={() => select(index)} aria-controls="zone-description">
                  <Icon size={20} /><span>VLAN {(index + 1) * 10}</span>{title}
                </button>)}
              </div>
            </div>
            <p id="zone-description" aria-live="polite"><strong>{selected.title}</strong> {selected.detail}</p>
          </div>
          <div className="network-tests">
            <div className="demo-caption"><h2 className="sheet-title">Teste de acces</h2>
              <strong><Check size={15}/>10/10 conform planului</strong></div>
            <div className="filters" role="group" aria-label="Filtrează testele">
              {['Toate', 'Permise', 'Blocate'].map(value => <button key={value} aria-pressed={filter === value}
                onClick={() => show(value)}>{value}</button>)}
            </div>
            <ul aria-label="Rezultate din simulator" aria-live="polite">
              {shown.map(([from, to, allow]) => <li key={from + to}>
                <span>{from}</span><ArrowRight aria-label="către" size={13}/><span>{to}</span>
                <span data-allowed={allow}>{allow ? 'Permis' : 'Blocat'}</span>
              </li>)}
            </ul>
          </div>
        </section>
        <footer className="network-notes">
          <p>Simulare din 13 decembrie 2026, cu asistență AI. Testele acoperă accesul web. Preluarea la avarie, SSH și porturile native ale bazei de date și seifului rămân de verificat.</p>
          <Link className="tool" to="/demo">Încearcă demo-ul <ArrowRight size={16}/></Link>
        </footer>
        <dialog ref={dialog} aria-label="Topologia originală" className="m-auto rounded-lg bg-bg-raised text-text-primary backdrop:bg-black/85">
          <div className="demo-caption px-3 py-1"><h2>Packet Tracer · Răzvan</h2>
            <button className="tool" aria-label="Închide topologia" onClick={() => dialog.current?.close()}><X size={17}/></button>
          </div>
          <a href={topology} target="_blank" rel="noopener noreferrer" title="Deschide imaginea la dimensiunea originală">
            <img className="max-h-[78dvh] max-w-[90vw] object-contain" src={topology}
              alt="Topologia lui Răzvan. Două routere, două switchuri și cele patru VLAN-uri."/>
          </a>
        </dialog>
      </article>
    </div>
  </div>;
}
