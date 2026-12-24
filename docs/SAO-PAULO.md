# Produção em São Paulo (`southamerica-east1`)

A mudança foi feita. A produção é o serviço `barreto-flow-git` em `southamerica-east1`. Todo comando de publicação usa `--region=southamerica-east1`.

| Item | Situação |
|---|---|
| Endereço oficial | `https://barreto-flow-git-137290765564.southamerica-east1.run.app` |
| Endereço equivalente | `https://barreto-flow-git-ci3amx7gdq-rj.a.run.app` |
| Endereço antigo (`europe-west1`) | só redireciona (`302`), temporário; não recebe versão nova |
| Gatilho automático da `main` | desativado: juntar na `main` **não** publica |
| Painel de tarefas e cobrança | `PAINEL_ENABLED` e `COBRANCA_TAREFAS` desligados até a validação da equipe |

## 1. Publicar

Sempre de uma cópia limpa da `main`:

```bash
git clone --depth=1 --branch=main https://github.com/stylepegasus/barreto-flow.git && cd barreto-flow
```

Suba sem tráfego. Quem está usando não percebe:

```bash
gcloud run deploy barreto-flow-git --source=. --region=southamerica-east1 --no-traffic --tag=teste
```

Variáveis, segredos, conta de serviço e memória continuam os da revisão atual. Confira a revisão de teste:

```bash
curl -fsS https://teste---barreto-flow-git-ci3amx7gdq-rj.a.run.app/api/health
```

```bash
curl -s -o /dev/null -w '%{http_code}\n' https://teste---barreto-flow-git-ci3amx7gdq-rj.a.run.app/api/processos
```

O primeiro responde `healthy`; o segundo, `401`. Só então passe o tráfego:

```bash
gcloud run services update-traffic barreto-flow-git --region=southamerica-east1 --to-latest
```

O login não funciona no endereço de teste, porque ele não está nos domínios do Firebase. A conferência com login é feita no endereço oficial, logo depois.

## 2. Conferir depois de publicar

- Entrar com a conta do Gilmar, do Paulo e do Luis: abre em Processos, com o total da planilha "Alimentos - Painel".
- Honorários aparece só para os três. **Conexões** mostra planilha oficial, Bambu, Drive e Agenda.
- Uma conta fora da lista é recusada.

## 3. Voltar atrás

Liste as revisões e devolva o tráfego à anterior:

```bash
gcloud run revisions list --service=barreto-flow-git --region=southamerica-east1
```

```bash
gcloud run services update-traffic barreto-flow-git --region=southamerica-east1 --to-revisions=REVISAO_BOA=100
```

Depois disso o serviço fica preso naquela revisão. A próxima publicação só atende com `--to-latest`.

## 4. Endereço antigo

O serviço da Europa existe só para levar favoritos antigos ao endereço novo (`REDIRECIONAR_PARA`). Não publique nele e não o apague enquanto alguém usar o link antigo. Para saber se ainda usam, veja as requisições dele no Cloud Logging. Sem acesso por 14 dias, pode ser desligado.

Metas, simulador e vínculos manuais do ZapSign ficam em cada navegador e não passam do endereço antigo para o novo.

## 5. Publicação automática (opcional)

Só se o escritório quiser que a `main` volte a publicar sozinha, agora em São Paulo. O gatilho antigo continua desativado; crie outro a partir dele. Este passo ainda não foi testado.

```bash
gcloud builds triggers list --region=southamerica-east1 --format='table(id,name,disabled)'
```

```bash
gcloud builds triggers describe ID_DO_GATILHO --region=southamerica-east1 --format=json > /tmp/gatilho.json
```

```bash
python3 - <<'PY'
import json
g = json.load(open('/tmp/gatilho.json'))
for k in ('id', 'createTime', 'resourceName', 'disabled'): g.pop(k, None)
assert '_DEPLOY_REGION' in g['substitutions'], 'Formato diferente do esperado: pare e confira.'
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

## 6. Ligar o painel de tarefas

Só depois da validação da equipe. O script cria o banco e guarda as chaves; o painel continua como está até você pedir para ligar:

```bash
bash scripts/configurar-gcp.sh --plano
```

```bash
PAINEL=true bash scripts/configurar-gcp.sh
```

Antes, defina os e-mails no Cloud Shell, sem gravar em arquivo do repositório:

```bash
export TEAM_EMAILS='gilmar=;paulo=;luis=;carlos=;paulo_filho=;cleide=;laura='
```

Para testar sem tocar no banco definitivo, use `BANCO=barreto-flow-teste`. Para desligar:

```bash
gcloud run services update barreto-flow-git --region=southamerica-east1 --update-env-vars=PAINEL_ENABLED=false
```
