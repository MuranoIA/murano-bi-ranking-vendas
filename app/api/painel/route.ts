// CÓPIA TEMPORÁRIA da edge function bi-ranking-vendas (murano-crm, supabase/functions/bi-ranking-vendas), para
// a CONTINGÊNCIA DO RANKING PELA FAIVES (§225 do Pulse, demanda #357, 28/11/2026). A API de consulta do WinThor
// caiu; a edge function roda num container da VPS que não se publica pelo GitHub, e este app se publica. A conta
// é a MESMA, linha a linha; só muda o que é do Deno (Deno.serve, Deno.env, import do esm.sh).
// O painel das TVs (public/index.html) chama esta rota só quando aberto com ?fonte=faives; o resto continua na
// edge function. Quando a API do WinThor voltar: o painel volta para a edge function e esta rota sai.
// Modulo bi_ (murano-conversas): ranking de vendas por dia, FIEL AO VENDASPRO (demanda #111 do Cafe Code).
// FONTE DE VERDADE = este arquivo (versionado no repo). Le o v2 (faturamento) ao vivo e aplica a
// MESMA regra do dashboard do VendasPro (rpc vendaspro_dashboard, modo "emissao"):
//   - vendas = tv IN (1,14) (venda padrao + venda de manifesto), sem 'C - Cancelado', 1 linha = 1 pedido;
//   - dia = data_emissao (fuso -3); devolucao (tipo DEV) pela datafat, so de pedido que tem venda tv 1/14;
//   - liquido = bruto - devolucao, por vendedor (nome_usuario em maiuscula, sem espacos nas pontas).
// FILIAIS: quem aparece e configuravel. Ordem: ?filiais=1,2 > bi_config.ranking_filiais (padrao das TVs)
// > [1,2] (Belem: Venus + MADA). Maranhao = filiais 3 (Exclusiva/M K) e 4 (SE Cosmeticos), sempre juntas.
// Qualquer dia: ?dia=AAAA-MM-DD e calculado na hora (nao depende mais de snapshot).
// Sai de proposito (para ficar igual ao VendasPro): lista de posicoes ativas, dedup por maior id,
// bi_cancelados_dia e remocao de "reemissao fantasma" — o v2 ja traz o cancelamento (posicao C) e o
// sync apaga as versoes antigas do pedido.
import { createClient } from "@supabase/supabase-js";
import { vendasPeriodo } from "@/lib/vendasPeriodo";
import { GRUPOS_FILIAL, completarGrupos } from "@/lib/rankingFiliais";
import { duplasLigadas, juntarDuplas, rcaMaisFrequente, type MembroDupla } from "@/lib/duplas";

export const dynamic = "force-dynamic";
export const maxDuration = 60;

const V2_URL = "https://api-clientes.muranoprofessional.com.br";
const CANCELADO = "C - Cancelado";
const FATURADO = "F - Faturado";
const FILIAIS_PADRAO = [1, 2];
const SNAPSHOT_MIN = 10;

const CORS = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Headers": "authorization, apikey, content-type",
  "Access-Control-Allow-Methods": "GET, OPTIONS",
};

function hojeBelem(): string { return new Date(Date.now() - 3 * 3600 * 1000).toISOString().slice(0, 10); }
function proxDia(d: string): string { const t = new Date(d + "T12:00:00Z"); t.setUTCDate(t.getUTCDate() + 1); return t.toISOString().slice(0, 10); }
function slugDe(nome: string): string { return String(nome ?? "").toLowerCase().normalize("NFD").replace(/[\u0300-\u036f]/g, "").trim().split(/\s+/)[0] || ""; }
// FOTO (15/10/2026): a chave nova e o nome completo do ERP (dois "Luis" nao dividem mais a foto); sem
// foto pelo nome completo vale a antiga, do 1o nome.
function slugCompleto(nome: string): string { return String(nome ?? "").toLowerCase().normalize("NFD").replace(/[\u0300-\u036f]/g, "").replace(/[^a-z0-9]+/g, "-").replace(/^-+|-+$/g, "").slice(0, 80); }
function filiaisDe(v: unknown): number[] | null {
  let arr: unknown = v;
  if (typeof v === "string") { try { arr = JSON.parse(v); } catch { arr = v.split(","); } }
  // "3" e JSON valido (o numero 3), nao um array: sem isto ?filiais=3 caia no padrao (Belem)
  if (typeof arr === "number") arr = [arr];
  if (!Array.isArray(arr)) return null;
  const f = completarGrupos(arr.map((x) => Number(x)).filter((x) => Number.isInteger(x) && x > 0));
  return f.length ? f : null;
}
// POR FILIAL (Ranking, 15/10/2026): cada filial tem a propria configuracao. As chaves de bi_config
// ganham o sufixo do grupo (":belem" = Venus + MADA, ":maranhao" = Exclusiva): ranking_criterio,
// meta_dia, parabens_musica e os comandos (desfile, parabens, meta batida). O grupo sai das filiais
// pedidas (?filiais=) ou do padrao das TVs. Sem a chave do grupo vale a chave antiga sem sufixo (era a
// de todas as TVs); os comandos NAO herdam, para um desfile de uma filial nao rodar nas TVs da outra.
const GRUPOS: Record<string, number[]> = Object.fromEntries(GRUPOS_FILIAL.map((g) => [g.id, [...g.filiais]]));
function grupoDe(filiais: number[]): string | null {
  for (const [g, fs] of Object.entries(GRUPOS)) if (filiais.length && filiais.every((f) => fs.includes(f))) return g;
  return null;
}
const BASES = ["meta_dia", "meta_positivacao", "parabens_musica", "ranking_criterio", "desfile_comando", "parabens_comando", "metabatida_comando", "ranking_ocultos", "desfile_parar", "meta_mes", "meta_mes_vendedores"];
const TODAS_CHAVES = ["ranking_filiais", ...BASES, ...BASES.flatMap((b) => Object.keys(GRUPOS).map((g) => b + ":" + g))];
function daFilial(m: Map<string, any>, base: string, g: string | null, herda = true): any {
  if (g && m.has(base + ":" + g)) return m.get(base + ":" + g);
  return g && !herda ? null : (m.get(base) ?? null);
}

// CRITERIO (Ranking: criterios do supervisor, 14/10/2026). bi_config.ranking_criterio guarda o
// modo: "padrao" = a regra do VendasPro acima; "personalizado" = os itens que o supervisor marcou na
// aba Criterios do Ranking. Vale para todas as TVs e tambem para os dias anteriores (decisao do dono).
// `?criterio=<json>` calcula com outro criterio SEM gravar nada: e a previa da aba Criterios.
type Criterio = { modo: "padrao" | "personalizado"; venda: boolean; manifesto: boolean; devolucoes: boolean; soFaturados: boolean; data: "emissao" | "faturamento" };
const CRITERIO_PADRAO: Criterio = { modo: "padrao", venda: true, manifesto: true, devolucoes: true, soFaturados: false, data: "emissao" };
function criterioDe(v: unknown): Criterio | null {
  let o: any = v;
  if (typeof v === "string") { try { o = JSON.parse(v); } catch { return null; } }
  if (!o || typeof o !== "object") return null;
  if (o.modo !== "personalizado") return CRITERIO_PADRAO;
  const c: Criterio = { modo: "personalizado", venda: o.venda !== false, manifesto: o.manifesto !== false, devolucoes: o.devolucoes !== false, soFaturados: o.soFaturados === true, data: o.data === "faturamento" ? "faturamento" : "emissao" };
  return c.venda || c.manifesto ? c : null;
}
function descreverCriterio(c: Criterio) {
  const tipos = [c.venda && "venda padrao", c.manifesto && "manifesto"].filter(Boolean).join(" + ");
  const texto = `vendas (${tipos}) ${c.data === "faturamento" ? "faturadas" : "emitidas"} no dia${c.soFaturados ? ", so ja faturadas" : ""}, sem canceladas` + (c.devolucoes ? ", menos devolucoes lancadas no dia" : ", sem descontar devolucoes");
  if (c.modo === "padrao") return { modo: c.modo, itens: c, texto: "igual ao VendasPro: " + texto, rotulo: null as string | null };
  const dif: string[] = [];
  if (!c.venda) dif.push("sem venda padrão");
  if (!c.manifesto) dif.push("sem manifesto");
  if (!c.devolucoes) dif.push("sem devoluções");
  if (c.soFaturados) dif.push("só faturados");
  if (c.data === "faturamento") dif.push("pela data de faturamento");
  return { modo: c.modo, itens: c, texto: "personalizado: " + texto, rotulo: "Critério personalizado" + (dif.length ? ": " + dif.join(" · ") : "") };
}

function resposta(obj: unknown, status = 200): Response {
  return new Response(JSON.stringify(obj).replace(/</g, "\\u003c"), { status, headers: { ...CORS, "Content-Type": "application/json; charset=utf-8", "Cache-Control": "no-store" } });
}

export async function OPTIONS() { return new Response(null, { headers: CORS }); }

export async function GET(req: Request) {
  if (req.method === "OPTIONS") return new Response(null, { headers: CORS });
  try {
    const sb = createClient(process.env.SUPABASE_URL!, process.env.SUPABASE_SERVICE_ROLE_KEY!, { auth: { persistSession: false } });
    const url = new URL(req.url);
    const diaParam = url.searchParams.get("dia");
    const querVendas = !!url.searchParams.get("vendas");
    const hoje = hojeBelem();

    const parseJson = (s: any) => { if (!s) return null; try { return JSON.parse(s as string); } catch { return null; } };

    const { data: cfgRows } = await sb.from("bi_config").select("chave,valor").in("chave", TODAS_CHAVES);
    const cfgMap = new Map((cfgRows ?? []).map((c: any) => [c.chave, c.valor]));
    const filtroUrl = filiaisDe(url.searchParams.get("filiais"));
    const usouPadrao = !filtroUrl;
    const filiais = filtroUrl ?? filiaisDe(cfgMap.get("ranking_filiais")) ?? FILIAIS_PADRAO;
    const grupo = grupoDe(filiais);

    if (url.searchParams.get("comando")) {
      // comandos e musica da filial do painel (?filiais= ou o padrao das TVs)
      const m = new Map(["desfile_comando", "desfile_parar", "parabens_comando", "metabatida_comando"].map((b) => [b, daFilial(cfgMap, b, grupo, false)]));
      m.set("parabens_musica", daFilial(cfgMap, "parabens_musica", grupo));
      // `musica` vai junto do comando (poll de ~6s) para o painel ter sempre a
      // versao atual quando a tela de parabens aparecer; null = som sintetizado.
      // desfileParar (15/10/2026): id do "Pausar nas TVs"; chave separada para as TVs com o codigo antigo
      // (que tratam qualquer mudanca em `desfile` como "rodar") nao entenderem o pausar como um novo desfile.
      return resposta({ desfile: m.get("desfile_comando") ?? null, desfileParar: m.get("desfile_parar") ?? null, parabens: parseJson(m.get("parabens_comando")), metabatida: parseJson(m.get("metabatida_comando")), musica: parseJson(m.get("parabens_musica")) });
    }

    const meta = Number(daFilial(cfgMap, "meta_dia", grupo) ?? 0) || 0;
    // META DE POSITIVAÇÃO (17/12/2026): quantos clientes diferentes o time quer positivar no dia (aba Metas)
    const metaPositivacao = Number(daFilial(cfgMap, "meta_positivacao", grupo) ?? 0) || 0;
    const musica = parseJson(daFilial(cfgMap, "parabens_musica", grupo)); // {url, nome, segundos, cortado} ou null

    const { data: diasRows } = await sb.from("bi_ranking_snapshots").select("dia").order("dia", { ascending: false });
    const diasDisponiveis = [...new Set((diasRows ?? []).map((r: any) => r.dia))];
    if (!diasDisponiveis.includes(hoje)) diasDisponiveis.unshift(hoje);

    const { data: fotosRows } = await sb.from("bi_fotos_ranking").select("slug,url");
    const fotoPorSlug = new Map((fotosRows ?? []).map((f: any) => [f.slug, f.url]));
    const fotoDe = { get: (nome: string) => fotoPorSlug.get(slugCompleto(nome)) ?? fotoPorSlug.get(slugDe(nome)) };

    const { data: metaVendRows } = await sb.from("bi_meta_vendedor").select("slug,meta");
    const metaVendDe = new Map((metaVendRows ?? []).map((m: any) => [m.slug, Number(m.meta) || 0]));

    const { data: bvRows } = await sb.from("bic_vendedor").select("carteira,janela,pct_conversao_7d,resposta_mediana_min,pct_resp_15min,clientes_ativos,ticket_com_conversa,pct_carinhoso");
    const bvByCart = new Map<string, any>();
    for (const r of (bvRows ?? [])) { const c = bvByCart.get(r.carteira); if (!c || String(r.janela) > String(c.janela)) bvByCart.set(r.carteira, r); }
    const { data: perRows } = await sb.from("bic_persona").select("carteira,persona");
    const perByCart = new Map((perRows ?? []).map((p: any) => [p.carteira, p.persona]));
    const elogioDe = (slug: string) => {
      const bv = bvByCart.get(slug); const per: any = perByCart.get(slug);
      if (!bv && !per) return null;
      const q: string[] = [];
      if (bv) {
        const rm = Number(bv.resposta_mediana_min);
        if (isFinite(rm) && rm > 0 && rm <= 5) q.push(`Responde rapido — mediana de ${rm.toFixed(1).replace(".", ",")} min`);
        else if (Number(bv.pct_resp_15min) >= 60) q.push(`${Math.round(Number(bv.pct_resp_15min))}% das respostas em ate 15 min`);
        if (Number(bv.pct_conversao_7d) >= 8) q.push(`Conversao de ${Math.round(Number(bv.pct_conversao_7d))}% em 7 dias`);
        if (Number(bv.clientes_ativos) >= 50) q.push(`${bv.clientes_ativos} clientes ativos na conversa`);
        if (Number(bv.ticket_com_conversa) > 0) q.push(`Ticket medio de R$ ${Math.round(Number(bv.ticket_com_conversa))}`);
        if (Number(bv.pct_carinhoso) >= 20) q.push("Atendimento caloroso e proximo");
      }
      const arquetipo = per && typeof per === "object" ? (per.arquetipo ?? null) : null;
      const taglineRaw = per && typeof per === "object" ? (per.tagline ?? null) : null;
      const tagline = taglineRaw ? String(taglineRaw).split(" — ")[0] : null;
      return { arquetipo, tagline, qualidades: q.slice(0, 3) };
    };

    const { data: cfg, error: cfgErr } = await sb.from("bi_config").select("valor").eq("chave", "v2_anon_key").single();
    if (cfgErr || !cfg) throw new Error("bi_config sem v2_anon_key");
    const v2Key = cfg.valor;
    const hdr = { apikey: v2Key, Authorization: "Bearer " + v2Key };
    const criterioUrl = url.searchParams.get("criterio") ? criterioDe(url.searchParams.get("criterio")) : null;
    if (url.searchParams.get("criterio") && !criterioUrl) return resposta({ erro: "criterio invalido: marque venda padrao ou manifesto" }, 400);
    const crit: Criterio = criterioUrl ?? criterioDe(daFilial(cfgMap, "ranking_criterio", grupo)) ?? CRITERIO_PADRAO;
    const tvs = [crit.venda && 1, crit.manifesto && 14].filter(Boolean) as number[];
    const dia = diaParam && /^\d{4}-\d{2}-\d{2}$/.test(diaParam) ? diaParam : hoje;
    const aoVivo = dia === hoje;
    const inF = "codfilial=in.(" + filiais.join(",") + ")";
    const ini = dia + "T00:00:00-03:00";
    const fim = proxDia(dia) + "T00:00:00-03:00";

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

    // vendas: tvs do criterio (padrao 1 e 14), do dia pela data do criterio (padrao emissao), filiais
    // escolhidas, sem cancelado (posicao nula fica, como no VendasPro); `soFaturados` deixa so "F - Faturado"
    const cols = "id,pedido,vlr_atendido,nome_usuario,codusr,codcli,posicao,tipo,tv,codfilial,data_emissao";
    const filtroDia = crit.data === "faturamento"
      ? "&datafat=eq." + dia
      : "&data_emissao=gte." + encodeURIComponent(ini) + "&data_emissao=lt." + encodeURIComponent(fim);
    const linhas = await buscar("select=" + cols + "&tv=in.(" + tvs.join(",") + ")&" + inF + filtroDia);

    // CONTINGÊNCIA PELA FAIVES (§225 do Pulse, 28/11/2026): a API de consulta do WinThor caiu e o
    // Pulse grava em bi_contingencia_pedidos o que a Faives lê do WinThor (mesmo nº de pedido, valor
    // atendido, tipo de venda). Chave `ranking_faives` em Admin (novo) › Dev › Interruptores
    // (crm_config.interruptores): "todos" = todas as TVs; "so_dev" = só o painel aberto com
    // ?fonte=faives. Desligado (ou ausente) = NADA muda: a tabela nem é lida. O WinThor sempre vence:
    // pedido que já está no faturamento não entra de novo.
    let contingencia: null | { capturadoEm: string | null; devolucoes: boolean } = null;
    let interruptores: Record<string, unknown> = {};
    try {
      const { data: cc } = await sb.from("crm_config").select("interruptores").eq("id", 1).maybeSingle();
      interruptores = ((cc as any)?.interruptores ?? {}) as Record<string, unknown>;
      const pos = String(interruptores.ranking_faives ?? "desligado");
      const fonte = url.searchParams.get("fonte");
      if ((pos === "todos" && fonte !== "winthor") || (pos === "so_dev" && fonte === "faives")) contingencia = { capturadoEm: null, devolucoes: false };
    } catch (_e) { contingencia = null; }
    if (contingencia) {
      const doWinthor = new Set(linhas.map((p) => Number(p.pedido)));
      const { data: cont } = await sb.from("bi_contingencia_pedidos")
        .select("numero,rca,nome_ranking,codcli,cliente,data,total,status,tipo_venda,codfilial,capturado_em")
        .eq("data", dia).in("codfilial", filiais).in("tipo_venda", tvs).not("detalhado_em", "is", null).neq("status", "cancelado");
      const posicao = (s: string) => s === "faturado" ? FATURADO : s === "bloqueado" ? "B - Bloqueado" : "L - Liberado";
      for (const c of (cont ?? []) as any[]) {
        if (!contingencia.capturadoEm || String(c.capturado_em) > contingencia.capturadoEm) contingencia.capturadoEm = String(c.capturado_em);
        if (doWinthor.has(Number(c.numero)) || !c.nome_ranking) continue;
        linhas.push({ id: Number(c.numero), pedido: Number(c.numero), vlr_atendido: Number(c.total ?? 0), nome_usuario: c.nome_ranking, codusr: c.rca ?? null, codcli: c.codcli, posicao: posicao(String(c.status)), tipo: "VENDA", tv: c.tipo_venda, codfilial: c.codfilial, data_emissao: dia + "T12:00:00-03:00" });
      }
    }
    let pedidos = linhas.filter((p) => p.posicao !== CANCELADO && p.nome_usuario != null && String(p.nome_usuario).trim() !== "" && (!crit.soFaturados || p.posicao === FATURADO));

    // devolucoes: tipo DEV lancada no dia (datafat), de pedido que tem venda tv 1/14
    const devsTodas = crit.devolucoes ? await buscar("select=id,pedido,vlr_atendido,nome_usuario,codfilial&tipo=eq.DEV&" + inF + "&datafat=eq." + dia) : [];
    const comVenda = new Set<number>();
    const pedsDev = [...new Set(devsTodas.map((d) => d.pedido).filter((p) => p != null))] as number[];
    for (let i = 0; i < pedsDev.length; i += 100) {
      const parte = pedsDev.slice(i, i + 100);
      const r = await fetch(V2_URL + "/rest/v1/faturamento?select=pedido&tv=in.(" + tvs.join(",") + ")&pedido=in.(" + parte.join(",") + ")&limit=1000", { headers: hdr });
      if (!r.ok) throw new Error("v2 HTTP " + r.status + ": " + (await r.text()).slice(0, 200));
      for (const x of await r.json()) comVenda.add(x.pedido);
    }
    const devs = devsTodas.filter((d) => comVenda.has(d.pedido) && d.nome_usuario != null);
    const chaveNome = (n: unknown) => String(n ?? "").trim().toUpperCase();
    const devPorNome = new Map<string, number>();
    for (const d of devs) devPorNome.set(chaveNome(d.nome_usuario), (devPorNome.get(chaveNome(d.nome_usuario)) ?? 0) + Number(d.vlr_atendido ?? 0));
    let devTotal = devs.reduce((s, d) => s + Number(d.vlr_atendido ?? 0), 0);
    const devPedidos = new Set(devs.map((d) => d.pedido)).size;
    // contingência: o dia sem nenhuma devolução do WinThor usa o resumo do gestor da Faives (agrupado,
    // não vem por pedido). O grupo "28 - NOME" casa com o vendedor pelo nome; o que não casar entra só
    // no total, como a devolução de quem não vendeu.
    if (contingencia && crit.devolucoes && devsTodas.length === 0) {
      const { data: dc } = await sb.from("bi_contingencia_devolucoes").select("descricao,valor,codfilial").eq("dia", dia).in("codfilial", filiais);
      for (const d of (dc ?? []) as any[]) {
        const v = Number(d.valor ?? 0);
        if (!v) continue;
        const k = chaveNome(String(d.descricao).replace(/^\s*\d+\s*[-–]\s*/, ""));
        devPorNome.set(k, (devPorNome.get(k) ?? 0) + v);
        devTotal += v;
        contingencia.devolucoes = true;
      }
    }

    const codclisAll = [...new Set(pedidos.map((p) => p.codcli).filter((c) => c != null))] as number[];
    const nomeCli = new Map<number, string>();
    for (let i = 0; i < codclisAll.length; i += 100) {
      const parte = codclisAll.slice(i, i + 100);
      const { data: cli } = await sb.from("wth_carteira").select("codcli,nome").in("codcli", parte);
      for (const c of (cli ?? [])) { if (!nomeCli.has(c.codcli)) nomeCli.set(c.codcli, c.nome); }
    }
    const nomeClienteDe = (codcli: number | null) => (codcli != null ? nomeCli.get(codcli) : null) || (codcli != null ? ("Cliente " + codcli) : "Cliente");

    const nomeExib = new Map<string, string>();
    for (const p of pedidos) { const k = chaveNome(p.nome_usuario); if (!nomeExib.has(k)) nomeExib.set(k, String(p.nome_usuario).trim()); }

    const ultimoDe = new Map<string, { pedido: number; codcli: number | null; valor: number }>();
    for (const p of pedidos) {
      const k = chaveNome(p.nome_usuario);
      const cur = ultimoDe.get(k);
      if (!cur || p.pedido > cur.pedido) ultimoDe.set(k, { pedido: p.pedido, codcli: p.codcli ?? null, valor: Number(p.vlr_atendido ?? 0) });
    }
    const ultimaDe = (k: string) => { const u = ultimoDe.get(k); if (!u) return null; return { cliente: nomeClienteDe(u.codcli), valor: Math.round(u.valor * 100) / 100 }; };

    const r2 = (n: number) => Math.round(n * 100) / 100;
    const porVendedor = new Map<string, { bruto: number; pedidos: Set<number>; clientes: Set<number> }>();
    for (const p of pedidos) {
      const k = chaveNome(p.nome_usuario);
      const v = porVendedor.get(k) ?? { bruto: 0, pedidos: new Set<number>(), clientes: new Set<number>() };
      v.bruto += Number(p.vlr_atendido ?? 0); v.pedidos.add(p.pedido); if (p.codcli != null) v.clientes.add(p.codcli);
      porVendedor.set(k, v);
    }
    // so quem vendeu tem linha (como no VendasPro); a devolucao de quem nao vendeu entra so no total
    // ESCONDIDOS (aba Consultores do Ranking, 15/10/2026): o supervisor marca quem nao aparece no
    // ranking da filial dele. A pessoa sai da lista e da chamada de venda; as vendas dela continuam no
    // total da filial (o dinheiro entrou). Sem grupo (todas as filiais) nao ha lista.
    let ocultos = new Set<string>();
    try { const o = JSON.parse(daFilial(cfgMap, "ranking_ocultos", grupo, false) ?? "[]"); if (Array.isArray(o)) ocultos = new Set(o.map(chaveNome)); } catch (_e) { /* lista invalida = ninguem escondido */ }
    const ranking = [...porVendedor.entries()].filter(([k]) => !ocultos.has(k)).map(([k, v]) => {
      const nome = nomeExib.get(k) ?? k; const dev = devPorNome.get(k) ?? 0;
      return {
        nome, bruto: r2(v.bruto), devolucoes: r2(dev), liquido: r2(v.bruto - dev),
        pedidos: v.pedidos.size, clientes: v.clientes.size, foto: fotoDe.get(nome) ?? null,
        elogio: elogioDe(slugDe(nome)), ultima: ultimaDe(k), meta: metaVendDe.get(slugDe(nome)) || 0,
      };
    }).sort((a, b) => b.liquido - a.liquido);

    // META DO MÊS (03/12/2026): meta_mes:<grupo> (R$, vale até mudar) e o vendido no mês até hoje =
    // dias fechados (dia 1 até ontem, lib/vendasPeriodo.ts, mesma conta) + o dia de hoje calculado acima.
    // Metas individuais do mês em meta_mes_vendedores:<grupo> ({slug: R$}); no ranking vira só a %.
    // Só ao vivo; se a conta do mês falhar o painel segue sem o quadro.
    let mes: any = null;
    const metaMes = Number(daFilial(cfgMap, "meta_mes", grupo) ?? 0) || 0;
    let metasMesVend: Record<string, number> = {};
    try { const o = JSON.parse(daFilial(cfgMap, "meta_mes_vendedores", grupo) ?? "{}"); if (o && typeof o === "object" && !Array.isArray(o)) metasMesVend = o; } catch (_e) { /* invalido = sem metas */ }
    const temMetaVend = Object.values(metasMesVend).some((v) => Number(v) > 0);
    if (aoVivo && !querVendas && !criterioUrl && (metaMes > 0 || temMetaVend)) {
      try {
        const de = dia.slice(0, 8) + "01";
        const fechados = await vendasPeriodo(sb, hdr, { de, ate: dia, filiais, crit: { tvs, data: crit.data, soFaturados: crit.soFaturados, devolucoes: crit.devolucoes }, contingencia: !!contingencia });
        const hojeNome = new Map<string, number>();
        for (const [k, v] of porVendedor) hojeNome.set(k, v.bruto);
        for (const [k, v] of devPorNome) hojeNome.set(k, (hojeNome.get(k) ?? 0) - v);
        const liquidoHoje = pedidos.reduce((s, p) => s + Number(p.vlr_atendido ?? 0), 0) - devTotal;
        mes = { meta: metaMes, de, ate: dia, liquido: r2(fechados.liquido + liquidoHoje) };
        for (const e of ranking as any[]) {
          const m = Number(metasMesVend[slugDe(e.nome)]) || 0;
          if (!m) continue;
          const k = chaveNome(e.nome);
          const liq = r2((fechados.porNome[k] ?? 0) + (hojeNome.get(k) ?? 0));
          e.metaMes = m; e.mesLiquido = liq; e.mesPct = Math.floor((liq / m) * 100);
        }
      } catch (_e) { mes = null; }
    }

    // DUPLAS JUNTAS (demanda #13, lib/duplas.ts): chave `ranking_duplas` em Admin (novo) › Dev › Interruptores
    // do Pulse. "todos" = as TVs e todo mundo; "so_dev" = só o painel aberto com ?duplas=1. Desligado = a
    // tabela nem é lida. O `ranking` por pessoa não muda; a lista com as duplas vai à parte.
    let rankingDuplas: any[] | null = null;
    if (!querVendas && duplasLigadas(interruptores.ranking_duplas, url.searchParams.get("duplas"))) {
      try {
        const [dm, ac, cr, vp] = await Promise.all([
          sb.from("dupla_manual").select("email_a,email_b").is("desfeita_em", null).order("criada_em"),
          sb.from("acesso").select("email,carteira").eq("ativo", true),
          sb.from("vw_carteira_rca").select("rca_num,slug"),
          sb.from("vender_por").select("email,rca_num").order("em"),
        ]);
        if (dm.error || ac.error || cr.error) throw new Error("duplas");
        const carteirasDe = new Map<string, string[]>();
        for (const a of (ac.data ?? []) as any[]) {
          if (!a.email || !a.carteira) continue;
          const e = String(a.email).toLowerCase();
          carteirasDe.set(e, [...(carteirasDe.get(e) ?? []), String(a.carteira)]);
        }
        const rcasDaCarteira = new Map<string, number[]>();
        for (const c of (cr.data ?? []) as any[]) if (c.rca_num != null) rcasDaCarteira.set(String(c.slug), [...(rcasDaCarteira.get(String(c.slug)) ?? []), Number(c.rca_num)]);
        const membro = (email: string): MembroDupla => {
          const e = email.toLowerCase();
          const carteiras = carteirasDe.get(e) ?? ["u:" + e];
          const nome = carteiras[0].startsWith("u:") ? e.split("@")[0] : carteiras[0];
          return { rcas: carteiras.flatMap((c) => rcasDaCarteira.get(c) ?? []), nome, foto: fotoDe.get(nome) ?? null };
        };
        const pares: MembroDupla[][] = ((dm.data ?? []) as any[]).map((d) => [membro(String(d.email_a)), membro(String(d.email_b))]);
        // DUPLAS da vendedora de apoio (vender_por do Pulse, §246): uma dupla dela com cada vendedor que ela apoia
        // (a parte dela, a da própria carteira, aparece em cada uma). Falha ao ler vender_por = só as duplas, como antes.
        if (!vp.error) {
          const slugDoRca = new Map<number, string>();
          for (const c of (cr.data ?? []) as any[]) if (c.rca_num != null && !slugDoRca.has(Number(c.rca_num))) slugDoRca.set(Number(c.rca_num), String(c.slug));
          const apoiados = new Map<string, number[]>();
          for (const v of (vp.data ?? []) as any[]) {
            const e = String(v.email ?? "").toLowerCase();
            if (e) apoiados.set(e, [...(apoiados.get(e) ?? []), Number(v.rca_num)]);
          }
          for (const [email, rcas] of apoiados) {
            const apoio = membro(email);
            const deles = rcas.filter((r) => !apoio.rcas.includes(r));
            if (!deles.length) continue;
            const outros = deles.map((r): MembroDupla => { const nome = slugDoRca.get(r) ?? "RCA " + r; return { rcas: [r], nome, foto: fotoDe.get(nome) ?? null }; });
            // decisão do dono (10/12/2026): o time não gostou do quadrado de 4; a apoio aparece numa dupla com
            // cada vendedor que ela apoia (Kamilly e Francisco, Kamilly e Sérgio, Kamilly e Jacques).
            for (const o of outros) pares.push([{ ...apoio, compartilhada: true }, o]);
          }
        }
        const rcaPorNome = rcaMaisFrequente(pedidos.map((p) => ({ chave: chaveNome(p.nome_usuario), rca: p.codusr })));
        rankingDuplas = juntarDuplas(ranking as any[], pares, (nome) => rcaPorNome.get(chaveNome(nome)) ?? null);
      } catch (_e) { rankingDuplas = null; /* sem as duplas, o painel segue individual */ }
    }

    if (querVendas) {
      const agg = new Map<string, any>(ranking.map((e: any, i: number) => [chaveNome(e.nome), { total: e.liquido, pedidos: e.pedidos, posicao: i + 1 }]));
      const vendas = pedidos.filter((p) => !ocultos.has(chaveNome(p.nome_usuario))).sort((a, b) => a.pedido - b.pedido).map((p) => {
        const nome = String(p.nome_usuario).trim(); const a = agg.get(chaveNome(nome)) ?? {};
        return { pedido: p.pedido, vendedor: nome, cliente: nomeClienteDe(p.codcli ?? null), valor: r2(Number(p.vlr_atendido ?? 0)), foto: fotoDe.get(nome) ?? null, elogio: elogioDe(slugDe(nome)), total: a.total ?? null, pedidos: a.pedidos ?? null, posicao: a.posicao ?? null };
      });
      return resposta({ dia, geradoEm: new Date().toISOString(), vendas });
    }

    const bruto = r2(pedidos.reduce((s, p) => s + Number(p.vlr_atendido ?? 0), 0));
    const clientesTotal = new Set(pedidos.filter((p) => p.codcli != null).map((p) => p.codcli)).size;
    const payload: any = {
      geradoEm: new Date().toISOString(), dia, aoVivo, meta, metaPositivacao, mes, musica, diasDisponiveis, filiais, grupo,
      criterio: descreverCriterio(crit).texto + "; filiais " + filiais.join(", "),
      criterioInfo: descreverCriterio(crit),
      totais: { bruto, devolucoes: r2(devTotal), liquido: r2(bruto - devTotal), pedidos: new Set(pedidos.map((p) => p.pedido)).size, dev_pedidos: devPedidos, clientes: clientesTotal },
      ranking,
    };
    if (rankingDuplas) payload.rankingDuplas = rankingDuplas;
    if (diaParam && !aoVivo && pedidos.length === 0 && devs.length === 0) payload.semDados = true;
    if (contingencia) {
      payload.contingencia = {
        fonte: "faives", capturadoEm: contingencia.capturadoEm, devolucoes: contingencia.devolucoes,
        aviso: "Valores provisórios: vendas lidas da Faives enquanto a consulta do WinThor está fora" + (contingencia.devolucoes ? "; devoluções pelo resumo do gestor" : "; sem devoluções") + ".",
      };
    }

    // espelho e foto so do painel das TVs (filiais padrao) e do dia de hoje — nunca com a contingência
    // (numero provisorio nao vira foto do dia nem espelho)
    if (aoVivo && usouPadrao && !criterioUrl && !contingencia) {
      try {
        await sb.from("bi_pedidos_dia").delete().neq("pedido", -1);
        if (pedidos.length > 0) {
          await sb.from("bi_pedidos_dia").insert(pedidos.map((p) => ({ pedido: p.pedido, vendedor: String(p.nome_usuario ?? "").trim(), vlr_atendido: p.vlr_atendido, codcli: p.codcli, posicao: p.posicao, data_emissao: p.data_emissao, origem_id: p.id })));
        }
        const { data: ult } = await sb.from("bi_ranking_snapshots").select("capturado_em").eq("dia", hoje).order("capturado_em", { ascending: false }).limit(1);
        const ultimaMs = ult?.length ? new Date(ult[0].capturado_em).getTime() : 0;
        if (Date.now() - ultimaMs > SNAPSHOT_MIN * 60 * 1000) await sb.from("bi_ranking_snapshots").insert({ dia: hoje, payload });
      } catch (_e) { /* best-effort */ }
    }

    return resposta(payload);
  } catch (e) { return resposta({ erro: (e as Error).message }, 500); }
}
