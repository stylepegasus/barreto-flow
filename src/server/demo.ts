/** Dados fictícios de `npm run demo` e do ambiente de teste (ambiente.ts). Nunca é carregado em produção. */
import { CONFIG_PADRAO, EQUIPE_INICIAL, hojeSP, somarDiasUteis, type Caso, type EtapaId, type Usuario } from '../flow/dominio.ts';
import { mapearProcessos } from '../flow/processos.ts';
import { ArmazemMemoria, type Colecao } from './armazem.ts';
import { contratosDoZapSign, type LeitorDeContratos } from './contratos.ts';
import { Fluxo } from './fluxo.ts';
import type { LeitorDeProcessos } from './processos.ts';

export function cnj(seq: number): string {
  const s = String(seq).padStart(7, '0');
  const dv = String(98n - (BigInt(`${s}2026807000100`) % 97n)).padStart(2, '0');
  return `${s}-${dv}.2026.8.07.0001`;
}

const ITENS = [
  'contrato_assinado', 'procuracao', 'hipossuficiencia', 'residencia', 'minuta_salva', 'titulo', 'debito',
  'qualificacao', 'provisorios', 'calculo_rito', 'numerados', 'conferencia',
];

export async function popularDemo(fluxo: Fluxo): Promise<void> {
  const pastas = fluxo.pastas;
  if (pastas) await pastas.prepararEstrutura(CONFIG_PADRAO.pastas, true);
  await fluxo.semearEquipe(Object.fromEntries(EQUIPE_INICIAL.map((u) => [u.id, `${u.id}@demo.local`])));
  await popularCasos(fluxo);
}

const CARGA = 'carga-teste';
const COPIAR: Colecao[] = ['casos', 'tarefas', 'publicacoes', 'documentosPendentes', 'historico', 'avisos', 'configuracoes'];

/**
 * Primeira carga do ambiente de teste. Monta tudo em memória e grava numa única
 * transação: ou entra inteira, ou não entra e a próxima chamada tenta de novo.
 */
export async function carregarTeste(fluxo: Fluxo): Promise<void> {
  if (await fluxo.db.ler('configuracoes', CARGA)) return;
  const ensaio = new ArmazemMemoria();
  const equipe = await fluxo.db.listar<Usuario>('usuarios');
  await ensaio.transacao(async (tx) => equipe.forEach((u) => tx.gravar('usuarios', u)));
  await popularCasos(new Fluxo({ db: ensaio, pastas: null }));
  const docs = await Promise.all(COPIAR.map(async (col) => ({ col, itens: await ensaio.listar(col) })));
  await fluxo.db.transacao(async (tx) => {
    if (await tx.ler('configuracoes', CARGA)) return;
    for (const { col, itens } of docs) for (const d of itens) tx.gravar(col, d);
    tx.gravar('configuracoes', { id: CARGA });
  });
}

/** Casos em todas as etapas e três publicações. A equipe já precisa estar cadastrada. */
async function popularCasos(fluxo: Fluxo): Promise<void> {
  const equipe = new Map((await fluxo.usuarios()).map((u) => [u.id, u]));
  const quem = (id: string) => equipe.get(id)!;
  let n = 0;

  const criar = async (cliente: string, ate: EtapaId, op: { urgente?: boolean; execucao?: boolean; diasAtras?: number } = {}) => {
    n += 1;
    let c: Caso = await fluxo.criarCaso(quem('luis'), {
      chave: `demo-caso-${n}`,
      cliente,
      telefone: n % 4 ? `(61) 90000-00${String(n).padStart(2, '0')}` : '',
      assunto: op.execucao ? 'Execução de alimentos' : n % 3 ? 'Alimentos' : 'Guarda e alimentos',
      urgente: op.urgente,
    });
    while (c.etapa !== ate) {
      c = (
        await fluxo.concluir(c.id, quem(c.responsavelId!), {
          versao: c.versao,
          itens: ITENS,
          tipo: op.execucao ? 'execucao' : 'acao_nova',
          rito: op.urgente ? 'prisao' : 'penhora',
          numeroProcesso: cnj(700_000 + n),
        })
      ).caso;
    }
    if (op.diasAtras) {
      await fluxo.db.transacao(async (tx) => {
        const atual = (await tx.ler<Caso>('casos', c.id))!;
        const volta = (iso: string | null) => (iso ? somarDiasUteis(iso, -op.diasAtras!, CONFIG_PADRAO.feriados) : null);
        tx.gravar('casos', { ...atual, entrouNaEtapaEm: volta(atual.entrouNaEtapaEm)!, prazoEm: volta(atual.prazoEm) });
      });
    }
    return c;
  };

  await criar('Amanda Exemplo', 'contrato', { urgente: true });
  await criar('Beatriz Exemplo', 'contrato', { diasAtras: 1 });
  await criar('Camila Exemplo', 'minuta', { diasAtras: 5 });
  await criar('Daniela Exemplo', 'minuta');
  await criar('Eduarda Exemplo', 'minuta', { diasAtras: 2 });
  await criar('Fernanda Exemplo', 'execucao', { execucao: true, diasAtras: 1 });
  const devolvido = await criar('Gabriela Exemplo', 'correcao');
  await criar('Helena Exemplo', 'correcao', { diasAtras: 2 });
  await criar('Isabela Exemplo', 'protocolo');
  await criar('Juliana Exemplo', 'protocolo', { urgente: true, execucao: true });
  const a1 = await criar('Karina Exemplo', 'ativo');
  const a2 = await criar('Larissa Exemplo', 'ativo');
  await criar('Mariana Exemplo', 'ativo');
  const falta = await criar('Natália Exemplo', 'minuta');

  await fluxo.devolver(devolvido.id, quem('paulo_filho'), {
    versao: devolvido.versao,
    para: 'minuta',
    motivo: 'Falta a qualificação completa do requerido.',
  });
  await fluxo.faltamDocumentos(falta.id, quem('carlos'), { versao: falta.versao, descricao: 'comprovante de residência' });

  const hoje = fluxo.hoje();
  const pub = (numero: string, teor: string, id: string) =>
    fluxo.receberPublicacao({ numeroProcesso: numero, tribunal: 'TJDFT', orgao: 'Vara de Família (fictícia)', dataDisponibilizacao: hoje, teor, fonte: 'demo', idFonte: id });
  const p1 = await pub(a1.numeroProcesso!, 'Emende a parte autora a petição inicial, no prazo legal, para juntar comprovante de residência atualizado. Texto fictício.', '1');
  if (p1) await fluxo.sugerir(p1.id, { tipos: ['emenda'], trecho: 'Emende a parte autora a petição inicial', motivo: 'O juízo manda completar a inicial.' });
  const p2 = await pub(a2.numeroProcesso!, 'Fixo os alimentos provisórios e designo audiência de conciliação. Texto fictício.', '2');
  if (p2) await fluxo.sugerir(p2.id, { tipos: ['decisao', 'audiencia'], trecho: 'Fixo os alimentos provisórios e designo audiência', motivo: 'Fixa alimentos e marca audiência.' });
  await pub(cnj(999_001), 'Intimem-se as partes para ciência. Texto fictício.', '3');
}

/** Contratos assinados fictícios, no mesmo formato que o ZapSign entrega. */
export function leitorDeContratosDemo(agora: () => Date = () => new Date()): LeitorDeContratos {
  return async () => {
    const dia = (n: number) => `${hojeSP(new Date(agora().getTime() - n * 86_400_000))}T15:00:00Z`;
    const doc = (n: number, cliente: string, dias: number) => ({
      token: `demo-contrato-${n}`,
      name: `Contrato, Procuração e Declarações - ${cliente}`,
      status: 'signed' as const,
      createdAt: dia(dias),
      signedAt: dia(dias),
      signers: [{ name: cliente, phone: `+55 6190000010${n}` }],
    });
    return {
      configurado: true,
      contratos: contratosDoZapSign([doc(1, 'Olívia Exemplo', 2), doc(2, 'Patrícia Exemplo', 1), doc(3, 'Mariana Exemplo', 1)]),
    };
  };
}

/** Processos fictícios no mesmo formato da planilha do escritório. */
export function leitorDeProcessosDemo(): LeitorDeProcessos {
  const cabecalho = [
    'Nº', 'Processo', 'Cliente', 'UF', 'Classe', 'Órgão julgador / Serventia', 'Ajuizamento', 'Polo ativo', 'Polo passivo',
    'Valor da causa (R$)', 'Atuação', 'Situação', 'Última movimentação', 'Observação', 'Extinção sem resolução do mérito',
    'Reprotocolar?', 'Forma de entrada', 'Data da habilitação', 'Origem do cliente',
  ];
  const NOMES = ['Amanda', 'Beatriz', 'Camila', 'Daniela', 'Eduarda', 'Fernanda', 'Gabriela', 'Helena', 'Isabela', 'Juliana', 'Karina', 'Larissa', 'Mariana', 'Natália', 'Olívia', 'Patrícia'];
  const CLASSES = ['Alimentos (Lei 5.478/68)', 'Alimentos (Lei 5.478/68)', 'Cumprimento de sentença de alimentos', 'Guarda', 'Alimentos (Lei 5.478/68)', 'Divórcio'];
  const linha = (n: number, uf: string, orgao: string, op: { cliente?: string; situacao?: string; reprotocolar?: string; extincao?: string; passivo?: boolean; habilitacao?: string; obs?: string } = {}) => {
    const nome = op.cliente ?? `${NOMES[(n - 1) % NOMES.length]} ${n <= 14 ? 'Exemplo' : 'Modelo'}`;
    const dia = `2026-${String(8 + (n % 5)).padStart(2, '0')}-${String(1 + ((n * 7) % 27)).padStart(2, '0')}`;
    return [
      n, cnj(700_000 + n), nome, uf, CLASSES[n % CLASSES.length], orgao, dia,
      op.passivo ? 'Autor Fictício' : `Criança Fictícia ${n}`, op.passivo ? nome : 'Requerido Fictício',
      n % 3 ? 4_800 + n * 120 : '', op.passivo ? 'Polo passivo' : 'Polo ativo', op.situacao ?? 'Em andamento',
      `${dia.split('-').reverse().join('/')}: conclusos para decisão (fictício)`, op.obs ?? '', op.extincao ?? '',
      op.reprotocolar ?? '', op.habilitacao ? 'Habilitação' : 'Ajuizamento', op.habilitacao ?? '', 'Anúncios (Meta Ads)',
    ];
  };
  const sequencia = (de: number, ate: number, uf: string, orgao: string) =>
    Array.from({ length: ate - de + 1 }, (_, i) => linha(de + i, uf, orgao));
  const abas = [
    {
      nome: 'DF (PJe)',
      linhas: [
        cabecalho,
        ...sequencia(1, 14, 'DF', '1ª Vara de Família (fictícia)'),
        linha(15, 'DF', '2ª Vara de Família (fictícia)', { situacao: 'Extinto sem mérito', reprotocolar: 'Sim', extincao: 'Falta de documento (fictício)' }),
        linha(16, 'DF', '2ª Vara de Família (fictícia)', { situacao: 'Sentenciado', obs: 'Acordo homologado (fictício)' }),
        linha(17, 'DF', '3ª Vara de Família (fictícia)', { passivo: true, habilitacao: '2026-10-02' }),
      ],
    },
    {
      nome: 'GO (Projudi)',
      linhas: [
        cabecalho,
        ...sequencia(18, 25, 'GO', 'Vara de Família (fictícia)'),
        // Segundo processo da Olívia, escrito sem acento de propósito.
        linha(26, 'GO', 'Vara de Família (fictícia)', { cliente: 'Olivia Modelo', situacao: 'Arquivado' }),
        linha(27, 'GO', 'Vara de Família (fictícia)', { situacao: 'Extinto sem mérito', reprotocolar: 'Conferir (desistência)', extincao: 'Desistência (fictícia)' }),
      ],
    },
  ];
  return {
    ler: async () => ({ ...mapearProcessos(abas, () => null), arquivoEm: new Date().toISOString(), lidoEm: new Date().toISOString() }),
  };
}
