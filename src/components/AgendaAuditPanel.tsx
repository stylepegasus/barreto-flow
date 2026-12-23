import { useState } from 'react';
import { CalendarDays } from 'lucide-react';
import {
  avisoLeituraAgenda,
  listarAlertasAgenda,
  type AuditoriaAgenda,
} from '../utils/agendaCobrancas';

const LIMITE_INICIAL = 25;

interface AgendaAuditPanelProps {
  auditoria: AuditoriaAgenda;
  todayISO: string;
}

/** Conciliação Planilha → Drive → Calendar, com todos os eventos contabilizados. */
export function AgendaAuditPanel({ auditoria, todayISO }: AgendaAuditPanelProps) {
  const [mostrarTudo, setMostrarTudo] = useState(false);
  const aviso = avisoLeituraAgenda(auditoria);
  const alertas = listarAlertasAgenda(auditoria, todayISO);
  const visiveis = mostrarTudo ? alertas : alertas.slice(0, LIMITE_INICIAL);
  const t = auditoria.totais;

  return (
    <div data-testid="agenda-audit-panel">
      <p className="mb-1.5 flex items-center gap-1.5 text-[11px] font-semibold text-ink">
        <CalendarDays className="h-3.5 w-3.5 shrink-0 text-gold-ink" />
        Agenda de cobranças: Planilha → Drive → Calendar
      </p>
      {aviso && (
        <p
          role="alert"
          className="mb-2 rounded-lg border border-red-700/25 bg-red-50 px-3 py-2 text-[11px] font-medium text-red-900"
        >
          {aviso}
        </p>
      )}
      <p className="mb-2 text-[11px] text-ink/75 tabular-nums">
        {t.eventosLidos} evento(s) lido(s): {t.conciliados} conciliado(s),{' '}
        {t.conciliadosComDivergencia} com divergência, {t.semCorrespondencia} sem
        correspondência, {t.indefinidos} a conferir e {t.outrosCompromissos} de
        outro assunto. Parcelas pendentes: {t.parcelasComEvento} com evento,{' '}
        {t.parcelasSemEvento} sem evento
        {t.parcelasForaDoPeriodo > 0
          ? `, ${t.parcelasForaDoPeriodo} fora do período lido`
          : ''}
        {t.parcelasNaoVerificadas > 0
          ? `, ${t.parcelasNaoVerificadas} não conferida(s)`
          : ''}
        .
      </p>
      {alertas.length > 0 && (
        <ul className="max-h-64 overflow-y-auto divide-y divide-ink/10 rounded-lg border border-ink/10 bg-sunken/60">
          {visiveis.map((alerta, idx) => (
            <li
              key={`${alerta.evento.chave}-${alerta.codigo}-${idx}`}
              className="px-3 py-2 text-[11px] text-ink break-words"
            >
              {alerta.mensagem}
            </li>
          ))}
        </ul>
      )}
      {alertas.length > LIMITE_INICIAL && (
        <button
          type="button"
          onClick={() => setMostrarTudo((v) => !v)}
          className="mt-1.5 text-[11px] font-semibold text-gold-ink hover:underline"
        >
          {mostrarTudo ? 'Mostrar menos' : `Mostrar os ${alertas.length} alertas`}
        </button>
      )}
    </div>
  );
}
