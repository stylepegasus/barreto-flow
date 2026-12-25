import assert from 'node:assert/strict';
import test from 'node:test';
import { mapAppsScriptPayload } from './appsScriptMapper.ts';
import { montarConferencia } from './conferencia.ts';
import { criarLocalizadorDePasta } from './pastaDaCliente.ts';

// Todos os nomes são fictícios.
const pasta = (nomePasta: string, etapa = 'Protocolados / Processo Ativo') => ({
  etapa,
  nomePasta,
  urlPasta: `https://drive.google.com/drive/folders/${nomePasta.replace(/\W+/g, '')}-${etapa.slice(0, 2)}`,
  arquivos: [{ id: `doc-${nomePasta}-${etapa}`, nome: 'contrato.pdf' }],
});
const ligar = (nomes: string[], pastas: ReturnType<typeof pasta>[]) => {
  const localizar = criarLocalizadorDePasta(nomes, pastas);
  return nomes.map((n) => localizar(n)?.pasta.nomePasta);
};

test('sobrenome em comum nunca entrega a pasta de outra pessoa', () => {
  const pastas = [
    pasta('Zilda Rocha dos Santos', '01- Etapa Luis'),
    pasta('Vera Quintela dos Santos'),
    pasta('Olívia Moura da Silva'),
    pasta('Patrícia Nogueira da Silva - Carlos'),
    pasta('Paulo Rezende Filho'),
  ];
  assert.deepEqual(
    ligar(['Helena Fontes dos Santos', 'Olívia Pires da Silva', 'Nogueira da Silva', 'Paulo Rezende', 'Silva'], pastas),
    [undefined, undefined, undefined, undefined, undefined]
  );
});

test('anotação, acento, uma letra e nome abreviado continuam ligando a mesma pessoa', () => {
  const nomes = ['CÍNTIA ROCHA DOS PRAZERES', 'Glória Cristina Quintela', 'Noemi Fontes Malta de Lemos', 'Ivone Pires da Mota', 'Marta Lima (2)', 'Olga Teixeira'];
  const pastas = ['Cintia Rocha Prazeres - Carlos', 'Glória Cristine Quintela- Execução', 'Noemi Fontes - ok', 'BA-048 - Ivone Mota', 'Marta Lima- corrigida, falta o CPF', 'Divórcio - Olga Teixeira'].map((n) => pasta(n));
  assert.deepEqual(ligar(nomes, pastas), pastas.map((p) => p.nomePasta));
});

test('pasta que serve a duas clientes não vai para nenhuma; a de nome igual tem dona', () => {
  assert.deepEqual(ligar(['Olívia Clara Pires', 'Olívia Beatriz Pires'], [pasta('Olívia Pires')]), [undefined, undefined]);
  assert.deepEqual(ligar(['Valquíria Prado', 'Valquiria Prada'], [pasta('Valquíria Prado')]), ['Valquíria Prado', undefined]);
  assert.deepEqual(ligar(['Olívia Pires'], [pasta('Olívia Clara Pires'), pasta('Olívia Beatriz Pires')]), [undefined]);
});

test('dois contratos da mesma pessoa ficam cada um com a sua pasta', () => {
  const nomes = ['Rute Nunes Prado', 'Rute Nunes Prado (Divórcio)'];
  const pastas = [pasta('Rute Nunes Prado- Divórcio', '02- Etapa Carlos'), pasta('Rute Nunes Prado')];
  assert.deepEqual(ligar(nomes, pastas), ['Rute Nunes Prado', 'Rute Nunes Prado- Divórcio']);
  // Só existe a do divórcio: é a mesma pessoa, então serve às duas.
  assert.deepEqual(ligar(nomes, pastas.slice(0, 1)), ['Rute Nunes Prado- Divórcio', 'Rute Nunes Prado- Divórcio']);
});

test('a ordem da resposta do Google não muda a pasta, a contagem nem o aviso de repetida', () => {
  const pastas = [
    pasta('Dalva Prado - conferida'),
    pasta('Dalva Prado - refazer', '04- Emendas'),
    pasta('Zilda Rocha dos Santos', '01- Etapa Luis'),
    pasta('Helena Fontes dos Santos', '02- Etapa Carlos'),
  ];
  const ler = (driveEtapas: typeof pastas) => {
    const r = mapAppsScriptPayload(
      {
        clientes: ['Dalva Prado', 'Helena Fontes dos Santos', 'Ester Dias dos Santos'].map((nome, i) => ({
          id: `C${i}`, nome, totalContratado: 100, totalPago: 0, saldoRestante: 100,
        })),
        parcelas: [],
        driveEtapas,
        driveLeitura: { status: 'lido' },
        eventosAgenda: [],
      },
      '2026-12-25'
    );
    const grupos = montarConferencia(r.healthReport, '2026-12-25').fazer;
    const itens = (id: string) => grupos.find((g) => g.id === id)?.itens.map((i) => i.texto);
    return {
      pastas: r.clients.map((c) => [c.rawDriveStage, c.driveFolderUrl]),
      arquivos: r.summary.driveFilesCount,
      repetidas: itens('drive-repetidas'),
      semPasta: itens('drive'),
    };
  };
  const base = ler(pastas);
  assert.equal(base.pastas[0][0], '04- Emendas');
  assert.equal(base.arquivos, 2);
  assert.deepEqual(base.semPasta, ['Ester Dias dos Santos']);
  assert.match(base.repetidas?.[0] ?? '', /^Dalva Prado: em uso .*refazer.*Repetida: .*conferida/);
  for (let i = 1; i < pastas.length; i += 1) {
    assert.deepEqual(ler([...pastas.slice(i), ...pastas.slice(0, i)]), base);
  }
  assert.deepEqual(ler([...pastas].reverse()), base);
});
