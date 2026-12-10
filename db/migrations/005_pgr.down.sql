-- Reverte 005. DESTRUTIVO: apaga todos os PGRs, inventários e planos de ação.
BEGIN;
DROP TABLE IF EXISTS pgr_actions, pgr_hazards, pgr_documents CASCADE;
DROP FUNCTION IF EXISTS app.pgr_new_version(uuid), app.pgr_publish(uuid),
  app.pgr_visible(uuid, uuid), app.pgr_hazard_visible(uuid, uuid),
  app.pgr_doc_guard(), app.pgr_hazard_guard(), app.pgr_action_guard();
COMMIT;
