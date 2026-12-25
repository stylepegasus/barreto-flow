import { useCallback, useContext, useEffect, useMemo, useState } from 'react';
import { Copy, RefreshCw, Search } from 'lucide-react';
import { NOME_TAREFA, ateProtocolo, diasDeAtraso, etapa, type Caso } from '../../flow/dominio';
import {
  NOME_SITUACAO, contarClientes, filtrarProcessos, noRecorte, outrosDoCliente, paraReprotocolar,
  type FiltroProcessos, type Processo, type Recorte, type RespostaProcessos, type SituacaoProcesso,
} from '../../flow/processos';
import { ErroApi, api, lerProcessos } from '../../services/painelApi';
import { Dica } from '../Dica';
import { Alerta, Botao, Cartao, Etiqueta, Janela, Marcar, PainelCtx, Titulo, Vazio, dataBR, plural, usarPainel } from './ui';

const RECORTES: { id: Recorte; nome: string }[] = [
  { id: 'todos', nome: 'Todos' },
  { id: 'reprotocolar', nome: 'A reprotocolar' },
  ...(['andamento', 'sentenciado', 'extinto', 'arquivado', 'outra'] as SituacaoProcesso[]).map((id) => ({ id, nome: NOME_SITUACAO[id] })),
];
const POR_VEZ = 50;
const SEM_FILTRO: FiltroProcessos = { recorte: 'todos', busca: '', grupo: '', classe: '', marca: '' };
const reais = (v: number) => v.toLocaleString('pt-BR', { style: 'currency', currency: 'BRL' });

/** Gerenciador de processos: espelho da planilha do escritório, só leitura. */
export function Processos({ irPara, aoPerderAcesso }: { irPara: (tela: string) => void; aoPerderAcesso: (mensagem: string) => void }) {
  const painel = useContext(PainelCtx);
  const [dados, setDados] = useState<RespostaProcessos | null>(null);
  const [erro, setErro] = useState('');
  const [filtro, setFiltro] = useState(SEM_FILTRO);
  const [mostrar, setMostrar] = useState(POR_VEZ);
  const [aberto, setAberto] = useState<Processo | null>(null);
  const [importando, setImportando] = useState(false);

  const carregar = useCallback(async (atualizar = false) => {
    try {
      setDados(await lerProcessos(atualizar));
      setErro('');
    } catch (e) {
      if (e instanceof ErroApi && (e.status === 401 || e.status === 403)) aoPerderAcesso(e.message);
      // Leitura antiga some com o erro: a tela não mostra lista que não confere.
      else {
        setDados(null);
        setErro(e instanceof Error ? e.message : 'Não foi possível ler os processos.');
      }
    }
    // aoPerderAcesso muda a cada desenho da tela; não deve refazer a leitura.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);
  useEffect(() => void carregar(), [carregar]);

  const filtrar = (x: Partial<FiltroProcessos>) => {
    setFiltro((f) => ({ ...f, ...x }));
    setMostrar(POR_VEZ);
  };
  const todos = dados?.processos ?? [];
  const lista = useMemo(() => filtrarProcessos(todos, filtro), [todos, filtro]);
  const grupos = useMemo(() => [...new Set(todos.map((p) => p.grupo))], [todos]);
  const classes = useMemo(() => [...new Set(todos.map((p) => p.classe).filter(Boolean))].sort((a, b) => a.localeCompare(b)), [todos]);
  const comAlerta = todos.filter((p) => p.alertas.length).length;
  const casos = useMemo(() => new Map((painel?.p.casos ?? []).filter((c) => c.numeroProcesso).map((c) => [c.numeroProcesso!, c])), [painel]);
  const podeImportar = painel?.p.permissoes.includes('configurar') ?? false;

  return (
    <>
      <Titulo
        sub={dados ? `${plural(todos.length, 'processo', 'processos')} de ${plural(contarClientes(todos), 'cliente', 'clientes')}${dados.arquivoEm ? `. Planilha alterada em ${dataBR(dados.arquivoEm)}` : ''}.` : undefined}
        dica="Vem da planilha Alimentos - Painel, só leitura. Para corrigir um dado, edite lá. O mesmo nome com maiúsculas ou acento diferentes conta como um cliente só."
        acao={
          <div className="flex gap-2">
            {podeImportar && dados && <Botao onClick={() => setImportando(true)}>Levar ao painel</Botao>}
            <Botao onClick={() => carregar(true)}><RefreshCw className="h-4 w-4" /> Atualizar</Botao>
          </div>
        }
      >
        Processos
      </Titulo>

      {painel && podeImportar && <PrimeiraCarga irPara={irPara} levar={dados ? () => setImportando(true) : null} />}
      {painel && <Pendencias irPara={irPara} />}
      {!dados && !erro && <p role="status" className="text-sm text-ink/65">Lendo os processos...</p>}
      {erro && <Alerta tom="perigo">{erro} Nenhum processo é exibido sem leitura.</Alerta>}
      {dados && (
        <>
          <div className="mb-4 space-y-3 empty:hidden">
            {dados.falha && <Alerta tom="perigo">{dados.falha} A lista abaixo é da leitura das {new Date(dados.lidoEm).toLocaleTimeString('pt-BR', { hour: '2-digit', minute: '2-digit' })}.</Alerta>}
            {dados.avisos.map((a) => <Alerta key={a}>{a}</Alerta>)}
            {comAlerta > 0 && <Alerta>{plural(comAlerta, 'processo tem', 'processos têm')} dado a corrigir na planilha. Abra a linha marcada para ver.</Alerta>}
          </div>

          <div role="group" aria-label="Situação" className="-mx-4 mb-4 flex gap-1 overflow-x-auto border-b border-ink/12 px-4 sm:mx-0 sm:px-0">
            {RECORTES.map(({ id, nome }) => {
              const n = todos.filter((p) => noRecorte(p, id)).length;
              if (!n && id !== 'todos') return null;
              const ativo = filtro.recorte === id;
              return (
                <button
                  key={id}
                  type="button"
                  aria-pressed={ativo}
                  onClick={() => filtrar({ recorte: id })}
                  className={`-mb-px flex min-h-11 shrink-0 items-center gap-2 border-b-2 px-3 text-sm outline-offset-[-2px] ${ativo ? 'border-gold font-semibold' : 'border-transparent text-ink/70 hover:text-ink'}`}
                >
                  {nome}
                  <span className={`tabular-nums ${id === 'reprotocolar' ? 'text-red-700' : 'text-ink/55'}`}>{n}</span>
                </button>
              );
            })}
          </div>

          <div className="mb-4 grid gap-2 md:grid-cols-[1.6fr_1fr_1.2fr_1fr]">
            <label className="relative">
              <span className="sr-only">Buscar por cliente, parte ou número</span>
              <Search aria-hidden="true" className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-ink/50" />
              <input type="search" className="campo !pl-9" placeholder="Cliente, parte ou número" value={filtro.busca} onChange={(e) => filtrar({ busca: e.target.value })} />
            </label>
            <select aria-label="Tribunal" className="campo" value={filtro.grupo} onChange={(e) => filtrar({ grupo: e.target.value })}>
              <option value="">Todos os tribunais</option>
              {grupos.map((g) => <option key={g}>{g}</option>)}
            </select>
            <select aria-label="Tipo de ação" className="campo" value={filtro.classe} onChange={(e) => filtrar({ classe: e.target.value })}>
              <option value="">Todas as ações</option>
              {classes.map((c) => <option key={c}>{c}</option>)}
            </select>
            <select aria-label="Atuação" className="campo" value={filtro.marca} onChange={(e) => filtrar({ marca: e.target.value as FiltroProcessos['marca'] })}>
              <option value="">Toda atuação</option>
              <option value="passivo">Polo passivo</option>
              <option value="habilitacao">Habilitação</option>
            </select>
          </div>

          {lista.length === 0 ? (
            <Vazio>
              Nenhum processo com estes filtros.{' '}
              <button type="button" className="underline underline-offset-2" onClick={() => setFiltro(SEM_FILTRO)}>Limpar filtros</button>
            </Vazio>
          ) : (
            <Cartao className="!p-0">
              <ul className="divide-y divide-ink/10">
                {lista.slice(0, mostrar).map((p) => (
                  <li key={p.id}>
                    <button
                      type="button"
                      onClick={() => setAberto(p)}
                      className="grid min-h-14 w-full items-center gap-x-4 gap-y-1 px-4 py-3 text-left hover:bg-sunken md:grid-cols-[1.4fr_1.1fr_1.4fr_auto] md:px-5"
                    >
                      <span className="font-medium">{p.cliente}</span>
                      <span className="text-sm tabular-nums text-ink/75">{p.numero || 'Sem número'}</span>
                      <span className="text-sm text-ink/70">
                        <span className="block">{p.classe}</span>
                        <span className="block text-xs text-ink/55">{p.orgao}</span>
                      </span>
                      <span className="flex flex-wrap gap-1.5 md:w-52 md:justify-end"><Marcas p={p} />{painel && <NoPainel caso={casos.get(p.numero)} />}</span>
                    </button>
                  </li>
                ))}
              </ul>
              {lista.length > mostrar && (
                <button type="button" className="min-h-12 w-full border-t border-ink/10 text-sm font-medium text-gold-ink hover:bg-sunken" onClick={() => setMostrar(mostrar + POR_VEZ)}>
                  Mostrar mais {Math.min(POR_VEZ, lista.length - mostrar)} de {lista.length}
                </button>
              )}
            </Cartao>
          )}
        </>
      )}

      {aberto && (
        <Ficha
          p={aberto}
          caso={casos.get(aberto.numero)}
          outros={outrosDoCliente(todos, aberto)}
          onOutro={setAberto}
          onFechar={() => setAberto(null)}
          onCaso={(id) => { setAberto(null); painel?.abrirCaso(id); }}
        />
      )}
      {importando && <Importar onFechar={() => setImportando(false)} />}
    </>
  );
}

/** Painel sem os casos do escritório: os dois passos que o enchem, na ordem certa. Some quando os dois foram feitos. */
function PrimeiraCarga({ irPara, levar }: { irPara: (tela: string) => void; levar: (() => void) | null }) {
  const { p } = usarPainel();
  const temPastas = p.drive.ligado || p.drive.leitura;
  const processos = p.casos.some((c) => c.numeroProcesso);
  const pastas = !temPastas || p.casos.some((c) => c.pastaDriveId);
  if (processos && pastas) return null;
  return (
    <Cartao className="mb-5">
      <h2 className="flex items-center gap-2 text-base font-bold">
        Falta trazer os casos do escritório
        <Dica sobre="a primeira carga" texto="Primeiro os processos, depois as pastas. Assim a pasta de quem já tem processo só é ligada ao caso, sem duplicar." />
      </h2>
      <ol className="mt-2 divide-y divide-ink/10 text-sm">
        <li className="flex min-h-14 flex-wrap items-center justify-between gap-3 py-2">
          <span>1. Processos em andamento, da planilha</span>
          {processos ? <Etiqueta tom="ok">Feito</Etiqueta> : <Botao variante="ouro" disabled={!levar} onClick={() => levar?.()}>Levar ao painel</Botao>}
        </li>
        {temPastas && (
          <li className="flex min-h-14 flex-wrap items-center justify-between gap-3 py-2">
            <span>2. Casos em preparação, das pastas do Drive</span>
            {pastas ? <Etiqueta tom="ok">Feito</Etiqueta> : <Botao variante={processos ? 'ouro' : 'borda'} onClick={() => irPara('pastas')}>Ler as pastas</Botao>}
          </li>
        )}
      </ol>
    </Cartao>
  );
}

/** O que espera ação hoje, com atalho. Some quando não há nada. */
function Pendencias({ irPara }: { irPara: (tela: string) => void }) {
  const { p, pode } = usarPainel();
  const atrasados = (l: { prazoEm?: string | null; pausado?: boolean }[]) => l.filter((x) => diasDeAtraso(x, p.hoje, p.config.feriados) > 0).length;
  const meus = [...p.casos.filter((c) => ateProtocolo(c.etapa)), ...p.tarefas].filter((x) => x.responsavelId === p.usuario.id);
  const andando = p.casos.filter((c) => ateProtocolo(c.etapa) || c.etapa === 'emenda');
  const fora = p.verificacao?.divergencias.length ?? 0;
  const itens = [
    { tela: 'tarefas', n: meus.length, texto: 'com você', atraso: atrasados(meus) },
    ...(pode('verTudo') ? [{ tela: 'geral', n: andando.length, texto: 'em andamento na equipe', atraso: atrasados(andando) }] : []),
    ...(pode('verPublicacoes') ? [{ tela: 'publicacoes', n: p.publicacoes.length, texto: p.publicacoes.length === 1 ? 'publicação para conferir' : 'publicações para conferir', atraso: 0 }] : []),
    ...(fora ? [{ tela: 'pastas', n: fora, texto: fora === 1 ? 'pasta fora do lugar' : 'pastas fora do lugar', atraso: 0 }] : []),
  ].filter((i) => i.n > 0);
  if (!itens.length) return null;
  return (
    <nav aria-label="Pendências" className="mb-5 flex flex-col divide-y divide-ink/10 rounded-xl border border-ink/15 bg-card sm:flex-row sm:divide-x sm:divide-y-0">
      {itens.map((i) => (
        <button key={i.tela} type="button" onClick={() => irPara(i.tela)} className="flex min-h-12 flex-1 items-baseline gap-2 px-4 py-2.5 text-left text-sm first:rounded-t-xl last:rounded-b-xl hover:bg-sunken sm:first:rounded-l-xl sm:first:rounded-tr-none sm:last:rounded-r-xl sm:last:rounded-bl-none">
          <strong className="text-lg font-semibold tabular-nums">{i.n}</strong>
          <span className="text-ink/75">{i.texto}{i.atraso > 0 && <span className="text-red-700">, {i.atraso} em atraso</span>}</span>
        </button>
      ))}
    </nav>
  );
}

/** Com quem o processo está agora, quando há trabalho aberto nele. */
function NoPainel({ caso }: { caso?: Caso }) {
  const { p, nome } = usarPainel();
  if (!caso) return null;
  const t = p.tarefas.find((x) => x.casoId === caso.id);
  if (t) return <Etiqueta tom="ouro">{NOME_TAREFA[t.tipo]}: {nome(t.responsavelId)}</Etiqueta>;
  return caso.responsavelId ? <Etiqueta tom="ouro">{etapa(caso.etapa).nome}: {nome(caso.responsavelId)}</Etiqueta> : null;
}

/** As mesmas marcas de cor da planilha: vermelho pede ação, laranja pede atenção. */
function Marcas({ p }: { p: Processo }) {
  return (
    <>
      {p.alertas.length > 0 && <Etiqueta tom="alerta">Corrigir dado</Etiqueta>}
      {p.reprotocolar === 'sim' && <Etiqueta tom="perigo">Reprotocolar</Etiqueta>}
      {p.reprotocolar === 'conferir' && <Etiqueta tom="perigo">Conferir reprotocolo</Etiqueta>}
      {p.passivo && <Etiqueta tom="alerta">Polo passivo</Etiqueta>}
      {!paraReprotocolar(p) && p.situacao !== 'andamento' && <Etiqueta tom={p.situacao === 'sentenciado' ? 'ok' : 'neutro'}>{p.situacaoTexto}</Etiqueta>}
    </>
  );
}

function Ficha({ p, caso, outros, onOutro, onFechar, onCaso }: {
  p: Processo;
  caso?: Caso;
  outros: Processo[];
  onOutro: (p: Processo) => void;
  onFechar: () => void;
  onCaso: (id: string) => void;
}) {
  const painel = useContext(PainelCtx);
  const [copiado, setCopiado] = useState(false);
  useEffect(() => setCopiado(false), [p]);
  const linhas: [string, string][] = [
    ['Situação', p.situacaoTexto],
    ['Última movimentação', p.ultimaMovimentacao],
    ['Reprotocolar', p.reprotocolarTexto],
    ['Extinção', p.extincao],
    ['Observação', p.observacao],
    ['Ação', p.classe],
    ['Vara', p.orgao],
    ['Tribunal', p.grupo],
    ['Ajuizado em', dataBR(p.ajuizadoEm)],
    ['Polo ativo', p.poloAtivo],
    ['Polo passivo', p.poloPassivo],
    ['Valor da causa', p.valorCausa ? reais(p.valorCausa) : ''],
    ['Habilitado em', p.habilitacao ? dataBR(p.habilitadoEm) || 'Sem data' : ''],
    ['Origem', p.origem],
  ];
  return (
    <Janela titulo={p.cliente} onFechar={onFechar}>
      <div className="mb-4 flex flex-wrap items-center gap-2">
        {p.numero && (
          <button
            type="button"
            className="inline-flex min-h-11 items-center gap-2 rounded-xl border border-ink/20 px-3 text-sm tabular-nums hover:border-gold"
            onClick={() => void navigator.clipboard?.writeText(p.numero).then(() => setCopiado(true))}
          >
            {p.numero} <Copy className="h-4 w-4 text-ink/60" aria-hidden="true" />
            <span role="status" className="text-ink/65">{copiado ? 'Copiado' : <span className="sr-only">Copiar número</span>}</span>
          </button>
        )}
        <Marcas p={p} />
      </div>
      {p.alertas.length > 0 && <div className="mb-4"><Alerta>{p.alertas.join(' ')}</Alerta></div>}
      <dl className="divide-y divide-ink/10 text-sm">
        {linhas.filter(([, v]) => v).map(([k, v]) => (
          <div key={k} className="grid gap-1 py-2.5 sm:grid-cols-[170px_1fr]">
            <dt className="text-ink/60">{k}</dt>
            <dd className="whitespace-pre-line">{v}</dd>
          </div>
        ))}
      </dl>
      {outros.length > 0 && (
        <section className="mt-5">
          <h3 className="text-base font-bold">Outros processos do mesmo cliente</h3>
          <ul className="mt-1 divide-y divide-ink/10">
            {outros.map((o) => (
              <li key={o.id}>
                <button type="button" onClick={() => onOutro(o)} className="flex min-h-11 w-full flex-wrap items-center gap-x-4 py-2 text-left text-sm hover:text-gold-ink">
                  <span className="tabular-nums">{o.numero || 'Sem número'}</span>
                  <span className="text-ink/65">{o.classe}</span>
                  <span className="text-ink/65">{o.situacaoTexto}</span>
                </button>
              </li>
            ))}
          </ul>
        </section>
      )}
      {painel && (caso ? (
        <Botao variante="ouro" className="mt-5" onClick={() => onCaso(caso.id)}>Abrir caso no painel</Botao>
      ) : (
        <p className="mt-5 text-sm text-ink/65">Fora do painel de tarefas. O Gilmar inclui em “Levar ao painel”.</p>
      ))}
    </Janela>
  );
}

interface LinhaImportacao {
  id: string; numero: string; cliente: string; etapa: string | null;
  situacao: 'novo' | 'ja_no_painel' | 'conferir'; motivo?: string;
}

/** Traz a planilha para o painel de tarefas. Mostra antes, grava só depois. */
function Importar({ onFechar }: { onFechar: () => void }) {
  const painel = useContext(PainelCtx)!;
  const [linhas, setLinhas] = useState<LinhaImportacao[] | null>(null);
  const [fora, setFora] = useState<Set<string>>(new Set());
  const [erro, setErro] = useState('');
  const simular = useCallback(async () => {
    try {
      setLinhas((await api<{ linhas: LinhaImportacao[] }>('/processos/importar')).linhas);
      setErro('');
    } catch (e) {
      setErro((e as Error).message);
    }
  }, []);
  useEffect(() => void simular(), [simular]);
  const novos = (linhas ?? []).filter((l) => l.situacao === 'novo');
  const conferir = (linhas ?? []).filter((l) => l.situacao === 'conferir');
  const jaTem = (linhas ?? []).filter((l) => l.situacao === 'ja_no_painel').length;
  const marcados = novos.filter((l) => !fora.has(l.id));

  return (
    <Janela titulo="Levar processos ao painel" onFechar={onFechar}>
      {erro && <Alerta tom="perigo">{erro}</Alerta>}
      {!linhas && !erro && <p role="status" className="text-sm text-ink/65">Comparando com o painel...</p>}
      {linhas && (
        <>
          <p className="flex items-center gap-2 text-sm">
            {plural(novos.length, 'processo novo', 'processos novos')}{jaTem ? `; ${jaTem} já no painel` : ''}.
            <Dica texto="Entram como processo ativo ou encerrado, sem criar tarefa nem mexer no Drive." />
          </p>
          <ul className="mt-3 max-h-[45dvh] overflow-y-auto">
            {novos.map((l) => (
              <li key={l.id}>
                <Marcar
                  marcado={!fora.has(l.id)}
                  onChange={(ok) => setFora((f) => { const n = new Set(f); if (ok) n.delete(l.id); else n.add(l.id); return n; })}
                >
                  {l.cliente} <span className="tabular-nums text-ink/60">{l.numero}</span>
                  {l.etapa === 'encerrado' && <span className="text-ink/60"> (encerrado)</span>}
                </Marcar>
              </li>
            ))}
          </ul>
          {conferir.length > 0 && (
            <details className="mt-4 text-sm">
              <summary className="min-h-11 cursor-pointer py-2.5 font-medium">{plural(conferir.length, 'fica de fora', 'ficam de fora')}</summary>
              <ul className="divide-y divide-ink/10">
                {conferir.map((l) => <li key={l.id} className="py-2"><strong>{l.cliente}</strong>: {l.motivo}</li>)}
              </ul>
            </details>
          )}
          {novos.length > 0 && (
            <Botao
              variante="ouro"
              className="mt-5"
              disabled={!marcados.length}
              onClick={async () => {
                for (let i = 0; i < marcados.length; i += 25) {
                  const ids = marcados.slice(i, i + 25).map((l) => l.id);
                  if (!(await painel.agir('/processos/importar', { ids }, { ok: `${Math.min(i + 25, marcados.length)} de ${marcados.length} no painel.` }))) break;
                }
                await simular();
              }}
            >
              Cadastrar {plural(marcados.length, 'processo', 'processos')}
            </Botao>
          )}
        </>
      )}
    </Janela>
  );
}
