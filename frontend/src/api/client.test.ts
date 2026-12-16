import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import * as api from "./client";

function memoryStorage() {
  const data = new Map<string, string>();
  return {
    getItem: (k: string) => data.get(k) ?? null,
    setItem: (k: string, v: string) => void data.set(k, v),
    removeItem: (k: string) => void data.delete(k),
  };
}

function jsonResponse(status: number, body: unknown) {
  return new Response(JSON.stringify(body), {
    status,
    headers: { "Content-Type": "application/json" },
  });
}

describe("api client", () => {
  let fetchMock: ReturnType<typeof vi.fn>;
  let win: EventTarget;

  beforeEach(() => {
    win = new EventTarget();
    fetchMock = vi.fn();
    vi.stubGlobal("window", win);
    vi.stubGlobal("localStorage", memoryStorage());
    vi.stubGlobal("fetch", fetchMock);
  });

  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it("sends the session token on every request", async () => {
    api.setToken("abc123");
    fetchMock.mockResolvedValue(jsonResponse(200, []));

    await api.listarEntregas();
    await api.listarEstoque();

    for (const [, init] of fetchMock.mock.calls) {
      expect((init as RequestInit).headers).toMatchObject({ Authorization: "Bearer abc123" });
    }
  });

  it("clears the token and fires sessao-expirada on 401", async () => {
    api.setToken("expirado");
    fetchMock.mockResolvedValue(jsonResponse(401, { error: "Não autenticado" }));
    const listener = vi.fn();
    win.addEventListener(api.SESSAO_EXPIRADA_EVENT, listener);

    await expect(api.listarEntregas()).rejects.toThrow("Não autenticado");

    expect(listener).toHaveBeenCalledTimes(1);
    expect(api.getToken()).toBeNull();
  });

  it("does not treat a wrong password on login as an expired session", async () => {
    fetchMock.mockResolvedValue(jsonResponse(401, { error: "Senha incorreta" }));
    const listener = vi.fn();
    win.addEventListener(api.SESSAO_EXPIRADA_EVENT, listener);

    await expect(api.login("errada")).rejects.toThrow("Senha incorreta");

    expect(listener).not.toHaveBeenCalled();
  });
});
