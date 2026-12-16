// middleware/auth.js - Autenticação da API (versão Hono / Cloudflare Workers)
// As regras são as mesmas do Express: ver ../../middleware/auth.js.
const {
  NAO_AUTENTICADO,
  ERRO_VERIFICAR_SESSAO,
  rotaPublica,
  sessaoValida,
  checarTokenAlexa,
} = require("../../middleware/auth");

// Exige a sessão do login em /api e /auth (menos as rotas públicas)
async function exigirSessao(c, next) {
  if (!rotaPublica(c.req.path)) {
    let valida;
    try {
      valida = await sessaoValida(c.req.header("authorization"));
    } catch (error) {
      console.error("Erro ao verificar sessão:", error);
      return c.json({ error: ERRO_VERIFICAR_SESSAO }, 500);
    }
    if (!valida) {
      return c.json({ error: NAO_AUTENTICADO }, 401);
    }
  }
  await next();
}

// Exige o ALEXA_API_TOKEN (secret do Worker) em /api/alexa
async function exigirTokenAlexa(c, next) {
  const falha = checarTokenAlexa(c.req.header("authorization"));
  if (falha) {
    return c.json({ error: falha.error }, falha.status);
  }
  await next();
}

module.exports = { exigirSessao, exigirTokenAlexa };
