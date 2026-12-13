import { Play, X } from 'lucide-react';
import { useRef } from 'react';

export function Promo() {
  const modal = useRef<HTMLDialogElement>(null);
  const video = useRef<HTMLVideoElement>(null);
  return <>
    <button onClick={() => {
      modal.current?.showModal();
      void video.current?.play().catch(() => { /* Keep native controls available. */ });
    }}><Play size={16} />Vezi filmul</button>
    <dialog className="m-auto rounded-lg bg-bg-app text-text-primary backdrop:bg-black/85" ref={modal}
      aria-label="Filmul GSD Media" onClose={() => video.current?.pause()}>
      <button className="tool ml-auto flex!" aria-label="Închide filmul" onClick={() => modal.current?.close()}><X size={18} /></button>
      <video className="max-h-[80dvh] max-w-[90vw]" ref={video} src="./promo.mp4" preload="none" playsInline controls />
    </dialog>
  </>;
}
