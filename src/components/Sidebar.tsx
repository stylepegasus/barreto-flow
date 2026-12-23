import React from 'react';
import { LogOut, Moon, Sun, X, type LucideIcon } from 'lucide-react';
import { BrandMark } from './BrandMark';

export interface ItemMenu {
  id: string;
  nome: string;
  icone: LucideIcon;
  contagem?: number;
}

interface SidebarProps {
  grupos: { titulo?: string; itens: ItemMenu[] }[];
  ativo: string;
  onIr: (id: string) => void;
  usuario: { nome: string; funcao: string; email: string };
  tema: 'escuro' | 'claro';
  onTema: () => void;
  onSair: () => void;
  aberta: boolean;
  onFechar: () => void;
}

export const Sidebar: React.FC<SidebarProps> = (props) => (
  <>
    <aside className="hidden border-r border-white/10 lg:block lg:w-[272px] lg:shrink-0">
      <div className="sticky top-0 h-dvh"><Conteudo {...props} /></div>
    </aside>
    {props.aberta && (
      <div className="fixed inset-0 z-50 lg:hidden" role="dialog" aria-modal="true" aria-label="Menu">
        <div className="absolute inset-0 bg-black/60" onClick={props.onFechar} aria-hidden="true" />
        <div className="relative h-full w-[290px] max-w-[88vw] shadow-2xl"><Conteudo {...props} /></div>
      </div>
    )}
  </>
);

/** O menu é sempre escuro, nos dois temas, para o dourado da marca ter contraste. */
function Conteudo({ grupos, ativo, onIr, usuario, tema, onTema, onSair, onFechar }: SidebarProps) {
  return (
    <div className="flex h-full flex-col overflow-y-auto bg-[#0A0A0A] px-4 py-6 text-[#E5E5E5]">
      <div className="flex items-center gap-3 px-2 pb-6">
        <BrandMark />
        <div className="min-w-0 flex-1">
          <p className="font-serif text-base font-bold leading-tight text-white">Barreto Flow</p>
          <p className="mt-0.5 text-xs text-[#C5A880]">Barreto Advocacia</p>
        </div>
        <button type="button" onClick={onFechar} aria-label="Fechar menu" className="inline-flex h-11 w-11 items-center justify-center rounded-xl hover:bg-white/10 lg:hidden">
          <X className="h-5 w-5" />
        </button>
      </div>

      <nav aria-label="Navegação principal" className="flex-1 space-y-6">
        {grupos.map((g, i) => (
          <div key={g.titulo ?? i}>
            {g.titulo && <p className="px-3 pb-2 font-serif text-sm text-[#A3A3A3]">{g.titulo}</p>}
            {g.itens.map(({ id, nome, icone: Icone, contagem }) => (
              <button
                key={id}
                type="button"
                aria-current={ativo === id ? 'page' : undefined}
                onClick={() => {
                  onIr(id);
                  onFechar();
                }}
                className={`flex min-h-11 w-full items-center gap-3 rounded-xl px-3 text-left text-sm transition-colors ${
                  ativo === id ? 'bg-[#C5A880]/18 font-medium text-[#F5D87E]' : 'text-[#E5E5E5]/85 hover:bg-white/8 hover:text-white'
                }`}
              >
                <Icone className="h-4 w-4 shrink-0" />
                <span className="flex-1">{nome}</span>
                {Boolean(contagem) && <span className="rounded-full bg-[#C5A880] px-2 py-0.5 text-xs font-semibold tabular-nums text-[#0A0A0A]">{contagem}</span>}
              </button>
            ))}
          </div>
        ))}
      </nav>

      <div className="mt-6 border-t border-white/10 pt-4">
        <p className="px-3 text-sm font-medium text-white">{usuario.nome}</p>
        <p className="truncate px-3 text-xs text-[#A3A3A3]" title={usuario.email}>{usuario.funcao || usuario.email}</p>
        <div className="mt-3 flex gap-1">
          <button type="button" onClick={onSair} data-testid="sidebar-logout-btn" className="inline-flex min-h-11 flex-1 items-center gap-2 rounded-xl px-3 text-sm hover:bg-white/10">
            <LogOut className="h-4 w-4" /> Sair
          </button>
          <button type="button" onClick={onTema} aria-label={tema === 'escuro' ? 'Usar tema claro' : 'Usar tema escuro'} className="inline-flex h-11 w-11 items-center justify-center rounded-xl hover:bg-white/10">
            {tema === 'escuro' ? <Sun className="h-4 w-4" /> : <Moon className="h-4 w-4" />}
          </button>
        </div>
      </div>
    </div>
  );
}
