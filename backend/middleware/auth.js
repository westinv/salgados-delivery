// middleware/auth.js - Autenticação da API
// - Sessão do app (login com senha): toda rota /api e /auth, menos as públicas
// - Token secreto da skill da Alexa (ALEXA_API_TOKEN): só /api/alexa
//
// As regras são compartilhadas com o Worker (src/middleware/auth.js); aqui
// ficam também os middlewares do Express.
const crypto = require("crypto");
const { sessoes } = require("../database");

// Rotas abertas mesmo dentro de /api e /auth
const ROTAS_PUBLICAS = new Set(["/api/login", "/api/verificar-sessao"]);

const NAO_AUTENTICADO = "Não autenticado";
const ERRO_VERIFICAR_SESSAO = "Erro ao verificar sessão";

function extrairBearer(header) {
  const match = String(header || "").match(/^Bearer\s+(.+)$/i);
  return match ? match[1].trim() : null;
}

// Compara os hashes para que tamanho e conteúdo não vazem por tempo de resposta
function tokensIguais(a, b) {
  const hashA = crypto.createHash("sha256").update(String(a)).digest();
  const hashB = crypto.createHash("sha256").update(String(b)).digest();
  return crypto.timingSafeEqual(hashA, hashB);
}

// /api/alexa tem o próprio token (ver checarTokenAlexa)
function rotaPublica(rota) {
  return ROTAS_PUBLICAS.has(rota) || rota === "/api/alexa" || rota.startsWith("/api/alexa/");
}

async function sessaoValida(header) {
  const token = extrairBearer(header);
  return token ? sessoes.verificar(token) : false;
}

// null se o token da Alexa confere; senão { status, error } para responder
function checarTokenAlexa(header) {
  const esperado = process.env.ALEXA_API_TOKEN;
  if (!esperado) {
    return {
      status: 503,
      error: "Integração com a Alexa desativada (ALEXA_API_TOKEN não configurado)",
    };
  }

  const recebido = extrairBearer(header);
  if (!recebido || !tokensIguais(recebido, esperado)) {
    return { status: 401, error: "Token da Alexa inválido" };
  }
  return null;
}

// --- Express ---

async function requireSessao(req, res, next) {
  if (rotaPublica(`${req.baseUrl}${req.path}`)) {
    return next();
  }

  let valida;
  try {
    valida = await sessaoValida(req.headers.authorization);
  } catch (error) {
    console.error("Erro ao verificar sessão:", error);
    return res.status(500).json({ error: ERRO_VERIFICAR_SESSAO });
  }
  if (!valida) {
    return res.status(401).json({ error: NAO_AUTENTICADO });
  }
  next();
}

function requireAlexaToken(req, res, next) {
  const falha = checarTokenAlexa(req.headers.authorization);
  if (falha) {
    return res.status(falha.status).json({ error: falha.error });
  }
  next();
}

module.exports = {
  NAO_AUTENTICADO,
  ERRO_VERIFICAR_SESSAO,
  extrairBearer,
  rotaPublica,
  sessaoValida,
  checarTokenAlexa,
  requireSessao,
  requireAlexaToken,
};
