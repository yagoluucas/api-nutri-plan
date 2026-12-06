import type { z } from "zod";
import { IPlanoAlimentarSchema } from "../../interfaces/planoAlimentar/planoAlimentarInterfaces.js";
import type { proposta } from "../../interfaces/mcp/tools.js";
import { obterAlimento } from "../alimentos/catalogo.js";

type Plano = z.infer<typeof proposta>;
export class Aviso extends Error {}

export async function montarPlano(plano: Plano, buscar = obterAlimento) {
  const cache = new Map<string, Awaited<ReturnType<typeof buscar>>>();
  async function resolver(itens: Plano["refeicoes"][number]["alimentos"]) {
    const alimentos = [];
    for (const { codigoAlimento, quantidade, medida } of itens) {
      if (!cache.has(codigoAlimento)) {
        if (cache.size >= 60)
          throw new Aviso("Limite de 60 alimentos diferentes por plano.");
        cache.set(codigoAlimento, await buscar(codigoAlimento));
      }
      const opcoes = cache
        .get(codigoAlimento)
        ?.medidasCaseiras.filter((m) => m.nomeMedida === medida);
      if (opcoes?.length !== 1 || opcoes[0].total <= 0) {
        throw new Aviso(
          "Código ou medida ausente, inválida ou ambígua. Confira get_food_details.",
        );
      }
      alimentos.push({
        codigoAlimento,
        quantidade,
        medidaSelecionada: opcoes[0],
      });
    }
    return alimentos;
  }
  const refeicoes = [];
  for (const r of plano.refeicoes) {
    const sub = r.substituicao;
    refeicoes.push({
      ...r,
      alimentos: await resolver(r.alimentos),
      substituicao: sub && { ...sub, alimentos: await resolver(sub.alimentos) },
    });
  }
  return IPlanoAlimentarSchema.parse({ ...plano, refeicoes });
}
