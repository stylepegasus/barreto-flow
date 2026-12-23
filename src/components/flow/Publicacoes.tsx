import React, { useState } from 'react';
import { ExternalLink, Plus, RefreshCw } from 'lucide-react';
import { NOME_TIPO_PUBLICACAO, TIPOS_PUBLICACAO, etapa, type Publicacao, type TipoPublicacao } from '../../flow/dominio';
import { Alerta, Botao, Campo, Cartao, Etiqueta, Janela, LinkBotao, Marcar, Titulo, Vazio, dataBR, horaBR, plural, usarPainel } from './ui';

const SITUACAO: Record<string, string> = {
  sem_cadastro: 'Processo sem cadastro',
  sem_teor: 'Teor indisponível',
  nao_classificada: 'Classificar à mão',
};
const textoPuro = (s: string) => s.replace(/<br\s*\/?>/gi, '\n').replace(/<[^>]+>/g, ' ').replace(/&nbsp;/g, ' ').replace(/[ \t]+/g, ' ').trim();

export function Publicacoes() {
  const { p, pode, agir } = usarPainel();
  const [nova, setNova] = useState(false);
  const fila = [...p.publicacoes].sort((a, b) => a.dataDisponibilizacao.localeCompare(b.dataDisponibilizacao));
  const separadas = fila.filter((x) => x.situacao !== 'nova');
  const prontas = fila.filter((x) => x.situacao === 'nova');
  return (
    <>
      <Titulo
        sub={pode('distribuir') ? 'Nada vira tarefa sem a sua confirmação. O painel não calcula prazo legal.' : 'Só o Gilmar distribui. Aqui você acompanha a fila.'}
        acao={pode('distribuir') && (
          <div className="flex flex-wrap gap-2">
            {p.busca?.ligada && <Botao onClick={() => agir('/publicacoes/buscar', {}, { ok: 'Busca concluída.' })}><RefreshCw className="h-4 w-4" /> Buscar agora</Botao>}
            <Botao variante="ouro" onClick={() => setNova(true)}><Plus className="h-4 w-4" /> Registrar</Botao>
          </div>
        )}
      >
        Publicações
      </Titulo>
      {nova && <Registrar onFechar={() => setNova(false)} />}

      <div className="mb-5 space-y-3">
        {!p.busca?.ligada ? (
          <Alerta>A busca automática no DJEN está desligada. Registre as publicações à mão e mantenha o Recorte Digital.</Alerta>
        ) : p.busca.erro ? (
          <Alerta tom="perigo">A última busca falhou: {p.busca.erro} {p.busca.ultimaOk ? `Última que funcionou: ${horaBR(p.busca.ultimaOk)}.` : 'Nenhuma busca funcionou até agora.'} Confira o Recorte Digital.</Alerta>
        ) : (
          <p className="text-sm text-ink/70">{p.busca.ultimaOk ? `Última busca com sucesso: ${horaBR(p.busca.ultimaOk)}.` : 'Ainda não houve busca.'}</p>
        )}
      </div>

      {fila.length === 0 && <Vazio>Nenhuma publicação esperando conferência.</Vazio>}
      {prontas.length > 0 && <div className="space-y-5">{prontas.map((x) => <CartaoPublicacao key={x.id} pub={x} />)}</div>}
      {separadas.length > 0 && (
        <>
          <h2 className="mb-4 mt-8 text-lg font-bold">Fila separada ({separadas.length})</h2>
          <div className="space-y-5">{separadas.map((x) => <CartaoPublicacao key={x.id} pub={x} />)}</div>
        </>
      )}
    </>
  );
}

function CartaoPublicacao({ pub }: { pub: Publicacao }) {
  const { p, pode, agir, nome } = usarPainel();
  const [tipos, setTipos] = useState<TipoPublicacao[]>(pub.tiposSugeridos);
  const [prazo, setPrazo] = useState('');
  const [quem, setQuem] = useState('');
  const [providencia, setProvidencia] = useState('');
  const [casoId, setCasoId] = useState('');
  const caso = p.casos.find((c) => c.id === pub.casoId);
  const url = `/publicacoes/${pub.id}`;
  const destino: Record<TipoPublicacao, string> = {
    emenda: nome(p.config.responsaveis.emenda),
    decisao: nome(p.config.recebeDecisao),
    audiencia: nome(p.config.recebeAudiencia),
    outro: quem ? nome(quem) : 'você escolhe',
  };
  const semEmenda = tipos.includes('emenda') && caso && caso.etapa !== 'ativo' && caso.etapa !== 'emenda';
  const candidatos = p.casos.filter((c) => !c.numeroProcesso || c.numeroProcesso === pub.numeroProcesso).sort((a, b) => a.cliente.localeCompare(b.cliente));

  return (
    <Cartao>
      <div className="flex flex-wrap items-center gap-2">
        {SITUACAO[pub.situacao] && <Etiqueta tom="alerta">{SITUACAO[pub.situacao]}</Etiqueta>}
        <Etiqueta>{pub.tribunal || 'Tribunal não informado'}</Etiqueta>
        <span className="text-xs text-ink/65">Disponibilizada em {dataBR(pub.dataDisponibilizacao)}</span>
      </div>
      <h2 className="mt-3 text-lg font-bold">{pub.cliente ?? 'Sem caso vinculado'}</h2>
      <p className="text-sm tabular-nums text-ink/75">{pub.numeroProcesso}{pub.orgao ? ` · ${pub.orgao}` : ''}</p>
      {pub.trecho && (
        <div className="mt-4 rounded-xl border-l-2 border-gold bg-sunken px-4 py-3 text-sm">
          <p className="text-xs font-medium text-gold-ink">Sugestão do Claude: {pub.tiposSugeridos.map((t) => NOME_TIPO_PUBLICACAO[t]).join(' e ')}</p>
          <p className="mt-1">“{pub.trecho}”</p>
          {pub.motivo && <p className="mt-1 text-ink/70">{pub.motivo}</p>}
        </div>
      )}
      <details className="mt-4 text-sm" open={!pub.trecho}>
        <summary className="min-h-11 cursor-pointer py-2.5 font-medium">Teor completo</summary>
        <p className="max-h-80 overflow-y-auto whitespace-pre-line rounded-xl bg-sunken p-4 leading-relaxed">{textoPuro(pub.teor) || 'O tribunal não disponibilizou o teor.'}</p>
      </details>
      {pub.link && <div className="mt-3"><LinkBotao href={pub.link}><ExternalLink className="h-4 w-4" /> Ver no tribunal</LinkBotao></div>}

      {pode('distribuir') && (pub.casoId ? (
        <div className="mt-5 border-t border-ink/10 pt-4">
          <fieldset>
            <legend className="text-sm font-medium">O que esta publicação pede?</legend>
            <div className="mt-1 grid sm:grid-cols-2">
              {TIPOS_PUBLICACAO.map((t) => (
                <Marcar key={t} marcado={tipos.includes(t)} onChange={(v) => setTipos((a) => (v ? [...a, t] : a.filter((x) => x !== t)))}>
                  {NOME_TIPO_PUBLICACAO[t]} <span className="text-ink/60">({destino[t]})</span>
                </Marcar>
              ))}
            </div>
          </fieldset>
          {semEmenda && caso && <div className="mt-3"><Alerta>Só processo ativo vai para emenda. Este caso está em {etapa(caso.etapa).nome}.</Alerta></div>}
          <div className="mt-3 grid gap-4 sm:grid-cols-2">
            {tipos.includes('emenda') && (
              <Campo rotulo="Prazo legal da emenda (obrigatório)" ajuda={`Vale o que vencer primeiro: esta data ou ${plural(p.config.prazos.emenda, 'dia útil', 'dias úteis')}.`}>
                <input type="date" className="campo" value={prazo} onChange={(e) => setPrazo(e.target.value)} />
              </Campo>
            )}
            {tipos.includes('outro') && (
              <Campo rotulo="Quem resolve">
                <select className="campo" value={quem} onChange={(e) => setQuem(e.target.value)}>
                  <option value="">Escolha</option>
                  {p.equipe.filter((u) => u.ativo).map((u) => <option key={u.id} value={u.id}>{u.nome}</option>)}
                </select>
              </Campo>
            )}
            <div className="sm:col-span-2">
              <Campo rotulo="O que foi determinado" ajuda="Em branco, a tarefa leva o começo do teor.">
                <textarea className="campo" rows={2} maxLength={600} value={providencia} onChange={(e) => setProvidencia(e.target.value)} />
              </Campo>
            </div>
          </div>
          <Botao variante="ouro" className="mt-4" disabled={!tipos.length || (tipos.includes('emenda') && (!prazo || Boolean(semEmenda))) || (tipos.includes('outro') && !quem)}
            onClick={() => agir(`${url}/distribuir`, { tipos, prazoLegal: prazo || null, outroResponsavelId: quem, providencia })}>
            Confirmar e distribuir
          </Botao>
        </div>
      ) : (
        <div className="mt-5 flex flex-col gap-3 border-t border-ink/10 pt-4 sm:flex-row sm:items-end">
          <div className="flex-1">
            <Campo rotulo="Vincular a um caso">
              <select className="campo" value={casoId} onChange={(e) => setCasoId(e.target.value)}>
                <option value="">Escolha o cliente</option>
                {candidatos.map((c) => <option key={c.id} value={c.id}>{c.cliente} ({etapa(c.etapa).nome})</option>)}
              </select>
            </Campo>
          </div>
          <Botao variante="ouro" disabled={!casoId} onClick={() => agir(`${url}/vincular`, { casoId }, { ok: 'Publicação vinculada. Agora classifique.' })}>Vincular</Botao>
        </div>
      ))}
    </Cartao>
  );
}

function Registrar({ onFechar }: { onFechar: () => void }) {
  const { p, agir } = usarPainel();
  const [f, setF] = useState({ numeroProcesso: '', tribunal: 'TJDFT', dataDisponibilizacao: p.hoje, teor: '' });
  return (
    <Janela titulo="Registrar publicação" onFechar={onFechar}>
      <div className="grid gap-4 sm:grid-cols-2">
        <div className="sm:col-span-2"><Campo rotulo="Número do processo"><input className="campo" placeholder="0000000-00.0000.0.00.0000" value={f.numeroProcesso} onChange={(e) => setF({ ...f, numeroProcesso: e.target.value })} /></Campo></div>
        <Campo rotulo="Tribunal"><input className="campo" value={f.tribunal} onChange={(e) => setF({ ...f, tribunal: e.target.value })} /></Campo>
        <Campo rotulo="Data da disponibilização"><input type="date" className="campo" value={f.dataDisponibilizacao} onChange={(e) => setF({ ...f, dataDisponibilizacao: e.target.value })} /></Campo>
        <div className="sm:col-span-2"><Campo rotulo="Teor"><textarea className="campo" rows={6} value={f.teor} onChange={(e) => setF({ ...f, teor: e.target.value })} /></Campo></div>
      </div>
      <Botao variante="ouro" className="mt-4" onClick={async () => {
        if (await agir('/publicacoes', f, { ok: 'Publicação na fila.' })) onFechar();
      }}>Colocar na fila</Botao>
    </Janela>
  );
}
