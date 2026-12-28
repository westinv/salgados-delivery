const voz = require('../services/pedidoVoz');

function item(id, nome, quantidade) {
  return { id, nome, quantidade, preco_unitario: 1 };
}

const ESTOQUE = [
  item(1, 'Coxinha', 500),
  item(2, 'Kibe', 500),
  item(3, 'Queijo', 500),
  item(4, 'Risoles', 500),
];

describe('dividirSortidos', () => {
  // Mesmos valores de PRESETS_CONFIG em frontend/src/hooks/usePresets.ts
  test.each([
    [50, [13, 13, 12, 12]],
    [100, [25, 25, 25, 25]],
    [150, [38, 38, 37, 37]],
    [200, [50, 50, 50, 50]],
  ])('%i sortidos dá o mesmo que o botão do app', (total, esperado) => {
    const r = voz.dividirSortidos(total, ESTOQUE);
    expect(r.ok).toBe(true);
    expect(r.itens.map((i) => i.quantidade)).toEqual(esperado);
  });

  test('aceita totais fora dos botões do app', () => {
    expect(voz.dividirSortidos(80, ESTOQUE).itens.map((i) => i.quantidade)).toEqual([20, 20, 20, 20]);
    expect(voz.dividirSortidos(70, ESTOQUE).itens.map((i) => i.quantidade)).toEqual([18, 18, 17, 17]);
  });

  test('usa os 4 primeiros sabores com saldo, na ordem do estoque', () => {
    const estoque = [item(1, 'A', 10), item(2, 'B', 100), item(3, 'C', 100), item(4, 'D', 100), item(5, 'E', 100)];
    const r = voz.dividirSortidos(100, estoque);
    expect(r.ok).toBe(true);
    expect(r.itens.map((i) => i.estoque_id)).toEqual([2, 3, 4, 5]);
    expect(r.uniforme).toBe(true);
  });

  test('recusa quando faltam sabores com estoque suficiente', () => {
    const estoque = [item(1, 'Coxinha', 100), item(2, 'Kibe', 100), item(3, 'Queijo', 100), item(4, 'Risoles', 10)];
    const r = voz.dividirSortidos(100, estoque);
    expect(r.ok).toBe(false);
    expect(r.motivo).toBe('estoque');
    expect(r.qtdMinima).toBe(25);
    expect(r.itensInsuficientes).toEqual([{ nome: 'Risoles', quantidade: 10 }]);
  });

  test('recusa total menor que 4', () => {
    expect(voz.dividirSortidos(3, ESTOQUE)).toMatchObject({ ok: false, motivo: 'total_pequeno' });
  });
});

describe('ehSortidos / resolverSabor', () => {
  test('reconhece as formas de "sortidos"', () => {
    expect(voz.ehSortidos('Sortidos')).toBe(true);
    expect(voz.ehSortidos('sortido')).toBe(true);
    expect(voz.ehSortidos('misturados')).toBe(true);
    expect(voz.ehSortidos('coxinha')).toBe(false);
  });

  test('acha o sabor tolerando plural, acento e grafia', () => {
    expect(voz.resolverSabor('coxinhas', ESTOQUE).nome).toBe('Coxinha');
    expect(voz.resolverSabor('quibe', ESTOQUE).nome).toBe('Kibe');
    expect(voz.resolverSabor('rissoles', ESTOQUE).nome).toBe('Risoles');
    expect(voz.resolverSabor('bolinha de queijo', ESTOQUE).nome).toBe('Queijo');
    expect(voz.resolverSabor('risoles', [item(9, 'Rissole', 10)]).nome).toBe('Rissole');
  });

  test('devolve null para sabor que não existe', () => {
    expect(voz.resolverSabor('pastel', ESTOQUE)).toBeNull();
  });

  // Nomes do estoque de produção em dez/2026
  const ESTOQUE_REAL = [
    item(1, 'Coxinha', 500),
    item(2, 'Kibe', 500),
    item(3, 'Presunto e Queijo', 500),
    item(4, 'Rissoles de Queijo', 500),
  ];

  test('acha o sabor por parte do nome quando só um item combina', () => {
    expect(voz.resolverSabor('risoles', ESTOQUE_REAL).nome).toBe('Rissoles de Queijo');
    expect(voz.resolverSabor('rissole', ESTOQUE_REAL).nome).toBe('Rissoles de Queijo');
    expect(voz.resolverSabor('presunto', ESTOQUE_REAL).nome).toBe('Presunto e Queijo');
    expect(voz.resolverSabor('queijo e presunto', ESTOQUE_REAL).nome).toBe('Presunto e Queijo');
    expect(voz.resolverSabor('rissoles de queijo', ESTOQUE_REAL).nome).toBe('Rissoles de Queijo');
  });

  test('parte do nome que serve para dois sabores não escolhe sozinho', () => {
    expect(voz.resolverSabor('queijo', ESTOQUE_REAL)).toBeNull();
    expect(voz.saboresQueContem('queijo', ESTOQUE_REAL).map((i) => i.nome))
      .toEqual(['Presunto e Queijo', 'Rissoles de Queijo']);
    expect(voz.saboresQueContem('de', ESTOQUE_REAL)).toEqual([]);
  });
});

describe('resolverCliente', () => {
  test('igualdade ignorando acento e maiúsculas', () => {
    expect(voz.resolverCliente('joao', ['João'])).toEqual({ status: 'existente', nome: 'João' });
  });

  test('corrige nome mal reconhecido', () => {
    expect(voz.resolverCliente('simoni', ['Simone', 'Ana'])).toEqual({ status: 'existente', nome: 'Simone' });
  });

  test('primeiro nome encontra o nome completo cadastrado', () => {
    expect(voz.resolverCliente('simone', ['Simone Souza', 'Ana'])).toEqual({
      status: 'existente',
      nome: 'Simone Souza',
    });
  });

  test('pergunta quando há mais de um parecido', () => {
    expect(voz.resolverCliente('simone', ['Simone Souza', 'Simone Lima'])).toEqual({
      status: 'ambiguo',
      sugestoes: ['Simone Souza', 'Simone Lima'],
    });
  });

  test('nome completo diferente vira cliente novo', () => {
    expect(voz.resolverCliente('simone lima', ['Simone Souza'])).toEqual({
      status: 'novo',
      nome: 'Simone Lima',
    });
    expect(voz.resolverCliente('maria de souza', [])).toEqual({ status: 'novo', nome: 'Maria de Souza' });
  });

  test('vazio', () => {
    expect(voz.resolverCliente('  ', ['Ana']).status).toBe('vazio');
  });
});

describe('data e horário', () => {
  test('normalizarHorario', () => {
    expect(voz.normalizarHorario('16:00')).toBe('16:00');
    expect(voz.normalizarHorario('04:00')).toBe('16:00'); // "às 4" = 16h
    expect(voz.normalizarHorario('4:30')).toBe('16:30');
    expect(voz.normalizarHorario('08:00')).toBe('08:00');
    expect(voz.normalizarHorario('12:00')).toBe('12:00');
    expect(voz.normalizarHorario('AF')).toBeNull();
    expect(voz.normalizarHorario(undefined)).toBeNull();
    expect(voz.normalizarHorario('25:00')).toBeNull();
  });

  test('normalizarData', () => {
    expect(voz.normalizarData(undefined, '2026-12-16')).toBe('2026-12-16');
    expect(voz.normalizarData('2026-12-20', '2026-12-16')).toBe('2026-12-20');
    expect(voz.normalizarData('2026-W51', '2026-12-16')).toBeNull();
    expect(voz.normalizarData('2026-12', '2026-12-16')).toBeNull();
    expect(voz.normalizarData('2026-02-30', '2026-12-16')).toBeNull();
  });

  test('hojeBRT usa o fuso de Brasília', () => {
    // 02h UTC do dia 16 = 23h do dia 15 em Brasília
    expect(voz.hojeBRT(new Date('2026-12-16T02:00:00Z'))).toBe('2026-12-15');
  });

  test('horarioNoFuturo exige 5 minutos de folga', () => {
    const agora = new Date('2026-12-16T15:00:00-03:00');
    expect(voz.horarioNoFuturo('2026-12-16', '15:04', agora)).toBe(false);
    expect(voz.horarioNoFuturo('2026-12-16', '15:06', agora)).toBe(true);
  });

  test('descreverQuando', () => {
    expect(voz.descreverQuando('2026-12-16', '16:00', '2026-12-16')).toBe('hoje às 16 horas');
    expect(voz.descreverQuando('2026-12-17', '12:00', '2026-12-16')).toBe('amanhã ao meio-dia');
    expect(voz.descreverQuando('2026-12-20', '16:30', '2026-12-16')).toBe('dia 20 de dezembro às 16 e 30');
    expect(voz.descreverQuando('2026-12-31', '23:59', '2026-12-30')).toBe('amanhã às 23 e 59');
  });
});

describe('textos', () => {
  test('montarDescricao segue o formato do app', () => {
    const itens = [
      { nome: 'Coxinha', quantidade: 25 },
      { nome: 'Kibe', quantidade: 25 },
    ];
    expect(voz.montarDescricao(itens, 'Ana')).toBe('25x Coxinha, 25x Kibe - Ana');
    expect(voz.montarDescricao([], 'Ana')).toBe('Ana');
  });

  test('falaResumo de sortidos iguais', () => {
    const { itens, uniforme } = voz.dividirSortidos(100, ESTOQUE);
    expect(
      voz.falaResumo({
        total: 100, sortidos: true, uniforme, itens, cliente: 'Simone',
        clienteNovo: false, data: '2026-12-16', horario: '16:00', hoje: '2026-12-16',
      }),
    ).toBe('100 sortidos, 25 de cada: coxinha, kibe, queijo e risoles, pra Simone, hoje às 16 horas');
  });

  test('falaResumo de sortidos desiguais, sabor único e cliente novo', () => {
    const { itens, uniforme } = voz.dividirSortidos(50, ESTOQUE);
    expect(
      voz.falaResumo({
        total: 50, sortidos: true, uniforme, itens, cliente: 'Ana',
        clienteNovo: false, data: '2026-12-17', horario: '15:00', hoje: '2026-12-16',
      }),
    ).toBe('50 sortidos: 13 de coxinha, 13 de kibe, 12 de queijo e 12 de risoles, pra Ana, amanhã às 15 horas');

    expect(
      voz.falaResumo({
        total: 30, sortidos: false, uniforme: true, itens: [{ nome: 'Coxinha', quantidade: 30 }],
        cliente: 'Ana', clienteNovo: true, data: '2026-12-16', horario: '19:00', hoje: '2026-12-16',
      }),
    ).toBe('30 de coxinha, pra Ana, primeiro pedido com esse nome, hoje às 19 horas');
  });
});
