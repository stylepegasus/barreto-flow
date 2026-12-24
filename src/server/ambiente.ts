/**
 * Ambiente de teste do painel: serviço, banco e conta próprios, só com dados
 * fictícios. O servidor não sobe se o teste estiver no lugar errado ou se
 * alguém ligar nele algo do escritório. Assim o fictício não chega à produção
 * e o dado real não chega ao teste.
 */
type Env = Record<string, string | undefined>;

/** O que leva a planilha, pasta, agenda, contrato ou chave de verdade. */
const DO_ESCRITORIO = [
  'PROCESSOS_SHEET_ID', 'GOOGLE_SPREADSHEET_ID', 'CONTROLE_PAULO_BAMBU_SHEET_ID', 'GOOGLE_DRIVE_ROOT_FOLDER_ID',
  'GOOGLE_CALENDAR_ID', 'GOOGLE_CLOUD_ACCESS_TOKEN', 'APPS_SCRIPT_URL', 'APPS_SCRIPT_SECRET', 'ZAPSIGN_API_TOKEN',
  'FLOW_DRIVE_ROOT_FOLDER_ID', 'DRIVE_OAUTH_CLIENT_SECRET', 'DRIVE_OAUTH_REFRESH_TOKEN', 'GEMINI_API_KEY', 'ANTHROPIC_API_KEY',
];
const INTEGRACOES = ['FLOW_DRIVE_ENABLED', 'DJEN_ENABLED', 'EMAIL_RESUMO', 'COBRANCA_TAREFAS', 'PAINEL_DEMO'];

export function ambienteDeTeste(env: Env): boolean {
  if (env.AMBIENTE_TESTE !== 'true') return false;
  const erros: string[] = [];
  if (env.K_SERVICE && !env.K_SERVICE.endsWith('-teste')) erros.push('o nome do serviço precisa terminar em "-teste"');
  if (!env.FIRESTORE_DATABASE_ID?.trim().endsWith('-teste')) erros.push('FIRESTORE_DATABASE_ID precisa terminar em "-teste"');
  if (env.PAINEL_ENABLED !== 'true') erros.push('PAINEL_ENABLED precisa ser "true"');
  // Só o nome da variável: o valor pode ser segredo e isto vai para o registro.
  const reais = DO_ESCRITORIO.filter((n) => env[n]?.trim());
  if (reais.length) erros.push(`retire do teste: ${reais.join(', ')}`);
  const ligadas = INTEGRACOES.filter((n) => env[n] === 'true');
  if (ligadas.length) erros.push(`desligue no teste: ${ligadas.join(', ')}`);
  if (erros.length) throw new Error(`AMBIENTE_TESTE recusado: ${erros.join('; ')}.`);
  return true;
}
