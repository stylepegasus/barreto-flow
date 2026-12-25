#!/usr/bin/env bash
# Ambiente de teste do painel de tarefas: serviço, banco e conta próprios, só
# com dados fictícios. Não lê nem altera o serviço de produção.
#   bash scripts/ambiente-teste.sh --plano      mostra o plano e para
#   bash scripts/ambiente-teste.sh              cria ou atualiza; pergunta antes
#   bash scripts/ambiente-teste.sh --conferir   só confere
#   bash scripts/ambiente-teste.sh --apagar     apaga o ambiente; pergunta antes
# --sim no fim dispensa a pergunta. E-mails: TEAM_EMAILS='gilmar=...;paulo=...'
set -euo pipefail
cd "$(dirname "$0")/.."

readonly PROJETO=gen-lang-client-0925403191 REGIAO=southamerica-east1
# Fixos de propósito: criar e apagar só alcançam estes nomes.
readonly SERVICO=barreto-flow-teste BANCO=barreto-flow-teste NOME_CONTA=flow-teste
readonly CONTA="$NOME_CONTA@$PROJETO.iam.gserviceaccount.com"
readonly SO_ESTE_BANCO="expression=resource.name==\"projects/$PROJETO/databases/$BANCO\",title=so-o-banco-de-teste"

# Com login por token, a cota cairia no projeto de quem emitiu o token.
export CLOUDSDK_BILLING_QUOTA_PROJECT="$PROJETO"
g() { gcloud --project="$PROJETO" --quiet "$@"; }
passo() { printf '\n== %s\n' "$*"; }
confirmar() { # confirmar PERGUNTA RESPOSTA
  [ "$SIM" = nao ] || return 0
  local r=""; read -rp "$1 " r || true
  [ "$r" = "$2" ] || { echo "Nada foi feito."; exit 0; }
}

ACAO=criar; SIM=nao
for a in "$@"; do
  case "$a" in
    --plano|--conferir|--apagar) ACAO="${a#--}" ;;
    --sim) SIM=sim ;;
    *) echo "Opção desconhecida: $a"; exit 1 ;;
  esac
done
command -v python3 >/dev/null || { echo "Falta python3."; exit 1; }

NUMERO="$(g projects describe "$PROJETO" --format='value(projectNumber)')"
readonly NUMERO
readonly DOMINIO="$SERVICO-$NUMERO.$REGIAO.run.app"
readonly URL="https://$DOMINIO"
# Listar em vez de descrever: erro de permissão para o script, em vez de passar por "não existe".
TEM_SERVICO="$(g run services list --region="$REGIAO" --filter="metadata.name=$SERVICO" --format='value(metadata.name)')"
BANCO_EM="$(g firestore databases list --format='value(name.basename(),locationId)' | awk -v b="$BANCO" '$1==b{print $2}')"
TEM_CONTA="$(g iam service-accounts list --filter="email=$CONTA" --format='value(email)')"

http() { curl -s -o /dev/null -w '%{http_code}' --max-time 90 "$URL$1" || true; }
conferir() {
  local falhas=0 cod=""
  esperar() { # esperar CAMINHO CODIGO TENTATIVAS TEXTO
    for _ in $(seq 1 "$3"); do cod="$(http "$1")"; [ "$cod" != "$2" ] || break; sleep 10; done
    if [ "$cod" = "$2" ]; then echo "OK     $4"; else echo "FALHA  $4 (respondeu $cod, esperado $2)"; falhas=$((falhas + 1)); fi
  }
  esperar /api/health 200 3 "servidor no ar"
  # A primeira chamada grava os casos fictícios. A permissão do banco pode levar minutos.
  esperar /api/flow/painel 401 18 "banco respondendo e painel fechado sem login"
  esperar /api/processos 401 1 "processos fechado sem login"
  esperar /api/workspace/status 401 1 "honorários fechado sem login"
  [ "$falhas" -eq 0 ] || { echo; echo "Registros: gcloud run services logs read $SERVICO --region=$REGIAO --project=$PROJETO --limit=50"; exit 1; }
}

if [ "$ACAO" = conferir ]; then
  [ -n "$TEM_SERVICO" ] || { echo "O ambiente de teste não existe."; exit 1; }
  conferir; echo "Endereço: $URL"; exit 0
fi

if [ "$ACAO" = apagar ]; then
  cat <<TXT
Vou apagar, sem volta:
  serviço  ${TEM_SERVICO:-(não existe)}
  banco    $([ -n "$BANCO_EM" ] && echo "$BANCO, com tudo o que a equipe fez no teste" || echo "(não existe)")
  conta    ${TEM_CONTA:-(não existe)}
A produção não é tocada.
TXT
  confirmar 'Digite "apagar" para confirmar:' apagar
  if [ -n "$TEM_SERVICO" ]; then g run services delete "$SERVICO" --region="$REGIAO"; fi
  if [ -n "$BANCO_EM" ]; then g firestore databases delete --database="$BANCO"; fi
  if [ -n "$TEM_CONTA" ]; then
    g projects remove-iam-policy-binding "$PROJETO" --member="serviceAccount:$CONTA" \
      --role=roles/datastore.user --condition="$SO_ESTE_BANCO" >/dev/null || echo "Permissão já não existia."
    g iam service-accounts delete "$CONTA"
  fi
  echo "Pronto. Retire $DOMINIO de Firebase Console > Authentication > Settings > Authorized domains."
  exit 0
fi

[ -f src/server/ambiente.ts ] || { echo "Esta versão do código não tem o modo de teste. Use a branch indicada em docs/TESTE-PAINEL.md."; exit 1; }
if [ -n "$BANCO_EM" ] && [ "$BANCO_EM" != "$REGIAO" ]; then echo "O banco $BANCO existe em $BANCO_EM, e a região não muda."; exit 1; fi

EQUIPE="${TEAM_EMAILS:-}"
if [ -z "$EQUIPE" ] && [ -n "$TEM_SERVICO" ]; then
  EQUIPE="$(g run services describe "$SERVICO" --region="$REGIAO" --format=json | python3 -c '
import json, sys
env = json.load(sys.stdin)["spec"]["template"]["spec"]["containers"][0].get("env", [])
print(next((e.get("value", "") for e in env if e["name"] == "TEAM_EMAILS"), ""), end="")')"
fi
if [ -z "$EQUIPE" ] && [ "$ACAO" = criar ] && [ -t 0 ]; then
  echo "E-mail Google de cada pessoa (Enter pula; dá para completar depois em Equipe e regras):"
  for id in gilmar paulo luis carlos paulo_filho cleide laura; do
    read -rp "  $id: " e; [ -z "$e" ] || EQUIPE+="${EQUIPE:+;}$id=$e"
  done
fi
FALTAM=""
for id in gilmar paulo luis carlos paulo_filho cleide laura; do
  case ";$EQUIPE" in *";$id="*@*) ;; *) FALTAM+=" $id" ;; esac
done
REPETIDOS="$(printf '%s' "$EQUIPE" | tr ';' '\n' | sed 's/^[^=]*=//' | tr '[:upper:]' '[:lower:]' | sort | uniq -d)"

cat <<TXT

Projeto   $PROJETO
Serviço   $SERVICO ($REGIAO), $([ -n "$TEM_SERVICO" ] && echo "já existe: será atualizado" || echo "novo")
Banco     $BANCO, $([ -n "$BANCO_EM" ] && echo "já existe: o que a equipe fez é mantido" || echo "novo")
Conta     $NOME_CONTA, com acesso só a este banco
Endereço  $URL
Sem e-mail ainda:${FALTAM:- ninguém}

Painel ligado. Drive, publicações automáticas, Claude, e-mail e cobrança desligados.
Sem planilha, sem ZapSign e sem chave do escritório. O serviço de produção não é alterado.
No projeto, só ativa as APIs que faltarem e dá à conta de teste acesso ao banco de teste.
TXT
[ "$ACAO" != plano ] || exit 0
case ";$EQUIPE" in *";gilmar="*@*) ;; *) echo; echo "Falta o e-mail do Gilmar em TEAM_EMAILS: só ele configura o painel."; exit 1 ;; esac
[ -z "$REPETIDOS" ] || { echo; echo "Há e-mail repetido em TEAM_EMAILS. Cada pessoa precisa do seu."; exit 1; }
echo; confirmar "Continuar? (s/N)" s

passo "APIs"
g services enable run.googleapis.com cloudbuild.googleapis.com artifactregistry.googleapis.com \
  firestore.googleapis.com firebaserules.googleapis.com iam.googleapis.com

passo "Conta de teste"
if [ -z "$TEM_CONTA" ]; then
  g iam service-accounts create "$NOME_CONTA" --display-name="Barreto Flow: ambiente de teste"
  sleep 10
fi

passo "Banco de teste"
if [ -z "$BANCO_EM" ]; then
  g firestore databases create --database="$BANCO" --location="$REGIAO" --edition=standard --type=firestore-native
fi
bash scripts/regras-firestore.sh "$PROJETO" "$BANCO"
g projects add-iam-policy-binding "$PROJETO" --member="serviceAccount:$CONTA" \
  --role=roles/datastore.user --condition="$SO_ESTE_BANCO" >/dev/null

passo "Serviço de teste (a construção leva alguns minutos)"
VARS=("AMBIENTE_TESTE=true" "PAINEL_ENABLED=true" "FIRESTORE_PROJECT_ID=$PROJETO" "FIRESTORE_DATABASE_ID=$BANCO"
  "FIREBASE_PROJECT_ID=$PROJETO" "TEAM_EMAILS=$EQUIPE" "APP_URL=$URL" "CLOUD_RUN_REGION=$REGIAO")
juntar_vars() { local IFS='~'; echo "$*"; }
# --set-env-vars troca a lista inteira: variável posta à mão neste serviço some.
g run deploy "$SERVICO" --source=. --region="$REGIAO" --service-account="$CONTA" --allow-unauthenticated \
  --min-instances=0 --max-instances=1 --cpu=1 --memory=1Gi --timeout=300 \
  --set-env-vars="^~^$(juntar_vars "${VARS[@]}")"

passo "Conferência"
conferir
cat <<TXT

Pronto: $URL
Falta um passo, no navegador: Firebase Console > Authentication > Settings > Authorized domains > Add domain:
  $DOMINIO
Sem isso, o login com o Google é recusado no ambiente de teste.
TXT
