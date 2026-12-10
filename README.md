# Prospecta SST — SaaS multitenant (esqueleto)

Monorepo com o núcleo multitenant da plataforma. **Etapa atual: esqueleto.**
Nada aqui está pronto para produção.

| Pasta | Conteúdo |
|---|---|
| `db/migrations` | Migrações SQL reversíveis (`*.up.sql` / `*.down.sql`) com RLS |
| `db/seed.dev.sql` | Dados **fictícios** (2 consultorias, 4 empresas, usuários demo) |
| `apps/api` | API Fastify + TypeScript + `pg` |
| `apps/web` | Frontend React + Vite (layout do protótipo) |
| `docs/` | Requisitos originais, protótipo HTML e screenshots |

## Rodar localmente
Requisitos: Node 22+, PostgreSQL 16.
```bash
npm install
ADMIN_URL=postgres://postgres@localhost:5432/postgres npm run db:up   # cria papéis, banco e aplica migrações
npm run db:seed
cp .env.example .env    # preencha SESSION_SECRET; ENABLE_DEV_LOGIN=true só em dev
DATABASE_URL=postgres://prospecta_app:dev-app@localhost:5432/prospecta \
SESSION_SECRET=$(openssl rand -hex 32) ENABLE_DEV_LOGIN=true npm run dev:api
npm run dev:web         # http://localhost:5173
npm test                # testes de isolamento (precisa do banco com seed)
```
Rollback da última migração: `npm run db:down` (destrutivo — faça backup).

## Modelo de segurança
- **Papéis do Postgres:** `prospecta_owner` é dono das tabelas e só roda migrações. `prospecta_app` é o usuário da API, sem BYPASSRLS e sem posse das tabelas. `prospecta_rls` (NOLOGIN, BYPASSRLS) só é dono das funções auxiliares de autorização e só lê as tabelas de acesso.
- **RLS com FORCE** em todas as tabelas. A API define `app.user_id` e `app.tenant_id` por transação (`set_config(..., true)`), depois de validar o token.
- **O header `X-Tenant-Id` é só uma escolha.** O servidor confere a membership na API e de novo nas políticas do banco. Um tenant forjado não retorna nenhuma linha.
- **FKs compostas** `(tenant_id, company_id, …)` impedem vínculos entre tenants.
- Usuários de empresa cliente veem só as empresas que estão em `user_company_scopes`.
- O **superadmin não tem acesso padrão** aos dados das consultorias.
- Cadastros sensíveis geram registro em `audit_logs`, que aceita só inserção e não guarda dados sensíveis.

## Matriz de permissões (atual)
| Permissão | tenant_admin | tenant_professional | client_admin | client_viewer |
|---|:-:|:-:|:-:|:-:|
| Ver empresas | ✔ | ✔ | só do escopo | só do escopo |
| Criar empresas | ✔ | | | |
| Ver funcionários | ✔ | ✔ | só do escopo | só do escopo |
| Criar funcionários | ✔ | ✔ | só do escopo | |
| Ver membros | ✔ | | | |

## Testes executados
`npm test`: **16 de 16 passam**, contra o PostgreSQL 16 real com o seed. Cobrem:
- token ausente ou adulterado;
- manipulação do `X-Tenant-Id`;
- tenant inexistente;
- acesso direto por ID de outro tenant ou de outro cliente;
- criação cruzada entre tenants;
- `tenant_id` enviado no corpo da requisição;
- escopo do cliente;
- superadmin sem acesso aos dados.

O frontend foi verificado com Playwright em desktop e mobile, sem erros no console (ver `docs/screenshots`). Ainda não há testes E2E automatizados.

## Pendências (roadmap)
1. **Autenticação real** (OIDC/MFA). Hoje existe só `/auth/dev-login`, bloqueado quando `NODE_ENV=production`.
2. Convites, revogação, gestão de escopos e acesso de suporte temporário e auditado.
3. Módulos marcados como **"Em breve"** na interface: unidades, EPI/estoque, PGR, medicina, treinamentos, documentos, CIPA, inspeções, relatórios e eSocial. Nenhum deles tem fluxo ainda.
4. Painel do superadmin: consultorias, planos, faturamento e auditoria.
5. Cobrança: provedor a definir, webhooks idempotentes e limites de plano verificados sob concorrência. Os planos do seed são rascunhos sem preço.
6. eSocial: XSD, assinatura, certificados e filas. Sem transmissão real ou simulada.
7. Isolamento por tenant em storage, filas e cache, junto com a criptografia de dados clínicos.
