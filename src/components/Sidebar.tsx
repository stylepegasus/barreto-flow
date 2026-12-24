import React from 'react';
import { LogOut, Moon, Sun, X, type LucideIcon } from 'lucide-react';
import { BrandMark } from './BrandMark';

export interface ItemMenu {
  id: string;
  nome: string;
  icone: LucideIcon;
  contagem?: number;
  /** Itens seguidos do mesmo grupo ficam juntos, separados por uma linha. */
  grupo?: string;
  /** Telas internas: só aparecem quando a seção está aberta. */
  itens?: { id: string; nome: string }[];
}

interface SidebarProps {
  itens: ItemMenu[];
  ativo: string;
  onIr: (id: string) => void;
  usuario: { nome: string; email: string };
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
function Conteudo({ itens, ativo, onIr, usuario, tema, onTema, onSair, onFechar }: SidebarProps) {
  return (
    <div className="flex h-full flex-col overflow-y-auto bg-[#0A0A0A] px-4 py-6 text-[#E5E5E5]">
      <div className="flex items-center gap-3 px-2 pb-6">
        <BrandMark />
        <p className="min-w-0 flex-1 font-serif text-base font-bold leading-tight text-white">Barreto Flow</p>
        <button type="button" onClick={onFechar} aria-label="Fechar menu" className="inline-flex h-11 w-11 items-center justify-center rounded-xl hover:bg-white/10 lg:hidden">
          <X className="h-5 w-5" />
        </button>
      </div>

      <nav aria-label="Navegação principal" className="flex-1">
        {itens.map(({ id, nome, icone: Icone, contagem, grupo, itens: internas }, n) => {
          const abreGrupo = n > 0 && grupo !== itens[n - 1].grupo;
          const aberta = internas?.some((i) => i.id === ativo) ?? false;
          const atual = ativo === id;
          const abrir = (destino: string) => () => {
            onIr(destino);
            onFechar();
          };
          return (
            <div key={id} className={abreGrupo ? 'mt-3 border-t border-white/10 pt-3' : undefined}>
              {abreGrupo && grupo && itens[n + 1]?.grupo === grupo && <p className="px-3 pb-1 text-xs text-[#E5E5E5]/60">{grupo}</p>}
              <button
                type="button"
                aria-current={atual ? 'page' : undefined}
                aria-expanded={internas ? aberta : undefined}
                onClick={abrir(id)}
                className={`flex min-h-11 w-full items-center gap-3 rounded-xl px-3 text-left text-sm transition-colors ${
                  atual || aberta ? 'bg-[#C5A880]/18 font-medium text-[#F5D87E]' : 'text-[#E5E5E5]/85 hover:bg-white/8 hover:text-white'
                }`}
              >
                <Icone className="h-4 w-4 shrink-0" />
                <span className="flex-1">{nome}</span>
                {Boolean(contagem) && <span className="rounded-full bg-[#C5A880] px-2 py-0.5 text-xs font-semibold tabular-nums text-[#0A0A0A]">{contagem}</span>}
              </button>
              {aberta && (
                <ul className="my-1 ml-5 border-l border-white/15 pl-2">
                  {internas!.map((i) => (
                    <li key={i.id}>
                      <button
                        type="button"
                        aria-current={ativo === i.id ? 'page' : undefined}
                        onClick={abrir(i.id)}
                        className={`flex min-h-10 w-full items-center rounded-lg px-3 text-left text-sm ${
                          ativo === i.id ? 'font-medium text-white' : 'text-[#E5E5E5]/70 hover:bg-white/8 hover:text-white'
                        }`}
                      >
                        {i.nome}
                      </button>
                    </li>
                  ))}
                </ul>
              )}
            </div>
          );
        })}
      </nav>

      <div className="mt-6 border-t border-white/10 pt-4">
        <p className="truncate px-3 text-sm font-medium text-white" title={usuario.email}>{usuario.nome}</p>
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
