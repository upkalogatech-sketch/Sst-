-- PGR (NR-1, Gerenciamento de Riscos Ocupacionais): inventário de riscos por
-- empresa cliente, incluindo fatores de risco psicossociais, com matriz
-- probabilidade x severidade e plano de ação.
--
-- Ciclo de vida do documento: draft -> published -> superseded.
--   * Só existe um rascunho por empresa.
--   * Documento publicado é imutável (inventário congelado). Para revisar,
--     cria-se nova versão, que copia o inventário e o plano da versão vigente.
--   * O acompanhamento do plano de ação (status, conclusão) continua editável
--     depois da publicação, porque é execução, não inventário.
--   * Clientes só enxergam versões publicadas/substituídas das suas empresas.
-- A matriz 5x5 e as faixas de nível são o padrão do sistema; a consultoria
-- deve validar o critério adotado no seu PGR.
BEGIN;

CREATE TABLE pgr_documents (
  tenant_id     uuid NOT NULL,
  company_id    uuid NOT NULL,
  id            uuid NOT NULL DEFAULT gen_random_uuid(),
  version       integer NOT NULL CHECK (version > 0),
  status        text NOT NULL DEFAULT 'draft' CHECK (status IN ('draft','published','superseded')),
  responsible   text,               -- responsável técnico pela elaboração (nome/registro)
  scope_note    text,               -- abrangência, metodologia, observações
  created_by    uuid NOT NULL REFERENCES users(id),
  created_at    timestamptz NOT NULL DEFAULT now(),
  published_at  timestamptz,
  published_by  uuid REFERENCES users(id),
  PRIMARY KEY (id),
  UNIQUE (tenant_id, id),
  UNIQUE (tenant_id, company_id, version),
  FOREIGN KEY (tenant_id, company_id) REFERENCES client_companies (tenant_id, id) ON DELETE RESTRICT,
  CHECK ((status = 'draft') = (published_at IS NULL))
);
CREATE UNIQUE INDEX pgr_one_draft ON pgr_documents (tenant_id, company_id) WHERE status = 'draft';
CREATE UNIQUE INDEX pgr_one_published ON pgr_documents (tenant_id, company_id) WHERE status = 'published';

CREATE TABLE pgr_hazards (
  tenant_id          uuid NOT NULL,
  pgr_id             uuid NOT NULL,
  id                 uuid NOT NULL DEFAULT gen_random_uuid(),
  sector             text NOT NULL,          -- setor / GHE
  activity           text,                   -- atividade ou função
  category           text NOT NULL CHECK (category IN
                       ('fisico','quimico','biologico','ergonomico','acidente','psicossocial')),
  hazard             text NOT NULL,          -- perigo ou fator de risco
  source             text,                   -- fonte / circunstância
  possible_damage    text NOT NULL,          -- possíveis lesões ou agravos à saúde
  exposed_count      integer CHECK (exposed_count IS NULL OR exposed_count >= 0),
  existing_controls  text,
  assessment_method  text,                   -- ex.: questionário, entrevista, medição
  probability        smallint NOT NULL CHECK (probability BETWEEN 1 AND 5),
  severity           smallint NOT NULL CHECK (severity BETWEEN 1 AND 5),
  risk_score         smallint GENERATED ALWAYS AS (probability * severity) STORED,
  risk_level         text GENERATED ALWAYS AS (CASE
                       WHEN probability * severity <= 4  THEN 'baixo'
                       WHEN probability * severity <= 9  THEN 'moderado'
                       WHEN probability * severity <= 16 THEN 'alto'
                       ELSE 'critico' END) STORED,
  created_at         timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (id),
  UNIQUE (tenant_id, id),
  FOREIGN KEY (tenant_id, pgr_id) REFERENCES pgr_documents (tenant_id, id) ON DELETE CASCADE
);
CREATE INDEX pgr_hazards_doc_idx ON pgr_hazards (tenant_id, pgr_id);

CREATE TABLE pgr_actions (
  tenant_id     uuid NOT NULL,
  hazard_id     uuid NOT NULL,
  id            uuid NOT NULL DEFAULT gen_random_uuid(),
  measure       text NOT NULL,
  control_type  text NOT NULL CHECK (control_type IN
                  ('eliminacao','substituicao','engenharia','administrativa','epi')),
  responsible   text,
  due_date      date,
  status        text NOT NULL DEFAULT 'planejada' CHECK (status IN ('planejada','em_andamento','concluida','cancelada')),
  completed_at  date,
  created_at    timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (id),
  UNIQUE (tenant_id, id),
  FOREIGN KEY (tenant_id, hazard_id) REFERENCES pgr_hazards (tenant_id, id) ON DELETE CASCADE,
  CHECK ((status = 'concluida') = (completed_at IS NOT NULL))
);
CREATE INDEX pgr_actions_hazard_idx ON pgr_actions (tenant_id, hazard_id);

-- ---------------------------------------------------------------- imutabilidade
-- Documento publicado: só pode passar a 'superseded' (quando outra versão é publicada).
CREATE FUNCTION app.pgr_doc_guard() RETURNS trigger
LANGUAGE plpgsql SET search_path = public, pg_temp AS $$
BEGIN
  IF TG_OP = 'DELETE' THEN
    IF OLD.status <> 'draft' THEN RAISE EXCEPTION 'pgr_locked' USING ERRCODE = '55000'; END IF;
    RETURN OLD;
  END IF;
  IF OLD.status = 'superseded'
     OR (OLD.status = 'published' AND (NEW.status <> 'superseded'
         OR (NEW.responsible, NEW.scope_note, NEW.version, NEW.company_id)
            IS DISTINCT FROM (OLD.responsible, OLD.scope_note, OLD.version, OLD.company_id))) THEN
    RAISE EXCEPTION 'pgr_locked' USING ERRCODE = '55000';
  END IF;
  RETURN NEW;
END $$;
CREATE TRIGGER pgr_documents_guard BEFORE UPDATE OR DELETE ON pgr_documents
  FOR EACH ROW EXECUTE FUNCTION app.pgr_doc_guard();

-- Inventário só muda enquanto o documento é rascunho.
CREATE FUNCTION app.pgr_hazard_guard() RETURNS trigger
LANGUAGE plpgsql SET search_path = public, pg_temp AS $$
DECLARE st text;
BEGIN
  SELECT status INTO st FROM pgr_documents
   WHERE tenant_id = coalesce(NEW.tenant_id, OLD.tenant_id) AND id = coalesce(NEW.pgr_id, OLD.pgr_id);
  IF st IS NULL AND TG_OP = 'DELETE' THEN RETURN OLD; END IF;  -- cascata do rascunho descartado
  IF st IS DISTINCT FROM 'draft' THEN RAISE EXCEPTION 'pgr_locked' USING ERRCODE = '55000'; END IF;
  IF TG_OP = 'UPDATE' AND NEW.pgr_id <> OLD.pgr_id THEN RAISE EXCEPTION 'pgr_locked' USING ERRCODE = '55000'; END IF;
  RETURN coalesce(NEW, OLD);
END $$;
CREATE TRIGGER pgr_hazards_guard BEFORE INSERT OR UPDATE OR DELETE ON pgr_hazards
  FOR EACH ROW EXECUTE FUNCTION app.pgr_hazard_guard();

-- Ações: criar/remover/editar o conteúdo só no rascunho; status e conclusão
-- podem ser atualizados também na versão publicada (acompanhamento).
CREATE FUNCTION app.pgr_action_guard() RETURNS trigger
LANGUAGE plpgsql SET search_path = public, pg_temp AS $$
DECLARE st text;
BEGIN
  SELECT d.status INTO st FROM pgr_hazards h JOIN pgr_documents d ON d.tenant_id = h.tenant_id AND d.id = h.pgr_id
   WHERE h.tenant_id = coalesce(NEW.tenant_id, OLD.tenant_id) AND h.id = coalesce(NEW.hazard_id, OLD.hazard_id);
  IF st = 'draft' OR (st IS NULL AND TG_OP = 'DELETE') THEN RETURN coalesce(NEW, OLD); END IF;
  IF TG_OP = 'UPDATE' AND st = 'published'
     AND (NEW.measure, NEW.control_type, NEW.responsible, NEW.due_date, NEW.hazard_id)
         IS NOT DISTINCT FROM (OLD.measure, OLD.control_type, OLD.responsible, OLD.due_date, OLD.hazard_id) THEN
    RETURN NEW;
  END IF;
  RAISE EXCEPTION 'pgr_locked' USING ERRCODE = '55000';
END $$;
CREATE TRIGGER pgr_actions_guard BEFORE INSERT OR UPDATE OR DELETE ON pgr_actions
  FOR EACH ROW EXECUTE FUNCTION app.pgr_action_guard();

-- ---------------------------------------------------------------- operações
-- Funções INVOKER: rodam com as permissões e o RLS de quem chama.
CREATE FUNCTION app.pgr_new_version(p_company uuid) RETURNS uuid
LANGUAGE plpgsql VOLATILE SET search_path = public, pg_temp AS $$
DECLARE t uuid := app.current_tenant_id(); src uuid; nv integer; d uuid;
BEGIN
  IF app.member_role() NOT IN ('tenant_admin','tenant_professional')
     OR NOT EXISTS (SELECT 1 FROM client_companies WHERE tenant_id = t AND id = p_company) THEN
    RAISE EXCEPTION 'forbidden' USING ERRCODE = '42501';
  END IF;
  -- serializa criação de versões da mesma empresa
  PERFORM pg_advisory_xact_lock(hashtextextended('pgr:' || t || ':' || p_company, 0));
  IF EXISTS (SELECT 1 FROM pgr_documents WHERE tenant_id = t AND company_id = p_company AND status = 'draft') THEN
    RAISE EXCEPTION 'pgr_draft_exists' USING ERRCODE = '23505';
  END IF;
  SELECT id INTO src FROM pgr_documents WHERE tenant_id = t AND company_id = p_company AND status = 'published';
  SELECT coalesce(max(version), 0) + 1 INTO nv FROM pgr_documents WHERE tenant_id = t AND company_id = p_company;
  INSERT INTO pgr_documents (tenant_id, company_id, version, responsible, scope_note, created_by)
  SELECT t, p_company, nv, s.responsible, s.scope_note, app.current_user_id()
    FROM (SELECT NULL::int) x LEFT JOIN pgr_documents s ON s.tenant_id = t AND s.id = src
  RETURNING id INTO d;
  IF src IS NOT NULL THEN
    CREATE TEMP TABLE IF NOT EXISTS _pgr_map (old_id uuid, new_id uuid) ON COMMIT DROP;
    DELETE FROM _pgr_map;
    INSERT INTO _pgr_map SELECT id, gen_random_uuid() FROM pgr_hazards WHERE tenant_id = t AND pgr_id = src;
    INSERT INTO pgr_hazards (tenant_id, pgr_id, id, sector, activity, category, hazard, source, possible_damage,
                             exposed_count, existing_controls, assessment_method, probability, severity)
    SELECT t, d, m.new_id, h.sector, h.activity, h.category, h.hazard, h.source, h.possible_damage,
           h.exposed_count, h.existing_controls, h.assessment_method, h.probability, h.severity
      FROM pgr_hazards h JOIN _pgr_map m ON m.old_id = h.id;
    -- ações concluídas/canceladas ficam no histórico da versão anterior
    INSERT INTO pgr_actions (tenant_id, hazard_id, measure, control_type, responsible, due_date, status)
    SELECT t, m.new_id, a.measure, a.control_type, a.responsible, a.due_date, a.status
      FROM pgr_actions a JOIN _pgr_map m ON m.old_id = a.hazard_id
     WHERE a.tenant_id = t AND a.status IN ('planejada','em_andamento');
  END IF;
  INSERT INTO audit_logs (tenant_id, actor_user_id, action, entity, entity_id, meta)
  VALUES (t, app.current_user_id(), 'pgr.new_version', 'pgr_document', d, jsonb_build_object('version', nv));
  RETURN d;
END $$;

CREATE FUNCTION app.pgr_publish(p_doc uuid) RETURNS void
LANGUAGE plpgsql VOLATILE SET search_path = public, pg_temp AS $$
DECLARE t uuid := app.current_tenant_id(); doc pgr_documents%ROWTYPE;
BEGIN
  IF app.member_role() NOT IN ('tenant_admin','tenant_professional') THEN
    RAISE EXCEPTION 'forbidden' USING ERRCODE = '42501';
  END IF;
  SELECT * INTO doc FROM pgr_documents WHERE tenant_id = t AND id = p_doc FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'pgr_not_found' USING ERRCODE = 'P0002'; END IF;
  IF doc.status <> 'draft' THEN RAISE EXCEPTION 'pgr_locked' USING ERRCODE = '55000'; END IF;
  IF coalesce(btrim(doc.responsible), '') = '' THEN RAISE EXCEPTION 'pgr_responsible_required' USING ERRCODE = '23514'; END IF;
  IF NOT EXISTS (SELECT 1 FROM pgr_hazards WHERE tenant_id = t AND pgr_id = p_doc) THEN
    RAISE EXCEPTION 'pgr_empty' USING ERRCODE = '23514';
  END IF;
  -- riscos altos/críticos precisam de ao menos uma medida no plano de ação
  IF EXISTS (SELECT 1 FROM pgr_hazards h WHERE h.tenant_id = t AND h.pgr_id = p_doc
              AND h.risk_level IN ('alto','critico')
              AND NOT EXISTS (SELECT 1 FROM pgr_actions a WHERE a.tenant_id = t AND a.hazard_id = h.id
                                AND a.status <> 'cancelada')) THEN
    RAISE EXCEPTION 'pgr_action_required' USING ERRCODE = '23514';
  END IF;
  UPDATE pgr_documents SET status = 'superseded'
   WHERE tenant_id = t AND company_id = doc.company_id AND status = 'published';
  UPDATE pgr_documents SET status = 'published', published_at = now(), published_by = app.current_user_id()
   WHERE tenant_id = t AND id = p_doc;
  INSERT INTO audit_logs (tenant_id, actor_user_id, action, entity, entity_id, meta)
  VALUES (t, app.current_user_id(), 'pgr.publish', 'pgr_document', p_doc, jsonb_build_object('version', doc.version));
END $$;

-- ---------------------------------------------------------------- RLS
ALTER TABLE pgr_documents ENABLE ROW LEVEL SECURITY; ALTER TABLE pgr_documents FORCE ROW LEVEL SECURITY;
ALTER TABLE pgr_hazards   ENABLE ROW LEVEL SECURITY; ALTER TABLE pgr_hazards   FORCE ROW LEVEL SECURITY;
ALTER TABLE pgr_actions   ENABLE ROW LEVEL SECURITY; ALTER TABLE pgr_actions   FORCE ROW LEVEL SECURITY;

-- Visibilidade do documento: equipe vê tudo do tenant; cliente vê só versões
-- publicadas/substituídas das empresas do seu escopo.
CREATE FUNCTION app.pgr_visible(p_tenant uuid, p_doc uuid) RETURNS boolean
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public, pg_temp AS $$
  SELECT EXISTS (SELECT 1 FROM pgr_documents d
                 WHERE d.tenant_id = p_tenant AND d.id = p_doc
                   AND app.can_see_company(d.tenant_id, d.company_id)
                   AND (d.status <> 'draft' OR app.member_role() IN ('tenant_admin','tenant_professional')))
$$;
CREATE FUNCTION app.pgr_hazard_visible(p_tenant uuid, p_hazard uuid) RETURNS boolean
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public, pg_temp AS $$
  SELECT EXISTS (SELECT 1 FROM pgr_hazards h WHERE h.tenant_id = p_tenant AND h.id = p_hazard
                   AND app.pgr_visible(h.tenant_id, h.pgr_id))
$$;

CREATE POLICY pgr_documents_read ON pgr_documents FOR SELECT
  USING (app.can_see_company(tenant_id, company_id)
         AND (status <> 'draft' OR app.member_role() IN ('tenant_admin','tenant_professional')));
CREATE POLICY pgr_documents_write ON pgr_documents FOR ALL
  USING      (tenant_id = app.current_tenant_id() AND app.member_role() IN ('tenant_admin','tenant_professional'))
  WITH CHECK (tenant_id = app.current_tenant_id() AND app.member_role() IN ('tenant_admin','tenant_professional'));
CREATE POLICY pgr_hazards_read ON pgr_hazards FOR SELECT USING (app.pgr_visible(tenant_id, pgr_id));
CREATE POLICY pgr_hazards_write ON pgr_hazards FOR ALL
  USING      (tenant_id = app.current_tenant_id() AND app.member_role() IN ('tenant_admin','tenant_professional'))
  WITH CHECK (tenant_id = app.current_tenant_id() AND app.member_role() IN ('tenant_admin','tenant_professional'));
CREATE POLICY pgr_actions_read ON pgr_actions FOR SELECT USING (app.pgr_hazard_visible(tenant_id, hazard_id));
CREATE POLICY pgr_actions_write ON pgr_actions FOR ALL
  USING      (tenant_id = app.current_tenant_id() AND app.member_role() IN ('tenant_admin','tenant_professional'))
  WITH CHECK (tenant_id = app.current_tenant_id() AND app.member_role() IN ('tenant_admin','tenant_professional'));

GRANT CREATE ON SCHEMA app TO prospecta_rls;
GRANT SELECT ON pgr_documents, pgr_hazards TO prospecta_rls;
ALTER FUNCTION app.pgr_visible(uuid, uuid)        OWNER TO prospecta_rls;
ALTER FUNCTION app.pgr_hazard_visible(uuid, uuid) OWNER TO prospecta_rls;
REVOKE CREATE ON SCHEMA app FROM prospecta_rls;

DO $$ BEGIN
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'prospecta_app') THEN
    GRANT EXECUTE ON ALL FUNCTIONS IN SCHEMA app TO prospecta_app;
    GRANT SELECT, INSERT, UPDATE, DELETE ON pgr_documents, pgr_hazards, pgr_actions TO prospecta_app;
    GRANT INSERT ON audit_logs TO prospecta_app;
  END IF;
END $$;

COMMIT;
