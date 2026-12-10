-- Reverte 003. DESTRUTIVO: apaga catálogo, estoque e histórico de entregas de EPI.
BEGIN;
DROP FUNCTION IF EXISTS app.ppe_stock_in(uuid, uuid, integer, text),
  app.ppe_deliver(uuid, uuid, integer, text, text), app.ppe_return(uuid, integer, boolean),
  app.ppe_can_operate(uuid);
DROP TABLE IF EXISTS ppe_movements, ppe_deliveries, ppe_stock, ppe_items CASCADE;
COMMIT;
