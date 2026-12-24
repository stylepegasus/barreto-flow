/** Chamadas do painel ao servidor, com renovação do login e erros em português. */
import { useCallback, useEffect, useRef, useState } from 'react';
import type { RespostaPainel } from '../flow/contrato';
import type { RespostaProcessos } from '../flow/processos';
import { getFirebaseIdToken } from './googleAuth';

export class ErroApi extends Error {
  status: number;
  codigo?: string;
  constructor(status: number, mensagem: string, codigo?: string) {
    super(mensagem);
    this.status = status;
    this.codigo = codigo;
  }
}

async function chamar(caminho: string, init: RequestInit, base = '/api/flow'): Promise<Response> {
  const ir = async (renovar: boolean) => {
    const token = await getFirebaseIdToken(renovar);
    if (!token) throw new ErroApi(401, 'Sua sessão terminou. Entre de novo.');
    return fetch(`${base}${caminho}`, {
      ...init,
      cache: 'no-store',
      signal: AbortSignal.timeout(75_000),
      headers: { ...init.headers, Authorization: `Bearer ${token}` },
    });
  };
  try {
    const r = await ir(false);
    return r.status === 401 ? await ir(true) : r;
  } catch (e) {
    if (e instanceof ErroApi) throw e;
    if (e instanceof DOMException && e.name === 'TimeoutError') {
      throw new ErroApi(0, 'O servidor demorou demais. Recarregue e confira se a ação foi feita antes de repetir.');
    }
    throw new ErroApi(0, 'Sem conexão com o servidor. Verifique a internet.');
  }
}

async function erroDe(r: Response): Promise<ErroApi> {
  const c = (await r.json().catch(() => ({}))) as { error?: string; codigo?: string };
  return new ErroApi(r.status, c.error || 'O servidor não respondeu como esperado. Tente de novo.', c.codigo);
}

export async function api<T = unknown>(caminho: string, corpo?: unknown, metodo?: 'POST' | 'PUT'): Promise<T> {
  const r = await chamar(caminho, {
    method: metodo ?? (corpo === undefined ? 'GET' : 'POST'),
    ...(corpo === undefined ? {} : { body: JSON.stringify(corpo), headers: { 'Content-Type': 'application/json' } }),
  });
  if (!r.ok) throw await erroDe(r);
  return (await r.json()) as T;
}

/** Processos do escritório: não passam pelo painel de tarefas. */
export async function lerProcessos(atualizar = false): Promise<RespostaProcessos> {
  const r = await chamar(`/processos${atualizar ? '?atualizar=1' : ''}`, {}, '/api');
  if (!r.ok) throw await erroDe(r);
  return (await r.json()) as RespostaProcessos;
}

const INTERVALO_MS = 30_000;

/** Mantém a tela em dia: a cada 30 s, ao voltar para a aba e ao recuperar a internet. */
export function usePainel(ligado: boolean, aoPerderAcesso: (mensagem: string) => void) {
  const [dados, setDados] = useState<RespostaPainel | null>(null);
  const [erro, setErro] = useState<string | null>(null);
  const etag = useRef<string | null>(null);
  const pedido = useRef(0);
  const perder = useRef(aoPerderAcesso);
  perder.current = aoPerderAcesso;

  const recarregar = useCallback(async () => {
    const n = ++pedido.current;
    try {
      const r = await chamar('/painel', { headers: etag.current ? { 'If-None-Match': etag.current } : {} });
      if (n !== pedido.current) return;
      if (r.status === 304) {
        setErro(null);
        return;
      }
      if (!r.ok) throw await erroDe(r);
      const novo = (await r.json()) as RespostaPainel;
      if (n !== pedido.current) return;
      etag.current = r.headers.get('ETag');
      setDados(novo);
      setErro(null);
    } catch (e) {
      if (n !== pedido.current) return;
      if (e instanceof ErroApi && (e.status === 401 || e.status === 403)) perder.current(e.message);
      else setErro(e instanceof Error ? e.message : 'Não foi possível atualizar.');
    }
  }, []);

  useEffect(() => {
    if (!ligado) {
      setDados(null);
      setErro(null);
      etag.current = null;
      pedido.current += 1;
      return;
    }
    void recarregar();
    const seVisivel = () => {
      if (document.visibilityState === 'visible') void recarregar();
    };
    const t = setInterval(seVisivel, INTERVALO_MS);
    document.addEventListener('visibilitychange', seVisivel);
    window.addEventListener('online', seVisivel);
    return () => {
      clearInterval(t);
      document.removeEventListener('visibilitychange', seVisivel);
      window.removeEventListener('online', seVisivel);
    };
  }, [ligado, recarregar]);

  return { dados, erro, recarregar };
}
