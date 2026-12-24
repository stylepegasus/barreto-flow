import { useEffect, useId, useRef, useState } from 'react';

/**
 * Explicação escondida: um "!" discreto que mostra uma frase curta ao passar o
 * mouse, focar pelo teclado ou tocar. Aviso crítico não entra aqui: fica na tela.
 */
export function Dica({ texto, sobre }: { texto: string; sobre?: string }) {
  const id = useId();
  const botao = useRef<HTMLButtonElement>(null);
  const bolha = useRef<HTMLSpanElement>(null);
  const [aberta, setAberta] = useState(false);

  useEffect(() => {
    const b = botao.current;
    const el = bolha.current;
    if (!aberta || !b || !el) return;
    // popover: fica acima de janelas abertas e nunca é cortado por uma tabela.
    el.showPopover?.();
    const r = b.getBoundingClientRect();
    const x = r.left + r.width / 2 - el.offsetWidth / 2;
    const cima = r.top - el.offsetHeight - 8;
    el.style.left = `${Math.max(8, Math.min(x, window.innerWidth - el.offsetWidth - 8))}px`;
    el.style.top = `${cima < 8 ? r.bottom + 8 : cima}px`;

    const fechar = () => setAberta(false);
    const fora = (e: PointerEvent) => {
      if (!b.contains(e.target as Node)) fechar();
    };
    const esc = (e: KeyboardEvent) => {
      if (e.key !== 'Escape') return;
      // Fecha só a dica, não a janela em que ela está.
      e.preventDefault();
      e.stopPropagation();
      fechar();
    };
    document.addEventListener('pointerdown', fora);
    document.addEventListener('keydown', esc, true);
    window.addEventListener('scroll', fechar, true);
    return () => {
      el.hidePopover?.();
      document.removeEventListener('pointerdown', fora);
      document.removeEventListener('keydown', esc, true);
      window.removeEventListener('scroll', fechar, true);
    };
  }, [aberta]);

  return (
    <span className="relative inline-flex align-middle">
      <button
        ref={botao}
        type="button"
        aria-label={sobre ? `Sobre ${sobre}` : 'Explicação'}
        aria-describedby={aberta ? id : undefined}
        onMouseEnter={() => setAberta(true)}
        onMouseLeave={() => setAberta(false)}
        onFocus={() => setAberta(true)}
        onBlur={() => setAberta(false)}
        onClick={(e) => {
          e.preventDefault();
          e.stopPropagation();
          setAberta(true);
        }}
        className="relative inline-flex h-4 w-4 items-center justify-center rounded-full border border-ink/30 font-sans text-[10px] font-semibold leading-none text-ink/60 transition-colors before:absolute before:-inset-2.5 hover:border-gold hover:text-gold-ink"
      >
        !
      </button>
      <span
        ref={bolha}
        id={id}
        role="tooltip"
        popover="manual"
        className="pointer-events-none fixed inset-auto m-0 w-max max-w-[min(17rem,calc(100vw-1rem))] rounded-lg border border-gold/40 bg-solid px-3 py-2 text-left font-sans text-xs font-normal leading-relaxed text-onsolid shadow-xl"
      >
        {texto}
      </span>
    </span>
  );
}
