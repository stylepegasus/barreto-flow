import React, { useState } from 'react';
import { FolderOpen, MessageCircle, Plus } from 'lucide-react';
import type { TarefaNaTela } from '../../flow/contrato';
import { Dica } from '../Dica';
import {
  NOME_TAREFA,
  ateProtocolo,
  diasDeAtraso,
  diasUteisEntre,
  etapa,
  etapasParaDevolver,
  formatarProcesso,
  itensObrigatorios,
  proximaEtapa,
  urgenteAgora,
  type Caso,
  type EtapaId,
  type EtapaTrabalho,
} from '../../flow/dominio';
import { LigarPasta, NovoCaso } from './Caso';
import { ContratosAssinados } from './Contratos';
import {
  Alerta, Botao, Campo, Cartao, Etiqueta, LinkBotao, Marcar, NomeEtapa, Prazo, Subtitulo, Titulo, Vazio,
  dataBR, linkPasta, linkWhats, plural, usarPainel,
} from './ui';

export function MinhasTarefas({ irPara }: { irPara: (tela: string) => void }) {
  const { p, pode, nome, abrirCaso } = usarPainel();
  const [novo, setNovo] = useState(false);
  const eu = p.usuario.id;
  const meusCasos = p.casos.filter((c) => c.responsavelId === eu && ateProtocolo(c.etapa));
  const minhasTarefas = p.tarefas.filter((t) => t.responsavelId === eu);
  const atrasados = [...meusCasos, ...minhasTarefas].filter((x) => diasDeAtraso(x, p.hoje, p.config.feriados) > 0).length;
  const partes = [
    meusCasos.length ? plural(meusCasos.length, 'caso', 'casos') : '',
    minhasTarefas.length ? plural(minhasTarefas.length, 'tarefa', 'tarefas') : '',
  ].filter(Boolean).join(' e ');
  // Da minha etapa, mas com o substituto ou com quem assina.
  const comOutro = p.casos.filter((c) => c.responsavelId && c.responsavelId !== eu && p.config.responsaveis[c.etapa as EtapaTrabalho] === eu);
  const itens = [
    ...meusCasos
      .map((c) => ({ id: c.id, urgente: urgenteAgora(c), parado: c.pausado, desde: c.entrouNaEtapaEm, no: <CartaoCaso caso={c} /> })),
    ...minhasTarefas
      .map((t) => ({ id: t.id, urgente: t.urgente, parado: false, desde: t.criadaEm.slice(0, 10), no: <CartaoTarefa tarefa={t} /> })),
  ].sort((a, b) => Number(a.parado) - Number(b.parado) || Number(b.urgente) - Number(a.urgente) || a.desde.localeCompare(b.desde));

  return (
    <>
      <Titulo
        sub={partes ? `${partes} com você${atrasados ? `, ${atrasados} em atraso` : ''}.` : undefined}
        dica={`Urgentes primeiro; depois, os mais antigos. Ao concluir, o caso ${p.drive.leitura ? 'segue para a próxima pessoa. A pasta, você leva no Drive.' : 'e a pasta seguem para a próxima pessoa.'}`}
        acao={pode('criarCaso') && <Botao variante="ouro" onClick={() => setNovo(true)}><Plus className="h-4 w-4" /> Novo caso</Botao>}
      >
        Minhas tarefas
      </Titulo>
      {novo && <NovoCaso onFechar={() => setNovo(false)} />}

      {pode('criarCaso') && <ContratosAssinados />}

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
        <Vazio>
          Nada pendente com você.
          {deOndeVem(p.config.responsaveis, eu, nome, p.equipe.find((u) => u.perfil === 'gestor')?.nome).map((x) => <span key={x} className="mt-1 block">{x}</span>)}
        </Vazio>
      ) : (
        <div className="grid items-start gap-5 xl:grid-cols-2">{itens.map((i) => <React.Fragment key={i.id}>{i.no}</React.Fragment>)}</div>
      )}

      {comOutro.length > 0 && (
        <Cartao className="mt-6">
          <Subtitulo nota="Da sua etapa, hoje com outra pessoa.">Com o substituto</Subtitulo>
          <ul className="mt-2 divide-y divide-ink/10">
            {comOutro.map((c) => (
              <li key={c.id}>
                <button type="button" onClick={() => abrirCaso(c.id)} className="flex min-h-11 w-full flex-wrap items-center gap-x-4 gap-y-1 py-2 text-left text-sm hover:text-gold-ink">
                  <span className="font-medium">{c.cliente}</span>
                  <span className="text-ink/70">{etapa(c.etapa).nome}, com {nome(c.responsavelId)}</span>
                  <Prazo item={c} />
                </button>
              </li>
            ))}
          </ul>
        </Cartao>
      )}

      {p.apoio.length > 0 && (
        <Cartao className="mt-6">
          <Subtitulo nota="Você está sem pendência.">Onde você pode ajudar</Subtitulo>
          <ul className="mt-3 list-disc space-y-2 pl-5 text-sm text-ink/80">{p.apoio.map((a) => <li key={a}>{a}</li>)}</ul>
        </Cartao>
      )}
    </>
  );
}

/** Tela vazia diz de onde o trabalho vai chegar. */
function deOndeVem(r: Record<EtapaTrabalho, string>, eu: string, nome: (id: string) => string, gestor = 'o gestor'): string[] {
  const textos: Record<EtapaTrabalho, string> = {
    contrato: 'O contrato assinado no ZapSign aparece aqui.',
    minuta: `O caso chega quando ${nome(r.contrato)} conclui o contrato.`,
    execucao: `A execução chega quando ${nome(r.contrato)} conclui o contrato ou alguém da gestão abre a de um processo ativo.`,
    correcao: `A peça chega quando ${nome(r.minuta)} ou ${nome(r.execucao)} conclui.`,
    protocolo: `O caso chega quando ${nome(r.correcao)} conclui a correção.`,
    emenda: `A emenda chega quando ${gestor} distribui a publicação.`,
  };
  return (Object.keys(textos) as EtapaTrabalho[]).filter((e) => r[e] === eu).map((e) => textos[e]);
}

function CartaoCaso({ caso }: { caso: Caso }) {
  const { p, pode, agir, abrirCaso, nome } = usarPainel();
  // As marcações valem para esta passagem: se o caso voltar, começam do zero.
  const assinado = caso.etapa === 'contrato' ? caso.contratoAssinadoEm : null;
  const [marcados, setMarcados] = useState<string[]>(assinado ? ['contrato_assinado'] : []);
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

  // Só depois de escolher o tipo dá para dizer quem recebe o contrato.
  const destino = prepara || (caso.etapa === 'contrato' && !tipo) ? null : proximaEtapa({ etapa: caso.etapa, tipo: caso.etapa === 'contrato' ? (tipo as Caso['tipo']) : caso.tipo });
  const quemRecebe = destino && p.config.responsaveis[destino as EtapaTrabalho];

  const espera = diasUteisEntre(caso.pausadoEm ?? p.hoje, p.hoje, p.config.feriados);
  // Vale também com o caso pausado: a urgência encurta a espera pelo cliente.
  const marcaUrgencia = (caso.etapa === 'contrato' || caso.etapa === 'execucao') && (
    <div className="mt-2 flex items-center gap-2 border-t border-ink/10 pt-2">
      <Marcar marcado={caso.urgente} onChange={(v) => void enviar('urgencia', { urgente: v })}>
        Via urgente{caso.etapa === 'contrato' ? ' (há pedido de liminar de alimentos)' : ''}
      </Marcar>
      <Dica sobre="via urgente" texto={`Só para liminar de alimentos ou rito da prisão. Prazo de ${plural(p.config.prazoUrgente, 'dia útil', 'dias úteis')} por etapa e espera de ${p.config.limiteDocumentosUrgente} dias úteis por documento.`} />
    </div>
  );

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
        <p className="mt-0.5 text-sm text-ink/70">{caso.assunto}{caso.tipo === 'execucao' ? ' (cumprimento de sentença)' : ''}</p>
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
            Aguardando documentos {espera > 0 ? `há ${plural(espera, 'dia útil', 'dias úteis')}` : 'desde hoje'}:{' '}
            {caso.faltaDocumento}. {nome(p.config.cobraDocumentos)} está cobrando o cliente.
          </Alerta>
          {marcaUrgencia}
        </div>
      ) : (
        <>
          <div className="mt-4 space-y-1">
            {itens.map((i) => (
              <div key={i.id} className="flex items-center gap-2">
                <Marcar marcado={marcados.includes(i.id)} onChange={(v) => setMarcados((m) => (v ? [...m, i.id] : m.filter((x) => x !== i.id)))}>
                  {i.texto}{i.id === 'contrato_assinado' && assinado ? `, em ${dataBR(assinado)}` : ''}
                </Marcar>
                {i.id === 'numerados' && <Dica sobre="ordem dos documentos" texto="Ordem: 1. inicial; 2. procuração; 3. hipossuficiência; 4. residência; do 5 em diante, os demais." />}
              </div>
            ))}
          </div>

          {caso.etapa === 'contrato' && pode('honorarios') && <p className="mt-2 text-sm text-ink/65">Cadastre também na planilha de honorários.</p>}
          {caso.etapa === 'contrato' && p.drive.leitura && !caso.pastaDriveId && <div className="mt-3"><LigarPasta casoId={caso.id} /></div>}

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
          {marcaUrgencia}
          {protocolo && (
            <div className="mt-3 space-y-3">
              <p className="text-sm text-ink/70">
                {prepara ? 'Você organiza e confere. Quem assina e registra é o advogado.' : 'Assine no site do tribunal, com o seu certificado. O painel não pede senha.'}
              </p>
              {prepara ? (
                <Campo rotulo="Quem vai assinar">
                  <select className="campo" value={assina} onChange={(e) => setAssina(e.target.value)}>
                    <option value="">Escolha</option>
                    {p.equipe.filter((u) => u.assinaProtocolo && u.ativo).map((u) => <option key={u.id} value={u.id}>{u.nome}</option>)}
                  </select>
                </Campo>
              ) : (
                <Campo rotulo="Número do processo" ajuda="Informe depois de protocolar. O painel confere o formato e o dígito.">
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
          {destino && <p className="mt-3 text-sm text-ink/65">Depois: {etapa(destino).nome}{quemRecebe ? `, com ${nome(quemRecebe)}` : ''}.</p>}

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
              <p className="text-sm text-ink/65">
                {aberto === 'devolver'
                  ? 'O motivo aparece no cartão de quem recebe, e o prazo recomeça.'
                  : `O prazo para. Sem resposta em ${caso.urgente ? p.config.limiteDocumentosUrgente : p.config.limiteDocumentos} dias úteis, o Gilmar decide.`}
              </p>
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
        <div className="mt-5 flex flex-wrap items-center gap-2">
          <Botao variante="ouro" onClick={() => agir(`${url}/decidir`, { opcao: 'insistir' })}>Insistir com o cliente</Botao>
          <Botao onClick={() => agir(`${url}/decidir`, { opcao: 'seguir' })}>Seguir sem o documento</Botao>
          <Botao variante="perigo" onClick={() => agir(`${url}/decidir`, { opcao: 'encerrar' })}>Encerrar o caso</Botao>
          <Dica sobre="a decisão" texto="Insistir cobra de novo pelo mesmo prazo. Seguir devolve o caso à etapa em que parou. Encerrar leva a pasta para os encerrados, sem apagar nada." />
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
