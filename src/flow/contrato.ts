/** Formato da resposta de GET /api/flow/painel, comum ao servidor e à tela. */
import type { Aviso, Caso, Configuracao, Permissao, Publicacao, Tarefa, Usuario } from './dominio.ts';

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
  drive: { ligado: boolean; raizId: string | null };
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
