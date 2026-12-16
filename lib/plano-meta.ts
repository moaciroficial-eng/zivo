/**
 * Validação e normalização do plano da meta devolvido pela Muse
 * (via portinha do agente) antes de gravar em `metas.plano`.
 *
 * Módulo PURO: sem imports de supabase/next, sem I/O. Quem chama
 * (a rota da portinha) busca produtos/clientes reais da loja e passa
 * os mapas aqui; este módulo só confere e normaliza.
 *
 * Princípio: nunca confiar no texto da Muse para preço, nome ou
 * telefone — esses campos são sempre preenchidos a partir dos mapas
 * (fonte da verdade = banco). A Muse escolhe IDs, estratégia,
 * preço com desconto, motivos e mensagens; o resto é derivado.
 */

export type PlanoStatus =
  | "aguardando_muse"
  | "aguardando_aprovacao"
  | "aprovado";

export type EstrategiaProduto = "preco_cheio" | "desconto";

export interface ProdutoPriorizado {
  produto_id: string;
  nome: string;
  preco_venda: number;
  estrategia: EstrategiaProduto;
  /** Percentual de desconto (ex.: 20 = 20%). Null em preço cheio. */
  desconto_sugerido: number | null;
  preco_com_desconto: number | null;
  motivo: string;
  vendido?: boolean;
}

export interface ClienteContatar {
  cliente_id: string;
  nome: string;
  telefone: string | null;
  motivo: string;
  mensagem_whatsapp?: string;
}

export interface DiaPlano {
  /** 'YYYY-MM-DD' */
  data: string;
  dia_semana: string;
  meta_dia: number;
  produtos_priorizar: ProdutoPriorizado[];
  clientes_contatar: ClienteContatar[];
  dica: string;
}

export interface ResumoPlano {
  meta: number;
  vendido: number;
  restante: number;
  percentual: number;
  dias_restantes: number;
  media_diaria_necessaria?: number;
  vendas_necessarias?: number;
}

export interface PlanoMeta {
  comentario_socio?: string;
  resumo: ResumoPlano;
  dias: DiaPlano[];
}

export interface ProdutoContexto {
  preco_venda: number;
  preco_custo: number | null;
  estoque: number;
  nome: string;
}

export interface ClienteContexto {
  nome: string;
  telefone: string | null;
}

export interface ContextoValidacaoPlano {
  /** Mês da meta, 'YYYY-MM'. */
  mes: string;
  /** Hoje, 'YYYY-MM-DD' (no fuso da loja). */
  hoje: string;
  produtos: Map<string, ProdutoContexto>;
  clientes: Map<string, ClienteContexto>;
}

export type ResultadoValidacaoPlano =
  | { ok: true; plano: PlanoMeta }
  | { ok: false; erros: string[] };

/** Linha de `metas` (só os campos relevantes aqui). */
export interface LinhaPlano {
  plano?: unknown;
  plano_status?: unknown;
  status?: unknown;
}

// ---------------------------------------------------------------------------
// Limites (travas de tamanho)
// ---------------------------------------------------------------------------

export const LIMITE_DIAS_PLANO = 14;
export const LIMITE_PRODUTOS_POR_DIA = 4;
export const LIMITE_CLIENTES_POR_DIA = 3;

const TETO_COMENTARIO_SOCIO = 1000;
const TETO_MOTIVO = 500;
const TETO_DICA = 500;
const TETO_MENSAGEM_WHATSAPP = 1000;

/** Margem mínima sobre o custo: desconto nunca abaixo de custo * 1.15. */
const MARGEM_MINIMA_SOBRE_CUSTO = 1.15;
/** Sem custo conhecido, desconto nunca abaixo de 50% do preço de venda. */
const PISO_SEM_CUSTO = 0.5;

const DIAS_SEMANA = [
  "domingo",
  "segunda-feira",
  "terça-feira",
  "quarta-feira",
  "quinta-feira",
  "sexta-feira",
  "sábado",
];

// ---------------------------------------------------------------------------
// Helpers internos
// ---------------------------------------------------------------------------

function ehObjeto(v: unknown): v is Record<string, unknown> {
  return typeof v === "object" && v !== null && !Array.isArray(v);
}

function ehNumeroFinito(v: unknown): v is number {
  return typeof v === "number" && Number.isFinite(v);
}

function arredondarMoeda(v: number): number {
  return Math.round(v * 100) / 100;
}

/** 'YYYY-MM-DD' válido no calendário? Retorna as partes ou null. */
function parseData(
  v: unknown,
): { ano: number; mes: number; dia: number } | null {
  if (typeof v !== "string") return null;
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(v);
  if (!m) return null;
  const ano = Number(m[1]);
  const mes = Number(m[2]);
  const dia = Number(m[3]);
  if (mes < 1 || mes > 12 || dia < 1 || dia > 31) return null;
  // Confere se a data existe (ex.: 2026-02-30 não existe).
  const d = new Date(Date.UTC(ano, mes - 1, dia));
  if (
    d.getUTCFullYear() !== ano ||
    d.getUTCMonth() !== mes - 1 ||
    d.getUTCDate() !== dia
  ) {
    return null;
  }
  return { ano, mes, dia };
}

function parseMes(v: unknown): { ano: number; mes: number } | null {
  if (typeof v !== "string") return null;
  const m = /^(\d{4})-(\d{2})$/.exec(v);
  if (!m) return null;
  const ano = Number(m[1]);
  const mes = Number(m[2]);
  if (mes < 1 || mes > 12) return null;
  return { ano, mes };
}

function ultimoDiaDoMes(ano: number, mes: number): number {
  return new Date(Date.UTC(ano, mes, 0)).getUTCDate();
}

function diaSemanaDe(data: string): string {
  const p = parseData(data);
  if (!p) return "";
  return DIAS_SEMANA[new Date(Date.UTC(p.ano, p.mes - 1, p.dia)).getUTCDay()];
}

/**
 * Lê um campo de texto opcional/obrigatório aplicando teto de tamanho.
 * Empilha erro e retorna null se inválido; retorna undefined se ausente
 * e não obrigatório.
 */
function lerTexto(
  valor: unknown,
  campo: string,
  teto: number,
  obrigatorio: boolean,
  erros: string[],
): string | undefined | null {
  if (valor === undefined || valor === null || valor === "") {
    if (obrigatorio) {
      erros.push(`${campo}: texto obrigatório ausente.`);
      return null;
    }
    return undefined;
  }
  if (typeof valor !== "string") {
    erros.push(`${campo}: deve ser texto.`);
    return null;
  }
  const texto = valor.trim();
  if (obrigatorio && texto === "") {
    erros.push(`${campo}: texto obrigatório vazio.`);
    return null;
  }
  if (texto.length > teto) {
    erros.push(`${campo}: texto excede o limite de ${teto} caracteres.`);
    return null;
  }
  return texto === "" ? undefined : texto;
}

function lerNumeroNaoNegativo(
  valor: unknown,
  campo: string,
  obrigatorio: boolean,
  erros: string[],
): number | undefined | null {
  if (valor === undefined || valor === null) {
    if (obrigatorio) {
      erros.push(`${campo}: número obrigatório ausente.`);
      return null;
    }
    return undefined;
  }
  if (!ehNumeroFinito(valor) || valor < 0) {
    erros.push(`${campo}: deve ser um número maior ou igual a zero.`);
    return null;
  }
  return valor;
}

// ---------------------------------------------------------------------------
// API pública
// ---------------------------------------------------------------------------

/**
 * Dias restantes no mês da meta, contando hoje.
 * - hoje antes do mês: todos os dias do mês;
 * - hoje dentro do mês: do dia de hoje até o fim do mês (inclusive);
 * - hoje depois do mês (ou entrada inválida): 0.
 */
export function diasRestantesDoMes(mes: string, hoje: string): number {
  const m = parseMes(mes);
  const h = parseData(hoje);
  if (!m || !h) return 0;

  const mesHoje = `${h.ano}-${String(h.mes).padStart(2, "0")}`;
  if (mesHoje > mes) return 0;
  const total = ultimoDiaDoMes(m.ano, m.mes);
  if (mesHoje < mes) return total;
  return total - h.dia + 1;
}

/**
 * Status efetivo do plano de uma linha de `metas`, tratando legado:
 * - plano presente sem status (planos antigos) = 'aprovado';
 * - sem plano = null (nada para mostrar);
 * - exceção: status explícito 'aguardando_muse' vale mesmo sem plano,
 *   pois é justamente o estado "pedimos o plano e ele ainda não chegou"
 *   (se retornasse null, a tela perderia o estado de espera).
 * Status explícito inválido é ignorado e cai na regra do legado.
 * Aceita `plano_status` (coluna nova), `status` ou `plano.status`.
 */
export function statusEfetivoPlano(
  row: LinhaPlano | null | undefined,
): PlanoStatus | null {
  if (!row || typeof row !== "object") return null;

  const plano = row.plano;
  const temPlano = ehObjeto(plano) && Object.keys(plano).length > 0;

  const bruto =
    row.plano_status ??
    row.status ??
    (ehObjeto(plano) ? plano.status : undefined);
  const explicito: PlanoStatus | null =
    bruto === "aguardando_muse" ||
    bruto === "aguardando_aprovacao" ||
    bruto === "aprovado"
      ? bruto
      : null;

  if (explicito === "aguardando_muse") return "aguardando_muse";
  if (!temPlano) return null;
  return explicito ?? "aprovado";
}

/**
 * Valida o plano devolvido pela Muse contra as travas do servidor e
 * devolve a versão normalizada (a que deve ser gravada em metas.plano),
 * ou a lista de erros (todos, não só o primeiro — para a Muse corrigir
 * de uma vez na próxima tentativa).
 *
 * Travas:
 * - desconto nunca abaixo do custo: preco_com_desconto >= custo * 1.15
 *   (custo conhecido) ou >= 50% do preco_venda (sem custo);
 * - produto existe no mapa e tem estoque > 0;
 * - cliente existe no mapa (cliente real da loja);
 * - datas dentro do mês da meta e não passadas (hoje é permitido),
 *   sem repetir o mesmo dia;
 * - limites: máx. 14 dias, 4 produtos/dia, 3 clientes/dia, tetos de texto.
 *
 * Normalização:
 * - nome/preco_venda do produto e nome/telefone do cliente vêm dos
 *   mapas, ignorando o que a Muse mandou nesses campos;
 * - desconto_sugerido é recalculado a partir de preco_com_desconto
 *   (se só vier o percentual, o preço com desconto é derivado dele);
 * - estratégia 'preco_cheio' zera desconto/preço com desconto;
 * - meta_dia ausente ou zerada vira a soma dos preços efetivos do dia;
 * - dia_semana é recalculado a partir da data.
 */
export function validarPlanoMeta(
  plano: unknown,
  ctx: ContextoValidacaoPlano,
): ResultadoValidacaoPlano {
  const erros: string[] = [];

  if (!parseMes(ctx?.mes)) {
    erros.push("ctx.mes: mês da meta inválido (esperado 'YYYY-MM').");
  }
  if (!parseData(ctx?.hoje)) {
    erros.push("ctx.hoje: data de hoje inválida (esperado 'YYYY-MM-DD').");
  }
  if (erros.length > 0) return { ok: false, erros };

  if (!ehObjeto(plano)) {
    return { ok: false, erros: ["plano: deve ser um objeto."] };
  }

  // --- comentario_socio (opcional) -------------------------------------
  const comentario = lerTexto(
    plano.comentario_socio,
    "comentario_socio",
    TETO_COMENTARIO_SOCIO,
    false,
    erros,
  );

  // --- resumo ------------------------------------------------------------
  let resumo: ResumoPlano | null = null;
  if (!ehObjeto(plano.resumo)) {
    erros.push("resumo: objeto obrigatório ausente.");
  } else {
    const r = plano.resumo;
    const meta = lerNumeroNaoNegativo(r.meta, "resumo.meta", true, erros);
    const vendido = lerNumeroNaoNegativo(
      r.vendido,
      "resumo.vendido",
      true,
      erros,
    );
    const restante = lerNumeroNaoNegativo(
      r.restante,
      "resumo.restante",
      true,
      erros,
    );
    const percentual = lerNumeroNaoNegativo(
      r.percentual,
      "resumo.percentual",
      true,
      erros,
    );
    const diasRestantes = lerNumeroNaoNegativo(
      r.dias_restantes,
      "resumo.dias_restantes",
      true,
      erros,
    );
    const media = lerNumeroNaoNegativo(
      r.media_diaria_necessaria,
      "resumo.media_diaria_necessaria",
      false,
      erros,
    );
    const vendas = lerNumeroNaoNegativo(
      r.vendas_necessarias,
      "resumo.vendas_necessarias",
      false,
      erros,
    );

    if (
      meta != null &&
      vendido != null &&
      restante != null &&
      percentual != null &&
      diasRestantes != null &&
      media !== null &&
      vendas !== null
    ) {
      resumo = {
        meta: arredondarMoeda(meta),
        vendido: arredondarMoeda(vendido),
        restante: arredondarMoeda(restante),
        percentual: Math.round(percentual * 10) / 10,
        dias_restantes: Math.round(diasRestantes),
      };
      if (media !== undefined) {
        resumo.media_diaria_necessaria = arredondarMoeda(media);
      }
      if (vendas !== undefined) {
        resumo.vendas_necessarias = Math.round(vendas);
      }
    }
  }

  // --- dias --------------------------------------------------------------
  const dias: DiaPlano[] = [];
  if (!Array.isArray(plano.dias) || plano.dias.length === 0) {
    erros.push("dias: deve ser uma lista com pelo menos 1 dia.");
  } else if (plano.dias.length > LIMITE_DIAS_PLANO) {
    erros.push(
      `dias: máximo de ${LIMITE_DIAS_PLANO} dias por plano (recebidos ${plano.dias.length}).`,
    );
  } else {
    const datasVistas = new Set<string>();

    plano.dias.forEach((diaBruto, i) => {
      const rotulo = `dias[${i}]`;
      if (!ehObjeto(diaBruto)) {
        erros.push(`${rotulo}: deve ser um objeto.`);
        return;
      }

      // data: válida, dentro do mês da meta, não passada, sem repetir.
      const data = diaBruto.data;
      if (!parseData(data)) {
        erros.push(`${rotulo}.data: data inválida (esperado 'YYYY-MM-DD').`);
        return;
      }
      const dataStr = data as string;
      if (!dataStr.startsWith(`${ctx.mes}-`)) {
        erros.push(
          `${rotulo}.data: ${dataStr} está fora do mês da meta (${ctx.mes}).`,
        );
        return;
      }
      if (dataStr < ctx.hoje) {
        erros.push(
          `${rotulo}.data: ${dataStr} já passou (hoje é ${ctx.hoje}).`,
        );
        return;
      }
      if (datasVistas.has(dataStr)) {
        erros.push(`${rotulo}.data: dia ${dataStr} repetido no plano.`);
        return;
      }
      datasVistas.add(dataStr);

      const dica = lerTexto(
        diaBruto.dica,
        `${rotulo}.dica`,
        TETO_DICA,
        false,
        erros,
      );

      // produtos
      const produtos: ProdutoPriorizado[] = [];
      const produtosBrutos = diaBruto.produtos_priorizar ?? [];
      if (!Array.isArray(produtosBrutos)) {
        erros.push(`${rotulo}.produtos_priorizar: deve ser uma lista.`);
      } else if (produtosBrutos.length > LIMITE_PRODUTOS_POR_DIA) {
        erros.push(
          `${rotulo}.produtos_priorizar: máximo de ${LIMITE_PRODUTOS_POR_DIA} produtos por dia (recebidos ${produtosBrutos.length}).`,
        );
      } else {
        produtosBrutos.forEach((prodBruto, j) => {
          const rot = `${rotulo}.produtos_priorizar[${j}]`;
          if (!ehObjeto(prodBruto)) {
            erros.push(`${rot}: deve ser um objeto.`);
            return;
          }
          const produtoId = prodBruto.produto_id;
          if (typeof produtoId !== "string" || produtoId === "") {
            erros.push(`${rot}.produto_id: id do produto obrigatório.`);
            return;
          }
          const real = ctx.produtos.get(produtoId);
          if (!real) {
            erros.push(
              `${rot}.produto_id: produto ${produtoId} não existe nesta loja.`,
            );
            return;
          }
          if (!ehNumeroFinito(real.estoque) || real.estoque <= 0) {
            erros.push(
              `${rot}.produto_id: produto "${real.nome}" está sem estoque.`,
            );
            return;
          }
          if (!ehNumeroFinito(real.preco_venda) || real.preco_venda <= 0) {
            erros.push(
              `${rot}.produto_id: produto "${real.nome}" está sem preço de venda válido.`,
            );
            return;
          }
          const precoVenda = arredondarMoeda(real.preco_venda);

          const estrategia = prodBruto.estrategia;
          if (estrategia !== "preco_cheio" && estrategia !== "desconto") {
            erros.push(
              `${rot}.estrategia: deve ser 'preco_cheio' ou 'desconto'.`,
            );
            return;
          }

          const motivo = lerTexto(
            prodBruto.motivo,
            `${rot}.motivo`,
            TETO_MOTIVO,
            false,
            erros,
          );
          if (motivo === null) return;

          let descontoSugerido: number | null = null;
          let precoComDesconto: number | null = null;

          if (estrategia === "desconto") {
            // Preço com desconto manda; se só vier o percentual, deriva.
            if (ehNumeroFinito(prodBruto.preco_com_desconto)) {
              precoComDesconto = arredondarMoeda(
                prodBruto.preco_com_desconto,
              );
            } else if (ehNumeroFinito(prodBruto.desconto_sugerido)) {
              const pct = prodBruto.desconto_sugerido;
              if (pct <= 0 || pct >= 100) {
                erros.push(
                  `${rot}.desconto_sugerido: percentual deve estar entre 0 e 100.`,
                );
                return;
              }
              precoComDesconto = arredondarMoeda(
                precoVenda * (1 - pct / 100),
              );
            } else {
              erros.push(
                `${rot}: estratégia 'desconto' exige preco_com_desconto (ou desconto_sugerido).`,
              );
              return;
            }

            if (precoComDesconto <= 0 || precoComDesconto >= precoVenda) {
              erros.push(
                `${rot}.preco_com_desconto: deve ser menor que o preço de venda (${precoVenda}).`,
              );
              return;
            }

            // Trava de margem: nunca abaixo do custo + 15% (ou 50% do
            // preço de venda quando o custo é desconhecido).
            const piso =
              real.preco_custo != null &&
              ehNumeroFinito(real.preco_custo) &&
              real.preco_custo > 0
                ? real.preco_custo * MARGEM_MINIMA_SOBRE_CUSTO
                : precoVenda * PISO_SEM_CUSTO;
            if (precoComDesconto < arredondarMoeda(piso)) {
              erros.push(
                real.preco_custo != null && real.preco_custo > 0
                  ? `${rot}.preco_com_desconto: ${precoComDesconto} fica abaixo do custo com margem mínima de 15% (piso ${arredondarMoeda(piso)} para "${real.nome}").`
                  : `${rot}.preco_com_desconto: ${precoComDesconto} fica abaixo de 50% do preço de venda (piso ${arredondarMoeda(piso)} para "${real.nome}", custo desconhecido).`,
              );
              return;
            }

            // Percentual sempre recalculado do preço efetivo.
            descontoSugerido =
              Math.round((1 - precoComDesconto / precoVenda) * 1000) / 10;
          }
          // 'preco_cheio': desconto/preço com desconto são zerados na
          // normalização, mesmo que a Muse tenha mandado algo.

          const produto: ProdutoPriorizado = {
            produto_id: produtoId,
            nome: real.nome,
            preco_venda: precoVenda,
            estrategia,
            desconto_sugerido: descontoSugerido,
            preco_com_desconto: precoComDesconto,
            motivo: motivo ?? "",
          };
          if (typeof prodBruto.vendido === "boolean") {
            produto.vendido = prodBruto.vendido;
          }
          produtos.push(produto);
        });
      }

      // clientes
      const clientes: ClienteContatar[] = [];
      const clientesBrutos = diaBruto.clientes_contatar ?? [];
      if (!Array.isArray(clientesBrutos)) {
        erros.push(`${rotulo}.clientes_contatar: deve ser uma lista.`);
      } else if (clientesBrutos.length > LIMITE_CLIENTES_POR_DIA) {
        erros.push(
          `${rotulo}.clientes_contatar: máximo de ${LIMITE_CLIENTES_POR_DIA} clientes por dia (recebidos ${clientesBrutos.length}).`,
        );
      } else {
        clientesBrutos.forEach((cliBruto, j) => {
          const rot = `${rotulo}.clientes_contatar[${j}]`;
          if (!ehObjeto(cliBruto)) {
            erros.push(`${rot}: deve ser um objeto.`);
            return;
          }
          const clienteId = cliBruto.cliente_id;
          if (typeof clienteId !== "string" || clienteId === "") {
            erros.push(`${rot}.cliente_id: id do cliente obrigatório.`);
            return;
          }
          const real = ctx.clientes.get(clienteId);
          if (!real) {
            erros.push(
              `${rot}.cliente_id: cliente ${clienteId} não é cliente desta loja.`,
            );
            return;
          }
          const motivo = lerTexto(
            cliBruto.motivo,
            `${rot}.motivo`,
            TETO_MOTIVO,
            false,
            erros,
          );
          const mensagem = lerTexto(
            cliBruto.mensagem_whatsapp,
            `${rot}.mensagem_whatsapp`,
            TETO_MENSAGEM_WHATSAPP,
            false,
            erros,
          );
          if (motivo === null || mensagem === null) return;

          const cliente: ClienteContatar = {
            cliente_id: clienteId,
            nome: real.nome,
            telefone: real.telefone,
            motivo: motivo ?? "",
          };
          if (mensagem !== undefined) {
            cliente.mensagem_whatsapp = mensagem;
          }
          clientes.push(cliente);
        });
      }

      // meta_dia: ausente/zerada = soma dos preços efetivos do dia.
      let metaDia: number;
      const metaBruta = diaBruto.meta_dia;
      if (metaBruta === undefined || metaBruta === null || metaBruta === 0) {
        metaDia = arredondarMoeda(
          produtos.reduce(
            (soma, p) => soma + (p.preco_com_desconto ?? p.preco_venda),
            0,
          ),
        );
      } else if (ehNumeroFinito(metaBruta) && metaBruta > 0) {
        metaDia = arredondarMoeda(metaBruta);
      } else {
        erros.push(`${rotulo}.meta_dia: deve ser um número positivo.`);
        return;
      }

      dias.push({
        data: dataStr,
        dia_semana: diaSemanaDe(dataStr),
        meta_dia: metaDia,
        produtos_priorizar: produtos,
        clientes_contatar: clientes,
        dica: dica ?? "",
      });
    });
  }

  if (erros.length > 0 || !resumo) {
    return {
      ok: false,
      erros: erros.length > 0 ? erros : ["plano: inválido."],
    };
  }

  const normalizado: PlanoMeta = { resumo, dias };
  if (comentario) normalizado.comentario_socio = comentario;
  return { ok: true, plano: normalizado };
}
