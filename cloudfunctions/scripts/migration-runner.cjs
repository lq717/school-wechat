const {createHash}=require('node:crypto')
const digest=sql=>createHash('sha256').update(sql.replace(/\r\n/g,'\n')).digest('hex')
exports.runMigrations=async(client,files,{adoptExisting=false}={})=>{
  await client.query("SELECT pg_advisory_lock(hashtextextended('fitness:migrations',0))")
  try{
    const exists=(await client.query("SELECT to_regclass('fitness.schema_migrations') AS name")).rows[0].name
    if(exists){
      const columns=await client.query("SELECT column_name FROM information_schema.columns WHERE table_schema='fitness' AND table_name='schema_migrations' AND column_name='checksum'")
      if(!columns.rows.length){
        if(!adoptExisting)throw new Error('Existing migrations require reviewed --adopt-existing baseline')
        await client.query('ALTER TABLE fitness.schema_migrations ADD COLUMN checksum text')
      }
      const history=(await client.query('SELECT version,checksum FROM fitness.schema_migrations')).rows
      for(const row of history){
        const source=files.find(f=>f.name.replace(/\.sql$/,'')===row.version)
        if(!source)throw new Error('Missing migration source: '+row.version)
        if(row.checksum&&row.checksum!==digest(source.sql))throw new Error('Migration checksum mismatch: '+row.version)
        if(!row.checksum){
          if(!adoptExisting)throw new Error('Missing checksum; review before --adopt-existing')
          await client.query('UPDATE fitness.schema_migrations SET checksum=$2 WHERE version=$1',[row.version,digest(source.sql)])
        }
      }
    }
    for(const file of files){
      const version=file.name.replace(/\.sql$/,'')
      const hasTable=(await client.query("SELECT to_regclass('fitness.schema_migrations') AS name")).rows[0].name
      if(hasTable&&(await client.query('SELECT version FROM fitness.schema_migrations WHERE version=$1',[version])).rows.length)continue
      await client.query('BEGIN')
      try{
        // 文件包含历史事务包装；执行器统一持有事务并原子记录校验和。
        const body=file.sql.replace(/^BEGIN;\s*/m,'').replace(/COMMIT;\s*$/,'')
        // pg simple protocol supports DDL batches; PGlite test adapter uses exec.
        await client.query(body)
        await client.query('ALTER TABLE fitness.schema_migrations ADD COLUMN IF NOT EXISTS checksum text')
        await client.query('UPDATE fitness.schema_migrations SET checksum=$2 WHERE version=$1',[version,digest(file.sql)])
        await client.query('COMMIT')
      }catch(error){await client.query('ROLLBACK');throw error}
    }
  }finally{await client.query("SELECT pg_advisory_unlock(hashtextextended('fitness:migrations',0))")}
}
