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
ADMIN_URL=postgres://postgres@localhost:5432/postgres npm run db:reset  # recria banco, migrações e seed
# usuários demo: ana@alfa.test, bruno@beta.test, carla@metalurgica.test, admin@prospecta.test
# senha de todos (fictícia): demo-senha-123
cp .env.example .env    # preencha SESSION_SECRET; ENABLE_DEV_LOGIN=true só em dev
DATABASE_URL=postgres://prospecta_app:dev-app@localhost:5432/prospecta \
SESSION_SECRET=$(openssl rand -hex 32) ENABLE_DEV_LOGIN=true npm run dev:api
npm run dev:web         # http://localhost:5173
npm test                # testes de isolamento (precisa do banco com seed)
```
Rollback da última migração: `npm run db:down` (destrutivo — faça backup).

## Demonstração sem servidor
`VITE_DEMO=1 npx -w apps/web vite build --base ./ --outDir dist-demo` gera uma versão só de navegador, com um backend simulado em memória (`apps/web/src/demo.ts`):
- usa dados fictícios, que são apagados ao recarregar a página;
- cada aba tem seus próprios dados;
- as regras de acesso são reproduzidas para apresentação, mas **não têm segurança real**.

Serve para mostrar o produto. Não substitui a API.

## Modelo de segurança
- **Papéis do Postgres:**
  - `prospecta_owner` é dono das tabelas e só roda migrações.
  - `prospecta_app` é o usuário da API, sem BYPASSRLS e sem posse das tabelas.
  - `prospecta_rls` (NOLOGIN, BYPASSRLS) só é dono das funções de autorização e das operações transacionais. Cada uma tem `search_path` fixo e só as permissões de que precisa.
- **RLS com FORCE** em todas as tabelas. A API define `app.user_id` e `app.tenant_id` por transação, depois de validar a sessão.
- **O header `X-Tenant-Id` é só uma escolha.** A membership é conferida na API e de novo nas políticas do banco.
- **FKs compostas** `(tenant_id, …)` impedem vínculos entre consultorias.
- **Sessões no servidor:** o token carrega o id da sessão. Logout e revogação valem na hora.
- **Senhas:** scrypt, com limite de tentativas por e-mail e IP, e mesma resposta quando o e-mail não existe.
- **Convites:**
  - só o hash do token fica no banco, e cada convite vale 7 dias e uma única vez;
  - a tela de aceite não mostra o e-mail completo;
  - se o e-mail já tem conta, o dono precisa estar logado para aceitar, e o convite não troca a senha dele.
- **Superadmin:** vê cadastro e contagens das consultorias, mas **não** os dados de domínio.
- **Limites de plano:** verificados por trigger, com `FOR UPDATE` na assinatura, para valer também sob concorrência.
- **Assinatura suspensa:** bloqueia novos cadastros, mas mantém leitura.
- **Consultoria suspensa:** perde o acesso.
- **Estoque de EPI:** só muda por funções com trava de linha. CA vencido bloqueia a entrega. A entrega guarda uma cópia do CA vigente e o hash da evidência. **Entregar EPI não gera S-2240.**
- **PGR (NR-1):** inventário de riscos por empresa, incluindo fatores psicossociais, matriz 5×5 e plano de ação. Só existe um rascunho por empresa. A versão publicada fica congelada por triggers no banco; para mudar, abre-se uma nova versão, que copia o inventário e as ações abertas. Na versão vigente só a situação das ações muda. Para publicar, é preciso responsável técnico, ao menos um risco e uma medida para cada risco alto ou crítico. Clientes veem só versões publicadas das empresas do seu escopo.
- **Auditoria:** a tabela aceita só inserção e guarda o id do registro, sem dados sensíveis.

## Matriz de permissões
| Permissão | tenant_admin | tenant_professional | client_admin | client_viewer | superadmin |
|---|:-:|:-:|:-:|:-:|:-:|
| Ver empresas, funcionários, estoque e entregas de EPI | ✔ | ✔ | só do escopo | só do escopo | ✘ |
| Criar empresas | ✔ | | | | ✘ |
| Criar funcionários | ✔ | ✔ | só do escopo | | ✘ |
| Catálogo de EPI (CA) | ✔ | ✔ | | | ✘ |
| Entrada de estoque, entregas e devoluções | ✔ | ✔ | só do escopo | | ✘ |
| Convites, revogação e escopos | ✔ | | | | só o admin inicial (onboarding) |
| PGR: ver versões publicadas | ✔ | ✔ | só do escopo | só do escopo | ✘ |
| PGR: rascunhos, inventário, publicação e acompanhamento das ações | ✔ | ✔ | | | ✘ |
| Uso do plano | ✔ | | | | ✔ (contagens) |
| Consultorias, planos e auditoria da plataforma | | | | | ✔ |

## Testes
| Comando | O que cobre | Resultado |
|---|---|---|
| `npm test` | 55 testes da API contra PostgreSQL 16 real: isolamento entre tenants e clientes, sessões, convites, revogação, escopos, EPI (com concorrência), PGR (matriz, publicação, imutabilidade, versões, rascunho único com concorrência, acesso), limites (com concorrência), suspensão, superadmin | **55 de 55 passam**, 3 execuções seguidas. Depois de muitas execuções, a consultoria de teste chega ao limite de 5 usuários do plano: rode `npm run db:reset` |
| `node scripts/e2e-pgr.cjs <pasta> [url] [demo]` | Navegador: rascunho do PGR, risco psicossocial crítico, bloqueios de publicação, plano de ação, publicação, matriz, visão da cliente e celular | Passa no modo real e no modo demonstração, sem erros no console |
| `node scripts/e2e.cjs [pasta]` | Navegador (Playwright), desktop e mobile: login, entrega de EPI com assinatura, convite e aceite, revogação, onboarding pelo superadmin, mobile sem rolagem horizontal | **Todos os fluxos passam**, sem erros no console; 4 de 4 execuções seguidas |

O E2E precisa da API (com `ENABLE_DEV_LOGIN=true`) e do frontend rodando, depois de `npm run db:reset`. As screenshots ficam em `docs/screenshots`.

## Pendências (roadmap)
1. **Login corporativo e MFA:** OIDC (Google/Microsoft) e segundo fator. Hoje o login é por e-mail e senha.
2. **Recuperação de senha** e **envio de convites por e-mail:** precisa de um provedor de e-mail. Hoje o admin copia o link do convite.
3. **Acesso de suporte** do superadmin a uma consultoria: temporário, autorizado e auditado.
4. **Arquivos:** storage isolado por tenant para a imagem da assinatura e a ficha em papel. Hoje só o hash da evidência é guardado.
5. **Limitador de login distribuído** (Redis ou banco), para rodar com mais de uma instância.
6. **Cobrança:** provedor a definir, com webhooks idempotentes. O item "Cobrança" do painel aparece como "Em breve".
7. **Consulta automática do CA** no Ministério do Trabalho.
8. **PGR, próximos passos:** exportar em PDF com layout de documento, anexar evidências das avaliações, ligar riscos a funções e trabalhadores, ajustar ao modelo de PGR da consultoria e liberar o módulo conforme o plano contratado.
9. **Módulos "Em breve":** unidades, medicina, treinamentos, documentos, CIPA, inspeções, relatórios e eSocial.
10. **Criptografia em repouso** de dados clínicos, quando o módulo de medicina existir.
