BEGIN;
ALTER TABLE admin.config_revisions ENABLE ROW LEVEL SECURITY;
ALTER TABLE admin.rate_packages ENABLE ROW LEVEL SECURITY;
ALTER TABLE admin.rate_terms ENABLE ROW LEVEL SECURITY;
ALTER TABLE admin.document_rules ENABLE ROW LEVEL SECURITY;
ALTER TABLE admin.document_conditions ENABLE ROW LEVEL SECURITY;
ALTER TABLE admin.document_condition_items ENABLE ROW LEVEL SECURITY;
ALTER TABLE admin.support_links ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON admin.config_revisions,admin.rate_packages,admin.rate_terms,admin.document_rules,admin.document_conditions,admin.document_condition_items,admin.support_links FROM PUBLIC;
DO $$ DECLARE r text; BEGIN
 FOREACH r IN ARRAY ARRAY['anon','authenticated'] LOOP
  IF EXISTS(SELECT 1 FROM pg_roles WHERE rolname=r) THEN
   EXECUTE format('REVOKE ALL ON admin.config_revisions,admin.rate_packages,admin.rate_terms,admin.document_rules,admin.document_conditions,admin.document_condition_items,admin.support_links FROM %I',r);
  END IF;
 END LOOP;
END $$;
COMMIT;
