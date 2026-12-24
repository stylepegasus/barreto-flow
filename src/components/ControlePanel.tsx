import { ClipboardCheck } from 'lucide-react';
import {
  avisoControle,
  descreverConferencia,
  type AuditoriaControle,
} from '../utils/controleCobrancas';
import { Grupo } from './AgendaAuditPanel';

/** Exceções da planilha de controle: o que não se cobra hoje e por quê. */
export function ControlePanel({ auditoria: a }: { auditoria?: AuditoriaControle }) {
  const aviso = avisoControle(a);
  const lido = a?.leitura.status === 'lida' || a?.leitura.status === 'parcial';
  const grupos: Array<[id: string, titulo: string, explicacao: string, itens: string[]]> = a
    ? [
        ['baixa', 'Aguardando baixa na planilha oficial', 'Pagas no controle. Não cobrar; lançar a baixa.', a.aguardandoBaixa.map((i) => i.texto)],
        ['realinhadas', 'Realinhadas', 'A cobrança segue a nova data. O contrato não mudou.', a.realinhadas.map((i) => i.texto)],
        ['fora', 'Fora da cobrança', 'Protesto, arquivada ou desistência. O saldo continua nos totais.', a.foraDaCobranca.map((i) => i.texto)],
        ['conferencia', 'Conferência da equipe (Carlos e Luis)', 'Não suspende a cobrança.', a.conferencia.map(descreverConferencia)],
        ['alertas', 'Alertas do controle', 'Linhas que precisam de correção ou decisão.', a.alertas.map((x) => x.mensagem)],
      ]
    : [];
  return (
    <section
      aria-label="Controle Paulo e Bambu"
      data-testid="controle-panel"
      className="space-y-3 rounded-xl border border-ink/18 bg-card px-4 py-3 text-xs text-ink"
    >
      {aviso && (
        <p role="alert" className="rounded-lg border border-amber-700/25 bg-amber-50 px-3 py-2 text-amber-900">
          {aviso}
        </p>
      )}
      {lido && (
        <details>
          <summary className="cursor-pointer">
            <ClipboardCheck className="mr-1.5 inline h-4 w-4 text-gold-ink" />
            <strong className="font-semibold">Controle Paulo e Bambu:</strong>{' '}
            {grupos
              .filter(([, , , itens]) => itens.length > 0)
              .map(([, titulo, , itens]) => `${titulo.toLowerCase()}: ${itens.length}`)
              .join(' · ') || 'nenhuma exceção'}
          </summary>
          <div className="mt-3 space-y-3">
            {grupos.map(([id, titulo, explicacao, itens]) => (
              <Grupo key={id} id={`controle-${id}`} titulo={titulo} explicacao={explicacao} itens={itens} vazio="Nada nesta lista." />
            ))}
          </div>
        </details>
      )}
    </section>
  );
}
