# Mudança para São Paulo (`southamerica-east1`)

O Cloud Run não troca um serviço de região. O caminho é criar um segundo serviço em São Paulo, testar e só então redirecionar o endereço antigo. O serviço da Europa continua ligado como reserva.

Os honorários ficam na planilha e o Firestore do painel nasce em São Paulo. Não há dado para migrar.

## 0. Antes

1. Este código precisa estar na `main` e publicado na Europa: a cópia usa a mesma imagem. Lá nada muda, porque o painel e o redirecionamento seguem desligados.
2. Defina os e-mails no Cloud Shell. Não grave em arquivo do repositório.

```bash
export TEAM_EMAILS='gilmar=;paulo=;luis=;carlos=;paulo_filho=;cleide=;laura='
```

## 1. Criar São Paulo (não altera a Europa)

Primeiro só o plano, depois a execução. O banco de teste é separado do definitivo.

```bash
BANCO=barreto-flow-teste bash scripts/configurar-gcp.sh --plano
```

```bash
BANCO=barreto-flow-teste bash scripts/configurar-gcp.sh
```

No Firebase Console, em Authentication → Settings → Authorized domains, **inclua** os dois endereços do serviço novo. Sem isso o login falha.

```bash
gcloud run services describe barreto-flow-git --region=southamerica-east1 --format='value(status.url,metadata.annotations."run.googleapis.com/urls")'
```

## 2. Publicação automática em São Paulo

O gatilho atual só publica na Europa. Sem um segundo gatilho, São Paulo fica desatualizado.

```bash
gcloud builds triggers list --region=southamerica-east1 --format='table(id,name)'
```

```bash
gcloud builds triggers describe ID_DO_GATILHO --region=southamerica-east1 --format=json > /tmp/gatilho.json
```

```bash
python3 - <<'PY'
import json
g = json.load(open('/tmp/gatilho.json'))
for k in ('id', 'createTime', 'resourceName'): g.pop(k, None)
assert g['substitutions'].get('_DEPLOY_REGION') == 'europe-west1', 'Formato diferente do esperado: pare e confira.'
g['name'] = 'barreto-flow-git-sao-paulo'
g['substitutions']['_DEPLOY_REGION'] = 'southamerica-east1'
json.dump(g, open('/tmp/gatilho-sp.json', 'w'), indent=2)
print(json.dumps(g.get('build', {}).get('steps'), indent=2))
PY
```

Confira se o passo de publicação usa `$_DEPLOY_REGION`. Se a região estiver escrita direto no passo, pare.

```bash
gcloud builds triggers import --region=southamerica-east1 --source=/tmp/gatilho-sp.json
```

## 3. Conferir antes do corte

- `/api/health` responde e as sete pessoas entram.
- Honorários aparecem só para Gilmar, Paulo e Luis, com os mesmos números da Europa.
- Uma conta fora do cadastro é recusada.
- A rotina roda: `gcloud scheduler jobs run flow-diario --location=southamerica-east1`.
- Metas, simulador e vínculos manuais do ZapSign ficam guardados em cada navegador e **não passam** para o endereço novo. Anote antes.

## 4. Corte (fora do horário, com a `main` congelada)

Troque o banco de teste pelo definitivo, que nasce vazio:

```bash
BANCO=barreto-flow bash scripts/configurar-gcp.sh
```

Se o Drive de teste estiver ligado, desligue-o até a decisão sobre a pasta real:

```bash
gcloud run services update barreto-flow-git --region=southamerica-east1 --update-env-vars=FLOW_DRIVE_ENABLED=false
```

Guarde a revisão que atende hoje na Europa:

```bash
gcloud run services describe barreto-flow-git --region=europe-west1 --format='value(status.traffic[0].revisionName)' | tee ~/revisao-europa.txt
```

Crie a revisão que redireciona, ainda sem tráfego:

```bash
gcloud run services update barreto-flow-git --region=europe-west1 --no-traffic --tag=corte --update-env-vars=REDIRECIONAR_PARA=https://barreto-flow-git-137290765564.southamerica-east1.run.app
```

Teste. Deve responder `302` com o endereço de São Paulo:

```bash
curl -sI https://corte---barreto-flow-git-ci3amx7gdq-ew.a.run.app/ | grep -iE '^(HTTP|location)'
```

Corte:

```bash
gcloud run services update-traffic barreto-flow-git --region=europe-west1 --to-tags=corte=100
```

Só a abertura da página redireciona. A API e os arquivos da Europa continuam respondendo, então quem está com o app aberto não cai. Cada pessoa entra de novo uma vez no endereço novo.

## 5. Voltar atrás

**Voltar o endereço antigo para a Europa** (vale para novas aberturas, sem publicar nada):

```bash
gcloud run services update-traffic barreto-flow-git --region=europe-west1 --to-revisions="$(cat ~/revisao-europa.txt)=100"
```

A Europa volta só com honorários. As tarefas continuam em São Paulo e no banco; nada se perde.

**Versão ruim em São Paulo** (mantém a região):

```bash
gcloud run revisions list --service=barreto-flow-git --region=southamerica-east1
```

```bash
gcloud run services update-traffic barreto-flow-git --region=southamerica-east1 --to-revisions=REVISAO_BOA=100
```

**Desistir do corte de vez** (a Europa volta a receber as versões novas):

```bash
gcloud run services update barreto-flow-git --region=europe-west1 --no-traffic --remove-env-vars=REDIRECIONAR_PARA
```

```bash
gcloud run services update-traffic barreto-flow-git --region=europe-west1 --to-latest
```

Depois de qualquer `--to-revisions`, o serviço fica preso naquela revisão até um `--to-latest`.

## 6. Depois

Mantenha a Europa ligada por 14 dias. Só então decida desativar o gatilho antigo. Não apague o serviço enquanto alguém usar o endereço antigo: é ele que redireciona.
