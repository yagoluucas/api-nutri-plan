"use strict";
const el = (id) => document.getElementById(id);
const value = (id) => el(id).value.trim();
let token,
  snapshot,
  session,
  pending = false;
const status = (text) => {
  el("status").textContent = text;
};
function reset() {
  snapshot = undefined;
  el("preview").textContent = "";
  el("save").disabled = true;
}
function options(id, rows) {
  el(id).replaceChildren(...rows.map(([key, label]) => new Option(label, key)));
}
function action(id, fn) {
  el(id).onclick = async () => {
    if (pending) return;
    pending = true;
    document.body.inert = true;
    try {
      await fn();
    } catch (e) {
      status(e.message || "Falha na operação.");
    } finally {
      document.body.inert = false;
      pending = false;
    }
  };
}
async function api(path, body, method = body ? "POST" : "GET") {
  const response = await fetch(path, {
    method,
    cache: "no-store",
    redirect: "error",
    headers: {
      Accept: "application/json, text/event-stream",
      "Content-Type": "application/json",
      ...(token ? { Authorization: token } : {}),
    },
    body: body && JSON.stringify(body),
  });
  if (!response.ok)
    throw Error(
      "Operação recusada (" +
        response.status +
        "). Confira sessão, paciente e referência.",
    );
  if (path === "/auth/login") token = response.headers.get("Authorization");
  return [202, 204].includes(response.status) ? null : response.json();
}
function patient() {
  if (!value("patient")) throw Error("Selecione um paciente.");
  return "/pacientes/" + encodeURIComponent(value("patient"));
}
const review = () => "/mcp-review" + patient();
const label = () => el("patient").selectedOptions[0].text;
const fragment = new URLSearchParams(location.hash.slice(1)).get("ref");
history.replaceState(null, "", location.pathname);
if (/^mcr_[\w-]{22}$/.test(fragment)) el("ref").value = fragment;
action("enter", async () => {
  const senha = el("password").value;
  el("password").value = "";
  await api("/auth/login", { email: value("email"), senha });
  const { pacientes } = await api("/pacientes");
  options("patient", [
    ["", "Selecione…"],
    ...pacientes.map((p) => [
      p.id,
      p.nome + " " + p.sobrenome + " · " + p.id.slice(-6),
    ]),
  ]);
  el("demo").hidden = !(await api("/mcp-ui/mode")).local;
  el("login").hidden = true;
  el("workspace").hidden = false;
  status(
    "Selecione o paciente. Para testar sem ChatGPT, abra a seção de teste local.",
  );
});
action("logout", async () => {
  await api("/auth/logout", {});
  token = undefined;
  location.reload();
});
el("patient").onchange = () => {
  reset();
  options("draft", []);
};
el("draft").onchange = reset;
action("bind", async () => {
  const path = review();
  if (!confirm("Vincular esta conversa a " + label() + "?")) return;
  await api(path + "/contextos", { ref: value("ref") });
  status("Paciente vinculado. A conversa já pode criar o rascunho.");
});
action("revoke", async () => {
  await api("/mcp-review/contextos", { ref: value("ref") }, "DELETE");
  reset();
  status("Vínculo revogado. O rascunho continua disponível para revisão.");
});
action("list", async () => {
  reset();
  const rows = await api(review() + "/rascunhos");
  options(
    "draft",
    rows.map((r) => [
      r.ref,
      new Date(r.atualizado).toLocaleString() +
        " · versão " +
        r.revisao +
        " · " +
        r.ref.slice(-6),
    ]),
  );
  status(rows.length + " rascunho(s) encontrado(s).");
});
action("read", async () => {
  reset();
  const ref = value("draft");
  const result = await api(review() + "/revisar", { ref });
  const names = new Map();
  for (const meal of result.planoAlimentar.refeicoes) {
    for (const food of [
      ...meal.alimentos,
      ...(meal.substituicao?.alimentos ?? []),
    ]) {
      const code = food.codigoAlimento;
      if (!names.has(code))
        names.set(
          code,
          (await api("/alimentos?foodCode=" + encodeURIComponent(code)))
            .alimentos[0].nomeAlimento,
        );
    }
  }
  el("preview").textContent =
    label() +
    " · versão " +
    result.revisao +
    "\n\n" +
    Array.from(names, ([k, v]) => k + " — " + v).join("\n") +
    "\n\n" +
    JSON.stringify(result.planoAlimentar, null, 2);
  snapshot = { ref, result, patient: patient() };
  el("save").disabled = false;
  status("Confira todos os itens antes de aprovar.");
});
action("save", async () => {
  const s = snapshot;
  if (!s || s.patient !== patient() || s.ref !== value("draft")) return;
  if (
    !confirm(
      "Criar um novo plano ATIVO para " +
        label() +
        " com a versão " +
        s.result.revisao +
        "?",
    )
  )
    return;
  reset();
  const latest = await api(review() + "/revisar", { ref: s.ref });
  if (JSON.stringify(latest) !== JSON.stringify(s.result))
    throw Error("A versão mudou. Revise novamente.");
  await api(s.patient + "/planos-alimentares", {
    planoAlimentar: { ...s.result.planoAlimentar, planoAtivo: true },
  });
  status("Plano criado no Nutri Plan.");
});
async function call(name, args) {
  const r = await api("/mcp", {
    jsonrpc: "2.0",
    id: crypto.randomUUID(),
    method: "tools/call",
    params: { name, arguments: args, _meta: { "nutriplan/session": session } },
  });
  if (r.error || r.result.isError)
    throw Error(
      "A ferramenta recusou a operação. Confira a conversa, o vínculo e os dados.",
    );
  return JSON.parse(r.result.content[0].text);
}
action("start", async () => {
  session = crypto.randomUUID();
  await api("/mcp", {
    jsonrpc: "2.0",
    id: 1,
    method: "initialize",
    params: {
      protocolVersion: "2025-03-26",
      capabilities: {},
      clientInfo: { name: "nutri-local", version: "1" },
    },
  });
  await api("/mcp", { jsonrpc: "2.0", method: "notifications/initialized" });
  el("ref").value = (await call("start_diet_context", {})).ref;
  status(
    "Referência preenchida. Vincule o paciente acima. Mantenha esta aba aberta.",
  );
});
el("food").onchange = () => options("measure", []);
action("search", async () => {
  options("measure", []);
  const r = await call("search_foods", { nome: value("query") });
  options(
    "food",
    r.alimentos.map((f) => [
      f.codigoAlimento,
      f.nomeAlimento + " · " + f.codigoAlimento,
    ]),
  );
  status("Escolha um alimento e consulte as medidas.");
});
action("details", async () => {
  const r = await call("get_food_details", { codigo: value("food") });
  options(
    "measure",
    r.medidas.map((m) => [
      m.nomeMedida,
      m.nomeMedida + " · " + m.total + " " + m.unidadeMedida,
    ]),
  );
  status("Confira medida e quantidade.");
});
action("create", async () => {
  await call("create_diet_plan_draft", {
    ref: value("ref"),
    plano: {
      tituloPlano: "Teste MCP",
      refeicoes: [
        {
          nome: "Almoço",
          horario: "12:00",
          alimentos: [
            {
              codigoAlimento: value("food"),
              medida: value("measure"),
              quantidade: Number(value("qty")),
            },
          ],
        },
      ],
    },
  });
  status("Rascunho salvo. Carregue os rascunhos para revisar.");
});
