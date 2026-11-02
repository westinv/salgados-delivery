// routes/lembretes.js - CRUD de lembretes (versão Hono / Cloudflare Workers)
const { Hono } = require("hono");
const { lembretes, tokens } = require("../../database");
const { executarEmLote, stmtDefinirNotificado } = require("../consultas");
const { dataHoraBrasilia, momentoDoAviso } = require("../utils/data");
const { lerCorpo } = require("../utils/http");

const router = new Hono();

// GET /api/lembretes - Lista todos os lembretes
router.get("/", async (c) => {
  try {
    return c.json(await lembretes.listar());
  } catch (error) {
    console.error("Erro ao listar lembretes:", error);
    return c.json({ error: "Erro ao listar lembretes" }, 500);
  }
});

// POST /api/lembretes - Cria novo lembrete
router.post("/", async (c) => {
  try {
    const { data, horario, descricao, antecedencia_minutos } = await lerCorpo(c);

    if (!data || !horario || !descricao) {
      return c.json({ error: "Campos obrigatórios: data, horario, descricao" }, 400);
    }

    const cincoMinutos = 5 * 60 * 1000;
    if (dataHoraBrasilia(data, horario).getTime() <= Date.now() + cincoMinutos) {
      return c.json(
        { error: "O lembrete deve ser agendado com pelo menos 5 minutos de antecedência" },
        400,
      );
    }

    const novoLembrete = await lembretes.criar({
      data,
      horario,
      descricao,
      antecedencia_minutos: antecedencia_minutos || 30,
    });

    // Igual ao Express: se o momento do aviso já passou, não há aviso
    if (momentoDoAviso(novoLembrete) <= new Date()) {
      await executarEmLote([stmtDefinirNotificado("lembretes", novoLembrete.id, true)]);
    }

    const tokenData = await tokens.obter();
    const voiceMonkeyConfigurado = !!tokenData?.access_token;

    return c.json(
      {
        success: true,
        lembrete: novoLembrete,
        alexa: {
          success: voiceMonkeyConfigurado,
          configured: voiceMonkeyConfigurado,
        },
      },
      201,
    );
  } catch (error) {
    console.error("Erro ao criar lembrete:", error);
    return c.json({ error: "Erro ao criar lembrete" }, 500);
  }
});

// DELETE /api/lembretes/:id - Remove lembrete
router.delete("/:id", async (c) => {
  try {
    const id = c.req.param("id");

    const lembrete = await lembretes.buscarPorId(id);
    if (!lembrete) {
      return c.json({ error: "Lembrete não encontrado" }, 404);
    }

    await lembretes.remover(id);
    return c.json({ success: true, message: "Lembrete removido" });
  } catch (error) {
    console.error("Erro ao remover lembrete:", error);
    return c.json({ error: "Erro ao remover lembrete" }, 500);
  }
});

// POST /api/lembretes/:id/concluir - Marca lembrete como concluído
router.post("/:id/concluir", async (c) => {
  try {
    const id = c.req.param("id");

    const lembrete = await lembretes.buscarPorId(id);
    if (!lembrete) {
      return c.json({ error: "Lembrete não encontrado" }, 404);
    }

    await lembretes.concluir(id);
    return c.json({ success: true, message: "Lembrete concluído" });
  } catch (error) {
    console.error("Erro ao concluir lembrete:", error);
    return c.json({ error: "Erro ao concluir lembrete" }, 500);
  }
});

module.exports = router;
