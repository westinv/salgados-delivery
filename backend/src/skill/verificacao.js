// skill/verificacao.js - Confere que uma chamada para /alexa veio mesmo da Alexa
// e é da skill Simone Salgados.
//
// A Alexa assina cada requisição (cabeçalhos SignatureCertChainUrl e
// Signature-256). Passos, conforme "Host a Custom Skill as a Web Service":
// https://developer.amazon.com/docs/alexa/custom-skills/host-a-custom-skill-as-a-web-service.html
//   1. A URL do certificado precisa ser https://s3.amazonaws.com/echo.api/...
//      (bucket da Amazon; baixar só de lá é o que garante que o certificado é dela).
//   2. O certificado precisa estar na validade, ser para echo-api.amazon.com, e
//      cada certificado da cadeia precisa ser assinado pelo seguinte.
//   3. Signature-256 precisa ser a assinatura do corpo exato com a chave do certificado.
//   4. O timestamp da requisição precisa ter no máximo 150 segundos de diferença.
// Além disso, o applicationId precisa ser o ID da nossa skill (ALEXA_SKILL_ID).
const crypto = require("crypto");

const HOST_CERTIFICADO = "s3.amazonaws.com";
const CAMINHO_CERTIFICADO = "/echo.api/";
const DOMINIO_ALEXA = "echo-api.amazon.com";
const TOLERANCIA_TIMESTAMP_MS = 150 * 1000;
const TAMANHO_MAXIMO_CORPO = 64 * 1024;
const CACHE_MAXIMO_MS = 24 * 60 * 60 * 1000;

// URL do certificado -> { certificados, expiraEm }. Vale enquanto o isolate do Worker viver.
const cacheCadeias = new Map();

function urlCertificadoValida(texto) {
  let url;
  try {
    url = new URL(texto);
  } catch {
    return false;
  }
  // new URL já normaliza "/echo.api/../outro" para "/outro"
  return (
    url.protocol === "https:" &&
    url.hostname.toLowerCase() === HOST_CERTIFICADO &&
    url.pathname.startsWith(CAMINHO_CERTIFICADO) &&
    (url.port === "" || url.port === "443")
  );
}

function separarCertificados(pem) {
  const blocos = String(pem).match(/-----BEGIN CERTIFICATE-----[\s\S]+?-----END CERTIFICATE-----/g) || [];
  return blocos.map((bloco) => new crypto.X509Certificate(bloco));
}

function dentroDaValidade(certificado, agora) {
  const inicio = new Date(certificado.validFrom).getTime();
  const fim = new Date(certificado.validTo).getTime();
  return inicio <= agora && agora <= fim;
}

function paraDominioDaAlexa(certificado) {
  return (certificado.subjectAltName || "")
    .split(",")
    .map((nome) => nome.trim())
    .includes(`DNS:${DOMINIO_ALEXA}`);
}

// null se a cadeia serve; senão o motivo
function problemaNaCadeia(certificados, agora) {
  if (certificados.length === 0) return "cadeia de certificados vazia";
  const [assinante] = certificados;
  if (!paraDominioDaAlexa(assinante)) return `certificado não é para ${DOMINIO_ALEXA}`;
  for (let i = 0; i < certificados.length; i++) {
    if (!dentroDaValidade(certificados[i], agora)) return "certificado fora da validade";
    const emissor = certificados[i + 1];
    if (emissor && !(certificados[i].checkIssued(emissor) && certificados[i].verify(emissor.publicKey))) {
      return "cadeia de certificados quebrada";
    }
  }
  return null;
}

async function buscarCadeiaNaInternet(url) {
  const res = await fetch(url);
  if (!res.ok) throw new Error(`certificado respondeu HTTP ${res.status}`);
  return res.text();
}

async function cadeiaDoCache(url, agora, buscarCadeia) {
  const guardada = cacheCadeias.get(url);
  if (guardada && guardada.expiraEm > agora) return guardada.certificados;

  const certificados = separarCertificados(await buscarCadeia(url));
  const fimDaValidade = certificados.length ? new Date(certificados[0].validTo).getTime() : agora;
  cacheCadeias.set(url, {
    certificados,
    expiraEm: Math.min(fimDaValidade, agora + CACHE_MAXIMO_MS),
  });
  return certificados;
}

/**
 * @param {object} opcoes
 * @param {string|undefined} opcoes.urlCertificado  cabeçalho SignatureCertChainUrl
 * @param {string|undefined} opcoes.assinatura      cabeçalho Signature-256 (base64)
 * @param {Uint8Array} opcoes.corpo                 corpo exato da requisição
 * @param {string} opcoes.skillId                   ID da skill esperado
 * @param {number} [opcoes.agora]                   Date.now() (testes)
 * @param {(url: string) => Promise<string>} [opcoes.buscarCadeia]  baixa o PEM (testes)
 * @returns {Promise<{ok: true, envelope: object} | {ok: false, motivo: string}>}
 */
async function verificarRequisicaoAlexa({
  urlCertificado,
  assinatura,
  corpo,
  skillId,
  agora = Date.now(),
  buscarCadeia = buscarCadeiaNaInternet,
}) {
  const falha = (motivo) => ({ ok: false, motivo });

  if (!urlCertificado || !assinatura) return falha("faltam os cabeçalhos de assinatura");
  if (!urlCertificadoValida(urlCertificado)) return falha("URL do certificado inválida");
  if (!corpo || corpo.byteLength > TAMANHO_MAXIMO_CORPO) return falha("corpo vazio ou grande demais");

  // Checagens baratas antes de baixar o certificado
  let envelope;
  try {
    envelope = JSON.parse(new TextDecoder().decode(corpo));
  } catch {
    return falha("corpo não é JSON");
  }

  const timestamp = Date.parse(envelope?.request?.timestamp);
  if (!Number.isFinite(timestamp) || Math.abs(agora - timestamp) > TOLERANCIA_TIMESTAMP_MS) {
    return falha("timestamp fora da tolerância");
  }

  const appId =
    envelope?.context?.System?.application?.applicationId ||
    envelope?.session?.application?.applicationId;
  if (!skillId || appId !== skillId) return falha("applicationId não é desta skill");

  let certificados;
  try {
    certificados = await cadeiaDoCache(urlCertificado, agora, buscarCadeia);
  } catch (error) {
    return falha(`não consegui ler o certificado: ${error.message}`);
  }

  const problema = problemaNaCadeia(certificados, agora);
  if (problema) return falha(problema);

  let assinaturaConfere = false;
  try {
    assinaturaConfere = crypto.verify(
      "sha256",
      corpo,
      certificados[0].publicKey,
      Buffer.from(assinatura, "base64"),
    );
  } catch {
    assinaturaConfere = false;
  }
  if (!assinaturaConfere) return falha("assinatura não confere");

  return { ok: true, envelope };
}

// Só para os testes
function limparCacheCertificados() {
  cacheCadeias.clear();
}

module.exports = {
  verificarRequisicaoAlexa,
  urlCertificadoValida,
  limparCacheCertificados,
};
