/**
 * Copies one campus database into a Google Sheet every minute. Needs migration 27 and a password on sheet_reader.
 *
 * Use one Apps Script project per campus, created at script.google.com (NOT from inside the sheet, so that people who
 * can edit the sheet cannot read the password). Script properties: HOST (session pooler host), REF (project ref),
 * PASSWORD (of sheet_reader). When the campuses share one project, also set CAMPUS (vskp, blr or hyd): REF and HOST are
 * then that project's, and PASSWORD is of sheet_reader_<campus>. Turn on "Enforce SSL on incoming connections" in the project first.
 *
 * Run setUp once: it creates the sheet, starts the one-minute timer and logs the sheet's address. Run stop to end it.
 * "Live" is rewritten by this script. "Manual" is for marking guests by hand and is never touched after it is created.
 */
// Google caps failed database connections per day, so the wait after each failure grows, up to half an hour.
const RETRY_MINUTES = [5, 10, 20, 30]

function setUp() {
  const props = PropertiesService.getScriptProperties()
  const campus = readCampus_(props).campus || 'campus' // fails here, before creating anything, if the database is unreachable
  if (!props.getProperty('SHEET_ID')) {
    const book = SpreadsheetApp.create('Homecoming ' + campus + ' check-in copy')
    const live = book.getSheets()[0].setName('Live')
    live.setFrozenRows(2)
    const manual = book.insertSheet('Manual')
    manual.appendRow(['Pass code', 'Stage', 'How many', 'Time', 'Marked by', 'Note'])
    manual.setFrozenRows(1)
    props.setProperty('SHEET_ID', book.getId())
  }
  stop()
  props.deleteProperty('RETRY_AT')
  props.deleteProperty('FAILURES')
  ScriptApp.newTrigger('sync').timeBased().everyMinutes(1).create()
  sync()
  Logger.log(SpreadsheetApp.openById(props.getProperty('SHEET_ID')).getUrl())
}

function stop() {
  ScriptApp.getProjectTriggers()
    .filter((t) => t.getHandlerFunction() === 'sync')
    .forEach((t) => ScriptApp.deleteTrigger(t))
}

function sync() {
  const lock = LockService.getScriptLock()
  if (!lock.tryLock(0)) return // the previous run is still going
  try {
    copyToSheet_()
  } finally {
    lock.releaseLock()
  }
}

function copyToSheet_() {
  const props = PropertiesService.getScriptProperties()
  if (Date.now() < Number(props.getProperty('RETRY_AT'))) return
  const live = SpreadsheetApp.openById(props.getProperty('SHEET_ID')).getSheetByName('Live')
  const now = Utilities.formatDate(new Date(), 'Asia/Kolkata', 'd MMM, HH:mm:ss')
  const copied = props.getProperty('COPIED_AT') || 'never'
  let data
  try {
    data = readCampus_(props)
  } catch (e) {
    const failures = Number(props.getProperty('FAILURES')) + 1
    const wait = RETRY_MINUTES[Math.min(failures, RETRY_MINUTES.length) - 1]
    props.setProperty('FAILURES', String(failures))
    props.setProperty('RETRY_AT', String(Date.now() + wait * 60 * 1000))
    live.getRange('A1').setValue('NOT UPDATING. Showing the copy from ' + copied + '. Last try failed at ' + now + '.')
    throw e
  }
  props.deleteProperty('RETRY_AT')
  props.deleteProperty('FAILURES')
  // An empty answer must not wipe a good copy.
  if (!data.rows.length && live.getLastRow() > 2) {
    live.getRange('A1').setValue('The database returned no guests at ' + now + '. Showing the copy from ' + copied + '.')
    return
  }
  const values = [data.columns].concat(data.rows).map((row) => row.map(cell_))
  const last = values.length + 1 // row 1 is the status line
  if (live.getMaxRows() < last) live.insertRowsAfter(live.getMaxRows(), last - live.getMaxRows())
  if (live.getMaxColumns() < data.columns.length) live.insertColumnsAfter(live.getMaxColumns(), data.columns.length - live.getMaxColumns())
  live.getRange(2, 1, values.length, data.columns.length).setValues(values)
  if (live.getLastRow() > last) live.getRange(last + 1, 1, live.getLastRow() - last, live.getMaxColumns()).clearContent()
  live.getRange('A1').setValue('Updated ' + now + ' · ' + data.rows.length + ' guests')
  props.setProperty('COPIED_AT', now)
}

/** Text is always written as text: a name or note starting with "=" must never run as a formula. */
function cell_(v) {
  if (v === null || v === '') return ''
  return typeof v === 'string' ? "'" + v : v
}

function readCampus_(props) {
  // CAMPUS is set only when the campuses share one project. Without it the script reads a campus's own project.
  const code = (props.getProperty('CAMPUS') || '').trim().toLowerCase()
  const suffix = code ? '_' + code : ''
  const conn = Jdbc.getConnection('jdbc:postgresql://' + props.getProperty('HOST') + ':5432/postgres'
    + '?user=sheet_reader' + suffix + '.' + props.getProperty('REF')
    + '&password=' + props.getProperty('PASSWORD'))
  try {
    const rows = conn.createStatement().executeQuery('select sheet' + suffix + '.copy()')
    rows.next()
    return JSON.parse(rows.getString(1))
  } finally {
    conn.close()
  }
}
