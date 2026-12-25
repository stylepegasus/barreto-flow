import React, { useEffect, useRef, useState } from 'react';
import { FolderOpen, MessageCircle } from 'lucide-react';
import type { ContratoNaFila } from '../../flow/contrato';
import { NOME_TAREFA, etapa, urgenteAgora, type EtapaTrabalho, type RegistroHistorico } from '../../flow/dominio';
import { api } from '../../services/painelApi';
import {
  Alerta, Botao, Campo, Etiqueta, Janela, LinkBotao, Marcar, NomeEtapa, Prazo, dataBR, linkPasta, linkWhats, usarPainel,
} from './ui';
import { ListaHistorico } from './Historico';

export function NovoCaso({ onFechar, contrato, onAberto }: {
  onFechar: () => void;
  /** Contrato assinado que dá origem ao caso. */
  contrato?: ContratoNaFila;
  onAberto?: () => void;
}) {
  const { p, agir, nome } = usarPainel();
  // A mesma chave em todos os envios desta janela impede caso e pasta em dobro.
  const chave = useRef(crypto.randomUUID()).current;
  const [f, setF] = useState({ cliente: contrato?.cliente ?? '', telefone: contrato?.telefone ?? '', assunto: 'Alimentos', tipo: 'acao_nova', urgente: false, notas: '', pastaDriveId: '' });
  const mudar = (k: string) => (e: React.ChangeEvent<HTMLInputElement | HTMLTextAreaElement | HTMLSelectElement>) => setF({ ...f, [k]: e.target.value });
  return (
    <Janela titulo="Novo caso" onFechar={onFechar}>
      <p className="mb-4 text-sm text-ink/70">
        {contrato && `Contrato assinado em ${dataBR(contrato.assinadoEm)}. `}Começa em Contrato, com {nome(p.config.responsaveis.contrato)}.
      </p>
      <div className="grid gap-4 sm:grid-cols-2">
        <div className="sm:col-span-2">
          <Campo rotulo="Nome do cliente" ajuda="Só o nome. Avisos como “falta CPF” vão nas anotações."><input className="campo" value={f.cliente} onChange={mudar('cliente')} maxLength={160} /></Campo>
        </div>
        <Campo rotulo="Telefone"><input className="campo" inputMode="tel" value={f.telefone} onChange={mudar('telefone')} /></Campo>
        <Campo rotulo="Assunto"><input className="campo" value={f.assunto} onChange={mudar('assunto')} maxLength={120} /></Campo>
        <Campo rotulo="Tipo">
          <select className="campo" value={f.tipo} onChange={mudar('tipo')}>
            <option value="acao_nova">Ação nova</option>
            <option value="execucao">Cumprimento de sentença</option>
          </select>
        </Campo>
        {(p.drive.ligado || p.drive.leitura) && (
          <Campo rotulo="Link da pasta, se já existir" ajuda={p.drive.ligado ? 'Em branco, o painel cria a pasta.' : 'Pode ligar depois, no cartão do caso.'}><input className="campo" value={f.pastaDriveId} onChange={mudar('pastaDriveId')} /></Campo>
        )}
        <div className="sm:col-span-2"><Campo rotulo="Anotações"><textarea className="campo" rows={3} value={f.notas} onChange={mudar('notas')} /></Campo></div>
      </div>
      <Marcar marcado={f.urgente} onChange={(v) => setF({ ...f, urgente: v })}>Via urgente (liminar de alimentos ou rito da prisão)</Marcar>
      <div className="mt-4 flex gap-2">
        <Botao variante="ouro" disabled={f.cliente.trim().length < 3}
          onClick={async () => {
            if (await agir('/casos', { ...f, chave, ...(contrato ? { contratoToken: contrato.token } : {}) }, { ok: `Caso aberto: ${f.cliente}. Está em Contrato.` })) {
              onAberto?.();
              onFechar();
            }
          }}>Abrir caso</Botao>
        <Botao onClick={onFechar}>Cancelar</Botao>
      </div>
    </Janela>
  );
}

/** Liga a pasta do Drive ao caso que ainda não tem. */
export function LigarPasta({ casoId }: { casoId: string }) {
  const { p, agir, avisar } = usarPainel();
  const [pasta, setPasta] = useState('');
  const semLink = p.drive.ligado ? 'Criar pasta' : 'Achar pelo nome';
  return (
    <div className="flex flex-wrap items-end gap-2">
      <div className="min-w-48 flex-1">
        <Campo rotulo="Link da pasta no Drive">
          <input className="campo" value={pasta} onChange={(e) => setPasta(e.target.value)} />
        </Campo>
      </div>
      <Botao onClick={() => (pasta && !/folders\/|^[\w-]{10,}$/.test(pasta) ? avisar('O link não é de uma pasta do Drive.', 'erro') : agir(`/casos/${encodeURIComponent(casoId)}/pasta`, { pasta }, { ok: 'Pasta ligada ao caso.' }))}>
        {pasta ? 'Ligar pasta' : semLink}
      </Botao>
    </div>
  );
}

export function FichaCaso({ id, onFechar }: { id: string; onFechar: () => void }) {
  const { p, agir, nome, pode } = usarPainel();
  const caso = p.casos.find((c) => c.id === id);
  const [hist, setHist] = useState<RegistroHistorico[] | null>(null);
  const [erroHist, setErroHist] = useState('');
  const [f, setF] = useState<Record<string, string> | null>(null);
  const versao = caso?.versao;

  useEffect(() => {
    if (versao === undefined) return;
    let vivo = true;
    api<{ itens: RegistroHistorico[] }>(`/historico?casoId=${encodeURIComponent(id)}`)
      .then((r) => vivo && setHist(r.itens))
      .catch((e: Error) => vivo && setErroHist(e.message));
    return () => void (vivo = false);
  }, [id, versao]);

  if (!caso) {
    return <Janela titulo="Caso" onFechar={onFechar}><p className="text-sm">Este caso não está disponível para você ou já foi encerrado.</p></Janela>;
  }
  const url = (a: string) => `/casos/${encodeURIComponent(id)}/${a}`;
  const meu = caso.responsavelId === p.usuario.id;
  const zap = linkWhats(caso.telefone);
  const origem = p.casos.find((c) => c.id === caso.casoOrigemId);
  const ligadas = p.casos.filter((c) => c.casoOrigemId === caso.id);
  const tarefas = p.tarefas.filter((t) => t.casoId === caso.id);
  const fora = p.verificacao?.divergencias.find((d) => d.casoId === caso.id);
  const linhas: [string, React.ReactNode][] = [
    ['Com quem está', caso.responsavelId ? nome(caso.responsavelId) : 'Ninguém'],
    ['Entrou na etapa', dataBR(caso.entrouNaEtapaEm)],
    ['Processo', caso.numeroProcesso ?? 'Ainda sem número'],
    ['Telefone', caso.telefone || 'Não informado'],
    ...(p.drive.ligado ? [['Pasta no Drive', caso.pastaDriveId ? p.config.pastas[caso.etapa] : 'Sem pasta'] as [string, string]] : []),
    ...(caso.contratoAssinadoEm ? [['Contrato assinado', dataBR(caso.contratoAssinadoEm)] as [string, string]] : []),
    ['Tipo', caso.tipo === 'execucao' ? `Cumprimento de sentença${caso.rito ? ` (${caso.rito === 'prisao' ? 'prisão' : 'penhora'})` : ''}` : 'Ação nova'],
    ...(caso.processoOrigem || origem ? [['Origem', caso.processoOrigem ?? origem!.cliente] as [string, string]] : []),
    ...(ligadas.length ? [['Execuções ligadas', ligadas.map((l) => etapa(l.etapa).nome).join(', ')] as [string, string]] : []),
  ];

  return (
    <Janela titulo={caso.cliente} onFechar={onFechar}>
      <div className="flex flex-wrap items-center gap-2">
        <NomeEtapa id={caso.etapa} />
        {urgenteAgora(caso) && <Etiqueta tom="perigo">Urgente</Etiqueta>}
        <Prazo item={caso} />
        {(caso.avisos ?? []).map((a) => <Etiqueta key={a}>{a}</Etiqueta>)}
      </div>
      {caso.faltaDocumento && caso.pausado && <div className="mt-4"><Alerta>Falta: {caso.faltaDocumento}</Alerta></div>}
      {caso.motivoDevolucao && <div className="mt-4"><Alerta>Devolvido por {caso.devolvidoPor}: {caso.motivoDevolucao}</Alerta></div>}

      {fora && <div className="mt-4"><Alerta tom="perigo">Pasta fora do lugar: deveria estar em {fora.esperada}{fora.atual ? `, está em ${fora.atual}` : ' e não foi encontrada'}.</Alerta></div>}

      <dl className="mt-5 grid gap-x-6 gap-y-3 text-sm sm:grid-cols-2">
        {linhas.map(([k, v]) => <div key={k}><dt className="text-xs text-ink/60">{k}</dt><dd className="mt-0.5 break-words">{v}</dd></div>)}
      </dl>
      {caso.notas && !f && <p className="mt-4 whitespace-pre-line rounded-xl bg-sunken p-4 text-sm">{caso.notas}</p>}

      <div className="mt-5 flex flex-wrap gap-2">
        {caso.pastaDriveId && <LinkBotao href={linkPasta(caso.pastaDriveId)}><FolderOpen className="h-4 w-4" /> Abrir pasta</LinkBotao>}
        {zap && <LinkBotao variante="zap" href={zap}><MessageCircle className="h-4 w-4" /> WhatsApp</LinkBotao>}
        <AcoesGestao casoId={id} />
        {(pode('verTudo') || meu) && !f && (
          <Botao onClick={() => setF({ cliente: caso.cliente, telefone: caso.telefone ?? '', assunto: caso.assunto, numeroProcesso: caso.numeroProcesso ?? '', notas: caso.notas ?? '', avisos: (caso.avisos ?? []).join(', ') })}>Editar cadastro</Botao>
        )}
      </div>

      {f && (
        <div className="mt-5 grid gap-4 rounded-xl border border-ink/15 p-4 sm:grid-cols-2">
          {([['cliente', 'Cliente'], ['telefone', 'Telefone'], ['assunto', 'Assunto'], ['numeroProcesso', 'Número do processo'], ['avisos', 'Avisos, separados por vírgula']] as const)
            .filter(([k]) => pode('verTudo') || !['cliente', 'numeroProcesso'].includes(k))
            .map(([k, r]) => <Campo key={k} rotulo={r}><input className="campo" value={f[k]} onChange={(e) => setF({ ...f, [k]: e.target.value })} /></Campo>)}
          <div className="sm:col-span-2"><Campo rotulo="Anotações"><textarea className="campo" rows={4} value={f.notas} onChange={(e) => setF({ ...f, notas: e.target.value })} /></Campo></div>
          <div className="flex gap-2 sm:col-span-2">
            <Botao variante="ouro" onClick={async () => {
              const { numeroProcesso, avisos, ...resto } = f;
              const ok = await agir(url('editar'), { versao: caso.versao, ...resto, avisos: avisos.split(','), ...(numeroProcesso && numeroProcesso !== caso.numeroProcesso ? { numeroProcesso } : {}) });
              if (ok) setF(null);
            }}>Salvar</Botao>
            <Botao onClick={() => setF(null)}>Cancelar</Botao>
          </div>
        </div>
      )}

      {(p.drive.ligado || p.drive.leitura) && pode('criarCaso') && !caso.pastaDriveId && (
        <div className="mt-5 rounded-xl border border-ink/15 p-4"><LigarPasta casoId={id} /></div>
      )}

      {tarefas.length > 0 && (
        <section className="mt-8">
          <h3 className="text-base font-bold">Tarefas abertas</h3>
          <ul className="mt-1 divide-y divide-ink/10">
            {tarefas.map((t) => (
              <li key={t.id} className="flex flex-wrap items-center gap-x-4 gap-y-1 py-2.5 text-sm">
                <span className="font-medium">{NOME_TAREFA[t.tipo]}</span>
                <span className="text-ink/70">com {nome(t.responsavelId)}</span>
                <Prazo item={t} />
              </li>
            ))}
          </ul>
        </section>
      )}

      <h3 className="mb-1 mt-8 text-base font-bold">Histórico</h3>
      <p className="mb-2 text-sm text-ink/65">Registro permanente: ninguém edita nem apaga.</p>
      {erroHist ? <Alerta tom="perigo">{erroHist}</Alerta> : hist ? <ListaHistorico itens={hist} semCliente /> : <p className="text-sm text-ink/60">Carregando...</p>}
    </Janela>
  );
}

/** Passar para o substituto e abrir execução, conforme a permissão. */
export function AcoesGestao({ casoId }: { casoId: string }) {
  const { p, agir, nome, pode } = usarPainel();
  const [confirmar, setConfirmar] = useState(false);
  const caso = p.casos.find((c) => c.id === casoId);
  if (!caso) return null;
  const et = caso.etapa as EtapaTrabalho;
  const titular = p.config.responsaveis[et];
  const vai = titular && (caso.responsavelId === titular ? p.config.substitutos[et] : titular);
  const url = (a: string) => `/casos/${encodeURIComponent(casoId)}/${a}`;
  const jaTem = p.casos.some((c) => c.casoOrigemId === casoId);
  return (
    <>
      {vai && pode('passarSubstituto') && <Botao onClick={() => agir(url('substituto'), { versao: caso.versao })}>Passar para {nome(vai)}</Botao>}
      {caso.etapa === 'ativo' && pode('abrirExecucao') && (!jaTem || pode('configurar')) && (
        confirmar ? (
          <span className="flex flex-wrap items-center gap-2 text-sm text-ink/70">
          Caso novo para {nome(p.config.responsaveis.execucao)}, com pasta própria. Este processo fica onde está.
          <Botao variante="ouro" onClick={async () => {
            if (await agir(url('abrir-execucao'), { versao: caso.versao, confirmar: true }, { ok: `Execução aberta: ${caso.cliente}. Está com ${nome(p.config.responsaveis.execucao)}.` })) setConfirmar(false);
          }}>{jaTem ? 'Já existe uma aberta. Abrir outra?' : 'Confirmar execução'}</Botao>
          </span>
        ) : <Botao onClick={() => setConfirmar(true)}>Abrir execução</Botao>
      )}
    </>
  );
}
