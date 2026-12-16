// middleware/auth.js - Autenticação da API
// - requireSessao: exige o token de sessão do app (login com senha)
// - requireAlexaToken: exige o token secreto da skill da Alexa (ALEXA_API_TOKEN)
const crypto = require("crypto");
const { sessoes } = require("../database");

// Rotas abertas mesmo dentro de /api e /auth
const ROTAS_PUBLICAS = new Set(["/api/login", "/api/verificar-sessao"]);

function extrairBearer(req) {
  const header = req.headers.authorization || "";
  const match = header.match(/^Bearer\s+(.+)$/i);
  return match ? match[1].trim() : null;
}

// Compara os hashes para que tamanho e conteúdo não vazem por tempo de resposta
function tokensIguais(a, b) {
  const hashA = crypto.createHash("sha256").update(String(a)).digest();
  const hashB = crypto.createHash("sha256").update(String(b)).digest();
  return crypto.timingSafeEqual(hashA, hashB);
}

async function requireSessao(req, res, next) {
  const rota = `${req.baseUrl}${req.path}`;
  if (ROTAS_PUBLICAS.has(rota) || rota.startsWith("/api/alexa")) {
    return next();
  }

  try {
    const token = extrairBearer(req);
    const valida = token ? await sessoes.verificar(token) : false;
    if (!valida) {
      return res.status(401).json({ error: "Não autenticado" });
    }
    next();
  } catch (error) {
    console.error("Erro ao verificar sessão:", error);
    res.status(500).json({ error: "Erro ao verificar sessão" });
  }
}

function requireAlexaToken(req, res, next) {
  const esperado = process.env.ALEXA_API_TOKEN;
  if (!esperado) {
    return res.status(503).json({
      error: "Integração com a Alexa desativada (ALEXA_API_TOKEN não configurado)",
    });
  }

  const recebido = extrairBearer(req);
  if (!recebido || !tokensIguais(recebido, esperado)) {
    return res.status(401).json({ error: "Token da Alexa inválido" });
  }
  next();
}

module.exports = { requireSessao, requireAlexaToken, extrairBearer };
