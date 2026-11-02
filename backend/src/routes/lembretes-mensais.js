// routes/lembretes-mensais.js - CRUD de lembretes mensais (versão Hono / Cloudflare Workers)
const { Hono } = require("hono");
const { lembretesMensais, lembretes } = require("../../database");
const { gerarLembreteAvulso } = require("../services/lembretes-mensais");
const { lerCorpo } = require("../utils/http");

const router = new Hono();

function diaInvalido(dia) {
  return dia < 1 || dia > 31;
}

// GET /api/lembretes-mensais - Lista todos
router.get("/", async (c) => {
  try {
    return c.json(await lembretesMensais.listar());
  } catch (error) {
    console.error("Erro ao listar lembretes mensais:", error);
    return c.json({ error: "Erro ao listar lembretes mensais" }, 500);
  }
});

// POST /api/lembretes-mensais - Cria novo
router.post("/", async (c) => {
  try {
    const { descricao, dia_do_mes, horario, antecedencia_minutos } = await lerCorpo(c);

    if (!descricao || !dia_do_mes || !horario) {
      return c.json({ error: "Campos obrigatórios: descricao, dia_do_mes, horario" }, 400);
    }

    const dia = parseInt(dia_do_mes);
    if (diaInvalido(dia)) {
      return c.json({ error: "O dia do mês deve estar entre 1 e 31" }, 400);
    }

    const novoMensal = await lembretesMensais.criar({
      descricao,
      dia_do_mes: dia,
      horario,
      antecedencia_minutos: antecedencia_minutos || 30,
    });

    // Gera o primeiro lembrete avulso (o cron cuida do aviso)
    const lembreteAvulso = await gerarLembreteAvulso(novoMensal);

    return c.json(
      { success: true, lembreteMensal: novoMensal, lembreteAvulso },
      201,
    );
  } catch (error) {
    console.error("Erro ao criar lembrete mensal:", error);
    return c.json({ error: "Erro ao criar lembrete mensal" }, 500);
  }
});

// PUT /api/lembretes-mensais/:id - Edita lembrete mensal
router.put("/:id", async (c) => {
  try {
    const id = c.req.param("id");
    const { descricao, dia_do_mes, horario, antecedencia_minutos } = await lerCorpo(c);

    const existente = await lembretesMensais.buscarPorId(id);
    if (!existente) {
      return c.json({ error: "Lembrete mensal não encontrado" }, 404);
    }

    const dia = parseInt(dia_do_mes);
    if (diaInvalido(dia)) {
      return c.json({ error: "O dia do mês deve estar entre 1 e 31" }, 400);
    }

    await lembretesMensais.atualizar(id, {
      descricao,
      dia_do_mes: dia,
      horario,
      antecedencia_minutos: antecedencia_minutos || 30,
    });

    // Remove lembretes avulsos pendentes antigos e gera novo
    await lembretes.removerPorMensalId(parseInt(id));

    if (existente.ativo) {
      await gerarLembreteAvulso(await lembretesMensais.buscarPorId(id));
    }

    return c.json({ success: true, message: "Lembrete mensal atualizado" });
  } catch (error) {
    console.error("Erro ao atualizar lembrete mensal:", error);
    return c.json({ error: "Erro ao atualizar lembrete mensal" }, 500);
  }
});

// DELETE /api/lembretes-mensais/:id - Remove
router.delete("/:id", async (c) => {
  try {
    const id = c.req.param("id");

    const existente = await lembretesMensais.buscarPorId(id);
    if (!existente) {
      return c.json({ error: "Lembrete mensal não encontrado" }, 404);
    }

    // Remove lembretes avulsos pendentes ligados a este mensal
    await lembretes.removerPorMensalId(parseInt(id));
    await lembretesMensais.remover(id);

    return c.json({ success: true, message: "Lembrete mensal removido" });
  } catch (error) {
    console.error("Erro ao remover lembrete mensal:", error);
    return c.json({ error: "Erro ao remover lembrete mensal" }, 500);
  }
});

// POST /api/lembretes-mensais/:id/pausar - Toggle ativo/inativo
router.post("/:id/pausar", async (c) => {
  try {
    const id = c.req.param("id");

    const existente = await lembretesMensais.buscarPorId(id);
    if (!existente) {
      return c.json({ error: "Lembrete mensal não encontrado" }, 404);
    }

    if (existente.ativo) {
      await lembretesMensais.pausar(id);
      // Remove lembretes avulsos pendentes
      await lembretes.removerPorMensalId(parseInt(id));
      return c.json({ success: true, ativo: false, message: "Lembrete pausado" });
    }

    await lembretesMensais.ativar(id);
    await gerarLembreteAvulso(await lembretesMensais.buscarPorId(id));
    return c.json({ success: true, ativo: true, message: "Lembrete ativado" });
  } catch (error) {
    console.error("Erro ao pausar/ativar lembrete mensal:", error);
    return c.json({ error: "Erro ao pausar/ativar lembrete mensal" }, 500);
  }
});

module.exports = router;
