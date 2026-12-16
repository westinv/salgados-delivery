// Copie este arquivo para config.js (na mesma pasta) e preencha.
// O config.js NÃO vai para o git: ele tem o token secreto.
module.exports = {
  // Endereço do app, sem barra no final
  APP_URL: 'https://salgados-delivery.simone-salgados.workers.dev',

  // O mesmo valor do secret ALEXA_API_TOKEN cadastrado no Worker (Cloudflare)
  ALEXA_API_TOKEN: 'cole-aqui-o-token',

  // Envia à Alexa a lista real de clientes e sabores do app a cada conversa
  // (melhora o reconhecimento de nomes). Se a aba Test mostrar erro de
  // resposta da skill ao abrir ou ao perguntar o nome, troque para false.
  USAR_DYNAMIC_ENTITIES: true,
};
