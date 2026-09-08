import { describe, expect, it } from "vitest";
import { formatLocalDate, formatShortDatePtBR, formatLongDatePtBR, dayBadgeLabel, agendaGroupLabel, addDaysLocal, todayLocal, parseServerDate, formatRelativeDateTimePtBR } from "./date";

describe("formatLocalDate", () => {
  it("formats using local calendar fields, not UTC", () => {
    const d = new Date(2026, 0, 5, 23, 30);
    expect(formatLocalDate(d)).toBe("2026-01-05");
  });

  it("pads single-digit month and day", () => {
    const d = new Date(2026, 2, 4);
    expect(formatLocalDate(d)).toBe("2026-03-04");
  });
});

describe("formatShortDatePtBR", () => {
  it("formats dd/mm", () => {
    expect(formatShortDatePtBR("2026-08-04")).toBe("04/08");
  });
  it("formats dd/mm/yyyy when withYear is true", () => {
    expect(formatShortDatePtBR("2026-08-04", true)).toBe("04/08/2026");
  });
});

describe("formatLongDatePtBR", () => {
  it("formats weekday + day + month in pt-BR", () => {
    expect(formatLongDatePtBR("2026-08-04")).toBe("terça-feira, 4 de agosto");
  });
});

describe("dayBadgeLabel / agendaGroupLabel", () => {
  it("labels today and tomorrow specially", () => {
    const hoje = todayLocal();
    const amanha = addDaysLocal(new Date(), 1);
    expect(dayBadgeLabel(hoje)).toBe("HOJE");
    expect(dayBadgeLabel(amanha)).toBe("AMANHÃ");
    expect(agendaGroupLabel(hoje)).toBe(`Hoje, ${formatShortDatePtBR(hoje)}`);
    expect(agendaGroupLabel(amanha)).toBe(`Amanhã, ${formatShortDatePtBR(amanha)}`);
  });

  it("falls back to a plain date badge and a spelled-out weekday group label further out", () => {
    const future = addDaysLocal(new Date(), 30);
    const expectedWeekday = new Date(future + "T12:00:00").toLocaleDateString("pt-BR", {
      weekday: "long",
    });
    const capitalized = expectedWeekday.charAt(0).toUpperCase() + expectedWeekday.slice(1);
    expect(dayBadgeLabel(future)).toBe(formatShortDatePtBR(future));
    expect(agendaGroupLabel(future)).toBe(`${capitalized}, ${formatShortDatePtBR(future)}`);
  });
});

describe("parseServerDate", () => {
  it("reads the bare SQLite timestamp as UTC, not local time", () => {
    expect(parseServerDate("2026-08-05 00:22:59")?.toISOString()).toBe(
      "2026-08-05T00:22:59.000Z",
    );
  });

  it("keeps ISO strings with an explicit zone intact", () => {
    expect(parseServerDate("2026-08-05T00:22:59.000Z")?.toISOString()).toBe(
      "2026-08-05T00:22:59.000Z",
    );
    expect(parseServerDate("2026-08-04T21:22:59-03:00")?.toISOString()).toBe(
      "2026-08-05T00:22:59.000Z",
    );
  });

  it("returns null for empty or invalid values", () => {
    expect(parseServerDate("")).toBeNull();
    expect(parseServerDate("nao e uma data")).toBeNull();
  });
});

describe("formatRelativeDateTimePtBR", () => {
  const at = (iso: string) => new Date(iso);

  it("shows the local time of a UTC timestamp", () => {
    // 2026-08-05T00:22:59Z -> 04/08 21:22 em Brasília (UTC-3)
    const d = parseServerDate("2026-08-05 00:22:59")!;
    const expected = `${String(d.getDate()).padStart(2, "0")}/08 ${String(
      d.getHours(),
    ).padStart(2, "0")}:22`;
    expect(formatRelativeDateTimePtBR("2026-08-05 00:22:59", at("2026-09-08T12:00:00Z"))).toBe(
      expected,
    );
  });

  it("labels today and yesterday", () => {
    const now = new Date(2026, 8, 8, 15, 0);
    const hoje = new Date(2026, 8, 8, 9, 5).toISOString();
    const ontem = new Date(2026, 8, 7, 23, 40).toISOString();
    expect(formatRelativeDateTimePtBR(hoje, now)).toBe("Hoje 09:05");
    expect(formatRelativeDateTimePtBR(ontem, now)).toBe("Ontem 23:40");
  });

  it("includes the year when the entry is from another year", () => {
    const now = new Date(2026, 8, 8, 15, 0);
    const antigo = new Date(2025, 11, 31, 10, 30).toISOString();
    expect(formatRelativeDateTimePtBR(antigo, now)).toBe("31/12/2025 10:30");
  });

  it("falls back to a dash for an unparseable value", () => {
    expect(formatRelativeDateTimePtBR("")).toBe("—");
  });
});
