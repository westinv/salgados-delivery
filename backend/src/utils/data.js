// utils/data.js - Datas no fuso do negócio
//
// O Worker roda em UTC. Datas calculadas com new Date() local ficariam um dia à
// frente depois das 21h, então tudo que depende de "hoje" passa por aqui.

const FUSO_NEGOCIO = "America/Sao_Paulo";

// Data no formato YYYY-MM-DD no fuso do negócio ("en-CA" já entrega nesse formato).
function dataLocalNegocio(quando = new Date()) {
  return quando.toLocaleDateString("en-CA", { timeZone: FUSO_NEGOCIO });
}

// Data/hora cadastrada (YYYY-MM-DD + HH:MM) interpretada como horário de Brasília.
function dataHoraBrasilia(data, horario) {
  return new Date(`${data}T${horario}:00-03:00`);
}

// Momento em que o aviso da Alexa deve tocar.
function momentoDoAviso(registro) {
  const antecedencia = registro.antecedencia_minutos || 30;
  return new Date(
    dataHoraBrasilia(registro.data, registro.horario).getTime() -
      antecedencia * 60 * 1000,
  );
}

module.exports = {
  FUSO_NEGOCIO,
  dataLocalNegocio,
  dataHoraBrasilia,
  momentoDoAviso,
};
