# Teste do MCP no Nutri Plan

O modo padrão é desligado. Os dois modos experimentais recusam NODE_ENV=production. Rode a API a partir da raiz do repositório, com Node 22.12+ ou 24, Redis e MongoDB de desenvolvimento, uma conta de teste, um paciente fictício e pelo menos um alimento com medida cadastrada.

## Testar sem ChatGPT

1. Execute `npm ci`, `npm run build` e `npm test`.
2. No .env de desenvolvimento, defina `MCP_MODE=local`. Gere um segredo com `node -e "console.log(require('node:crypto').randomBytes(32).toString('hex'))"` e coloque o resultado em `MCP_CONTEXT_SECRET`. Não reutilize outra chave.
3. Acrescente `http://127.0.0.1:5000` a CORS_ORIGINS, preservando as origens existentes separadas por vírgula. Ajuste a porta se necessário. Rode `npm run dev`. No modo local, toda a API escuta somente em 127.0.0.1. Não publique este modo por túnel ou proxy.
4. Abra http://127.0.0.1:5000/mcp-ui/ e entre com a conta de teste. Selecione um paciente. Abra **Testar localmente sem ChatGPT**, inicie a conversa e clique em **Vincular conversa**. Mantenha a aba aberta.
5. Pesquise um alimento, consulte medidas, escolha a quantidade e crie o exemplo. A tela chama o servidor MCP por HTTP. Não há geração por IA neste teste.
6. Carregue os rascunhos e revise. Pare aqui para testar sem criar um plano ativo. A aprovação chama a rota REST de cadastro existente e grava um plano ativo no banco de desenvolvimento. Cada aprovação é um novo cadastro. Se a conexão cair durante a aprovação, confira o cadastro antes de repetir.
7. Revogue o vínculo e encerre a sessão. Se o acesso expirar, entre novamente. Os rascunhos continuam disponíveis pela tela, que lista os 50 mais recentes por paciente. Para desligar, restaure MCP_MODE=off e reinicie.

O Inspector pode usar Streamable HTTP em /mcp com Authorization Bearer do login local, via proxy do Inspector sem Origin externo. Para ferramentas de contexto envie um identificador estável por conversa em params._meta["nutriplan/session"]. Nunca cole tokens na conversa.

## Integração externa em homologação

O modo oauth implementa o servidor de recursos. Requer um provedor OAuth externo com autorização por código, PKCE S256, descoberta, registro de cliente compatível e revogação. Não há provedor contratado ou configurado neste repositório. O JWT do site continua exclusivo da revisão nesse modo.

- Configure HTTPS, proxy confiável, CORS com a origem exata da tela, MCP_MODE=oauth e o segredo dedicado. Preserve o Host público. Não registre Authorization, corpos ou fragmentos.
- MCP_RESOURCE é a URL HTTPS completa terminada em /mcp. MCP_ISSUER identifica o emissor. MCP_INTROSPECTION_URL é o endpoint HTTPS confiável de introspecção. MCP_CLIENT_ID e MCP_CLIENT_SECRET autenticam a API nesse endpoint via Basic.
- MCP_SUBJECTS é um objeto JSON que associa o sub do emissor ao ID interno de cada nutricionista autorizado. Confira cada associação. Não há associação automática por e-mail.
- A introspecção deve retornar active, iss, sub, aud, exp, token_type Bearer e scope. O servidor consulta a cada requisição. O provedor deve aceitar apenas tokens de acesso destinados a esse recurso. Escopos: foods:read, drafts:read e drafts:write. Escrita exige também leitura do catálogo. A descoberta está em /.well-known/oauth-protected-resource/mcp.
- Cadastre /mcp no cliente compatível. Valide OAuth, revogação e envio de _meta["openai/session"] antes de considerar a integração pronta. Sem essa informação, o contexto é recusado. O identificador é fornecido pelo cliente e não substitui autenticação.
- start_diet_context devolve o link de seleção. Só vincule solicitações iniciadas por você. O login do site deve corresponder ao mesmo nutricionista. O paciente nunca é escolhido por um argumento da IA.
- search_foods e get_food_details consultam o catálogo real. create_diet_plan_draft recebe ref e plano. Cada item precisa de codigoAlimento, quantidade positiva e medida (nome exato e único). get_diet_plan_draft lê a versão. update_diet_plan_draft recebe também revisao e substitui o plano inteiro. A IA não tem ferramenta de aprovação.
- Exemplo de plano: `{"refeicoes":[{"nome":"Almoço","horario":"12:00","alimentos":[{"codigoAlimento":"CODIGO_DO_CATALOGO","quantidade":1,"medida":"NOME_DA_MEDIDA"}]}]}`. O conteúdo é enviado ao cliente na leitura. Não insira identificadores pessoais ou prontuários em texto livre.

## Limites e validação

O Redis mantém a solicitação por 10 minutos e o vínculo por 1 hora de inatividade, no máximo 8 horas desde a solicitação. A revogação bloqueia novas consultas pelo contexto. Uma operação já autorizada pode estar em andamento. O conteúdo dos rascunhos é protegido por AES-GCM no MongoDB, com proprietário, paciente, referência e versão associados à cifra. Metadados operacionais permanecem consultáveis. A expiração do vínculo não exclui o rascunho. Defina retenção e exclusão antes de usar dados reais. A tela é independente do front principal. Ela não renova a sessão automaticamente.

Execute `npm run test:security` com MongoDB local descartável em replica set na porta 27017 e Redis descartável na 6379, como em .github/workflows/security.yml. Valide ainda o fluxo no navegador, a confirmação de publicação, duas contas no provedor real e ausência de dados sensíveis nos logs do proxy. A auditoria de dependências não substitui esses testes.
