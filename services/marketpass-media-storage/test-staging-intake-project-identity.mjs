// Pure fixture tests: no hosted credentials, network, or database connections.
import test from "node:test";
import assert from "node:assert/strict";
import {STAGING_REF} from "./staging-intake-app.mjs";
import {stagingDatabaseIdentity,createStagingWorkerQuery} from "./staging-intake-connect.mjs";
const other="aaaaaaaaaaaaaaaaaaaa";
const base={MP_MANUAL_INTAKE_ENABLED:"staging",SUPABASE_URL:"https://"+STAGING_REF+".supabase.co",MP_MANUAL_INTAKE_DB_PASSWORD:"synthetic-fixture-password-not-real-00000"};
const env=SUPABASE_DB_URL=>({...base,SUPABASE_DB_URL});
const direct=ref=>"postgresql://postgres:unused@db."+ref+".supabase.co:5432/postgres";
const pool=ref=>"postgresql://postgres."+ref+":unused@aws-0-test.pooler.supabase.com:6543/postgres?sslmode=require";
test("direct and pooler URLs must identify the exact staging project",()=>{
 assert.equal(stagingDatabaseIdentity(env(direct(STAGING_REF)),STAGING_REF),true);
 assert.equal(stagingDatabaseIdentity(env(pool(STAGING_REF)),STAGING_REF),true);
 assert.equal(stagingDatabaseIdentity(env(direct(other)),STAGING_REF),false);
 assert.equal(stagingDatabaseIdentity(env(pool(other)),STAGING_REF),false);
});
test("wrong project, unknown host, insecure TLS, ambiguous database and missing activation are refused before creating a driver",()=>{
 let constructed=0;const driver=()=>{constructed++;return {}};
 for(const bad of [
  env(direct(other)),env(pool(other)),env("postgresql://postgres:unused@localhost:5432/postgres"),
  env(direct(STAGING_REF)+"?sslmode=disable"),env(direct(STAGING_REF)+"?sslmode=require&sslmode=disable"),
  env(direct(STAGING_REF).replace(/\/postgres$/,"/not-staging")),
  env(direct(STAGING_REF).replace(".supabase.co",".supabase.co.evil.invalid")),
  {...env(direct(STAGING_REF)),SUPABASE_URL:"https://"+other+".supabase.co"},
  {...env(direct(STAGING_REF)),MP_MANUAL_INTAKE_ENABLED:"off"}
 ]) assert.equal(createStagingWorkerQuery(bad,driver,STAGING_REF),null,"each invalid staging fixture must refuse");
 assert.equal(constructed,0);
});
test("accepted staging connection uses only the dedicated worker login",()=>{
 for(const [url,expected] of [[direct(STAGING_REF),"mp_manual_intake_login"],[pool(STAGING_REF),"mp_manual_intake_login."+STAGING_REF]]){
  let options;
  const query=createStagingWorkerQuery(env(url),o=>{options=o;return {}},STAGING_REF);
  assert.equal(typeof query,"function");assert.equal(options.username,expected);assert.equal(options.ssl,"require");
  assert.equal(options.password,base.MP_MANUAL_INTAKE_DB_PASSWORD);
 }
});
