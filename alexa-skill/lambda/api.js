// api.js - Chamadas ao app (rotas /api/alexa), só com módulos nativos do Node.
const http = require('http');
const https = require('https');
const { URL } = require('url');

// A Alexa espera a resposta da skill por no máximo 8 segundos
const TIMEOUT_PADRAO_MS = 6000;

function criarApi(config) {
  function requisicao(metodo, caminho, corpo, timeoutMs = TIMEOUT_PADRAO_MS) {
    return new Promise((resolve, reject) => {
      const url = new URL(`/api/alexa${caminho}`, config.APP_URL);
      const dados = corpo === undefined ? null : JSON.stringify(corpo);
      const lib = url.protocol === 'http:' ? http : https;

      const headers = {
        Authorization: `Bearer ${config.ALEXA_API_TOKEN}`,
        Accept: 'application/json',
      };
      if (dados) {
        headers['Content-Type'] = 'application/json';
        headers['Content-Length'] = Buffer.byteLength(dados);
      }

      const req = lib.request(url, { method: metodo, headers }, (res) => {
        let texto = '';
        res.setEncoding('utf8');
        res.on('data', (parte) => { texto += parte; });
        res.on('end', () => {
          clearTimeout(timer);
          let body = null;
          try {
            body = texto ? JSON.parse(texto) : null;
          } catch (e) {
            body = null; // resposta não-JSON (ex.: página de erro do servidor)
          }
          resolve({ status: res.statusCode, body });
        });
      });

      const timer = setTimeout(() => {
        const erro = new Error(`Tempo esgotado chamando ${caminho}`);
        erro.code = 'TIMEOUT';
        req.destroy(erro);
      }, timeoutMs);

      req.on('error', (erro) => {
        clearTimeout(timer);
        reject(erro);
      });

      if (dados) req.write(dados);
      req.end();
    });
  }

  return {
    catalogo: (timeoutMs) => requisicao('GET', '/catalogo', undefined, timeoutMs),
    previa: (slots) => requisicao('POST', '/previa', slots),
    criarPedido: (pedido) => requisicao('POST', '/pedidos', { pedido }),
  };
}

module.exports = { criarApi };
