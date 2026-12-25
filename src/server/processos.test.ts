/** Planilha de processos: leitura, falhas, permissões e importação. Tudo fictício. */
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import crypto from 'node:crypto';
import { createServer, type AddressInfo } from 'node:net';
import test from 'node:test';
import { deflateRawSync } from 'node:zlib';
import type { Processo, RespostaProcessos } from '../flow/processos.ts';
import { contarClientes, destinoNoPainel, filtrarProcessos, mapearProcessos, outrosDoCliente } from '../flow/processos.ts';
import { criarVerificadorDeAcesso } from './acesso.ts';
import { ArmazemMemoria } from './armazem.ts';
import { leitorDeProcessosDemo } from './demo.ts';
import { Fluxo } from './fluxo.ts';
import { criarLeitorDeProcessos, ErroProcessos } from './processos.ts';
import { dataDoExcel, lerXlsx } from './xlsx.ts';

// ---------------------------------------------------------------- Excel de teste

function zip(partes: Record<string, string>): Buffer {
  const locais: Buffer[] = [];
  const central: Buffer[] = [];
  let pos = 0;
  Object.entries(partes).forEach(([nome, conteudo], i) => {
    const cru = Buffer.from(conteudo);
    const metodo = i % 2 ? 8 : 0;
    const dados = metodo ? deflateRawSync(cru) : cru;
    const n = Buffer.from(nome);
    const l = Buffer.alloc(30);
    l.writeUInt32LE(0x04034b50, 0);
    l.writeUInt16LE(metodo, 8);
    l.writeUInt16LE(n.length, 26);
    const c = Buffer.alloc(46);
    c.writeUInt32LE(0x02014b50, 0);
    c.writeUInt16LE(metodo, 10);
    c.writeUInt32LE(dados.length, 20);
    c.writeUInt16LE(n.length, 28);
    c.writeUInt32LE(pos, 42);
    locais.push(l, n, dados);
    central.push(c, n);
    pos += 30 + n.length + dados.length;
  });
  const dir = Buffer.concat(central);
  const fim = Buffer.alloc(22);
  fim.writeUInt32LE(0x06054b50, 0);
  fim.writeUInt16LE(central.length / 2, 10);
  fim.writeUInt32LE(dir.length, 12);
  fim.writeUInt32LE(pos, 16);
  return Buffer.concat([...locais, dir, fim]);
}

const x = (s: string) => s.replace(/&/g, '&amp;').replace(/</g, '&lt;');
function excel(abas: { nome: string; oculta?: boolean; linhas: (string | number | null)[][] }[]): Buffer {
  const textos: string[] = [];
  const letra = (i: number) => String.fromCharCode(65 + i);
  const folha = (linhas: (string | number | null)[][]) =>
    `<worksheet><sheetData>${linhas
      .map(
        (l, i) =>
          `<row r="${i + 1}">${l
            .map((v, j) => {
              if (v === null) return `<c r="${letra(j)}${i + 1}"/>`;
              if (typeof v === 'number') return `<c r="${letra(j)}${i + 1}"><v>${v}</v></c>`;
              return `<c r="${letra(j)}${i + 1}" t="s"><v>${textos.push(v) - 1}</v></c>`;
            })
            .join('')}</row>`
      )
      .join('')}</sheetData></worksheet>`;
  const folhas = abas.map((a) => folha(a.linhas));
  return zip({
    'xl/workbook.xml': `<workbook><sheets>${abas
      .map((a, i) => `<sheet name="${x(a.nome)}" sheetId="${i + 1}"${a.oculta ? ' state="hidden"' : ''} r:id="r${i + 1}"/>`)
      .join('')}</sheets></workbook>`,
    'xl/_rels/workbook.xml.rels': `<Relationships>${abas
      .map((_, i) => `<Relationship Id="r${i + 1}" Target="worksheets/s${i + 1}.xml"/>`)
      .join('')}</Relationships>`,
    ...Object.fromEntries(folhas.map((f, i) => [`xl/worksheets/s${i + 1}.xml`, f])),
    'xl/sharedStrings.xml': `<sst>${textos.map((t) => `<si><t xml:space="preserve">${x(t)}</t></si>`).join('')}</sst>`,
  });
}

const cnj = (seq: number) => {
  const s = String(seq).padStart(7, '0');
  const dv = 98 - Number(BigInt(`${s}2026807000100`) % 97n);
  return `${s}-${String(dv).padStart(2, '0')}.2026.8.07.0001`;
};
const CAB = ['Processo', 'Cliente', 'Situação', 'Classe', 'Ajuizamento', 'Reprotocolar?', 'Atuação'];
const LINHAS: (string | number | null)[][] = [
  CAB,
  [cnj(1), 'Helena & Cia Exemplo', 'Em andamento', 'Alimentos', 46_266, '', 'Polo ativo'],
  [cnj(2), 'Mariana Exemplo', 'Extinto sem mérito', 'Alimentos', 'depois', 'Sim', 'Polo passivo'],
  [cnj(3), 'Olívia Exemplo', 'Arquivado', 'Cumprimento de sentença', null, 'Não', ''],
  ['123', 'Paula Exemplo', 'Em andamento', '', null, '', ''],
  [null, null, null, null, null, null, null],
];

test('Excel: textos, números, aba oculta e arquivo inválido', () => {
  const abas = lerXlsx(excel([{ nome: 'DF & GO', linhas: LINHAS }, { nome: 'Listas', oculta: true, linhas: [['a']] }]));
  assert.deepEqual(abas.map((a) => [a.nome, a.oculta]), [['DF & GO', false], ['Listas', true]]);
  assert.equal(abas[0].linhas[1][1], 'Helena & Cia Exemplo');
  assert.equal(abas[0].linhas[1][4], 46_266);
  assert.equal(dataDoExcel(46_266), '2026-09-01');
  assert.throws(() => lerXlsx(Buffer.from('<html>login</html>')), /não é uma planilha/);
});

test('mapa: campos do escritório, alertas visíveis e nenhuma linha descartada', () => {
  const { processos, avisos } = mapearProcessos(
    [
      { nome: 'Dashboard', linhas: [['Total', 4]] },
      { nome: 'DF', linhas: LINHAS },
      { nome: 'Oculta', oculta: true, linhas: LINHAS },
      { nome: 'Sem situação', linhas: [['Processo', 'Cliente'], [cnj(9), 'Rita Exemplo']] },
      { nome: 'GO', linhas: [CAB, [cnj(1), 'Helena & Cia Exemplo', 'Suspenso', '', null, '', '']] },
    ],
    dataDoExcel
  );
  assert.equal(processos.length, 5);
  assert.match(avisos[0], /Sem situação.*falta a coluna situacao/);
  const [helena, mariana, , paula, repetida] = processos;
  assert.equal(helena.ajuizadoEm, '2026-09-01');
  assert.equal(helena.situacao, 'andamento');
  assert.deepEqual([mariana.situacao, mariana.reprotocolar, mariana.passivo], ['extinto', 'sim', true]);
  assert.match(mariana.alertas[0], /ajuizamento ilegível/);
  assert.match(paula.alertas[0], /Número incompleto/);
  assert.notEqual(helena.id, repetida.id);
  assert.ok([helena, repetida].every((p) => p.alertas.includes('Número repetido na planilha.')));

  const f = { recorte: 'todos', busca: '', grupo: '', classe: '', marca: '' } as const;
  assert.equal(filtrarProcessos(processos, f)[0].id, mariana.id);
  assert.deepEqual(filtrarProcessos(processos, { ...f, busca: 'olivia' }).map((p) => p.cliente), ['Olívia Exemplo']);
  assert.equal(filtrarProcessos(processos, { ...f, recorte: 'reprotocolar' }).length, 1);

  assert.equal(destinoNoPainel(helena).etapa, 'ativo');
  assert.match(destinoNoPainel(mariana).motivo!, /caso novo/);
  assert.deepEqual(destinoNoPainel(processos[2]), { etapa: 'encerrado', tipo: 'execucao' });
  assert.match(destinoNoPainel(paula).motivo!, /Corrija o número/);
});

// ----------------------------------------------------------------- Leitura no Drive

const EXCEL = 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet';
function drive(mimeType: string, estado: { status: number; corpo?: Buffer }) {
  const urls: string[] = [];
  const buscar = (async (url: string) => {
    urls.push(String(url));
    if (estado.status !== 200) return new Response('{}', { status: estado.status });
    return String(url).includes('fields=')
      ? Response.json({ mimeType, modifiedTime: '2026-12-14T12:00:00Z' })
      : new Response(new Uint8Array(estado.corpo ?? excel([{ nome: 'DF', linhas: LINHAS }])));
  }) as unknown as typeof fetch;
  return { buscar, urls };
}
const erro = (codigo: ErroProcessos['codigo']) => (e: unknown) => e instanceof ErroProcessos && e.codigo === codigo;

test('leitor: aceita Excel e Planilha Google, sem escrever no Drive', async () => {
  for (const [tipo, caminho] of [
    [EXCEL, /alt=media/],
    ['application/vnd.google-apps.spreadsheet', /\/export\?mimeType=/],
  ] as const) {
    const d = drive(tipo, { status: 200 });
    const l = criarLeitorDeProcessos({ planilhaId: 'plan', obterToken: async () => 't', buscar: d.buscar });
    const r = await l.ler();
    assert.equal(r.processos.length, 4);
    assert.equal(r.arquivoEm, '2026-12-14T12:00:00Z');
    assert.match(d.urls[1], caminho);
    await l.ler();
    assert.equal(d.urls.length, 2, 'a segunda leitura vem do guardado');
  }
});

test('leitor: falha é erro ou leitura anterior marcada; nunca dado de exemplo', async () => {
  const token = async () => 't';
  await assert.rejects(criarLeitorDeProcessos({ planilhaId: '', obterToken: token }).ler(), erro('nao_configurada'));
  await assert.rejects(criarLeitorDeProcessos({ planilhaId: 'p', obterToken: async () => null }).ler(), erro('falhou'));
  await assert.rejects(
    criarLeitorDeProcessos({ planilhaId: 'p', obterToken: token, buscar: drive('application/pdf', { status: 200 }).buscar }).ler(),
    /não é uma planilha/
  );
  await assert.rejects(
    criarLeitorDeProcessos({
      planilhaId: 'p',
      obterToken: token,
      buscar: drive(EXCEL, { status: 200, corpo: excel([{ nome: 'Outra', linhas: [['a', 'b']] }]) }).buscar,
    }).ler(),
    /Nenhuma aba/
  );

  const estado = { status: 200 };
  const l = criarLeitorDeProcessos({ planilhaId: 'p', obterToken: token, buscar: drive(EXCEL, estado).buscar });
  assert.equal((await l.ler()).falha, undefined);
  estado.status = 500;
  const antiga = await l.ler({ forcar: true });
  assert.equal(antiga.processos.length, 4);
  assert.match(antiga.falha!, /HTTP 500/);
  // Perdeu o acesso: a cópia guardada não continua sendo servida.
  estado.status = 403;
  await assert.rejects(l.ler({ forcar: true }), erro('sem_acesso'));
  estado.status = 500;
  await assert.rejects(l.ler(), erro('falhou'));
});

// ------------------------------------------------------------------- Importação

test('importar: só o gestor, sem duplicar, sem tarefa e relendo a planilha', async () => {
  const fluxo = new Fluxo({ db: new ArmazemMemoria(), pastas: null, agora: () => new Date('2026-12-28T13:00:00Z') });
  await fluxo.semearEquipe({ gilmar: 'g@x.com', paulo: 'p@x.com', carlos: 'c@x.com' });
  const equipe = await fluxo.usuarios();
  const gilmar = equipe.find((u) => u.id === 'gilmar')!;
  const { processos } = mapearProcessos([{ nome: 'DF', linhas: LINHAS }], dataDoExcel);
  const [helena, mariana, olivia, paula] = processos;

  for (const id of ['paulo', 'carlos']) {
    const ator = equipe.find((u) => u.id === id)!;
    await assert.rejects(fluxo.simularProcessos(ator, processos));
    await assert.rejects(fluxo.importarProcessos(ator, processos, [helena.id]));
  }
  const s = await fluxo.simularProcessos(gilmar, processos);
  assert.deepEqual(s.map((l) => l.situacao), ['novo', 'conferir', 'novo', 'conferir']);
  await assert.rejects(fluxo.importarProcessos(gilmar, processos, []));

  const r = await fluxo.importarProcessos(gilmar, processos, [helena.id, mariana.id, olivia.id, paula.id, 'inventado']);
  assert.deepEqual(r, { criados: 2, ignorados: 3 });
  const { casos, tarefas } = await fluxo.listas();
  assert.deepEqual(casos.map((c) => [c.numeroProcesso, c.etapa]), [[helena.numero, 'ativo']]);
  assert.equal(tarefas.length, 0);
  assert.equal((await fluxo.importarProcessos(gilmar, processos, [helena.id, olivia.id])).criados, 0);
  assert.equal((await fluxo.simularProcessos(gilmar, processos))[0].situacao, 'ja_no_painel');
});

// ------------------------------------------------------------------- Permissões

test('painel desligado: a lista de e-mails manda, e TEAM_EMAILS só restringe', async () => {
  const { privateKey, publicKey } = crypto.generateKeyPairSync('rsa', { modulusLength: 2048 });
  const b64 = (v: unknown) => Buffer.from(JSON.stringify(v)).toString('base64url');
  const token = (email: string) => {
    const s = Math.floor(Date.now() / 1000);
    const c = `${b64({ alg: 'RS256', kid: 'k' })}.${b64({ iss: 'https://securetoken.google.com/t', aud: 't', sub: 'x', iat: s, exp: s + 600, email, email_verified: true })}`;
    return `Bearer ${c}.${crypto.sign('RSA-SHA256', Buffer.from(c), privateKey).toString('base64url')}`;
  };
  const comum = {
    projectId: 't',
    fluxo: null,
    certsProvider: async () => ({ k: publicKey.export({ type: 'spki', format: 'pem' }) as string }),
    allowedEmailsEnv: 'g@x.com,c@x.com,solto@x.com',
    equipe: { gilmar: 'g@x.com', carlos: 'c@x.com', luis: 'fora@x.com' },
  };
  const ver = criarVerificadorDeAcesso(comum);
  const perfil = async (e: string) => {
    const a = await ver(token(e));
    return a.ok ? a.usuario.perfil : a.status;
  };
  assert.equal(await perfil('g@x.com'), 'gestor');
  assert.equal(await perfil('c@x.com'), 'equipe');
  assert.equal(await perfil('solto@x.com'), 'consulta');
  // Estar em TEAM_EMAILS não abre a porta para quem não foi autorizado.
  assert.equal(await perfil('fora@x.com'), 403);

  // Com os três vinculados, conta autorizada sem pessoa também é recusada.
  const estrito = criarVerificadorDeAcesso({ ...comum, equipe: { ...comum.equipe, paulo: 'p@x.com' } });
  const status = async (e: string) => {
    const a = await estrito(token(e));
    return a.ok ? a.usuario.id : a.status;
  };
  assert.equal(await status('G@X.com'), 'gilmar');
  assert.equal(await status('solto@x.com'), 403);
});

test('servidor real: processos e honorários fechados para a equipe, em cada endereço', { timeout: 60_000 }, async (t) => {
  const porta = await new Promise<number>((ok) => {
    const s = createServer().listen(0, () => {
      const p = (s.address() as AddressInfo).port;
      s.close(() => ok(p));
    });
  });
  const srv = spawn(process.execPath, ['server.ts'], {
    env: { PATH: process.env.PATH, HOME: process.env.HOME, PORT: String(porta), PAINEL_DEMO: 'true', NODE_ENV: 'development' },
    stdio: 'ignore',
  });
  t.after(() => srv.kill());
  const base = `http://127.0.0.1:${porta}`;
  const pedir = (quem: string | null, caminho: string, metodo = 'GET') =>
    fetch(base + caminho, {
      method: metodo,
      headers: { 'Content-Type': 'application/json', ...(quem ? { Authorization: `Bearer demo:${quem}` } : {}) },
      ...(metodo === 'POST' ? { body: '{}' } : {}),
    });
  for (let i = 0; ; i += 1) {
    if (await fetch(`${base}/api/health`).then((r) => r.ok, () => false)) break;
    assert.ok(i < 200 && srv.exitCode === null, 'o servidor não subiu');
    await new Promise((r) => setTimeout(r, 200));
  }

  const HONORARIOS: [string, string?][] = [
    ['/api/workspace/status'],
    ['/api/workspace/sync'],
    ['/api/workspace/drive-file'],
    ['/api/workspace/cache/invalidate', 'POST'],
    ['/api/zapsign/signed'],
    ['/api/assistant/chat', 'POST'],
  ];
  for (const q of ['carlos', 'paulo_filho', 'cleide', 'laura']) {
    for (const [c, m] of [['/api/processos'], ...HONORARIOS] as [string, string?][]) {
      assert.equal((await pedir(q, c, m)).status, 403, `${q} ${c}`);
    }
  }
  for (const q of ['gilmar', 'paulo', 'luis']) {
    const r = await pedir(q, '/api/processos');
    assert.equal(r.status, 200, q);
    assert.equal(((await r.json()) as RespostaProcessos).processos.length, 27);
    assert.equal((await pedir(q, '/api/workspace/status')).status, 200, q);
  }
  assert.equal((await pedir(null, '/api/processos')).status, 401);
  assert.equal((await pedir(null, '/api/workspace/sync')).status, 401);
});

test('clientes: caixa e acento diferentes são a mesma pessoa; sem nome não conta', () => {
  const p = (id: string, cliente: string) => ({ id, cliente }) as Processo;
  const lista = [p('1', 'Ana Júlia Modelo'), p('2', 'ANA JULIA MODELO'), p('3', 'Bia Modelo'), p('4', 'Sem nome'), p('5', 'Sem nome')];
  assert.equal(contarClientes(lista), 2);
  assert.deepEqual(outrosDoCliente(lista, lista[0]).map((x) => x.id), ['2']);
  assert.deepEqual(outrosDoCliente(lista, lista[3]), []);
});

test('demonstração: dados fictícios só pelo leitor de demonstração', async () => {
  const { processos, avisos } = await leitorDeProcessosDemo().ler();
  assert.equal(processos.length, 27);
  assert.deepEqual(avisos, []);
  assert.ok(processos.every((p: Processo) => /Exemplo|Modelo/.test(p.cliente)));
});
