# Plugin Google Cloud e Firebase

Deixa o Claude consultar o Google Cloud e o Firebase do Barreto Flow. **Só leitura.** Publicar, voltar atrás e mudar configuração continuam nos scripts, com autorização.

| Consulta | Mostra |
|---|---|
| `conexao` | o que está acessível e o que falta liberar |
| `servicos`, `revisoes` | o que está no ar, tráfego e nomes das variáveis |
| `publicacoes` | últimas publicações, commit e motivo da falha |
| `registros` | erros recentes, com e-mail, CPF, CNPJ, telefone e processo mascarados |
| `bancos` | bancos do Firestore, local e proteções |
| `login` | domínios autorizados no Firebase Authentication |
| `regras` | regras de segurança publicadas |
| `segredos` | nomes dos segredos, nunca os valores |

**Travas.** A conta do Claude não tem permissão para abrir documento do Firestore, valor de segredo ou lista de usuários. Duas ressalvas: nome próprio escrito num registro não é mascarado, e a permissão de ver o serviço alcança as variáveis em texto puro, que o plugin omite. Chave fica em segredo, nunca em variável de texto.

## 1. Criar a conta

No Cloud Shell, com a conta dona do projeto:

```bash
git clone --branch=claude/project-thread-1oz3xf https://github.com/stylepegasus/barreto-flow.git plugin-google && cd plugin-google
```

```bash
bash plugins/barreto-google/scripts/criar-acesso.sh --plano
```

```bash
bash plugins/barreto-google/scripts/criar-acesso.sh
```

## 2. Entregar a chave ao Claude

Em claude.ai/code, abra o ambiente de nuvem para edição e entre em **Network secrets → Add secret**:

- **Secret type:** GCP access token (with Service Account Key)
- **Allowed websites:** `*.googleapis.com`
- **Chave:** o conteúdo inteiro do arquivo JSON
- **Escopo,** se o formulário pedir: `https://www.googleapis.com/auth/cloud-platform`

A chave fica fora da sessão: o Claude usa, mas não vê. Depois apague o arquivo no Cloud Shell. Vale para todas as sessões que usam o ambiente.

## 3. Usar

- **Sessão na nuvem:** o `.mcp.json` do repositório carrega as consultas em sessão nova aberta numa versão que já tenha o plugin.
- **No computador,** com `gcloud auth login` feito:

```bash
claude plugin marketplace add https://github.com/stylepegasus/barreto-flow.git#claude/project-thread-1oz3xf
```

```bash
claude plugin install barreto-google@barreto-flow
```

- **No terminal,** sem o Claude: `node plugins/barreto-google/servidor.mjs conexao`

No computador valem as permissões do seu próprio login, não as da conta restrita. O plugin continua fazendo só as consultas acima.

## 4. Desligar

Apague o segredo de rede no ambiente e rode:

```bash
bash plugins/barreto-google/scripts/criar-acesso.sh --apagar
```
