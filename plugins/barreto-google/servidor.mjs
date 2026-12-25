#!/usr/bin/env node
// Servidor MCP por entrada e saída padrão, sem dependências.
//   node servidor.mjs                      atende o Claude
//   node servidor.mjs conexao              roda uma consulta no terminal
//   node servidor.mjs registros '{"horas":2}'
import { createInterface } from 'node:readline';
import { FERRAMENTAS, criarConsultas, validar } from './google.mjs';

const consultas = criarConsultas();
const executar = async (nome, argumentos) =>
  JSON.stringify(await consultas[nome](validar(nome, argumentos)), null, 2);

async function atender({ method, params }) {
  switch (method) {
    case 'initialize':
      return {
        protocolVersion: params?.protocolVersion ?? '2025-06-18',
        capabilities: { tools: {} },
        serverInfo: { name: 'barreto-google', version: '0.1.0' },
      };
    case 'ping':
      return {};
    case 'tools/list':
      return {
        tools: Object.entries(FERRAMENTAS).map(([name, { description, propriedades = {} }]) => ({
          name,
          description,
          inputSchema: { type: 'object', properties: propriedades, additionalProperties: false },
          annotations: { readOnlyHint: true },
        })),
      };
    case 'tools/call':
      try {
        return { content: [{ type: 'text', text: await executar(params.name, params.arguments) }] };
      } catch (e) {
        return { content: [{ type: 'text', text: e.message }], isError: true };
      }
    default:
      throw Object.assign(new Error(`Método desconhecido: ${method}`), { code: -32601 });
  }
}

const [nome, argumentos] = process.argv.slice(2);
if (nome) {
  try {
    console.log(await executar(nome, argumentos && JSON.parse(argumentos)));
  } catch (e) {
    console.error(e.message);
    process.exitCode = 1;
  }
} else {
  const responder = (m) => process.stdout.write(`${JSON.stringify({ jsonrpc: '2.0', ...m })}\n`);
  createInterface({ input: process.stdin }).on('line', async (linha) => {
    if (!linha.trim()) return;
    let pedido;
    try {
      pedido = JSON.parse(linha);
    } catch {
      return responder({ id: null, error: { code: -32700, message: 'JSON inválido' } });
    }
    if (pedido.id === undefined) return; // notificação não tem resposta
    try {
      responder({ id: pedido.id, result: await atender(pedido) });
    } catch (e) {
      responder({ id: pedido.id, error: { code: e.code ?? -32603, message: e.message } });
    }
  });
}
