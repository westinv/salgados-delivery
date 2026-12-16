// routes/alexa.js - Pedidos por voz da skill "Simone Salgados" (versão Hono / Cloudflare Workers)
// Protegido por ALEXA_API_TOKEN (middleware exigirTokenAlexa, em app.js).
// As regras ficam em services/pedidoAlexa.js, compartilhadas com o Express.
const { Hono } = require("hono");
const { criarEntrega } = require("./entregas");
const alexa = require("../../services/pedidoAlexa");
const { lerCorpo } = require("../utils/http");

const router = new Hono();

// GET /api/alexa/catalogo - Sabores do estoque e clientes já usados
router.get("/catalogo", async (c) => {
  try {
    const { catalogo } = await alexa.carregarCatalogo();
    return c.json(catalogo);
  } catch (error) {
    console.error("Erro ao montar catálogo da Alexa:", error);
    return c.json({ error: "Erro ao carregar catálogo" }, 500);
  }
});

// POST /api/alexa/previa - Monta e valida o pedido, sem gravar
router.post("/previa", async (c) => {
  try {
    const resultado = await alexa.montarPrevia(await lerCorpo(c));
    return c.json(resultado, resultado.ok ? 200 : 422);
  } catch (error) {
    console.error("Erro na prévia do pedido da Alexa:", error);
    return c.json({ ok: false, fala: alexa.FALA_ERRO_PREVIA }, 500);
  }
});

// POST /api/alexa/pedidos - Grava o pedido montado pela prévia
router.post("/pedidos", async (c) => {
  try {
    const { status, body } = await alexa.gravarPedido(await lerCorpo(c), criarEntrega);
    return c.json(body, status);
  } catch (error) {
    console.error("Erro ao criar pedido da Alexa:", error);
    return c.json({ error: "Erro ao criar entrega", fala: alexa.FALA_ERRO_PEDIDO }, 500);
  }
});

module.exports = router;
