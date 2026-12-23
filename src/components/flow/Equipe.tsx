import React, { useState } from 'react';
import { NOME_PERFIL, etapa, type Configuracao, type EtapaTrabalho } from '../../flow/dominio';
import type { Pessoa } from '../../flow/contrato';
import { Alerta, Botao, Campo, Cartao, Etiqueta, Janela, Marcar, Titulo, dataBR, usarPainel } from './ui';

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
  const seletor = (rotulo: string, valor: string, mudar: (v: string) => void) => (
    <select aria-label={rotulo} className="campo" value={valor} onChange={(e) => mudar(e.target.value)}>
      {p.equipe.filter((u) => u.ativo || u.id === valor).map((u) => <option key={u.id} value={u.id}>{u.nome}</option>)}
    </select>
  );
  const numero = (rotulo: string, valor: number, mudar: (v: number) => void) => (
    <input aria-label={rotulo} type="number" min={1} max={60} className="campo" value={valor} onChange={(e) => mudar(Number(e.target.value))} />
  );

  return (
    <>
      <Titulo sub="Quem acessa, quem responde por cada etapa e os prazos em dias úteis.">Equipe e regras</Titulo>

      <Cartao>
        <div className="flex flex-wrap items-center justify-between gap-3">
          <h2 className="text-lg font-bold">Acessos</h2>
          <Botao onClick={() => setEditar('nova')}>Nova pessoa</Botao>
        </div>
        {semEmail.length > 0 && <div className="mt-3"><Alerta>Sem e-mail, a pessoa não consegue entrar: {semEmail.map((u) => u.nome).join(', ')}.</Alerta></div>}
        <ul className="mt-3 divide-y divide-ink/10">
          {p.equipe.map((u) => (
            <li key={u.id} className="flex flex-wrap items-center justify-between gap-3 py-3">
              <div className="min-w-0">
                <p className="font-medium">{u.nome} {!u.ativo && <Etiqueta tom="perigo">Bloqueado</Etiqueta>}</p>
                <p className="break-words text-sm text-ink/65">{u.email || 'sem e-mail'} · {NOME_PERFIL[u.perfil]}{u.assinaProtocolo ? ' · assina protocolo' : ''}</p>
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
        <h2 className="text-lg font-bold">Etapas</h2>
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
          <Campo rotulo="Aguardar documentos por até (dias úteis)">{numero('Limite de documentos', c.limiteDocumentos, (v) => setC({ ...c, limiteDocumentos: v }))}</Campo>
          <Campo rotulo="Em caso urgente, até">{numero('Limite de documentos em caso urgente', c.limiteDocumentosUrgente, (v) => setC({ ...c, limiteDocumentosUrgente: v }))}</Campo>
          <div className="sm:col-span-2">
            <Campo rotulo="Feriados locais e pontos facultativos" ajuda="Um por linha, como 30/11/2027. Os nacionais já são calculados. A suspensão de prazos dos tribunais não entra aqui.">
              <textarea className="campo tabular-nums" rows={5} value={feriados} onChange={(e) => setFeriados(e.target.value)} />
            </Campo>
          </div>
        </div>
        {ruim && <div className="mt-3"><Alerta tom="perigo">Data inválida: {ruim}</Alerta></div>}
        <Botao variante="ouro" className="mt-5" disabled={Boolean(ruim)} onClick={() => agir('/config', { ...c, feriados: iso }, { metodo: 'PUT', ok: 'Regras salvas. Valem para os próximos casos.' })}>Salvar regras</Botao>
      </Cartao>

      <Cartao className="mt-5">
        <h2 className="text-lg font-bold">Sugestão de tipo pelo Claude</h2>
        <p className="mt-2 max-w-3xl text-sm leading-relaxed text-ink/80">
          Ligada, cada publicação nova tem o teor enviado à Anthropic para sugerir o tipo. O teor pode trazer nome de criança e segredo de justiça.
          Desligada, o Gilmar classifica à mão e nada sai do escritório. Em nenhum caso o Claude distribui tarefa ou calcula prazo.
        </p>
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
      <div className="mt-3"><Marcar marcado={f.assinaProtocolo} onChange={(v) => setF({ ...f, assinaProtocolo: v })}>Assina protocolo com certificado próprio</Marcar></div>
      <Botao variante="ouro" className="mt-4" disabled={!f.nome.trim()} onClick={async () => {
        if (await agir(`/usuarios/${encodeURIComponent(pessoa?.id ?? f.nome)}`, f, { metodo: 'PUT', ok: `Acesso de ${f.nome} salvo.` })) onFechar();
      }}>Salvar</Botao>
    </Janela>
  );
}
