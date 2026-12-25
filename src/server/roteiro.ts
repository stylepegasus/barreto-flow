/**
 * Roteiro do teste, por integrante. Fica no servidor e só sai com
 * AMBIENTE_TESTE ligado: o pacote de produção não leva este texto.
 * Os nomes são os dos casos criados por carregarTeste (demo.ts).
 */
import type { AmbienteTeste } from '../flow/contrato.ts';
import { EQUIPE_INICIAL, pode, type Usuario } from '../flow/dominio.ts';
import { cnj } from './demo.ts';

export const NUMERO_ISABELA = cnj(700_901);
export const NUMERO_JULIANA = cnj(700_902);

const PASSOS: Record<string, string[]> = {
  luis: [
    'Em Minhas tarefas, no contrato assinado de Olívia Exemplo, clique em "Abrir caso" e confirme. O contrato sai da fila e o caso entra em Contrato.',
    'Clique em "Novo caso" e abra o de Vitória Exemplo.',
    'No cartão de Vitória Exemplo, marque os quatro itens, escolha "Ação nova" e clique em "Concluir contrato". Deve seguir para Carlos.',
    'No cartão de Beatriz Exemplo, marque "Via urgente". O caso ganha o selo Urgente e o prazo encurta.',
    'Abra Publicações. Você acompanha, mas não distribui.',
  ],
  carlos: [
    'No cartão de Gabriela Exemplo, leia o motivo da devolução. Marque o item e clique em "Concluir minuta". Deve seguir para Paulo Filho.',
    'Conclua também a minuta de Camila Exemplo.',
    'No cartão de Eduarda Exemplo, clique em "Faltam documentos", escreva o que falta e pause. O prazo para e nasce a tarefa de cobrar o cliente.',
    'Na tarefa de documentos de Natália Exemplo, clique em "Documentos recebidos". A minuta volta a andar.',
  ],
  paulo_filho: [
    'No cartão de Helena Exemplo, marque os dois itens e clique em "Aprovar e enviar para protocolo". Deve seguir para Gilmar.',
    'Depois do Carlos: no cartão de Camila Exemplo, clique em "Devolver" e escreva o motivo. Deve voltar para Carlos.',
    'Depois do Paulo: no cartão de Isabela Exemplo, marque os itens, escolha Paulo em "Quem vai assinar" e clique em "Enviar para assinatura".',
  ],
  paulo: [
    'Abra Visão geral e confira com quem está cada caso.',
    'Abra o caso de Isabela Exemplo e clique em "Passar para Paulo Filho".',
    `Depois do Paulo Filho: em Minhas tarefas, Isabela Exemplo volta como "Pronto para assinar". Marque os itens, informe ${NUMERO_ISABELA} e clique em "Registrar protocolo".`,
    'Em Visão geral, abra o processo ativo de Mariana Exemplo e clique em "Abrir execução". Deve nascer um caso com Laura.',
  ],
  gilmar: [
    'Em Publicações, na de Karina Exemplo, informe um prazo legal e clique em "Confirmar e distribuir". Deve ir para Dra. Cleide.',
    'Na de Larissa Exemplo, confirme decisão e audiência. A decisão fica com você; a audiência vai para Laura.',
    'Na fila "Sem cadastro", vincule a publicação a Daniela Exemplo. Depois marque "Outro", escolha quem resolve e distribua.',
    `Em Minhas tarefas, no cartão de Juliana Exemplo, marque os itens, informe ${NUMERO_JULIANA} e clique em "Registrar protocolo".`,
    'Em Equipe e regras, mude o prazo da minuta e clique em "Salvar regras". Confira a mudança no Histórico e volte o prazo.',
  ],
  cleide: [
    'Depois do Gilmar: em Minhas tarefas aparece a emenda de Karina Exemplo, com o prazo legal.',
    'Marque "Emenda protocolada" e clique em "Concluir emenda". O processo volta a ativo.',
  ],
  laura: [
    'No cartão de Fernanda Exemplo, marque os dois itens, escolha o rito e clique em "Concluir peça". Deve seguir para Paulo Filho.',
    'Depois do Gilmar: na audiência de Larissa Exemplo, clique em "Cliente avisado e agenda lançada".',
    'Depois do Paulo: confira se a execução de Mariana Exemplo chegou para você.',
  ],
};

/** Cada um vê o seu; quem vê tudo recebe o de todos, com o próprio na frente. */
export function ambienteTesteDe(u: Usuario): AmbienteTeste {
  const visiveis = EQUIPE_INICIAL.filter((x) => x.id === u.id || pode(u, 'verTudo'));
  return {
    aviso: 'Teste: só dados fictícios',
    orientacao: 'Nunca use nome, CPF ou documento de cliente real aqui. Honorários e pastas do Drive ficam fora do teste.',
    roteiro: visiveis
      .sort((a, b) => Number(b.id === u.id) - Number(a.id === u.id))
      .map((x) => ({ id: x.id, nome: x.nome, passos: PASSOS[x.id] ?? [] })),
  };
}
