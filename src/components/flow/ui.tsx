import React, { createContext, useContext, useEffect, useRef, useState } from 'react';
import { Loader2, X } from 'lucide-react';
import { Dica } from '../Dica';
import type { RespostaPainel } from '../../flow/contrato';
import { diasDeAtraso, etapa, type EtapaId, type Permissao } from '../../flow/dominio';

export interface RespostaAcaoTela {
  caso?: { id: string; responsavelId: string | null };
  texto?: string;
  pastaPara?: string | null;
  /** O painel só lê o Drive: a pessoa leva a pasta para cá. */
  moverPara?: string | null;
  desfazivel?: boolean;
}

export interface ContextoPainel {
  p: RespostaPainel;
  /** Executa, atualiza a tela e mostra o resultado. Devolve false se falhou. */
  agir: (caminho: string, corpo: unknown, op?: { metodo?: 'POST' | 'PUT'; ok?: string }) => Promise<boolean>;
  abrirCaso: (id: string) => void;
  avisar: (texto: string, tipo?: 'ok' | 'erro') => void;
}
export const PainelCtx = createContext<ContextoPainel | null>(null);
export function usarPainel() {
  const c = useContext(PainelCtx)!;
  return {
    ...c,
    pode: (x: Permissao) => c.p.permissoes.includes(x),
    nome: (id: string | null | undefined) => c.p.equipe.find((u) => u.id === id)?.nome ?? 'Ninguém',
  };
}

export const dataBR = (iso: string | null | undefined) => (iso ? iso.slice(0, 10).split('-').reverse().join('/') : '');
export const horaBR = (iso: string) =>
  new Date(iso).toLocaleString('pt-BR', { timeZone: 'America/Sao_Paulo', day: '2-digit', month: '2-digit', hour: '2-digit', minute: '2-digit' });
export const plural = (n: number, um: string, varios: string) => `${n} ${n === 1 ? um : varios}`;
export const linkPasta = (id: string) => `https://drive.google.com/drive/folders/${encodeURIComponent(id)}`;
export function linkWhats(telefone: string | null | undefined, texto = ''): string | null {
  const d = String(telefone ?? '').replace(/\D/g, '');
  if (d.length < 10) return null;
  return `https://wa.me/${d.startsWith('55') && d.length > 11 ? d : `55${d}`}${texto ? `?text=${encodeURIComponent(texto)}` : ''}`;
}

const VARIANTES = {
  ouro: 'btn-ouro font-semibold',
  borda: 'border border-ink/25 bg-transparent text-ink hover:border-gold hover:bg-sunken',
  perigo: 'border border-red-700/50 bg-transparent text-red-700 hover:bg-red-50',
  zap: 'border border-zap/50 bg-transparent text-zap hover:bg-emerald-50',
};
const BASE =
  'inline-flex min-h-11 items-center justify-center gap-2 rounded-xl px-4 py-2 text-sm font-medium transition disabled:cursor-not-allowed disabled:opacity-45';

export function Botao({
  variante = 'borda',
  onClick,
  children,
  className = '',
  ...resto
}: Omit<React.ButtonHTMLAttributes<HTMLButtonElement>, 'onClick'> & {
  variante?: keyof typeof VARIANTES;
  onClick?: () => unknown;
}) {
  const [ocupado, setOcupado] = useState(false);
  const vivo = useRef(true);
  useEffect(() => {
    vivo.current = true;
    return () => void (vivo.current = false);
  }, []);
  return (
    <button
      type="button"
      {...resto}
      disabled={resto.disabled || ocupado}
      onClick={async () => {
        setOcupado(true);
        try {
          await onClick?.();
        } finally {
          if (vivo.current) setOcupado(false);
        }
      }}
      className={`${BASE} ${VARIANTES[variante]} ${className}`}
    >
      {ocupado && <Loader2 className="h-4 w-4 animate-spin" aria-hidden="true" />}
      {children}
    </button>
  );
}

export function LinkBotao({ href, children, variante = 'borda' }: { href: string; children: React.ReactNode; variante?: keyof typeof VARIANTES }) {
  return (
    <a href={href} target="_blank" rel="noopener noreferrer" className={`${BASE} ${VARIANTES[variante]}`}>
      {children}
    </a>
  );
}

export function Etiqueta({ tom = 'neutro', children }: { tom?: 'neutro' | 'ouro' | 'alerta' | 'perigo' | 'ok'; children: React.ReactNode }) {
  const cor = {
    neutro: 'border-ink/20 text-ink/75',
    ouro: 'border-gold/40 bg-gold/15 text-gold-ink',
    alerta: 'border-amber-700/40 bg-amber-50 text-amber-800',
    perigo: 'border-red-700/40 bg-red-50 text-red-800',
    ok: 'border-emerald-700/40 bg-emerald-50 text-emerald-800',
  }[tom];
  return <span className={`inline-flex items-center gap-1 rounded-full border px-2.5 py-0.5 text-xs font-medium ${cor}`}>{children}</span>;
}

export function NomeEtapa({ id }: { id: EtapaId }) {
  const e = etapa(id);
  return (
    <span className="inline-flex items-center gap-2 text-xs font-medium text-ink/75">
      <span aria-hidden="true" className="h-2.5 w-2.5 shrink-0 rounded-full" style={{ background: e.cor }} />
      {e.nome}
    </span>
  );
}

export function Prazo({ item }: { item: { prazoEm?: string | null; pausado?: boolean } }) {
  const { p } = usarPainel();
  if (item.pausado) return <Etiqueta tom="alerta">Prazo pausado</Etiqueta>;
  if (!item.prazoEm) return null;
  const atraso = diasDeAtraso(item, p.hoje, p.config.feriados);
  if (atraso > 0) return <Etiqueta tom="perigo">Atrasado há {plural(atraso, 'dia útil', 'dias úteis')}</Etiqueta>;
  if (item.prazoEm <= p.hoje) return <Etiqueta tom="alerta">Vence hoje</Etiqueta>;
  return <Etiqueta>Prazo: {dataBR(item.prazoEm)}</Etiqueta>;
}

export const Cartao: React.FC<{ children: React.ReactNode; className?: string }> = ({ children, className = '' }) => (
  <section className={`vidro p-5 sm:p-6 ${className}`}>{children}</section>
);

/** Título da tela: `sub` é uma linha curta sempre visível; regra longa vai em `dica`. */
export const Titulo: React.FC<{ children: React.ReactNode; sub?: string; dica?: string; acao?: React.ReactNode }> = ({ children, sub, dica, acao }) => (
  <div className="mb-6 flex flex-wrap items-center justify-between gap-4">
    <div className="min-w-0">
      <div className="flex items-center gap-2.5">
        <h1 className="titulo-ouro pb-1 text-2xl font-bold sm:text-3xl">{children}</h1>
        {dica && <Dica texto={dica} sobre={typeof children === 'string' ? children : undefined} />}
      </div>
      {sub && <p className="text-sm text-ink/70">{sub}</p>}
    </div>
    {acao}
  </div>
);

export const Subtitulo: React.FC<{ children: React.ReactNode; nota?: string; dica?: string }> = ({ children, nota, dica }) => (
  <div>
    <h2 className="flex items-center gap-2 text-lg font-bold">
      {children} {dica && <Dica texto={dica} sobre={typeof children === 'string' ? children : undefined} />}
    </h2>
    {nota && <p className="mt-0.5 text-sm text-ink/65">{nota}</p>}
  </div>
);

export const Vazio: React.FC<{ children: React.ReactNode }> = ({ children }) => (
  <p className="rounded-2xl border border-dashed border-ink/20 px-5 py-10 text-center text-sm text-ink/70">{children}</p>
);

export const Alerta: React.FC<{ tom?: 'alerta' | 'perigo'; children: React.ReactNode }> = ({ tom = 'alerta', children }) => (
  <div
    className={`rounded-xl border px-4 py-3 text-sm ${
      tom === 'perigo' ? 'border-red-700/40 bg-red-50 text-red-900' : 'border-amber-700/40 bg-amber-50 text-amber-900'
    }`}
  >
    {children}
  </div>
);

export const Campo: React.FC<{ rotulo: string; children: React.ReactNode; ajuda?: string }> = ({ rotulo, children, ajuda }) => (
  <label className="block text-sm">
    <span className="mb-1.5 flex items-center gap-2 font-medium text-ink/85">
      {rotulo}
      {ajuda && <Dica texto={ajuda} sobre={rotulo} />}
    </span>
    {children}
  </label>
);

export function Marcar({ marcado, onChange, children, tipo = 'checkbox', nome }: {
  marcado: boolean;
  onChange: (v: boolean) => void;
  children: React.ReactNode;
  tipo?: 'checkbox' | 'radio';
  nome?: string;
}) {
  return (
    <label className="flex min-h-11 items-center gap-3 rounded-xl px-2 text-sm hover:bg-sunken">
      <input type={tipo} name={nome} checked={marcado} onChange={(e) => onChange(e.target.checked)} className="h-5 w-5 shrink-0 accent-gold" />
      <span>{children}</span>
    </label>
  );
}

export function Janela({ titulo, onFechar, children }: { titulo: string; onFechar: () => void; children: React.ReactNode }) {
  const ref = useRef<HTMLDialogElement>(null);
  useEffect(() => {
    const d = ref.current;
    d?.showModal();
    return () => d?.close();
  }, []);
  return (
    <dialog
      ref={ref}
      aria-label={titulo}
      onCancel={(e) => {
        e.preventDefault();
        onFechar();
      }}
      className="m-auto max-h-[92dvh] w-[min(720px,calc(100vw-1.5rem))] overflow-y-auto rounded-2xl border border-ink/15 bg-card p-0 text-ink shadow-2xl backdrop:bg-black/65"
    >
      <div className="sticky top-0 z-10 flex items-center justify-between gap-3 border-b border-ink/10 bg-card px-5 py-3">
        <h2 className="text-lg font-bold">{titulo}</h2>
        <button type="button" onClick={onFechar} aria-label="Fechar" className="inline-flex h-11 w-11 items-center justify-center rounded-xl hover:bg-sunken">
          <X className="h-5 w-5" />
        </button>
      </div>
      <div className="p-5">{children}</div>
    </dialog>
  );
}
