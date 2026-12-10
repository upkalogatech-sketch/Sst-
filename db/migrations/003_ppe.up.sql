-- 003 — EPI: catálogo com CA, estoque por empresa, movimentações e entregas.
--
-- Regras:
-- * Estoque só muda por app.ppe_* (funções transacionais com trava de linha),
--   nunca por UPDATE direto do app.
-- * A entrega guarda uma cópia do CA vigente no momento (histórico).
-- * Entregar EPI NÃO gera evento S-2240 do eSocial.
-- * CA vencido bloqueia a entrega.

BEGIN;

CREATE TABLE ppe_items (
  tenant_id       uuid NOT NULL REFERENCES tenants(id) ON DELETE RESTRICT,
  id              uuid NOT NULL DEFAULT gen_random_uuid(),
  name            text NOT NULL,
  ca_number       text NOT NULL CHECK (ca_number ~ '^[0-9]{1,7}$'),
  ca_valid_until  date NOT NULL,
  unit            text NOT NULL DEFAULT 'un',
  active          boolean NOT NULL DEFAULT true,
  created_at      timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (id),
  UNIQUE (tenant_id, id)
);

CREATE TABLE ppe_stock (
  tenant_id   uuid NOT NULL,
  company_id  uuid NOT NULL,
  item_id     uuid NOT NULL,
  quantity    integer NOT NULL DEFAULT 0 CHECK (quantity >= 0),
  PRIMARY KEY (tenant_id, company_id, item_id),
  FOREIGN KEY (tenant_id, company_id) REFERENCES client_companies (tenant_id, id) ON DELETE RESTRICT,
  FOREIGN KEY (tenant_id, item_id)    REFERENCES ppe_items (tenant_id, id) ON DELETE RESTRICT
);

CREATE TABLE ppe_deliveries (
  tenant_id        uuid NOT NULL,
  company_id       uuid NOT NULL,
  id               uuid NOT NULL DEFAULT gen_random_uuid(),
  worker_id        uuid NOT NULL,
  item_id          uuid NOT NULL,
  ca_number        text NOT NULL,            -- cópia do CA na data da entrega
  ca_valid_until   date NOT NULL,
  quantity         integer NOT NULL CHECK (quantity > 0),
  delivered_at     timestamptz NOT NULL DEFAULT now(),
  delivered_by     uuid NOT NULL REFERENCES users(id),
  evidence_type    text NOT NULL CHECK (evidence_type IN ('assinatura_digital','assinatura_fisica','termo_aceite')),
  evidence_sha256  text CHECK (evidence_sha256 IS NULL OR evidence_sha256 ~ '^[0-9a-f]{64}$'),
  returned_qty     integer NOT NULL DEFAULT 0 CHECK (returned_qty >= 0),
  returned_at      timestamptz,
  PRIMARY KEY (id),
  UNIQUE (tenant_id, id),
  CHECK (returned_qty <= quantity),
  FOREIGN KEY (tenant_id, worker_id) REFERENCES workers (tenant_id, id) ON DELETE RESTRICT,
  FOREIGN KEY (tenant_id, item_id)   REFERENCES ppe_items (tenant_id, id) ON DELETE RESTRICT,
  FOREIGN KEY (tenant_id, company_id) REFERENCES client_companies (tenant_id, id) ON DELETE RESTRICT
);
CREATE INDEX ppe_deliveries_tenant_company_idx ON ppe_deliveries (tenant_id, company_id, delivered_at DESC);
CREATE INDEX ppe_deliveries_worker_idx ON ppe_deliveries (tenant_id, worker_id);

CREATE TABLE ppe_movements (
  tenant_id    uuid NOT NULL,
  company_id   uuid NOT NULL,
  id           bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  item_id      uuid NOT NULL,
  kind         text NOT NULL CHECK (kind IN ('entrada','entrega','devolucao','ajuste')),
  quantity     integer NOT NULL,             -- com sinal: + entra, - sai
  delivery_id  uuid,
  note         text,
  created_by   uuid NOT NULL REFERENCES users(id),
  created_at   timestamptz NOT NULL DEFAULT now(),
  FOREIGN KEY (tenant_id, company_id, item_id) REFERENCES ppe_stock (tenant_id, company_id, item_id),
  FOREIGN KEY (tenant_id, delivery_id) REFERENCES ppe_deliveries (tenant_id, id)
);
CREATE INDEX ppe_movements_tenant_company_idx ON ppe_movements (tenant_id, company_id, created_at DESC);

-- ---------------------------------------------------------------- RLS
ALTER TABLE ppe_items      ENABLE ROW LEVEL SECURITY; ALTER TABLE ppe_items      FORCE ROW LEVEL SECURITY;
ALTER TABLE ppe_stock      ENABLE ROW LEVEL SECURITY; ALTER TABLE ppe_stock      FORCE ROW LEVEL SECURITY;
ALTER TABLE ppe_deliveries ENABLE ROW LEVEL SECURITY; ALTER TABLE ppe_deliveries FORCE ROW LEVEL SECURITY;
ALTER TABLE ppe_movements  ENABLE ROW LEVEL SECURITY; ALTER TABLE ppe_movements  FORCE ROW LEVEL SECURITY;

CREATE POLICY ppe_items_read ON ppe_items FOR SELECT
  USING (tenant_id = app.current_tenant_id() AND app.is_member());
CREATE POLICY ppe_items_write ON ppe_items FOR ALL
  USING      (tenant_id = app.current_tenant_id() AND app.member_role() IN ('tenant_admin','tenant_professional'))
  WITH CHECK (tenant_id = app.current_tenant_id() AND app.member_role() IN ('tenant_admin','tenant_professional'));

CREATE POLICY ppe_stock_read ON ppe_stock FOR SELECT
  USING (app.can_see_company(tenant_id, company_id));
CREATE POLICY ppe_deliveries_read ON ppe_deliveries FOR SELECT
  USING (app.can_see_company(tenant_id, company_id));
CREATE POLICY ppe_movements_read ON ppe_movements FOR SELECT
  USING (app.can_see_company(tenant_id, company_id));
-- Sem políticas de escrita em stock/deliveries/movements: só via funções abaixo.

-- ---------------------------------------------------------------- operações
-- Confere que a empresa existe NO tenant atual, que o usuário a enxerga e
-- que o papel pode operar estoque.
CREATE FUNCTION app.ppe_can_operate(p_company uuid) RETURNS boolean
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public, pg_temp AS $$
  SELECT EXISTS (SELECT 1 FROM client_companies c
                 WHERE c.tenant_id = app.current_tenant_id() AND c.id = p_company)
     AND app.can_see_company(app.current_tenant_id(), p_company)
     AND app.member_role() IN ('tenant_admin','tenant_professional','client_admin')
$$;

CREATE FUNCTION app.ppe_stock_in(p_company uuid, p_item uuid, p_qty integer, p_note text)
RETURNS integer
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = public, pg_temp AS $$
DECLARE t uuid := app.current_tenant_id(); q integer;
BEGIN
  IF NOT app.ppe_can_operate(p_company) THEN RAISE EXCEPTION 'forbidden' USING ERRCODE = '42501'; END IF;
  IF p_qty IS NULL OR p_qty <= 0 THEN RAISE EXCEPTION 'invalid_quantity' USING ERRCODE = '22023'; END IF;
  IF NOT EXISTS (SELECT 1 FROM ppe_items WHERE tenant_id = t AND id = p_item AND active) THEN
    RAISE EXCEPTION 'item_not_found' USING ERRCODE = '23503';
  END IF;
  INSERT INTO ppe_stock (tenant_id, company_id, item_id, quantity) VALUES (t, p_company, p_item, p_qty)
  ON CONFLICT (tenant_id, company_id, item_id) DO UPDATE SET quantity = ppe_stock.quantity + EXCLUDED.quantity
  RETURNING quantity INTO q;
  INSERT INTO ppe_movements (tenant_id, company_id, item_id, kind, quantity, note, created_by)
  VALUES (t, p_company, p_item, 'entrada', p_qty, p_note, app.current_user_id());
  RETURN q;
END $$;

CREATE FUNCTION app.ppe_deliver(p_worker uuid, p_item uuid, p_qty integer, p_evidence_type text, p_evidence_sha256 text)
RETURNS uuid
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = public, pg_temp AS $$
DECLARE
  t uuid := app.current_tenant_id();
  w workers%ROWTYPE; it ppe_items%ROWTYPE; d uuid; available integer;
BEGIN
  SELECT * INTO w FROM workers WHERE tenant_id = t AND id = p_worker;
  IF NOT FOUND OR NOT app.ppe_can_operate(w.company_id) THEN RAISE EXCEPTION 'worker_not_found' USING ERRCODE = 'P0002'; END IF;
  IF w.status <> 'active' THEN RAISE EXCEPTION 'worker_inactive' USING ERRCODE = '22023'; END IF;
  IF p_qty IS NULL OR p_qty <= 0 THEN RAISE EXCEPTION 'invalid_quantity' USING ERRCODE = '22023'; END IF;
  SELECT * INTO it FROM ppe_items WHERE tenant_id = t AND id = p_item AND active;
  IF NOT FOUND THEN RAISE EXCEPTION 'item_not_found' USING ERRCODE = 'P0002'; END IF;
  IF it.ca_valid_until < current_date THEN RAISE EXCEPTION 'ca_expired' USING ERRCODE = '22023'; END IF;

  -- Trava a linha do estoque: entregas simultâneas são serializadas.
  SELECT quantity INTO available FROM ppe_stock
  WHERE tenant_id = t AND company_id = w.company_id AND item_id = p_item FOR UPDATE;
  IF coalesce(available, 0) < p_qty THEN RAISE EXCEPTION 'insufficient_stock' USING ERRCODE = '22023'; END IF;

  UPDATE ppe_stock SET quantity = quantity - p_qty
  WHERE tenant_id = t AND company_id = w.company_id AND item_id = p_item;
  INSERT INTO ppe_deliveries (tenant_id, company_id, worker_id, item_id, ca_number, ca_valid_until,
                              quantity, delivered_by, evidence_type, evidence_sha256)
  VALUES (t, w.company_id, w.id, it.id, it.ca_number, it.ca_valid_until,
          p_qty, app.current_user_id(), p_evidence_type, p_evidence_sha256)
  RETURNING id INTO d;
  INSERT INTO ppe_movements (tenant_id, company_id, item_id, kind, quantity, delivery_id, created_by)
  VALUES (t, w.company_id, it.id, 'entrega', -p_qty, d, app.current_user_id());
  INSERT INTO audit_logs (tenant_id, actor_user_id, action, entity, entity_id)
  VALUES (t, app.current_user_id(), 'ppe.deliver', 'ppe_delivery', d);
  RETURN d;
END $$;

CREATE FUNCTION app.ppe_return(p_delivery uuid, p_qty integer, p_restock boolean)
RETURNS void
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = public, pg_temp AS $$
DECLARE t uuid := app.current_tenant_id(); d ppe_deliveries%ROWTYPE;
BEGIN
  SELECT * INTO d FROM ppe_deliveries WHERE tenant_id = t AND id = p_delivery FOR UPDATE;
  IF NOT FOUND OR NOT app.ppe_can_operate(d.company_id) THEN RAISE EXCEPTION 'delivery_not_found' USING ERRCODE = 'P0002'; END IF;
  IF p_qty IS NULL OR p_qty <= 0 OR d.returned_qty + p_qty > d.quantity THEN
    RAISE EXCEPTION 'invalid_quantity' USING ERRCODE = '22023';
  END IF;
  UPDATE ppe_deliveries SET returned_qty = returned_qty + p_qty, returned_at = now() WHERE id = d.id;
  -- Devolução só volta ao estoque se o item puder ser reutilizado.
  IF p_restock THEN
    UPDATE ppe_stock SET quantity = quantity + p_qty
    WHERE tenant_id = t AND company_id = d.company_id AND item_id = d.item_id;
  END IF;
  INSERT INTO ppe_movements (tenant_id, company_id, item_id, kind, quantity, delivery_id, note, created_by)
  VALUES (t, d.company_id, d.item_id, 'devolucao', CASE WHEN p_restock THEN p_qty ELSE 0 END, d.id,
          CASE WHEN p_restock THEN 'retorno ao estoque' ELSE 'descarte' END, app.current_user_id());
  INSERT INTO audit_logs (tenant_id, actor_user_id, action, entity, entity_id)
  VALUES (t, app.current_user_id(), 'ppe.return', 'ppe_delivery', d.id);
END $$;

-- ---------------------------------------------------------------- posse e grants
GRANT CREATE ON SCHEMA app TO prospecta_rls;
GRANT SELECT ON workers, ppe_items, ppe_deliveries TO prospecta_rls;
GRANT SELECT, INSERT, UPDATE ON ppe_stock TO prospecta_rls;
GRANT INSERT ON ppe_movements, ppe_deliveries TO prospecta_rls;
GRANT UPDATE (returned_qty, returned_at) ON ppe_deliveries TO prospecta_rls;
ALTER FUNCTION app.ppe_can_operate(uuid)                              OWNER TO prospecta_rls;
ALTER FUNCTION app.ppe_stock_in(uuid, uuid, integer, text)            OWNER TO prospecta_rls;
ALTER FUNCTION app.ppe_deliver(uuid, uuid, integer, text, text)       OWNER TO prospecta_rls;
ALTER FUNCTION app.ppe_return(uuid, integer, boolean)                 OWNER TO prospecta_rls;
REVOKE CREATE ON SCHEMA app FROM prospecta_rls;

DO $$ BEGIN
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'prospecta_app') THEN
    GRANT EXECUTE ON ALL FUNCTIONS IN SCHEMA app TO prospecta_app;
    GRANT SELECT, INSERT, UPDATE ON ppe_items TO prospecta_app;
    GRANT SELECT ON ppe_stock, ppe_deliveries, ppe_movements TO prospecta_app;
  END IF;
END $$;

COMMIT;
