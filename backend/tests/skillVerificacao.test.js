const {
  verificarRequisicaoAlexa,
  urlCertificadoValida,
  limparCacheCertificados,
} = require('../src/skill/verificacao');
const a = require('./helpers/alexa');

const AGORA = Date.parse('2027-01-10T15:00:00Z');

function preparar({ env, url, assinatura, cadeia = a.CADEIA_VALIDA, skillId = a.SKILL_ID, agora = AGORA } = {}) {
  const envio = env || a.envelope({ type: 'LaunchRequest' }, { timestamp: new Date(agora).toISOString() });
  const { corpo, headers } = a.requisicaoAssinada(envio, { url, assinatura });
  const buscarCadeia = jest.fn(async () => cadeia);
  return {
    buscarCadeia,
    opcoes: {
      urlCertificado: headers.SignatureCertChainUrl,
      assinatura: headers['Signature-256'],
      corpo: new TextEncoder().encode(corpo),
      skillId,
      agora,
      buscarCadeia,
    },
  };
}

describe('URL do certificado da Alexa', () => {
  test.each([
    'https://s3.amazonaws.com/echo.api/echo-api-cert.pem',
    'https://s3.amazonaws.com:443/echo.api/echo-api-cert.pem',
    'https://s3.amazonaws.com/echo.api/../echo.api/echo-api-cert.pem',
    'HTTPS://s3.amazonaws.com/echo.api/echo-api-cert.pem',
    'https://S3.AMAZONAWS.COM/echo.api/echo-api-cert.pem',
  ])('aceita %s', (url) => {
    expect(urlCertificadoValida(url)).toBe(true);
  });

  test.each([
    'http://s3.amazonaws.com/echo.api/echo-api-cert.pem',
    'https://notamazon.com/echo.api/echo-api-cert.pem',
    'https://s3.amazonaws.com.evil.com/echo.api/echo-api-cert.pem',
    'https://s3.amazonaws.com/EcHo.aPi/echo-api-cert.pem',
    'https://s3.amazonaws.com/invalid.path/echo-api-cert.pem',
    'https://s3.amazonaws.com/echo.api/../outro-bucket/cert.pem',
    'https://s3.amazonaws.com/echo.api/%2e%2e/outro-bucket/cert.pem',
    'https://s3.amazonaws.com:563/echo.api/echo-api-cert.pem',
    'não é url',
    '',
  ])('recusa %s', (url) => {
    expect(urlCertificadoValida(url)).toBe(false);
  });
});

describe('verificarRequisicaoAlexa', () => {
  beforeEach(() => limparCacheCertificados());

  test('aceita uma requisição assinada pela Alexa para esta skill', async () => {
    const { opcoes } = preparar();
    const resultado = await verificarRequisicaoAlexa(opcoes);
    expect(resultado.ok).toBe(true);
    expect(resultado.envelope.request.type).toBe('LaunchRequest');
  });

  test('guarda o certificado e não baixa de novo a cada fala', async () => {
    const { opcoes, buscarCadeia } = preparar();
    await verificarRequisicaoAlexa(opcoes);
    await verificarRequisicaoAlexa(opcoes);
    expect(buscarCadeia).toHaveBeenCalledTimes(1);
  });

  test('recusa sem os cabeçalhos de assinatura', async () => {
    const { opcoes } = preparar();
    expect((await verificarRequisicaoAlexa({ ...opcoes, assinatura: undefined })).ok).toBe(false);
    expect((await verificarRequisicaoAlexa({ ...opcoes, urlCertificado: undefined })).ok).toBe(false);
  });

  test('recusa URL de certificado fora do bucket da Amazon, sem baixar nada', async () => {
    const { opcoes, buscarCadeia } = preparar({ url: 'https://exemplo.com/echo.api/cert.pem' });
    const resultado = await verificarRequisicaoAlexa(opcoes);
    expect(resultado).toEqual({ ok: false, motivo: 'URL do certificado inválida' });
    expect(buscarCadeia).not.toHaveBeenCalled();
  });

  test('recusa corpo alterado depois de assinado', async () => {
    const { opcoes } = preparar();
    const alterado = new TextDecoder().decode(opcoes.corpo).replace('LaunchRequest', 'SessionEndedRequest');
    const resultado = await verificarRequisicaoAlexa({ ...opcoes, corpo: new TextEncoder().encode(alterado) });
    expect(resultado).toEqual({ ok: false, motivo: 'assinatura não confere' });
  });

  test('recusa assinatura feita com outra chave', async () => {
    const crypto = require('crypto');
    const { privateKey } = crypto.generateKeyPairSync('rsa', { modulusLength: 2048 });
    const env = a.envelope({ type: 'LaunchRequest' }, { timestamp: new Date(AGORA).toISOString() });
    const { opcoes } = preparar({ env, assinatura: a.assinar(JSON.stringify(env), privateKey) });
    expect((await verificarRequisicaoAlexa(opcoes)).motivo).toBe('assinatura não confere');
  });

  test('recusa timestamp com mais de 150 segundos de diferença', async () => {
    const velho = a.envelope({ type: 'LaunchRequest' }, { timestamp: new Date(AGORA - 151000).toISOString() });
    const { opcoes } = preparar({ env: velho });
    expect((await verificarRequisicaoAlexa(opcoes)).motivo).toBe('timestamp fora da tolerância');

    const recente = a.envelope({ type: 'LaunchRequest' }, { timestamp: new Date(AGORA - 140000).toISOString() });
    expect((await verificarRequisicaoAlexa(preparar({ env: recente }).opcoes)).ok).toBe(true);
  });

  test('recusa requisição de outra skill', async () => {
    const env = a.envelope({ type: 'LaunchRequest' }, {
      skillId: 'amzn1.ask.skill.outra', timestamp: new Date(AGORA).toISOString(),
    });
    const { opcoes, buscarCadeia } = preparar({ env });
    expect((await verificarRequisicaoAlexa(opcoes)).motivo).toBe('applicationId não é desta skill');
    expect(buscarCadeia).not.toHaveBeenCalled();
  });

  test('recusa quando o ID esperado não está configurado', async () => {
    const { opcoes } = preparar({ skillId: '' });
    expect((await verificarRequisicaoAlexa(opcoes)).ok).toBe(false);
  });

  test('recusa certificado que não é para echo-api.amazon.com', async () => {
    const { opcoes } = preparar({ cadeia: a.CERT_OUTRO_DOMINIO + a.CERT_CA });
    expect((await verificarRequisicaoAlexa(opcoes)).motivo).toBe('certificado não é para echo-api.amazon.com');
  });

  test('recusa cadeia em que o emissor não assinou o certificado', async () => {
    const { opcoes } = preparar({ cadeia: a.CERT_ASSINANTE + a.CERT_OUTRA_CA });
    expect((await verificarRequisicaoAlexa(opcoes)).motivo).toBe('cadeia de certificados quebrada');
  });

  test('recusa certificado vencido', async () => {
    const em2100 = Date.parse('2100-01-01T00:00:00Z');
    const env = a.envelope({ type: 'LaunchRequest' }, { timestamp: new Date(em2100).toISOString() });
    const { opcoes } = preparar({ env, agora: em2100 });
    expect((await verificarRequisicaoAlexa(opcoes)).motivo).toBe('certificado fora da validade');
  });

  test('recusa quando não consegue baixar o certificado', async () => {
    const { opcoes } = preparar();
    const buscarCadeia = jest.fn(async () => { throw new Error('rede fora'); });
    const resultado = await verificarRequisicaoAlexa({ ...opcoes, buscarCadeia });
    expect(resultado.ok).toBe(false);
    expect(resultado.motivo).toContain('rede fora');
  });

  test('recusa corpo que não é JSON', async () => {
    const { opcoes } = preparar();
    const resultado = await verificarRequisicaoAlexa({ ...opcoes, corpo: new TextEncoder().encode('oi') });
    expect(resultado.motivo).toBe('corpo não é JSON');
  });
});
