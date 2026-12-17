import { test } from "node:test";
import assert from "node:assert/strict";
import {
  classificarMensagem, conversaPendente, envioAutorizado,
  estadoVendedor, rawComEstadoVendedor, resolverMensagemCitada,
} from "../lib/agente-vendedor.ts";

test("saudação pura é básico, sem dono", () => {
  for (const t of ["oi", "Bom dia", "boa tarde, tudo bem?", "fala meu jovem, beleza?"]) {
    const c = classificarMensagem(t);
    assert.equal(c.tipo, "basico", t);
    assert.equal(c.precisa_dono, false, t);
  }
});

test("pergunta de venda conduz com estoque real", () => {
  for (const t of ["tem polo M?", "quanto custa a camiseta branca?", "quero uma calça 42", "manda foto das bermudas"]) {
    const c = classificarMensagem(t);
    assert.equal(c.tipo, "venda", t);
    assert.equal(c.precisa_dono, false, t);
  }
});

test("reserva separada precisa do dono (caso Elisandro)", () => {
  const c = classificarMensagem("Fala meu jovem, beleza? Viu, a minha camiseta tá reservada? Eu fui dois dias aí, tava fechado. Tá ainda reservada ou não?");
  assert.equal(c.tipo, "precisa_dono");
  assert.equal(c.precisa_dono, true);
  assert.match(c.pergunta_pro_dono ?? "", /reservada/);
});

test("decisão do dono trava: desconto, crediário, troca, pagamento, entrega, condicional", () => {
  for (const t of [
    "faz por 200 pra mim?", "posso levar no fiado?", "quero trocar, ficou grande",
    "já fiz o pix, confere aí", "vocês entregam aqui no bairro?", "posso levar condicional pra provar?",
  ]) {
    assert.equal(classificarMensagem(t).precisa_dono, true, t);
  }
});

test("encerramento não chama de novo", () => {
  for (const t of ["Blz", "ta bom obg", "obrigado!", "valeu"]) {
    assert.equal(classificarMensagem(t).tipo, "encerrado", t);
  }
});

test("trava de envio: precisa_dono só com dono_aprovou", () => {
  const c = classificarMensagem("minha peça tá separada?");
  assert.equal(envioAutorizado(c, "estoque_confirmado").ok, false);
  assert.equal(envioAutorizado(c, "saudacao").ok, false);
  assert.equal(envioAutorizado(c, "dono_aprovou").ok, true);
  assert.equal(envioAutorizado(c, "regra_inventada").ok, false);
  assert.equal(envioAutorizado(c, undefined).ok, false);
});

test("trava de envio: venda e básico com regra aprovada", () => {
  assert.equal(envioAutorizado(classificarMensagem("tem polo M?"), "estoque_confirmado").ok, true);
  assert.equal(envioAutorizado(classificarMensagem("oi"), "saudacao").ok, true);
  assert.equal(envioAutorizado(classificarMensagem("Blz"), "saudacao").ok, false);
});

test("fila: última do cliente entra; resolvido/ignorado e loja por último saem", () => {
  assert.equal(conversaPendente({ direcao: "recebida", raw: {} }), true);
  assert.equal(conversaPendente({ direcao: "enviada", raw: {} }), false);
  assert.equal(conversaPendente({ direcao: "recebida", raw: { agente_vendedor: { estado: "resolvido" } } }), false);
  assert.equal(conversaPendente({ direcao: "recebida", raw: { agente_vendedor: { estado: "ignorado" } } }), false);
  assert.equal(conversaPendente({ direcao: "recebida", raw: { agente_vendedor: { estado: "aguardando_dono" } } }), true);
  assert.equal(conversaPendente(null), false);
});

test("estado grava no raw sem apagar o resto", () => {
  const raw = rawComEstadoVendedor(
    { audio: { audioUrl: "u", transcricao: "oi" } },
    "aguardando_dono", "2026-12-16T14:00:00.000Z", { pergunta: "tá separada?" },
  );
  assert.equal(estadoVendedor(raw), "aguardando_dono");
  assert.equal((raw.audio as { transcricao: string }).transcricao, "oi");
});

import {
  classificarJanelaCliente, humanoManualRecente, origemMensagem,
} from "../lib/agente-vendedor.ts";
import {
  aberturaPixSegura, comprovanteDaMensagem, perguntaConferirPix,
  textoPixConfigurado, travaConfirmacaoPix, validarPixConfig,
} from "../lib/agente-pix.ts";

test("desconto/valor: todas as frases que escapavam travam pro dono", () => {
  for (const t of [
    "faz desconto?", "tem desconto?", "desconto no pix?",
    "consegue melhorar esse valor?", "dá pra fazer mais barato?",
    "tá caro consegue baixar?", "aceita 200?", "topa 200?",
    "fecha em 200?", "200 eu levo", "te pago 200 agora",
    "se fizer 200 eu fecho", "sai por quanto no pix?",
    "quanto fica no pix?", "melhor preço pra mim?", "faz por 180?",
  ]) {
    const c = classificarMensagem(t);
    assert.equal(c.precisa_dono, true, t);
    assert.equal(c.categoria, "desconto", t);
    assert.equal(envioAutorizado(c, "preco_cadastro").ok, false, t);
    assert.equal(envioAutorizado(c, "pix_configurado", { pixRascunhoOk: true }).ok, false, t);
  }
});

test("fechamento/pix e separa travam; pix só pela regra configurada", () => {
  for (const t of [
    "manda a chave pix", "quero fechar manda o pix", "separa essa pra mim",
    "qual a chave pix?", "vou levar essa",
  ]) {
    const c = classificarMensagem(t);
    assert.equal(c.precisa_dono, true, t);
    assert.equal(envioAutorizado(c, "estoque_confirmado").ok, false, t);
  }
  const c = classificarMensagem("quero fechar manda o pix");
  assert.equal(c.categoria, "fechamento_pix");
  assert.equal(envioAutorizado(c, "pix_configurado").ok, false);
  assert.equal(envioAutorizado(c, "pix_configurado", { pixRascunhoOk: true }).ok, true);
});

test("janela: desconto na primeira mensagem trava mesmo com foto depois", () => {
  const c = classificarJanelaCliente([
    { texto: "tem desconto no pix?", tipo: "texto" },
    { texto: "manda foto dela", tipo: "texto" },
  ]);
  assert.equal(c.precisa_dono, true);
  assert.equal(c.categoria, "desconto");
  const venda = classificarJanelaCliente([
    { texto: "oi", tipo: "texto" },
    { texto: "tem polo M?", tipo: "texto" },
  ]);
  assert.equal(venda.tipo, "venda");
});

test("imagem/documento em fechamento é comprovante pro dono conferir", () => {
  for (const tipo of ["imagem", "documento"]) {
    const c = classificarMensagem(null, { tipoMensagem: tipo, contextoFechamento: true });
    assert.equal(c.precisa_dono, true, tipo);
    assert.equal(c.categoria, "comprovante", tipo);
  }
  const fotoPeca = classificarMensagem(null, { tipoMensagem: "imagem", contextoFechamento: false });
  assert.equal(fotoPeca.precisa_dono, false);
});

test("humano manual recente para o agente; devolução libera", () => {
  const agora = new Date("2026-12-16T15:00:00Z").getTime();
  const manual = [{ direcao: "enviada", raw: {}, timestamp: "2026-12-16T14:00:00Z" }];
  assert.equal(humanoManualRecente(manual, agora), true);
  assert.equal(humanoManualRecente(manual, agora, "2026-12-16T14:30:00Z"), false);
  const muse = [{ direcao: "enviada", raw: { origem: "muse" }, timestamp: "2026-12-16T14:00:00Z" }];
  assert.equal(humanoManualRecente(muse, agora), false);
  const antigo = [{ direcao: "enviada", raw: { origem: "humano" }, timestamp: "2026-12-15T14:00:00Z" }];
  assert.equal(humanoManualRecente(antigo, agora), false);
  assert.equal(origemMensagem({ direcao: "enviada", raw: {} }), "humano");
  assert.equal(origemMensagem({ direcao: "enviada", raw: { origem: "muse" } }), "muse");
  assert.equal(origemMensagem({ direcao: "recebida", raw: {} }), "cliente");
});

test("pix configurado: valida chave/recebedor e monta texto do servidor", () => {
  assert.equal(validarPixConfig(null).ok, false);
  assert.equal(validarPixConfig({ pix_ativo: false, pix_chave: "11222333000181", pix_nome_recebedor: "Loja", pix_tipo: "cnpj" }).ok, false);
  assert.equal(validarPixConfig({ pix_ativo: true, pix_chave: "sua-chave-pix", pix_nome_recebedor: "Loja", pix_tipo: "cnpj" }).ok, false);
  assert.equal(validarPixConfig({ pix_ativo: true, pix_chave: "123", pix_nome_recebedor: "Loja", pix_tipo: "cnpj" }).ok, false);
  const ok = validarPixConfig({ pix_ativo: true, pix_chave: "11222333000181", pix_nome_recebedor: "Recebedor Banco", pix_tipo: "cnpj" });
  assert.equal(ok.ok, true);
  if (ok.ok) {
    const texto = textoPixConfigurado(ok, 130);
    assert.match(texto, /R\$\s?130,00/);
    assert.match(texto, /11222333000181/);
    assert.match(texto, /Recebedor Banco/);
    assert.match(texto, /Confere o nome do recebedor antes de confirmar/);
  }
  assert.equal(aberturaPixSegura("Fechou, te mando o Pix").ok, true);
  assert.equal(aberturaPixSegura("chave 11222333000181").ok, false);
  assert.equal(aberturaPixSegura("total R$ 130").ok, false);
});

test("trava pix: comprovante não confirma; dono conferiu libera", () => {
  const base = { forma_pagamento: "pix", origem: "whatsapp_muse", contato_id: "c1" };
  assert.equal(travaConfirmacaoPix({ ...base, pix_estado: "aguardando_comprovante" }).ok, false);
  assert.equal(travaConfirmacaoPix({ ...base, pix_estado: "aguardando_dono_conferir_pix" }).ok, false);
  assert.equal(travaConfirmacaoPix({ ...base, pix_estado: "dono_confirmou_pagamento" }).ok, true);
  assert.equal(travaConfirmacaoPix({ forma_pagamento: "pix", origem: "foto-etiquetas" }).ok, true);
  assert.equal(travaConfirmacaoPix({ ...base, forma_pagamento: "dinheiro" }).ok, true);
});

test("comprovante extrai url/tipo/legenda e pergunta traz valor esperado x lido", () => {
  const img = comprovanteDaMensagem({ tipo: "imagem", conteudo: "paguei", raw: { image: { imageUrl: "https://x/comp.jpg" } } });
  assert.deepEqual(img, { url: "https://x/comp.jpg", tipo: "imagem", legenda: "paguei" });
  const doc = comprovanteDaMensagem({ tipo: "documento", conteudo: "📄 Documento", raw: { document: { url: "https://x/c.pdf", fileName: "c.pdf" } } });
  assert.equal(doc?.tipo, "documento");
  assert.equal(comprovanteDaMensagem({ tipo: "texto", conteudo: "oi", raw: {} }), null);
  const pergunta = perguntaConferirPix("Maria", 130, 130);
  assert.match(pergunta, /Maria/);
  assert.match(pergunta, /130,00/);
  assert.match(pergunta, /caiu na conta/);
});

test("foto citada: resolve qual peça o cliente citou, sem reperguntar", () => {
  const historico = [
    { id: "m1", message_id: "wamid.1", direcao: "enviada", tipo: "imagem", conteudo: "POLO AMARELO CLARO G · Tam. G · R$ 299,90", raw: { image: { imageUrl: "https://x/polo.jpg", estoque_id: "est-1" } } },
  ];
  const citada = resolverMensagemCitada({ context: { id: "wamid.1" } }, historico);
  assert.equal(citada?.encontrada, true);
  assert.match(citada?.conteudo ?? "", /POLO AMARELO/);
  assert.equal(citada?.estoque_id, "est-1");
  assert.equal(resolverMensagemCitada({}, historico), null);
  assert.equal(resolverMensagemCitada({ context: { id: "wamid.x" } }, historico)?.encontrada, false);
});
