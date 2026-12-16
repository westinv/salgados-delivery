// routes/alexa.js - Pedidos por voz vindos da skill "Simone Salgados" (Alexa → app)
// Protegido por ALEXA_API_TOKEN (middleware requireAlexaToken, em server.js).
// As regras ficam em services/pedidoAlexa.js, compartilhadas com o Worker.
const express = require("express");
const { criarEntrega } = require("./entregas");
const alexa = require("../services/pedidoAlexa");

const router = express.Router();

// GET /api/alexa/catalogo - Sabores do estoque e clientes já usados
router.get("/catalogo", async (req, res) => {
  try {
    const { catalogo } = await alexa.carregarCatalogo();
    res.json(catalogo);
  } catch (error) {
    console.error("Erro ao montar catálogo da Alexa:", error);
    res.status(500).json({ error: "Erro ao carregar catálogo" });
  }
});

// POST /api/alexa/previa - Monta e valida o pedido, sem gravar
router.post("/previa", async (req, res) => {
  try {
    const resultado = await alexa.montarPrevia(req.body || {});
    res.status(resultado.ok ? 200 : 422).json(resultado);
  } catch (error) {
    console.error("Erro na prévia do pedido da Alexa:", error);
    res.status(500).json({ ok: false, fala: alexa.FALA_ERRO_PREVIA });
  }
});

// POST /api/alexa/pedidos - Grava o pedido montado pela prévia
router.post("/pedidos", async (req, res) => {
  try {
    const { status, body } = await alexa.gravarPedido(req.body, criarEntrega);
    res.status(status).json(body);
  } catch (error) {
    console.error("Erro ao criar pedido da Alexa:", error);
    res.status(500).json({ error: "Erro ao criar entrega", fala: alexa.FALA_ERRO_PEDIDO });
  }
});

module.exports = { router };
