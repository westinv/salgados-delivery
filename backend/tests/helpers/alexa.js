// Monta requisições como a Alexa manda para o endpoint HTTPS da skill, assinadas
// com o certificado de teste de tests/fixtures/alexa (autoassinado, só para os
// testes: assinante.pem é para echo-api.amazon.com e foi emitido pela ca.pem).
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');

const DIR = path.join(__dirname, '..', 'fixtures', 'alexa');
const ler = (nome) => fs.readFileSync(path.join(DIR, nome), 'utf8');

const CHAVE_ASSINANTE = ler('assinante-chave.pem');
const CERT_ASSINANTE = ler('assinante.pem');
const CERT_CA = ler('ca.pem');
const CERT_OUTRA_CA = ler('outra-ca.pem');
const CERT_OUTRO_DOMINIO = ler('outro-dominio.pem');
const CADEIA_VALIDA = CERT_ASSINANTE + CERT_CA;

const URL_CERTIFICADO = 'https://s3.amazonaws.com/echo.api/echo-api-cert-teste.pem';
const SKILL_ID = 'amzn1.ask.skill.teste-simone-salgados';

function envelope(request, { atributos = {}, skillId = SKILL_ID, timestamp = new Date().toISOString() } = {}) {
  const application = { applicationId: skillId };
  const user = { userId: 'amzn1.ask.account.teste' };
  return {
    version: '1.0',
    session: {
      new: request.type === 'LaunchRequest',
      sessionId: 'amzn1.echo-api.session.teste',
      application,
      attributes: atributos,
      user,
    },
    context: {
      System: {
        application,
        user,
        device: { deviceId: 'amzn1.ask.device.teste', supportedInterfaces: {} },
        apiEndpoint: 'https://api.amazonalexa.com',
      },
    },
    request: {
      requestId: 'amzn1.echo-api.request.teste',
      timestamp,
      locale: 'pt-BR',
      ...request,
    },
  };
}

function slot(name, value) {
  return value === undefined
    ? { name, confirmationStatus: 'NONE' }
    : { name, value: String(value), confirmationStatus: 'NONE' };
}

// IntentRequest da NovoPedidoIntent com os slots informados
function novoPedido(valores = {}, { confirmationStatus = 'NONE', dialogState = 'IN_PROGRESS' } = {}) {
  const slots = {};
  for (const nome of ['quantidade', 'tipo', 'cliente', 'data', 'horario']) {
    slots[nome] = slot(nome, valores[nome]);
  }
  return {
    type: 'IntentRequest',
    dialogState,
    intent: { name: 'NovoPedidoIntent', confirmationStatus, slots },
  };
}

function intent(nome) {
  return { type: 'IntentRequest', intent: { name: nome, confirmationStatus: 'NONE', slots: {} } };
}

function assinar(corpo, chave = CHAVE_ASSINANTE) {
  return crypto.sign('sha256', Buffer.from(corpo), chave).toString('base64');
}

// Cabeçalhos e corpo de uma requisição assinada
function requisicaoAssinada(env, { url = URL_CERTIFICADO, assinatura } = {}) {
  const corpo = JSON.stringify(env);
  return {
    corpo,
    headers: {
      'Content-Type': 'application/json',
      SignatureCertChainUrl: url,
      'Signature-256': assinatura ?? assinar(corpo),
    },
  };
}

module.exports = {
  CADEIA_VALIDA,
  CERT_ASSINANTE,
  CERT_CA,
  CERT_OUTRA_CA,
  CERT_OUTRO_DOMINIO,
  URL_CERTIFICADO,
  SKILL_ID,
  envelope,
  novoPedido,
  intent,
  assinar,
  requisicaoAssinada,
};
