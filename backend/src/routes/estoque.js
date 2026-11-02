// routes/estoque.js - CRUD de estoque de salgados (versão Hono / Cloudflare Workers)
const { Hono } = require("hono");
const { estoque, estoqueLog } = require("../../database");
const { lerCorpo } = require("../utils/http");

const router = new Hono();

// GET /api/estoque - Lista todos os itens
router.get("/", async (c) => {
  try {
    return c.json(await estoque.listar());
  } catch (error) {
    console.error("Erro ao listar estoque:", error);
    return c.json({ error: "Erro ao listar estoque" }, 500);
  }
});

// GET /api/estoque/log - Lista histórico de movimentações
router.get("/log", async (c) => {
  try {
    const limite = parseInt(c.req.query("limite")) || 50;
    return c.json(await estoqueLog.listar(limite));
  } catch (error) {
    console.error("Erro ao listar log de estoque:", error);
    return c.json({ error: "Erro ao listar histórico" }, 500);
  }
});

// GET /api/estoque/:id - Busca item por ID
router.get("/:id", async (c) => {
  try {
    const item = await estoque.buscarPorId(c.req.param("id"));
    if (!item) {
      return c.json({ error: "Item não encontrado" }, 404);
    }
    return c.json(item);
  } catch (error) {
    console.error("Erro ao buscar item:", error);
    return c.json({ error: "Erro ao buscar item" }, 500);
  }
});

// POST /api/estoque - Adiciona novo item
router.post("/", async (c) => {
  try {
    const { nome, quantidade, preco_unitario } = await lerCorpo(c);

    if (!nome || nome.trim() === "") {
      return c.json({ error: "Nome é obrigatório" }, 400);
    }

    const existente = await estoque.buscarPorNome(nome.trim());
    if (existente) {
      return c.json({ error: "Já existe um item com esse nome" }, 400);
    }

    const novoItem = await estoque.adicionar({
      nome: nome.trim(),
      quantidade: parseInt(quantidade) || 0,
      preco_unitario: parseFloat(preco_unitario) || 0,
    });

    if (novoItem.quantidade > 0) {
      await estoqueLog.registrar({
        estoque_id: novoItem.id,
        nome_produto: novoItem.nome,
        tipo: "criacao",
        quantidade: novoItem.quantidade,
        quantidade_anterior: 0,
        quantidade_depois: novoItem.quantidade,
      });
    }

    return c.json({ success: true, item: novoItem }, 201);
  } catch (error) {
    console.error("Erro ao adicionar item:", error);
    return c.json({ error: "Erro ao adicionar item" }, 500);
  }
});

// PUT /api/estoque/:id - Atualiza item
router.put("/:id", async (c) => {
  try {
    const id = c.req.param("id");
    const { nome, quantidade, preco_unitario } = await lerCorpo(c);

    const item = await estoque.buscarPorId(id);
    if (!item) {
      return c.json({ error: "Item não encontrado" }, 404);
    }

    await estoque.atualizar(id, {
      nome: nome?.trim() || item.nome,
      quantidade: quantidade !== undefined ? parseInt(quantidade) : item.quantidade,
      preco_unitario:
        preco_unitario !== undefined ? parseFloat(preco_unitario) : item.preco_unitario,
    });

    return c.json({ success: true, item: await estoque.buscarPorId(id) });
  } catch (error) {
    console.error("Erro ao atualizar item:", error);
    return c.json({ error: "Erro ao atualizar item" }, 500);
  }
});

// Entrada ou saída manual de quantidade, com registro no log
async function movimentar(c, tipo) {
  const id = c.req.param("id");
  const { quantidade } = await lerCorpo(c);

  if (!quantidade || quantidade <= 0) {
    return c.json({ error: "Quantidade deve ser maior que zero" }, 400);
  }

  const item = await estoque.buscarPorId(id);
  if (!item) {
    return c.json({ error: "Item não encontrado" }, 404);
  }

  if (tipo === "saida" && item.quantidade < quantidade) {
    return c.json({ error: `Estoque insuficiente. Disponível: ${item.quantidade}` }, 400);
  }

  const qtd = parseInt(quantidade);
  if (tipo === "entrada") {
    await estoque.adicionarQuantidade(id, qtd);
  } else {
    await estoque.removerQuantidade(id, qtd);
  }
  const itemAtualizado = await estoque.buscarPorId(id);

  await estoqueLog.registrar({
    estoque_id: parseInt(id),
    nome_produto: item.nome,
    tipo,
    quantidade: qtd,
    quantidade_anterior: item.quantidade,
    quantidade_depois: itemAtualizado.quantidade,
  });

  return c.json({
    success: true,
    message: tipo === "entrada" ? `+${quantidade} adicionados` : `-${quantidade} removidos`,
    item: itemAtualizado,
  });
}

// POST /api/estoque/:id/adicionar - Adiciona quantidade
router.post("/:id/adicionar", async (c) => {
  try {
    return await movimentar(c, "entrada");
  } catch (error) {
    console.error("Erro ao adicionar quantidade:", error);
    return c.json({ error: "Erro ao adicionar quantidade" }, 500);
  }
});

// POST /api/estoque/:id/remover - Remove quantidade
router.post("/:id/remover", async (c) => {
  try {
    return await movimentar(c, "saida");
  } catch (error) {
    console.error("Erro ao remover quantidade:", error);
    return c.json({ error: "Erro ao remover quantidade" }, 500);
  }
});

// DELETE /api/estoque/:id - Remove item
router.delete("/:id", async (c) => {
  try {
    const id = c.req.param("id");

    const item = await estoque.buscarPorId(id);
    if (!item) {
      return c.json({ error: "Item não encontrado" }, 404);
    }

    // Registra no log antes de remover
    if (item.quantidade > 0) {
      await estoqueLog.registrar({
        estoque_id: parseInt(id),
        nome_produto: item.nome,
        tipo: "remocao",
        quantidade: item.quantidade,
        quantidade_anterior: item.quantidade,
        quantidade_depois: 0,
      });
    }

    await estoque.remover(id);
    return c.json({ success: true, message: "Item removido" });
  } catch (error) {
    console.error("Erro ao remover item:", error);
    return c.json({ error: "Erro ao remover item" }, 500);
  }
});

module.exports = router;
