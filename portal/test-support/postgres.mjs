import { PGlite } from "@electric-sql/pglite";

// PGlite executes the real migration and SQL. It has one connection, so hold
// its queue for the duration of a checkout like a pool with max=1.
export function disposablePostgres() {
  const engine = new PGlite();
  let tail=Promise.resolve();
  function run(sql,values) {
    return /^-- This is the first Postgres schema/.test(sql) ? engine.exec(sql) : engine.query(sql,values);
  }
  const pool={
    query(sql,values) {
      const result=tail.then(()=>run(sql,values));
      tail=result.catch(()=>{});
      return result;
    },
    async connect() {
      const previous=tail;
      let release;
      tail=new Promise(done=>{release=done;});
      await previous;
      return {query:run,release};
    }
  };
  return {pool, exec:async sql=>{await tail;return engine.exec(sql);}, close:async()=>{await tail;await engine.close();}};
}
