import { useMemo, useState } from 'react';
import { CalendarDays } from 'lucide-react';
import {
  agruparAuditoriaAgenda,
  descreverNomeDivergente,
  type AuditoriaAgenda,
} from '../utils/agendaCobrancas';
import { formatDateBR } from '../utils/honorariosLogic';

const LIMITE_INICIAL = 10;

interface AgendaAuditPanelProps {
  auditoria: AuditoriaAgenda;
  todayISO: string;
}

export function Grupo({
  id,
  titulo,
  explicacao,
  itens,
  vazio,
}: {
  id: string;
  titulo: string;
  explicacao: string;
  itens: string[];
  vazio: string;
}) {
  const [mostrarTudo, setMostrarTudo] = useState(false);
  const visiveis = mostrarTudo ? itens : itens.slice(0, LIMITE_INICIAL);
  return (
    <section data-testid={`agenda-audit-${id}`}>
      <h4 className="text-[11px] font-semibold text-ink tabular-nums">
        {titulo} ({itens.length})
      </h4>
      <p className="text-[11px] text-ink/70">
        {itens.length > 0 ? explicacao : vazio}
      </p>
      {itens.length > 0 && (
        <ul className="mt-1.5 max-h-56 overflow-y-auto divide-y divide-ink/10 rounded-lg border border-ink/10 bg-sunken/60">
          {visiveis.map((texto, idx) => (
            <li
              key={`${idx}-${texto}`}
              className="px-3 py-2 text-[11px] text-ink break-words"
            >
              {texto}
            </li>
          ))}
        </ul>
      )}
      {itens.length > LIMITE_INICIAL && (
        <button
          type="button"
          onClick={() => setMostrarTudo((v) => !v)}
          className="mt-1.5 text-[11px] font-semibold text-gold-ink hover:underline"
        >
          {mostrarTudo ? 'Mostrar menos' : `Mostrar todos (${itens.length})`}
        </button>
      )}
    </section>
  );
}

/** Conciliação Planilha → Controle → Drive → Calendar, com cada tipo de achado separado. */
export function AgendaAuditPanel({ auditoria, todayISO }: AgendaAuditPanelProps) {
  const grupos = useMemo(
    () => agruparAuditoriaAgenda(auditoria, todayISO),
    [auditoria, todayISO]
  );
  const t = auditoria.totais;
  const semBase = grupos.naoConferida
    ? 'Sem conclusão: a agenda não foi conferida.'
    : undefined;

  return (
    <div data-testid="agenda-audit-panel" className="space-y-3">
      <p className="flex items-center gap-1.5 text-[11px] font-semibold text-ink">
        <CalendarDays className="h-3.5 w-3.5 shrink-0 text-gold-ink" />
        Agenda de cobranças: Planilha → Controle → Drive → Calendar
      </p>
      {grupos.naoConferida && (
        <div
          role="alert"
          data-testid="agenda-audit-nao-conferida"
          className="rounded-lg border border-red-700/25 bg-red-50 px-3 py-2 text-[11px] text-red-900"
        >
          <p className="font-semibold">Agenda NÃO conferida</p>
          <p>{grupos.naoConferida}</p>
          {auditoria.diagnostico && t.eventosLidos > 0 && (
            <p>
              Os eventos abaixo são só diagnóstico e não conferem parcela
              nenhuma.
            </p>
          )}
        </div>
      )}
      <p className="text-[11px] text-ink/75 tabular-nums">
        {t.eventosLidos} evento(s) lido(s)
        {t.eventosAgrupados > 0
          ? `, sendo ${t.eventosAgrupados} com a lista do dia (${t.cobrancasAgrupadas} cobranças, conferidas uma a uma)`
          : ''}
        : {t.conciliados} conciliado(s),{' '}
        {t.conciliadosComDivergencia} com divergência, {t.semCorrespondencia} sem
        casamento, {t.indefinidos} a conferir e {t.outrosCompromissos} de outro
        assunto. Parcelas pendentes: {t.parcelasComEvento} com evento,{' '}
        {t.parcelasSemEvento} sem evento
        {t.parcelasForaDoPeriodo > 0
          ? `, ${t.parcelasForaDoPeriodo} fora do período lido`
          : ''}
        {t.parcelasNaoVerificadas > 0
          ? `, ${t.parcelasNaoVerificadas} não conferida(s)`
          : ''}
        .
      </p>
      <Grupo
        id="parcelas-sem-evento"
        titulo="Parcelas pendentes sem evento"
        explicacao="Estão em aberto na planilha e não têm cobrança na agenda."
        vazio={semBase ?? 'Nenhuma dentro do período lido.'}
        itens={grupos.parcelasSemEvento.map(
          (p) =>
            `${p.clienteNome}, parcela ${p.numero}/${p.total}, vencimento ${formatDateBR(p.vencimento)}.`
        )}
      />
      <Grupo
        id="eventos-sem-casamento"
        titulo="Eventos sem casamento"
        explicacao="Estão na agenda e não correspondem a nenhuma parcela da planilha."
        vazio={semBase ?? 'Nenhum.'}
        itens={grupos.eventosSemCasamento.map((a) =>
          a.severidade === 'info' ? `Informativo: ${a.mensagem}` : a.mensagem
        )}
      />
      <Grupo
        id="nomes-divergentes"
        titulo="Nomes divergentes"
        explicacao="Acento, sufixo ou grafia diferente entre Planilha, Drive e Calendar. A planilha prevalece."
        vazio={
          semBase
            ? 'Nenhum entre Planilha e Drive; Calendar sem conclusão.'
            : 'Nenhum.'
        }
        itens={grupos.nomesDivergentes.map(descreverNomeDivergente)}
      />
      <Grupo
        id="dados-divergentes"
        titulo="Data, valor ou pagamento divergente"
        explicacao="O evento foi casado com a parcela, mas os dados não batem."
        vazio={semBase ?? 'Nenhum.'}
        itens={grupos.dadosDivergentes.map((a) => a.mensagem)}
      />
    </div>
  );
}
