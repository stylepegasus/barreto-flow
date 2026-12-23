import React, { useState } from 'react';
import { FolderOpen, MessageCircle, Plus } from 'lucide-react';
import type { TarefaNaTela } from '../../flow/contrato';
import {
  NOME_TAREFA,
  ateProtocolo,
  diasUteisEntre,
  etapa,
  etapasParaDevolver,
  formatarProcesso,
  itensObrigatorios,
  urgenteAgora,
  type Caso,
  type EtapaId,
} from '../../flow/dominio';
import { NovoCaso } from './Caso';
import {
  Alerta, Botao, Campo, Cartao, Etiqueta, LinkBotao, Marcar, NomeEtapa, Prazo, Titulo, Vazio,
  dataBR, linkPasta, linkWhats, plural, usarPainel,
} from './ui';

export function MinhasTarefas({ irPara }: { irPara: (tela: string) => void }) {
  const { p, pode } = usarPainel();
  const [novo, setNovo] = useState(false);
  const eu = p.usuario.id;
  const itens = [
    ...p.casos
      .filter((c) => c.responsavelId === eu && ateProtocolo(c.etapa))
      .map((c) => ({ id: c.id, urgente: urgenteAgora(c), parado: c.pausado, desde: c.entrouNaEtapaEm, no: <CartaoCaso caso={c} /> })),
    ...p.tarefas
      .filter((t) => t.responsavelId === eu)
      .map((t) => ({ id: t.id, urgente: t.urgente, parado: false, desde: t.criadaEm.slice(0, 10), no: <CartaoTarefa tarefa={t} /> })),
  ].sort((a, b) => Number(a.parado) - Number(b.parado) || Number(b.urgente) - Number(a.urgente) || a.desde.localeCompare(b.desde));

  return (
    <>
      <Titulo
        sub={itens.length ? `${plural(itens.length, 'pendência', 'pendências')}. Urgentes primeiro; depois, as mais antigas.` : undefined}
        acao={pode('criarCaso') && <Botao variante="ouro" onClick={() => setNovo(true)}><Plus className="h-4 w-4" /> Novo caso</Botao>}
      >
        Minhas tarefas
      </Titulo>
      {novo && <NovoCaso onFechar={() => setNovo(false)} />}

      {pode('distribuir') && p.publicacoes.length > 0 && (
        <div className="mb-5">
          <Alerta>
            <div className="flex flex-wrap items-center justify-between gap-3">
              <span>{plural(p.publicacoes.length, 'publicação espera', 'publicações esperam')} a sua conferência.</span>
              <Botao onClick={() => irPara('publicacoes')}>Conferir agora</Botao>
            </div>
          </Alerta>
        </div>
      )}

      {itens.length === 0 ? (
        <Vazio>Nada pendente com você. Quando um caso chegar, ele aparece aqui sozinho.</Vazio>
      ) : (
        <div className="grid items-start gap-5 xl:grid-cols-2">{itens.map((i) => <React.Fragment key={i.id}>{i.no}</React.Fragment>)}</div>
      )}

      {p.apoio.length > 0 && (
        <Cartao className="mt-6">
          <h2 className="text-lg font-bold">Onde você pode ajudar</h2>
          <ul className="mt-3 list-disc space-y-2 pl-5 text-sm text-ink/80">{p.apoio.map((a) => <li key={a}>{a}</li>)}</ul>
        </Cartao>
      )}
    </>
  );
}

function CartaoCaso({ caso }: { caso: Caso }) {
  const { p, agir, abrirCaso, nome } = usarPainel();
  // As marcações valem para esta passagem: se o caso voltar, começam do zero.
  const [marcados, setMarcados] = useState<string[]>([]);
  const [tipo, setTipo] = useState<string>(caso.etapa === 'contrato' && caso.tipo === 'execucao' ? 'execucao' : '');
  const [rito, setRito] = useState<string>(caso.rito ?? '');
  const [numero, setNumero] = useState('');
  const [assina, setAssina] = useState('');
  const [aberto, setAberto] = useState<'devolver' | 'documentos' | null>(null);
  const [texto, setTexto] = useState('');
  const voltas = etapasParaDevolver(caso);
  const [para, setPara] = useState<EtapaId | ''>(voltas[0] ?? '');

  const itens = itensObrigatorios(caso);
  const def = etapa(caso.etapa);
  const url = (a: string) => `/casos/${encodeURIComponent(caso.id)}/${a}`;
  const enviar = (a: string, extra: object = {}) => agir(url(a), { versao: caso.versao, ...extra });
  const protocolo = caso.etapa === 'protocolo';
  const prepara = protocolo && !p.usuario.assinaProtocolo;
  const semPasta = p.drive.ligado && !caso.pastaDriveId;
  const falta =
    itens.some((i) => !marcados.includes(i.id)) ||
    (caso.etapa === 'contrato' && !tipo) ||
    (caso.etapa === 'execucao' && !rito) ||
    (prepara && !assina) ||
    (protocolo && !prepara && !formatarProcesso(numero));

  return (
    <Cartao>
      <div className="flex flex-wrap items-center gap-2">
        <NomeEtapa id={caso.etapa} />
        {urgenteAgora(caso) && <Etiqueta tom="perigo">Urgente</Etiqueta>}
        <Prazo item={caso} />
        {caso.prontoParaAssinar && <Etiqueta tom="ouro">Pronto para assinar</Etiqueta>}
        {caso.substituido && !caso.prontoParaAssinar && <Etiqueta>Como substituto</Etiqueta>}
      </div>
      <button type="button" onClick={() => abrirCaso(caso.id)} className="mt-3 block min-h-11 text-left">
        <h2 className="text-xl font-bold hover:text-gold-ink">{caso.cliente}</h2>
        <p className="mt-0.5 text-sm text-ink/70">{caso.assunto}{caso.tipo === 'execucao' ? ' · cumprimento de sentença' : ''}</p>
      </button>

      <div className="mt-3 space-y-3">
        {caso.motivoDevolucao && (
          <Alerta><strong>Devolvido por {caso.devolvidoPor}:</strong> {caso.motivoDevolucao}</Alerta>
        )}
        {caso.preparadoPor && caso.prontoParaAssinar && <p className="text-sm text-ink/75">Preparado por {caso.preparadoPor}. Confira antes de assinar.</p>}
        {semPasta && <Alerta>Este caso está sem pasta do Drive. Peça ao Gilmar para vincular antes de concluir.</Alerta>}
        {caso.processoOrigem && <p className="text-sm text-ink/75">Processo de origem: {caso.processoOrigem}</p>}
      </div>

      {caso.pausado ? (
        <div className="mt-4">
          <Alerta>
            Aguardando documentos há {plural(Math.max(0, diasUteisEntre(caso.pausadoEm ?? p.hoje, p.hoje, p.config.feriados)), 'dia útil', 'dias úteis')}:{' '}
            {caso.faltaDocumento}. {nome(p.config.cobraDocumentos)} está cobrando o cliente.
          </Alerta>
        </div>
      ) : (
        <>
          <div className="mt-4 space-y-1">
            {itens.map((i) => (
              <Marcar key={i.id} marcado={marcados.includes(i.id)} onChange={(v) => setMarcados((m) => (v ? [...m, i.id] : m.filter((x) => x !== i.id)))}>
                {i.texto}
              </Marcar>
            ))}
          </div>

          {caso.etapa === 'contrato' && (
            <fieldset className="mt-3">
              <legend className="text-sm font-medium">Tipo do caso</legend>
              <Marcar tipo="radio" nome={`tipo-${caso.id}`} marcado={tipo === 'acao_nova'} onChange={() => setTipo('acao_nova')}>Ação nova (segue para a minuta)</Marcar>
              <Marcar tipo="radio" nome={`tipo-${caso.id}`} marcado={tipo === 'execucao'} onChange={() => setTipo('execucao')}>Cumprimento de sentença (segue para a execução)</Marcar>
            </fieldset>
          )}
          {caso.etapa === 'execucao' && (
            <fieldset className="mt-3">
              <legend className="text-sm font-medium">Rito</legend>
              <Marcar tipo="radio" nome={`rito-${caso.id}`} marcado={rito === 'prisao'} onChange={() => setRito('prisao')}>Prisão (o caso vira urgente)</Marcar>
              <Marcar tipo="radio" nome={`rito-${caso.id}`} marcado={rito === 'penhora'} onChange={() => setRito('penhora')}>Penhora</Marcar>
            </fieldset>
          )}
          {(caso.etapa === 'contrato' || caso.etapa === 'execucao') && (
            <div className="mt-2 border-t border-ink/10 pt-2">
              <Marcar marcado={caso.urgente} onChange={(v) => void enviar('urgencia', { urgente: v })}>
                Via urgente{caso.etapa === 'contrato' ? ' (há pedido de liminar de alimentos)' : ''}
              </Marcar>
            </div>
          )}
          {protocolo && (
            <div className="mt-3 space-y-3">
              <p className="rounded-xl bg-sunken px-4 py-3 text-xs leading-relaxed text-ink/75">
                Ordem dos documentos: 1. inicial; 2. procuração; 3. hipossuficiência; 4. residência; do 5 em diante, os demais.
              </p>
              {prepara ? (
                <Campo rotulo="Quem vai assinar">
                  <select className="campo" value={assina} onChange={(e) => setAssina(e.target.value)}>
                    <option value="">Escolha</option>
                    {p.equipe.filter((u) => u.assinaProtocolo && u.ativo).map((u) => <option key={u.id} value={u.id}>{u.nome}</option>)}
                  </select>
                </Campo>
              ) : (
                <Campo rotulo="Número do processo" ajuda="Assine e protocole no tribunal com o seu certificado. Depois, informe o número aqui.">
                  <input className="campo tabular-nums" inputMode="numeric" placeholder="0000000-00.0000.0.00.0000" value={numero}
                    onChange={(e) => setNumero(e.target.value)} onBlur={() => setNumero((n) => formatarProcesso(n) ?? n)} />
                </Campo>
              )}
            </div>
          )}

          <div className="mt-5 flex flex-wrap gap-2">
            <Botao variante="ouro" disabled={falta || semPasta}
              onClick={() => (prepara ? enviar('preparar', { itens: marcados, assinaId: assina }) : enviar('concluir', { itens: marcados, tipo, rito, numeroProcesso: numero }))}>
              {prepara ? 'Enviar para assinatura' : def.botao}
            </Botao>
            {voltas.length > 0 && <Botao aria-expanded={aberto === 'devolver'} onClick={() => setAberto(aberto === 'devolver' ? null : 'devolver')}>Devolver</Botao>}
            <Botao aria-expanded={aberto === 'documentos'} onClick={() => setAberto(aberto === 'documentos' ? null : 'documentos')}>Faltam documentos</Botao>
            {caso.pastaDriveId && <LinkBotao href={linkPasta(caso.pastaDriveId)}><FolderOpen className="h-4 w-4" /> Pasta</LinkBotao>}
          </div>

          {aberto && (
            <div className="mt-4 space-y-3 rounded-xl border border-ink/15 p-4">
              {aberto === 'devolver' && (
                <Campo rotulo="Devolver para">
                  <select className="campo" value={para} onChange={(e) => setPara(e.target.value as EtapaId)}>
                    {voltas.map((v) => <option key={v} value={v}>{etapa(v).nome}</option>)}
                  </select>
                </Campo>
              )}
              <Campo rotulo={aberto === 'devolver' ? 'Motivo (obrigatório)' : 'O que falta pedir ao cliente'}>
                <textarea className="campo" rows={2} maxLength={500} value={texto} onChange={(e) => setTexto(e.target.value)} />
              </Campo>
              <Botao variante="ouro" disabled={!texto.trim()}
                onClick={() => (aberto === 'devolver' ? enviar('devolver', { para, motivo: texto }) : enviar('faltam-documentos', { descricao: texto }))}>
                {aberto === 'devolver' ? 'Confirmar devolução' : `Pausar e avisar ${nome(p.config.cobraDocumentos)}`}
              </Botao>
            </div>
          )}
        </>
      )}
    </Cartao>
  );
}

const BOTAO_TAREFA: Partial<Record<TarefaNaTela['tipo'], string>> = {
  cobrar_documentos: 'Documentos recebidos',
  audiencia: 'Cliente avisado e agenda lançada',
  emenda: 'Concluir emenda',
  aviso_caso_parado: 'Avaliado',
};

function CartaoTarefa({ tarefa: t }: { tarefa: TarefaNaTela }) {
  const { p, agir, abrirCaso } = usarPainel();
  const [ok, setOk] = useState(false);
  const [registro, setRegistro] = useState('');
  const url = `/tarefas/${encodeURIComponent(t.id)}`;
  const cobranca = t.tipo === 'cobrar_documentos';
  const zap = linkWhats(
    t.telefone,
    cobranca ? `Olá! Aqui é da Barreto Advocacia. Para dar andamento ao seu caso, precisamos de: ${t.descricao.replace(/^Pedir ao cliente:\s*/, '')}. Pode nos enviar por aqui?` : ''
  );
  return (
    <Cartao>
      <div className="flex flex-wrap items-center gap-2">
        <Etiqueta tom="ouro">{NOME_TAREFA[t.tipo]}</Etiqueta>
        {t.urgente && <Etiqueta tom="perigo">Urgente</Etiqueta>}
        <Prazo item={t} />
        {t.prazoLegal && <Etiqueta tom="alerta">Prazo legal: {dataBR(t.prazoLegal)}</Etiqueta>}
        <span className="text-xs text-ink/60">desde {dataBR(t.criadaEm)}</span>
      </div>
      {t.casoId ? (
        <button type="button" onClick={() => abrirCaso(t.casoId!)} className="mt-3 block min-h-11 text-left">
          <h2 className="text-xl font-bold hover:text-gold-ink">{t.cliente}</h2>
          {t.assunto && <p className="mt-0.5 text-sm text-ink/70">{t.assunto}</p>}
        </button>
      ) : (
        <h2 className="mt-3 text-xl font-bold">{t.cliente}</h2>
      )}
      {t.numeroProcesso && <p className="mt-1 text-sm tabular-nums text-ink/75">{t.numeroProcesso}</p>}
      <p className="mt-3 max-h-48 overflow-y-auto whitespace-pre-line text-sm leading-relaxed text-ink/85">{t.descricao}</p>

      {t.tipo === 'decidir_sem_resposta' ? (
        <div className="mt-5 flex flex-wrap gap-2">
          <Botao variante="ouro" onClick={() => agir(`${url}/decidir`, { opcao: 'insistir' })}>Insistir com o cliente</Botao>
          <Botao onClick={() => agir(`${url}/decidir`, { opcao: 'seguir' })}>Seguir sem o documento</Botao>
          <Botao variante="perigo" onClick={() => agir(`${url}/decidir`, { opcao: 'encerrar' })}>Encerrar o caso</Botao>
        </div>
      ) : (
        <>
          {t.tipo === 'emenda' && <div className="mt-3"><Marcar marcado={ok} onChange={setOk}>Emenda protocolada</Marcar></div>}
          {!cobranca && t.tipo !== 'emenda' && (
            <div className="mt-3">
              <Campo rotulo="Anotação (opcional)">
                <input className="campo" maxLength={1000} value={registro} onChange={(e) => setRegistro(e.target.value)} />
              </Campo>
            </div>
          )}
          <div className="mt-5 flex flex-wrap gap-2">
            <Botao variante="ouro" disabled={t.tipo === 'emenda' && !ok}
              onClick={() => agir(`${url}/concluir`, { registro, itens: ok ? ['emenda_protocolada'] : [] }, { ok: `Concluído: ${t.cliente}` })}>
              {BOTAO_TAREFA[t.tipo] ?? 'Concluir'}
            </Botao>
            {zap && <LinkBotao variante="zap" href={zap}><MessageCircle className="h-4 w-4" /> WhatsApp</LinkBotao>}
            {t.pastaDriveId && <LinkBotao href={linkPasta(t.pastaDriveId)}><FolderOpen className="h-4 w-4" /> Pasta</LinkBotao>}
          </div>
          {cobranca && !zap && <p className="mt-3 text-xs text-ink/65">Sem telefone no cadastro{p.permissoes.includes('verTudo') ? '' : '. Peça ao Luis para completar'}.</p>}
        </>
      )}
    </Cartao>
  );
}
