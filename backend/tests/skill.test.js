process.env.NODE_ENV = 'test';

const { initDatabase, db, estoque } = require('../database');
const app = require('../src/app');
const { limparCacheCertificados } = require('../src/skill/verificacao');
const a = require('./helpers/alexa');

const fetchOriginal = global.fetch;

async function enviar(env, opcoes) {
  const { corpo, headers } = a.requisicaoAssinada(env, opcoes);
  const res = await app.request('/alexa', { method: 'POST', headers, body: corpo });
  return { status: res.status, body: await res.json() };
}

const fala = (res) => res.body.response.outputSpeech.ssml.replace(/<\/?speak>/g, '');
const diretivas = (res) => res.body.response.directives || [];

async function contarEntregas() {
  const r = await db.execute('SELECT COUNT(*) AS n FROM entregas');
  return Number(r.rows[0].n);
}

const PEDIDO = { quantidade: 100, tipo: 'sortidos', cliente: 'ana', data: '2050-01-01', horario: '16:00' };

describe('Skill da Alexa no Worker (POST /alexa)', () => {
  beforeAll(async () => {
    await initDatabase();
  });

  beforeEach(async () => {
    process.env.ALEXA_SKILL_ID = a.SKILL_ID;
    delete process.env.ALEXA_DYNAMIC_ENTITIES;
    limparCacheCertificados();
    // O certificado "da Amazon" vem do fixture de teste
    global.fetch = jest.fn(async (url) => {
      if (String(url) !== a.URL_CERTIFICADO) throw new Error(`fetch inesperado: ${url}`);
      return { ok: true, status: 200, text: async () => a.CADEIA_VALIDA };
    });

    await db.execute('DELETE FROM itens_pedido');
    await db.execute('DELETE FROM entregas');
    await db.execute('DELETE FROM estoque');
    for (const nome of ['Coxinha', 'Kibe', 'Presunto e Queijo', 'Rissoles de Queijo']) {
      await estoque.adicionar({ nome, quantidade: 100, preco_unitario: 1 });
    }
  });

  afterAll(() => {
    global.fetch = fetchOriginal;
    delete process.env.ALEXA_SKILL_ID;
  });

  test('sem ALEXA_SKILL_ID configurado, o endpoint fica desligado', async () => {
    delete process.env.ALEXA_SKILL_ID;
    const res = await enviar(a.envelope({ type: 'LaunchRequest' }));
    expect(res.status).toBe(503);
  });

  test('requisição sem assinatura válida é recusada com 400, sem tocar no banco', async () => {
    const env = a.envelope(a.novoPedido(PEDIDO, { confirmationStatus: 'CONFIRMED' }), {
      atributos: { pedido: { data: '2050-01-01', horario: '16:00', descricao: 'x', itens: [] } },
    });
    const res = await enviar(env, { assinatura: 'YXNzaW5hdHVyYS1mYWxzYQ==' });
    expect(res.status).toBe(400);
    expect(res.body.error).toBe('Requisição não verificada');
    expect(await contarEntregas()).toBe(0);
  });

  test('requisição de outra skill é recusada', async () => {
    const res = await enviar(a.envelope({ type: 'LaunchRequest' }, { skillId: 'amzn1.ask.skill.outra' }));
    expect(res.status).toBe(400);
  });

  test('abrir a skill responde e manda os sabores e clientes para a Alexa', async () => {
    const res = await enviar(a.envelope({ type: 'LaunchRequest' }));
    expect(res.status).toBe(200);
    expect(fala(res)).toMatch(/^Simone Salgados\. Pode falar o pedido/);
    expect(res.body.response.shouldEndSession).toBe(false);

    const [entidades] = diretivas(res);
    expect(entidades.type).toBe('Dialog.UpdateDynamicEntities');
    expect(entidades.types[0].values.map((v) => v.name.value))
      .toEqual(['Coxinha', 'Kibe', 'Presunto e Queijo', 'Rissoles de Queijo']);
  });

  test('ALEXA_DYNAMIC_ENTITIES=false não manda a lista', async () => {
    process.env.ALEXA_DYNAMIC_ENTITIES = 'false';
    const res = await enviar(a.envelope({ type: 'LaunchRequest' }));
    expect(diretivas(res)).toEqual([]);
  });

  test('faltando dado, a Alexa pergunta (Dialog.Delegate)', async () => {
    const res = await enviar(a.envelope(a.novoPedido({ quantidade: 100, tipo: 'sortidos' })));
    expect(diretivas(res)[0].type).toBe('Dialog.Delegate');
  });

  test('pedido completo: lê o resumo e pede confirmação, sem gravar', async () => {
    const res = await enviar(a.envelope(a.novoPedido(PEDIDO)));
    expect(fala(res)).toMatch(/^Confirmando: 100 sortidos, 25 de cada: coxinha, kibe, presunto e queijo e rissoles de queijo, pra Ana/);
    expect(diretivas(res)[0].type).toBe('Dialog.ConfirmIntent');
    expect(res.body.sessionAttributes.pedido.descricao)
      .toBe('25x Coxinha, 25x Kibe, 25x Presunto e Queijo, 25x Rissoles de Queijo - Ana');
    expect(await contarEntregas()).toBe(0);
  });

  test('dado errado: pergunta só aquele (Dialog.ElicitSlot)', async () => {
    const res = await enviar(a.envelope(a.novoPedido({ ...PEDIDO, tipo: 'queijo', quantidade: 40 })));
    expect(fala(res)).toBe('Qual dos dois: presunto e queijo, ou rissoles de queijo?');
    const elicit = diretivas(res).find((d) => d.type === 'Dialog.ElicitSlot');
    expect(elicit.slotToElicit).toBe('tipo');
    expect(elicit.updatedIntent.slots.tipo.value).toBeUndefined();
  });

  test('"sim" grava o pedido que a prévia montou e desconta o estoque', async () => {
    const previa = await enviar(a.envelope(a.novoPedido(PEDIDO)));
    const res = await enviar(a.envelope(a.novoPedido(PEDIDO, { confirmationStatus: 'CONFIRMED' }), {
      atributos: previa.body.sessionAttributes,
    }));

    expect(fala(res)).toBe('Anotado! 100 salgados pra Ana, dia 1 de janeiro às 16 horas.');
    expect(res.body.response.shouldEndSession).toBe(true);
    expect(await contarEntregas()).toBe(1);
    expect((await estoque.listar()).every((i) => i.quantidade === 75)).toBe(true);
  });

  test('"sim" com o estoque acabado depois da prévia não grava e avisa', async () => {
    const previa = await enviar(a.envelope(a.novoPedido(PEDIDO)));
    await db.execute("UPDATE estoque SET quantidade = 5 WHERE nome = 'Kibe'");
    const res = await enviar(a.envelope(a.novoPedido(PEDIDO, { confirmationStatus: 'CONFIRMED' }), {
      atributos: previa.body.sessionAttributes,
    }));

    expect(fala(res)).toContain('Não consegui anotar. Estoque insuficiente para: Kibe');
    expect(await contarEntregas()).toBe(0);
  });

  test('"não" descarta e deixa falar de novo', async () => {
    const res = await enviar(a.envelope(a.novoPedido(PEDIDO, { confirmationStatus: 'DENIED' }), {
      atributos: { pedido: { qualquer: true } },
    }));
    expect(fala(res)).toMatch(/^Tudo bem, não anotei/);
    expect(res.body.sessionAttributes.pedido).toBeUndefined();
    expect(res.body.response.shouldEndSession).toBe(false);
    expect(await contarEntregas()).toBe(0);
  });

  test('ajuda, parar e fallback respondem', async () => {
    expect(fala(await enviar(a.envelope(a.intent('AMAZON.HelpIntent'))))).toMatch(/^Eu anoto pedidos no app/);
    const parar = await enviar(a.envelope(a.intent('AMAZON.StopIntent')));
    expect(fala(parar)).toBe('Tudo bem, até mais.');
    expect(parar.body.response.shouldEndSession).toBe(true);
    expect(fala(await enviar(a.envelope(a.intent('AMAZON.FallbackIntent'))))).toMatch(/^Não entendi/);
  });
});
