/** Formato da resposta de GET /api/flow/painel, comum ao servidor e à tela. */
import type { Aviso, Caso, Configuracao, EtapaId, Permissao, Publicacao, Tarefa, Usuario } from './dominio.ts';

export type TarefaNaTela = Tarefa & {
  telefone: string | null;
  pastaDriveId: string | null;
  assunto: string | null;
  urgente: boolean;
};

export type Pessoa = Omit<Usuario, 'email'> & { email?: string };

/** Vai na sessão só com o ambiente de teste ligado. */
export interface AmbienteTeste {
  aviso: string;
  orientacao: string;
  roteiro: { id: string; nome: string; passos: string[] }[];
}

/** Contrato assinado no ZapSign. Sem CPF, e-mail nem link do documento. */
export interface ContratoAssinado {
  token: string;
  /** Todos os documentos da mesma pessoa, com o próprio `token`. */
  tokens: string[];
  cliente: string;
  telefone: string;
  assinadoEm: string; // YYYY-MM-DD
}
export type ContratoNaFila = ContratoAssinado & {
  /** Caso que já existe com este nome, ou com nome parecido. */
  parecido: { casoId: string; cliente: string; etapa: EtapaId } | null;
};
export interface RespostaContratos {
  configurado: boolean;
  contratos: ContratoNaFila[];
}

export interface RespostaPainel {
  usuario: Usuario;
  permissoes: Permissao[];
  hoje: string;
  diaUtil: boolean;
  versaoApp: string;
  config: Configuracao;
  equipe: Pessoa[];
  casos: Caso[];
  tarefas: TarefaNaTela[];
  publicacoes: Publicacao[];
  avisos: Aviso[];
  apoio: string[];
  /** `ligado`: o painel move as pastas. `leitura`: só lê, e quem conclui a etapa move. */
  drive: { ligado: boolean; leitura: boolean; raizId: string | null };
  verificacao: {
    em: string;
    divergencias: { casoId: string; cliente: string; esperada: string; atual: string | null }[];
    semPasta: number;
  } | null;
  busca: {
    ligada: boolean;
    ultimaOk?: string | null;
    ultimaTentativa?: string | null;
    erro?: string | null;
    novas?: number;
  } | null;
  claude: { configurado: boolean };
}
