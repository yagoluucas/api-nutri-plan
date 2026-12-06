import test from "node:test";
import assert from "node:assert/strict";
import { randomBytes } from "node:crypto";
import { once } from "node:events";
import express from "express";
import mongoose from "mongoose";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { StreamableHTTPClientTransport } from "@modelcontextprotocol/sdk/client/streamableHttp.js";
import { configureSecurityEnvironment } from "./environment.js";
import Nutricionista from "../../src/database/nutricionista.js";
import Paciente from "../../src/database/paciente.js";
import Draft from "../../src/database/mcpDraft.js";
import Plano from "../../src/database/planoAlimentar.js";
import { Alimento } from "../../src/database/alimento.js";
import { criarSessao } from "../../src/modules/auth/sessionService.js";

test("MCP HTTP, Redis e MongoDB descartáveis: autorização, revisão e revogação", async (t) => {
  configureSecurityEnvironment();
  const dbName = "nutri_security_" + randomBytes(8).toString("hex");
  Object.assign(process.env, {
    MONGO_DB_DATABASE_NAME: dbName,
    REDIS_URL: "redis://127.0.0.1:6379/14",
    MCP_MODE: "local",
    MCP_CONTEXT_SECRET: randomBytes(32).toString("hex"),
  });
  const { instalarMcp } = await import("../../src/modules/mcp/http.js");
  const { getRedisClient } = await import("../../src/config/redis.js");
  await mongoose.connect("mongodb://127.0.0.1:27017", {
    dbName,
    serverSelectionTimeoutMS: 5000,
  });
  t.after(async () => {
    assert.equal(mongoose.connection.name, dbName);
    await mongoose.connection.dropDatabase();
    await mongoose.disconnect();
  });
  const redis = await getRedisClient();
  t.after(async () => {
    await redis.quit();
  });
  const app = express();
  app.use(express.json());
  instalarMcp(app);
  const listener = app.listen(0, "127.0.0.1");
  t.after(() => {
    listener.close();
  });
  await once(listener, "listening");
  const addr = listener.address();
  assert.ok(addr && typeof addr !== "string");
  const base = "http://127.0.0.1:" + addr.port;
  async function user(suffix: string) {
    const owner = await Nutricionista.create({
      nome: "Teste",
      sobrenome: suffix,
      email: suffix + "@example.org",
      crn: "TEST-" + suffix,
      dataNascimento: "1990-01-01",
      senha: "Ficticia#123",
    });
    const patient = await Paciente.create({
      idNutricionista: String(owner._id),
      nome: "Paciente",
      sobrenome: suffix,
      sexo: "Outro",
      observacoes: "privado",
    });
    const headers = {
      Authorization:
        "Bearer " + (await criarSessao(String(owner._id))).accessToken,
    };
    const client = new Client({ name: "test", version: "1" });
    await client.connect(
      new StreamableHTTPClientTransport(new URL(base + "/mcp"), {
        requestInit: { headers },
      }),
    );
    t.after(async () => {
      await client.close();
    });
    return {
      patient: String(patient._id),
      call: (name: string, args: Record<string, unknown>, session = "one") =>
        client.callTool({
          name,
          arguments: args,
          _meta: { "nutriplan/session": session },
        }),
      post: (path: string, ref: string, method = "POST") =>
        fetch(base + "/mcp-review" + path, {
          method,
          headers: { ...headers, "Content-Type": "application/json" },
          body: JSON.stringify({ ref }),
        }),
    };
  }
  const a = await user("alpha"),
    b = await user("beta");
  await Alimento.create({
    codigoAlimento: "A",
    nomeAlimento: "Arroz",
    linkAlimento: "https://example.org",
    medidasCaseiras: [
      {
        nomeMedida: "Colher",
        total: 20,
        unidadeMedida: "g",
        tipoMedida: "Caseira",
      },
    ],
  });
  function read(result: Awaited<ReturnType<typeof a.call>>) {
    assert.ok(!result.isError);
    const content = result.content;
    assert.ok(Array.isArray(content));
    return JSON.parse(content[0].text);
  }
  assert.equal(
    read(await a.call("search_foods", { nome: "arroz" })).alimentos[0]
      .codigoAlimento,
    "A",
  );
  assert.equal(
    read(await a.call("get_food_details", { codigo: "A" })).medidas[0].total,
    20,
  );
  const { ref } = read(await a.call("start_diet_context", {}));
  const path = "/pacientes/" + a.patient;
  const plano = {
    refeicoes: [
      {
        nome: "Exemplo",
        horario: "12:00",
        alimentos: [{ codigoAlimento: "A", medida: "Colher", quantidade: 2 }],
      },
    ],
  };
  const create = "create_diet_plan_draft",
    get = "get_diet_plan_draft",
    update = "update_diet_plan_draft";
  assert.equal((await a.call(create, { ref, plano })).isError, true);
  assert.equal(
    (await b.post("/pacientes/" + b.patient + "/contextos", ref)).status,
    404,
  );
  assert.equal(
    (await a.post("/pacientes/" + b.patient + "/contextos", ref)).status,
    404,
  );
  assert.equal((await a.post(path + "/contextos", ref)).status, 204);
  assert.equal((await a.post(path + "/contextos", ref)).status, 404);
  assert.equal(read(await a.call(create, { ref, plano })).revisao, 1);
  assert.equal((await a.call(create, { ref, plano })).isError, true);
  assert.equal((await b.call(get, { ref })).isError, true);
  assert.equal((await a.call(get, { ref }, "two")).isError, true);
  assert.equal((await b.post(path + "/revisar", ref)).status, 404);
  const changes = await Promise.all(
    [1, 2].map(() => a.call(update, { ref, plano, revisao: 1 })),
  );
  assert.equal(changes.filter((r) => !r.isError).length, 1);
  const result = read(await a.call(get, { ref }));
  assert.equal(result.revisao, 2);
  assert.ok(!JSON.stringify(result).includes(a.patient));
  assert.match((await Draft.findById(ref))!.encrypted, /^v1\.gcm\./);
  assert.equal(await Plano.countDocuments(), 0);
  assert.equal((await a.post("/contextos", ref, "DELETE")).status, 204);
  assert.equal((await a.call(get, { ref })).isError, true);
  assert.equal((await a.post(path + "/revisar", ref)).status, 200);
  const other = read(await a.call("start_diet_context", {})).ref;
  await a.post(path + "/contextos", other);
  await redis.del("mcp:context:" + other);
  assert.equal((await a.call(create, { ref: other, plano })).isError, true);
});
