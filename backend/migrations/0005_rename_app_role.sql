-- The product was renamed to OmniSupport. Migrations 0003 and 0004 create and grant
-- the old role name; renaming the role keeps its password, grants and policies.
-- Roles are shared by the whole cluster, so another database may get there first.
do $$
begin
  if not exists (select 1 from pg_roles where rolname = 'omniio_app') then
    return; -- already renamed; this database's grants followed the role
  end if;
  if not exists (select 1 from pg_roles where rolname = 'omnisupport_app') then
    begin
      alter role omniio_app rename to omnisupport_app;
    exception
      when undefined_object or duplicate_object then null; -- renamed concurrently
    end;
  else
    -- Both exist: pass this database's grants on, and retire the old login.
    grant omniio_app to omnisupport_app;
    alter role omniio_app nologin;
  end if;
end
$$;
