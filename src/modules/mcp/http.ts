import type { Express, RequestHandler } from "express";
import express, { Router } from "express";
import { StreamableHTTPServerTransport } from "@modelcontextprotocol/sdk/server/streamableHttp.js";
import {
  mcpRateLimiter,
  writeRateLimiter,
} from "../../middlewares/rateLimit.js";
import {
  authMiddleware,
  setPrivateNoStoreHeaders,
} from "../../middlewares/auth.js";
import { IIdPacienteParamsSchema } from "../../interfaces/generalInterfaces.js";
import { contexto } from "../../interfaces/mcp/tools.js";
import { configurarOAuth, scopes } from "./oauth.js";
import { servidor } from "./tools.js";
import { autorizado, ler, listar } from "./drafts.js";
import { revogar, vincular } from "./context.js";
import { Aviso } from "./plan.js";

const review = Router();
review.use(authMiddleware);
review.delete("/contextos", async (req, res) => {
  await revogar(contexto.parse(req.body).ref, req.nutricionistaId!);
  res.sendStatus(204);
});
review.use("/pacientes/:idPaciente", async (req, res, next) => {
  const { idPaciente } = IIdPacienteParamsSchema.parse(req.params);
  await autorizado(req.nutricionistaId!, idPaciente);
  res.locals.patient = idPaciente;
  next();
});
const path = "/pacientes/:idPaciente";
review.post(path + "/contextos", async (req, res) => {
  await vincular(
    contexto.parse(req.body).ref,
    req.nutricionistaId!,
    res.locals.patient,
  );
  res.sendStatus(204);
});
review.get(path + "/rascunhos", async (req, res) => {
  res.json(await listar(req.nutricionistaId!, res.locals.patient));
});
review.post(path + "/revisar", async (req, res) => {
  res.json(
    await ler({
      owner: req.nutricionistaId!,
      patient: res.locals.patient,
      _id: contexto.parse(req.body).ref,
    }),
  );
});
review.use(((error: unknown, _req, res, next) => {
  if (error instanceof Aviso)
    return res
      .status(404)
      .json({ error: true, message: "Recurso indisponível." });
  next(error);
}) satisfies import("express").ErrorRequestHandler);

export function instalarMcp(app: Express, env = process.env) {
  const mode = env.MCP_MODE || "off";
  if (mode === "off") return false;
  const local = mode === "local";
  if (
    (!local && mode !== "oauth") ||
    !["development", "test"].includes(env.NODE_ENV ?? "")
  ) {
    throw new Error("MCP permitido somente em desenvolvimento/teste.");
  }
  const secret = env.MCP_CONTEXT_SECRET;
  if (
    !secret ||
    !/^[a-f0-9]{64}$/i.test(secret) ||
    [
      env.JWT_SECRET,
      env.JWT_REFRESH_SECRET,
      env.SEARCH_HASH_KEY,
      env.ENCRYPTION_KEY,
    ].includes(secret)
  ) {
    throw new Error("Gere uma chave MCP exclusiva de 32 bytes em hexadecimal.");
  }
  const oauth = local ? null : configurarOAuth(env);
  const metadata = "/.well-known/oauth-protected-resource/mcp";
  if (oauth)
    app.get(metadata, (_, res) => {
      res.json(oauth.metadata);
    });
  const guard: RequestHandler = (req, res, next) => {
    setPrivateNoStoreHeaders(res);
    const host = req.get("host");
    const allowed = local
      ? ["127.0.0.1", "::ffff:127.0.0.1", "::1"].includes(
          req.socket.remoteAddress ?? "",
        ) &&
        /^(127\.0\.0\.1|localhost)(:\d+)?$/.test(host ?? "") &&
        !req.get("forwarded") &&
        !req.get("x-forwarded-for")
      : host === new URL(oauth!.resource).host;
    const origin = req.get("origin");
    if (
      !allowed ||
      (origin && (!local || origin !== "http://" + host)) ||
      req.originalUrl.includes("?")
    )
      return res.sendStatus(403);
    next();
  };
  app.use("/mcp-ui", (_req, res, next) => {
    setPrivateNoStoreHeaders(res);
    res.set(
      "Content-Security-Policy",
      "default-src 'none'; script-src 'self'; style-src 'unsafe-inline'; connect-src 'self'; frame-ancestors 'none'; base-uri 'none'; form-action 'none'",
    );
    next();
  });
  app.get("/mcp-ui/mode", (_, res) => {
    res.json({ local });
  });
  app.use("/mcp-ui", express.static("public/mcp", { redirect: false }));
  app.use("/mcp-review", writeRateLimiter, review);
  const authorize: RequestHandler = oauth
    ? async (req, res, next) => {
        const principal = await oauth
          .verificar(req.get("authorization"))
          .catch(() => null);
        if (!principal) {
          res.set(
            "WWW-Authenticate",
            'Bearer resource_metadata="' +
              new URL(metadata, oauth.resource).href +
              '"',
          );
          return res.sendStatus(401);
        }
        req.nutricionistaId = principal.owner;
        res.locals.granted = principal.granted;
        next();
      }
    : authMiddleware;
  app.post("/mcp", guard, authorize, mcpRateLimiter, async (req, res) => {
    if (!req.is("application/json")) return res.sendStatus(415);
    if (
      !req.body ||
      Array.isArray(req.body) ||
      Buffer.byteLength(JSON.stringify(req.body)) > 65536
    )
      return res.sendStatus(400);
    const server = servidor(
      req.nutricionistaId!,
      local ? scopes : res.locals.granted,
      secret,
      local,
      oauth?.resource,
    );
    const transport = new StreamableHTTPServerTransport({
      sessionIdGenerator: undefined,
      enableJsonResponse: true,
    });
    res.once("close", () => {
      void server.close().catch(() => undefined);
    });
    try {
      await server.connect(transport);
      await transport.handleRequest(req, res, req.body);
    } catch {
      if (!res.headersSent) res.sendStatus(500);
      else res.end();
    }
  });
  app.all("/mcp", (_, res) => {
    res.set("Allow", "POST").sendStatus(405);
  });
  return local;
}
