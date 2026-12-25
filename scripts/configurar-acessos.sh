#!/usr/bin/env bash
# Diz à produção de quem é cada e-mail (TEAM_EMAILS). Antes, no terminal:
#   export TEAM_EMAILS='gilmar=;paulo=;luis=;carlos=;paulo_filho=;cleide=;laura='
#   bash scripts/configurar-acessos.sh             só lê, compara e mostra o plano
#   bash scripts/configurar-acessos.sh --aplicar   grava; pede para digitar "aplicar"
# Sem terminal interativo, a confirmação é CONFIRMO=aplicar.
# Só grava TEAM_EMAILS. Não altera AUTHORIZED_EMAILS, não liga o painel nem a
# cobrança, não mexe em gatilho e não toca em outra região.
set -euo pipefail
readonly PROJETO=gen-lang-client-0925403191 REGIAO=southamerica-east1 SERVICO=barreto-flow-git

APLICAR=nao
case "${1:-}" in
  "") ;;
  --aplicar) APLICAR=sim ;;
  *) echo "Opção desconhecida: $1"; exit 1 ;;
esac
command -v python3 >/dev/null || { echo "Falta python3."; exit 1; }
[ -n "${TEAM_EMAILS:-}" ] || { echo "Defina TEAM_EMAILS neste terminal. O formato está no começo deste arquivo."; exit 1; }
export TEAM_EMAILS

# Com login por token, a cota cairia no projeto de quem emitiu o token.
export CLOUDSDK_BILLING_QUOTA_PROJECT="$PROJETO"
g() { gcloud --project="$PROJETO" --quiet "$@"; }
umask 077
TMP="$(mktemp -d)"; trap 'rm -rf "$TMP"' EXIT
foto() { g run services describe "$SERVICO" --region="$REGIAO" --format=json > "$TMP/$1.json"; }
foto antes

SEGREDO="$(python3 - "$TMP/antes.json" <<'PY'
import json, sys
env = json.load(open(sys.argv[1]))["spec"]["template"]["spec"]["containers"][0].get("env", [])
r = next((e.get("valueFrom", {}).get("secretKeyRef") for e in env if e["name"] == "AUTHORIZED_EMAILS"), None)
print(f"{r['name']} {r.get('key', 'latest')}" if r else "", end="")
PY
)"
: > "$TMP/lista"
if [ -n "$SEGREDO" ]; then g secrets versions access "${SEGREDO#* }" --secret="${SEGREDO% *}" > "$TMP/lista"; fi

# Sai com 0 (gravar), 3 (já está assim) ou 1 (parar). E-mail só aparece mascarado.
python3 - "$TMP" <<'PY' && SITUACAO=0 || SITUACAO=$?
import json, os, re, sys
PESSOAS = ["gilmar", "paulo", "luis", "carlos", "paulo_filho", "cleide", "laura"]
HONORARIOS = PESSOAS[:3]
tmp = sys.argv[1]
s = json.load(open(f"{tmp}/antes.json"))
env = {e["name"]: e for e in s["spec"]["template"]["spec"]["containers"][0].get("env", [])}
valor = lambda n: env.get(n, {}).get("value", "")
mascara = lambda e: e[:2] + "***@" + e.split("@")[1]
erros = []

equipe = {}
for par in filter(None, (x.strip() for x in re.split(r"[;\n,]+", os.environ["TEAM_EMAILS"]))):
    id_, _, email = (x.strip().lower() for x in par.partition("="))
    if id_ not in PESSOAS: erros.append(f"TEAM_EMAILS: use só {', '.join(PESSOAS)} antes do sinal de igual")
    elif id_ in equipe: erros.append(f"TEAM_EMAILS: {id_} aparece mais de uma vez")
    elif not re.fullmatch(r"[a-z0-9._%+-]+@[a-z0-9.-]+\.[a-z]{2,}", email): erros.append(f"TEAM_EMAILS: e-mail de {id_} vazio ou inválido")
    elif email in equipe.values(): erros.append(f"TEAM_EMAILS: {id_} repete o e-mail de outra pessoa")
    else: equipe[id_] = email
if not erros: erros += [f"TEAM_EMAILS: falta {p}" for p in PESSOAS if p not in equipe]

bruta = open(f"{tmp}/lista").read() or valor("AUTHORIZED_EMAILS")
lista = {e.lower() for e in re.split(r"[\s,;]+", bruta) if "@" in e}
print("Pessoa        E-mail                      Honorários  Em AUTHORIZED_EMAILS")
for p in PESSOAS:
    if p in equipe:
        print(f"{p:<13} {mascara(equipe[p]):<27} {'sim' if p in HONORARIOS else 'não':<11} {'sim' if equipe[p] in lista else 'não'}")
faltam = [p for p in HONORARIOS if p in equipe and equipe[p] not in lista]
sobram = lista - {equipe[p] for p in HONORARIOS if p in equipe}
if not erros:
    if faltam: erros.append(f"AUTHORIZED_EMAILS não tem: {', '.join(faltam)}")
    if sobram: erros.append(f"AUTHORIZED_EMAILS tem conta além de Gilmar, Paulo e Luis: {', '.join(sorted(map(mascara, sobram)))}")
for n in ("PAINEL_ENABLED", "COBRANCA_TAREFAS"):
    if valor(n) == "true": erros.append(f"{n} está ligado, e deveria estar desligado")
if "valueFrom" in env.get("TEAM_EMAILS", {}): erros.append("TEAM_EMAILS está no Secret Manager; este script só grava variável comum")
if not any(t.get("latestRevision") and t.get("percent") == 100 for t in s.get("status", {}).get("traffic", [])):
    erros.append("o tráfego não está na última revisão; a mudança não iria ao ar")

if erros:
    print("\nPARE. Nada foi alterado:")
    for e in dict.fromkeys(erros): print(f"  - {e}")
    sys.exit(1)
novo = ";".join(f"{p}={equipe[p]}" for p in PESSOAS)
open(f"{tmp}/novo", "w").write(novo)
print(f"\nAUTHORIZED_EMAILS: certa, só Gilmar, Paulo e Luis. Não será alterada.")
print("PAINEL_ENABLED e COBRANCA_TAREFAS: desligados. Não serão alterados.")
if valor("TEAM_EMAILS") == novo:
    print("TEAM_EMAILS: já está assim. Nada a fazer."); sys.exit(3)
print(f"TEAM_EMAILS: {'será trocada' if valor('TEAM_EMAILS') else 'será criada'} com as sete pessoas. É a única mudança.")
PY
[ "$SITUACAO" -ne 1 ] || exit 1

LIGADOS="$(g builds triggers list --region=europe-west1 --filter='NOT disabled=true' --format='value(name)')"
if [ -z "$LIGADOS" ]; then echo "Gatilho antigo (europe-west1): desativado."; else echo "ATENÇÃO: há gatilho ativo em europe-west1: $LIGADOS. Este script não mexe nele."; fi
[ "$SITUACAO" -eq 0 ] || exit 0
if [ "$APLICAR" = nao ]; then echo; echo "Só leitura. Para gravar: bash scripts/configurar-acessos.sh --aplicar"; exit 0; fi

R="${CONFIRMO:-}"
if [ -z "$R" ] && [ -t 0 ]; then read -rp 'Digite "aplicar" para gravar TEAM_EMAILS na produção: ' R || true; fi
[ "$R" = aplicar ] || { echo "Sem confirmação. Nada foi alterado."; exit 1; }

g run services update "$SERVICO" --region="$REGIAO" --update-env-vars="^~^TEAM_EMAILS=$(cat "$TMP/novo")" ||
  { echo "A nova revisão não subiu. A anterior continua no ar."; exit 1; }
foto depois

echo; FALHAS=0
python3 - "$TMP" <<'PY' || FALHAS=1
import json, sys
def ler(n):
    s = json.load(open(f"{sys.argv[1]}/{n}.json")); c = s["spec"]["template"]["spec"]["containers"][0]
    return {e["name"]: e for e in c.get("env", [])}, c["image"], s
(a, img_a, sa), (d, img_d, sd) = ler("antes"), ler("depois")
certo = d.get("TEAM_EMAILS", {}).get("value") == open(f"{sys.argv[1]}/novo").read()
a.pop("TEAM_EMAILS", None); d.pop("TEAM_EMAILS", None)
for ok, t in ((certo, "TEAM_EMAILS gravada"), (a == d, "demais variáveis iguais"), (img_a == img_d, "mesma versão do site")):
    print(("OK     " if ok else "FALHA  ") + t); certo = certo and ok
print("Revisão anterior:", sa["status"].get("latestReadyRevisionName"), "| atual:", sd["status"].get("latestReadyRevisionName"))
sys.exit(0 if certo else 1)
PY
URL="https://$SERVICO-$(g projects describe "$PROJETO" --format='value(projectNumber)').$REGIAO.run.app"
while read -r caminho esperado texto; do
  cod="$(curl -s -o /dev/null -w '%{http_code}' --max-time 60 "$URL$caminho" || true)"
  if [ "$cod" = "$esperado" ]; then echo "OK     $texto"; else echo "FALHA  $texto (respondeu $cod, esperado $esperado)"; FALHAS=1; fi
done <<'LISTA'
/api/health 200 site no ar
/api/processos 401 processos fechado sem login
/api/workspace/status 401 honorários fechado sem login
/api/flow/painel 404 painel de tarefas desligado
LISTA
echo
if grep -q '"TEAM_EMAILS"' "$TMP/antes.json"; then echo "Para desfazer: rode de novo com o TEAM_EMAILS anterior."
else echo "Para desfazer: gcloud run services update $SERVICO --region=$REGIAO --project=$PROJETO --remove-env-vars=TEAM_EMAILS"; fi
exit "$FALHAS"
