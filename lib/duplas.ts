// DUPLAS JUNTAS NO RANKING (demanda #13, 04/12/2026). Puro: vale no servidor e nos testes.
//
// As duplas são as "duplas manuais" do Pulse (tabela dupla_manual, §244 do murano-crm): duas pessoas
// que vendem uma para a carteira da outra. Com o interruptor `ranking_duplas` ligado, cada dupla vira
// UMA linha no ranking: as duas fotos lado a lado, a soma do líquido das duas e, embaixo, a parte de
// cada uma. Quem não está em dupla continua com a linha individual.
//
// A ponte entre a dupla (e-mails) e o ranking (nome do ERP) é o RCA: e-mail → carteira em `acesso` →
// RCA em `vw_carteira_rca`; no faturamento, o RCA do pedido é o `codusr`. O ranking por pessoa
// (`ranking`) não muda: a comemoração, o desfile e o "Por dia" continuam por pessoa. A lista com as
// duplas sai à parte (`rankingDuplas`), só para desenhar.

export type Posicao = "desligado" | "so_dev" | "todos";

/** O dono (o mesmo DEV_EMAIL da área Dev do Pulse, web/lib/interruptores.ts): quem vê o "só para mim". */
export const DONO_EMAIL = "romuloalbuquerque@muranoprofessional.com.br";

/** "Só para mim" e quem abre é o dono: o "Abrir o ranking" do controle leva ?duplas=1. */
export function duplasSoParaEle(posicao: unknown, email: string | null | undefined): boolean {
  return String(posicao ?? "") === "so_dev" && String(email ?? "").trim().toLowerCase() === DONO_EMAIL;
}

/** Com o interruptor e o ?duplas= da URL, se o painel junta as duplas. "Só para mim" = só com ?duplas=1. */
export function duplasLigadas(posicao: unknown, param: string | null): boolean {
  const p = String(posicao ?? "desligado");
  if (param === "0") return false;
  if (p === "todos") return true;
  return p === "so_dev" && param === "1";
}

export type EntradaRanking = {
  nome: string;
  bruto: number;
  devolucoes: number;
  liquido: number;
  pedidos: number;
  clientes: number;
  foto: string | null;
  meta?: number;
  metaMes?: number;
  mesLiquido?: number;
  mesPct?: number;
  [k: string]: unknown;
};

/** Uma pessoa da dupla: os RCAs dela e, para quem não vendeu hoje, o nome e a foto pela carteira. */
export type MembroDupla = { rcas: number[]; nome: string; foto: string | null; compartilhada?: boolean };

export type Membro = { nome: string; liquido: number; pedidos: number; foto: string | null; vendeu: boolean };
export type LinhaDupla = EntradaRanking & { dupla: true; time?: true; membros: Membro[] };

const r2 = (n: number) => Math.round(n * 100) / 100;

/**
 * Junta as duplas. `rcaDe` dá o RCA de cada pessoa do ranking (pela chave do nome). Uma dupla só entra
 * se ao menos uma das duas vendeu (o ranking só tem linha de quem vendeu); a que não vendeu aparece
 * com R$ 0, para a dupla ficar sempre com as duas fotos. Uma pessoa nunca entra em duas linhas: se os
 * RCAs se repetirem entre duplas, vale a primeira.
 *
 * TIME (10/12/2026): um grupo com mais de duas pessoas é o time de uma vendedora de apoio (`vender_por` do
 * Pulse, §246): a apoio (sempre a primeira do grupo, e fica em primeiro na linha) e cada vendedor que ela
 * apoia. Mesma conta da dupla; a linha leva `time: true` e o painel desenha as fotos num quadrado.
 */
export function juntarDuplas(
  ranking: EntradaRanking[],
  duplas: MembroDupla[][],
  rcaDe: (nome: string) => number | null,
): (EntradaRanking | LinhaDupla)[] {
  const usados = new Set<EntradaRanking>();
  // a vendedora de apoio entra em várias duplas (uma com cada vendedor que ela apoia): as linhas dela
  // não ficam "usadas" na primeira, e ela só sai da lista individual se entrou em alguma dupla.
  const emDupla = new Set<EntradaRanking>();
  const linhas: (EntradaRanking | LinhaDupla)[] = [];
  for (const par of duplas) {
    const grupos = par.map((m) => ranking.filter((e) => {
      if (usados.has(e) && !m.compartilhada) return false;
      const r = rcaDe(e.nome);
      return r != null && m.rcas.includes(r);
    }));
    if (grupos.every((g) => g.length === 0)) continue;
    const time = par.length > 2;
    const membros: Membro[] = [];
    const entradas: EntradaRanking[] = [];
    par.forEach((m, i) => {
      const es = grupos[i];
      for (const e of es) { emDupla.add(e); if (!m.compartilhada) usados.add(e); }
      entradas.push(...es);
      if (!es.length) membros.push({ nome: m.nome, liquido: 0, pedidos: 0, foto: m.foto, vendeu: false });
      else membros.push({
        nome: es[0].nome,
        liquido: r2(es.reduce((s, e) => s + e.liquido, 0)),
        pedidos: es.reduce((s, e) => s + e.pedidos, 0),
        foto: es.find((e) => e.foto)?.foto ?? m.foto,
        vendeu: true,
      });
    });
    if (time) membros.splice(1, membros.length - 1, ...membros.slice(1).sort((a, b) => b.liquido - a.liquido));
    else membros.sort((a, b) => b.liquido - a.liquido);
    const soma = (k: "bruto" | "devolucoes" | "liquido" | "pedidos" | "clientes") => entradas.reduce((s, e) => s + (Number(e[k]) || 0), 0);
    const linha: LinhaDupla = {
      nome: time ? "Time " + membros[0].nome : membros.map((m) => m.nome).join(" e "),
      dupla: true,
      ...(time ? { time: true as const } : {}),
      membros,
      bruto: r2(soma("bruto")),
      devolucoes: r2(soma("devolucoes")),
      liquido: r2(soma("liquido")),
      pedidos: soma("pedidos"),
      clientes: soma("clientes"),
      foto: null,
      meta: entradas.reduce((s, e) => s + (Number(e.meta) || 0), 0),
    };
    // meta do mês da dupla = soma das metas individuais (decisão do dono, 04/12/2026)
    const comMetaMes = entradas.filter((e) => Number(e.metaMes) > 0);
    if (comMetaMes.length) {
      const metaMes = comMetaMes.reduce((s, e) => s + Number(e.metaMes), 0);
      const mesLiquido = r2(comMetaMes.reduce((s, e) => s + (Number(e.mesLiquido) || 0), 0));
      linha.metaMes = metaMes;
      linha.mesLiquido = mesLiquido;
      linha.mesPct = Math.floor((mesLiquido / metaMes) * 100);
    }
    linhas.push(linha);
  }
  for (const e of ranking) if (!usados.has(e) && !emDupla.has(e)) linhas.push(e);
  return linhas.sort((a, b) => b.liquido - a.liquido);
}

/** O RCA mais frequente de cada nome (chave já normalizada pelo chamador). */
export function rcaMaisFrequente(linhas: { chave: string; rca: number | null | undefined }[]): Map<string, number> {
  const cont = new Map<string, Map<number, number>>();
  for (const l of linhas) {
    if (l.rca == null || !Number.isFinite(Number(l.rca))) continue;
    const m = cont.get(l.chave) ?? new Map<number, number>();
    m.set(Number(l.rca), (m.get(Number(l.rca)) ?? 0) + 1);
    cont.set(l.chave, m);
  }
  const out = new Map<string, number>();
  for (const [k, m] of cont) out.set(k, [...m.entries()].sort((a, b) => b[1] - a[1])[0][0]);
  return out;
}
