// Consultas ao Google Cloud e ao Firebase do Barreto Flow. Só leitura: nenhuma
// função daqui cria, altera ou apaga, e nenhuma abre documento do Firestore,
// valor de segredo ou lista de usuários.
import { execFile } from 'node:child_process';
import { promisify } from 'node:util';

export const PROJETO = 'gen-lang-client-0925403191';
export const REGIAO = 'southamerica-east1';
export const SERVICOS = ['barreto-flow-git', 'barreto-flow-teste'];
const GRAVIDADES = ['INFO', 'WARNING', 'ERROR'];

const curto = (nome) => String(nome ?? '').split('/').pop();

/** Tira dos registros o que identifica pessoa ou processo. Nome próprio não dá para reconhecer. */
export function mascarar(texto) {
  return String(texto)
    .replace(/[\w.+-]+@[\w-]+(\.[\w-]+)+/g, '[e-mail]')
    .replace(/\b\d{7}-?\d{2}\.?\d{4}\.?\d\.?\d{2}\.?\d{4}\b/g, '[processo]')
    .replace(/\b\d{2}\.?\d{3}\.?\d{3}\/?\d{4}-?\d{2}\b/g, '[CNPJ]')
    .replace(/\b\d{3}\.?\d{3}\.?\d{3}-?\d{2}\b/g, '[CPF]')
    .replace(/(?:\+?55[\s-]?)?\(?\b\d{2}\)?[\s-]?9\d{4}[\s-]?\d{4}\b/g, '[telefone]')
    // Fixo só com DDD e separador: dez dígitos corridos podem ser outra coisa.
    .replace(/(?:\+?55[\s-]?)?(?:\(\d{2}\)\s?[2-5]\d{3}[\s-]?|\b\d{2}[\s-]?[2-5]\d{3}-)\d{4}\b/g, '[telefone]')
    .replace(/\b(Bearer\s+|ya29\.|AIza|sk-ant-)[\w.~+/-]+=*/g, '[credencial]')
    .replace(/(https?:\/\/[^\s?"']+)\?[^\s"']*/g, '$1?[...]');
}

// O servidor grava o motivo da falha fora de "message" (logCloudEvent, em
// server.ts). Lista fechada: os outros campos podem trazer dado de cliente.
const CAMPOS_DO_MOTIVO = ['component', 'codigo', 'erro', 'error', 'motivo'];
function textoEstruturado(json) {
  if (!json) return undefined;
  const motivo = CAMPOS_DO_MOTIVO
    .filter((c) => ['string', 'number'].includes(typeof json[c]))
    .map((c) => `${c}=${json[c]}`);
  return [json.message, ...motivo].filter(Boolean).join(' | ') || undefined;
}

async function obterToken() {
  // Na nuvem do Claude esta variável é um marcador: a chave verdadeira entra
  // depois, fora da sessão. No computador, vale o login do gcloud.
  if (process.env.CLOUDSDK_AUTH_ACCESS_TOKEN) return process.env.CLOUDSDK_AUTH_ACCESS_TOKEN;
  try {
    const { stdout } = await promisify(execFile)('gcloud', ['auth', 'print-access-token'], {
      shell: process.platform === 'win32',
    });
    return stdout.trim();
  } catch {
    throw new Error('Sem acesso ao Google: instale o gcloud e rode "gcloud auth login", ou siga docs/PLUGIN-GOOGLE.md.');
  }
}

export function explicarErro(status, corpo) {
  const motivos = (corpo?.error?.details ?? []).map((d) => d.reason);
  const mensagem = mascarar(corpo?.error?.message ?? 'sem detalhe').slice(0, 400);
  if (status === 401) return 'O Google não reconheceu a credencial (401). Falta cadastrar a chave, ou ela foi revogada.';
  if (motivos.includes('SERVICE_DISABLED')) return `API desligada no projeto (${status}): ${mensagem}`;
  if (status === 403) return `A conta não tem permissão para esta consulta (403): ${mensagem}`;
  return `O Google respondeu ${status}: ${mensagem}`;
}

export function criarConsultas({ buscar = fetch, token = obterToken } = {}) {
  async function chamar(url, corpo) {
    const r = await buscar(url, {
      method: corpo ? 'POST' : 'GET',
      headers: {
        Authorization: `Bearer ${await token()}`,
        'X-Goog-User-Project': PROJETO,
        ...(corpo && { 'Content-Type': 'application/json' }),
      },
      body: corpo && JSON.stringify(corpo),
      signal: AbortSignal.timeout(30_000),
    });
    const dados = await r.json().catch(() => null);
    if (!r.ok) throw new Error(explicarErro(r.status, dados));
    if (!dados) throw new Error('O Google devolveu uma resposta que não é JSON.');
    return dados;
  }

  /** Segue as páginas até o fim: lista cortada sem aviso passaria por lista completa. */
  async function listar(url, campo) {
    const itens = [];
    let pagina = '';
    do {
      const u = new URL(url);
      if (pagina) u.searchParams.set('pageToken', pagina);
      const d = await chamar(u.href);
      itens.push(...(d[campo] ?? []));
      pagina = d.nextPageToken;
    } while (pagina);
    return itens;
  }

  const run = `https://run.googleapis.com/v2/projects/${PROJETO}/locations/${REGIAO}/services`;
  const builds = (local) => `https://cloudbuild.googleapis.com/v1/projects/${PROJETO}/locations/${local}/builds?pageSize=10`;
  const regras = 'https://firebaserules.googleapis.com/v1';

  const consultas = {
    async servicos() {
      return (await listar(run, 'services')).map((s) => ({
        servico: curto(s.name),
        endereco: s.uri,
        pronto: s.terminalCondition?.state === 'CONDITION_SUCCEEDED',
        aviso: s.terminalCondition?.message,
        atualizado: s.updateTime,
        revisao_no_ar: curto(s.latestReadyRevision),
        revisao_mais_nova: curto(s.latestCreatedRevision),
        trafego: (s.trafficStatuses ?? []).map((t) => ({
          revisao: t.revision ? curto(t.revision) : 'a mais nova',
          porcento: t.percent ?? 0,
          etiqueta: t.tag,
        })),
        conta: s.template?.serviceAccount,
        // Só o nome: variável em texto puro pode trazer e-mail da equipe ou chave.
        variaveis: (s.template?.containers ?? []).flatMap((c) =>
          (c.env ?? []).map((e) => `${e.name} (${e.valueSource ? 'segredo' : 'texto'})`)),
      }));
    },

    async revisoes({ servico = SERVICOS[0] } = {}) {
      const d = await chamar(`${run}/${servico}/revisions?pageSize=10`);
      return (d.revisions ?? []).map((r) => ({
        revisao: curto(r.name),
        criada: r.createTime,
        pronta: (r.conditions ?? []).some((c) => c.type === 'Ready' && c.state === 'CONDITION_SUCCEEDED'),
      }));
    },

    async publicacoes() {
      const listas = await Promise.all([REGIAO, 'global'].map((l) => chamar(builds(l))));
      return listas.flatMap((l) => l.builds ?? [])
        .sort((a, b) => b.createTime.localeCompare(a.createTime))
        .slice(0, 10)
        .map((b) => ({
          situacao: b.status,
          inicio: b.createTime,
          fim: b.finishTime,
          commit: b.substitutions?.SHORT_SHA,
          branch: b.substitutions?.BRANCH_NAME,
          gatilho: b.substitutions?.TRIGGER_NAME,
          falha: b.failureInfo?.detail && mascarar(b.failureInfo.detail),
          detalhes: b.logUrl,
        }));
    },

    async registros({ servico = SERVICOS[0], gravidade = 'ERROR', horas = 24 } = {}) {
      const desde = new Date(Date.now() - horas * 3_600_000).toISOString();
      const LIMITE = 50;
      const d = await chamar('https://logging.googleapis.com/v2/entries:list', {
        resourceNames: [`projects/${PROJETO}`],
        filter: [
          'resource.type="cloud_run_revision"',
          `resource.labels.service_name="${servico}"`,
          `resource.labels.location="${REGIAO}"`,
          `severity>=${gravidade}`,
          `timestamp>="${desde}"`,
        ].join(' AND '),
        orderBy: 'timestamp desc',
        pageSize: LIMITE,
      });
      const linhas = (d.entries ?? []).map((e) => {
        const h = e.httpRequest;
        const texto = e.textPayload ?? textoEstruturado(e.jsonPayload) ?? e.protoPayload?.status?.message
          ?? (h ? `${h.requestMethod} ${h.status} ${h.requestUrl}` : '(registro sem texto)');
        return { quando: e.timestamp, gravidade: e.severity, texto: mascarar(texto).slice(0, 500) };
      });
      return { desde, ha_mais: Boolean(d.nextPageToken), linhas };
    },

    async bancos() {
      const d = await chamar(`https://firestore.googleapis.com/v1/projects/${PROJETO}/databases`);
      return {
        incompleta: d.unreachable?.length ? d.unreachable : undefined,
        bancos: (d.databases ?? []).map((b) => ({
          banco: curto(b.name),
          local: b.locationId,
          tipo: b.type,
          edicao: b.databaseEdition,
          protegido_contra_exclusao: b.deleteProtectionState === 'DELETE_PROTECTION_ENABLED',
          recuperacao_pontual: b.pointInTimeRecoveryEnablement === 'POINT_IN_TIME_RECOVERY_ENABLED',
        })),
      };
    },

    async login() {
      const d = await chamar(`https://identitytoolkit.googleapis.com/admin/v2/projects/${PROJETO}/config`);
      return { dominios_autorizados: d.authorizedDomains ?? [] };
    },

    async regras() {
      const publicadas = await listar(`${regras}/projects/${PROJETO}/releases`, 'releases');
      return Promise.all(publicadas.map(async (p) => ({
        alvo: p.name.split('/releases/')[1],
        atualizada: p.updateTime,
        texto: ((await chamar(`${regras}/${p.rulesetName}`)).source?.files ?? []).map((f) => f.content).join('\n'),
      })));
    },

    async segredos() {
      return (await listar(`https://secretmanager.googleapis.com/v1/projects/${PROJETO}/secrets`, 'secrets'))
        .map((s) => ({ segredo: curto(s.name), criado: s.createTime }));
    },
  };

  /** Uma consulta de cada tipo, para dizer o que funciona e o que falta liberar. */
  async function conexao() {
    const situacao = await Promise.all(Object.entries(consultas).map(async ([nome, consulta]) => {
      try {
        await consulta();
        return [nome, 'OK'];
      } catch (e) {
        return [nome, `FALHA: ${e.message}`];
      }
    }));
    return { projeto: PROJETO, regiao: REGIAO, consultas: Object.fromEntries(situacao) };
  }

  return { conexao, ...consultas };
}

const servico = { type: 'string', enum: SERVICOS, description: 'Serviço; sem informar, o de produção' };
export const FERRAMENTAS = {
  conexao: { description: 'Testa o acesso ao Google Cloud e ao Firebase e diz o que falta liberar. Comece por aqui.' },
  servicos: { description: 'Serviços do Cloud Run em São Paulo: endereço, revisão no ar, tráfego e nomes das variáveis (sem valores).' },
  revisoes: { description: 'Dez últimas revisões de um serviço do Cloud Run.', propriedades: { servico } },
  publicacoes: { description: 'Dez últimas publicações do Cloud Build, com commit, situação e motivo da falha.' },
  registros: {
    description: 'Registros recentes de um serviço, até 50, com e-mail, CPF, CNPJ, telefone e número de processo mascarados. Nomes próprios podem aparecer.',
    propriedades: {
      servico,
      gravidade: { type: 'string', enum: GRAVIDADES, description: 'Gravidade mínima; padrão ERROR' },
      horas: { type: 'integer', minimum: 1, maximum: 168, description: 'Quantas horas para trás; padrão 24' },
    },
  },
  bancos: { description: 'Bancos do Firestore: local, edição e proteções. Não abre documentos.' },
  login: { description: 'Domínios autorizados no Firebase Authentication. Não lista usuários.' },
  regras: { description: 'Regras de segurança do Firebase que estão publicadas, para comparar com firestore.rules.' },
  segredos: { description: 'Nomes dos segredos guardados no Secret Manager. Nunca os valores.' },
};

/** Recusa argumento fora do previsto: o serviço entra na URL e no filtro dos registros. */
export function validar(nome, argumentos = {}) {
  if (!Object.hasOwn(FERRAMENTAS, nome)) throw new Error(`Consulta desconhecida: ${nome}`);
  const previstas = FERRAMENTAS[nome].propriedades ?? {};
  for (const [chave, valor] of Object.entries(argumentos)) {
    const regra = Object.hasOwn(previstas, chave) ? previstas[chave] : null;
    const aceito = regra && (regra.enum
      ? regra.enum.includes(valor)
      : Number.isInteger(valor) && valor >= regra.minimum && valor <= regra.maximum);
    if (!aceito) throw new Error(`Argumento inválido em ${nome}: ${chave}`);
  }
  return argumentos;
}
