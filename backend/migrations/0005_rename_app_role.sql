-- The product was renamed to OmniSupport. Migrations 0003 and 0004 create and grant
-- the old role name; renaming the role keeps its password, grants and policies.
do $$
begin
  if not exists (select 1 from pg_roles where rolname = 'omnisupport_app') then
    alter role omniio_app rename to omnisupport_app;
  else
    -- Roles are shared by the whole cluster: another database renamed it already,
    -- so this one's grants reach omnisupport_app through membership.
    grant omniio_app to omnisupport_app;
  end if;
end
$$;
