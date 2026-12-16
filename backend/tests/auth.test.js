process.env.NODE_ENV = 'test';

const { initDatabase, sessoes } = require('../database');
const { servidores } = require('./helpers/servidores');

const TOKEN_ALEXA = 'token-da-alexa-para-testes';
const bearer = (token) => ({ Authorization: `Bearer ${token}` });

describe.each(servidores())('Autenticação da API [%s]', (_nome, criarCliente) => {
  const api = criarCliente();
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
      const res = await api.get(rota);
      expect(res.statusCode).toBe(401);
      expect(res.body.error).toBe('Não autenticado');
    }
    const post = await api.post('/api/entregas', { data: '2050-01-01', horario: '10:00', descricao: 'x' });
    expect(post.statusCode).toBe(401);
  });

  test('token de sessão inválido é recusado', async () => {
    const res = await api.get('/api/entregas', bearer('token-inventado'));
    expect(res.statusCode).toBe(401);
  });

  test('sessão válida libera a API', async () => {
    const res = await api.get('/api/entregas', bearer(tokenSessao));
    expect(res.statusCode).toBe(200);
    expect(Array.isArray(res.body)).toBe(true);
  });

  test('login, verificar-sessao e health continuam públicos', async () => {
    const login = await api.post('/api/login', { senha: 'senha-errada' });
    expect(login.statusCode).toBe(401);
    expect(login.body.error).toBe('Senha incorreta');

    const verificar = await api.get('/api/verificar-sessao');
    expect(verificar.statusCode).toBe(200);
    expect(verificar.body.autenticado).toBe(false);

    const health = await api.get('/health');
    expect(health.statusCode).toBe(200);
  });

  test('senha atual errada ao trocar senha é 400, não 401 (não derruba a sessão)', async () => {
    const res = await api.post(
      '/api/alterar-senha',
      { senhaAtual: 'senha-errada', novaSenha: 'qualquer' },
      bearer(tokenSessao),
    );
    expect(res.statusCode).toBe(400);
    expect(res.body.error).toBe('Senha atual incorreta');
  });

  test('token de sessão novo é aleatório e longo', async () => {
    const { token } = await sessoes.criar();
    expect(token).toMatch(/^[0-9a-f]{64}$/);
  });

  test('/api/alexa exige o token da Alexa', async () => {
    const semToken = await api.get('/api/alexa/catalogo');
    expect(semToken.statusCode).toBe(401);

    const comSessaoDoApp = await api.get('/api/alexa/catalogo', bearer(tokenSessao));
    expect(comSessaoDoApp.statusCode).toBe(401);

    const comToken = await api.get('/api/alexa/catalogo', bearer(TOKEN_ALEXA));
    expect(comToken.statusCode).toBe(200);
    expect(comToken.body).toHaveProperty('sabores');
    expect(comToken.body).toHaveProperty('clientes');
  });

  test('token da Alexa não abre o resto da API', async () => {
    const res = await api.get('/api/entregas', bearer(TOKEN_ALEXA));
    expect(res.statusCode).toBe(401);
  });

  test('rota parecida com /api/alexa não escapa da sessão', async () => {
    const res = await api.get('/api/alexandre');
    expect(res.statusCode).toBe(401);
  });

  test('sem ALEXA_API_TOKEN configurado, /api/alexa fica desligado', async () => {
    delete process.env.ALEXA_API_TOKEN;
    const res = await api.get('/api/alexa/catalogo', bearer('qualquer'));
    expect(res.statusCode).toBe(503);
  });
});
