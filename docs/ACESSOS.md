# Quem entra e o que cada um pode

O e-mail diz quem é a pessoa. A pessoa tem um papel. O papel, menos o limite da pessoa, diz o que ela pode. Tudo é conferido no servidor, a cada requisição.

```mermaid
flowchart LR
  A[Login Google] --> B{Assinatura válida e<br/>e-mail verificado?}
  B -- não --> X[401 ou 403]
  B -- sim --> C{Painel ligado?}
  C -- não --> D{Está em AUTHORIZED_EMAILS?}
  D -- não --> X
  D -- sim --> E{TEAM_EMAILS diz<br/>quem é?}
  E -- não --> X
  E -- sim --> P[Pessoa]
  C -- sim --> F{Está no cadastro<br/>e liberada?}
  F -- não --> X
  F -- sim --> P
  P --> R[Papel menos o limite da pessoa]
  R --> S{Pode esta rota<br/>e este caso?}
  S -- não --> X
  S -- sim --> OK[Resposta só com o que é dela]
```

## Pessoas

Os e-mails não ficam no repositório. Ficam em `TEAM_EMAILS`, no Cloud Run, e no cadastro do painel.

| Pessoa | Código | Papel | Faz | Substitui em |
|---|---|---|---|---|
| Gilmar | `gilmar` | gestor | Conferência final, protocolo e distribuição de publicações | Emenda |
| Paulo | `paulo` | sócio | Venda, cobrança de honorários e assinatura de protocolo | — |
| Luis | `luis` | visão | Contratos e procurações | — |
| Carlos | `carlos` | equipe | Minutas e cobrança de documentos | Execução |
| Paulo Filho | `paulo_filho` | equipe | Correção | Protocolo, só o preparo |
| Dra. Cleide | `cleide` | equipe | Emendas e o protocolo delas | Correção |
| Laura | `laura` | equipe | Audiências e execuções | Contrato e minuta |

**Limites que nem o gestor passa por cima** (`src/flow/dominio.ts`):

- Honorários: só Gilmar, Paulo e Luis, qualquer que seja o acesso escolhido na tela.
- Registro de protocolo: da equipe atual, só Gilmar e Paulo.
- Tarefa de cobrança de honorários: só vai para quem vê honorários.

## Matriz

| Rota | Gilmar | Paulo | Luis | Carlos, Paulo Filho, Cleide e Laura |
|---|---|---|---|---|
| **Entrada:** `GET /api/processos` | sim | sim | sim | não |
| **Honorários:** `/api/workspace/*`, `/api/zapsign/signed`, `/api/assistant/chat` | sim | sim | sim | não |
| `GET /api/flow/painel` | tudo | tudo, sem publicações | tudo | tarefas próprias, casos com ela e pasta da etapa |
| `GET /api/flow/historico` | geral | geral | geral | o próprio e o do caso que enxerga |
| `/indicadores`, `/encerrados`, `/drive/verificar` | sim | sim | sim | não |
| `/contratos`, `/contratos/dispensar`, `POST /casos`, `/casos/:id/abrir-execucao` | sim | sim | sim | não |
| `/casos/:id/pasta` | sim | só a primeira pasta do caso | só a primeira pasta do caso | não |
| `/casos/:id/editar` | sim | sim | sim | só o caso que está com ela |
| `/casos/:id/concluir`, `/devolver`, `/faltam-documentos`, `/urgencia`, `/preparar` | só se o caso está com ele | idem | idem | idem |
| `/tarefas/:id/concluir` | só a própria | idem | idem | idem |
| `/casos/:id/desfazer` | só quem fez a última ação | idem | idem | idem |
| `/casos/:id/substituto` | sim | sim | não | não |
| Ver a fila de publicações | sim | não | sim | não |
| `/publicacoes`, `/publicacoes/buscar`, `/vincular`, `/distribuir` | sim | não | não | não |
| `/tarefas/:id/decidir` (caso sem documentos) | sim | não | não | não |
| `/usuarios/:id`, `/config`, `/migracao`, `/processos/importar`, `/drive/estrutura`, `/corrigir-pasta` | sim | não | não | não |

Conta de fora recebe 403 em todas, e pedido sem login recebe 401. O teste `matriz` em `src/server/rotas.test.ts` confere pessoa por rota e falha se surgir rota sem linha na matriz.

## As duas listas

| | Painel desligado | Painel ligado (produção desde 2026-12-25) |
|---|---|---|
| Quem entra | `AUTHORIZED_EMAILS` | cadastro do painel |
| O que `TEAM_EMAILS` faz | diz quem é cada e-mail; nunca abre a porta | primeira carga do cadastro |
| Quem mantém | quem administra o Cloud Run | Gilmar, em **Equipe e regras** |

- **Antes de desligar o painel,** confira se `AUTHORIZED_EMAILS` tem os mesmos e-mails de Gilmar, Paulo e Luis que estão em `TEAM_EMAILS`. Quem estiver diferente fica de fora.
- `AUTHORIZED_EMAILS` vazia ou ausente, com o painel desligado: **ninguém entra.** Não há conta padrão no código.
- `AUTHORIZED_EMAILS` deve ter só Gilmar, Paulo e Luis enquanto o painel estiver desligado. Os outros quatro não têm o que ver até lá.
- Com Gilmar, Paulo e Luis em `TEAM_EMAILS`, conta autorizada sem pessoa é recusada. Antes disso, ela ainda entra para consulta, com honorários.
- E-mail repetido, inválido ou com código errado em `TEAM_EMAILS`: o servidor não sobe, e a versão anterior continua no ar.
- Depois que o Gilmar edita uma pessoa, `TEAM_EMAILS` não mexe mais nela.
- Ao subir com o painel desligado, o servidor registra "Quem entra com o painel desligado", com nomes e contagens, sem e-mail.

## Configurar na produção

O script só lê, até receber `--aplicar` e a confirmação. Grava apenas `TEAM_EMAILS` e para se `AUTHORIZED_EMAILS` não tiver exatamente os três. Serve para o painel desligado; ligado, ele para e nada muda.

```bash
export TEAM_EMAILS='gilmar=;paulo=;luis=;carlos=;paulo_filho=;cleide=;laura='
```

```bash
bash scripts/configurar-acessos.sh
```

```bash
bash scripts/configurar-acessos.sh --aplicar
```

## Nota de auditoria

| Data | Pessoa | Nota | Situação |
|---|---|---|---|
| 2026-12-25 | Luis | Entra com e-mail pessoal. Avaliar a troca por um e-mail corporativo. | Aberta. Decisão do escritório; o sistema não troca sozinho. |

Com o painel ligado, a mesma nota entra no histórico na primeira carga e aparece no "!" ao lado do nome, em **Equipe e regras**, até o e-mail mudar.
