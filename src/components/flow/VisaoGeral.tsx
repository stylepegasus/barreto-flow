import React, { useState } from 'react';
import { ETAPAS, NOME_TAREFA, diasDeAtraso, diasUteisEntre, etapa, ordenarCasos, urgenteAgora, type Caso } from '../../flow/dominio';
import { AcoesGestao } from './Caso';
import { Botao, Cartao, Etiqueta, Prazo, Subtitulo, Titulo, plural, usarPainel } from './ui';

export function VisaoGeral() {
  const { p, nome, abrirCaso } = usarPainel();
  const [quem, setQuem] = useState('');
  const [tipo, setTipo] = useState('');
  const [so, setSo] = useState<'' | 'urgente' | 'atraso'>('');
  const [busca, setBusca] = useState('');
  const atraso = (x: { prazoEm?: string | null; pausado?: boolean }) => diasDeAtraso(x, p.hoje, p.config.feriados) > 0;

  const carga = p.equipe
    .filter((u) => u.ativo)
    .map((u) => {
      // A emenda aparece como tarefa; contar também o caso dobraria a carga.
      const itens = [
        ...p.casos.filter((c) => c.responsavelId === u.id && c.etapa !== 'emenda' && !c.pausado).map((c) => ({ ...c, casoId: c.id as string | null, urgente: urgenteAgora(c), desde: c.entrouNaEtapaEm, oQue: etapa(c.etapa).nome })),
        ...p.tarefas.filter((t) => t.responsavelId === u.id).map((t) => ({ ...t, pausado: false, desde: t.criadaEm.slice(0, 10), oQue: NOME_TAREFA[t.tipo] })),
      ].sort((a, b) => Number(b.urgente) - Number(a.urgente) || a.desde.localeCompare(b.desde));
      const maisAntiga = itens.map((i) => i.desde).sort()[0];
      return { u, itens, total: itens.length, atrasados: itens.filter(atraso).length, dias: maisAntiga ? diasUteisEntre(maisAntiga, p.hoje, p.config.feriados) : 0 };
    })
    .sort((a, b) => b.total - a.total);
  const maximo = Math.max(1, ...carga.map((c) => c.total));

  const casos = p.casos
    .filter((c) => (!quem || c.responsavelId === quem) && (!tipo || c.tipo === tipo) && (so !== 'urgente' || urgenteAgora(c)) && (so !== 'atraso' || atraso(c)))
    .filter((c) => `${c.cliente} ${c.numeroProcesso ?? ''}`.toLowerCase().includes(busca.toLowerCase()))
    .sort(ordenarCasos);
  const colunas = ETAPAS.filter((e) => e.id !== 'encerrado');

  return (
    <>
      <Titulo sub="Quem está com o quê, por pessoa e por etapa.">Visão geral</Titulo>

      <Cartao>
        <Subtitulo nota="Clique no nome para ver a fila. Caso aguardando documento não conta.">Carga da equipe</Subtitulo>
        <ul className="mt-4 space-y-3">
          {carga.map(({ u, itens, total, atrasados, dias }) => (
            <li key={u.id} className="grid grid-cols-[6.5rem_1fr] items-center gap-x-4 gap-y-1 text-sm sm:grid-cols-[8rem_1fr_17rem]">
              <button type="button" className="min-h-11 text-left font-medium hover:text-gold-ink" aria-expanded={quem === u.id} onClick={() => setQuem(quem === u.id ? '' : u.id)}>{u.nome}</button>
              <div aria-hidden="true" className="flex h-3 gap-0.5" title={`${total} no total, ${atrasados} em atraso`}>
                {total - atrasados > 0 && <span className="rounded-r bg-gold" style={{ width: `${((total - atrasados) / maximo) * 100}%` }} />}
                {atrasados > 0 && <span className="rounded-r bg-[#D9534A]" style={{ width: `${(atrasados / maximo) * 100}%` }} />}
              </div>
              <p className="col-start-2 text-ink/75 sm:col-start-3">
                {total === 0 ? 'Livre' : `${plural(total, 'pendência', 'pendências')}${atrasados ? `, ${atrasados} em atraso` : ''}${dias > 0 ? `; a mais antiga há ${plural(dias, 'dia útil', 'dias úteis')}` : ''}`}
              </p>
              {quem === u.id && total > 0 && (
                <ul aria-label={`Fila de ${u.nome}`} className="col-span-full mb-2 divide-y divide-ink/10 rounded-xl border border-ink/12 bg-sunken/60 px-4">
                  {itens.map((i) => (
                    <li key={i.id}>
                      <button type="button" disabled={!i.casoId} onClick={() => i.casoId && abrirCaso(i.casoId)} className="grid min-h-12 w-full items-center gap-x-4 gap-y-1 py-2 text-left enabled:hover:text-gold-ink sm:grid-cols-[1fr_1fr_13rem]">
                        <span className="font-medium">{i.cliente}</span>
                        <span className="text-ink/75">{i.oQue}</span>
                        <span className="flex flex-wrap gap-1.5 sm:justify-end">{i.urgente && <Etiqueta tom="perigo">Urgente</Etiqueta>}<Prazo item={i} /></span>
                      </button>
                    </li>
                  ))}
                </ul>
              )}
            </li>
          ))}
        </ul>
        <p className="mt-4 flex gap-5 text-xs text-ink/65">
          <span className="flex items-center gap-2"><span className="h-2.5 w-2.5 rounded-sm bg-gold" />No prazo</span>
          <span className="flex items-center gap-2"><span className="h-2.5 w-2.5 rounded-sm bg-[#D9534A]" />Em atraso</span>
        </p>
      </Cartao>

      <div className="my-5 grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
        <input aria-label="Buscar caso" className="campo" placeholder="Cliente ou processo" value={busca} onChange={(e) => setBusca(e.target.value)} />
        <select aria-label="Pessoa" className="campo" value={quem} onChange={(e) => setQuem(e.target.value)}>
          <option value="">Todas as pessoas</option>
          {p.equipe.map((u) => <option key={u.id} value={u.id}>{u.nome}</option>)}
        </select>
        <select aria-label="Situação" className="campo" value={so} onChange={(e) => setSo(e.target.value as typeof so)}>
          <option value="">Qualquer situação</option>
          <option value="urgente">Só urgentes</option>
          <option value="atraso">Só em atraso</option>
        </select>
        <select aria-label="Tipo" className="campo" value={tipo} onChange={(e) => setTipo(e.target.value)}>
          <option value="">Todos os tipos</option>
          <option value="acao_nova">Ação nova</option>
          <option value="execucao">Execução</option>
        </select>
      </div>

      <div className="-mx-4 flex snap-x gap-4 overflow-x-auto px-4 pb-4 sm:mx-0 sm:px-0" tabIndex={0} role="region" aria-label="Quadro de casos por etapa">
        {colunas.map((e) => {
          const lista = casos.filter((c) => c.etapa === e.id);
          return (
            <section key={e.id} aria-label={e.nome} className="w-72 shrink-0 snap-start rounded-2xl border border-ink/10 bg-card/60 p-3">
              <h2 className="mb-3 flex items-center gap-2 border-t-2 px-1 pt-3 text-sm font-bold" style={{ borderColor: e.cor }}>
                <span className="flex-1">{e.nome}</span><span className="tabular-nums text-ink/65">{lista.length}</span>
              </h2>
              <Coluna casos={lista} abrir={abrirCaso} nome={nome} />
            </section>
          );
        })}
      </div>
    </>
  );
}

function Coluna({ casos, abrir, nome }: { casos: Caso[]; abrir: (id: string) => void; nome: (id: string | null) => string }) {
  const [limite, setLimite] = useState(25);
  if (!casos.length) return <p className="px-1 pb-2 text-sm text-ink/55">Vazio</p>;
  return (
    <div className="space-y-3">
      {casos.slice(0, limite).map((c) => (
        <article key={c.id} className="rounded-xl border border-ink/12 bg-card p-3">
          <button type="button" className="block w-full text-left" onClick={() => abrir(c.id)}>
            <span className="block font-semibold hover:text-gold-ink">{c.cliente}</span>
            <span className="mt-0.5 block text-xs text-ink/65">{c.assunto}{c.responsavelId ? `, com ${nome(c.responsavelId)}` : ''}</span>
          </button>
          <div className="mt-2 flex flex-wrap gap-1.5">
            {urgenteAgora(c) && <Etiqueta tom="perigo">Urgente</Etiqueta>}
            <Prazo item={c} />
            {c.motivoDevolucao && <Etiqueta tom="alerta">Devolvido</Etiqueta>}
            {c.etapa === 'pendente_documentacao' && c.etapaOrigem && <Etiqueta>Veio de {etapa(c.etapaOrigem).nome}</Etiqueta>}
          </div>
          <div className="mt-3 flex flex-wrap gap-2 empty:hidden"><AcoesGestao casoId={c.id} /></div>
        </article>
      ))}
      {casos.length > limite && <Botao className="w-full" onClick={() => setLimite(limite + 50)}>Mostrar mais {casos.length - limite}</Botao>}
    </div>
  );
}
