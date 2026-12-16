import { test } from "node:test";
import assert from "node:assert/strict";

import {
  validarPlanoMeta,
  diasRestantesDoMes,
  statusEfetivoPlano,
  type ContextoValidacaoPlano,
} from "../lib/plano-meta.ts";

const ctx: ContextoValidacaoPlano = {
  mes: "2026-12",
  hoje: "2026-12-15",
  produtos: new Map([
    [
      "p1",
      { nome: "Camisa Aramis", preco_venda: 200, preco_custo: 100, estoque: 5 },
    ],
    [
      "p2",
      { nome: "Bermuda TXC", preco_venda: 100, preco_custo: null, estoque: 3 },
    ],
    [
      "p3",
      { nome: "Polo Reserva", preco_venda: 180, preco_custo: 90, estoque: 0 },
    ],
  ]),
  clientes: new Map([
    ["c1", { nome: "Maria Silva", telefone: "5511999990000" }],
    ["c2", { nome: "João Souza", telefone: null }],
  ]),
};

/** Plano válido de referência; cada teste clona e quebra uma coisa. */
// eslint-disable-next-line @typescript-eslint/no-explicit-any
function planoValido(): any {
  return {
    comentario_socio: "Foco em giro esta semana.",
    resumo: {
      meta: 30000,
      vendido: 18000,
      restante: 12000,
      percentual: 60,
      dias_restantes: 17,
      media_diaria_necessaria: 705.88,
      vendas_necessarias: 80,
    },
    dias: [
      {
        data: "2026-12-15", // hoje: permitido
        dia_semana: "qualquer-coisa", // deve ser recalculado
        meta_dia: 0, // zerada: deve virar a soma dos preços efetivos
        produtos_priorizar: [
          {
            produto_id: "p1",
            nome: "Nome inventado pela Muse",
            preco_venda: 999, // preço mentiroso: deve ser ignorado
            estrategia: "desconto",
            desconto_sugerido: 5, // percentual errado: deve ser recalculado
            preco_com_desconto: 160,
            motivo: "Parada há 40 dias",
          },
          {
            produto_id: "p2",
            nome: "Outro nome errado",
            preco_venda: 1,
            estrategia: "preco_cheio",
            desconto_sugerido: 30, // preço cheio: deve zerar
            preco_com_desconto: 70,
            motivo: "Novidade da semana",
          },
        ],
        clientes_contatar: [
          {
            cliente_id: "c1",
            nome: "Nome errado",
            telefone: "0000",
            motivo: "Comprou camisa mês passado",
            mensagem_whatsapp: "Oi Maria, chegou novidade!",
          },
        ],
        dica: "Postar story de manhã.",
      },
      {
        data: "2026-12-16",
        dia_semana: "quarta-feira",
        meta_dia: 500,
        produtos_priorizar: [],
        clientes_contatar: [],
        dica: "",
      },
    ],
  };
}

test("plano válido normaliza preço, nome, telefone, desconto e meta_dia", () => {
  const r = validarPlanoMeta(planoValido(), ctx);
  assert.equal(r.ok, true);
  if (!r.ok) return;

  const dia = r.plano.dias[0];
  const [p1, p2] = dia.produtos_priorizar;

  // Nome/preço vêm do mapa, não do texto da Muse.
  assert.equal(p1.nome, "Camisa Aramis");
  assert.equal(p1.preco_venda, 200);
  assert.equal(p2.nome, "Bermuda TXC");
  assert.equal(p2.preco_venda, 100);

  // Desconto recalculado do preço efetivo: 160/200 = 20% off.
  assert.equal(p1.preco_com_desconto, 160);
  assert.equal(p1.desconto_sugerido, 20);

  // Preço cheio zera desconto mesmo se a Muse mandar.
  assert.equal(p2.desconto_sugerido, null);
  assert.equal(p2.preco_com_desconto, null);

  // meta_dia zerada = soma dos preços efetivos (160 + 100).
  assert.equal(dia.meta_dia, 260);
  // meta_dia informada é mantida.
  assert.equal(r.plano.dias[1].meta_dia, 500);

  // Cliente normalizado do mapa.
  const c1 = dia.clientes_contatar[0];
  assert.equal(c1.nome, "Maria Silva");
  assert.equal(c1.telefone, "5511999990000");

  // dia_semana recalculado, não o texto recebido.
  assert.notEqual(dia.dia_semana, "qualquer-coisa");
  assert.ok(dia.dia_semana.length > 0);
});

test("desconto abaixo do custo + 15% é rejeitado", () => {
  const plano = planoValido();
  // p1: custo 100 -> piso 115. 110 está abaixo.
  plano.dias[0].produtos_priorizar[0].preco_com_desconto = 110;
  const r = validarPlanoMeta(plano, ctx);
  assert.equal(r.ok, false);
  if (r.ok) return;
  assert.ok(r.erros.some((e) => e.includes("custo")));
});

test("desconto exatamente no piso do custo + 15% é aceito", () => {
  const plano = planoValido();
  plano.dias[0].produtos_priorizar[0].preco_com_desconto = 115;
  const r = validarPlanoMeta(plano, ctx);
  assert.equal(r.ok, true);
});

test("sem custo conhecido, desconto abaixo de 50% do preço é rejeitado", () => {
  const plano = planoValido();
  // p2: preço 100, sem custo -> piso 50. 40 está abaixo.
  const p2 = plano.dias[0].produtos_priorizar[1];
  p2.estrategia = "desconto";
  p2.preco_com_desconto = 40;
  const r = validarPlanoMeta(plano, ctx);
  assert.equal(r.ok, false);
  if (r.ok) return;
  assert.ok(r.erros.some((e) => e.includes("50%")));
});

test("produto sem estoque é rejeitado", () => {
  const plano = planoValido();
  plano.dias[0].produtos_priorizar[0].produto_id = "p3"; // estoque 0
  const r = validarPlanoMeta(plano, ctx);
  assert.equal(r.ok, false);
  if (r.ok) return;
  assert.ok(r.erros.some((e) => e.includes("sem estoque")));
});

test("produto inexistente é rejeitado", () => {
  const plano = planoValido();
  plano.dias[0].produtos_priorizar[0].produto_id = "inventado";
  const r = validarPlanoMeta(plano, ctx);
  assert.equal(r.ok, false);
});

test("cliente inventado é rejeitado", () => {
  const plano = planoValido();
  plano.dias[0].clientes_contatar[0].cliente_id = "cliente-fantasma";
  const r = validarPlanoMeta(plano, ctx);
  assert.equal(r.ok, false);
  if (r.ok) return;
  assert.ok(r.erros.some((e) => e.includes("não é cliente")));
});

test("data fora do mês da meta é rejeitada", () => {
  const plano = planoValido();
  plano.dias[1].data = "2027-01-05";
  const r = validarPlanoMeta(plano, ctx);
  assert.equal(r.ok, false);
  if (r.ok) return;
  assert.ok(r.erros.some((e) => e.includes("fora do mês")));
});

test("data passada é rejeitada (hoje é permitido)", () => {
  const plano = planoValido();
  plano.dias[0].data = "2026-12-14"; // ontem
  const r = validarPlanoMeta(plano, ctx);
  assert.equal(r.ok, false);
  if (r.ok) return;
  assert.ok(r.erros.some((e) => e.includes("já passou")));
});

test("limite de dias: mais de 14 dias é rejeitado", () => {
  const plano = planoValido();
  plano.dias = Array.from({ length: 15 }, (_, i) => ({
    data: `2026-12-${String(15 + i).padStart(2, "0")}`,
    dia_semana: "",
    meta_dia: 100,
    produtos_priorizar: [],
    clientes_contatar: [],
    dica: "",
  }));
  const r = validarPlanoMeta(plano, ctx);
  assert.equal(r.ok, false);
  if (r.ok) return;
  assert.ok(r.erros.some((e) => e.includes("máximo de 14 dias")));
});

test("limite de produtos por dia: mais de 4 é rejeitado", () => {
  const plano = planoValido();
  const base = plano.dias[0].produtos_priorizar[0];
  plano.dias[0].produtos_priorizar = Array.from({ length: 5 }, () => ({
    ...base,
  }));
  const r = validarPlanoMeta(plano, ctx);
  assert.equal(r.ok, false);
  if (r.ok) return;
  assert.ok(r.erros.some((e) => e.includes("máximo de 4 produtos")));
});

test("limite de clientes por dia: mais de 3 é rejeitado", () => {
  const plano = planoValido();
  const base = plano.dias[0].clientes_contatar[0];
  plano.dias[0].clientes_contatar = Array.from({ length: 4 }, () => ({
    ...base,
  }));
  const r = validarPlanoMeta(plano, ctx);
  assert.equal(r.ok, false);
  if (r.ok) return;
  assert.ok(r.erros.some((e) => e.includes("máximo de 3 clientes")));
});

test("texto acima do teto é rejeitado", () => {
  const plano = planoValido();
  plano.dias[0].dica = "x".repeat(501);
  const r = validarPlanoMeta(plano, ctx);
  assert.equal(r.ok, false);
  if (r.ok) return;
  assert.ok(r.erros.some((e) => e.includes("limite de 500")));
});

test("diasRestantesDoMes conta hoje e trata fora do mês", () => {
  assert.equal(diasRestantesDoMes("2026-12", "2026-12-15"), 17);
  assert.equal(diasRestantesDoMes("2026-12", "2026-12-31"), 1);
  assert.equal(diasRestantesDoMes("2026-12", "2026-11-20"), 31);
  assert.equal(diasRestantesDoMes("2026-12", "2027-01-02"), 0);
  assert.equal(diasRestantesDoMes("2026-02", "2026-02-01"), 28);
  assert.equal(diasRestantesDoMes("lixo", "2026-12-15"), 0);
});

test("statusEfetivoPlano trata legado", () => {
  // Plano antigo sem status = aprovado.
  assert.equal(statusEfetivoPlano({ plano: { dias: [] } }), "aprovado");
  // Sem plano = null.
  assert.equal(statusEfetivoPlano({ plano: null }), null);
  assert.equal(statusEfetivoPlano({}), null);
  assert.equal(statusEfetivoPlano(null), null);
  // Status explícito manda.
  assert.equal(
    statusEfetivoPlano({
      plano: { dias: [] },
      plano_status: "aguardando_aprovacao",
    }),
    "aguardando_aprovacao",
  );
  // Aguardando a Muse vale mesmo antes de o plano chegar.
  assert.equal(
    statusEfetivoPlano({ plano: null, plano_status: "aguardando_muse" }),
    "aguardando_muse",
  );
  // Status inválido cai na regra do legado.
  assert.equal(
    statusEfetivoPlano({ plano: { dias: [] }, plano_status: "xyz" }),
    "aprovado",
  );
});
