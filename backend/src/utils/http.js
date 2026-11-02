// utils/http.js - Helpers de request para as rotas Hono

// Lê o corpo JSON da requisição. Corpo vazio ou inválido vira {}, como o
// express.json() fazia (as rotas validam os campos obrigatórios depois).
async function lerCorpo(c) {
  try {
    return (await c.req.json()) || {};
  } catch {
    return {};
  }
}

function tokenDaRequisicao(c) {
  return c.req.header("authorization")?.replace("Bearer ", "");
}

module.exports = { lerCorpo, tokenDaRequisicao };
