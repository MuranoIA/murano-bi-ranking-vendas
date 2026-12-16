import { test } from "node:test";
import assert from "node:assert/strict";
import { completarGrupos, lerFiliais, gruposMarcados, GRUPOS_FILIAL } from "../lib/rankingFiliais.ts";

test("Maranhão junta as filiais 3 e 4", () => {
  assert.deepEqual(GRUPOS_FILIAL.find((g) => g.id === "maranhao").filiais, [3, 4]);
});

test("filial 3 gravada antes da 4 vira o Maranhão inteiro", () => {
  assert.deepEqual(completarGrupos([3]), [3, 4]);
  assert.deepEqual(lerFiliais("[3]"), [3, 4]);
  assert.deepEqual(lerFiliais("3"), [3, 4]);
  assert.deepEqual(lerFiliais("4"), [3, 4]);
  assert.deepEqual(gruposMarcados(lerFiliais("[3]")), ["maranhao"]);
});

test("Belém não muda e não mistura com o Maranhão", () => {
  assert.deepEqual(lerFiliais("[1,2]"), [1, 2]);
  assert.deepEqual(completarGrupos([1]), [1, 2]);
  assert.deepEqual(lerFiliais("1,2,3"), [1, 2, 3, 4]);
});
