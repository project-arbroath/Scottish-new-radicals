'use strict';
// A PostgreSQL transaction holds the known register stable while the scoped
// synthetic R2 baseline is independently recorded. Never certifies history.
const {bootstrapTrialBaseline}=require('./trial-baseline-bootstrap.cjs');
async function runDatabaseBaseline(client,r2){
 let transaction=false;
 try {
  await client.query('BEGIN');transaction=true;
  await client.query("SET LOCAL lock_timeout='5s'");
  await client.query("SET LOCAL statement_timeout='15s'");
  await client.query('LOCK TABLE declaration_private.declarations, declaration_private.reference_reservations IN ACCESS EXCLUSIVE MODE');
  const assertQuiesced=async()=>{
   const result=await client.query(`SELECT current_database()='postgres' AS database_ok,
    current_user='postgres' AS admin_ok,
    COALESCE((SELECT NOT rolcanlogin FROM pg_roles WHERE rolname='declaration_staging_runtime'),false) AS old_login_disabled,
    NOT EXISTS (SELECT 1 FROM pg_stat_activity WHERE usename='declaration_staging_runtime') AS no_old_sessions,
    NOT EXISTS (SELECT 1 FROM declaration_private.declarations) AS declarations_empty,
    to_regclass('public.snr_synthetic_recovery_guard') IS NULL AS no_recovery_guard,
    NOT EXISTS (SELECT 1 FROM pg_roles r WHERE r.rolcanlogin AND r.rolname NOT IN ('postgres','supabase_admin') AND
       (has_table_privilege(r.oid,'declaration_private.declarations','INSERT') OR
        has_table_privilege(r.oid,'declaration_private.declarations','UPDATE') OR
        has_table_privilege(r.oid,'declaration_private.declarations','DELETE'))) AS no_other_declaration_writer,
    NOT EXISTS (SELECT 1 FROM pg_class c JOIN pg_namespace n ON n.oid=c.relnamespace
      WHERE n.nspname='declaration_private' AND c.relkind IN ('r','p','v','m','f') AND
       (has_table_privilege('declaration_staging_runtime',c.oid,'INSERT') OR
        has_table_privilege('declaration_staging_runtime',c.oid,'UPDATE') OR
        has_table_privilege('declaration_staging_runtime',c.oid,'DELETE') OR
        has_table_privilege('declaration_staging_runtime',c.oid,'TRUNCATE'))) AS no_old_writes`);
   return result.rows.length===1 && Object.values(result.rows[0]).every(x=>x===true);
  };
  const readReservations=async()=>{const r=await client.query('SELECT public_reference FROM declaration_private.reference_reservations ORDER BY public_reference');return r.rows.map(x=>x.public_reference)};
  const result=await bootstrapTrialBaseline({assertQuiesced,readReservations,...r2});
  await client.query('COMMIT');transaction=false;return result;
 } catch(error) {if(transaction)await client.query('ROLLBACK').catch(()=>{});throw error;}
}
module.exports={runDatabaseBaseline};
