// Filiais do ranking (demanda #111). Código = codfilial do ERP (tabela faturamento do v2).
// Belém soma a Vênus (1) e a MADA (2), que são a mesma operação. O Maranhão soma a Exclusiva/M K (3) e a
// SE Cosméticos (4, filial nova de dez/2026): duas filiais no papel, uma operação só na tela e na gestão.
export type GrupoFilial = { id: string; rotulo: string; filiais: number[] };

export const GRUPOS_FILIAL: readonly GrupoFilial[] = [
  { id: "belem", rotulo: "Belém (Vênus + MADA)", filiais: [1, 2] },
  { id: "maranhao", rotulo: "Maranhão", filiais: [3, 4] },
] as const;

/** Padrão quando nada foi configurado: só Belém, como o painel sempre foi. */
export const FILIAIS_PADRAO: number[] = [1, 2];

const VALIDAS = GRUPOS_FILIAL.flatMap((g) => g.filiais);

/** Completa os grupos: uma filial de um grupo traz o grupo inteiro (ex.: [3], gravado antes da filial 4, vira [3, 4]). */
export function completarGrupos(filiais: number[]): number[] {
  const f = new Set(filiais);
  for (const g of GRUPOS_FILIAL) if (g.filiais.some((x) => f.has(x))) g.filiais.forEach((x) => f.add(x));
  return [...f].sort((a, b) => a - b);
}

/** Aceita array ou texto JSON/CSV; devolve só filiais conhecidas, sem repetir e em ordem. Vazio -> null. */
export function lerFiliais(v: unknown): number[] | null {
  let arr: unknown = v;
  if (typeof v === "string") {
    try { arr = JSON.parse(v); } catch { arr = v.split(","); }
  }
  // "3" e JSON valido (o numero 3), nao um array: sem isto uma filial so era ignorada
  if (typeof arr === "number") arr = [arr];
  if (!Array.isArray(arr)) return null;
  const f = completarGrupos(arr.map((x) => Number(x)).filter((x) => VALIDAS.includes(x)));
  return f.length ? f : null;
}

/** Quais grupos estão totalmente marcados num conjunto de filiais. */
export const gruposMarcados = (filiais: number[]): string[] =>
  GRUPOS_FILIAL.filter((g) => g.filiais.every((f) => filiais.includes(f))).map((g) => g.id);

/** Junta os grupos escolhidos nas filiais correspondentes. */
export const filiaisDosGrupos = (ids: string[]): number[] =>
  [...new Set(GRUPOS_FILIAL.filter((g) => ids.includes(g.id)).flatMap((g) => g.filiais))].sort((a, b) => a - b);

/** Chave em bi_config: uma por pessoa (e-mail do login) e uma para o painel das TVs. */
export const chaveFiliais = (email?: string | null): string =>
  email ? `ranking_filiais:${email.trim().toLowerCase()}` : "ranking_filiais";

/** AAAA-MM-DD válido (e que existe no calendário). */
export function diaValido(d: unknown): d is string {
  if (typeof d !== "string" || !/^\d{4}-\d{2}-\d{2}$/.test(d)) return false;
  const t = new Date(d + "T12:00:00Z");
  return !isNaN(t.getTime()) && t.toISOString().slice(0, 10) === d;
}
