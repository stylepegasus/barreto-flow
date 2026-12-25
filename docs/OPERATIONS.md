# Barreto Flow — Registro e Documentação Operacional

Documento operacional de produção do **Barreto Flow — Barreto Advocacia Especializada**.

## 1. Ambiente de Produção (Google Cloud Run, São Paulo)

| Item | Configuração |
|---|---|
| **Aplicação** | Barreto Flow — Barreto Advocacia Especializada |
| **Projeto GCP / Firebase** | `gen-lang-client-0925403191` (`barret-flow`) |
| **Serviço Cloud Run** | `barreto-flow-git` (`southamerica-east1`) |
| **URL pública principal** | `https://barreto-flow-git-137290765564.southamerica-east1.run.app` |
| **URL equivalente** | `https://barreto-flow-git-ci3amx7gdq-rj.a.run.app` |
| **Serviço antigo** | `europe-west1`: só redireciona (`302`), temporário. Não é alvo de publicação |
| **Publicação à mão** | `gcloud run deploy barreto-flow-git --source=. --region=southamerica-east1`. Passo a passo em [SAO-PAULO.md](SAO-PAULO.md) |
| **Repositório GitHub** | `https://github.com/stylepegasus/barreto-flow.git` (branch `main`) |
| **Gatilho Cloud Build** | `barreto-flow-git-sao-paulo`: juntar na `main` publica sozinho em `southamerica-east1`. O da região antiga está desativado |
| **Runtime** | Node.js 22 ESM (`node:22-slim`, `node server.ts`, porta `8080`) |
| **Escala e recursos** | `1Gi` RAM, `1 vCPU`, `--cpu-boost`, `min-instances=1`, `max-instances=10`, `concurrency=80`, `timeout=300s` |
| **Health Checks** | `startupProbe` e `livenessProbe` HTTP em `GET /api/health:8080` |

## 2. Variáveis de Ambiente (sem segredos em repositório)

Consulte [`.env.example`](../.env.example) para o modelo completo. Em produção no Cloud Run estão configuradas:
- **Obrigatórias:** `GEMINI_API_KEY`, `ZAPSIGN_API_TOKEN`, `APPS_SCRIPT_URL`, `APPS_SCRIPT_SECRET`, `AUTHORIZED_EMAILS`, `NODE_ENV=production` (e `PORT=8080` injetado pelo Cloud Run).
- **Planilhas e agenda:** `PROCESSOS_SHEET_ID`, `CONTROLE_PAULO_BAMBU_SHEET_ID`, `GOOGLE_CALENDAR_ID`.
- **Recomendadas:** `FIREBASE_PROJECT_ID`, `APP_URL`.

## 3. Autenticação, Domínios Autorizados e OAuth

### Domínios Autorizados no Firebase Authentication (Concluído)
Todos os domínios de Cloud Run e AI Studio foram adicionados em **Firebase Console → Authentication → Settings → Authorized domains**:
- `barreto-flow-git-137290765564.southamerica-east1.run.app`
- `barreto-flow-git-ci3amx7gdq-rj.a.run.app`
- `barreto-flow.ai.studio` e os dois endereços antigos, enquanto durar o redirecionamento

### Contas Autorizadas (Allowlist Exclusiva no Servidor)
O acesso à interface e às APIs protegidas (`/api/auth/session`, `/api/workspace/*`, `/api/zapsign/signed`, `/api/assistant/chat`) é validado exclusivamente no backend (`src/utils/serverAuth.ts` + `src/utils/authAllowlist.ts` via `process.env.AUTHORIZED_EMAILS`), exigindo verificação criptográfica de ID Token Firebase RS256 e `claims.email_verified === true`. Nenhum e-mail da allowlist nem URL de Apps Script é embutido no bundle público do navegador. Sem a variável, ninguém entra. Pessoas, papéis e matriz de rotas: [ACESSOS.md](ACESSOS.md).

### Identidade Visual no Popup OAuth do Google
- Os metadados da aplicação (`index.html` e `metadata.json`) exibem exclusivamente **"Barreto Flow — Barreto Advocacia Especializada"**.
- **Nota operacional:** o identificador exibido no popup OAuth do Google (ex.: `gen-lang-client-0925403191.firebaseapp.com`) é controlado externamente pelo **Nome Público (Public-facing name)** no Firebase Console e pela **OAuth Consent Screen (Google Auth Platform / Branding)** no Console GCP — já sinalizado para ajuste manual para **"Barreto Flow"**.

## 4. Histórico Operacional de Validações

Os registros anteriores a 2026-12-24 citam a região antiga. Vale a seção 1.

### 2026-11-27 — Go-Live Cloud Run via GitHub CI/CD e Validação de Login
- **Status:** Operacional e validado em produção.
- **CI/CD:** Push na branch `main` validado de ponta a ponta via Developer Connect + Cloud Build (`Dockerfile` multi-stage em `node:22-slim`), atualizando `barreto-flow-git` automaticamente.
- **Resiliência:** Servidor `server.ts` configurado com `0.0.0.0:${PORT || 8080}`, `trust proxy`, tratamento gracioso de `SIGTERM`/`SIGINT`/`unhandledRejection`/`uncaughtException`, timeout em chamadas externas (ZapSign e Apps Script), `no-cache` em `dist/index.html` e `immutable` em `dist/assets/*`.
- **Domínios Firebase Auth:** `barreto-flow-git-ci3amx7gdq-ew.a.run.app`, `barreto-flow-git-137290765564.europe-west1.run.app` e `barreto-flow.ai.studio` adicionados aos Domínios Autorizados.
- **Validação de Login em Produção:** Login Google em `https://barreto-flow-git-ci3amx7gdq-ew.a.run.app` testado e validado com sucesso utilizando conta autorizada.
- **Padronização de Nome:** `metadata.json` e `index.html` atualizados para exibir exclusivamente **"Barreto Flow — Barreto Advocacia Especializada"**.

### 2026-11-27 — Paridade Matemática SSOT (100%), Zeragem de Falsos Alertas e Soberania Google sobre ZapSign
- **Paridade Matemática (aritmética em centavos):**
  - `SALDO TOTAL A RECEBER = R$ 178.240,61` (`Parcelas datadas: R$ 130.490,61` + `Saldo sem data: R$ 47.750,00`, com `Crédito a vincular: R$ 500,00`).
  - `TOTAL JÁ RECEBIDO = R$ 20.379,99` | `RECEBIDO NO MÊS = R$ 6.906,67` | `PREVISTO NO MÊS = R$ 10.296,68` | `PARCELAS ATRASADAS = R$ 3.420,01` (20 parcelas) | `FALTA DAS PARCELAS DO MÊS = R$ 4.060,01`.
  - Corrigida baixa parcial (`PARCIAL` com saldo residual de R$ 0,01) e leitura dedicada da aba `Pagamentos` (incluindo juros e créditos avulsos).
- **Zeragem de Falsos Erros de Parse (`935 → 0`):**
  - Campo booleano `dataConfirmada` (`TRUE`/`FALSE` da aba `Cobranças`), células legitimamente vazias, placeholders (`A definir`, `Êxito`, `-`) e linhas de cabeçalho/totalização deixaram de gerar `parseIssues`.
- **Soberania do Ecossistema Google sobre ZapSign + Deduplicação:**
  - Enriquecimento de signatários via `GET /api/v1/docs/{token}/` com cache em memória em `server.ts`.
  - Limpeza de títulos com underscore (`_`), correção de `Hipossuficiência`/`Hipossuficioência`, bloqueio de colisão de 5 letras (`Maria` vs `Márcia`), deduplicação por cliente no ZapSign e validação automática de clientes já presentes na Planilha (`Clientes`, `Contratos`, `ZapSign`) ou com pasta ativa no Drive `"Clientes Tráfego Pago"`.
- **Apps Script v2.0 (Somente Leitura):**
  - Código pronto para colar em [docs/apps-script/Code.gs](apps-script/Code.gs) expondo `dashboard`, `clientes`, `parcelas`, `pagamentos`, `contratos`, `zapsignConferencia`, `driveEtapas` e `eventosAgenda`.

### 2026-11-27 — Blindagem da Assistente Dona (Gemini + Firebase) e Novo Avatar Editorial
- **Motor Gemini & Contexto (`server.ts`, `src/utils/assistantContext.ts`):**
  - Prompt centralizado da Dona em fonte única de verdade com suporte à composição oficial de saldos (datadas, sem data, crédito a vincular), alertas de integridade (`parseIssues`/Drive/Calendar) e soberania Google sobre ZapSign.
  - Limites rígidos por requisição (`16` turnos, `4.000` chars/turno, `8.000` chars/mensagem, `48.000` chars de contexto, `12 MB` em anexos com allowlist de MIME types), redação automática de tokens/JWTs/chaves, timeouts explícitos (`25s`), fallback automático (`gemini-4-hydrogen` → `gemini-3.1-flash-lite`) e retry em falhas transitórias.
- **Segurança Firebase na Leitura de Documentos do Drive:**
  - Nova rota autenticada `GET /api/workspace/drive-file` protegida por `requireAuthorizedUser` (ID Token Firebase + allowlist) + validação estrita de `fileId` e URL permitida do Apps Script.
- **Avatar Editorial da Dona:**
  - Novo componente `src/components/DonaAvatar.tsx` + asset otimizado `public/assets/dona-avatar-v1.jpg` (320×320, ~20 KB, mulher ruiva executiva em estética editorial alinhada à paleta `#313131` / `#F6F3EC` / `#DCB14A`) com fallback SVG ilustrado confiável no FAB, cabeçalho, boas-vindas, bolhas de resposta e botão *Analisar com a Dona*.

### 2026-11-30 — Fase 1 de Blindagem de Segurança (Dados, Autenticação, Drive IDOR e Dona)
- **Eliminação da Brecha do Apps Script no Navegador:** removidos `DEFAULT_APPS_SCRIPT_URL`, `fetchAppsScriptNetwork` e `fetchDriveFileContent` do frontend; todo o SWR de 15s e leitura de documentos trafegam exclusivamente por `GET /api/workspace/sync` e `GET /api/workspace/drive-file` com `Authorization: Bearer <Firebase ID Token>`. O servidor usa estritamente `process.env.APPS_SCRIPT_URL` + `process.env.APPS_SCRIPT_SECRET` (rejeitando parâmetros `url` vindos do cliente).
- **Apps Script Blindado (`v2.1-ssot-hardened`) & Anti-IDOR no Drive:** `docs/apps-script/Code.gs` exige `APPS_SCRIPT_SHARED_SECRET` (via `PropertiesService`), valida ancestralidade na pasta `"Clientes Tráfego Pago"`, verifica `file.getSize() <= 12 MB` antes de `getBytes()` e impõe allowlist de MIME types. No servidor, `/api/workspace/drive-file` restringe a leitura à whitelist de arquivos sincronizados da carteira ativa e valida `ALLOWED_ASSISTANT_DOCUMENT_MIMES`.
- **Allowlist Exclusiva no Servidor & Firestore Default-Deny:** removida a lista de e-mails do bundle público (`dist/assets/*.js`), criada a rota `GET /api/auth/session`, exigido `claims.email_verified === true` em `serverAuth.ts` e adicionado `firestore.rules` com bloqueio total (`allow read, write: if false;`).
- **Hardening da Assistente Dona:** contexto da carteira montado diretamente no servidor a partir do snapshot SSOT em cache (ignorando `portfolioContext` livre do cliente), dados externos delimitados com regra explícita anti-prompt-injection, remoção de CPF de `caseType` e redação de CPFs/telefones/e-mails pessoais no contexto enviado ao Gemini.

### 2026-11-30 — Fase 2 de Segurança, Higiene de Sessão e Consistência Financeira
- **Rotação da URL do Apps Script:** `APPS_SCRIPT_URL` no Cloud Run (`barreto-flow-git`) atualizada para a nova implantação blindada `v2.1-ssot-hardened`, validada ponta a ponta com `APPS_SCRIPT_SECRET` e bloqueio anti-IDOR confirmado.
- **Rate Limiting, CSP/Headers e Limites de Payload (`server.ts`, `src/utils/serverSecurity.ts`):** rate limiter em memória por IP e e-mail autenticado (`/api/*`, `/api/assistant/chat`, `/api/workspace/drive-file`, `?force=true`, `/api/workspace/cache/invalidate` e bloqueio de força bruta após falhas `401/403`); limite JSON global reduzido para `100kb` (`30mb` exclusivo em `POST /api/assistant/chat`); cabeçalhos `Content-Security-Policy` (compatível com Firebase Auth e Google Fonts), `Strict-Transport-Security`, `X-Content-Type-Options: nosniff`, `X-Frame-Options: DENY`, `Referrer-Policy: no-referrer` e `Permissions-Policy`; guarda server-side `READ_ONLY_MODE=true`.
- **Higiene de Sessão & Logout Completo:** revogação do `accessToken` OAuth (`https://oauth2.googleapis.com/revoke`), limpeza total de chaves `barreto_*` em `localStorage` e `sessionStorage` (`clearBarretoBrowserStorage`), reset completo de `manualZapSignLinks`/metas/modais e bloqueio de regravação em storage fora do estado `authorized`.
- **Consistência Financeira, Cancelados e Parciais:** `computePortfolioBaseline` e `buildProjectionsChartData` excluem `isCanceled`, tratam valores parciais e alinham recebimentos à aba `Pagamentos`; `calculateClientTotals` retorna `'Cancelado'` com saldo 0; `ClientsView` oculta cancelados por padrão (com toggle); parcelas parciais exibem `remainingAmount` no Dashboard, Calendário, Clientes, Modal de Confirmação e WhatsApp.
- **WhatsApp Seguro, Links HTTPS e Sanitização de Erros:** removido placeholder `'11999999999'`, validação estrita de DDD + telefone brasileiro em `buildWhatsAppLink`/`WhatsAppModal`, `safeExternalHttpsUrl` em todos os `<a href>` externos, e sanitização de erros/logs (`toSafeUiErrorMessage` + `redactSensitiveTokens`).

### 2026-12-23 — Motor Híbrido Google Cloud, Leitor Relacional SSOT e Diagnóstico de Produção
- **Causa Raiz de Divergência no Escritório:** identificado que `https://barreto-flow.ai.studio` apontava para o serviço legado do Google AI Studio (`barreto-flow` em `us-east1`, revisão `barreto-flow-00003-ccb`, sem `/api/workspace/sync`, sem `APPS_SCRIPT_SECRET` e sem paridade SSOT), enquanto a produção oficial conectada ao GitHub é `barreto-flow-git` (`europe-west1`, `https://barreto-flow-git-ci3amx7gdq-ew.a.run.app`).
- **Paridade 100% em Todos os Meses e por Cliente (`honorariosLogic.ts`, `projectionsLogic.ts`):**
  - Corrigida contagem de `Previsto` para respeitar `isDateConfirmed !== false` (eliminando divergência de R$ 2.500,00 em Out/2026 oriunda de parcelas quitadas com `dataConfirmada = FALSE`, alinhando 100% à fórmula `SUMIFS('Cobranças'!U10:U;'Cobranças'!O10:O;TRUE;...)`).
  - Corrigido `calculateClientTotals` para considerar `sheetTotalPaid` (alinhando clientes quitados via parcelas sem data confirmada como `BA-041`).
- **Leitor Relacional Direto (`sheetArchitecture.ts`, `googleWorkspace.ts`):**
  - `detectHeaderRowIndex` ampliado de 8 para 25 linhas (detectando corretamente cabeçalhos em `Clientes` linha 14, `Cobranças` linha 9 e `Pagamentos` linha 15) e adicionada função `buildAppsScriptPayloadFromSheetTabs` garantindo paridade integral também na leitura direta OAuth do Google Sheets.
- **Integração Nativa Google Cloud + Pré-Aquecimento + Cloud Logging (`googleCloudWorkspace.ts`, `server.ts`, `SettingsView.tsx`):**
  - Implementado leitor nativo Google Cloud (Sheets API v4 + Drive API v3 + Calendar API v3 via Metadata Server do Cloud Run) com fallback automático para Apps Script v2.1 blindado (`90s` timeout, 1 retry e `stale-on-error`).
  - Adicionado pré-aquecimento automático no boot e renovação periódica em background (3 min) aproveitando `min-instances=1` do Cloud Run, entregando `< 100ms` na abertura do painel.
  - Adicionados logs estruturados em JSON para Google Cloud Logging, rota autenticada `GET /api/workspace/status`, painel de status Google Cloud em Configurações e tela de carregamento inicial em `App.tsx` (eliminando exibição momentânea de dados fictícios de demonstração durante o primeiro carregamento).

### 2026-12-23 — Painel de Tarefas, Brand Kit e Login só de Identidade
- **Painel de tarefas** desligado por padrão (`PAINEL_ENABLED`). Instalação e operação em [PAINEL.md](PAINEL.md).
- **Honorários exigem permissão** no servidor; os clientes fictícios saíram da produção (falha de leitura mostra o erro e nenhum número).
- **Login** pede só a identidade; Sheets, Drive e Agenda são pedidos apenas na conexão manual.
- **Identidade visual** do Brand Kit, com tema escuro (padrão) e claro.

### 2026-12-25 — Cada cliente com a própria pasta do Drive
- **Defeito:** Honorários ligava a cliente à primeira pasta com dois nomes em comum, na ordem em que o Google respondia. A pasta mudava entre leituras e podia ser de outra pessoa.
- **Regra nova** (`src/utils/pastaDaCliente.ts`): nome igual, uma letra diferente ou nome abreviado com o mesmo primeiro nome. Pasta que serve a duas clientes não vai para nenhuma: aparece "Sem pasta no Drive".
- **Pasta repetida:** vale a da etapa em andamento, e a Conferência lista a outra.
- **Registro do servidor:** `WorkspaceSync` mostra o tempo da planilha, do Drive e da agenda em `tempos`, e `semPasta`.

### 2026-12-25 — Painel ligado em produção
- **Revisão:** `barreto-flow-git-00006-h2l`, com o banco `barreto-flow` em `southamerica-east1`. Cobrança, Drive do painel, DJEN e e-mail continuam desligados.
- **Scripts com login por token:** a cota caía no projeto de quem emitiu o token, e a criação da conta `flow-agendador` falhou. Os scripts agora fixam a cota no projeto do app.
- **`configurar-acessos.sh`:** mostra juntas a pessoa que falta e a conta que sobra em `AUTHORIZED_EMAILS`.
- **Drive em Honorários:** pasta de cliente que não respondia aparecia como vazia, e a contagem de arquivos oscilava. Agora a leitura é em lotes, tenta de novo e, se ainda faltar pasta, a conferência diz quantas.

### 2026-12-25 — Acesso por pessoa
- **Mapa:** e-mail, pessoa, papel e rotas em [ACESSOS.md](ACESSOS.md). Os e-mails ficam em `TEAM_EMAILS` e no cadastro, nunca no repositório.
- **Brechas fechadas:** saíram as contas padrão do código; conta autorizada sem pessoa é recusada quando Gilmar, Paulo e Luis estão vinculados; honorários e registro de protocolo têm limite por pessoa, que a tela não ultrapassa; a cobrança só vai para quem vê honorários; nome repetido em "Nova pessoa" não toma o acesso de quem já existe.
- **Produção:** `scripts/configurar-acessos.sh` confere as listas e grava só `TEAM_EMAILS`, com confirmação.
- **Nota de auditoria:** rever o e-mail do Luis. Nada muda sozinho.

### 2026-12-24 — Produção em São Paulo e tarefas separadas por integrante
- **Ambiente de teste do painel:** serviço, banco e conta próprios, só com dados fictícios. Criar, testar e apagar: [TESTE-PAINEL.md](TESTE-PAINEL.md).
- **Regras do Firestore:** `scripts/configurar-gcp.sh` passa a gravar a negação total no banco que cria (`scripts/regras-firestore.sh`). Cada banco tem as suas regras.
- **Região:** produção definitiva em `southamerica-east1`; a antiga só redireciona e o gatilho dela está desativado. Quem publica é o gatilho `barreto-flow-git-sao-paulo`, a cada commit na `main`. `scripts/configurar-gcp.sh` não liga mais o painel sozinho: exige `PAINEL=true`.
- **Entrada:** Processos mostra o total de processos e de clientes, os outros processos do mesmo cliente e, com o painel ligado, o que está pendente hoje e com quem cada processo está. O mesmo nome com maiúsculas ou acento diferentes conta como um cliente só.
- **Tarefas:** a Visão geral abre a fila de cada integrante (casos e tarefas, com prazo e urgência). Minhas tarefas mostra também o caso da própria etapa que está com o substituto.
- **Publicações:** quatro filas separadas: prontas, sem cadastro, segredo ou sem teor, e não classificadas.
- **Urgência com o caso pausado:** o prazo de espera pelo documento passa a acompanhar a marca de urgente (3 ou 10 dias úteis, contados do pedido).
- **Equipe e regras:** o Gilmar define também quem cobra documentos, quem avalia caso parado, quem recebe decisão e audiência, o prazo urgente e o nome das pastas. O nome muda no Drive antes de ser gravado; se o Drive falhar, nada é salvo. O histórico diz o que mudou.
- **Agenda:** todas as parcelas sem evento aparecem reunidas por vencimento. Só conta como pendência o que venceu ou vence em 30 dias.
- **Textos:** cada tela tem uma linha curta visível; a regra longa fica no "!".

### 2026-12-24 — 2ª etapa: Processos na entrada, Honorários à parte e telas limpas
- **Entrada:** o app abre em Processos, lido da planilha "Alimentos - Painel" (`PROCESSOS_SHEET_ID`). Detalhes em [PAINEL.md](PAINEL.md).
- **Honorários:** um item do menu, com Resumo, Cobranças, Clientes e contratos, Metas e Conexões dentro. Sem a permissão `honorarios` o item não aparece e o servidor responde 403 em cada endereço.
- **Acesso com o painel desligado:** quem está em `AUTHORIZED_EMAILS` vê processos e honorários. Mantenha nela só Gilmar, Paulo e Luis. `TEAM_EMAILS` só restringe: regra atual em [ACESSOS.md](ACESSOS.md).
- **Conferência:** uma faixa no Resumo substitui os três avisos antigos: Bambu, Drive e Agenda conferidos ou não, e a lista do que falta fazer. "Conferida" só aparece com leitura completa; o motivo da falha fica sempre visível. Parcela sem evento na agenda aparece sempre, reunida por vencimento, e só vira pendência a 30 dias. Regra em `src/utils/conferencia.ts`.
- **Abatimento:** o total oficial não muda. "A cobrar" desconta o que o Bambu mostra pago à espera de baixa e o que está fora da cobrança. O item some da lista quando a planilha de origem é corrigida.
- **Textos:** slogans e explicações saíram. Regra complexa fica no "!" (`src/components/Dica.tsx`). Falha e aviso que muda decisão nunca vão para o "!".

### 2026-12-24 — Planilha "Honorários - Controle Paulo e Bambu"
- **Ordem de leitura:** 1º planilha oficial, 2º controle, 3º Drive, 4º Calendar.
- **Regra:** o controle muda só a cobrança. Valor, vencimento contratual, baixa e totais a receber continuam sendo os da oficial. Nada é gravado em nenhuma planilha. Motor em `src/utils/controleCobrancas.ts`.
- **Configuração:** `CONTROLE_PAULO_BAMBU_SHEET_ID` só no servidor, e a planilha compartilhada como Leitor com a conta de serviço do Cloud Run. É lida assim também quando a oficial vem pelo Apps Script. A conexão manual do navegador não lê o controle e avisa.

  | Aba | Efeito |
  |---|---|
  | `Realinhados e pagos`, Realinhada | parcelas em aberto que vencem antes do acordo passam a ser cobradas na nova data. Passou a nova data sem pagamento: atraso. Só o mês: mantém o dia do contrato. Só o dia: próximo dia igual depois de cada vencimento. Nos dois casos a tela pede confirmação |
  | `Realinhados e pagos`, Paga/Pago com data | se a oficial já tem recebimento a até 5 dias, nada muda. Se não tem, a parcela fica "Aguardando baixa" e sai da cobrança. Sem data de pagamento, a cobrança continua e há alerta |
  | `Protesto`, ou `Desistiu` em qualquer aba | sai da fila. Cobrança futura na agenda vira alerta. O saldo continua nos totais |
  | `Atrasos` com "Sem ação no painel" ou "Conferir contrato" | conferência da equipe. A cobrança continua |
  | `Contratos novos` | alerta se a cliente não estiver na oficial. Nunca cria cadastro |
  | `Lista objetiva` | só é comparada com `Atrasos` |

- **Precedência:** fora da cobrança, depois paga, depois realinhada.
- **Nome:** só nome igual é aplicado (acento, caixa e partículas não contam). Parecido, ambíguo ou ausente vira alerta. Corrija na planilha.
- **Data:** escreva uma única data de cobrança por linha, no formato dd/mm/aaaa. Duas datas possíveis: o sistema não escolhe.
- **Falha:** o Dashboard abre com a oficial e mostra o aviso de conferir o controle antes de cobrar.
- **Tarefas:** com o painel ligado e `COBRANCA_TAREFAS=true`, a rotina diária cria a conferência para os responsáveis por contratos (Luis) e minutas (Carlos), uma por cliente e mês, sem valor nem parcela. Desligadas por padrão.
- **Conferência:** `GET /api/workspace/status` traz `controleRead`. Os registros levam só contagens.

### 2026-12-23 — Conciliação da agenda: Planilha, Drive e Calendar
- **Regra:** a planilha manda. O Calendar nunca altera valor, vencimento nem baixa. Nada grava em planilha, Drive ou agenda.
- **Motor único:** `src/utils/agendaCobrancas.ts` normaliza o evento (nome, data e hora de São Paulo, valor, parcela) e o cruza com planilha e Drive. Cada evento lido termina em uma única situação; cada evento cobre no máximo uma parcela.
- **Evento com a lista do dia:** o escritório reúne as cobranças do dia em um evento, com uma cliente por linha na descrição: `• Nome — R$ 200,00 (Parcela 2/10 | Boleto) — PAGA`. Cada linha é conferida como uma cobrança própria, pelo "Vencimento" escrito na descrição (o evento pode estar no dia útil seguinte). Linhas de atualização (`↳`) não mudam a situação: só conta o "PAGA" da própria linha. Linha que não identifica cliente da planilha aparece como alerta.
- **Gravação:** o evento com a lista do dia nunca vira vínculo de parcela, para que uma baixa não apague a cobrança das outras clientes. A conexão manual continua criando um evento por parcela: nessa agenda, isso duplica a cobrança.
- **Grupos da auditoria (Dashboard e Dona), sem mistura:**
  1. **Agenda NÃO conferida:** leitura falhou, veio em parte, não está configurada ou não é a agenda de cobranças. Nenhuma parcela é acusada.
  2. **Parcelas pendentes sem evento:** em aberto na planilha, agenda lida, nenhuma cobrança.
  3. **Eventos sem casamento:** cobrança na agenda sem parcela na planilha (fora da planilha, só no Drive, ambíguo, duplicado, cancelada, sem nome ou sem data). Pasta em `01- Etapa Luis` ainda sem cadastro na planilha é aviso informativo, não erro.
  4. **Nomes divergentes** entre Planilha, Drive e Calendar: acento ou partícula (informativo, mesma pessoa); sufixo, grafia ou nome incompleto (pode ser outra pessoa, sem vínculo de gravação).
  5. **Data, valor ou pagamento divergente** em evento já casado.
- **Período lido:** cobre as parcelas em aberto da planilha (mínimo de 60 dias para trás e 180 para a frente; máximo de 730 e 1.095).
- **`GOOGLE_CALENDAR_ID` é obrigatório para conferir a agenda.** Use o ID da agenda de cobranças (Google Agenda → Configurações da agenda → Integrar agenda). `primary` não vale. O servidor usa o mesmo ID em três caminhos:
  1. leitura nativa: a agenda deve estar compartilhada com a conta de serviço do Cloud Run com "Ver todos os detalhes do evento" (só livre/ocupado é recusado);
  2. Apps Script: o servidor envia o ID em cada pedido. Exige colar `docs/apps-script/Code.gs` e publicar nova versão **na mesma implantação** (a URL não muda). A propriedade do script `GOOGLE_CALENDAR_ID` serve de reserva e substitui a antiga `CALENDAR_ID`;
  3. conexão manual no navegador.
- **Fallback só de diagnóstico:** sem o ID, a agenda principal da conta ainda é lida, mas a leitura sai como `nao_confirmada` / `agenda_padrao`. Os eventos aparecem na auditoria, nenhuma parcela conta como conferida e nenhuma cliente é marcada. Versão antiga do Apps Script recebe o mesmo tratamento. Com o ID definido e inacessível, o sistema informa a falha e **não** recorre à agenda principal.
- **Conta de serviço sem acesso à agenda:** não derruba a sincronização. Planilha e Drive seguem pela leitura nativa e só a agenda é pedida ao Apps Script (`src/utils/agendaAppsScript.ts`). Se ele também falhar, a auditoria mostra "agenda NÃO conferida" com os dois motivos.

  | Apps Script publicado | Resultado da reserva |
  |---|---|
  | 2.3 com `GOOGLE_CALENDAR_ID` | conferida: a agenda certa foi lida |
  | 2.2 | só diagnóstico: responde "lida" sem dizer qual agenda leu e ignora o ID enviado |
- **Conferência:** `GET /api/workspace/status` traz `calendarRead` (situação, origem, período e motivo). Os registros do servidor levam só contagens, sem nome de cliente nem título de evento.
