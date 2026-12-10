// Duplas juntas no ranking (lib/duplas.ts). Rodar: npm test
import { test } from "node:test";
import assert from "node:assert/strict";
import { DONO_EMAIL, duplasLigadas, duplasSoParaEle, juntarDuplas, rcaMaisFrequente } from "../lib/duplas.ts";

const e = (nome, liquido, pedidos = 1, extra = {}) => ({ nome, bruto: liquido, devolucoes: 0, liquido, pedidos, clientes: pedidos, foto: null, ...extra });
const RCA = { "THAMIRES SOUZA": 10, "JORGE LIMA": 53, "MONARA": 1, "MILENE": 28 };
const rcaDe = (n) => RCA[n] ?? null;
const par = (a, ra, b, rb) => [{ rcas: [ra], nome: a, foto: null }, { rcas: [rb], nome: b, foto: "f-" + b }];

test("interruptor: desligado, só para mim (com ?duplas=1) e para todos", () => {
  assert.equal(duplasLigadas(undefined, null), false);
  assert.equal(duplasLigadas("desligado", "1"), false);
  assert.equal(duplasLigadas("so_dev", null), false);
  assert.equal(duplasLigadas("so_dev", "1"), true);
  assert.equal(duplasLigadas("todos", null), true);
  assert.equal(duplasLigadas("todos", "0"), false);
});

test("só para mim: o link do controle leva ?duplas=1 só para o dono", () => {
  assert.equal(duplasSoParaEle("so_dev", DONO_EMAIL.toUpperCase()), true);
  assert.equal(duplasSoParaEle("so_dev", "thamires@muranoprofessional.com.br"), false);
  assert.equal(duplasSoParaEle("todos", DONO_EMAIL), false);
});

test("a dupla vira uma linha com a soma e a posição pela soma", () => {
  const r = [e("MONARA", 7000), e("THAMIRES SOUZA", 6000, 2), e("JORGE LIMA", 4000, 3)];
  const out = juntarDuplas(r, [par("thamires", 10, "jorge", 53)], rcaDe);
  assert.equal(out.length, 2);
  assert.equal(out[0].dupla, true);
  assert.equal(out[0].liquido, 10000);
  assert.equal(out[0].pedidos, 5);
  assert.deepEqual(out[0].membros.map((m) => m.nome), ["THAMIRES SOUZA", "JORGE LIMA"]);
  assert.equal(out[1].nome, "MONARA");
});

test("quem não vendeu hoje aparece na dupla com R$ 0 e a foto da carteira", () => {
  const out = juntarDuplas([e("THAMIRES SOUZA", 500)], [par("thamires", 10, "jorge", 53)], rcaDe);
  assert.equal(out.length, 1);
  assert.deepEqual(out[0].membros.map((m) => [m.nome, m.liquido, m.vendeu, m.foto]), [["THAMIRES SOUZA", 500, true, null], ["jorge", 0, false, "f-jorge"]]);
});

test("dupla em que ninguém vendeu não entra; quem não é de dupla fica como está", () => {
  const r = [e("MONARA", 7000), e("MILENE", 100)];
  const out = juntarDuplas(r, [par("thamires", 10, "jorge", 53)], rcaDe);
  assert.deepEqual(out, r);
});

test("meta do mês da dupla é a soma das metas individuais", () => {
  const r = [e("THAMIRES SOUZA", 1, 1, { metaMes: 100000, mesLiquido: 50000 }), e("JORGE LIMA", 1, 1, { metaMes: 50000, mesLiquido: 25000 })];
  const [d] = juntarDuplas(r, [par("thamires", 10, "jorge", 53)], rcaDe);
  assert.equal(d.metaMes, 150000);
  assert.equal(d.mesPct, 50);
});

test("uma pessoa nunca entra em duas linhas", () => {
  const r = [e("THAMIRES SOUZA", 10), e("JORGE LIMA", 10), e("MILENE", 10)];
  const out = juntarDuplas(r, [par("thamires", 10, "jorge", 53), par("thamires", 10, "milene", 28)], rcaDe);
  const nomes = out.flatMap((l) => (l.membros ? l.membros.filter((m) => m.vendeu).map((m) => m.nome) : [l.nome]));
  assert.equal(nomes.length, 3);
  assert.equal(new Set(nomes).size, 3);
});

test("RCA de cada nome é o mais frequente", () => {
  const m = rcaMaisFrequente([{ chave: "A", rca: 1 }, { chave: "A", rca: 2 }, { chave: "A", rca: 2 }, { chave: "B", rca: null }]);
  assert.equal(m.get("A"), 2);
  assert.equal(m.has("B"), false);
});

test("time da vendedora de apoio: quatro pessoas numa linha, a apoio em primeiro", () => {
  const R = { "KAMILLY": 51, "FRANCISCO": 2, "JACQUES": 22, "SERGIO": 60, "MONARA": 1 };
  const r = [e("MONARA", 9000), e("FRANCISCO", 5000), e("KAMILLY", 1000), e("SERGIO", 3000)];
  const time = [{ rcas: [51], nome: "kamilly", foto: null }, { rcas: [2], nome: "francisco", foto: null }, { rcas: [22], nome: "jacques", foto: "f-j" }, { rcas: [60], nome: "sergio", foto: null }];
  const out = juntarDuplas(r, [time], (n) => R[n] ?? null);
  assert.equal(out.length, 2);
  assert.equal(out[0].time, true);
  assert.equal(out[0].liquido, 9000);
  assert.deepEqual(out[0].membros.map((m) => [m.nome, m.liquido]), [["KAMILLY", 1000], ["FRANCISCO", 5000], ["SERGIO", 3000], ["jacques", 0]]);
  assert.equal(out[1].nome, "MONARA");
});

test("vendedora de apoio: uma dupla com cada vendedor, ela aparece em todas e some da lista individual", () => {
  const R = { "KAMILLY": 51, "FRANCISCO": 2, "JACQUES": 22, "SERGIO": 60, "MONARA": 1 };
  const r = [e("MONARA", 9000), e("FRANCISCO", 5000), e("KAMILLY", 1000), e("SERGIO", 3000)];
  const k = { rcas: [51], nome: "kamilly", foto: null, compartilhada: true };
  const v = (n, rca) => ({ rcas: [rca], nome: n, foto: null });
  const out = juntarDuplas(r, [[k, v("francisco", 2)], [k, v("sergio", 60)], [k, v("jacques", 22)]], (n) => R[n] ?? null);
  assert.deepEqual(out.map((l) => [l.nome, l.liquido]), [["MONARA", 9000], ["FRANCISCO e KAMILLY", 6000], ["SERGIO e KAMILLY", 4000], ["KAMILLY e jacques", 1000]]);
  assert.ok(out.every((l) => !l.time));
});
