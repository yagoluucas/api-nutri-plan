import Draft from "../../database/mcpDraft.js";
import Paciente from "../../database/paciente.js";
import { filtroPacienteAtivo } from "../pacientes/pacienteHelpers.js";
import {
  decryptJson,
  encryptJson,
  isAesGcmEncrypted,
} from "../../utils/encryption.js";
import {
  IPlanoAlimentarSchema,
  type IPlanoAlimentar,
} from "../../interfaces/planoAlimentar/planoAlimentarInterfaces.js";
import { pacienteDoContexto } from "./context.js";
import { Aviso } from "./plan.js";

export async function autorizado(owner: string, patient: string) {
  if (!(await Paciente.exists(filtroPacienteAtivo(patient, owner))))
    throw new Aviso("Paciente indisponível.");
}

export async function alvo(owner: string, conversation: string, ref: string) {
  const patient = await pacienteDoContexto(ref, owner, conversation);
  await autorizado(owner, patient);
  return { _id: ref, owner, patient };
}

type Alvo = Awaited<ReturnType<typeof alvo>>;
const aad = (a: Alvo, revision: number) =>
  `mcp:draft:${a.owner}:${a.patient}:${a._id}:${revision}`;

export async function gravar(a: Alvo, plano: IPlanoAlimentar, anterior = 0) {
  const revision = anterior + 1;
  const encrypted = encryptJson(plano, aad(a, revision));
  if (!anterior) {
    try {
      await Draft.create({ ...a, revision, encrypted });
    } catch (error) {
      if ((error as { code?: number }).code === 11000)
        throw new Aviso(
          "Já existe rascunho. Consulte a revisão antes de atualizar.",
        );
      throw error;
    }
  } else {
    const result = await Draft.updateOne(
      { ...a, revision: anterior },
      { $set: { revision, encrypted } },
    );
    if (!result.matchedCount)
      throw new Aviso(
        "Revisão desatualizada ou inexistente. Consulte o rascunho novamente.",
      );
  }
  return { revisao: revision, publicado: false };
}

export async function ler(a: Alvo) {
  const doc = await Draft.findOne(a).lean();
  if (!doc || !isAesGcmEncrypted(doc.encrypted))
    throw new Aviso("Rascunho indisponível.");
  const planoAlimentar = IPlanoAlimentarSchema.parse(
    decryptJson(doc.encrypted, aad(a, doc.revision)),
  );
  return { revisao: doc.revision, planoAlimentar };
}

export async function listar(owner: string, patient: string) {
  const docs = await Draft.find({ owner, patient })
    .sort({ updatedAt: -1 })
    .limit(50)
    .select("_id revision updatedAt")
    .lean();
  return docs.map((d) => ({
    ref: d._id,
    revisao: d.revision,
    atualizado: d.updatedAt,
  }));
}
