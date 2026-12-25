import React, { useState } from 'react';
import { ETAPAS, NOME_PERFIL, etapa, notasDeAcesso, pode as podePessoa, podeTerAssinatura, type Configuracao, type EtapaTrabalho } from '../../flow/dominio';
import type { Pessoa } from '../../flow/contrato';
import { Dica } from '../Dica';
import { Alerta, Botao, Campo, Cartao, Etiqueta, Janela, Marcar, Subtitulo, Titulo, dataBR, usarPainel } from './ui';

const ORDEM: EtapaTrabalho[] = ['contrato', 'minuta', 'execucao', 'correcao', 'protocolo', 'emenda'];

export function Equipe() {
  const { p, agir, nome } = usarPainel();
  const [editar, setEditar] = useState<Pessoa | 'nova' | null>(null);
  const [c, setC] = useState<Configuracao>(p.config);
  const [feriados, setFeriados] = useState(p.config.feriados.map(dataBR).join('\n'));
  const pessoas = p.equipe.filter((u) => u.ativo);
  const semEmail = pessoas.filter((u) => !u.email);
  const datas = feriados.split(/[\s,;]+/).filter(Boolean);
  const iso = datas.map((d) => (/^\d{2}\/\d{2}\/\d{4}$/.test(d) ? d.split('/').reverse().join('-') : null));
  const ruim = datas.find((_, i) => !iso[i]);
  const seletor = (rotulo: string, valor: string, mudar: (v: string) => void, serve = (_: Pessoa) => true) => (
    <select aria-label={rotulo} className="campo" value={valor} onChange={(e) => mudar(e.target.value)}>
      {p.equipe.filter((u) => (u.ativo && serve(u)) || u.id === valor).map((u) => <option key={u.id} value={u.id}>{u.nome}</option>)}
    </select>
  );
  const numero = (rotulo: string, valor: number, mudar: (v: number) => void) => (
    <input aria-label={rotulo} type="number" min={1} max={60} className="campo" value={valor} onChange={(e) => mudar(Number(e.target.value))} />
  );

  return (
    <>
      <Titulo sub="Quem entra, quem responde por cada etapa e em quantos dias.">Equipe e regras</Titulo>

      <Cartao>
        <div className="flex flex-wrap items-center justify-between gap-3">
          <Subtitulo nota="O bloqueio vale na hora." dica="Honorários: só Gilmar, Paulo e Luis. Protocolo: da equipe atual, só Gilmar e Paulo registram. O servidor confere a cada clique.">Acessos</Subtitulo>
          <Botao onClick={() => setEditar('nova')}>Nova pessoa</Botao>
        </div>
        {semEmail.length > 0 && <div className="mt-3"><Alerta>Sem e-mail, a pessoa não consegue entrar: {semEmail.map((u) => u.nome).join(', ')}.</Alerta></div>}
        <ul className="mt-3 divide-y divide-ink/10">
          {p.equipe.map((u) => (
            <li key={u.id} className="flex flex-wrap items-center justify-between gap-3 py-3">
              <div className="min-w-0">
                <p className="font-medium">{u.nome} {!u.ativo && <Etiqueta tom="perigo">Bloqueado</Etiqueta>}{notasDeAcesso(u).map((n) => <Dica key={n} texto={n} />)}</p>
                <p className="break-words text-sm text-ink/65">{u.email || 'Sem e-mail'}<br />{[NOME_PERFIL[u.perfil], podePessoa(u, 'honorarios') && 'vê honorários', u.assinaProtocolo && 'assina protocolo'].filter(Boolean).join('; ')}</p>
              </div>
              <div className="flex gap-2">
                <Botao onClick={() => setEditar(u)}>Editar</Botao>
                {u.id !== p.usuario.id && (
                  <Botao variante={u.ativo ? 'perigo' : 'borda'} onClick={() => agir(`/usuarios/${u.id}`, { ...u, ativo: !u.ativo }, { metodo: 'PUT', ok: `${u.nome}: ${u.ativo ? 'acesso bloqueado' : 'acesso liberado'}.` })}>
                    {u.ativo ? 'Bloquear' : 'Liberar'}
                  </Botao>
                )}
              </div>
            </li>
          ))}
        </ul>
      </Cartao>

      <Cartao className="mt-5">
        <Subtitulo nota="Prazos em dias úteis. A mudança vale da próxima etapa de cada caso em diante.">Etapas</Subtitulo>
        <div className="mt-4 space-y-5">
          {ORDEM.map((e) => (
            <div key={e} className="grid items-center gap-3 sm:grid-cols-[9rem_1fr_1fr_6rem]">
              <p className="font-medium">{etapa(e).nome}</p>
              <Campo rotulo="Responsável">{seletor(`Responsável: ${etapa(e).nome}`, c.responsaveis[e], (v) => setC({ ...c, responsaveis: { ...c.responsaveis, [e]: v } }))}</Campo>
              <Campo rotulo="Substituto">{seletor(`Substituto: ${etapa(e).nome}`, c.substitutos[e], (v) => setC({ ...c, substitutos: { ...c.substitutos, [e]: v } }))}</Campo>
              <Campo rotulo="Prazo">{numero(`Prazo: ${etapa(e).nome}`, c.prazos[e], (v) => setC({ ...c, prazos: { ...c.prazos, [e]: v } }))}</Campo>
            </div>
          ))}
        </div>
        <div className="mt-6 grid gap-4 border-t border-ink/10 pt-5 sm:grid-cols-2">
          <Campo rotulo="Prazo de cada etapa em caso urgente">{numero('Prazo de cada etapa em caso urgente', c.prazoUrgente, (v) => setC({ ...c, prazoUrgente: v }))}</Campo>
          <span className="hidden sm:block" />
          <Campo rotulo="Aguardar documentos por até (dias úteis)">{numero('Limite de documentos', c.limiteDocumentos, (v) => setC({ ...c, limiteDocumentos: v }))}</Campo>
          <Campo rotulo="Em caso urgente, até">{numero('Limite de documentos em caso urgente', c.limiteDocumentosUrgente, (v) => setC({ ...c, limiteDocumentosUrgente: v }))}</Campo>
          <Campo rotulo="Cobra documentos do cliente">{seletor('Cobra documentos do cliente', c.cobraDocumentos, (v) => setC({ ...c, cobraDocumentos: v }))}</Campo>
          <Campo rotulo="Avalia caso parado e cobrança">{seletor('Avalia caso parado e cobrança', c.avisaCasoParado, (v) => setC({ ...c, avisaCasoParado: v }), (u) => podePessoa(u, 'honorarios'))}</Campo>
          <Campo rotulo="Recebe decisão sobre alimentos">{seletor('Recebe decisão sobre alimentos', c.recebeDecisao, (v) => setC({ ...c, recebeDecisao: v }))}</Campo>
          <Campo rotulo="Recebe audiência">{seletor('Recebe audiência', c.recebeAudiencia, (v) => setC({ ...c, recebeAudiencia: v }))}</Campo>
          <div className="sm:col-span-2">
            <Campo rotulo="Feriados locais e pontos facultativos" ajuda="Um por linha, como 30/11/2027. Os nacionais já são calculados. A suspensão de prazos dos tribunais não entra aqui.">
              <textarea className="campo tabular-nums" rows={5} value={feriados} onChange={(e) => setFeriados(e.target.value)} />
            </Campo>
          </div>
        </div>
        <div className="mt-6 border-t border-ink/10 pt-5">
          <Subtitulo
            nota={p.drive.ligado ? 'Ao salvar, a pasta muda de nome também no Drive.' : 'Vale só no painel. No Drive, renomeie à mão.'}
            dica={p.drive.ligado ? 'O painel só renomeia a pasta da etapa. Os arquivos ficam onde estão e nada é apagado.' : 'O painel lê o Drive e não muda nada nele.'}
          >
            Nomes das pastas
          </Subtitulo>
          <div className="mt-4 grid gap-4 sm:grid-cols-2">
            {ETAPAS.map((e) => (
              <Campo key={e.id} rotulo={e.nome}>
                <input className="campo" maxLength={80} value={c.pastas[e.id]} onChange={(x) => setC({ ...c, pastas: { ...c.pastas, [e.id]: x.target.value } })} />
              </Campo>
            ))}
          </div>
        </div>
        {ruim && <div className="mt-3"><Alerta tom="perigo">Data inválida: {ruim}</Alerta></div>}
        <Botao variante="ouro" className="mt-5" disabled={Boolean(ruim)} onClick={() => agir('/config', { ...c, feriados: iso }, { metodo: 'PUT', ok: 'Regras salvas. Valem para os próximos casos.' })}>Salvar regras</Botao>
      </Cartao>

      <Cartao className="mt-5">
        <Subtitulo nota="Ligada, o teor das publicações sai do escritório e vai para a Anthropic." dica="O teor pode levar nome de criança e segredo de justiça. Por isso só o Gilmar autoriza, e a autorização fica no histórico.">Sugestão de tipo pelo Claude</Subtitulo>
        <p className="mt-3 text-sm">
          {!p.claude.configurado ? 'A chave ainda não foi instalada no servidor.' : p.config.claudeAutorizadoEm ? `Autorizada por ${nome(p.config.claudeAutorizadoPor)} em ${dataBR(p.config.claudeAutorizadoEm)}.` : 'Não autorizada.'}
        </p>
        {(p.claude.configurado || p.config.claudeAutorizadoEm) && (
          <Botao className="mt-4" variante={p.config.claudeAutorizadoEm ? 'perigo' : 'ouro'}
            onClick={() => agir('/config', { claudeAutorizado: !p.config.claudeAutorizadoEm }, { metodo: 'PUT', ok: p.config.claudeAutorizadoEm ? 'Envio desligado.' : 'Envio autorizado e registrado no histórico.' })}>
            {p.config.claudeAutorizadoEm ? 'Desligar o envio' : 'Autorizo o envio do teor'}
          </Botao>
        )}
      </Cartao>
      {editar && <EditarPessoa pessoa={editar === 'nova' ? null : editar} onFechar={() => setEditar(null)} />}
    </>
  );
}

function EditarPessoa({ pessoa, onFechar }: { pessoa: Pessoa | null; onFechar: () => void }) {
  const { agir } = usarPainel();
  const [f, setF] = useState({ nome: pessoa?.nome ?? '', email: pessoa?.email ?? '', funcao: pessoa?.funcao ?? '', perfil: pessoa?.perfil ?? 'equipe', assinaProtocolo: pessoa?.assinaProtocolo ?? false, ativo: pessoa?.ativo ?? true });
  return (
    <Janela titulo={pessoa ? pessoa.nome : 'Nova pessoa'} onFechar={onFechar}>
      <div className="grid gap-4 sm:grid-cols-2">
        <Campo rotulo="Nome"><input className="campo" value={f.nome} onChange={(e) => setF({ ...f, nome: e.target.value })} /></Campo>
        <Campo rotulo="E-mail da conta Google"><input type="email" className="campo" value={f.email} onChange={(e) => setF({ ...f, email: e.target.value })} /></Campo>
        <Campo rotulo="Função"><input className="campo" value={f.funcao} onChange={(e) => setF({ ...f, funcao: e.target.value })} /></Campo>
        <Campo rotulo="Acesso">
          <select className="campo" value={f.perfil} onChange={(e) => setF({ ...f, perfil: e.target.value as typeof f.perfil })}>
            {(['equipe', 'visao', 'socio', 'gestor'] as const).map((x) => <option key={x} value={x}>{NOME_PERFIL[x]}</option>)}
          </select>
        </Campo>
      </div>
      {(!pessoa || podeTerAssinatura(pessoa.id)) && <div className="mt-3"><Marcar marcado={f.assinaProtocolo} onChange={(v) => setF({ ...f, assinaProtocolo: v })}>Assina protocolo com certificado próprio</Marcar></div>}
      <Botao variante="ouro" className="mt-4" disabled={!f.nome.trim()} onClick={async () => {
        if (await agir(`/usuarios/${encodeURIComponent(pessoa?.id ?? f.nome)}`, { ...f, nova: !pessoa }, { metodo: 'PUT', ok: `Acesso de ${f.nome} salvo.` })) onFechar();
      }}>Salvar</Botao>
    </Janela>
  );
}
