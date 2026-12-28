// routes/skill.js - Endpoint HTTPS da skill "Simone Salgados" (POST /alexa)
//
// A Alexa manda cada fala para cá (Endpoint → HTTPS no console da Alexa).
// Não usa a sessão do app nem o ALEXA_API_TOKEN: a autenticação é a assinatura
// da Alexa mais o ID da skill (ALEXA_SKILL_ID), conferidos em skill/verificacao.js.
const { Hono } = require("hono");
const { criarEntrega } = require("./entregas");
const alexa = require("../../services/pedidoAlexa");
const { criarSkill } = require("../skill/handlers");
const { verificarRequisicaoAlexa } = require("../skill/verificacao");

const servicos = {
  catalogo: async () => (await alexa.carregarCatalogo()).catalogo,
  previa: (slots) => alexa.montarPrevia(slots),
  gravar: (pedido) => alexa.gravarPedido({ pedido }, criarEntrega),
};

const router = new Hono();

router.post("/", async (c) => {
  const skillId = process.env.ALEXA_SKILL_ID;
  if (!skillId) {
    return c.json({ error: "Skill da Alexa desativada (ALEXA_SKILL_ID não configurado)" }, 503);
  }

  const verificacao = await verificarRequisicaoAlexa({
    urlCertificado: c.req.header("SignatureCertChainUrl"),
    assinatura: c.req.header("Signature-256"),
    corpo: new Uint8Array(await c.req.arrayBuffer()),
    skillId,
  });
  if (!verificacao.ok) {
    console.warn("Requisição recusada em /alexa:", verificacao.motivo);
    return c.json({ error: "Requisição não verificada" }, 400);
  }

  try {
    const skill = criarSkill({
      servicos,
      skillId,
      usarDynamicEntities: process.env.ALEXA_DYNAMIC_ENTITIES !== "false",
    });
    return c.json(await skill.invoke(verificacao.envelope));
  } catch (error) {
    console.error("Erro na skill da Alexa:", error);
    return c.json({ error: "Erro na skill" }, 500);
  }
});

module.exports = router;
