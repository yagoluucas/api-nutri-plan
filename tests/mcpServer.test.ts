import test from "node:test";
import assert from "node:assert/strict";
import { randomBytes } from "node:crypto";
import express from "express";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { InMemoryTransport } from "@modelcontextprotocol/sdk/inMemory.js";
import { StreamableHTTPClientTransport } from "@modelcontextprotocol/sdk/client/streamableHttp.js";
import { proposta } from "../src/interfaces/mcp/tools.js";
import { montarPlano } from "../src/modules/mcp/plan.js";

process.env.REDIS_URL = "redis://127.0.0.1:6379/15";
const secret = randomBytes(32).toString("hex");
const item = { codigoAlimento: "A", quantidade: 2, medida: "Colher" };
const meal = { nome: "Teste", horario: "12:00", alimentos: [item] };
const food = {
  codigoAlimento: "A",
  nomeAlimento: "Teste",
  linkAlimento: "",
  grupo: null,
  marca: null,
  nutrientes: [],
  medidasCaseiras: [
    {
      nomeMedida: "Colher",
      total: 20,
      unidadeMedida: "g",
      tipoMedida: "Caseira" as const,
    },
  ],
};

test("rejeita publicação, identificadores, horários e quantidades inválidas", () => {
  for (const input of [
    { refeicoes: [] },
    { refeicoes: [meal], planoAtivo: true },
    { refeicoes: [meal], idPaciente: "x" },
    { refeicoes: [{ ...meal, horario: "24:00" }] },
    { refeicoes: [{ ...meal, alimentos: [{ ...item, quantidade: 0 }] }] },
  ]) {
    assert.equal(proposta.safeParse(input).success, false);
  }
});
test("usa medidas oficiais também nas substituições e consulta o mesmo código uma vez", async () => {
  let calls = 0;
  const plano = await montarPlano(
    { refeicoes: [{ ...meal, substituicao: { alimentos: [item] } }] },
    async () => {
      calls++;
      return food;
    },
  );
  assert.equal(calls, 1);
  assert.equal(
    plano.refeicoes[0].substituicao?.alimentos[0].medidaSelecionada.total,
    20,
  );
});
test("não inventa alimento ou medida e recusa ambiguidade", async () => {
  for (const value of [
    null,
    { ...food, medidasCaseiras: [] },
    {
      ...food,
      medidasCaseiras: [...food.medidasCaseiras, ...food.medidasCaseiras],
    },
  ]) {
    await assert.rejects(
      montarPlano({ refeicoes: [meal] }, async () => value),
      /medida/,
    );
  }
});
test("SDK real negocia o protocolo e não oferece escrita ao escopo de leitura", async (t) => {
  const { servidor } = await import("../src/modules/mcp/tools.js");
  const server = servidor("owner", ["foods:read"], secret, false);
  const [a, b] = InMemoryTransport.createLinkedPair();
  const client = new Client({ name: "teste", version: "1" });
  t.after(async () => {
    await client.close();
    await server.close();
  });
  await server.connect(a);
  await client.connect(b);
  assert.deepEqual((await client.listTools()).tools.map((x) => x.name).sort(), [
    "get_food_details",
    "health_check",
    "search_foods",
  ]);
  assert.equal(
    (await client.callTool({ name: "health_check", arguments: {} })).isError,
    undefined,
  );
  assert.equal(
    (await client.callTool({ name: "start_diet_context", arguments: {} }))
      .isError,
    true,
  );
});
test("desligado por padrão, bloqueado em produção e exige segredo dedicado", async () => {
  const { instalarMcp } = await import("../src/modules/mcp/http.js");
  assert.equal(instalarMcp(express(), {}), false);
  assert.throws(() =>
    instalarMcp(express(), {
      NODE_ENV: "production",
      MCP_MODE: "local",
      MCP_CONTEXT_SECRET: secret,
    }),
  );
  assert.throws(() =>
    instalarMcp(express(), {
      NODE_ENV: "test",
      MCP_MODE: "local",
      JWT_SECRET: secret,
      MCP_CONTEXT_SECRET: secret,
    }),
  );
  assert.throws(() =>
    instalarMcp(express(), {
      NODE_ENV: "test",
      MCP_MODE: "oauth",
      MCP_CONTEXT_SECRET: secret,
    }),
  );
});
test("OAuth rejeita token revogado, expirado, emissor, audiência ou usuário incorretos", async (t) => {
  const { configurarOAuth } = await import("../src/modules/mcp/oauth.js");
  const auth = configurarOAuth({
    MCP_RESOURCE: "https://api.example/mcp",
    MCP_ISSUER: "https://issuer.example",
    MCP_INTROSPECTION_URL: "https://issuer.example/check",
    MCP_CLIENT_ID: "test",
    MCP_CLIENT_SECRET: "test",
    MCP_SUBJECTS: JSON.stringify({ known: "a".repeat(24) }),
  });
  const valid = {
    active: true,
    iss: "https://issuer.example",
    aud: "https://api.example/mcp",
    exp: (Date.now() / 1000) | 0,
    sub: "known",
    scope: "foods:read",
    token_type: "Bearer",
  };
  valid.exp += 300;
  let body = {};
  t.mock.method(globalThis, "fetch", async () => Response.json(body));
  for (const change of [
    { active: false },
    { exp: 1 },
    { iss: "other" },
    { aud: "other" },
    { sub: "other" },
    { scope: "admin" },
  ]) {
    body = { ...valid, ...change };
    assert.equal(await auth.verificar("Bearer sample"), null);
  }
});
test("HTTP local rejeita origem externa e exige autenticação antes do protocolo", async (t) => {
  const { instalarMcp } = await import("../src/modules/mcp/http.js");
  const app = express();
  app.use(express.json());
  instalarMcp(app, {
    NODE_ENV: "test",
    MCP_MODE: "local",
    MCP_CONTEXT_SECRET: secret,
  });
  app.use(
    (
      _err: unknown,
      _req: express.Request,
      res: express.Response,
      _next: express.NextFunction,
    ) => {
      res.sendStatus(401);
    },
  );
  const listener = app.listen(0, "127.0.0.1");
  t.after(() => {
    listener.close();
  });
  await new Promise((resolve) => listener.once("listening", resolve));
  const addr = listener.address();
  assert.ok(addr && typeof addr !== "string");
  const url = new URL("http://127.0.0.1:" + addr.port + "/mcp");
  assert.equal(
    (
      await fetch(url, {
        method: "POST",
        headers: { origin: "https://other.example" },
      })
    ).status,
    403,
  );
  const client = new Client({ name: "test", version: "1" });
  await assert.rejects(
    client.connect(new StreamableHTTPClientTransport(url)),
    /401|Unauthorized|authorization|auth/i,
  );
});
