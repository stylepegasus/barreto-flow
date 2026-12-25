# Painel de tarefas

Guia de instalação, uso e manutenção. As regras do fluxo ficam em `src/flow/dominio.ts`; o motor, em `src/server/fluxo.ts`.

## 1. Ver funcionando sem risco

```bash
npm install
npm run demo
```

Abra `http://localhost:8080/?demo=gilmar`. Troque o nome por `paulo`, `luis`, `carlos`, `paulo_filho`, `cleide` ou `laura`. Tudo é fictício e some ao fechar.

## 2. Instalar

1. Publique a `main` em São Paulo, como em [SAO-PAULO.md](SAO-PAULO.md). Até o passo 3, o app fica com Processos e Honorários.
2. Faça a equipe testar em ambiente separado: [TESTE-PAINEL.md](TESTE-PAINEL.md).
3. Com a validação da equipe, no Cloud Shell: `PAINEL=true bash scripts/configurar-gcp.sh`. Ele mostra o plano antes de agir. Sem `PAINEL=true`, prepara o banco e as chaves e deixa o painel como está.
4. Entre com a conta do Gilmar e confira a tela **Equipe e regras**.

Com o painel ligado, só entra quem está no cadastro da equipe. `AUTHORIZED_EMAILS` vale apenas para o serviço com o painel desligado. Quem pode o quê: [ACESSOS.md](ACESSOS.md).

O script só altera o serviço de `southamerica-east1`. Publicar e voltar atrás: [SAO-PAULO.md](SAO-PAULO.md).

### Ligar cada integração

Ligue uma por vez, com `gcloud run services update barreto-flow-git --region=southamerica-east1 --update-env-vars=...`.

| Integração | O que preencher | Antes de ligar |
|---|---|---|
| Mudança de pastas no Drive | `FLOW_DRIVE_ENABLED=true`, `FLOW_DRIVE_ROOT_FOLDER_ID` | Crie uma pasta de teste separada da real e compartilhe-a como **Editor** com a conta de serviço do Cloud Run. Teste nela. |
| Publicações (DJEN) | `DJEN_ENABLED=true`, `DJEN_OAB`, `DJEN_UF` | O endereço e o formato do DJEN não foram testados ao vivo. Mantenha o Recorte Digital até comparar os dois por duas semanas. |
| Sugestão do Claude | segredo `ANTHROPIC_API_KEY` | Defina limite de gasto no Console da Anthropic. O Gilmar autoriza na tela Equipe. |
| E-mail diário | `EMAIL_RESUMO=true` e as três `DRIVE_OAUTH_*` | O token precisa dos escopos `drive` e `gmail.send`. |
| Cobrança | `COBRANCA_TAREFAS=true` | Cria tarefa para parcelas em atraso da planilha. |

Leitura rápida da planilha: compartilhe a planilha, a pasta e a agenda como **Leitor** com a conta de serviço. O servidor já pede os escopos próprios de Sheets, Drive e Agenda; `cloud-platform` sozinho não basta.

### Processos

É a tela de entrada. Lê o arquivo "Alimentos - Painel" (`PROCESSOS_SHEET_ID`), em Excel ou Planilha Google, compartilhado como **Leitor** com a conta de serviço. Não depende do painel ligado e nunca grava no arquivo.

- **O que lê:** toda aba visível com as colunas Processo, Cliente e Situação. O nome da aba vira o filtro de tribunal. As demais colunas são opcionais e achadas pelo nome, em qualquer ordem.
- **Nada some:** número incompleto, repetido ou data ilegível entra na lista com alerta. Aba de processos sem coluna obrigatória vira aviso.
- **Falha:** mostra o erro. Se já havia leitura boa, mantém a anterior com aviso. Se o acesso foi retirado, não mostra nada. Nunca usa dado de exemplo.
- **Quem vê:** Gilmar, Paulo e Luis (permissão `verProcessos`). A equipe trabalha pelas próprias tarefas.

Com o painel ligado, o Gilmar usa **Processos → Levar ao painel** para cadastrar o acervo. Em andamento e sentenciado entram como ativos; extinto e arquivado, como encerrados. Não cria tarefa, não toca no Drive e não duplica número. Processo a reprotocolar não entra: abra um caso novo, porque terá minuta e protocolo próprios.

### Do contrato assinado ao caso

Contrato assinado no ZapSign aparece em **Minhas tarefas** de quem responde pela etapa Contrato. Gilmar e Paulo veem a mesma lista recolhida.

- **Entra:** assinado nos últimos 30 dias, de quem não tem caso aberto depois da assinatura. Nome só parecido não esconde: a tela mostra o caso que já existe.
- **Abrir caso:** traz nome, telefone e data da assinatura. O servidor confere o contrato no ZapSign. O mesmo contrato nunca vira dois casos.
- **Não é caso novo:** tira da fila e fica no histórico. O contrato no ZapSign não muda.
- **Falha:** mostra o erro. Nunca mostra lista vazia no lugar dele.

A etapa Contrato só conclui com contrato, procuração, declaração de hipossuficiência e declaração de residência marcados.

### Pastas: dois modos

| | Leitura (padrão) | Mudança |
|---|---|---|
| Liga com | `GOOGLE_DRIVE_ROOT_FOLDER_ID`, já usado em Honorários | `FLOW_DRIVE_ENABLED=true` e `FLOW_DRIVE_ROOT_FOLDER_ID` |
| Acesso da conta de serviço | Leitor | Editor |
| Ao concluir a etapa | a tela diz para qual pasta levar | o painel leva |
| Pasta na etapa errada | aparece em Pastas no Drive | aparece, com botão para devolver |
| Nomes atuais e pastas numeradas dentro da etapa ("1. Emendas") | entende | exige os nomes da tela Equipe e regras |

No modo de leitura o servidor recusa qualquer escrita antes de chamar o Google.

### Trazer os casos que já existem

O Gilmar faz, nesta ordem. A tela Processos mostra os dois passos até acabar.

1. **Processos → Levar ao painel.** Cadastra os processos em andamento.
2. **Pastas no Drive → Ler as pastas.** Confira linha por linha e importe. Só vem marcada a linha sem alerta. Quem já veio no passo 1 só recebe a pasta, sem caso em dobro.

Importar na ordem trocada pede conferência manual dos nomes repetidos. Antes de ligar o modo de mudança, teste em uma cópia da pasta, com banco novo (`FIRESTORE_DATABASE_ID`).

**Compartilhamento:** o painel não dá acesso ao Drive. Quem clica em **Pasta** só abre se a pasta estiver compartilhada com o e-mail que ele usa no login.

## 3. Publicar e voltar atrás

- Publicar: junte na `main`; o gatilho de São Paulo publica sozinho. À mão: [SAO-PAULO.md](SAO-PAULO.md). Quem está com o app aberto recebe o aviso de versão nova.
- Voltar: Cloud Run → `barreto-flow-git` → Revisões → escolha a anterior → Gerenciar tráfego → 100%.

## 4. Recuperar dados

O banco guarda 7 dias minuto a minuto e uma cópia por dia durante 4 semanas. A recuperação cria um banco novo; o atual não é tocado.

```bash
gcloud firestore backups list --format="table(name,database,snapshotTime)"
```

```bash
gcloud firestore databases restore --source-backup=NOME_DA_COPIA --destination-database=barreto-flow-recuperado
```

Depois, aponte `FIRESTORE_DATABASE_ID` para o banco recuperado.

## 5. Quando algo falha

- **Drive fora do ar:** a ação não acontece, a pasta volta e a tela diz o motivo. Gilmar e Luis são avisados.
- **Dois cliques ou duas pessoas ao mesmo tempo:** vale a primeira; a segunda recebe aviso.
- **ZapSign fora do ar:** a fila de contratos mostra o erro. O caso ainda pode ser aberto em **Novo caso**.
- **Pasta na etapa errada:** aparece em Pastas no Drive e no aviso diário do Gilmar.
- **DJEN fora do ar:** a tela mostra a falha e a hora da última busca boa.
- **Rotina diária não rodou às 7h12:** o primeiro acesso do dia roda.
- **Registros:** Cloud Logging, filtro `severity>=ERROR`. Não há teor, CPF nem nome de criança.

Para saber de queda antes da equipe, crie em Cloud Monitoring uma verificação de disponibilidade em `/api/health` com alerta por e-mail.

## 6. Serviços usados

Cloud Run (uma instância sempre ligada), Firestore, Secret Manager, Cloud Scheduler, Cloud Build, Firebase Authentication, APIs do Drive, Sheets, Agenda e Gmail. Fora do Google: Anthropic e DJEN, se ligados; ZapSign, já em uso. O maior custo fixo é a instância sempre ligada. Crie um orçamento com alerta em Faturamento.

## 7. Manutenção

- Mensal: `npm audit --omit=dev` e atualização das dependências.
- Todo fim de ano: feriados locais na tela Equipe e regras. Os nacionais são calculados.
- Saída de alguém: **Bloquear** na tela Equipe. Vale no próximo clique da pessoa.
- Trimestral: teste a recuperação da seção 4.

## 8. Testes

```bash
npm run lint
```

```bash
npm test
```

Com o emulador do Firestore ligado, `FIRESTORE_EMULATOR_HOST=127.0.0.1:8085 npx tsx --test --test-force-exit src/server/fluxo.test.ts` roda o motor no banco de verdade. O mesmo vale para `src/server/contratos.test.ts`.
