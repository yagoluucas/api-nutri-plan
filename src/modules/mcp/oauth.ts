import { z } from "zod";
import { conectarAoBancoDeDados } from "../../database/conexaoAoBanco.js";
import Nutricionista from "../../database/nutricionista.js";

const https = z.url().refine((s) => {
  const u = new URL(s);
  return (
    u.protocol === "https:" &&
    !u.username &&
    !u.password &&
    !u.search &&
    !u.hash
  );
});
const settings = z.object({
  MCP_RESOURCE: https.refine((s) => new URL(s).pathname === "/mcp"),
  MCP_ISSUER: https,
  MCP_INTROSPECTION_URL: https,
  MCP_CLIENT_ID: z.string().min(1),
  MCP_CLIENT_SECRET: z.string().min(1),
  MCP_SUBJECTS: z
    .string()
    .transform((s, ctx) => {
      try {
        return JSON.parse(s) as unknown;
      } catch {
        ctx.addIssue({ code: "custom", message: "JSON inválido" });
        return z.NEVER;
      }
    })
    .pipe(z.record(z.string().min(1), z.string().regex(/^[a-f0-9]{24}$/))),
});
const claims = z.object({
  active: z.literal(true),
  iss: z.string(),
  sub: z.string().min(1),
  aud: z.union([z.string(), z.array(z.string())]),
  exp: z.int(),
  nbf: z.int().optional(),
  scope: z.string(),
  token_type: z.string().regex(/^Bearer$/i),
});
export const scopes = ["foods:read", "drafts:read", "drafts:write"];
export function configurarOAuth(env: NodeJS.ProcessEnv) {
  const parsed = settings.safeParse(env);
  if (!parsed.success)
    throw new Error("Configuração OAuth MCP incompleta ou inválida.");
  const config = parsed.data;
  const credentials = new URLSearchParams({
    id: config.MCP_CLIENT_ID,
    secret: config.MCP_CLIENT_SECRET,
  });
  const basic = Buffer.from(
    credentials.toString().slice(3).replace("&secret=", ":"),
  ).toString("base64");
  return {
    resource: config.MCP_RESOURCE,
    metadata: {
      resource: config.MCP_RESOURCE,
      authorization_servers: [config.MCP_ISSUER],
      scopes_supported: scopes,
    },
    async verificar(header?: string) {
      const token = /^Bearer ([A-Za-z0-9._~+/-]+=*)$/i.exec(header ?? "")?.[1];
      if (!token || token.length > 8192) return null;
      const response = await fetch(config.MCP_INTROSPECTION_URL, {
        method: "POST",
        redirect: "error",
        signal: AbortSignal.timeout(4000),
        headers: {
          Authorization: "Basic " + basic,
          Accept: "application/json",
        },
        body: new URLSearchParams({ token, token_type_hint: "access_token" }),
      });
      if (!response.ok) return null;
      const result = claims.safeParse(await response.json());
      if (!result.success) return null;
      const c = result.data;
      const now = Math.floor(Date.now() / 1000);
      if (
        c.iss !== config.MCP_ISSUER ||
        c.exp <= now ||
        (c.nbf ?? 0) > now ||
        ![c.aud].flat().includes(config.MCP_RESOURCE) ||
        !Object.hasOwn(config.MCP_SUBJECTS, c.sub)
      )
        return null;
      const owner = config.MCP_SUBJECTS[c.sub];
      const granted = scopes.filter((scope) =>
        c.scope.split(" ").includes(scope),
      );
      if (!granted.length) return null;
      await conectarAoBancoDeDados();
      return (await Nutricionista.exists({
        _id: owner,
        archivedAt: { $exists: false },
      }))
        ? { owner, granted }
        : null;
    },
  };
}
