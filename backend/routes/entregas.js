// routes/entregas.js - CRUD de entregas + integração Voice Monkey (Alexa)
const express = require("express");
const { entregas, tokens, itensPedido, estoque } = require("../database");
const { enviarAnuncio } = require("../services/alexa");

const router = express.Router();

// Armazena os timeouts agendados (em memória)
const agendamentos = new Map();

// Função para agendar notificação
function agendarNotificacao(entrega) {
  // Interpreta a data/hora como horário de Brasília (UTC-3)
  const dataHoraEntrega = new Date(
    `${entrega.data}T${entrega.horario}:00-03:00`,
  );
  const dataHoraAviso = new Date(
    dataHoraEntrega.getTime() - entrega.antecedencia_minutos * 60 * 1000,
  );
  const agora = new Date();

  const tempoAteAviso = dataHoraAviso.getTime() - agora.getTime();

  if (tempoAteAviso <= 0) {
    console.log(
      `Aviso para entrega ${entrega.id} já passou, ignorando agendamento`,
    );
    return null;
  }

  console.log(
    `Agendando notificação para entrega ${entrega.id} em ${Math.round(tempoAteAviso / 60000)} minutos`,
  );

  // Evita o erro "TimeoutOverflowWarning: does not fit into a 32-bit signed integer" (máximo ~24.8 dias)
  const MAX_TIMEOUT = 2147483647;
  if (tempoAteAviso > MAX_TIMEOUT) {
    console.log(`Entrega ${entrega.id} está muito no futuro. Agendando verificação intermediária.`);
    const timeout = setTimeout(() => {
      agendamentos.delete(entrega.id);
      agendarNotificacao(entrega);
    }, MAX_TIMEOUT);
    agendamentos.set(entrega.id, timeout);
    return timeout;
  }

  const timeout = setTimeout(async () => {
    try {
      const texto = `Atenção! Em ${entrega.antecedencia_minutos} minutos você tem uma entrega: ${entrega.descricao}`;
      await enviarAnuncio(texto);
      await entregas.marcarNotificado(entrega.id);
      agendamentos.delete(entrega.id);
    } catch (error) {
      console.error(
        `Erro ao enviar notificação da entrega ${entrega.id}:`,
        error.message,
      );
    }
  }, tempoAteAviso);

  agendamentos.set(entrega.id, timeout);
  return timeout;
}

// Função para cancelar agendamento
function cancelarAgendamento(entregaId) {
  const timeout = agendamentos.get(entregaId);
  if (timeout) {
    clearTimeout(timeout);
    agendamentos.delete(entregaId);
    console.log(`Agendamento da entrega ${entregaId} cancelado`);
  }
}

// Ao iniciar, reagenda todas as entregas pendentes
async function reagendarEntregasPendentes() {
  try {
    const lista = await entregas.listar();
    const agora = new Date();

    for (const entrega of lista) {
      if (entrega.status === "agendada" && !entrega.notificado) {
        const dataHoraEntrega = new Date(
          `${entrega.data}T${entrega.horario}:00-03:00`,
        );
        const dataHoraAviso = new Date(
          dataHoraEntrega.getTime() - (entrega.antecedencia_minutos || 30) * 60 * 1000,
        );

        if (dataHoraAviso <= agora) {
          // Aviso já passou — marca como notificado para não disparar nunca mais
          await entregas.marcarNotificado(entrega.id);
          console.log(`Entrega ${entrega.id}: aviso já passou, marcando como notificado`);
        } else if (dataHoraEntrega > agora) {
          agendarNotificacao(entrega);
        }
      }
    }

    console.log(`${agendamentos.size} entregas reagendadas`);
  } catch (error) {
    console.error("Erro ao reagendar entregas pendentes (banco temporariamente indisponível):", error.message);
  }
}

// Verifica entregas para auto-concluir (2h após horário)
async function verificarAutoConclusao() {
  try {
    const lista = await entregas.buscarParaAutoConcluir();
    const agora = new Date();

    for (const entrega of lista) {
      const dataHoraEntrega = new Date(
        `${entrega.data}T${entrega.horario}:00-03:00`,
      );
      const duasHorasDepois = new Date(
        dataHoraEntrega.getTime() + 2 * 60 * 60 * 1000,
      );

      if (agora >= duasHorasDepois) {
        console.log(
          `Auto-marcando entrega ${entrega.id} como ATENÇÃO (passou 2h)`,
        );
        await entregas.marcarAtencao(entrega.id);
        cancelarAgendamento(entrega.id);
      }
    }
  } catch (error) {
    console.error("Erro ao verificar auto-conclusão de entregas (banco temporariamente indisponível):", error.message);
  }
}

// Função de inicialização (será chamada após o banco estar pronto)
async function inicializarAgendamentos() {
  await reagendarEntregasPendentes();
  await verificarAutoConclusao();
  // Executa verificação a cada 5 minutos
  setInterval(verificarAutoConclusao, 5 * 60 * 1000);
}

// GET /api/entregas - Lista todas as entregas
router.get("/", async (req, res) => {
  try {
    const lista = await entregas.listar();
    res.json(lista);
  } catch (error) {
    console.error("Erro ao listar entregas:", error);
    res.status(500).json({ error: "Erro ao listar entregas" });
  }
});

// GET /api/entregas/:id - Busca entrega por ID com itens
router.get("/:id", async (req, res) => {
  try {
    const entrega = await entregas.buscarPorId(req.params.id);
    if (!entrega) {
      return res.status(404).json({ error: "Entrega não encontrada" });
    }

    // Busca itens do pedido
    const itens = await itensPedido.listarPorEntrega(req.params.id);

    res.json({
      ...entrega,
      itens: itens || [],
    });
  } catch (error) {
    console.error("Erro ao buscar entrega:", error);
    res.status(500).json({ error: "Erro ao buscar entrega" });
  }
});

// GET /api/entregas/por-data/:data - Busca entregas de uma data específica
router.get("/por-data/:data", async (req, res) => {
  try {
    const { data } = req.params;
    const lista = await entregas.listar();

    // Filtra entregas da data especificada
    const entregasDoDia = lista.filter((e) => e.data === data);

    // Busca itens de cada entrega
    const entregasComItens = await Promise.all(
      entregasDoDia.map(async (entrega) => {
        const itens = await itensPedido.listarPorEntrega(entrega.id);
        return { ...entrega, itens: itens || [] };
      }),
    );

    res.json(entregasComItens);
  } catch (error) {
    console.error("Erro ao buscar entregas por data:", error);
    res.status(500).json({ error: "Erro ao buscar entregas" });
  }
});

// Cria uma entrega (usada pelo app e pela skill da Alexa).
// Retorna { status, body } para a rota repassar como resposta HTTP.
async function criarEntrega(payload) {
  const { data, horario, descricao, cliente, embalagem, antecedencia_minutos, itens } =
    payload || {};

  if (!data || !horario || !descricao) {
    return {
      status: 400,
      body: { error: "Campos obrigatórios: data, horario, descricao" },
    };
  }

  // Interpreta a data/hora como horário de Brasília (UTC-3)
  const dataHoraEntrega = new Date(`${data}T${horario}:00-03:00`);
  const agora = new Date();

  // Permite agendar se faltar pelo menos 5 minutos
  const cincoMinutos = 5 * 60 * 1000;
  if (dataHoraEntrega.getTime() <= agora.getTime() + cincoMinutos) {
    return {
      status: 400,
      body: {
        error:
          "A entrega deve ser agendada com pelo menos 5 minutos de antecedência",
      },
    };
  }

  // --- VALIDAÇÃO DE ESTOQUE ---
  if (itens && Array.isArray(itens) && itens.length > 0) {
    for (const item of itens) {
      if (item.estoque_id && item.quantidade > 0) {
        const itemEstoque = await estoque.buscarPorId(item.estoque_id);
        if (!itemEstoque) {
          return {
            status: 400,
            body: { error: `Item de estoque ID ${item.estoque_id} não encontrado` },
          };
        }
        if (itemEstoque.quantidade < item.quantidade) {
          return {
            status: 400,
            body: {
              error: `Estoque insuficiente para: ${itemEstoque.nome}. Disponível: ${itemEstoque.quantidade}`,
            },
          };
        }
      }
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

  // Salva os itens do pedido se foram enviados E debita o estoque
  if (itens && Array.isArray(itens) && itens.length > 0) {
    for (const item of itens) {
      if (item.estoque_id && item.quantidade > 0) {
        await itensPedido.adicionar(
          novaEntrega.id,
          item.estoque_id,
          item.quantidade,
        );
        // Debita a quantidade do estoque
        await estoque.removerQuantidade(item.estoque_id, item.quantidade);
      }
    }
  }

  const tokenData = await tokens.obter();
  const voiceMonkeyConfigurado = !!tokenData?.access_token;

  let agendado = false;
  if (voiceMonkeyConfigurado) {
    agendarNotificacao({
      ...novaEntrega,
      antecedencia_minutos: antecedencia_minutos || 30,
    });
    agendado = true;
  }

  return {
    status: 201,
    body: {
      success: true,
      entrega: novaEntrega,
      alexa: {
        success: agendado,
        configured: voiceMonkeyConfigurado,
        message: voiceMonkeyConfigurado
          ? "Notificação agendada!"
          : "Configure o Voice Monkey para receber avisos na Alexa",
      },
    },
  };
}

// POST /api/entregas - Cria nova entrega
router.post("/", async (req, res) => {
  try {
    const { status, body } = await criarEntrega(req.body);
    res.status(status).json(body);
  } catch (error) {
    console.error("Erro ao criar entrega:", error);
    res.status(500).json({ error: "Erro ao criar entrega" });
  }
});

// DELETE /api/entregas/:id - Remove entrega
router.delete("/:id", async (req, res) => {
  try {
    const { id } = req.params;

    const entrega = await entregas.buscarPorId(id);
    if (!entrega) {
      return res.status(404).json({ error: "Entrega não encontrada" });
    }

    if (entrega.status !== "concluida") {
      const itens = await itensPedido.listarPorEntrega(id);
      if (itens && Array.isArray(itens)) {
        for (const item of itens) {
          if (item.estoque_id && item.quantidade > 0) {
            await estoque.adicionarQuantidade(item.estoque_id, item.quantidade);
          }
        }
      }
    }

    cancelarAgendamento(parseInt(id));
    await entregas.remover(id);

    res.json({ success: true, message: "Entrega removida" });
  } catch (error) {
    console.error("Erro ao remover entrega:", error);
    res.status(500).json({ error: "Erro ao remover entrega" });
  }
});

// POST /api/entregas/:id/concluir - Marca entrega como concluída
router.post("/:id/concluir", async (req, res) => {
  try {
    const { id } = req.params;

    const entrega = await entregas.buscarPorId(id);
    if (!entrega) {
      return res.status(404).json({ error: "Entrega não encontrada" });
    }

    cancelarAgendamento(parseInt(id));
    await entregas.concluir(id);

    res.json({ success: true, message: "Entrega marcada como concluída" });
  } catch (error) {
    console.error("Erro ao concluir entrega:", error);
    res.status(500).json({ error: "Erro ao concluir entrega" });
  }
});

// POST /api/entregas/:id/reverter - Reverte entrega concluída para agendada
router.post("/:id/reverter", async (req, res) => {
  try {
    const { id } = req.params;

    const entrega = await entregas.buscarPorId(id);
    if (!entrega) {
      return res.status(404).json({ error: "Entrega não encontrada" });
    }

    if (entrega.status === "agendada") {
      return res.status(400).json({ error: "Entrega já está agendada" });
    }

    await entregas.atualizar(id, {
      ...entrega,
      status: "agendada",
    });

    // Reagenda notificação se for futura
    const dataHoraEntrega = new Date(
      `${entrega.data}T${entrega.horario}:00-03:00`,
    );
    if (dataHoraEntrega > new Date()) {
      agendarNotificacao({ ...entrega, id: parseInt(id) });
    }

    res.json({ success: true, message: "Entrega revertida para agendada" });
  } catch (error) {
    console.error("Erro ao reverter entrega:", error);
    res.status(500).json({ error: "Erro ao reverter entrega" });
  }
});

// PUT /api/entregas/:id - Atualiza entrega existente
router.put("/:id", async (req, res) => {
  try {
    const { id } = req.params;
    const { data, horario, descricao, cliente, embalagem, antecedencia_minutos, itens } =
      req.body;

    const entregaExistente = await entregas.buscarPorId(id);
    if (!entregaExistente) {
      return res.status(404).json({ error: "Entrega não encontrada" });
    }

    // Valida campos obrigatórios
    if (!data || !horario || !descricao) {
      return res.status(400).json({
        error: "Campos obrigatórios: data, horario, descricao",
      });
    }

    // Se a entrega ainda está agendada, valida data/hora futura
    if (entregaExistente.status === "agendada") {
      const dataHoraEntrega = new Date(`${data}T${horario}:00-03:00`);
      const agora = new Date();
      const cincoMinutos = 5 * 60 * 1000;

      if (dataHoraEntrega.getTime() <= agora.getTime() + cincoMinutos) {
        return res.status(400).json({
          error:
            "A entrega deve ser agendada com pelo menos 5 minutos de antecedência",
        });
      }
    }

    const podeAjustarEstoque = entregaExistente.status !== "concluida";
    const itensAntigos = podeAjustarEstoque
      ? await itensPedido.listarPorEntrega(id)
      : [];
    const qtdAntigaPorEstoque = {};
    for (const itemAntigo of itensAntigos) {
      qtdAntigaPorEstoque[itemAntigo.estoque_id] = itemAntigo.quantidade;
    }

    if (podeAjustarEstoque && itens && Array.isArray(itens) && itens.length > 0) {
      for (const item of itens) {
        if (item.estoque_id && item.quantidade > 0) {
          const itemEstoque = await estoque.buscarPorId(item.estoque_id);
          if (!itemEstoque) {
            return res.status(400).json({ error: `Item de estoque ID ${item.estoque_id} não encontrado` });
          }
          const qtdAntiga = qtdAntigaPorEstoque[item.estoque_id] || 0;
          const estoqueDisponivel = itemEstoque.quantidade + qtdAntiga;
          if (estoqueDisponivel < item.quantidade) {
            return res.status(400).json({ error: `Estoque insuficiente para: ${itemEstoque.nome}. Disponível: ${estoqueDisponivel}` });
          }
        }
      }
    }

    // Cancela agendamento antigo
    cancelarAgendamento(parseInt(id));

    // Atualiza a entrega no banco
    await entregas.atualizar(id, {
      data,
      horario,
      descricao,
      cliente: cliente !== undefined ? cliente : entregaExistente.cliente || "",
      embalagem: embalagem || entregaExistente.embalagem || "",
      antecedencia_minutos: antecedencia_minutos || 30,
      alexa_reminder_id: entregaExistente.alexa_reminder_id,
      status: entregaExistente.status,
    });

    // Atualiza itens do pedido se foram enviados E faz o ajuste no estoque
    if (podeAjustarEstoque && itens && Array.isArray(itens)) {
      // Devolve ao estoque as quantidades dos itens antigos
      for (const itemAntigo of itensAntigos) {
        await estoque.adicionarQuantidade(itemAntigo.estoque_id, itemAntigo.quantidade);
      }

      // Remove itens antigos
      await itensPedido.removerPorEntrega(id);

      // Adiciona novos itens e debita do estoque
      for (const item of itens) {
        if (item.estoque_id && item.quantidade > 0) {
          await itensPedido.adicionar(id, item.estoque_id, item.quantidade);
          await estoque.removerQuantidade(item.estoque_id, item.quantidade);
        }
      }
    }

    // Reagenda notificação se ainda está agendada
    const tokenData = await tokens.obter();
    const voiceMonkeyConfigurado = !!tokenData?.access_token;

    if (entregaExistente.status === "agendada" && voiceMonkeyConfigurado) {
      agendarNotificacao({
        id: parseInt(id),
        data,
        horario,
        descricao,
        antecedencia_minutos: antecedencia_minutos || 30,
      });
    }

    // Busca entrega atualizada
    const entregaAtualizada = await entregas.buscarPorId(id);

    res.json({
      success: true,
      entrega: entregaAtualizada,
      message: "Entrega atualizada com sucesso",
    });
  } catch (error) {
    console.error("Erro ao atualizar entrega:", error);
    res.status(500).json({ error: "Erro ao atualizar entrega" });
  }
});

// POST /api/entregas/testar-notificacao - Envia notificação de teste
router.post("/testar-notificacao", async (req, res) => {
  try {
    const resultado = await enviarAnuncio(
      "Teste do sistema Simone Salgados! Se você ouviu isso, a integração está funcionando perfeitamente.",
      1, // Teste só fala 1 vez
    );
    if (!resultado.sent) {
      return res.status(400).json({
        success: false,
        error:
          resultado.error ||
          "Nenhum aparelho recebeu o anúncio. Verifique o token e o(s) aparelho(s).",
      });
    }
    res.json({
      success: true,
      message: `Anúncio de teste enviado para ${resultado.sent}/${resultado.total} aparelho(s)!`,
    });
  } catch (error) {
    res.status(400).json({
      success: false,
      error: error.message,
    });
  }
});

module.exports = { router, inicializarAgendamentos, criarEntrega };
