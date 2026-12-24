#!/usr/bin/env bash
# Grava firestore.rules (negação total) em UM banco e confere que o acesso
# direto, sem login, é recusado. Cada banco tem as suas regras: criar o banco
# não basta. Uso: bash scripts/regras-firestore.sh PROJETO BANCO
set -euo pipefail
cd "$(dirname "$0")/.."
[ $# -eq 2 ] || { echo "Uso: bash scripts/regras-firestore.sh PROJETO BANCO"; exit 1; }
export FLOW_TOKEN FLOW_NUMERO
FLOW_NUMERO="$(gcloud projects describe "$1" --format='value(projectNumber)')"
FLOW_TOKEN="$(gcloud auth print-access-token)"
python3 - "$1" "$2" firestore.rules <<'PY'
import json, os, sys, time, urllib.error, urllib.request
projeto, banco, arquivo = sys.argv[1:]
BASE = f"https://firebaserules.googleapis.com/v1/projects/{projeto}"
NOME = f"projects/{projeto}/releases/cloud.firestore/{banco}"
regras = open(arquivo, encoding="utf-8").read()
if "allow read, write: if false;" not in regras or regras.count("allow ") != 1:
    sys.exit(f"{arquivo} não é negação total. Nada foi gravado.")

def pedir(metodo, url, corpo=None, login=True):
    h = {"Content-Type": "application/json"}
    if login: h |= {"Authorization": "Bearer " + os.environ["FLOW_TOKEN"], "x-goog-user-project": projeto}
    r = urllib.request.Request(url, json.dumps(corpo).encode() if corpo else None, h, method=metodo)
    try:
        with urllib.request.urlopen(r, timeout=30) as x: return x.status, json.load(x)
    except urllib.error.HTTPError as e:
        return e.code, e.read().decode(errors="replace")[:300]

def exigir(resposta, oque):
    if resposta[0] != 200: sys.exit(f"{oque}: HTTP {resposta[0]}. {resposta[1]}")
    return resposta[1]

conjunto = exigir(pedir("POST", BASE + "/rulesets", {
    "source": {"files": [{"name": "firestore.rules", "content": regras}]},
    "attachment_point": f"firestore.googleapis.com/projects/{os.environ['FLOW_NUMERO']}/databases/{banco}",
}), "As regras não foram aceitas")["name"]
destino = f"{BASE}/releases/cloud.firestore/{banco}"
r = pedir("PATCH", destino, {"release": {"name": NOME, "rulesetName": conjunto}})
if r[0] == 404: r = pedir("POST", BASE + "/releases", {"name": NOME, "rulesetName": conjunto})
exigir(r, "As regras não foram publicadas")
if exigir(pedir("GET", destino), "As regras não foram lidas de volta").get("rulesetName") != conjunto:
    sys.exit("O banco não ficou com as regras enviadas.")

leitura = f"https://firestore.googleapis.com/v1/projects/{projeto}/databases/{banco}/documents/usuarios?pageSize=1"
for _ in range(12):
    codigo = pedir("GET", leitura, login=False)[0]
    if codigo in (401, 403): break
    time.sleep(5)
else:
    sys.exit(f"PARE: a leitura direta do banco {banco}, sem login, respondeu {codigo}. Esperado: 403.")
print(f"  {banco}: acesso direto negado (HTTP {codigo})")
PY
