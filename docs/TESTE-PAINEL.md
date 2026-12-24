# Teste do painel de tarefas

A equipe experimenta o painel num endereço separado, com casos inventados, antes de ele ser ligado no site do escritório.

| | Teste | Produção |
|---|---|---|
| Serviço | `barreto-flow-teste` | `barreto-flow-git` |
| Banco | `barreto-flow-teste` | `barreto-flow` (criado só ao ligar o painel) |
| Conta | `flow-teste`, só com acesso ao banco de teste | a do serviço |
| Dados | fictícios | planilhas do escritório |
| Painel | ligado | desligado |
| Honorários, Drive, ZapSign, agenda | não existem | como hoje |

**Travas.** O servidor não sobe se `AMBIENTE_TESTE` estiver ligado em serviço ou banco cujo nome não termine em `-teste`, nem se alguém puser ali planilha, pasta, agenda ou chave do escritório (`src/server/ambiente.ts`).

## 1. Criar

No Cloud Shell, com a branch do teste:

```bash
git clone --branch=claude/happy-goodall-ho94mr https://github.com/stylepegasus/barreto-flow.git barreto-flow-teste && cd barreto-flow-teste
```

```bash
bash scripts/ambiente-teste.sh --plano
```

```bash
bash scripts/ambiente-teste.sh
```

O script pergunta o e-mail Google de cada pessoa. Só o do Gilmar é obrigatório; os outros podem entrar depois, em **Equipe e regras**. Para não digitar um a um, defina antes `TEAM_EMAILS` no terminal, nunca em arquivo do repositório:

```bash
export TEAM_EMAILS='gilmar=;paulo=;luis=;carlos=;paulo_filho=;cleide=;laura='
```

**Depois, uma vez, no navegador:** Firebase Console → Authentication → Settings → Authorized domains → Add domain, com o endereço que o script mostra no fim. Sem isso o login é recusado. Só acrescente; não retire os que já estão lá.

Rodar o script de novo atualiza o código e mantém o que a equipe fez. Para só conferir:

```bash
bash scripts/ambiente-teste.sh --conferir
```

## 2. Testar

Cada um entra com a própria conta. No alto da tela aparece **Teste: só dados fictícios**; ao clicar, abre o roteiro da pessoa. Gilmar, Paulo e Luis veem o de todos.

A ordem importa, porque o trabalho passa de um para o outro:

1. Luis
2. Carlos
3. Paulo Filho, passos 1 e 2
4. Paulo, passos 1 e 2
5. Paulo Filho, passo 3
6. Paulo, passos 3 e 4
7. Gilmar
8. Dra. Cleide e Laura

Os passos ficam em `src/server/roteiro.ts` e não vão para o site do escritório.

**O teste não cobre:** pastas do Drive, busca automática de publicações, sugestão do Claude, e-mail diário, cobrança e o aviso de cliente sem resposta, que depende de dias úteis passando.

## 3. Aprovar

- Cada integrante fez os passos sem ajuda.
- Ninguém viu tarefa, publicação ou processo que não era seu.
- Prazos, substitutos e destinos estão como o escritório trabalha. Anote os que o Gilmar mudou em **Equipe e regras**: eles não passam sozinhos para a produção.

Com a aprovação do Gilmar, ligar o painel no site é outro passo, com autorização própria: seção 2 de [PAINEL.md](PAINEL.md).

## 4. Apagar

Apaga serviço, banco e conta de teste, e nada da produção. Pede confirmação:

```bash
bash scripts/ambiente-teste.sh --apagar
```

Depois retire o domínio de teste da lista do Firebase. A imagem construída continua no Artifact Registry e pode ser apagada por lá.
