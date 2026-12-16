// server.js - Servidor Express principal
require("dotenv").config();
const express = require("express");
const cors = require("cors");
const path = require("path");

const {
  initDatabase,
  tokens,
  usuarios,
  sessoes,
  entregas,
  estoque,
  itensPedido,
} = require("./database");
const authRoutes = require("./routes/auth");
const {
  router: entregasRoutes,
  inicializarAgendamentos,
} = require("./routes/entregas");
const {
  router: lembretesRoutes,
  inicializarAgendamentosLembretes,
} = require("./routes/lembretes");
const {
  router: lembretesMensaisRoutes,
  inicializarLembretesMensais,
} = require("./routes/lembretes-mensais");
const estoqueRoutes = require("./routes/estoque");
const { router: alexaRoutes } = require("./routes/alexa");
const { requireSessao, requireAlexaToken } = require("./middleware/auth");

const app = express();
const PORT = process.env.PORT || 3000;

// Fuso do negócio. Em produção o servidor roda em UTC, então datas calculadas
// com new Date() local ficariam um dia à frente depois das 21h.
const FUSO_NEGOCIO = "America/Sao_Paulo";

// Data no formato YYYY-MM-DD no fuso do negócio ("en-CA" já entrega nesse formato).
function dataLocalNegocio(quando = new Date()) {
  return quando.toLocaleDateString("en-CA", { timeZone: FUSO_NEGOCIO });
}

// Middlewares
app.use(
  cors({
    origin: process.env.FRONTEND_URL || "*",
    credentials: true,
  }),
);
app.use(express.json());
app.use(express.urlencoded({ extended: true }));

app.use(express.static(path.join(__dirname, "../frontend/dist")));

// Skill da Alexa: token próprio (ALEXA_API_TOKEN), separado da sessão do app
app.use("/api/alexa", requireAlexaToken, alexaRoutes);

// Todo o resto de /api e /auth exige sessão (exceto login e verificar-sessao)
app.use(["/api", "/auth"], requireSessao);

// Rotas da API
app.use("/auth", authRoutes);
app.use("/api/entregas", entregasRoutes);
app.use("/api/lembretes", lembretesRoutes);
app.use("/api/lembretes-mensais", lembretesMensaisRoutes);
app.use("/api/estoque", estoqueRoutes);

// Rota de health check (útil para o Render)
app.get("/health", (req, res) => {
  res.json({ status: "ok", timestamp: new Date().toISOString() });
});

// Rotas de login
app.post("/api/login", async (req, res) => {
  try {
    const { senha } = req.body;

    if (!senha) {
      return res.status(400).json({ error: "Senha é obrigatória" });
    }

    const senhaCorreta = await usuarios.verificarSenha(senha);

    if (!senhaCorreta) {
      return res.status(401).json({ error: "Senha incorreta" });
    }

    // Cria sessão
    const sessao = await sessoes.criar();

    res.json({
      success: true,
      token: sessao.token,
      expiresAt: sessao.expiresAt,
    });
  } catch (error) {
    console.error("Erro no login:", error);
    res.status(500).json({ error: "Erro ao fazer login" });
  }
});

app.post("/api/logout", async (req, res) => {
  try {
    const token = req.headers.authorization?.replace("Bearer ", "");

    if (token) {
      await sessoes.remover(token);
    }

    res.json({ success: true });
  } catch (error) {
    res.status(500).json({ error: "Erro ao fazer logout" });
  }
});

app.get("/api/verificar-sessao", async (req, res) => {
  try {
    const token = req.headers.authorization?.replace("Bearer ", "");
    const valida = await sessoes.verificar(token);

    res.json({ autenticado: valida });
  } catch (error) {
    res.status(500).json({ error: "Erro ao verificar sessão" });
  }
});

app.post("/api/alterar-senha", async (req, res) => {
  try {
    const token = req.headers.authorization?.replace("Bearer ", "");
    const valida = await sessoes.verificar(token);

    if (!valida) {
      return res.status(401).json({ error: "Não autenticado" });
    }

    const { senhaAtual, novaSenha } = req.body;

    if (!senhaAtual || !novaSenha) {
      return res.status(400).json({ error: "Senhas são obrigatórias" });
    }

    const senhaCorreta = await usuarios.verificarSenha(senhaAtual);

    // 400 (e não 401): a sessão é válida, só a senha digitada está errada.
    // O frontend trata 401 como "sessão expirada" e volta para o login.
    if (!senhaCorreta) {
      return res.status(400).json({ error: "Senha atual incorreta" });
    }

    await usuarios.alterarSenha(novaSenha);

    res.json({ success: true, message: "Senha alterada com sucesso" });
  } catch (error) {
    res.status(500).json({ error: "Erro ao alterar senha" });
  }
});

// Rota de relatórios
app.get("/api/relatorios", async (req, res) => {
  try {
    const { periodo, mes, ano } = req.query; // hoje, semana, mes, mes-especifico

    // As entregas são gravadas com a data local de quem cadastrou, então o
    // período tem que ser calculado no fuso do negócio — não no do servidor
    // (em produção ele roda em UTC, e depois das 21h "hoje" virava amanhã).
    const hojeStr = dataLocalNegocio();
    const [anoHoje, mesHoje] = hojeStr.split("-").map(Number);
    let dataInicio;
    let dataFim;

    if (periodo === "hoje") {
      dataInicio = hojeStr;
      dataFim = dataInicio;
    } else if (periodo === "semana") {
      const semanaAtras = new Date(`${hojeStr}T12:00:00`);
      semanaAtras.setDate(semanaAtras.getDate() - 6);
      dataInicio = dataLocalNegocio(semanaAtras);
      dataFim = hojeStr;
    } else if (periodo === "mes-especifico" && mes && ano) {
      // Mês específico selecionado pelo usuário
      const mesNum = parseInt(mes);
      const anoNum = parseInt(ano);
      dataInicio = `${anoNum}-${String(mesNum).padStart(2, "0")}-01`;
      // Último dia do mês
      const ultimoDia = new Date(anoNum, mesNum, 0).getDate();
      dataFim = `${anoNum}-${String(mesNum).padStart(2, "0")}-${String(ultimoDia).padStart(2, "0")}`;
    } else {
      // mes atual (primeiro ao último dia do mês corrente)
      dataInicio = `${anoHoje}-${String(mesHoje).padStart(2, "0")}-01`;
      const ultimoDia = new Date(anoHoje, mesHoje, 0).getDate();
      dataFim = `${anoHoje}-${String(mesHoje).padStart(2, "0")}-${String(ultimoDia).padStart(2, "0")}`;
    }

    // Busca entregas concluídas no período
    const todasEntregas = await entregas.listar();
    const entregasPeriodo = todasEntregas.filter(
      (e) =>
        e.status === "concluida" && e.data >= dataInicio && e.data <= dataFim,
    );

    // Conta entregas por dia
    const porDia = {};
    entregasPeriodo.forEach((e) => {
      if (!porDia[e.data]) porDia[e.data] = { quantidade: 0, salgados: 0 };
      porDia[e.data].quantidade++;
    });

    // Busca itens de cada entrega e calcula totais
    const salgadosCount = {};
    let totalVendas = 0;
    let totalSalgados = 0;

    for (const entrega of entregasPeriodo) {
      const itens = await itensPedido.listarPorEntrega(entrega.id);

      for (const item of itens) {
        // Conta quantidade por produto
        const nome = item.nome.toLowerCase();
        if (!salgadosCount[nome]) salgadosCount[nome] = 0;
        salgadosCount[nome] += item.quantidade;

        // Soma os salgados do dia aqui mesmo: antes o front fazia uma
        // requisição por dia do período só para chegar nesse número.
        porDia[entrega.data].salgados += item.quantidade;
        totalSalgados += item.quantidade;

        // Calcula valor total
        totalVendas += item.quantidade * (item.preco_unitario || 0);
      }
    }

    // Ordena mais vendidos
    const maisVendidos = Object.entries(salgadosCount)
      .sort((a, b) => b[1] - a[1])
      .slice(0, 5)
      .map(([nome, qtd]) => ({ nome, quantidade: qtd }));

    // Converte porDia para array ordenado por data
    const porDiaArray = Object.entries(porDia)
      .sort((a, b) => b[0].localeCompare(a[0]))
      .map(([data, totais]) => ({
        data: new Date(data + "T12:00:00").toLocaleDateString("pt-BR"),
        dataOriginal: data, // formato YYYY-MM-DD para buscar
        quantidade: totais.quantidade,
        salgados: totais.salgados,
      }));

    // Busca estoque baixo
    const estoqueAtual = await estoque.listar();
    const estoqueBaixo = estoqueAtual
      .filter((i) => i.quantidade <= 10)
      .map((i) => ({ nome: i.nome, quantidade: i.quantidade }));

    res.json({
      totalEntregas: entregasPeriodo.length,
      totalVendas,
      totalSalgados,
      intervalo: { inicio: dataInicio, fim: dataFim },
      porDia: porDiaArray,
      maisVendidos,
      estoqueBaixo,
    });
  } catch (error) {
    console.error("Erro ao gerar relatório:", error);
    res.status(500).json({ error: "Erro ao gerar relatório" });
  }
});

// Rota de estoque baixo
app.get("/api/estoque-baixo", async (req, res) => {
  try {
    const limite = parseInt(req.query.limite) || 10;
    const estoqueAtual = await estoque.listar();
    const baixo = estoqueAtual.filter((i) => i.quantidade <= limite);
    res.json(baixo);
  } catch (error) {
    res.status(500).json({ error: "Erro ao verificar estoque" });
  }
});

// Rota para notificar estoque baixo via Alexa
app.post("/api/notificar-estoque-baixo", async (req, res) => {
  try {
    const limite = parseInt(req.body.limite) || 10;
    const estoqueAtual = await estoque.listar();
    const baixo = estoqueAtual.filter((i) => i.quantidade <= limite);

    if (baixo.length === 0) {
      return res.json({
        success: true,
        message: "Nenhum item com estoque baixo",
      });
    }

    const tokenData = await tokens.obter();
    if (!tokenData || !tokenData.access_token) {
      return res.status(400).json({ error: "Voice Monkey não configurado" });
    }

    const colonIndex = tokenData.access_token.indexOf(":");
    const token = tokenData.access_token.substring(0, colonIndex);
    const devicesPart = tokenData.access_token.substring(colonIndex + 1);
    const devices = devicesPart
      .split(",")
      .map((d) => d.trim())
      .filter(Boolean);

    const itensTexto = baixo
      .map((i) => `${i.nome}: ${i.quantidade} unidades`)
      .join(". ");
    const texto = `Atenção! Estoque baixo dos seguintes itens: ${itensTexto}`;

    const axios = require("axios");
    await Promise.allSettled(
      devices.map((device) =>
        axios.post("https://api-v2.voicemonkey.io/announcement", {
          token,
          device,
          text: texto,
        }),
      ),
    );

    res.json({ success: true, message: "Notificação enviada!" });
  } catch (error) {
    console.error("Erro ao notificar estoque baixo:", error);
    res.status(500).json({ error: "Erro ao enviar notificação" });
  }
});

// Rota de status da autenticação
app.get("/api/auth/status", async (req, res) => {
  try {
    const tokenData = await tokens.obter();
    res.json({
      authenticated: !!tokenData && !!tokenData.access_token,
      expiresAt: tokenData?.expires_at || null,
    });
  } catch (error) {
    res.status(500).json({ error: "Erro ao verificar status" });
  }
});

// Página de privacidade (placeholder para Amazon)
app.get("/privacy", (req, res) => {
  res.send(`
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
    `);
});

app.get("/api/debug-token", async (req, res) => {
  const tokenData = await tokens.obter();
  const raw = tokenData?.access_token || "";
  const colonIndex = raw.indexOf(":");
  const token = raw.substring(0, colonIndex);
  const devices = raw
    .substring(colonIndex + 1)
    .split(",")
    .map((d) => d.trim());

  res.json({
    tokenPresente: !!token,
    devices,
    totalDevices: devices.length,
  });
});

// Fallback para SPA - retorna index.html para rotas não encontradas
app.get("*", (req, res) => {
  res.sendFile(path.join(__dirname, "../frontend/dist/index.html"));
});

// Tratamento de erros global
app.use((err, req, res, next) => {
  console.error("Erro:", err);
  res.status(500).json({
    error: "Erro interno do servidor",
    message: process.env.NODE_ENV === "development" ? err.message : undefined,
  });
});

// Inicializa o banco de dados e inicia o servidor
async function startServer() {
  try {
    // Inicializa as tabelas do banco
    await initDatabase();

    // Inicializa os agendamentos de notificação
    await inicializarAgendamentos();
    await inicializarAgendamentosLembretes();
    await inicializarLembretesMensais();

    // Inicia o servidor
    app.listen(PORT, () => {
      console.log(`Servidor rodando em http://localhost:${PORT}`);
      console.log(`Frontend: http://localhost:${PORT}`);
      console.log(`API: http://localhost:${PORT}/api`);
    });
  } catch (error) {
    console.error("Erro ao iniciar servidor:", error);
    process.exit(1);
  }
}

// Só sobe o servidor quando executado diretamente (os testes importam o app)
if (require.main === module) {
  startServer();
}

module.exports = app;
