# Barreto Flow — Barreto Advocacia Especializada

Sistema interno de tarefas do escritório (do contrato ao protocolo, publicações e pastas do Drive) e de gestão de honorários, cobranças, projeções, auditoria ZapSign e assistência operacional (**Dona**) da Barreto Advocacia Especializada.

## Produção (Google Cloud Run)

- **URL Oficial de Produção (GitHub CI/CD → Cloud Run):** https://barreto-flow-git-ci3amx7gdq-ew.a.run.app
- **URL Alternativa Cloud Run:** https://barreto-flow-git-137290765564.europe-west1.run.app
- **Deploy Automático:** Push na branch `main` dispara o Cloud Build (Developer Connect) utilizando o [`Dockerfile`](./Dockerfile) na raiz e publica automaticamente no serviço `barreto-flow-git` (`europe-west1`).
- **Atenção (`barreto-flow.ai.studio`):** a URL `barreto-flow.ai.studio` aponta para o applet legado do Google AI Studio (`barreto-flow` em `us-east1`), separado do pipeline de produção GitHub/Cloud Run. Para uso diário no escritório, utilize sempre a URL oficial do `barreto-flow-git` acima.
- **Painel de tarefas (instalar, usar, recuperar):** [`docs/PAINEL.md`](./docs/PAINEL.md).
- **Mudança para São Paulo (corte e volta):** [`docs/SAO-PAULO.md`](./docs/SAO-PAULO.md).
- **Documentação Operacional e Histórico:** consulte [`docs/OPERATIONS.md`](./docs/OPERATIONS.md).

## Execução Local

**Pré-requisito:** Node.js `>= 22.18.0`

1. Instale as dependências:
   ```bash
   npm install
   ```
2. Copie `.env.example` para `.env` e preencha as chaves obrigatórias (`GEMINI_API_KEY`, `ZAPSIGN_API_TOKEN`).
3. Execute em desenvolvimento:
   ```bash
   npm run dev
   ```
4. Para ver o painel com dados fictícios, sem nenhuma chave: `npm run demo` e abra `http://localhost:8080/?demo=gilmar`.
5. Validação de tipos, testes e build de produção:
   ```bash
   npm run lint
   npm test
   npm run build
   ```
