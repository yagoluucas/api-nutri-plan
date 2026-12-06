import mongoose from "mongoose";

// Coleção separada. Nenhum endpoint de planos publicados consulta estes documentos.
const schema = new mongoose.Schema(
  {
    _id: { type: String, required: true },
    owner: { type: String, required: true },
    patient: { type: String, required: true },
    revision: { type: Number, required: true },
    encrypted: { type: String, required: true },
  },
  { timestamps: true, collection: "mcp_drafts" },
);
schema.index({ owner: 1, patient: 1, updatedAt: -1 });
export default mongoose.model("McpDraft", schema);
