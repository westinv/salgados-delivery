// routes/auth.js - Configuração do Voice Monkey (versão Hono / Cloudflare Workers)
const { Hono } = require("hono");
const { tokens } = require("../../database");
const { lerCorpo } = require("../utils/http");

const router = new Hono();

// GET /auth/status - Verifica se o Voice Monkey está configurado
router.get("/status", async (c) => {
  try {
    const tokenData = await tokens.obter();
    const isConfigured = !!tokenData && !!tokenData.access_token;

    return c.json({
      authenticated: isConfigured,
      expired: false,
      message: isConfigured
        ? "Voice Monkey configurado"
        : "Configure o Token e Device ID do Voice Monkey",
    });
  } catch (error) {
    console.error("Erro ao verificar status:", error);
    return c.json({ error: "Erro ao verificar status" }, 500);
  }
});

// POST /auth/configure - Salva o Token:DeviceID do Voice Monkey
router.post("/configure", async (c) => {
  try {
    const { accessCode } = await lerCorpo(c);

    if (!accessCode || accessCode.trim().length === 0) {
      return c.json({ error: "Token:DeviceID é obrigatório" }, 400);
    }

    await tokens.salvar(accessCode.trim(), null, 999999999); // Não expira

    return c.json({ success: true, message: "Configuração salva com sucesso!" });
  } catch (error) {
    console.error("Erro ao configurar:", error);
    return c.json({ error: "Erro ao salvar configuração" }, 500);
  }
});

// GET /auth/logout - Remove a configuração
router.get("/logout", async (c) => {
  try {
    await tokens.limpar();
    return c.json({ success: true, message: "Configuração removida" });
  } catch (error) {
    console.error("Erro ao limpar:", error);
    return c.json({ error: "Erro ao remover configuração" }, 500);
  }
});

module.exports = router;
