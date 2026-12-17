import { quemConfigura, lerDaFilial, gravarDaFilial } from "@/lib/config";

export const dynamic = "force-dynamic";

// Meta do dia da filial (bi_config.meta_dia:<grupo>, em R$). Admin ou supervisor da filial.
// `?tipo=mes`: a meta do mês (bi_config.meta_mes:<grupo>, 03/12/2026), vale até mudar, sem herança.
// `?tipo=positivacao`: a meta de positivação do dia (bi_config.meta_positivacao:<grupo>, em clientes, 17/12/2026).
// Sem meta própria vale a antiga, de todas as TVs. Escrita SÓ no murano-conversas (bi_config).
const base = (req: Request) => {
  const tipo = new URL(req.url).searchParams.get("tipo");
  return tipo === "mes" ? "meta_mes" : tipo === "positivacao" ? "meta_positivacao" : "meta_dia";
};

export async function GET(req: Request) {
  const q = quemConfigura(req);
  if (q instanceof Response) return q;
  try {
    const { valor, herdado } = await lerDaFilial(base(req), q.grupo);
    return Response.json({ meta: Number(valor ?? 0) || 0, herdado, grupo: q.grupo });
  } catch (e: any) {
    return Response.json({ error: e?.message ?? String(e) }, { status: 500 });
  }
}

export async function POST(req: Request) {
  const q = quemConfigura(req);
  if (q instanceof Response) return q;
  let b: any;
  try { b = await req.json(); } catch { return Response.json({ error: "body inválido" }, { status: 400 }); }
  const meta = Math.max(0, Math.round(Number(b?.meta ?? 0)));
  if (!isFinite(meta)) return Response.json({ error: "meta inválida" }, { status: 400 });
  const erro = await gravarDaFilial(base(req), q.grupo, String(meta));
  if (erro) return Response.json({ error: erro }, { status: 500 });
  return Response.json({ ok: true, meta, grupo: q.grupo });
}
