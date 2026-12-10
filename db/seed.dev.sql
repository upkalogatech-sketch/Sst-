-- Dados FICTÍCIOS para desenvolvimento. Não usar dados reais.
-- Executar como prospecta_owner com RLS ignorada apenas para o seed
-- (o dono tem FORCE RLS; usamos SET row_security = off via superusuário local).
BEGIN;
INSERT INTO plans (id, code, name, max_companies, max_workers, max_users, modules) VALUES
 ('00000000-0000-0000-0000-0000000000a1','starter','Inicial (rascunho)',5,500,5,'{epi,documentos}'),
 ('00000000-0000-0000-0000-0000000000a2','pro','Profissional (rascunho)',NULL,NULL,25,'{epi,documentos,pgr,medicina,treinamentos,esocial}');

INSERT INTO tenants (id, slug, name) VALUES
 ('11111111-1111-1111-1111-111111111111','alfa-sst','Alfa Segurança Ocupacional'),
 ('22222222-2222-2222-2222-222222222222','beta-sst','Beta Consultoria SST');

INSERT INTO users (id, email, name, is_platform_admin) VALUES
 ('aaaaaaaa-0000-0000-0000-000000000000','admin@prospecta.test','Superadmin Demo',true),
 ('aaaaaaaa-0000-0000-0000-000000000001','ana@alfa.test','Ana (Alfa admin)',false),
 ('aaaaaaaa-0000-0000-0000-000000000002','bruno@beta.test','Bruno (Beta admin)',false),
 ('aaaaaaaa-0000-0000-0000-000000000003','carla@metalurgica.test','Carla (cliente Metalúrgica)',false);

INSERT INTO subscriptions (tenant_id, plan_id, status) VALUES
 ('11111111-1111-1111-1111-111111111111','00000000-0000-0000-0000-0000000000a2','trialing'),
 ('22222222-2222-2222-2222-222222222222','00000000-0000-0000-0000-0000000000a1','trialing');

INSERT INTO memberships (tenant_id, user_id, role) VALUES
 ('11111111-1111-1111-1111-111111111111','aaaaaaaa-0000-0000-0000-000000000001','tenant_admin'),
 ('22222222-2222-2222-2222-222222222222','aaaaaaaa-0000-0000-0000-000000000002','tenant_admin'),
 ('11111111-1111-1111-1111-111111111111','aaaaaaaa-0000-0000-0000-000000000003','client_admin');

INSERT INTO client_companies (tenant_id, id, name) VALUES
 ('11111111-1111-1111-1111-111111111111','c0000000-0000-0000-0000-000000000001','Metalúrgica Horizonte'),
 ('11111111-1111-1111-1111-111111111111','c0000000-0000-0000-0000-000000000002','Construtora Sol'),
 ('22222222-2222-2222-2222-222222222222','c0000000-0000-0000-0000-000000000003','Logística Central'),
 ('22222222-2222-2222-2222-222222222222','c0000000-0000-0000-0000-000000000004','Indústria Vale');

INSERT INTO user_company_scopes (tenant_id, user_id, company_id) VALUES
 ('11111111-1111-1111-1111-111111111111','aaaaaaaa-0000-0000-0000-000000000003','c0000000-0000-0000-0000-000000000001');

INSERT INTO establishments (tenant_id, company_id, id, name) VALUES
 ('11111111-1111-1111-1111-111111111111','c0000000-0000-0000-0000-000000000001','e0000000-0000-0000-0000-000000000001','Matriz'),
 ('22222222-2222-2222-2222-222222222222','c0000000-0000-0000-0000-000000000003','e0000000-0000-0000-0000-000000000003','CD Norte');

INSERT INTO workers (tenant_id, company_id, establishment_id, name, job_title)
SELECT '11111111-1111-1111-1111-111111111111','c0000000-0000-0000-0000-000000000001','e0000000-0000-0000-0000-000000000001',
       'Trabalhador Fictício ' || g, 'Operador' FROM generate_series(1,12) g;
INSERT INTO workers (tenant_id, company_id, name, job_title)
SELECT '11111111-1111-1111-1111-111111111111','c0000000-0000-0000-0000-000000000002',
       'Pedreiro Fictício ' || g, 'Pedreiro' FROM generate_series(1,5) g;
INSERT INTO workers (tenant_id, company_id, establishment_id, name, job_title)
SELECT '22222222-2222-2222-2222-222222222222','c0000000-0000-0000-0000-000000000003','e0000000-0000-0000-0000-000000000003',
       'Conferente Fictício ' || g, 'Conferente' FROM generate_series(1,7) g;

-- Senha de todos os usuários demo: demo-senha-123 (FICTÍCIA, só dev)
INSERT INTO user_credentials (user_id, password_hash)
SELECT id, 'scrypt$16384$8$1$MxhbrDO1flnt/0xZmIA8cw==$OkRhd/faSNVZSL9oRbPTQr7e42enqEcEFfXsgOIiDXKyhYiqt2yEb0VQ9lh7yIDSnJJjq2GzqoUKofOmdzh1sw==' FROM users;

INSERT INTO ppe_items (tenant_id, id, name, ca_number, ca_valid_until) VALUES
 ('11111111-1111-1111-1111-111111111111','f0000000-0000-0000-0000-000000000001','Luva de vaqueta','12345', current_date + 365),
 ('11111111-1111-1111-1111-111111111111','f0000000-0000-0000-0000-000000000002','Protetor auricular plug','23456', current_date + 200),
 ('11111111-1111-1111-1111-111111111111','f0000000-0000-0000-0000-000000000003','Óculos de proteção (CA vencido)','34567', current_date - 10),
 ('22222222-2222-2222-2222-222222222222','f0000000-0000-0000-0000-000000000004','Botina de segurança','45678', current_date + 300);
INSERT INTO ppe_stock (tenant_id, company_id, item_id, quantity) VALUES
 ('11111111-1111-1111-1111-111111111111','c0000000-0000-0000-0000-000000000001','f0000000-0000-0000-0000-000000000001',50),
 ('11111111-1111-1111-1111-111111111111','c0000000-0000-0000-0000-000000000001','f0000000-0000-0000-0000-000000000002',200),
 ('11111111-1111-1111-1111-111111111111','c0000000-0000-0000-0000-000000000001','f0000000-0000-0000-0000-000000000003',10),
 ('22222222-2222-2222-2222-222222222222','c0000000-0000-0000-0000-000000000003','f0000000-0000-0000-0000-000000000004',30);
COMMIT;
