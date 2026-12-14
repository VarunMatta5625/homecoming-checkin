function testConnection() {
  const p = PropertiesService.getScriptProperties()
  const url = 'jdbc:postgresql://' + p.getProperty('HOST') + ':5432/postgres'
    + '?user=sheet_reader.' + p.getProperty('REF')
    + '&password=' + p.getProperty('PASSWORD')
  const conn = Jdbc.getConnection(url)
  const rows = conn.createStatement().executeQuery('select current_user')
  rows.next()
  Logger.log('Connected as ' + rows.getString(1))
  conn.close()
}
