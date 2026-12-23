/** Indicadores semanais (seção 7). Mede o fluxo, nunca tempo de tela. */
import { ETAPAS_ATE_PROTOCOLO, hojeSP, type EtapaId, type RegistroHistorico } from './dominio.ts';

export interface SemanaIndicadores {
  inicio: string; // segunda-feira
  concluidos: Partial<Record<EtapaId, number>>;
  tempoMedio: Partial<Record<EtapaId, number>>;
  totalConcluidos: number;
  devolvidos: number;
  percentualDevolvido: number;
}

function segunda(iso: string): string {
  const d = new Date(`${iso}T12:00:00Z`);
  d.setUTCDate(d.getUTCDate() - ((d.getUTCDay() + 6) % 7));
  return d.toISOString().slice(0, 10);
}

const CONCLUI = new Set(['concluir', 'concluir_emenda']);

export function indicadoresSemanais(historico: RegistroHistorico[], hoje: string, semanas = 8): SemanaIndicadores[] {
  const saida: SemanaIndicadores[] = [];
  const d = new Date(`${segunda(hoje)}T12:00:00Z`);
  for (let i = 0; i < semanas; i += 1) {
    const inicio = d.toISOString().slice(0, 10);
    saida.push({ inicio, concluidos: {}, tempoMedio: {}, totalConcluidos: 0, devolvidos: 0, percentualDevolvido: 0 });
    d.setUTCDate(d.getUTCDate() - 7);
  }
  // Ação desfeita não conta: ignora a mudança anterior do mesmo caso.
  const ordenado = [...historico].sort((a, b) => a.criadoEm.localeCompare(b.criadoEm));
  const validos: RegistroHistorico[] = [];
  for (const h of ordenado) {
    if (h.acao === 'desfazer') {
      const i = validos.map((v) => v.casoId).lastIndexOf(h.casoId);
      if (i >= 0) validos.splice(i, 1);
    } else if (h.casoId) validos.push(h);
  }
  const soma = new Map<string, number>();
  for (const h of validos) {
    const s = saida.find((x) => x.inicio === segunda(hojeSP(new Date(h.criadoEm))));
    if (!s || !h.de) continue;
    if (CONCLUI.has(h.acao)) {
      s.concluidos[h.de] = (s.concluidos[h.de] ?? 0) + 1;
      s.totalConcluidos += 1;
      const k = `${s.inicio}|${h.de}`;
      soma.set(k, (soma.get(k) ?? 0) + (h.diasNaEtapa ?? 0));
    } else if (h.acao === 'devolver') s.devolvidos += 1;
  }
  for (const s of saida) {
    for (const [e, n] of Object.entries(s.concluidos) as [EtapaId, number][]) {
      s.tempoMedio[e] = Math.round(((soma.get(`${s.inicio}|${e}`) ?? 0) / n) * 10) / 10;
    }
    const base = ETAPAS_ATE_PROTOCOLO.reduce((n, e) => n + (s.concluidos[e] ?? 0), 0) + s.devolvidos;
    s.percentualDevolvido = base ? Math.round((s.devolvidos / base) * 100) : 0;
  }
  return saida;
}
