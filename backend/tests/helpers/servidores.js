// Os mesmos cenários rodam contra o servidor Express (server.js) e contra a
// versão Hono (Cloudflare Workers, src/app.js), cada um com o app inteiro:
// middlewares de autenticação incluídos.
//
// Uso: describe.each(servidores())('... [%s]', (_nome, criarCliente) => {
//   const api = criarCliente();
//   await api.get('/api/entregas', { Authorization: 'Bearer ...' });
// });
const request = require('supertest');

function comVerbos(chamar) {
  return {
    get: (path, headers) => chamar('GET', path, undefined, headers),
    post: (path, body, headers) => chamar('POST', path, body, headers),
    put: (path, body, headers) => chamar('PUT', path, body, headers),
    delete: (path, headers) => chamar('DELETE', path, undefined, headers),
  };
}

function clienteExpress() {
  const app = require('../../server');
  return comVerbos(async (method, path, body, headers = {}) => {
    let req = request(app)[method.toLowerCase()](path).set(headers);
    if (body !== undefined) req = req.send(body);
    const res = await req;
    return { statusCode: res.statusCode, body: res.body };
  });
}

function clienteHono() {
  const app = require('../../src/app');
  return comVerbos(async (method, path, body, headers = {}) => {
    const res = await app.request(path, {
      method,
      headers: { 'Content-Type': 'application/json', ...headers },
      body: body !== undefined ? JSON.stringify(body) : undefined,
    });
    const texto = await res.text();
    let corpo;
    try {
      corpo = JSON.parse(texto);
    } catch {
      corpo = texto;
    }
    return { statusCode: res.status, body: corpo };
  });
}

function servidores() {
  return [
    ['Express', clienteExpress],
    ['Hono (Workers)', clienteHono],
  ];
}

module.exports = { servidores };
