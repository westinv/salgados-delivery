process.env.NODE_ENV = 'test';

const request = require('supertest');
const { initDatabase, sessoes } = require('../database');
const app = require('../server');

const TOKEN_ALEXA = 'token-da-alexa-para-testes';

describe('Autenticação da API', () => {
  let tokenSessao;

  beforeAll(async () => {
    await initDatabase();
    tokenSessao = (await sessoes.criar()).token;
  });

  beforeEach(() => {
    process.env.ALEXA_API_TOKEN = TOKEN_ALEXA;
  });

  afterAll(() => {
    delete process.env.ALEXA_API_TOKEN;
  });

  test('rotas da API exigem sessão', async () => {
    for (const rota of ['/api/entregas', '/api/estoque', '/api/lembretes', '/auth/status', '/api/debug-token']) {
      const res = await request(app).get(rota);
      expect(res.statusCode).toBe(401);
      expect(res.body.error).toBe('Não autenticado');
    }
    const post = await request(app).post('/api/entregas').send({ data: '2050-01-01', horario: '10:00', descricao: 'x' });
    expect(post.statusCode).toBe(401);
  });

  test('token de sessão inválido é recusado', async () => {
    const res = await request(app).get('/api/entregas').set('Authorization', 'Bearer token-inventado');
    expect(res.statusCode).toBe(401);
  });

  test('sessão válida libera a API', async () => {
    const res = await request(app).get('/api/entregas').set('Authorization', `Bearer ${tokenSessao}`);
    expect(res.statusCode).toBe(200);
    expect(Array.isArray(res.body)).toBe(true);
  });

  test('login, verificar-sessao e health continuam públicos', async () => {
    const login = await request(app).post('/api/login').send({ senha: 'senha-errada' });
    expect(login.statusCode).toBe(401);
    expect(login.body.error).toBe('Senha incorreta');

    const verificar = await request(app).get('/api/verificar-sessao');
    expect(verificar.statusCode).toBe(200);
    expect(verificar.body.autenticado).toBe(false);

    const health = await request(app).get('/health');
    expect(health.statusCode).toBe(200);
  });

  test('senha atual errada ao trocar senha é 400, não 401 (não derruba a sessão)', async () => {
    const res = await request(app)
      .post('/api/alterar-senha')
      .set('Authorization', `Bearer ${tokenSessao}`)
      .send({ senhaAtual: 'senha-errada', novaSenha: 'qualquer' });
    expect(res.statusCode).toBe(400);
    expect(res.body.error).toBe('Senha atual incorreta');
  });

  test('token de sessão novo é aleatório e longo', async () => {
    const { token } = await sessoes.criar();
    expect(token).toMatch(/^[0-9a-f]{64}$/);
  });

  test('/api/alexa exige o token da Alexa', async () => {
    const semToken = await request(app).get('/api/alexa/catalogo');
    expect(semToken.statusCode).toBe(401);

    const comSessaoDoApp = await request(app)
      .get('/api/alexa/catalogo')
      .set('Authorization', `Bearer ${tokenSessao}`);
    expect(comSessaoDoApp.statusCode).toBe(401);

    const comToken = await request(app)
      .get('/api/alexa/catalogo')
      .set('Authorization', `Bearer ${TOKEN_ALEXA}`);
    expect(comToken.statusCode).toBe(200);
    expect(comToken.body).toHaveProperty('sabores');
    expect(comToken.body).toHaveProperty('clientes');
  });

  test('token da Alexa não abre o resto da API', async () => {
    const res = await request(app).get('/api/entregas').set('Authorization', `Bearer ${TOKEN_ALEXA}`);
    expect(res.statusCode).toBe(401);
  });

  test('sem ALEXA_API_TOKEN configurado, /api/alexa fica desligado', async () => {
    delete process.env.ALEXA_API_TOKEN;
    const res = await request(app).get('/api/alexa/catalogo').set('Authorization', 'Bearer qualquer');
    expect(res.statusCode).toBe(503);
  });
});
