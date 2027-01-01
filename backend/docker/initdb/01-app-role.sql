-- Dev only: runs once, on an empty data volume. The app connects as this role;
-- migrations connect as POSTGRES_USER (the owner). Never reuse this password.
-- Created under the name migrations 0003-0004 grant to; 0005 renames it to omnisupport_app.
create role omniio_app login password 'omnisupport_app' nosuperuser nobypassrls nocreatedb nocreaterole;
