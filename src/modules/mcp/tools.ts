import { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { z } from "zod";
import {
  atualizar,
  codigo,
  contexto,
  criar,
} from "../../interfaces/mcp/tools.js";
import { createMcpConversationKey } from "../../utils/mcpContext.js";
import { obterAlimento, pesquisarAlimentos } from "../alimentos/catalogo.js";
import { iniciar } from "./context.js";
import { alvo, gravar, ler } from "./drafts.js";
import { Aviso, montarPlano } from "./plan.js";

export function servidor(
  owner: string,
  granted: string[],
  secret: string,
  local: boolean,
  resource?: string,
) {
  const server = new McpServer(
    { name: "nutri-plan", version: "1.0.0" },
    { capabilities: {} },
  );
  function tool<S extends z.ZodObject>(
    name: string,
    description: string,
    schema: S,
    run: (input: z.output<S>, conversation: () => string) => Promise<unknown>,
    readOnlyHint = true,
  ) {
    server.registerTool(
      name,
      {
        description,
        inputSchema: schema as z.ZodObject,
        annotations: {
          readOnlyHint,
          destructiveHint: !readOnlyHint,
          openWorldHint: false,
        },
      },
      async (args, extra) => {
        try {
          const value = await run(schema.parse(args), () => {
            const sessionId =
              extra._meta?.["openai/session"] ??
              (local ? extra._meta?.["nutriplan/session"] : undefined);
            const key = createMcpConversationKey(
              { provider: local ? "local" : "openai", sessionId },
              secret,
            );
            if (!key.success)
              throw new Aviso("Identificador de conversa ausente ou inválido.");
            return key.data;
          });
          return {
            content: [{ type: "text" as const, text: JSON.stringify(value) }],
          };
        } catch (error) {
          return {
            isError: true,
            content: [
              {
                type: "text" as const,
                text:
                  error instanceof Aviso
                    ? error.message
                    : "Operação indisponível.",
              },
            ],
          };
        }
      },
    );
  }
  tool(
    "health_check",
    "Verifica a conexão autenticada.",
    z.strictObject({}),
    async () => ({ ok: true }),
  );
  if (granted.includes("foods:read")) {
    tool(
      "search_foods",
      "Busca por nome. Confirme ambiguidades antes de escolher.",
      z.strictObject({
        nome: z.string().trim().min(2).max(100),
        pagina: z.int().min(1).max(100).default(1),
      }),
      async ({ nome, pagina }) => {
        const rows = await pesquisarAlimentos(nome, pagina, 10);
        return { alimentos: rows.slice(0, 10), temMais: rows.length > 10 };
      },
    );
    tool(
      "get_food_details",
      "Consulta medidas e nutrientes cadastrados por código.",
      z.strictObject({ codigo }),
      async (input) => {
        const food = await obterAlimento(input.codigo);
        if (!food) throw new Aviso("Alimento indisponível.");
        return {
          codigoAlimento: food.codigoAlimento,
          nomeAlimento: food.nomeAlimento,
          medidas: food.medidasCaseiras,
          nutrientes: food.nutrientes,
        };
      },
    );
  }
  if (granted.includes("drafts:read")) {
    tool(
      "get_diet_plan_draft",
      "Consulta o rascunho da conversa.",
      contexto,
      async ({ ref }, key) => ler(await alvo(owner, key(), ref)),
    );
  }
  if (granted.includes("drafts:write") && granted.includes("foods:read")) {
    tool(
      "start_diet_context",
      "Inicia seleção. Vincule a referência na API autenticada do Nutri Plan.",
      z.strictObject({}),
      async (_, key) => {
        const result = await iniciar(owner, key());
        return {
          ...result,
          selecao: resource
            ? new URL("/mcp-ui/#ref=" + result.ref, resource).href
            : undefined,
        };
      },
      false,
    );
    async function salvar(
      input: z.infer<typeof criar>,
      key: () => string,
      revision?: number,
    ) {
      const conversation = key();
      await alvo(owner, conversation, input.ref);
      const plano = await montarPlano(input.plano);
      return gravar(
        await alvo(owner, conversation, input.ref),
        plano,
        revision,
      );
    }
    tool(
      "create_diet_plan_draft",
      "Cria um rascunho para revisão. Não inclua dados pessoais. Use medidas do catálogo.",
      criar,
      salvar,
      false,
    );
    tool(
      "update_diet_plan_draft",
      "Substitui o rascunho inteiro se a revisão coincidir. Nunca publica.",
      atualizar,
      (input, key) => salvar(input, key, input.revisao),
      false,
    );
  }
  return server;
}
