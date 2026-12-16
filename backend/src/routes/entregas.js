// routes/entregas.js - CRUD de entregas (versão Hono / Cloudflare Workers)
//
// Os avisos da Alexa não são mais agendados aqui: o cron do scheduler lê o
// banco a cada minuto. As rotas só mantêm a coluna "notificado" coerente.
const { Hono } = require("hono");
const { entregas, tokens, itensPedido } = require("../../database");
const { enviarAnuncio } = require("../services/alexa");
const {
  estoquePorIds,
  entregasComItensPorData,
  stmtAdicionarItem,
  stmtDebitarEstoque,
  stmtCreditarEstoque,
  stmtDefinirNotificado,
  stmtMudarStatus,
  executarEmLote,
} = require("../consultas");
const { dataHoraBrasilia, momentoDoAviso } = require("../utils/data");
const { lerCorpo } = require("../utils/http");

const router = new Hono();

const CINCO_MINUTOS = 5 * 60 * 1000;

function itensValidos(itens) {
  if (!Array.isArray(itens)) return [];
  return itens.filter((item) => item.estoque_id && item.quantidade > 0);
}

// Igual ao Express: só existe aviso se o momento dele ainda não passou.
function avisoAindaVaiTocar(registro) {
  return momentoDoAviso(registro) > new Date();
}

// GET /api/entregas - Lista todas as entregas
router.get("/", async (c) => {
  try {
    return c.json(await entregas.listar());
  } catch (error) {
    console.error("Erro ao listar entregas:", error);
    return c.json({ error: "Erro ao listar entregas" }, 500);
  }
});

// GET /api/entregas/por-data/:data - Busca entregas de uma data específica
router.get("/por-data/:data", async (c) => {
  try {
    return c.json(await entregasComItensPorData(c.req.param("data")));
  } catch (error) {
    console.error("Erro ao buscar entregas por data:", error);
    return c.json({ error: "Erro ao buscar entregas" }, 500);
  }
});

// GET /api/entregas/:id - Busca entrega por ID com itens
router.get("/:id", async (c) => {
  try {
    const id = c.req.param("id");
    const entrega = await entregas.buscarPorId(id);
    if (!entrega) {
      return c.json({ error: "Entrega não encontrada" }, 404);
    }

    const itens = await itensPedido.listarPorEntrega(id);
    return c.json({ ...entrega, itens: itens || [] });
  } catch (error) {
    console.error("Erro ao buscar entrega:", error);
    return c.json({ error: "Erro ao buscar entrega" }, 500);
  }
});

/**
 * Cria uma entrega com seus itens e debita o estoque.
 * Usada pelo POST /api/entregas e pelos pedidos por voz (/api/alexa/pedidos).
 * @returns {Promise<{status: number, body: object}>}
 */
async function criarEntrega(payload) {
  const { data, horario, descricao, cliente, embalagem, antecedencia_minutos, itens } =
    payload || {};

  if (!data || !horario || !descricao) {
    return { status: 400, body: { error: "Campos obrigatórios: data, horario, descricao" } };
  }

  // Permite agendar se faltar pelo menos 5 minutos
  if (dataHoraBrasilia(data, horario).getTime() <= Date.now() + CINCO_MINUTOS) {
    return {
      status: 400,
      body: { error: "A entrega deve ser agendada com pelo menos 5 minutos de antecedência" },
    };
  }

  // --- VALIDAÇÃO DE ESTOQUE ---
  const itensPedidos = itensValidos(itens);
  const estoqueAtual = await estoquePorIds(itensPedidos.map((i) => i.estoque_id));
  for (const item of itensPedidos) {
    const itemEstoque = estoqueAtual.get(Number(item.estoque_id));
    if (!itemEstoque) {
      return { status: 400, body: { error: `Item de estoque ID ${item.estoque_id} não encontrado` } };
    }
    if (itemEstoque.quantidade < item.quantidade) {
      return {
        status: 400,
        body: { error: `Estoque insuficiente para: ${itemEstoque.nome}. Disponível: ${itemEstoque.quantidade}` },
      };
    }
  }

  const novaEntrega = await entregas.criar({
    data,
    horario,
    descricao,
    cliente: cliente || "",
    embalagem: embalagem || "",
    antecedencia_minutos: antecedencia_minutos || 30,
  });

  // Itens do pedido, débito do estoque e flag do aviso em uma única ida ao banco
  await executarEmLote([
    ...itensPedidos.flatMap((item) => [
      stmtAdicionarItem(novaEntrega.id, item.estoque_id, item.quantidade),
      stmtDebitarEstoque(item.estoque_id, item.quantidade),
    ]),
    stmtDefinirNotificado("entregas", novaEntrega.id, !avisoAindaVaiTocar(novaEntrega)),
  ]);

  const tokenData = await tokens.obter();
  const voiceMonkeyConfigurado = !!tokenData?.access_token;

  return {
    status: 201,
    body: {
      success: true,
      entrega: novaEntrega,
      alexa: {
        success: voiceMonkeyConfigurado,
        configured: voiceMonkeyConfigurado,
        message: voiceMonkeyConfigurado
          ? "Notificação agendada!"
          : "Configure o Voice Monkey para receber avisos na Alexa",
      },
    },
  };
}

// POST /api/entregas - Cria nova entrega
router.post("/", async (c) => {
  try {
    const { status, body } = await criarEntrega(await lerCorpo(c));
    return c.json(body, status);
  } catch (error) {
    console.error("Erro ao criar entrega:", error);
    return c.json({ error: "Erro ao criar entrega" }, 500);
  }
});

// DELETE /api/entregas/:id - Remove entrega
router.delete("/:id", async (c) => {
  try {
    const id = c.req.param("id");

    const entrega = await entregas.buscarPorId(id);
    if (!entrega) {
      return c.json({ error: "Entrega não encontrada" }, 404);
    }

    // Entrega concluída já saiu de verdade: o estoque não volta
    const itens = entrega.status !== "concluida"
      ? await itensPedido.listarPorEntrega(id)
      : [];

    await executarEmLote([
      ...itensValidos(itens).map((item) =>
        stmtCreditarEstoque(item.estoque_id, item.quantidade),
      ),
      { sql: "DELETE FROM entregas WHERE id = ?", args: [id] },
    ]);

    return c.json({ success: true, message: "Entrega removida" });
  } catch (error) {
    console.error("Erro ao remover entrega:", error);
    return c.json({ error: "Erro ao remover entrega" }, 500);
  }
});

// POST /api/entregas/:id/concluir - Marca entrega como concluída
router.post("/:id/concluir", async (c) => {
  try {
    const id = c.req.param("id");

    const entrega = await entregas.buscarPorId(id);
    if (!entrega) {
      return c.json({ error: "Entrega não encontrada" }, 404);
    }

    await entregas.concluir(id);
    return c.json({ success: true, message: "Entrega marcada como concluída" });
  } catch (error) {
    console.error("Erro ao concluir entrega:", error);
    return c.json({ error: "Erro ao concluir entrega" }, 500);
  }
});

// POST /api/entregas/:id/reverter - Reverte entrega concluída para agendada
router.post("/:id/reverter", async (c) => {
  try {
    const id = c.req.param("id");

    const entrega = await entregas.buscarPorId(id);
    if (!entrega) {
      return c.json({ error: "Entrega não encontrada" }, 404);
    }

    if (entrega.status === "agendada") {
      return c.json({ error: "Entrega já está agendada" }, 400);
    }

    // Volta a avisar se o momento do aviso ainda não passou
    await executarEmLote([
      stmtMudarStatus("entregas", id, "agendada"),
      stmtDefinirNotificado("entregas", id, !avisoAindaVaiTocar(entrega)),
    ]);

    return c.json({ success: true, message: "Entrega revertida para agendada" });
  } catch (error) {
    console.error("Erro ao reverter entrega:", error);
    return c.json({ error: "Erro ao reverter entrega" }, 500);
  }
});

// PUT /api/entregas/:id - Atualiza entrega existente
router.put("/:id", async (c) => {
  try {
    const id = c.req.param("id");
    const { data, horario, descricao, cliente, embalagem, antecedencia_minutos, itens } =
      await lerCorpo(c);

    const entregaExistente = await entregas.buscarPorId(id);
    if (!entregaExistente) {
      return c.json({ error: "Entrega não encontrada" }, 404);
    }

    if (!data || !horario || !descricao) {
      return c.json({ error: "Campos obrigatórios: data, horario, descricao" }, 400);
    }

    // Se a entrega ainda está agendada, valida data/hora futura
    if (
      entregaExistente.status === "agendada" &&
      dataHoraBrasilia(data, horario).getTime() <= Date.now() + CINCO_MINUTOS
    ) {
      return c.json(
        { error: "A entrega deve ser agendada com pelo menos 5 minutos de antecedência" },
        400,
      );
    }

    const podeAjustarEstoque = entregaExistente.status !== "concluida";
    const itensAntigos = podeAjustarEstoque
      ? await itensPedido.listarPorEntrega(id)
      : [];
    const qtdAntigaPorEstoque = {};
    for (const itemAntigo of itensAntigos) {
      qtdAntigaPorEstoque[itemAntigo.estoque_id] = itemAntigo.quantidade;
    }

    const itensNovos = itensValidos(itens);
    if (podeAjustarEstoque && itensNovos.length > 0) {
      const estoqueAtual = await estoquePorIds(itensNovos.map((i) => i.estoque_id));
      for (const item of itensNovos) {
        const itemEstoque = estoqueAtual.get(Number(item.estoque_id));
        if (!itemEstoque) {
          return c.json({ error: `Item de estoque ID ${item.estoque_id} não encontrado` }, 400);
        }
        const estoqueDisponivel =
          itemEstoque.quantidade + (qtdAntigaPorEstoque[item.estoque_id] || 0);
        if (estoqueDisponivel < item.quantidade) {
          return c.json(
            { error: `Estoque insuficiente para: ${itemEstoque.nome}. Disponível: ${estoqueDisponivel}` },
            400,
          );
        }
      }
    }

    const novaAntecedencia = antecedencia_minutos || 30;
    const statements = [
      {
        sql: `UPDATE entregas
              SET data = ?, horario = ?, descricao = ?, cliente = ?, embalagem = ?, antecedencia_minutos = ?
              WHERE id = ?`,
        args: [
          data,
          horario,
          descricao,
          cliente !== undefined ? cliente || "" : entregaExistente.cliente || "",
          embalagem || entregaExistente.embalagem || "",
          novaAntecedencia,
          id,
        ],
      },
    ];

    // Data/hora podem ter mudado: o aviso vale de novo se ainda não passou
    if (entregaExistente.status === "agendada") {
      statements.push(
        stmtDefinirNotificado(
          "entregas",
          id,
          !avisoAindaVaiTocar({ data, horario, antecedencia_minutos: novaAntecedencia }),
        ),
      );
    }

    // Devolve o saldo antigo, troca os itens e debita o novo
    if (podeAjustarEstoque && Array.isArray(itens)) {
      statements.push(
        ...itensAntigos.map((item) => stmtCreditarEstoque(item.estoque_id, item.quantidade)),
        { sql: "DELETE FROM itens_pedido WHERE entrega_id = ?", args: [id] },
        ...itensNovos.flatMap((item) => [
          stmtAdicionarItem(id, item.estoque_id, item.quantidade),
          stmtDebitarEstoque(item.estoque_id, item.quantidade),
        ]),
      );
    }

    await executarEmLote(statements);

    const entregaAtualizada = await entregas.buscarPorId(id);
    return c.json({
      success: true,
      entrega: entregaAtualizada,
      message: "Entrega atualizada com sucesso",
    });
  } catch (error) {
    console.error("Erro ao atualizar entrega:", error);
    return c.json({ error: "Erro ao atualizar entrega" }, 500);
  }
});

// POST /api/entregas/testar-notificacao - Envia notificação de teste
router.post("/testar-notificacao", async (c) => {
  try {
    const resultado = await enviarAnuncio(
      "Teste do sistema Simone Salgados! Se você ouviu isso, a integração está funcionando perfeitamente.",
      1, // Teste só fala 1 vez
    );
    if (!resultado.sent) {
      return c.json(
        {
          success: false,
          error:
            resultado.error ||
            "Nenhum aparelho recebeu o anúncio. Verifique o token e o(s) aparelho(s).",
        },
        400,
      );
    }
    return c.json({
      success: true,
      message: `Anúncio de teste enviado para ${resultado.sent}/${resultado.total} aparelho(s)!`,
    });
  } catch (error) {
    return c.json({ success: false, error: error.message }, 400);
  }
});

module.exports = { router, criarEntrega };
