import React, { useEffect, useMemo, useState } from 'react';
import { ETAPAS_ATE_PROTOCOLO, etapa, type RegistroHistorico } from '../../flow/dominio';
import type { SemanaIndicadores } from '../../flow/indicadores';
import { api } from '../../services/painelApi';
import { Alerta, Cartao, Subtitulo, Titulo, Vazio, dataBR, horaBR, plural, usarPainel } from './ui';

export const ListaHistorico: React.FC<{ itens: RegistroHistorico[]; semCliente?: boolean }> = ({ itens }) =>
  itens.length === 0 ? (
    <Vazio>Nada registrado ainda.</Vazio>
  ) : (
    <ol className="divide-y divide-ink/10">
      {itens.map((h) => (
        <li key={h.id} className="flex flex-col gap-1 py-3 text-sm sm:flex-row sm:gap-5">
          <time className="w-28 shrink-0 tabular-nums text-ink/60">{horaBR(h.criadoEm)}</time>
          <div className="min-w-0">
            <p><strong className="font-semibold">{h.usuarioNome}:</strong> {h.texto}</p>
            {h.pastaPara && <p className="mt-0.5 text-xs text-ink/60">Pasta: {h.pastaDe ? `de ${h.pastaDe} para ` : ''}{h.pastaPara}</p>}
          </div>
        </li>
      ))}
    </ol>
  );

function useDados<T>(caminho: string, gatilho: unknown) {
  const [r, setR] = useState<{ dados: T | null; erro: string }>({ dados: null, erro: '' });
  useEffect(() => {
    let vivo = true;
    api<T>(caminho).then(
      (dados) => vivo && setR({ dados, erro: '' }),
      (e: Error) => vivo && setR((a) => ({ ...a, erro: e.message }))
    );
    return () => void (vivo = false);
  }, [caminho, gatilho]);
  return r;
}

export function Historico() {
  const { p, pode } = usarPainel();
  const { dados, erro } = useDados<{ itens: RegistroHistorico[] }>('/historico', p);
  const [busca, setBusca] = useState('');
  const [quem, setQuem] = useState('');
  const itens = useMemo(
    () => (dados?.itens ?? []).filter((h) => (!quem || h.usuarioId === quem) && h.texto.toLowerCase().includes(busca.toLowerCase())),
    [dados, busca, quem]
  );
  return (
    <>
      <Titulo
        sub="Quem fez o quê e quando. Ninguém edita nem apaga."
        dica={pode('verTudo') ? 'Mostra as últimas 300 ações do escritório. O histórico inteiro de um caso fica na ficha dele.' : 'Mostra as suas últimas 200 ações.'}
      >
        Histórico
      </Titulo>
      <div className="mb-4 flex flex-col gap-3 sm:flex-row">
        <input aria-label="Buscar no histórico" className="campo sm:max-w-sm" placeholder="Buscar por cliente ou ação" value={busca} onChange={(e) => setBusca(e.target.value)} />
        {pode('verTudo') && (
          <select aria-label="Filtrar por pessoa" className="campo sm:max-w-56" value={quem} onChange={(e) => setQuem(e.target.value)}>
            <option value="">Todas as pessoas</option>
            {p.equipe.map((u) => <option key={u.id} value={u.id}>{u.nome}</option>)}
          </select>
        )}
      </div>
      {erro && <Alerta tom="perigo">{erro}</Alerta>}
      <Cartao>{dados ? <ListaHistorico itens={itens} /> : <p className="text-sm text-ink/60">Carregando...</p>}</Cartao>
    </>
  );
}

export function Indicadores() {
  const { p } = usarPainel();
  const { dados, erro } = useDados<{ semanas: SemanaIndicadores[] }>('/indicadores', p);
  const trabalho = p.casos.filter((c) => c.etapa !== 'ativo');
  const atrasados = trabalho.filter((c) => c.prazoEm && !c.pausado && c.prazoEm < p.hoje).length;
  const urgentes = trabalho.filter((c) => c.urgente).length;
  const blocos: [string, string, string][] = [
    ['Casos em andamento', String(trabalho.length), 'do contrato à emenda'],
    ['Com prazo vencido', String(atrasados), trabalho.length ? `${Math.round((atrasados / trabalho.length) * 100)}% do total` : ''],
    ['Urgentes', String(urgentes), trabalho.length ? `${Math.round((urgentes / trabalho.length) * 100)}% do total` : ''],
    ['Pendentes documentação', String(p.casos.filter((c) => c.etapa === 'pendente_documentacao').length), 'cliente sem resposta'],
  ];
  const etapas = [...ETAPAS_ATE_PROTOCOLO, 'emenda' as const];
  return (
    <>
      <Titulo sub="Mede o andamento dos casos, não o tempo de tela de ninguém.">Indicadores</Titulo>
      {erro && <Alerta tom="perigo">{erro}</Alerta>}
      <div className="grid grid-cols-2 gap-4 lg:grid-cols-4">
        {blocos.map(([r, v, s]) => (
          <Cartao key={r}><p className="text-xs text-ink/65">{r}</p><p className="mt-1 text-3xl font-semibold">{v}</p><p className="mt-1 text-xs text-ink/60">{s}</p></Cartao>
        ))}
      </div>
      <Cartao className="mt-5">
        <Subtitulo nota="Concluídos em cada etapa e, embaixo, a média em dias úteis.">Por semana</Subtitulo>
        <div className="mt-4 overflow-x-auto" tabIndex={0} role="region" aria-label="Tabela de indicadores por semana">
          <table className="w-full min-w-[760px] text-left text-sm tabular-nums">
            <thead className="text-xs text-ink/65">
              <tr>
                <th className="py-2 pr-4 font-medium">Semana de</th>
                {etapas.map((e) => <th key={e} className="py-2 pr-4 font-medium">{etapa(e).nome}</th>)}
                <th className="py-2 pr-4 font-medium">Total</th>
                <th className="py-2 font-medium">Devolvidos</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-ink/10">
              {(dados?.semanas ?? []).map((s) => (
                <tr key={s.inicio}>
                  <th scope="row" className="py-3 pr-4 font-medium">{dataBR(s.inicio)}</th>
                  {etapas.map((e) => (
                    <td key={e} className="py-3 pr-4">
                      {s.concluidos[e] ?? <span className="text-ink/45">0</span>}
                      {s.tempoMedio[e] !== undefined && <span className="block text-xs text-ink/60">{String(s.tempoMedio[e]).replace('.', ',')} d</span>}
                    </td>
                  ))}
                  <td className="py-3 pr-4 font-semibold">{s.totalConcluidos}</td>
                  <td className="py-3">{s.percentualDevolvido}%<span className="block text-xs text-ink/60">{plural(s.devolvidos, 'caso', 'casos')}</span></td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </Cartao>
    </>
  );
}
