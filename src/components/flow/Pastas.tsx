import React, { useState } from 'react';
import { FolderOpen } from 'lucide-react';
import { ETAPAS, formatarProcesso, type EtapaId } from '../../flow/dominio';
import { api } from '../../services/painelApi';
import { Alerta, Botao, Cartao, Etiqueta, LinkBotao, Marcar, Subtitulo, Titulo, horaBR, linkPasta, plural, usarPainel } from './ui';

export function Pastas() {
  const { p, pode, agir, abrirCaso } = usarPainel();
  const [aberta, setAberta] = useState<EtapaId | null>(null);
  const v = p.verificacao;
  const semPasta = p.casos.filter((c) => !c.pastaDriveId);
  return (
    <>
      <Titulo
        sub="Espelho do Drive: a pasta acompanha a etapa do caso."
        dica={p.drive.ligado
          ? 'O painel cria, renomeia e move; nunca apaga. Pasta movida à mão gera alerta e só volta quando o Gilmar manda.'
          : 'O painel lê as pastas e aponta a que está na etapa errada. Quem conclui a etapa leva a pasta para a próxima.'}
        acao={
          <div className="flex flex-wrap gap-2">
            {p.drive.raizId && <LinkBotao href={linkPasta(p.drive.raizId)}><FolderOpen className="h-4 w-4" /> Abrir no Drive</LinkBotao>}
            {(p.drive.ligado || p.drive.leitura) && pode('configurar') && <Botao variante="ouro" onClick={() => agir('/drive/verificar', {}, { ok: 'Pastas conferidas.' })}>Conferir agora</Botao>}
          </div>
        }
      >
        Pastas no Drive
      </Titulo>
      <div className="mb-5 space-y-3">
        {!p.drive.ligado && !p.drive.leitura && <Alerta>O Drive não está ligado ao painel.</Alerta>}
        {p.drive.leitura && <Alerta>O painel só lê o Drive. Ao concluir a etapa, leve a pasta à mão.</Alerta>}
        {v && v.divergencias.length > 0 && (
          <Alerta tom="perigo">
            <p className="font-semibold">{plural(v.divergencias.length, 'pasta está', 'pastas estão')} fora do lugar. {p.drive.ligado ? 'Alguém moveu por fora do painel.' : 'Mova no Drive.'}</p>
            <ul className="mt-2 divide-y divide-red-700/20">
              {v.divergencias.map((d) => (
                <li key={d.casoId} className="flex flex-wrap items-center justify-between gap-3 py-2">
                  <span><strong>{d.cliente}</strong>: deveria estar em {d.esperada}; {d.atual ? `está em ${d.atual}` : 'não foi encontrada em nenhuma etapa'}.</span>
                  {p.drive.ligado && pode('configurar') && d.atual && <Botao onClick={() => agir(`/casos/${encodeURIComponent(d.casoId)}/corrigir-pasta`, {}, { ok: `Pasta de ${d.cliente} corrigida.` })}>Devolver ao lugar</Botao>}
                </li>
              ))}
            </ul>
          </Alerta>
        )}
        {(p.drive.ligado || p.drive.leitura) && semPasta.length > 0 && (
          <Alerta>
            Sem pasta vinculada:{' '}
            {semPasta.slice(0, 12).map((c, i) => <React.Fragment key={c.id}>{i > 0 && ', '}<button type="button" className="underline underline-offset-2" onClick={() => abrirCaso(c.id)}>{c.cliente}</button></React.Fragment>)}
            {semPasta.length > 12 && ` e mais ${semPasta.length - 12}`}.
          </Alerta>
        )}
        {v && <p className="text-sm text-ink/70">Última conferência: {horaBR(v.em)}.</p>}
      </div>
      <Cartao className="!p-2">
        <ul className="divide-y divide-ink/10">
          {ETAPAS.filter((e) => e.id !== 'encerrado').map((e) => {
            const casos = p.casos.filter((c) => c.etapa === e.id).sort((a, b) => a.cliente.localeCompare(b.cliente));
            const ab = aberta === e.id;
            return (
              <li key={e.id}>
                <button type="button" aria-expanded={ab} onClick={() => setAberta(ab ? null : e.id)} className="flex min-h-14 w-full items-center gap-3 rounded-xl px-4 text-left hover:bg-sunken">
                  <span aria-hidden="true" className="h-2.5 w-2.5 rounded-full" style={{ background: e.cor }} />
                  <span className="flex-1 font-medium">{p.config.pastas[e.id]}</span>
                  <span className="text-sm tabular-nums text-ink/65">{plural(casos.length, 'caso', 'casos')}</span>
                </button>
                {ab && (
                  <ul className="pb-3 pl-9 pr-4">
                    {casos.length === 0 && <li className="py-2 text-sm text-ink/60">Vazia</li>}
                    {casos.map((c) => (
                      <li key={c.id} className="flex items-center justify-between gap-3">
                        <button type="button" className="min-h-11 text-left text-sm hover:text-gold-ink" onClick={() => abrirCaso(c.id)}>{c.cliente}</button>
                        {c.pastaDriveId ? <a className="text-sm underline underline-offset-2" href={linkPasta(c.pastaDriveId)} target="_blank" rel="noopener noreferrer">Abrir pasta</a> : <Etiqueta tom="alerta">Sem pasta</Etiqueta>}
                      </li>
                    ))}
                  </ul>
                )}
              </li>
            );
          })}
        </ul>
      </Cartao>
      {pode('configurar') && (p.drive.ligado || p.drive.leitura) && <Migracao />}
    </>
  );
}

interface Linha {
  pastaDriveId: string; nomePasta: string; pastaAtual: string; cliente: string; avisos: string[];
  etapaSugerida: EtapaId | null; numeroProcesso: string | null; telefone: string | null; alertas: string[]; casoId: string | null;
}
type LinhaTela = Linha & { etapa: EtapaId | ''; ok: boolean; urgente: boolean };

function Migracao() {
  const { p, agir, avisar } = usarPainel();
  const [plano, setPlano] = useState<{ acao: string; de?: string; para: string }[] | null>(null);
  const [linhas, setLinhas] = useState<LinhaTela[] | null>(null);
  const [aviso, setAviso] = useState('');
  const [lendo, setLendo] = useState(false);
  const buscar = async <T,>(caminho: string): Promise<T | null> => {
    try {
      return await api<T>(caminho);
    } catch (e) {
      avisar((e as Error).message, 'erro');
      return null;
    }
  };
  const simular = async () => {
    setLendo(true);
    const r = await buscar<{ linhas: Linha[]; aviso: string | null }>('/migracao');
    setLendo(false);
    if (!r) return;
    setAviso(r.aviso ?? '');
    // Só entra marcada a linha sem nenhum alerta. O resto pede olho humano.
    setLinhas(r.linhas.map((l) => ({ ...l, etapa: p.casos.find((c) => c.id === l.casoId)?.etapa ?? l.etapaSugerida ?? '', ok: Boolean(l.etapaSugerida) && !l.alertas.length, urgente: false })));
  };
  const mudar = (id: string, x: Partial<LinhaTela>) => setLinhas((a) => a!.map((l) => (l.pastaDriveId === id ? { ...l, ...x } : l)));
  const marcadas = (linhas ?? []).filter((l) => l.ok && l.etapa);

  return (
    <Cartao className="mt-6">
      <Subtitulo
        nota={p.drive.ligado ? 'Os dois passos mostram o resultado antes de gravar.' : 'Mostra o resultado antes de gravar. Nada muda no Drive.'}
        dica={p.drive.ligado ? 'Teste primeiro em uma cópia da pasta principal, nunca na original.' : 'Leve antes os processos da planilha, na tela Processos: a pasta de quem já está no painel só é ligada ao caso.'}
      >
        Trazer os casos das pastas
      </Subtitulo>
      <div className="mt-4 flex flex-wrap gap-2">
        <Botao onClick={async () => { const r = await buscar<{ plano: NonNullable<typeof plano> }>('/drive/estrutura'); if (r) setPlano(r.plano); }}>{p.drive.ligado ? '1. Ver ajustes nas pastas' : 'Ver nomes a acertar'}</Botao>
        <Botao variante={p.drive.ligado ? 'borda' : 'ouro'} onClick={simular} disabled={lendo}>{lendo ? 'Lendo as pastas...' : p.drive.ligado ? '2. Simular importação dos casos' : 'Ler as pastas'}</Botao>
      </div>
      {plano && (
        <div className="mt-4 rounded-xl bg-sunken p-4 text-sm">
          {plano.length === 0 ? 'As pastas já estão com os nomes certos.' : (
            <>
              <ul className="list-disc space-y-1 pl-5">{plano.map((x) => <li key={x.para}>{x.acao === 'renomear' ? `Renomear “${x.de}” para “${x.para}”` : `Criar “${x.para}”`}</li>)}</ul>
              {p.drive.ligado
                ? <Botao variante="ouro" className="mt-4" onClick={async () => { if (await agir('/drive/estrutura', {}, { ok: 'Pastas prontas.' })) setPlano(null); }}>Fazer estes ajustes</Botao>
                : <p className="mt-3 text-ink/70">Não é obrigatório. O painel já entende os nomes atuais.</p>}
            </>
          )}
        </div>
      )}
      {linhas && (
        <div className="mt-5">
          {aviso && <Alerta>{aviso}</Alerta>}
          <p className="my-3 text-sm">{linhas.length === 0 ? 'Nenhuma pasta nova para importar.' : `${plural(linhas.length, 'pasta encontrada', 'pastas encontradas')}; ${marcadas.length} marcadas. Confira cada uma.`}</p>
          <ul className="max-h-[70dvh] space-y-3 overflow-y-auto">
            {linhas.map((l) => (
              <li key={l.pastaDriveId} className="rounded-xl border border-ink/12 p-3">
                <div className="grid items-center gap-3 md:grid-cols-[auto_1.4fr_1fr_1.2fr_auto]">
                  <Marcar marcado={l.ok} onChange={(ok) => mudar(l.pastaDriveId, { ok })}><span className="md:sr-only">Importar</span></Marcar>
                  <input aria-label="Cliente" className="campo" value={l.cliente} disabled={Boolean(l.casoId)} onChange={(e) => mudar(l.pastaDriveId, { cliente: e.target.value })} />
                  <select aria-label="Etapa" className="campo" value={l.etapa} disabled={Boolean(l.casoId)} onChange={(e) => mudar(l.pastaDriveId, { etapa: e.target.value as EtapaId })}>
                    <option value="">Escolha a etapa</option>
                    {ETAPAS.map((e) => <option key={e.id} value={e.id}>{e.nome}</option>)}
                  </select>
                  <input aria-label="Número do processo" className="campo tabular-nums" placeholder="Número do processo" value={l.numeroProcesso ?? ''} disabled={Boolean(l.casoId)} onChange={(e) => mudar(l.pastaDriveId, { numeroProcesso: e.target.value })} onBlur={() => mudar(l.pastaDriveId, { numeroProcesso: formatarProcesso(l.numeroProcesso ?? '') ?? l.numeroProcesso })} />
                  {l.casoId ? <span className="text-sm text-ink/70">Já no painel: liga a pasta</span> : <Marcar marcado={l.urgente} onChange={(urgente) => mudar(l.pastaDriveId, { urgente })}>Urgente</Marcar>}
                </div>
                <p className="mt-2 text-xs text-ink/65">Pasta “{l.nomePasta}” em {l.pastaAtual}{l.avisos.length ? `. Avisos: ${l.avisos.join(', ')}` : ''}</p>
                {l.alertas.map((a) => <p key={a} className="mt-1 text-xs text-amber-800">{a}</p>)}
              </li>
            ))}
          </ul>
          {linhas.length > 0 && (
            <Botao variante="ouro" className="mt-4" disabled={!marcadas.length} onClick={async () => {
              for (let i = 0; i < marcadas.length; i += 25) {
                const lote = marcadas.slice(i, i + 25);
                if (!(await agir('/migracao', { linhas: lote }, { ok: `${Math.min(i + 25, marcadas.length)} de ${marcadas.length} importados.` }))) break;
              }
              await simular();
            }}>Importar {plural(marcadas.length, 'caso', 'casos')}</Botao>
          )}
        </div>
      )}
    </Cartao>
  );
}
