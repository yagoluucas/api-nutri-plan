import { getRedisClient } from "../../config/redis.js";
import { vinculo } from "../../interfaces/mcp/tools.js";
import { createMcpDietContextRequestRef } from "../../utils/mcpContext.js";
import { Aviso } from "./plan.js";

const key = (ref: string) => "mcp:context:" + ref;
const denied = () =>
  new Aviso(
    "Contexto indisponível. Verifique a seleção no Nutri Plan ou inicie outro contexto.",
  );

export async function iniciar(owner: string, conversation: string) {
  const result = createMcpDietContextRequestRef();
  if (!result.success) throw denied();
  const redis = await getRedisClient();
  const value = { owner, conversation, until: Date.now() + 8 * 3600_000 };
  if (
    !(await redis.set(key(result.data), JSON.stringify(value), {
      NX: true,
      EX: 600,
    }))
  )
    throw denied();
  return {
    ref: result.data,
    instrucao:
      "Vincule o paciente no Nutri Plan em até 10 minutos. Não envie dados pessoais ao chat.",
  };
}

// Compare-and-set evita que uma requisição atrasada recrie um vínculo revogado.
async function alterar(
  ref: string,
  owner: string,
  action: { bind: string } | { use: string } | "revoke",
) {
  const redis = await getRedisClient();
  const raw = await redis.get(key(ref));
  if (!raw) throw denied();
  const value = vinculo.parse(JSON.parse(raw));
  if (value.owner !== owner || value.until <= Date.now()) throw denied();
  if (action !== "revoke") {
    if ("bind" in action) {
      if (value.patient) throw denied();
      value.patient = action.bind;
    } else if (!value.patient || value.conversation !== action.use)
      throw denied();
  }
  const deadline = Math.min(value.until, Date.now() + 3600_000);
  const ok = await redis.eval(
    `
    if redis.call('GET',KEYS[1]) ~= ARGV[1] then return 0 end
    if ARGV[2] == '' then return redis.call('DEL',KEYS[1]) end
    redis.call('SET',KEYS[1],ARGV[2],'PXAT',ARGV[3])
    return 1`,
    {
      keys: [key(ref)],
      arguments: [
        raw,
        action === "revoke" ? "" : JSON.stringify(value),
        String(deadline),
      ],
    },
  );
  if (ok !== 1) throw denied();
  return value.patient;
}
export const vincular = (ref: string, owner: string, patient: string) =>
  alterar(ref, owner, { bind: patient });
export const revogar = (ref: string, owner: string) =>
  alterar(ref, owner, "revoke");
export async function pacienteDoContexto(
  ref: string,
  owner: string,
  conversation: string,
) {
  const patient = await alterar(ref, owner, { use: conversation });
  if (!patient) throw denied();
  return patient;
}
