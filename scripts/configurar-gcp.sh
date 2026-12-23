#!/usr/bin/env bash
# Prepara o Google Cloud para o painel de tarefas. Rode no Cloud Shell:
#   bash scripts/configurar-gcp.sh            mostra o plano e pergunta antes
#   bash scripts/configurar-gcp.sh --sim      não pergunta
# Pode rodar de novo: o que já existe é mantido. Não apaga nada.
set -euo pipefail

PROJETO="${PROJETO:-gen-lang-client-0925403191}"
SERVICO="${SERVICO:-barreto-flow-git}"
REGIAO="${REGIAO:-europe-west1}"          # região do serviço Cloud Run
LOCAL_BANCO="${LOCAL_BANCO:-$REGIAO}"     # não dá para mudar depois de criado
BANCO="${BANCO:-barreto-flow}"
SEGREDOS=(GEMINI_API_KEY ZAPSIGN_API_TOKEN APPS_SCRIPT_SECRET ANTHROPIC_API_KEY DRIVE_OAUTH_CLIENT_SECRET DRIVE_OAUTH_REFRESH_TOKEN)

g() { gcloud --project="$PROJETO" --quiet "$@"; }
passo() { printf '\n== %s\n' "$*"; }

command -v python3 >/dev/null || { echo "Falta python3."; exit 1; }
ESTADO="$(mktemp)"; trap 'rm -f "$ESTADO"' EXIT; chmod 600 "$ESTADO"
g run services describe "$SERVICO" --region="$REGIAO" --format=json > "$ESTADO"

ler() { # ler conta | url | texto NOME | tipo NOME
  python3 - "$ESTADO" "$@" <<'PY'
import json, sys
s = json.load(open(sys.argv[1])); q = sys.argv[2:]
spec = s["spec"]["template"]["spec"]; env = {e["name"]: e for e in spec["containers"][0].get("env", [])}
if q[0] == "conta": print(spec.get("serviceAccountName", ""), end="")
elif q[0] == "url": print(s["status"]["url"], end="")
elif q[0] == "texto": sys.stdout.write(env.get(q[1], {}).get("value", ""))
else:
    e = env.get(q[1]); print("ausente" if e is None else "segredo" if "valueFrom" in e else "texto", end="")
PY
}

CONTA="$(ler conta)"
[ -n "$CONTA" ] || CONTA="$(g projects describe "$PROJETO" --format='value(projectNumber)')-compute@developer.gserviceaccount.com"
URL="$(ler url)"
AGENDADOR="flow-agendador@${PROJETO}.iam.gserviceaccount.com"

EQUIPE="${TEAM_EMAILS:-$(ler texto TEAM_EMAILS)}"
if [ -z "$EQUIPE" ]; then
  echo "E-mail Google de cada pessoa (Enter pula; dá para completar depois na tela Equipe):"
  for id in gilmar paulo luis carlos paulo_filho cleide laura; do
    read -rp "  $id: " e; [ -z "$e" ] || EQUIPE+="${EQUIPE:+;}$id=$e"
  done
fi
case ";$EQUIPE" in *";gilmar="*@*) ;; *) echo "O e-mail do Gilmar é obrigatório: só ele configura o painel."; exit 1 ;; esac

cat <<TXT

Projeto  $PROJETO
Serviço  $SERVICO ($REGIAO)  $URL
Conta    $CONTA

Vou:
 1. ativar Firestore, Secret Manager, Scheduler, Drive e Sheets;
 2. criar o banco "$BANCO" em $LOCAL_BANCO, com proteção contra exclusão,
    recuperação de 7 dias e cópia diária guardada por 4 semanas;
 3. mover as chaves do serviço para o Secret Manager;
 4. ligar o painel de tarefas e a rotina diária das 7h12.
Drive, publicações, Claude, e-mail e cobrança continuam desligados.
TXT
if [ "${1:-}" != "--sim" ]; then read -rp "Continuar? (s/N) " r; [[ "$r" =~ ^[sS]$ ]] || exit 0; fi

passo "APIs"
g services enable run.googleapis.com firestore.googleapis.com secretmanager.googleapis.com \
  cloudscheduler.googleapis.com drive.googleapis.com sheets.googleapis.com

passo "Banco"
if ! g firestore databases describe --database="$BANCO" >/dev/null 2>&1; then
  g firestore databases create --database="$BANCO" --location="$LOCAL_BANCO" --edition=standard \
    --type=firestore-native --delete-protection --enable-pitr
fi
if [ -z "$(g firestore backups schedules list --database="$BANCO" --format='value(name)')" ]; then
  g firestore backups schedules create --database="$BANCO" --recurrence=daily --retention=4w
fi
g projects add-iam-policy-binding "$PROJETO" --member="serviceAccount:$CONTA" \
  --role=roles/datastore.user --condition=None >/dev/null

passo "Chaves"
TIRAR=(); POR=()
for nome in "${SEGREDOS[@]}"; do
  [ "$(ler tipo "$nome")" = texto ] || continue
  valor="$(ler texto "$nome"; printf x)"; valor="${valor%x}"
  [ -n "$valor" ] || continue
  g secrets describe "$nome" >/dev/null 2>&1 || g secrets create "$nome" --replication-policy=automatic
  # O valor vai pela entrada padrão: não aparece na tela nem na lista de processos.
  printf '%s' "$valor" | g secrets versions add "$nome" --data-file=- >/dev/null
  unset valor
  g secrets add-iam-policy-binding "$nome" --member="serviceAccount:$CONTA" \
    --role=roles/secretmanager.secretAccessor >/dev/null
  TIRAR+=("$nome"); POR+=("$nome=$nome:latest"); echo "  $nome"
done

passo "Serviço"
juntar() { local IFS=,; echo "$*"; }
EXTRA=()
if [ ${#POR[@]} -gt 0 ]; then
  EXTRA=(--remove-env-vars="$(juntar "${TIRAR[@]}")" --update-secrets="$(juntar "${POR[@]}")")
fi
# Se a revisão nova não subir, o Cloud Run mantém a atual atendendo.
g run services update "$SERVICO" --region="$REGIAO" --min-instances=1 \
  --update-env-vars="^@@^PAINEL_ENABLED=true@@FIRESTORE_DATABASE_ID=$BANCO@@FIRESTORE_PROJECT_ID=$PROJETO@@TEAM_EMAILS=$EQUIPE@@APP_URL=$URL@@SCHEDULER_AUDIENCE=$URL@@SCHEDULER_SERVICE_ACCOUNT=$AGENDADOR" \
  ${EXTRA[@]+"${EXTRA[@]}"}

passo "Rotina diária"
g iam service-accounts describe "$AGENDADOR" >/dev/null 2>&1 || {
  g iam service-accounts create flow-agendador --display-name="Barreto Flow: rotina diária"
  sleep 10
}
ACAO=create; g scheduler jobs describe flow-diario --location="$REGIAO" >/dev/null 2>&1 && ACAO=update
g scheduler jobs "$ACAO" http flow-diario --location="$REGIAO" --schedule="12 7 * * *" \
  --time-zone=America/Sao_Paulo --uri="$URL/api/jobs/diario" --http-method=POST \
  --oidc-service-account-email="$AGENDADOR" --oidc-token-audience="$URL" \
  --attempt-deadline=300s --max-retry-attempts=3 >/dev/null

passo "Conferência"
curl -fsS --max-time 30 "$URL/api/health"; echo
echo "Pronto: $URL"
echo "Tire de AUTHORIZED_EMAILS quem só faz tarefas: aquela lista ainda libera honorários para quem não está na equipe."
