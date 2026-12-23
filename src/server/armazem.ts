/**
 * Acesso ao banco do painel. Só o servidor fala com o Firestore; as regras de
 * segurança (firestore.rules) negam qualquer acesso direto do navegador.
 */
import { Firestore, type Transaction } from '@google-cloud/firestore';

export type Colecao =
  | 'usuarios'
  | 'casos'
  | 'tarefas'
  | 'publicacoes'
  | 'documentosPendentes'
  | 'operacoesDrive'
  | 'historico'
  | 'avisos'
  | 'desfazer'
  | 'rotinas'
  | 'configuracoes';

type Doc = { id: string };

export interface Transacao {
  ler<T extends Doc>(col: Colecao, id: string): Promise<T | null>;
  buscar<T extends Doc>(col: Colecao, campo: string, valor: string): Promise<T[]>;
  /** Falha se o documento já existir. */
  criar<T extends Doc>(col: Colecao, doc: T): void;
  gravar<T extends Doc>(col: Colecao, doc: T): void;
}

export interface Armazem {
  ler<T extends Doc>(col: Colecao, id: string): Promise<T | null>;
  listar<T extends Doc>(col: Colecao): Promise<T[]>;
  buscar<T extends Doc>(col: Colecao, campo: string, valor: string | boolean): Promise<T[]>;
  /** Ordena por um campo, do maior para o menor, com prefixo opcional. */
  recentes<T extends Doc>(col: Colecao, campo: string, limite: number, prefixo?: string): Promise<T[]>;
  transacao<R>(fn: (tx: Transacao) => Promise<R>): Promise<R>;
}

const limpar = <T extends Doc>(doc: T) => {
  const { id: _id, ...dados } = doc;
  return dados;
};

export class ArmazemFirestore implements Armazem {
  private readonly db: Firestore;

  constructor(opcoes: { projectId: string; databaseId?: string }) {
    this.db = new Firestore({
      projectId: opcoes.projectId,
      ...(opcoes.databaseId ? { databaseId: opcoes.databaseId } : {}),
      ignoreUndefinedProperties: true,
    });
  }

  async ler<T extends Doc>(col: Colecao, id: string): Promise<T | null> {
    const s = await this.db.collection(col).doc(id).get();
    return s.exists ? ({ ...s.data(), id: s.id } as T) : null;
  }

  async listar<T extends Doc>(col: Colecao): Promise<T[]> {
    const s = await this.db.collection(col).get();
    return s.docs.map((d) => ({ ...d.data(), id: d.id }) as T);
  }

  async buscar<T extends Doc>(col: Colecao, campo: string, valor: string | boolean): Promise<T[]> {
    const s = await this.db.collection(col).where(campo, '==', valor).get();
    return s.docs.map((d) => ({ ...d.data(), id: d.id }) as T);
  }

  async recentes<T extends Doc>(col: Colecao, campo: string, limite: number, prefixo?: string): Promise<T[]> {
    let q = this.db.collection(col).orderBy(campo, 'desc').limit(limite);
    if (prefixo) q = q.where(campo, '>=', prefixo).where(campo, '<', `${prefixo}\uf8ff`);
    const s = await q.get();
    return s.docs.map((d) => ({ ...d.data(), id: d.id }) as T);
  }

  transacao<R>(fn: (tx: Transacao) => Promise<R>): Promise<R> {
    return this.db.runTransaction((t: Transaction) =>
      fn({
        ler: async <T extends Doc>(col: Colecao, id: string) => {
          const s = await t.get(this.db.collection(col).doc(id));
          return s.exists ? ({ ...s.data(), id: s.id } as T) : null;
        },
        buscar: async <T extends Doc>(col: Colecao, campo: string, valor: string) => {
          const s = await t.get(this.db.collection(col).where(campo, '==', valor));
          return s.docs.map((d) => ({ ...d.data(), id: d.id }) as T);
        },
        criar: (col, doc) => void t.create(this.db.collection(col).doc(doc.id), limpar(doc)),
        gravar: (col, doc) => void t.set(this.db.collection(col).doc(doc.id), limpar(doc)),
      })
    );
  }
}

/**
 * Banco em memória para testes e demonstração local. Reproduz a regra do
 * Firestore de que toda leitura da transação vem antes da primeira escrita.
 */
export class ArmazemMemoria implements Armazem {
  private readonly dados = new Map<Colecao, Map<string, Doc>>();
  private fila: Promise<unknown> = Promise.resolve();
  /** Testes: faz a próxima transação que satisfaça o filtro falhar ao gravar. */
  falharQuando: ((escritas: { col: Colecao; doc: Doc }[]) => boolean) | null = null;

  private col(c: Colecao) {
    let m = this.dados.get(c);
    if (!m) this.dados.set(c, (m = new Map()));
    return m;
  }

  async ler<T extends Doc>(col: Colecao, id: string): Promise<T | null> {
    const d = this.col(col).get(id);
    return d ? (structuredClone(d) as T) : null;
  }

  async listar<T extends Doc>(col: Colecao): Promise<T[]> {
    return [...this.col(col).values()].map((d) => structuredClone(d) as T);
  }

  async buscar<T extends Doc>(col: Colecao, campo: string, valor: string | boolean): Promise<T[]> {
    return (await this.listar<T>(col)).filter((d) => (d as Record<string, unknown>)[campo] === valor);
  }

  async recentes<T extends Doc>(col: Colecao, campo: string, limite: number, prefixo = ''): Promise<T[]> {
    const v = (d: T) => String((d as Record<string, unknown>)[campo] ?? '');
    return (await this.listar<T>(col))
      .filter((d) => v(d).startsWith(prefixo))
      .sort((a, b) => (v(a) < v(b) ? 1 : v(a) > v(b) ? -1 : 0))
      .slice(0, limite);
  }

  transacao<R>(fn: (tx: Transacao) => Promise<R>): Promise<R> {
    const rodar = async () => {
      const escritas: { col: Colecao; doc: Doc; novo: boolean }[] = [];
      const antesDeEscrever = () => {
        if (escritas.length) throw new Error('Transação: leitura depois de escrita.');
      };
      const r = await fn({
        ler: async (col, id) => (antesDeEscrever(), this.ler(col, id)),
        buscar: async (col, campo, valor) => (antesDeEscrever(), this.buscar(col, campo, valor)),
        criar: (col, doc) => void escritas.push({ col, doc, novo: true }),
        gravar: (col, doc) => void escritas.push({ col, doc, novo: false }),
      });
      for (const e of escritas) {
        if (e.novo && this.col(e.col).has(e.doc.id)) throw new Error(`ALREADY_EXISTS: ${e.col}/${e.doc.id}`);
      }
      if (this.falharQuando?.(escritas)) {
        this.falharQuando = null;
        throw new Error('Falha simulada do banco.');
      }
      for (const e of escritas) {
        this.col(e.col).set(e.doc.id, JSON.parse(JSON.stringify(e.doc)) as Doc);
      }
      return r;
    };
    const p = this.fila.then(rodar, rodar);
    this.fila = p.catch(() => undefined);
    return p;
  }
}
