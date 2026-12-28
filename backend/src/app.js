// app.js - Aplicação Hono (versão Cloudflare Workers do server.js)
//
// O frontend (frontend/dist) é servido pelos static assets do Worker, então
// aqui só ficam as rotas de API. Veja wrangler.toml (run_worker_first).
const { Hono } = require("hono");

const { tokens, usuarios, sessoes, estoque } = require("../database");
const { itensDeEntregasConcluidas } = require("./consultas");
const { lerConfiguracao, postarAnuncio } = require("./services/alexa");
const { dataLocalNegocio } = require("./utils/data");
const { lerCorpo, tokenDaRequisicao } = require("./utils/http");

const authRoutes = require("./routes/auth");
const { router: entregasRoutes } = require("./routes/entregas");
const lembretesRoutes = require("./routes/lembretes");
const lembretesMensaisRoutes = require("./routes/lembretes-mensais");
const estoqueRoutes = require("./routes/estoque");
const alexaRoutes = require("./routes/alexa");
const skillRoutes = require("./routes/skill");
const { exigirSessao, exigirTokenAlexa } = require("./middleware/auth");

const app = new Hono();

// Autenticação. No Hono a ordem de registro vale: os middlewares precisam vir
// antes das rotas. /api/alexa usa só o token da skill (ALEXA_API_TOKEN); o resto
// de /api e /auth exige a sessão do login, menos login e verificar-sessao.
app.use("/api/alexa/*", exigirTokenAlexa);
app.use("/api/*", exigirSessao);
app.use("/auth/*", exigirSessao);

// Skill da Alexa (endpoint HTTPS). Fora de /api: quem autentica é a assinatura
// da Alexa, não a sessão do app.
app.route("/alexa", skillRoutes);

// Rotas da API
app.route("/api/alexa", alexaRoutes);
app.route("/auth", authRoutes);
app.route("/api/entregas", entregasRoutes);
app.route("/api/lembretes", lembretesRoutes);
app.route("/api/lembretes-mensais", lembretesMensaisRoutes);
app.route("/api/estoque", estoqueRoutes);

// Health check
app.get("/health", (c) =>
  c.json({ status: "ok", timestamp: new Date().toISOString() }),
);

// Rotas de login
app.post("/api/login", async (c) => {
  try {
    const { senha } = await lerCorpo(c);

    if (!senha) {
      return c.json({ error: "Senha é obrigatória" }, 400);
    }

    if (!(await usuarios.verificarSenha(senha))) {
      return c.json({ error: "Senha incorreta" }, 401);
    }

    const sessao = await sessoes.criar();
    return c.json({ success: true, token: sessao.token, expiresAt: sessao.expiresAt });
  } catch (error) {
    console.error("Erro no login:", error);
    return c.json({ error: "Erro ao fazer login" }, 500);
  }
});

app.post("/api/logout", async (c) => {
  try {
    const token = tokenDaRequisicao(c);
    if (token) {
      await sessoes.remover(token);
    }
    return c.json({ success: true });
  } catch (error) {
    return c.json({ error: "Erro ao fazer logout" }, 500);
  }
});

app.get("/api/verificar-sessao", async (c) => {
  try {
    return c.json({ autenticado: await sessoes.verificar(tokenDaRequisicao(c)) });
  } catch (error) {
    return c.json({ error: "Erro ao verificar sessão" }, 500);
  }
});

app.post("/api/alterar-senha", async (c) => {
  try {
    if (!(await sessoes.verificar(tokenDaRequisicao(c)))) {
      return c.json({ error: "Não autenticado" }, 401);
    }

    const { senhaAtual, novaSenha } = await lerCorpo(c);

    if (!senhaAtual || !novaSenha) {
      return c.json({ error: "Senhas são obrigatórias" }, 400);
    }

    // 400 e não 401: o frontend trata 401 como sessão expirada e deslogaria
    // quem só errou a senha atual.
    if (!(await usuarios.verificarSenha(senhaAtual))) {
      return c.json({ error: "Senha atual incorreta" }, 400);
    }

    await usuarios.alterarSenha(novaSenha);
    return c.json({ success: true, message: "Senha alterada com sucesso" });
  } catch (error) {
    return c.json({ error: "Erro ao alterar senha" }, 500);
  }
});

// Intervalo (YYYY-MM-DD) de cada período dos relatórios, no fuso do negócio.
function intervaloDoPeriodo(periodo, mes, ano) {
  const hojeStr = dataLocalNegocio();
  const [anoHoje, mesHoje] = hojeStr.split("-").map(Number);

  const mesInteiro = (anoNum, mesNum) => {
    const mesStr = String(mesNum).padStart(2, "0");
    const ultimoDia = new Date(anoNum, mesNum, 0).getDate();
    return {
      dataInicio: `${anoNum}-${mesStr}-01`,
      dataFim: `${anoNum}-${mesStr}-${String(ultimoDia).padStart(2, "0")}`,
    };
  };

  if (periodo === "hoje") {
    return { dataInicio: hojeStr, dataFim: hojeStr };
  }
  if (periodo === "semana") {
    const semanaAtras = new Date(`${hojeStr}T12:00:00`);
    semanaAtras.setDate(semanaAtras.getDate() - 6);
    return { dataInicio: dataLocalNegocio(semanaAtras), dataFim: hojeStr };
  }
  if (periodo === "mes-especifico" && mes && ano) {
    return mesInteiro(parseInt(ano), parseInt(mes));
  }
  return mesInteiro(anoHoje, mesHoje);
}

// Rota de relatórios
app.get("/api/relatorios", async (c) => {
  try {
    const { periodo, mes, ano } = c.req.query(); // hoje, semana, mes, mes-especifico
    const { dataInicio, dataFim } = intervaloDoPeriodo(periodo, mes, ano);

    // Uma linha por item de cada entrega concluída no período (antes era uma
    // query por entrega, o que estoura o limite de subrequests do Worker).
    const linhas = await itensDeEntregasConcluidas(dataInicio, dataFim);

    const porDia = {};
    const entregasContadas = new Set();
    const salgadosCount = {};
    let totalVendas = 0;
    let totalSalgados = 0;

    for (const linha of linhas) {
      if (!porDia[linha.data]) porDia[linha.data] = { quantidade: 0, salgados: 0 };

      if (!entregasContadas.has(linha.entrega_id)) {
        entregasContadas.add(linha.entrega_id);
        porDia[linha.data].quantidade++;
      }

      // Entrega sem itens (ou item cujo produto foi removido do estoque)
      if (linha.nome == null) continue;

      const nome = linha.nome.toLowerCase();
      salgadosCount[nome] = (salgadosCount[nome] || 0) + linha.quantidade;
      porDia[linha.data].salgados += linha.quantidade;
      totalSalgados += linha.quantidade;
      totalVendas += linha.quantidade * (linha.preco_unitario || 0);
    }

    const maisVendidos = Object.entries(salgadosCount)
      .sort((a, b) => b[1] - a[1])
      .slice(0, 5)
      .map(([nome, qtd]) => ({ nome, quantidade: qtd }));

    const porDiaArray = Object.entries(porDia)
      .sort((a, b) => b[0].localeCompare(a[0]))
      .map(([data, totais]) => ({
        data: new Date(data + "T12:00:00").toLocaleDateString("pt-BR"),
        dataOriginal: data, // formato YYYY-MM-DD para buscar
        quantidade: totais.quantidade,
        salgados: totais.salgados,
      }));

    const estoqueBaixo = (await estoque.listar())
      .filter((i) => i.quantidade <= 10)
      .map((i) => ({ nome: i.nome, quantidade: i.quantidade }));

    return c.json({
      totalEntregas: entregasContadas.size,
      totalVendas,
      totalSalgados,
      intervalo: { inicio: dataInicio, fim: dataFim },
      porDia: porDiaArray,
      maisVendidos,
      estoqueBaixo,
    });
  } catch (error) {
    console.error("Erro ao gerar relatório:", error);
    return c.json({ error: "Erro ao gerar relatório" }, 500);
  }
});

// Rota de estoque baixo
app.get("/api/estoque-baixo", async (c) => {
  try {
    const limite = parseInt(c.req.query("limite")) || 10;
    const baixo = (await estoque.listar()).filter((i) => i.quantidade <= limite);
    return c.json(baixo);
  } catch (error) {
    return c.json({ error: "Erro ao verificar estoque" }, 500);
  }
});

// Rota para notificar estoque baixo via Alexa
app.post("/api/notificar-estoque-baixo", async (c) => {
  try {
    const limite = parseInt((await lerCorpo(c)).limite) || 10;
    const baixo = (await estoque.listar()).filter((i) => i.quantidade <= limite);

    if (baixo.length === 0) {
      return c.json({ success: true, message: "Nenhum item com estoque baixo" });
    }

    const tokenData = await tokens.obter();
    if (!tokenData || !tokenData.access_token) {
      return c.json({ error: "Voice Monkey não configurado" }, 400);
    }

    const { token, devices } = lerConfiguracao(tokenData);
    const itensTexto = baixo
      .map((i) => `${i.nome}: ${i.quantidade} unidades`)
      .join(". ");
    const texto = `Atenção! Estoque baixo dos seguintes itens: ${itensTexto}`;

    await Promise.allSettled(
      devices.map((device) => postarAnuncio(token, device, texto)),
    );

    return c.json({ success: true, message: "Notificação enviada!" });
  } catch (error) {
    console.error("Erro ao notificar estoque baixo:", error);
    return c.json({ error: "Erro ao enviar notificação" }, 500);
  }
});

// Rota de status da autenticação
app.get("/api/auth/status", async (c) => {
  try {
    const tokenData = await tokens.obter();
    return c.json({
      authenticated: !!tokenData && !!tokenData.access_token,
      expiresAt: tokenData?.expires_at || null,
    });
  } catch (error) {
    return c.json({ error: "Erro ao verificar status" }, 500);
  }
});

// Página de privacidade (placeholder para Amazon)
app.get("/privacy", (c) =>
  c.html(`
        <!DOCTYPE html>
        <html lang="pt-BR">
        <head>
            <meta charset="UTF-8">
            <title>Política de Privacidade - Simone Salgados</title>
        </head>
        <body style="font-family: Arial; padding: 40px; max-width: 800px; margin: 0 auto;">
            <h1>Política de Privacidade</h1>
            <p>Este aplicativo coleta apenas as informações necessárias para criar lembretes na sua Alexa:</p>
            <ul>
                <li>Data e horário das entregas</li>
                <li>Descrição dos pedidos</li>
                <li>Token de acesso ao Voice Monkey (para criar anúncios)</li>
            </ul>
            <p>Seus dados são armazenados de forma segura e não são compartilhados com terceiros.</p>
        </body>
        </html>
    `),
);

app.get("/api/debug-token", async (c) => {
  const { token, devices } = lerConfiguracao(await tokens.obter());
  return c.json({
    tokenPresente: !!token,
    devices,
    totalDevices: devices.length,
  });
});

// Tratamento de erros global
app.onError((err, c) => {
  console.error("Erro:", err);
  return c.json({ error: "Erro interno do servidor" }, 500);
});

module.exports = app;
