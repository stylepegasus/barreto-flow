import { useMemo, useState } from 'react';
import { AlertTriangle, CheckCircle2, ChevronDown } from 'lucide-react';
import type { PortfolioHealthReport, RowParseIssue } from '../utils/appsScriptMapper';
import { montarConferencia, type GrupoConferido } from '../utils/conferencia';
import { Dica } from './Dica';

const POR_VEZ = 8;

/** Uma faixa só: o que está conferido e quantas pendências restam. O resto abre no clique. */
export function ConferenciaPanel({ relatorio, celulas, hojeISO }: { relatorio: PortfolioHealthReport; celulas: RowParseIssue[]; hojeISO: string }) {
  const [aberto, setAberto] = useState(false);
  const c = useMemo(() => montarConferencia(relatorio, hojeISO, celulas), [relatorio, hojeISO, celulas]);
  const falhas = c.estados.filter((e) => e.motivo);

  return (
    <section aria-label="Conferência" data-testid="conferencia-panel" className="rounded-xl border border-ink/15 bg-card text-sm text-ink">
      <div className="flex flex-wrap items-center justify-between gap-x-6 gap-y-1 px-5 py-2">
        <ul className="flex flex-wrap gap-x-5 gap-y-1">
          {c.estados.map((e) => (
            <li key={e.id} data-testid={`conferencia-${e.id}`} className={`inline-flex items-center gap-1.5 ${e.ok ? 'text-emerald-800' : 'font-semibold text-red-800'}`}>
              {e.ok ? <CheckCircle2 className="h-4 w-4" aria-hidden="true" /> : <AlertTriangle className="h-4 w-4" aria-hidden="true" />}
              <span>{e.nome}{e.achado && <span className="text-ink/70">, {e.achado}</span>}</span>
            </li>
          ))}
        </ul>
        {c.fazer.length + c.tratado.length > 0 && (
          <button
            type="button"
            aria-expanded={aberto}
            onClick={() => setAberto(!aberto)}
            className="inline-flex min-h-11 items-center gap-1.5 font-medium hover:text-gold-ink"
          >
            {c.pendencias ? `${c.pendencias} a resolver` : c.fazer.length ? 'Nada urgente' : 'Nada a resolver'}
            <ChevronDown className={`h-4 w-4 text-gold-ink transition-transform ${aberto ? 'rotate-180' : ''}`} aria-hidden="true" />
          </button>
        )}
      </div>
      {falhas.map((e) => (
        <p key={e.id} role="alert" className="border-t border-red-700/20 bg-red-50 px-5 py-2.5 text-red-900 last:rounded-b-xl">
          {e.motivo}
        </p>
      ))}
      {aberto && (
        <div className="border-t border-ink/12 px-5 pb-4">
          {c.fazer.map((g) => <Grupo key={g.id} g={g} />)}
          {c.tratado.length > 0 && (
            <details className="mt-3 border-t border-ink/12 pt-1">
              <summary className="min-h-11 cursor-pointer py-3 font-medium text-ink/75">Já tratado, sem ação</summary>
              {c.tratado.map((g) => <Grupo key={g.id} g={g} />)}
            </details>
          )}
        </div>
      )}
    </section>
  );
}

function Grupo({ g }: { g: GrupoConferido }) {
  const [todos, setTodos] = useState(false);
  const visiveis = todos ? g.itens : g.itens.slice(0, POR_VEZ);
  return (
    <section data-testid={`conferencia-grupo-${g.id}`} className="pt-4">
      <h3 className="flex items-center gap-2 font-sans text-sm font-semibold">
        {g.titulo} <span className="font-normal tabular-nums text-ink/65">{g.total ?? g.itens.length}</span>
        {g.dica && <Dica texto={g.dica} sobre={g.titulo} />}
      </h3>
      {g.nota && <p className="text-ink/65">{g.nota}</p>}
      <ul className="mt-1 divide-y divide-ink/8 text-ink/85">
        {visiveis.map((i, n) => (
          <li key={`${n}-${i.texto}`} className="break-words py-2">
            {i.detalhes ? (
              <details>
                <summary className="cursor-pointer tabular-nums">{i.texto}{i.depois && <span className="text-ink/60"> Mais adiante.</span>}</summary>
                <ul className="mt-1.5 space-y-1 border-l border-gold/60 pl-3 text-ink/70">
                  {i.detalhes.map((d) => <li key={d}>{d}</li>)}
                </ul>
              </details>
            ) : i.texto}
          </li>
        ))}
      </ul>
      {g.itens.length > POR_VEZ && (
        <button type="button" onClick={() => setTodos(!todos)} className="min-h-9 text-sm font-medium text-gold-ink hover:underline">
          {todos ? 'Mostrar menos' : `Mostrar todos (${g.itens.length})`}
        </button>
      )}
    </section>
  );
}
