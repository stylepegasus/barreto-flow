#!/usr/bin/env bash
# Cria a conta que o plugin usa para consultar o Google Cloud e o Firebase.
# Ela não abre documento do Firestore, valor de segredo nem lista de usuários.
#   bash plugins/barreto-google/scripts/criar-acesso.sh --plano    mostra o plano e para
#   bash plugins/barreto-google/scripts/criar-acesso.sh            cria ou atualiza; pergunta antes
#   bash plugins/barreto-google/scripts/criar-acesso.sh --apagar   apaga conta, chaves e papel; pergunta antes
set -euo pipefail

readonly PROJETO=gen-lang-client-0925403191
readonly NOME_CONTA=claude-consulta PAPEL=claudeConsulta
readonly CONTA="$NOME_CONTA@$PROJETO.iam.gserviceaccount.com"
readonly MEMBRO="serviceAccount:$CONTA" PAPEL_COMPLETO="projects/$PROJETO/roles/$PAPEL"
readonly CHAVE="$HOME/claude-consulta.json"
readonly PERMISSOES=(
  serviceusage.services.use
  run.services.list run.revisions.list
  cloudbuild.builds.list
  logging.logEntries.list
  datastore.databases.list datastore.databases.getMetadata
  firebaseauth.configs.get
  firebaserules.releases.list firebaserules.rulesets.get
  secretmanager.secrets.list
)

g() { gcloud --project="$PROJETO" --quiet "$@"; }
confirmar() { # confirmar PERGUNTA RESPOSTA
  local r=""; read -rp "$1 " r || true
  [ "$r" = "$2" ] || { echo "Nada foi feito."; exit 0; }
}

ACAO=criar
case "${1:-}" in
  "") ;;
  --plano|--apagar) ACAO="${1#--}" ;;
  *) echo "Opção desconhecida: $1"; exit 1 ;;
esac

# Listar em vez de descrever: erro de permissão para o script, em vez de passar por "não existe".
TEM_CONTA="$(g iam service-accounts list --filter="email=$CONTA" --format='value(email)')"
# Papel apagado fica 7 dias na lixeira e não pode ser criado de novo com o mesmo nome.
ESTADO_PAPEL="$(g iam roles list --show-deleted --filter="name=$PAPEL_COMPLETO" --format='csv[no-heading](name,deleted)')"

if [ "$ACAO" = apagar ]; then
  confirmar "Apagar a conta $CONTA, as chaves dela e o papel $PAPEL? Digite apagar:" apagar
  if [ -n "$TEM_CONTA" ]; then
    g projects remove-iam-policy-binding "$PROJETO" --member="$MEMBRO" --role="$PAPEL_COMPLETO" --condition=None >/dev/null || true
    g iam service-accounts delete "$CONTA"
  fi
  case "$ESTADO_PAPEL" in ""|*,True) ;; *) g iam roles delete "$PAPEL" --project="$PROJETO" >/dev/null ;; esac
  echo "Pronto. Apague também o segredo de rede no ambiente do Claude."
  exit 0
fi

cat <<TXT
Projeto  $PROJETO
Conta    $CONTA $([ -z "$TEM_CONTA" ] && echo "(será criada)" || echo "(já existe)")
Papel    $PAPEL, só com:
$(printf '         %s\n' "${PERMISSOES[@]}")
Chave    uma nova, em $CHAVE

Não muda o serviço, os bancos nem o login.
TXT
[ "$ACAO" != plano ] || exit 0
[ ! -e "$CHAVE" ] || { echo "Já existe $CHAVE. Use essa chave ou apague o arquivo antes."; exit 1; }
confirmar "Criar? Digite sim:" sim

LISTA="$(IFS=,; echo "${PERMISSOES[*]}")"
case "$ESTADO_PAPEL" in
  "") g iam roles create "$PAPEL" --title="Claude: consulta" --permissions="$LISTA" --stage=GA >/dev/null ;;
  *,True) g iam roles undelete "$PAPEL" >/dev/null; g iam roles update "$PAPEL" --permissions="$LISTA" >/dev/null ;;
  *) g iam roles update "$PAPEL" --permissions="$LISTA" >/dev/null ;;
esac
if [ -z "$TEM_CONTA" ]; then
  g iam service-accounts create "$NOME_CONTA" --display-name="Claude: consulta do Barreto Flow"
fi
# A conta recém-criada pode levar alguns segundos para ser reconhecida.
for tentativa in 1 2 3 4 5 6; do
  if g projects add-iam-policy-binding "$PROJETO" --member="$MEMBRO" --role="$PAPEL_COMPLETO" --condition=None >/dev/null; then break; fi
  [ "$tentativa" -lt 6 ] || { echo "O Google não aceitou a permissão. Rode o script de novo em um minuto."; exit 1; }
  sleep 10
done
(umask 077; g iam service-accounts keys create "$CHAVE" --iam-account="$CONTA")

cat <<TXT

Conta pronta. Falta entregar a chave ao Claude:
1. Mostre a chave:   cat $CHAVE
2. Cole o conteúdo inteiro no segredo de rede do ambiente (docs/PLUGIN-GOOGLE.md, passo 2).
   Nunca na conversa, em e-mail ou no repositório.
3. Apague o arquivo:  rm $CHAVE
TXT
