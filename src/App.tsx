import { Suspense, lazy, useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  Bell, CheckSquare, Folder, Gauge, History, Kanban, Menu, Newspaper, RefreshCw, Scale, UsersRound, Wallet, X,
} from 'lucide-react';
import { BrandMark } from './components/BrandMark';
import { LoginView } from './components/LoginView';
import { Sidebar, type ItemMenu } from './components/Sidebar';
import { FichaCaso } from './components/flow/Caso';
import { Equipe } from './components/flow/Equipe';
import { Historico, Indicadores } from './components/flow/Historico';
import { MinhasTarefas } from './components/flow/MinhasTarefas';
import { Pastas } from './components/flow/Pastas';
import { Processos } from './components/flow/Processos';
import { Publicacoes } from './components/flow/Publicacoes';
import { SeloDeTeste } from './components/flow/Roteiro';
import { VisaoGeral } from './components/flow/VisaoGeral';
import { Alerta, Botao, PainelCtx, horaBR, type ContextoPainel, type RespostaAcaoTela } from './components/flow/ui';
import { signInAppWithGoogle, signOutGoogleWorkspace, subscribeAppAuth, type Sessao } from './services/googleAuth';
import { invalidateAppsScriptSyncCache } from './services/googleWorkspace';
import { ErroApi, api, usePainel } from './services/painelApi';
import type { Pessoa } from './flow/contrato';
import type { Permissao } from './flow/dominio';
import type { ActiveTab } from './types/honorarios';
import { clearBarretoBrowserStorage, toSafeUiErrorMessage } from './utils/uiSafety';

const HonorariosApp = lazy(() => import('./components/HonorariosApp'));

const INATIVIDADE_MS = 2 * 60 * 60_000;
const DESFAZER_MS = 15_000;
/** Aviso que pede uma ação fora do app fica mais tempo na tela. */
const AVISO_COM_ACAO_MS = 45_000;
const CHAVE_TEMA = 'flow_tema';
const CHAVE_USO = 'barreto_ultimo_uso';

type Estado = 'checking' | 'unauthenticated' | 'unauthorized' | 'authorized';
interface Toast { texto: string; erro?: boolean; desfazer?: string; demora?: boolean }

const HONORARIOS: { id: `h-${ActiveTab}`; nome: string }[] = [
  { id: 'h-dashboard', nome: 'Resumo' },
  { id: 'h-calendario', nome: 'Cobranças' },
  { id: 'h-clientes', nome: 'Clientes e contratos' },
  { id: 'h-metas', nome: 'Metas' },
  { id: 'h-configuracoes', nome: 'Conexões' },
];

function lerLocal(chave: string): string | null {
  try {
    return localStorage.getItem(chave);
  } catch {
    return null;
  }
}
function gravarLocal(chave: string, valor: string) {
  try {
    localStorage.setItem(chave, valor);
  } catch {
    // Navegador sem armazenamento: segue sem lembrar.
  }
}

export default function App() {
  const [estado, setEstado] = useState<Estado>('checking');
  const [sessao, setSessao] = useState<Sessao | null>(null);
  const [entrando, setEntrando] = useState(false);
  const [recusado, setRecusado] = useState<string | null>(null);
  const [erroLogin, setErroLogin] = useState<string | null>(null);
  const [avisoLogin, setAvisoLogin] = useState<string | null>(null);
  const [tema, setTema] = useState<'escuro' | 'claro'>(() => (lerLocal(CHAVE_TEMA) === 'claro' ? 'claro' : 'escuro'));
  const [tela, setTela] = useState(() => window.location.hash.slice(1));
  const [menu, setMenu] = useState(false);

  useEffect(() => {
    document.documentElement.dataset.tema = tema;
    gravarLocal(CHAVE_TEMA, tema);
  }, [tema]);

  useEffect(() => {
    const aoMudar = () => setTela(window.location.hash.slice(1));
    window.addEventListener('hashchange', aoMudar);
    return () => window.removeEventListener('hashchange', aoMudar);
  }, []);
  const irPara = useCallback((id: string) => {
    window.location.hash = id;
    window.scrollTo(0, 0);
  }, []);

  const sair = useCallback(async (aviso?: string) => {
    setSessao(null);
    setEstado('unauthenticated');
    setErroLogin(null);
    setRecusado(null);
    setAvisoLogin(aviso ?? 'Sessão encerrada.');
    setMenu(false);
    invalidateAppsScriptSyncCache();
    clearBarretoBrowserStorage();
    await signOutGoogleWorkspace();
  }, []);

  useEffect(
    () =>
      subscribeAppAuth({
        onAuthorized: (s) => {
          // Aba reaberta depois do limite: a sessão antiga não vale.
          const ultimo = Number(lerLocal(CHAVE_USO) ?? 0);
          if (ultimo && Date.now() - ultimo > INATIVIDADE_MS) {
            void sair('Sessão encerrada por falta de uso. Entre de novo.');
            return;
          }
          gravarLocal(CHAVE_USO, String(Date.now()));
          setSessao(s);
          setEstado('authorized');
          setErroLogin(null);
          setAvisoLogin(null);
          setEntrando(false);
        },
        onUnauthorized: (email, erro) => {
          setSessao(null);
          setEstado('unauthorized');
          setRecusado(email || null);
          setErroLogin(erro ?? null);
          setEntrando(false);
        },
        onUnauthenticated: () => {
          setSessao(null);
          setEstado((e) => (e === 'unauthorized' ? e : 'unauthenticated'));
        },
        onAuthError: (m) => {
          // Quem já está dentro continua: a tela tenta de novo sozinha.
          setErroLogin(m);
          setEstado((e) => (e === 'authorized' ? e : 'unauthenticated'));
          setEntrando(false);
        },
      }),
    [sair]
  );

  // Encerra a sessão após duas horas sem uso, em qualquer aba.
  const logado = estado === 'authorized';
  useEffect(() => {
    if (!logado) return;
    let gravado = 0;
    const usou = () => {
      if (Date.now() - gravado < 30_000) return;
      gravado = Date.now();
      gravarLocal(CHAVE_USO, String(gravado));
    };
    const conferir = () => {
      const ultimo = Number(lerLocal(CHAVE_USO) ?? 0);
      if (ultimo && Date.now() - ultimo > INATIVIDADE_MS) void sair('Sessão encerrada por falta de uso. Entre de novo.');
    };
    const eventos = ['pointerdown', 'keydown', 'scroll'] as const;
    eventos.forEach((e) => window.addEventListener(e, usou, { passive: true }));
    // Ao voltar para a aba, confere antes de qualquer toque renovar o prazo.
    document.addEventListener('visibilitychange', conferir);
    const t = setInterval(conferir, 60_000);
    return () => {
      eventos.forEach((e) => window.removeEventListener(e, usou));
      document.removeEventListener('visibilitychange', conferir);
      clearInterval(t);
    };
  }, [logado, sair]);

  const entrar = async () => {
    setEntrando(true);
    setErroLogin(null);
    setAvisoLogin(null);
    try {
      gravarLocal(CHAVE_USO, String(Date.now()));
      await signInAppWithGoogle();
    } catch (e) {
      setErroLogin(toSafeUiErrorMessage(e, 'Não foi possível entrar com o Google.'));
    } finally {
      setEntrando(false);
    }
  };

  if (!sessao || estado !== 'authorized') {
    return (
      <LoginView
        status={estado === 'authorized' ? 'checking' : estado}
        isSigningIn={entrando}
        rejectedEmail={recusado}
        errorMessage={erroLogin}
        aviso={avisoLogin}
        onSignInWithGoogle={() => void entrar()}
      />
    );
  }
  return (
    <Dentro
      sessao={sessao}
      sair={sair}
      tela={tela}
      irPara={irPara}
      tema={tema}
      trocarTema={() => setTema(tema === 'escuro' ? 'claro' : 'escuro')}
      menu={menu}
      setMenu={setMenu}
    />
  );
}

function Dentro({ sessao, sair, tela, irPara, tema, trocarTema, menu, setMenu }: {
  sessao: Sessao;
  sair: (aviso?: string) => Promise<void>;
  tela: string;
  irPara: (id: string) => void;
  tema: 'escuro' | 'claro';
  trocarTema: () => void;
  menu: boolean;
  setMenu: (v: boolean) => void;
}) {
  const usaPainel = sessao.painelLigado && sessao.permissoes.includes('usarPainel');
  const { dados: p, erro, recarregar } = usePainel(usaPainel, (m) => void sair(m));
  // Depois do primeiro carregamento, vale a permissão que o servidor acabou de dizer.
  const permissoes = p?.permissoes ?? sessao.permissoes;
  const [toast, setToast] = useState<Toast | null>(null);
  const [caso, setCaso] = useState<string | null>(null);
  const [verAvisos, setVerAvisos] = useState(false);

  useEffect(() => {
    if (!toast) return;
    const t = setTimeout(() => setToast(null), toast.erro ? 12_000 : toast.demora ? AVISO_COM_ACAO_MS : DESFAZER_MS);
    return () => clearTimeout(t);
  }, [toast]);

  // Versão nova publicada: recarrega sozinho com a aba em segundo plano; senão, avisa.
  const versaoInicial = useRef<string | null>(null);
  if (p && !versaoInicial.current) versaoInicial.current = p.versaoApp;
  const versaoNova = Boolean(p && versaoInicial.current !== p.versaoApp);
  useEffect(() => {
    if (!versaoNova) return;
    const recarregarSeOculta = () => {
      if (document.visibilityState === 'hidden' && !document.querySelector('dialog[open]')) window.location.reload();
    };
    document.addEventListener('visibilitychange', recarregarSeOculta);
    return () => document.removeEventListener('visibilitychange', recarregarSeOculta);
  }, [versaoNova]);

  const equipe = useRef<Pessoa[]>([]);
  equipe.current = p?.equipe ?? [];
  const agir = useCallback<ContextoPainel['agir']>(
    async (caminho, corpo, op) => {
      try {
        const r = await api<RespostaAcaoTela & { mensagem?: string }>(caminho, corpo, op?.metodo);
        // Diz com quem o caso ficou e para onde a pasta foi.
        const comQuem = equipe.current.find((u) => u.id === r.caso?.responsavelId)?.nome;
        const destino = [
          comQuem && r.desfazivel ? `Agora está com ${comQuem}` : '',
          r.pastaPara ? `Pasta em ${r.pastaPara}` : '',
        ].filter(Boolean).join('. ');
        const texto = [
          (op?.ok ?? [r.texto ?? 'Feito', destino].filter(Boolean).join('. ')).replace(/\.$/, ''),
          r.moverPara ? `Leve a pasta para “${r.moverPara}” no Drive` : '',
        ].filter(Boolean).join('. ');
        setToast({ texto: `${texto}.`, desfazer: r.desfazivel && r.caso ? r.caso.id : undefined, demora: Boolean(r.moverPara) });
        await recarregar();
        return true;
      } catch (e) {
        if (e instanceof ErroApi && e.status === 401) {
          void sair(e.message);
          return false;
        }
        setToast({ texto: (e as Error).message, erro: true });
        await recarregar();
        return false;
      }
    },
    [recarregar, sair]
  );
  const avisar = useCallback<ContextoPainel['avisar']>((texto, tipo) => setToast({ texto, erro: tipo === 'erro' }), []);
  const ctx = useMemo(() => (p ? { p, agir, abrirCaso: setCaso, avisar } : null), [p, agir, avisar]);

  const minhas = p ? p.casos.filter((c) => c.responsavelId === p.usuario.id && c.etapa !== 'emenda' && c.etapa !== 'ativo').length + p.tarefas.filter((t) => t.responsavelId === p.usuario.id).length : 0;
  // Processos é a entrada; o trabalho do dia vem junto. Honorários ficam à parte e só abrem ao clicar.
  const pode = (x: Permissao) => permissoes.includes(x);
  const itens: ItemMenu[] = [
    ...(pode('verProcessos') ? [{ id: 'processos', nome: 'Processos', icone: Scale, grupo: 'Trabalho' }] : []),
    ...(usaPainel ? [
        { id: 'tarefas', nome: 'Minhas tarefas', icone: CheckSquare, contagem: minhas, grupo: 'Trabalho' },
        ...(pode('verTudo') ? [{ id: 'geral', nome: 'Visão geral', icone: Kanban, grupo: 'Trabalho' }] : []),
        ...(pode('verPublicacoes') ? [{ id: 'publicacoes', nome: 'Publicações', icone: Newspaper, contagem: p?.publicacoes.length, grupo: 'Trabalho' }] : []),
        ...(pode('verTudo')
          ? [
              { id: 'pastas', nome: 'Pastas no Drive', icone: Folder, contagem: p?.verificacao?.divergencias.length, grupo: 'Controle' },
              { id: 'indicadores', nome: 'Indicadores', icone: Gauge, grupo: 'Controle' },
            ]
          : []),
        { id: 'historico', nome: 'Histórico', icone: History, grupo: pode('verTudo') ? 'Controle' : 'Trabalho' },
        ...(pode('configurar') ? [{ id: 'equipe', nome: 'Equipe e regras', icone: UsersRound, grupo: 'Controle' }] : []),
      ] : []),
    ...(pode('honorarios') ? [{ id: 'h-dashboard', nome: 'Honorários', icone: Wallet, itens: HONORARIOS, grupo: 'Honorários' }] : []),
  ];
  const todos = itens.flatMap((i) => i.itens ?? [i]);
  const atual = todos.find((i) => i.id === tela)?.id ?? todos[0]?.id;
  const naoLidos = p?.avisos.filter((a) => !a.lido).length ?? 0;
  const ehHonorarios = atual?.startsWith('h-') ?? false;

  // Fecha o que ficou aberto quando a pessoa troca de tela.
  useEffect(() => {
    setVerAvisos(false);
    setCaso(null);
  }, [atual]);

  return (
    <div className="flex min-h-dvh bg-canvas text-ink">
      <Sidebar
        itens={itens}
        ativo={atual ?? ''}
        onIr={irPara}
        usuario={p?.usuario ?? sessao.usuario}
        tema={tema}
        onTema={trocarTema}
        onSair={() => void sair()}
        aberta={menu}
        onFechar={() => setMenu(false)}
      />
      <div className="flex min-w-0 flex-1 flex-col">
        <header className="sticky top-0 z-30 flex items-center gap-2 border-b border-ink/10 bg-canvas/80 px-3 py-2 backdrop-blur-xl sm:px-6">
          <button type="button" onClick={() => setMenu(true)} aria-label="Abrir menu" className="inline-flex h-11 w-11 items-center justify-center rounded-xl hover:bg-sunken lg:hidden">
            <Menu className="h-5 w-5" />
          </button>
          <span className="lg:hidden"><BrandMark size="sm" /></span>
          {sessao.teste && <SeloDeTeste teste={sessao.teste} />}
          <span className="flex-1" />
          {usaPainel && (
            <div className="relative">
              <button type="button" aria-expanded={verAvisos} aria-label={`Avisos, ${naoLidos} não lidos`} onClick={() => setVerAvisos(!verAvisos)} className="relative inline-flex h-11 w-11 items-center justify-center rounded-xl hover:bg-sunken">
                <Bell className="h-5 w-5" />
                {naoLidos > 0 && <span className="absolute right-0.5 top-0.5 min-w-5 rounded-full bg-gold px-1 text-center text-xs font-semibold leading-5 text-[#0A0A0A]">{naoLidos}</span>}
              </button>
              {verAvisos && p && (
                <div className="absolute right-0 top-12 max-h-[70dvh] w-[min(380px,calc(100vw-1.5rem))] overflow-y-auto rounded-2xl border border-ink/15 bg-card p-4 shadow-2xl">
                  <div className="flex items-center justify-between gap-3">
                    <h2 className="text-base font-bold">Avisos</h2>
                    {naoLidos > 0 && <Botao onClick={() => agir('/avisos/lidos', {}, { ok: 'Avisos marcados como lidos.' })}>Marcar como lidos</Botao>}
                  </div>
                  {p.avisos.length === 0 && <p className="py-4 text-sm text-ink/65">Nenhum aviso.</p>}
                  <ul className="mt-2 divide-y divide-ink/10">
                    {p.avisos.map((a) => (
                      <li key={a.id}>
                        <button type="button" disabled={!a.casoId} onClick={() => { setVerAvisos(false); setCaso(a.casoId ?? null); }} className={`block min-h-11 w-full py-2.5 text-left text-sm ${a.lido ? 'text-ink/60' : 'font-medium'}`}>
                          {a.texto}
                          <span className="mt-0.5 block text-xs font-normal text-ink/55">{horaBR(a.criadoEm)}</span>
                        </button>
                      </li>
                    ))}
                  </ul>
                </div>
              )}
            </div>
          )}
        </header>

        <div className="mx-auto w-full max-w-[1400px] space-y-3 px-4 empty:hidden sm:px-6 [&>*:first-child]:mt-4">
          {versaoNova && (
            <Alerta>
              <div className="flex flex-wrap items-center justify-between gap-3">
                <span>Saiu uma versão nova do Barreto Flow.</span>
                <Botao onClick={() => window.location.reload()}><RefreshCw className="h-4 w-4" /> Atualizar agora</Botao>
              </div>
            </Alerta>
          )}
          {erro && p && <Alerta tom="perigo">{erro} A tela mostra a última leitura; tento de novo em instantes.</Alerta>}
        </div>

        {!todos.length ? (
          <main className="p-6"><Alerta>Sua conta ainda não tem telas liberadas. Fale com o Gilmar.</Alerta></main>
        ) : ehHonorarios ? (
          <Suspense fallback={<main className="p-8 text-sm text-ink/65">Carregando honorários...</main>}>
            <HonorariosApp
              email={sessao.usuario.email}
              serverReadOnlyMode={sessao.readOnlyMode}
              activeTab={atual!.slice(2) as ActiveTab}
              onSelectTab={(t) => irPara(`h-${t}`)}
              onSignOut={() => sair()}
            />
          </Suspense>
        ) : (
          <main className="mx-auto w-full max-w-[1400px] flex-1 px-4 pb-28 pt-6 sm:px-6 lg:pt-8">
            {atual === 'processos' ? (
              <PainelCtx.Provider value={ctx}>
                <Processos irPara={irPara} aoPerderAcesso={(m) => void sair(m)} />
                {ctx && caso && <FichaCaso id={caso} onFechar={() => setCaso(null)} />}
              </PainelCtx.Provider>
            ) : !ctx ? (
              erro ? (
                <Alerta tom="perigo"><div className="flex flex-wrap items-center justify-between gap-3"><span>{erro}</span><Botao onClick={recarregar}>Tentar de novo</Botao></div></Alerta>
              ) : (
                <p role="status" className="text-sm text-ink/65">Carregando suas tarefas...</p>
              )
            ) : (
              <PainelCtx.Provider value={ctx}>
                {atual === 'tarefas' && <MinhasTarefas irPara={irPara} />}
                {atual === 'publicacoes' && <Publicacoes />}
                {atual === 'geral' && <VisaoGeral />}
                {atual === 'pastas' && <Pastas />}
                {atual === 'indicadores' && <Indicadores />}
                {atual === 'historico' && <Historico />}
                {atual === 'equipe' && <Equipe />}
                {caso && <FichaCaso id={caso} onFechar={() => setCaso(null)} />}
              </PainelCtx.Provider>
            )}
          </main>
        )}
      </div>

      {/* popover fica acima de janelas abertas (camada superior do navegador). */}
      <div role={toast?.erro ? 'alert' : 'status'} aria-live="polite">
        {toast && <Aviso toast={toast} fechar={() => setToast(null)} desfazer={(id) => agir(`/casos/${encodeURIComponent(id)}/desfazer`, {}, { ok: 'Ação desfeita.' })} />}
      </div>
    </div>
  );
}

function Aviso({ toast, fechar, desfazer }: { toast: Toast; fechar: () => void; desfazer: (id: string) => Promise<boolean> }) {
  const ref = useRef<HTMLDivElement>(null);
  useEffect(() => {
    // Reabre para subir acima de uma janela aberta depois.
    ref.current?.hidePopover?.();
    ref.current?.showPopover?.();
  }, [toast]);
  return (
    <div
      ref={ref}
      popover="manual"
      className={`inset-auto bottom-5 left-1/2 m-0 w-[min(560px,calc(100vw-1.5rem))] -translate-x-1/2 rounded-2xl border bg-card px-4 py-3 text-ink shadow-2xl ${toast.erro ? 'border-red-700' : 'border-gold'}`}
    >
      <div className="flex items-center gap-3 text-sm">
        <p className={`flex-1 ${toast.erro ? 'text-red-800' : ''}`}>{toast.texto}</p>
        {toast.desfazer && <Botao onClick={() => desfazer(toast.desfazer!)}>Desfazer</Botao>}
        <button type="button" onClick={fechar} aria-label="Fechar aviso" className="inline-flex h-11 w-11 shrink-0 items-center justify-center rounded-xl hover:bg-sunken"><X className="h-4 w-4" /></button>
      </div>
    </div>
  );
}
