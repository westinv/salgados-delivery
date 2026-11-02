// services/alexa.js - Envio de anúncios pela Voice Monkey
//
// Diferente da versão Express, não existe fila em memória: no Worker cada
// execução é independente. O espaçamento entre anúncios fica com quem chama
// (o scheduler espera entre um envio e outro).
const { tokens } = require("../../database");

const VOICE_MONKEY_URL = "https://api-v2.voicemonkey.io/announcement";

// A configuração é salva como "TOKEN:DEVICE1,DEVICE2".
function lerConfiguracao(tokenData) {
  const raw = tokenData?.access_token || "";
  const colonIndex = raw.indexOf(":");
  if (colonIndex === -1) return { token: "", devices: [] };

  return {
    token: raw.substring(0, colonIndex),
    devices: raw
      .substring(colonIndex + 1)
      .split(",")
      .map((d) => d.trim())
      .filter(Boolean),
  };
}

async function postarAnuncio(token, device, text) {
  const res = await fetch(VOICE_MONKEY_URL, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ token, device, text }),
  });
  // A Voice Monkey pode responder 200 com {"success": false, ...} no corpo,
  // então o status HTTP sozinho não garante que a Alexa vai falar.
  const resposta = await res.text();
  console.log(`Voice Monkey (${device}): HTTP ${res.status} ${resposta.slice(0, 300)}`);

  let corpo = null;
  try {
    corpo = JSON.parse(resposta);
  } catch {}

  if (!res.ok || corpo?.success === false) {
    throw new Error(
      corpo?.message || corpo?.error || `Voice Monkey respondeu ${res.status}`,
    );
  }
}

/**
 * Envia o anúncio para todos os aparelhos configurados.
 * @param {string} texto O texto a ser falado pela Alexa
 * @param {number} repetir Quantas vezes repetir o texto no mesmo anúncio
 */
async function enviarAnuncio(texto, repetir = 3) {
  try {
    const { token, devices } = lerConfiguracao(await tokens.obter());

    if (!token || devices.length === 0) {
      console.warn("Voice Monkey não configurado, anúncio ignorado.");
      return { sent: 0, total: 0, error: "Voice Monkey não configurado." };
    }

    const textoRepetido = Array(repetir).fill(texto).join(". . . ");
    console.log(`Enviando anúncio para ${devices.length} Alexa(s):`, texto, `(${repetir}x)`);

    const resultados = await Promise.allSettled(
      devices.map((device) => postarAnuncio(token, device, textoRepetido)),
    );

    const erros = resultados.filter((r) => r.status === "rejected");
    if (erros.length === devices.length) {
      const detalhe = erros[0].reason?.message;
      console.error("Erro ao enviar anúncio via Voice Monkey:", detalhe);
      return {
        sent: 0,
        total: devices.length,
        error:
          detalhe ||
          "Voice Monkey recusou o anúncio. Verifique o token e o(s) aparelho(s).",
      };
    }

    console.log(`Anúncio enviado com sucesso para ${devices.length - erros.length}/${devices.length} dispositivo(s)`);
    return { sent: devices.length - erros.length, total: devices.length };
  } catch (error) {
    console.error("Erro inesperado na execução do anúncio:", error);
    return { sent: 0, total: 0, error: error.message };
  }
}

module.exports = { enviarAnuncio, lerConfiguracao, postarAnuncio };
