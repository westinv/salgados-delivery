process.env.NODE_ENV = 'test';
// Banco próprio: o jest roda os arquivos de teste em paralelo e o
// entregas.test.js limpa as tabelas do test.db.
process.env.TURSO_DATABASE_URL = 'file:scheduler-test.db';

const { initDatabase, db, tokens, sessoes } = require('../database');
const { processarAvisos } = require('../src/scheduler');
const app = require('../src/app');

// Data e horário (YYYY-MM-DD, HH:MM) em Brasília daqui a `minutos`.
function emBrasilia(minutos) {
  const iso = new Date(Date.now() + minutos * 60000 - 3 * 3600000).toISOString();
  return { data: iso.slice(0, 10), horario: iso.slice(11, 16) };
}

async function inserir(tabela, { minutos, antecedencia = 30, status, notificado = 0, descricao = 'teste' }) {
  const { data, horario } = emBrasilia(minutos);
  const result = await db.execute({
    sql: `INSERT INTO ${tabela} (data, horario, descricao, antecedencia_minutos, status, notificado)
          VALUES (?, ?, ?, ?, ?, ?)`,
    args: [data, horario, descricao, antecedencia, status, notificado],
  });
  return Number(result.lastInsertRowid);
}

async function buscar(tabela, id) {
  const result = await db.execute({ sql: `SELECT * FROM ${tabela} WHERE id = ?`, args: [id] });
  return result.rows[0];
}

function textosEnviados() {
  return global.fetch.mock.calls.map(([, init]) => JSON.parse(init.body).text);
}

describe('Scheduler (cron do Worker)', () => {
  beforeAll(async () => {
    await initDatabase();
  });

  beforeEach(async () => {
    await db.execute('DELETE FROM entregas');
    await db.execute('DELETE FROM lembretes');
    await tokens.salvar('tok123:echo-cozinha,echo-sala', null, 999999999);
    global.fetch = jest.fn(async () => new Response('{}', { status: 200 }));
  });

  const rodar = () => processarAvisos({ intervaloEntreAnunciosMs: 0 });

  test('envia o aviso vencido uma única vez, para todos os aparelhos', async () => {
    const id = await inserir('entregas', { minutos: 29, status: 'agendada', descricao: 'Festa Ana' });

    expect(await rodar()).toEqual({ enviados: 1 });
    expect(global.fetch).toHaveBeenCalledTimes(2); // 2 aparelhos
    const corpo = JSON.parse(global.fetch.mock.calls[0][1].body);
    expect(corpo).toMatchObject({ token: 'tok123', device: 'echo-cozinha' });
    expect(corpo.text).toContain('Em 30 minutos você tem uma entrega: Festa Ana');
    expect((await buscar('entregas', id)).notificado).toBe(1);

    // Próximo minuto: não repete
    global.fetch.mockClear();
    expect(await rodar()).toEqual({ enviados: 0 });
    expect(global.fetch).not.toHaveBeenCalled();
  });

  test('não envia antes da hora do aviso', async () => {
    const id = await inserir('entregas', { minutos: 45, status: 'agendada' });

    await rodar();
    expect(global.fetch).not.toHaveBeenCalled();
    expect((await buscar('entregas', id)).notificado).toBe(0);
  });

  test('aviso atrasado usa os minutos que realmente faltam', async () => {
    await inserir('lembretes', { minutos: 12, status: 'agendado', descricao: 'Ligar fornecedor' });

    await rodar();
    expect(textosEnviados()[0]).toContain('Lembrete! Em 12 minutos: Ligar fornecedor');
  });

  test('entrega que já passou só é marcada, sem aviso', async () => {
    const id = await inserir('entregas', { minutos: -10, status: 'agendada' });

    await rodar();
    expect(global.fetch).not.toHaveBeenCalled();
    const entrega = await buscar('entregas', id);
    expect(entrega.notificado).toBe(1);
    expect(entrega.status).toBe('agendada');
  });

  test('entrega concluída não recebe aviso', async () => {
    await inserir('entregas', { minutos: 20, status: 'concluida' });

    await rodar();
    expect(global.fetch).not.toHaveBeenCalled();
  });

  test('sem Voice Monkey configurado o aviso fica pendente', async () => {
    await tokens.limpar();
    const id = await inserir('entregas', { minutos: 20, status: 'agendada' });

    expect(await rodar()).toEqual({ enviados: 0 });
    expect(global.fetch).not.toHaveBeenCalled();
    expect((await buscar('entregas', id)).notificado).toBe(0);
  });

  test('2h depois do horário: entrega vira "atencao" e lembrete é concluído', async () => {
    const entregaId = await inserir('entregas', { minutos: -121, status: 'agendada', notificado: 1 });
    const lembreteId = await inserir('lembretes', { minutos: -121, status: 'agendado', notificado: 1 });
    const recenteId = await inserir('entregas', { minutos: -60, status: 'agendada', notificado: 1 });

    await rodar();
    expect((await buscar('entregas', entregaId)).status).toBe('atencao');
    expect((await buscar('lembretes', lembreteId)).status).toBe('concluido');
    expect((await buscar('entregas', recenteId)).status).toBe('agendada');
  });

  test('rotas mantêm "notificado" coerente ao criar e editar', async () => {
    const { token } = await sessoes.criar();
    const chamar = async (method, path, body) => {
      const res = await app.request(path, {
        method,
        headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${token}` },
        body: JSON.stringify(body),
      });
      return res.json();
    };

    // Criada 20 min antes com aviso de 30: o aviso já passou, igual ao Express não avisa
    const { entrega } = await chamar('POST', '/api/entregas', {
      ...emBrasilia(20), descricao: 'Em cima da hora', antecedencia_minutos: 30,
    });
    expect((await buscar('entregas', entrega.id)).notificado).toBe(1);

    // Remarcada para mais tarde: volta a ter aviso
    await chamar('PUT', `/api/entregas/${entrega.id}`, {
      ...emBrasilia(120), descricao: 'Em cima da hora', antecedencia_minutos: 30,
    });
    expect((await buscar('entregas', entrega.id)).notificado).toBe(0);
  });
});
