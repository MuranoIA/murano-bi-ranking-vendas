"use client";

import { useEffect, useState } from "react";
import { BOTAO_CONTORNO, BOTAO_PRIMARIO, CAMPO, CARTAO, ROTULO, avisoDe } from "../../componentes/estilo";
import { comGrupo, filiaisDoGrupo, rotuloDoGrupo, type Grupo } from "@/lib/grupo";

type Aviso = { ok: boolean; texto: string } | null;
type MetaVendedor = { slug: string; nome: string; meta: number; metaMes: number };

const brl = (n: number) => "R$ " + n.toLocaleString("pt-BR");
const soDigitos = (t: string) => Math.max(0, Math.round(Number(t.replace(/[^\d]/g, "")) || 0));

// Meta do dia (a barra de progresso do painel), meta do mês (o quadro "Meta do mês" do painel, com o
// vendido no mês até hoje) e metas individuais (do dia: a tela "BATEU A META"; do mês: a % ao lado do
// nome no ranking). Carregadas só quando a aba abre.
export function Metas({ ativa, grupo }: { ativa: boolean; grupo: Grupo }) {
  const [jaAbriu, setJaAbriu] = useState(false);
  useEffect(() => { if (ativa) setJaAbriu(true); }, [ativa]);
  if (!jaAbriu) return null;
  return (
    <div className="grid items-start gap-4 lg:grid-cols-2">
      <div className="grid gap-4">
        <MetaDoDia grupo={grupo} tipo="dia" />
        <MetaDoDia grupo={grupo} tipo="positivacao" />
        <MetaDoDia grupo={grupo} tipo="mes" />
      </div>
      <MetasIndividuais grupo={grupo} />
    </div>
  );
}

const TEXTO = {
  dia: { titulo: "Meta do dia", desc: "Aparece no ranking como barra de progresso. Vale para todos os dias até você mudar.", salvo: "Meta do dia", id: "rk-meta", ex: "ex: 50000" },
  positivacao: { titulo: "Meta de positivação do dia", desc: "Quantos clientes diferentes o time quer positivar no dia. Aparece no quadro Positivação do dia com barra e porcentagem. Vale para todos os dias até você mudar.", salvo: "Meta de positivação", id: "rk-meta-positivacao", ex: "ex: 120" },
  mes: { titulo: "Meta do mês", desc: "Aparece no ranking com o vendido no mês até hoje e a porcentagem atingida. Vale para todos os meses até você mudar.", salvo: "Meta do mês", id: "rk-meta-mes", ex: "ex: 3000000" },
} as const;

function MetaDoDia({ grupo, tipo }: { grupo: Grupo; tipo: "dia" | "mes" | "positivacao" }) {
  const t = TEXTO[tipo];
  const api = tipo === "dia" ? "/api/meta" : "/api/meta?tipo=" + tipo;
  // a de positivação é em clientes, não em R$
  const fmt = (n: number) => (tipo === "positivacao" ? n.toLocaleString("pt-BR") + (n === 1 ? " cliente" : " clientes") : brl(n));
  const [atual, setAtual] = useState<number | null>(null);
  const [vendido, setVendido] = useState<{ liquido: number; nomeMes: string } | null>(null);
  const [valor, setValor] = useState("");
  const [salvando, setSalvando] = useState(false);
  const [aviso, setAviso] = useState<Aviso>(null);

  useEffect(() => {
    fetch(comGrupo(api, grupo))
      .then((r) => r.json())
      .then((j) => {
        const m = Number(j?.meta ?? 0) || 0;
        setAtual(m);
        setValor(m ? String(m) : "");
      })
      .catch(() => setAviso({ ok: false, texto: "Não consegui ler a meta atual." }));
  }, [grupo, api]);

  // o vendido no mês sai do próprio painel da filial (a mesma conta das TVs); só vem com meta do mês salva
  useEffect(() => {
    if (tipo !== "mes" || !atual) { setVendido(null); return; }
    fetch("/api/painel?filiais=" + filiaisDoGrupo(grupo).join(","), { cache: "no-store" })
      .then((r) => r.json())
      .then((d) => {
        if (!d?.mes) return setVendido(null);
        const nomeMes = new Intl.DateTimeFormat("pt-BR", { month: "long", timeZone: "America/Belem" }).format(new Date(d.mes.ate + "T12:00:00-03:00"));
        setVendido({ liquido: Number(d.mes.liquido) || 0, nomeMes: nomeMes.charAt(0).toUpperCase() + nomeMes.slice(1) });
      })
      .catch(() => setVendido(null));
  }, [tipo, grupo, atual]);

  // 0 = sem meta: o quadro da meta some do painel
  async function salvar(m: number) {
    setSalvando(true);
    setAviso(null);
    try {
      const r = await fetch(comGrupo(api, grupo), {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ meta: m }),
      });
      const j = await r.json().catch(() => ({}));
      if (!r.ok) throw new Error(j?.error ?? `erro ${r.status}`);
      setAtual(j.meta);
      setValor(j.meta ? String(j.meta) : "");
      setAviso({ ok: true, texto: j.meta ? `${t.salvo}: ${fmt(j.meta)}.` : tipo === "positivacao" ? "Sem meta: o quadro mostra só o número." : "Sem meta: o quadro some do ranking." });
    } catch (e: any) {
      setAviso({ ok: false, texto: "Não foi possível salvar a meta: " + (e?.message ?? e) });
    } finally {
      setSalvando(false);
    }
  }

  return (
    <section className={CARTAO}>
      <h2 className="text-[18px] font-bold">{t.titulo}</h2>
      <p className="mt-1 text-[13.5px] leading-5 text-v2-tinta-fraca">{t.desc}</p>
      <p className="mt-3 text-[13px] text-v2-tinta-fraca">
        Atual:{" "}
        <b className="tabular-nums text-v2-tinta">
          {atual == null ? "carregando…" : atual ? fmt(atual) : "sem meta (barra oculta)"}
        </b>
      </p>
      <label className={ROTULO + " mt-3"} htmlFor={t.id}>
        {tipo === "positivacao" ? "Novo valor (clientes)" : "Novo valor (R$)"}
      </label>
      <input
        id={t.id}
        inputMode="numeric"
        value={valor}
        onChange={(e) => setValor(e.target.value)}
        onKeyDown={(e) => e.key === "Enter" && !salvando && salvar(soDigitos(valor))}
        placeholder={t.ex}
        className={CAMPO + " tabular-nums"}
      />
      <div className="mt-3 flex flex-wrap gap-2">
        <button onClick={() => salvar(soDigitos(valor))} disabled={salvando} data-ripple className={BOTAO_PRIMARIO}>
          {salvando ? "Salvando…" : "Salvar meta"}
        </button>
        <button
          onClick={() => salvar(0)}
          disabled={salvando}
          data-ripple
          title="Nenhuma meta — o quadro da meta some do ranking"
          className={BOTAO_CONTORNO}
        >
          Sem meta
        </button>
      </div>
      {aviso && <p role="status" className={avisoDe(aviso.ok)}>{aviso.texto}</p>}
      {tipo === "mes" && atual && vendido ? (
        <div className="mt-3 rounded-lg bg-v2-superficie-2 p-3 text-[13px] text-v2-tinta-fraca ring-1 ring-inset ring-v2-linha">
          {vendido.nomeMes} até hoje: <b className="tabular-nums text-v2-tinta">{brl(Math.round(vendido.liquido))}</b> ·{" "}
          {((vendido.liquido / atual) * 100).toLocaleString("pt-BR", { maximumFractionDigits: 1 })}% da meta
          <div className="mt-1.5 h-2 overflow-hidden rounded-full bg-v2-linha">
            <div className="h-full bg-v2-azul" style={{ width: Math.max(0, Math.min(100, (vendido.liquido / atual) * 100)) + "%" }} />
          </div>
        </div>
      ) : null}
    </section>
  );
}

function MetasIndividuais({ grupo }: { grupo: Grupo }) {
  const [metas, setMetas] = useState<MetaVendedor[] | null>(null);
  const [salvando, setSalvando] = useState(false);
  const [aviso, setAviso] = useState<Aviso>(null);

  useEffect(() => {
    fetch(comGrupo("/api/ranking/metas-individuais", grupo))
      .then((r) => r.json())
      .then((j) => setMetas(Array.isArray(j?.metas) ? j.metas.map((m: any) => ({ ...m, metaMes: Number(m.metaMes) || 0 })) : []))
      .catch(() => {
        setMetas([]);
        setAviso({ ok: false, texto: "Não consegui ler os vendedores." });
      });
  }, [grupo]);

  async function salvar() {
    setSalvando(true);
    setAviso(null);
    try {
      const r = await fetch(comGrupo("/api/ranking/metas-individuais", grupo), {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ metas }),
      });
      const j = await r.json().catch(() => ({}));
      if (!r.ok) throw new Error(j?.error ?? `erro ${r.status}`);
      setAviso({ ok: true, texto: "Metas salvas." });
    } catch (e: any) {
      setAviso({ ok: false, texto: "Não foi possível salvar as metas: " + (e?.message ?? e) });
    } finally {
      setSalvando(false);
    }
  }

  // mostra a tela "BATEU A META" nas TVs com o valor digitado, mesmo sem salvar
  async function prever(m: MetaVendedor) {
    if (!m.meta) return;
    setAviso(null);
    try {
      const r = await fetch(comGrupo("/api/ranking/metabatida", grupo), {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ slug: m.slug, nome: m.nome, meta: m.meta }),
      });
      const j = await r.json().catch(() => ({}));
      if (!r.ok) throw new Error(j?.error ?? `erro ${r.status}`);
      setAviso({ ok: true, texto: `Tela de meta batida de ${m.nome} enviada às TVs.` });
    } catch (e: any) {
      setAviso({ ok: false, texto: "Não foi possível exibir a tela: " + (e?.message ?? e) });
    }
  }

  return (
    <section className={CARTAO}>
      <h2 className="text-[18px] font-bold">Metas individuais</h2>
      <p className="mt-1 text-[13.5px] leading-5 text-v2-tinta-fraca">
        Meta de vendas (R$) por vendedor de <b>{rotuloDoGrupo(grupo)}</b> (quem vendeu nessa filial nos últimos 45 dias).
        A do dia mostra a tela <b>BATEU A META</b> nas TVs; a do mês aparece como porcentagem ao lado do nome no
        ranking. Vazio ou 0 é sem meta.
      </p>
      <div className="mt-3 flex items-center gap-2 border-b border-v2-linha pb-1.5 text-[11.5px] font-bold uppercase tracking-[0.06em] text-v2-tinta-fraca">
        <span className="flex-1">Vendedor</span>
        <span className="w-28 text-right">Do dia</span>
        <span className="w-28 text-right">Do mês</span>
        <span className="w-11" />
      </div>
      <div className="divide-y divide-v2-linha">
        {metas === null ? (
          <p className="py-3 text-[13px] text-v2-tinta-fraca">Carregando vendedores…</p>
        ) : metas.length === 0 ? (
          <p className="py-3 text-[13px] text-v2-tinta-fraca">Nenhum vendedor encontrado.</p>
        ) : (
          metas.map((m, i) => (
            <div key={m.slug} className="flex items-center gap-2 py-2">
              <span className="min-w-0 flex-1 truncate text-[14px] font-semibold">{m.nome}</span>
              <input
                aria-label={`Meta do dia de ${m.nome}`}
                inputMode="numeric"
                value={m.meta ? String(m.meta) : ""}
                onChange={(e) => {
                  const v = soDigitos(e.target.value);
                  setMetas((p) => (p ? p.map((x, ix) => (ix === i ? { ...x, meta: v } : x)) : p));
                }}
                placeholder="0"
                className="h-11 w-28 rounded-lg border border-v2-linha-forte bg-v2-superficie px-3 text-right text-base font-bold tabular-nums outline-none focus:border-v2-azul"
              />
              <input
                aria-label={`Meta do mês de ${m.nome}`}
                inputMode="numeric"
                value={m.metaMes ? String(m.metaMes) : ""}
                onChange={(e) => {
                  const v = soDigitos(e.target.value);
                  setMetas((p) => (p ? p.map((x, ix) => (ix === i ? { ...x, metaMes: v } : x)) : p));
                }}
                placeholder="0"
                className="h-11 w-28 rounded-lg border border-v2-linha-forte bg-v2-superficie px-3 text-right text-base font-bold tabular-nums outline-none focus:border-v2-azul"
              />
              <button
                onClick={() => prever(m)}
                disabled={!m.meta}
                data-ripple
                aria-label={`Ver a tela de meta batida de ${m.nome} nas TVs`}
                title={m.meta ? `Ver a tela BATEU A META de ${m.nome} nas TVs` : "Defina uma meta para ver a tela"}
                className="flex h-11 w-11 shrink-0 items-center justify-center rounded-lg text-[16px] ring-1 ring-inset ring-v2-linha-forte hover:bg-v2-azul-claro disabled:opacity-40"
              >
                👁
              </button>
            </div>
          ))
        )}
      </div>
      <button
        onClick={salvar}
        disabled={salvando || metas === null || metas.length === 0}
        data-ripple
        className={BOTAO_PRIMARIO + " mt-3"}
      >
        {salvando ? "Salvando…" : "Salvar metas"}
      </button>
      {aviso && <p role="status" className={avisoDe(aviso.ok)}>{aviso.texto}</p>}
    </section>
  );
}
