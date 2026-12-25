#!/usr/bin/env bash
# Prepara o Google Cloud para o painel de tarefas, em São Paulo.
#   bash scripts/configurar-gcp.sh --plano    só lê e mostra o plano
#   bash scripts/configurar-gcp.sh            mostra o plano e pergunta antes
#   bash scripts/configurar-gcp.sh --sim      não pergunta
# A produção é REGIAO (southamerica-east1). O painel só liga com PAINEL=true; sem
# isso, fica como está. ORIGEM é o serviço antigo, que só redireciona: é lido
# apenas se não houver serviço em REGIAO. Pode rodar de novo. Não apaga nada.
set -euo pipefail

PROJETO="${PROJETO:-gen-lang-client-0925403191}"
SERVICO="${SERVICO:-barreto-flow-git}"
REGIAO="${REGIAO:-southamerica-east1}"    # produção
ORIGEM="${ORIGEM:-europe-west1}"          # serviço antigo: só leitura, nunca publicação
LOCAL_BANCO="${LOCAL_BANCO:-$REGIAO}"     # não dá para mudar depois de criado
BANCO="${BANCO:-barreto-flow}"
SEGREDOS=(GEMINI_API_KEY ZAPSIGN_API_TOKEN APPS_SCRIPT_SECRET ANTHROPIC_API_KEY DRIVE_OAUTH_CLIENT_SECRET DRIVE_OAUTH_REFRESH_TOKEN)

# Com login por token, a cota cairia no projeto de quem emitiu o token.
export CLOUDSDK_BILLING_QUOTA_PROJECT="$PROJETO"
g() { gcloud --project="$PROJETO" --quiet "$@"; }
passo() { printf '\n== %s\n' "$*"; }

command -v python3 >/dev/null || { echo "Falta python3."; exit 1; }
if [ "$REGIAO" = "$ORIGEM" ]; then
  echo "$ORIGEM só redireciona. A produção é em southamerica-east1."; exit 1
fi
umask 077
TMP="$(mktemp -d)"; trap 'rm -rf "$TMP"' EXIT
ESTADO="$TMP/servico.json"
# Lista em vez de describe: erro de permissão ou de rede para o script, e não
# passa por "o serviço não existe".
EXISTE="$(g run services list --region="$REGIAO" --filter="metadata.name=$SERVICO" --format='value(metadata.name)')"
if [ -n "$EXISTE" ]; then FONTE="$REGIAO"; else FONTE="$ORIGEM"; fi
g run services describe "$SERVICO" --region="$FONTE" --format=json > "$ESTADO"

ler() { # ler conta | texto NOME | tipo NOME
  python3 - "$ESTADO" "$@" <<'PY'
import json, sys
s = json.load(open(sys.argv[1])); q = sys.argv[2:]
spec = s["spec"]["template"]["spec"]; env = {e["name"]: e for e in spec["containers"][0].get("env", [])}
if q[0] == "conta": print(spec.get("serviceAccountName", ""), end="")
elif q[0] == "texto": sys.stdout.write(env.get(q[1], {}).get("value", ""))
else:
    e = env.get(q[1]); print("ausente" if e is None else "segredo" if "valueFrom" in e else "texto", end="")
PY
}

PAINEL="${PAINEL:-$([ -z "$EXISTE" ] || ler texto PAINEL_ENABLED)}"
[ "$PAINEL" = true ] || PAINEL=false

NUMERO="$(g projects describe "$PROJETO" --format='value(projectNumber)')"
CONTA="$(ler conta)"
[ -n "$CONTA" ] || CONTA="${NUMERO}-compute@developer.gserviceaccount.com"
URL="https://${SERVICO}-${NUMERO}.${REGIAO}.run.app"
AGENDADOR="flow-agendador@${PROJETO}.iam.gserviceaccount.com"

EQUIPE="${TEAM_EMAILS:-$(ler texto TEAM_EMAILS)}"
if [ -z "$EQUIPE" ] && [ -t 0 ]; then
  echo "E-mail Google de cada pessoa (Enter pula; dá para completar depois na tela Equipe):"
  for id in gilmar paulo luis carlos paulo_filho cleide laura; do
    read -rp "  $id: " e; [ -z "$e" ] || EQUIPE+="${EQUIPE:+;}$id=$e"
  done
fi
case ";$EQUIPE" in *";gilmar="*@*) ;; *) echo "O e-mail do Gilmar é obrigatório: só ele configura o painel."; exit 1 ;; esac

FALTAM=""
for id in gilmar paulo luis carlos paulo_filho cleide laura; do
  case ";$EQUIPE" in *";$id="*@*) ;; *) FALTAM+=" $id" ;; esac
done
REPETIDOS="$(printf '%s' "$EQUIPE" | tr ';' '\n' | sed 's/^[^=]*=//' | tr '[:upper:]' '[:lower:]' | sort | uniq -d)"
[ -z "$REPETIDOS" ] || { echo "Há e-mail repetido em TEAM_EMAILS. Cada pessoa precisa do seu."; exit 1; }
BANCO_EM="$(g firestore databases list --format='value(name.basename(),locationId)' | awk -v b="$BANCO" '$1==b{print $2}')"
if [ -n "$BANCO_EM" ] && [ "$BANCO_EM" != "$LOCAL_BANCO" ]; then
  echo "O banco $BANCO já existe em $BANCO_EM, e a região não muda. Use outro nome em BANCO."; exit 1
fi

cat <<TXT

Projeto  $PROJETO
Serviço  $SERVICO ($REGIAO)  $URL
Conta    $CONTA
Origem   $([ -n "$EXISTE" ] && echo "o serviço já existe em $REGIAO; será atualizado" || echo "cópia do serviço de $ORIGEM, que não será alterado")
Sem e-mail ainda:${FALTAM:- ninguém}

Vou:
 1. ativar Firestore, Secret Manager, Scheduler, Drive e Sheets;
 2. criar o banco "$BANCO" em $LOCAL_BANCO, com proteção contra exclusão,
    acesso direto negado, recuperação de 7 dias e cópia diária por 4 semanas;
 3. guardar as chaves no Secret Manager;
 4. atualizar o serviço de $REGIAO com o painel $([ "$PAINEL" = true ] && echo "LIGADO e a rotina das 7h12" || echo "desligado (para ligar: PAINEL=true)").
Drive, publicações, Claude, e-mail e cobrança continuam desligados.
TXT
[ "${1:-}" != "--plano" ] || exit 0
if [ "${1:-}" != "--sim" ]; then read -rp "Continuar? (s/N) " r; [[ "$r" =~ ^[sS]$ ]] || exit 0; fi

passo "APIs"
g services enable run.googleapis.com firestore.googleapis.com secretmanager.googleapis.com \
  cloudscheduler.googleapis.com drive.googleapis.com sheets.googleapis.com firebaserules.googleapis.com

passo "Banco"
if [ -z "$BANCO_EM" ]; then
  g firestore databases create --database="$BANCO" --location="$LOCAL_BANCO" --edition=standard \
    --type=firestore-native --delete-protection --enable-pitr
fi
bash "$(dirname "$0")/regras-firestore.sh" "$PROJETO" "$BANCO"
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
VARS=("PAINEL_ENABLED=$PAINEL" "FIRESTORE_DATABASE_ID=$BANCO" "FIRESTORE_PROJECT_ID=$PROJETO" "TEAM_EMAILS=$EQUIPE"
  "APP_URL=$URL" "CLOUD_RUN_REGION=$REGIAO" "SCHEDULER_AUDIENCE=$URL" "SCHEDULER_SERVICE_ACCOUNT=$AGENDADOR")
if [ -n "$EXISTE" ]; then
  # Se a revisão nova não subir, o Cloud Run mantém a atual atendendo.
  juntar_vars() { local IFS='~'; echo "$*"; }
  g run services update "$SERVICO" --region="$REGIAO" --update-env-vars="^~^$(juntar_vars "${VARS[@]}")" \
    ${EXTRA[@]+"${EXTRA[@]}"}
else
  # Mesma imagem, conta, memória e verificações da origem. As chaves entram só
  # como referência ao Secret Manager e as integrações nascem desligadas.
  python3 - "$ESTADO" "$REGIAO" "$(juntar ${TIRAR[@]+"${TIRAR[@]}"})" "${VARS[@]}" > "$TMP/novo.json" <<'PY'
import json, sys
s = json.load(open(sys.argv[1])); regiao = sys.argv[2]
segredos = [x for x in sys.argv[3].split(",") if x]
novas = dict(v.split("=", 1) for v in sys.argv[4:])
novas.update({k: "false" for k in ("FLOW_DRIVE_ENABLED", "DJEN_ENABLED", "EMAIL_RESUMO", "COBRANCA_TAREFAS")})
spec = s["spec"]["template"]["spec"]; c = spec["containers"][0]
fora = set(novas) | set(segredos) | {"REDIRECIONAR_PARA", "PAINEL_DEMO"}
c["env"] = [e for e in c.get("env", []) if e["name"] not in fora]
c["env"] += [{"name": k, "value": v} for k, v in novas.items()]
c["env"] += [{"name": k, "valueFrom": {"secretKeyRef": {"name": k, "key": "latest"}}} for k in segredos]
def manter(d, nomes): return {k: v for k, v in (d or {}).items() if k in nomes}
modelo = manter(s["spec"]["template"]["metadata"].get("annotations"), {
    "autoscaling.knative.dev/maxScale", "autoscaling.knative.dev/minScale", "run.googleapis.com/cpu-throttling",
    "run.googleapis.com/startup-cpu-boost", "run.googleapis.com/execution-environment"})
modelo["autoscaling.knative.dev/minScale"] = "1"
print(json.dumps({
    "apiVersion": "serving.knative.dev/v1", "kind": "Service",
    "metadata": {"name": s["metadata"]["name"], "labels": {"cloud.googleapis.com/location": regiao},
                 "annotations": manter(s["metadata"].get("annotations"), {
                     "run.googleapis.com/ingress", "run.googleapis.com/invoker-iam-disabled"})},
    "spec": {"template": {"metadata": {"annotations": modelo}, "spec": spec},
             "traffic": [{"latestRevision": True, "percent": 100}]}}))
PY
  g run services replace "$TMP/novo.json" --region="$REGIAO"
  # Público na borda, como a origem: quem barra o acesso é o login do app.
  g run services add-iam-policy-binding "$SERVICO" --region="$REGIAO" \
    --member=allUsers --role=roles/run.invoker >/dev/null
fi

# Com o painel desligado, o endereço da rotina não existe.
if [ "$PAINEL" = true ]; then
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
fi

passo "Conferência"
curl -fsS --max-time 30 "$URL/api/health"; echo
echo "Pronto: $URL"
echo "Confira em Firebase Console > Authentication > Settings > Authorized domains se consta ${URL#https://}"
