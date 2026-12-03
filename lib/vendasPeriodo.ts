import type { SupabaseClient } from "@supabase/supabase-js";

// VENDIDO NO MÊS (meta do mês, 03/12/2026). A mesma conta do ranking do dia (app/api/painel), só que
// para um intervalo de dias [de, ate): vendas das tvs do critério pela data do critério, sem
// canceladas, menos as devoluções (tipo DEV, datafat no intervalo, de pedido com venda nas tvs).
// Com a contingência pela Faives ligada, entram os pedidos da Faives que não estão no WinThor e, nos
// dias sem nenhuma devolução do WinThor, o resumo de devoluções do gestor, igual ao dia.
//
// O painel usa para os dias FECHADOS do mês (do dia 1 até ontem) e soma o dia de hoje, que ele já
// calculou ao vivo. Os dias fechados ficam em memória por 10 min: as TVs pedem a cada 60 s.

const V2_URL = "https://api-clientes.muranoprofessional.com.br";
const CANCELADO = "C - Cancelado";
const FATURADO = "F - Faturado";
const TTL_MS = 10 * 60 * 1000;

export type CriterioPeriodo = { tvs: number[]; data: "emissao" | "faturamento"; soFaturados: boolean; devolucoes: boolean };
export type VendasPeriodo = { liquido: number; porNome: Record<string, number> };

const chaveNome = (n: unknown) => String(n ?? "").trim().toUpperCase();
const r2 = (n: number) => Math.round(n * 100) / 100;

const cache = new Map<string, { em: number; valor: VendasPeriodo }>();

export async function vendasPeriodo(
  sb: SupabaseClient,
  hdr: Record<string, string>,
  p: { de: string; ate: string; filiais: number[]; crit: CriterioPeriodo; contingencia: boolean },
): Promise<VendasPeriodo> {
  if (p.de >= p.ate) return { liquido: 0, porNome: {} };
  const chave = JSON.stringify(p);
  const c = cache.get(chave);
  if (c && Date.now() - c.em < TTL_MS) return c.valor;
  const valor = await calcular(sb, hdr, p);
  cache.set(chave, { em: Date.now(), valor });
  if (cache.size > 50) cache.delete(cache.keys().next().value as string);
  return valor;
}

async function calcular(
  sb: SupabaseClient,
  hdr: Record<string, string>,
  { de, ate, filiais, crit, contingencia }: { de: string; ate: string; filiais: number[]; crit: CriterioPeriodo; contingencia: boolean },
): Promise<VendasPeriodo> {
  const buscar = async (q: string): Promise<any[]> => {
    const out: any[] = [];
    let offset = 0;
    while (true) {
      const r = await fetch(V2_URL + "/rest/v1/faturamento?" + q + "&order=id.asc&limit=1000&offset=" + offset, { headers: hdr });
      if (!r.ok) throw new Error("v2 HTTP " + r.status + ": " + (await r.text()).slice(0, 200));
      const chunk = await r.json();
      out.push(...chunk);
      if (chunk.length < 1000) break;
      offset += 1000;
    }
    return out;
  };
  const inF = "codfilial=in.(" + filiais.join(",") + ")";
  const filtro = crit.data === "faturamento"
    ? "&datafat=gte." + de + "&datafat=lt." + ate
    : "&data_emissao=gte." + encodeURIComponent(de + "T00:00:00-03:00") + "&data_emissao=lt." + encodeURIComponent(ate + "T00:00:00-03:00");
  const linhas = await buscar("select=pedido,vlr_atendido,nome_usuario,posicao,tv&tv=in.(" + crit.tvs.join(",") + ")&" + inF + filtro);

  if (contingencia) {
    const doWinthor = new Set(linhas.map((l) => Number(l.pedido)));
    const { data: cont } = await sb.from("bi_contingencia_pedidos")
      .select("numero,nome_ranking,total,status")
      .gte("data", de).lt("data", ate).in("codfilial", filiais).in("tipo_venda", crit.tvs)
      .not("detalhado_em", "is", null).neq("status", "cancelado");
    for (const x of (cont ?? []) as any[]) {
      if (doWinthor.has(Number(x.numero)) || !x.nome_ranking) continue;
      linhas.push({ pedido: Number(x.numero), vlr_atendido: Number(x.total ?? 0), nome_usuario: x.nome_ranking, posicao: x.status === "faturado" ? FATURADO : "L - Liberado" });
    }
  }
  const pedidos = linhas.filter((l) => l.posicao !== CANCELADO && l.nome_usuario != null && String(l.nome_usuario).trim() !== "" && (!crit.soFaturados || l.posicao === FATURADO));

  const porNome: Record<string, number> = {};
  let liquido = 0;
  for (const l of pedidos) {
    const v = Number(l.vlr_atendido ?? 0);
    const k = chaveNome(l.nome_usuario);
    porNome[k] = (porNome[k] ?? 0) + v;
    liquido += v;
  }

  if (crit.devolucoes) {
    const devsTodas = await buscar("select=pedido,vlr_atendido,nome_usuario,datafat&tipo=eq.DEV&" + inF + "&datafat=gte." + de + "&datafat=lt." + ate);
    const comVenda = new Set<number>();
    const peds = [...new Set(devsTodas.map((d) => d.pedido).filter((x) => x != null))] as number[];
    for (let i = 0; i < peds.length; i += 100) {
      const parte = peds.slice(i, i + 100);
      const r = await fetch(V2_URL + "/rest/v1/faturamento?select=pedido&tv=in.(" + crit.tvs.join(",") + ")&pedido=in.(" + parte.join(",") + ")&limit=1000", { headers: hdr });
      if (!r.ok) throw new Error("v2 HTTP " + r.status + ": " + (await r.text()).slice(0, 200));
      for (const x of await r.json()) comVenda.add(x.pedido);
    }
    for (const d of devsTodas) {
      if (!comVenda.has(d.pedido) || d.nome_usuario == null) continue;
      const v = Number(d.vlr_atendido ?? 0);
      const k = chaveNome(d.nome_usuario);
      porNome[k] = (porNome[k] ?? 0) - v;
      liquido -= v;
    }
    if (contingencia) {
      // como no dia: o resumo do gestor só vale no dia sem NENHUMA devolução do WinThor
      const diasComDev = new Set(devsTodas.map((d) => String(d.datafat ?? "").slice(0, 10)));
      const { data: dc } = await sb.from("bi_contingencia_devolucoes").select("dia,descricao,valor").gte("dia", de).lt("dia", ate).in("codfilial", filiais);
      for (const d of (dc ?? []) as any[]) {
        const v = Number(d.valor ?? 0);
        if (!v || diasComDev.has(String(d.dia).slice(0, 10))) continue;
        const k = chaveNome(String(d.descricao).replace(/^\s*\d+\s*[-–]\s*/, ""));
        porNome[k] = (porNome[k] ?? 0) - v;
        liquido -= v;
      }
    }
  }
  for (const k of Object.keys(porNome)) porNome[k] = r2(porNome[k]);
  return { liquido: r2(liquido), porNome };
}
