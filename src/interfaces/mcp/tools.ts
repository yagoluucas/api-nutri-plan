import { z } from "zod";
import {
  IAlimentoPlanoAlimentarSchema,
  IPlanoAlimentarSchema,
  IRefeicaoPlanoAlimentarSchema,
  ISubstituicaoPlanoAlimentarSchema,
} from "../planoAlimentar/planoAlimentarInterfaces.js";
import {
  IMcpConversationKeySchema,
  IMcpDietContextRequestRefSchema as ref,
} from "./mcpDietContextInterfaces.js";

export const codigo = z.string().trim().min(1).max(80);
export const contexto = z.strictObject({ ref });
export const revisao = z.int().positive();
const texto = z.string().max(1500).optional();
const item = IAlimentoPlanoAlimentarSchema.pick({ quantidade: true })
  .extend({
    codigoAlimento: codigo,
    medida: z
      .string()
      .trim()
      .min(1)
      .max(120)
      .describe("Nome exato da medida no catálogo"),
  })
  .strict();
const alimentos = z.array(item).min(1).max(20);
const refeicao = IRefeicaoPlanoAlimentarSchema.extend({
  observacoes: texto,
  alimentos,
  substituicao: ISubstituicaoPlanoAlimentarSchema.extend({
    alimentos,
    observacoes: texto,
  })
    .strict()
    .optional(),
}).strict();
export const proposta = IPlanoAlimentarSchema.extend({
  tituloPlano: z.string().max(120).optional(),
  objetivoDoPlano: texto,
  observacoesGerais: texto,
  refeicoes: z.array(refeicao).min(1).max(12),
}).strict();
export const criar = contexto.extend({ plano: proposta });
export const atualizar = criar.extend({ revisao });
export const vinculo = z.strictObject({
  owner: z.string().min(1),
  conversation: IMcpConversationKeySchema,
  patient: z.string().optional(),
  until: z.number(),
});
