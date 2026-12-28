process.env.NODE_ENV = 'test';

const { initDatabase, db, estoque } = require('../database');
const { servidores } = require('./helpers/servidores');

const TOKEN_ALEXA = 'token-da-alexa-para-testes';
const auth = { Authorization: `Bearer ${TOKEN_ALEXA}` };

async function contarEntregas() {
  const r = await db.execute('SELECT COUNT(*) AS n FROM entregas');
  return Number(r.rows[0].n);
}

async function quantidades() {
  return (await estoque.listar()).map((i) => [i.nome, i.quantidade]);
}

async function inserirCliente(nome) {
  await db.execute({
    sql: `INSERT INTO entregas (data, horario, descricao, cliente, antecedencia_minutos, status)
          VALUES ('2020-01-01', '10:00', ?, ?, 30, 'concluida')`,
    args: [`10x Coxinha - ${nome}`, nome],
  });
}

describe.each(servidores())('API da Alexa [%s]', (_nome, criarCliente) => {
  const api = criarCliente();
  const previa = (corpo) => api.post('/api/alexa/previa', corpo, auth);

  beforeAll(async () => {
    await initDatabase();
  });

  beforeEach(async () => {
    process.env.ALEXA_API_TOKEN = TOKEN_ALEXA;
    await db.execute('DELETE FROM itens_pedido');
    await db.execute('DELETE FROM entregas');
    await db.execute('DELETE FROM estoque');
    for (const nome of ['Coxinha', 'Kibe', 'Queijo', 'Risoles']) {
      await estoque.adicionar({ nome, quantidade: 100, preco_unitario: 1 });
    }
  });

  afterAll(() => {
    delete process.env.ALEXA_API_TOKEN;
  });

  test('prévia de 100 sortidos monta o pedido no formato do app sem gravar nada', async () => {
    const res = await previa({ quantidade: 100, tipo: 'sortidos', cliente: 'ana', data: '2050-01-01', horario: '16:00' });

    expect(res.statusCode).toBe(200);
    expect(res.body.ok).toBe(true);
    expect(res.body.pedido).toMatchObject({
      data: '2050-01-01',
      horario: '16:00',
      descricao: '25x Coxinha, 25x Kibe, 25x Queijo, 25x Risoles - Ana',
      cliente: 'Ana',
      embalagem: '',
      antecedencia_minutos: 30,
    });
    expect(res.body.pedido.itens.map((i) => i.quantidade)).toEqual([25, 25, 25, 25]);
    expect(res.body.cliente).toEqual({ status: 'novo', nome: 'Ana' });
    expect(res.body.fala).toMatch(/^Confirmando: 100 sortidos, 25 de cada: coxinha, kibe, queijo e risoles, pra Ana/);
    expect(res.body.catalogo.sabores).toEqual(['Coxinha', 'Kibe', 'Queijo', 'Risoles']);

    expect(await contarEntregas()).toBe(0);
    expect((await quantidades()).every(([, q]) => q === 100)).toBe(true);
  });

  test('prévia usa o nome já cadastrado quando a Alexa entende errado', async () => {
    await inserirCliente('Simone Souza');
    const res = await previa({ quantidade: 30, tipo: 'coxinhas', cliente: 'simoni', data: '2050-01-01', horario: '16:00' });

    expect(res.statusCode).toBe(200);
    expect(res.body.cliente).toEqual({ status: 'existente', nome: 'Simone Souza' });
    expect(res.body.pedido.descricao).toBe('30x Coxinha - Simone Souza');
  });

  test('prévia pergunta quando há dois clientes parecidos', async () => {
    await inserirCliente('Simone Souza');
    await inserirCliente('Simone Lima');
    const res = await previa({ quantidade: 100, tipo: 'sortidos', cliente: 'simone', data: '2050-01-01', horario: '16:00' });

    expect(res.statusCode).toBe(422);
    expect(res.body.campo).toBe('cliente');
    expect(res.body.sugestoes.sort()).toEqual(['Simone Lima', 'Simone Souza']);
  });

  test('prévia recusa sortidos sem estoque suficiente', async () => {
    await db.execute("UPDATE estoque SET quantidade = 10 WHERE nome = 'Risoles'");
    const res = await previa({ quantidade: 100, tipo: 'sortidos', cliente: 'Ana', data: '2050-01-01', horario: '16:00' });

    expect(res.statusCode).toBe(422);
    expect(res.body.campo).toBe('quantidade');
    expect(res.body.fala).toBe(
      'Não tem estoque pra 100 sortidos. Precisa de 25 de cada sabor, e só tem 10 de risoles. Quer mudar a quantidade?',
    );
  });

  test('prévia com os nomes reais do estoque: parte do nome e sabor ambíguo', async () => {
    await db.execute("UPDATE estoque SET nome = 'Presunto e Queijo' WHERE nome = 'Queijo'");
    await db.execute("UPDATE estoque SET nome = 'Rissoles de Queijo' WHERE nome = 'Risoles'");
    const base = { quantidade: 40, cliente: 'Ana', data: '2050-01-01', horario: '16:00' };

    const risoles = await previa({ ...base, tipo: 'risoles' });
    expect(risoles.statusCode).toBe(200);
    expect(risoles.body.pedido.descricao).toBe('40x Rissoles de Queijo - Ana');

    const queijo = await previa({ ...base, tipo: 'queijo' });
    expect(queijo.statusCode).toBe(422);
    expect(queijo.body.campo).toBe('tipo');
    expect(queijo.body.fala).toBe('Qual dos dois: presunto e queijo, ou rissoles de queijo?');
    expect(queijo.body.sugestoes).toEqual(['Presunto e Queijo', 'Rissoles de Queijo']);
  });

  test('prévia aponta o campo certo para corrigir', async () => {
    const base = { quantidade: 20, tipo: 'coxinha', cliente: 'Ana', data: '2050-01-01', horario: '16:00' };

    expect((await previa({ ...base, tipo: 'pastel' })).body.campo).toBe('tipo');
    expect((await previa({ ...base, quantidade: 0 })).body.campo).toBe('quantidade');
    expect((await previa({ ...base, quantidade: 500 })).body.campo).toBe('quantidade');
    expect((await previa({ ...base, cliente: '' })).body.campo).toBe('cliente');
    expect((await previa({ ...base, horario: 'AF' })).body.campo).toBe('horario');
    expect((await previa({ ...base, data: '2050-W01' })).body.campo).toBe('data');
    expect((await previa({ ...base, data: '2020-01-01' })).body.campo).toBe('data');
  });

  test('prévia sem data usa hoje e, se a hora de hoje já passou, pergunta o dia', async () => {
    const res = await previa({ quantidade: 20, tipo: 'coxinha', cliente: 'Ana', horario: '00:00' });
    expect(res.statusCode).toBe(422);
    expect(res.body.campo).toBe('data');
    expect(res.body.fala).toBe('Hoje à meia-noite já passou. Pra que dia é a entrega?');
  });

  test('prévia com hoje dito e horário que já passou pergunta a hora', async () => {
    const hoje = new Intl.DateTimeFormat('en-CA', { timeZone: 'America/Sao_Paulo' }).format(new Date());
    const res = await previa({ quantidade: 20, tipo: 'coxinha', cliente: 'Ana', data: hoje, horario: '00:00' });
    expect(res.statusCode).toBe(422);
    expect(res.body.campo).toBe('horario');
  });

  test('pedido confirmado é gravado e debita o estoque', async () => {
    const { body } = await previa({ quantidade: 100, tipo: 'sortidos', cliente: 'Ana', data: '2050-01-01', horario: '16:00' });

    const res = await api.post('/api/alexa/pedidos', { pedido: body.pedido }, auth);

    expect(res.statusCode).toBe(201);
    expect(res.body.success).toBe(true);
    expect(res.body.entrega.cliente).toBe('Ana');
    expect(res.body.fala).toBe('Anotado! 100 salgados pra Ana, dia 1 de janeiro às 16 horas.');
    expect(await contarEntregas()).toBe(1);
    expect((await quantidades()).every(([, q]) => q === 75)).toBe(true);
  });

  test('pedido que ficou sem estoque depois da prévia não é gravado', async () => {
    const { body } = await previa({ quantidade: 100, tipo: 'sortidos', cliente: 'Ana', data: '2050-01-01', horario: '16:00' });
    await db.execute("UPDATE estoque SET quantidade = 5 WHERE nome = 'Kibe'");

    const res = await api.post('/api/alexa/pedidos', { pedido: body.pedido }, auth);

    expect(res.statusCode).toBe(400);
    expect(res.body.fala).toContain('Estoque insuficiente para: Kibe');
    expect(await contarEntregas()).toBe(0);
  });
});
