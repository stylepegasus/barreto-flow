import { useCallback, useEffect, useState } from 'react';
import { api } from '../../services/painelApi';
import type { ContratoNaFila, RespostaContratos } from '../../flow/contrato';
import { etapa } from '../../flow/dominio';
import { NovoCaso } from './Caso';
import { Alerta, Botao, Cartao, Subtitulo, dataBR, plural, usarPainel } from './ui';

/** Assinou no ZapSign e ainda não tem caso: é daqui que a etapa Contrato começa. */
export function ContratosAssinados() {
  const { p, agir, nome, abrirCaso } = usarPainel();
  const titular = p.config.responsaveis.contrato;
  const meu = titular === p.usuario.id;
  const [dados, setDados] = useState<RespostaContratos | null>(null);
  const [erro, setErro] = useState('');
  const [ver, setVer] = useState(meu);
  const [abrindo, setAbrindo] = useState<ContratoNaFila | null>(null);
  const [dispensando, setDispensando] = useState('');

  const carregar = useCallback(async () => {
    setErro('');
    try {
      setDados(await api<RespostaContratos>('/contratos'));
    } catch (e) {
      setDados(null);
      setErro(e instanceof Error ? e.message : 'O ZapSign não respondeu.');
    }
  }, []);
  useEffect(() => void carregar(), [carregar]);

  if (erro) {
    return (
      <div className="mb-5">
        <Alerta>
          <div className="flex flex-wrap items-center justify-between gap-3">
            <span>{erro} Os contratos assinados não foram conferidos.</span>
            <Botao onClick={carregar}>Tentar de novo</Botao>
          </div>
        </Alerta>
      </div>
    );
  }
  if (!dados) return meu ? <p role="status" className="mb-5 text-sm text-ink/65">Lendo os contratos assinados...</p> : null;
  const lista = dados.contratos;
  if (!lista.length) return null;

  return (
    <Cartao className="mb-5">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <Subtitulo
          nota={meu ? 'Do mais antigo ao mais recente.' : `Quem abre é ${nome(titular)}.`}
          dica="Assinados no ZapSign nos últimos 30 dias, de quem ainda não tem caso no painel."
        >
          {plural(lista.length, 'contrato assinado sem caso', 'contratos assinados sem caso')}
        </Subtitulo>
        {!meu && <Botao aria-expanded={ver} onClick={() => setVer(!ver)}>{ver ? 'Recolher' : 'Ver'}</Botao>}
      </div>
      {ver && (
        <ul className="mt-3 divide-y divide-ink/10">
          {lista.map((c) => (
            <li key={c.token} className="flex flex-wrap items-center justify-between gap-x-4 gap-y-2 py-3">
              <div className="min-w-0">
                <p className="font-medium">{c.cliente}</p>
                <p className="text-sm text-ink/65">Assinado em {dataBR(c.assinadoEm)}</p>
                {c.parecido && (
                  <button type="button" className="min-h-11 text-left text-sm text-gold-ink underline underline-offset-2" onClick={() => abrirCaso(c.parecido!.casoId)}>
                    Já há caso de {c.parecido.cliente}, em {etapa(c.parecido.etapa).nome}
                  </button>
                )}
              </div>
              {dispensando === c.token ? (
                <div className="flex flex-wrap items-center gap-2">
                  <span className="text-sm text-ink/70">Sai da fila e fica no histórico.</span>
                  <Botao variante="perigo" onClick={async () => {
                    if (await agir('/contratos/dispensar', { token: c.token }, { ok: `Fora da fila: ${c.cliente}.` })) await carregar();
                    setDispensando('');
                  }}>Confirmar</Botao>
                  <Botao onClick={() => setDispensando('')}>Voltar</Botao>
                </div>
              ) : (
                <div className="flex flex-wrap gap-2">
                  <Botao variante="ouro" onClick={() => setAbrindo(c)}>Abrir caso</Botao>
                  <Botao onClick={() => setDispensando(c.token)}>Não é caso novo</Botao>
                </div>
              )}
            </li>
          ))}
        </ul>
      )}
      {abrindo && <NovoCaso contrato={abrindo} onFechar={() => setAbrindo(null)} onAberto={() => void carregar()} />}
    </Cartao>
  );
}
