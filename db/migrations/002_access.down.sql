-- Reverte 002. DESTRUTIVO: apaga credenciais, sessões e convites.
BEGIN;
DROP TABLE IF EXISTS invitations, sessions, user_credentials CASCADE;
DROP FUNCTION IF EXISTS app.login_lookup(text), app.create_session(uuid, integer),
  app.session_user_id(uuid), app.revoke_session(uuid), app.invitation_preview(text),
  app.accept_invitation(text, text, text, uuid), app.check_invitation_companies();
COMMIT;
