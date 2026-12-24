import { useEffect, useState } from 'react';
import type { AmbienteTeste } from '../../flow/contrato';
import { Janela } from './ui';

/** Só no ambiente de teste. O texto vem do servidor; em produção, nada disto aparece. */
export function SeloDeTeste({ teste }: { teste: AmbienteTeste }) {
  const [aberto, setAberto] = useState(false);
  const [quem, setQuem] = useState(teste.roteiro[0]?.id ?? '');
  // Quem tem as duas abas abertas precisa saber qual é qual.
  useEffect(() => {
    document.title = 'Teste | Barreto Flow';
  }, []);
  const atual = teste.roteiro.find((r) => r.id === quem) ?? teste.roteiro[0];
  return (
    <>
      <button
        type="button"
        onClick={() => setAberto(true)}
        className="inline-flex min-h-11 items-center gap-2 rounded-xl border border-gold/60 px-3 text-left text-sm font-medium hover:bg-sunken"
      >
        {teste.aviso} <span className="text-gold-ink underline underline-offset-4">Roteiro</span>
      </button>
      {aberto && atual && (
        <Janela titulo={`Roteiro de ${atual.nome}`} onFechar={() => setAberto(false)}>
          <p className="text-sm text-ink/70">{teste.orientacao}</p>
          {teste.roteiro.length > 1 && (
            <div role="group" aria-label="Integrante" className="mt-4 flex flex-wrap gap-2">
              {teste.roteiro.map((r) => (
                <button
                  key={r.id}
                  type="button"
                  aria-pressed={r.id === atual.id}
                  onClick={() => setQuem(r.id)}
                  className={`min-h-11 rounded-xl border px-3 text-sm ${r.id === atual.id ? 'border-gold font-semibold' : 'border-ink/15 text-ink/70 hover:text-ink'}`}
                >
                  {r.nome}
                </button>
              ))}
            </div>
          )}
          <ol className="mt-5 list-decimal space-y-3 pl-5 text-sm leading-relaxed">
            {atual.passos.map((p) => <li key={p}>{p}</li>)}
          </ol>
        </Janela>
      )}
    </>
  );
}
