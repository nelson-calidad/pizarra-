// ============================================================
// Mi Tablero & Planificador Operativo de Calidad — Google Apps Script
// Hojas existentes: NOTAS | CHECKLIST | PERSONAS | ACTIVIDAD | ETIQUETAS | CONFIG
// Hojas nuevas:     ACTIVIDADES | EJECUCIONES | EVENTOS | PLAN_CALIDAD_2027
// ============================================================

const HEADERS = {
  NOTAS: [
    'ID','TEXTO','DESCRIPCION','ESTADO','FECHA','HORA',
    'CATEGORIA','PRIORIDAD','RESPONSABLE','COLOR','FIJADA',
    'X','Y','ANCHO','ALTO','CREADO_EN','ACTUALIZADO_EN',
    'COMPLETADO_EN','ARCHIVADO','RECORDATORIO','REPETICION','ORDEN','TIPO'
  ],
  CHECKLIST: ['ID','NOTA_ID','TEXTO','COMPLETADO','ORDEN'],
  PERSONAS:  ['ID','NOMBRE','ACTIVO','ORDEN','CREADO_EN','ACTUALIZADO_EN'],
  ACTIVIDAD: ['ID','NOTA_ID','ACCION','DETALLE','ANTES','DESPUES','ACTOR','CREADO_EN'],
  ETIQUETAS: ['ID','NOMBRE','COLOR'],
  CONFIG:    ['CLAVE','VALOR'],
  ACTIVIDADES: [
    'ID','NOMBRE','DESCRIPCION','FRECUENCIA','INTERVALO',
    'FECHA_INICIO','FECHA_FIN','VIGENTE_DESDE','SOLO_HABILES',
    'SUCURSAL','POR_SUCURSAL','RESPONSABLE','CATEGORIA',
    'TIPO_EVENTO','DESPLAZAMIENTO_DIAS','AVISO_DIAS','ESTADO',
    'NOTA_ORIGEN_ID','CREADO_POR','CREADO_EN','ACTUALIZADO_EN',
    'FLEXIBLE','DIA_INICIO_VENTANA','DIA_FIN_VENTANA',
    'IMPORT_ID','NOTAS','MODO_CUMPLIMIENTO','ACCION_CUMPLIMIENTO'
  ],
  EJECUCIONES: [
    'ID','ACTIVIDAD_ID','PERIODO','SUCURSAL','FECHA',
    'EJECUTOR','ESTADO','OBSERVACION','EVIDENCIA','MOTIVO',
    'COMPLETADO_EN','COMPLETADO_POR','EVENTO_ID',
    'NOMBRE_ACTIVIDAD','CREADO_EN','ACTUALIZADO_EN','INICIO_VENTANA',
    'MODO_CUMPLIMIENTO','ACCION_CUMPLIMIENTO','PARTICIPANTES','CONFIRMACIONES'
  ],
  EVENTOS: [
    'ID','TIPO','TITULO','FECHA','SUCURSAL','ESTADO',
    'NOTAS','CREADO_POR','CREADO_EN','ACTUALIZADO_EN'
  ],
  PLAN_CALIDAD_2027: [
    'ID','EJE','NOMBRE','ALCANCE','TIPO','FRECUENCIA',
    'MESES','TIPO_PROYECTO','PRIORIDAD','ESTADO',
    'RESPONSABLE','NOTAS','ORDEN','ACTUALIZADO_POR','CREADO_EN','ACTUALIZADO_EN','DIAS'
  ]
};

// ---- HTTP handlers ----

function doGet(e) {
  return jsonResponse_(route_(e.parameter || {}, false));
}

function doPost(e) {
  try {
    const body = JSON.parse(e.postData ? e.postData.contents : '{}');
    return jsonResponse_(route_(body, true));
  } catch (err) {
    return jsonResponse_({ success: false, error: err.message });
  }
}

function jsonResponse_(data) {
  return ContentService
    .createTextOutput(JSON.stringify(data))
    .setMimeType(ContentService.MimeType.JSON);
}

// ---- Autenticación y Seguridad (Script Properties + Hashing con Sal) ----
const SECURITY_SALT_KEY = 'SECURITY_SALT';
const RAC_HASH_KEY = 'USER_HASH_RAC';
const ANALISTA_HASH_KEY = 'USER_HASH_ANALISTA';
const SESSION_PREFIX = 'SESSION_';
const SESSION_EXPIRATION_DAYS = 14;

/**
 * Configura o actualiza las contraseñas para RAC y Analista en Script Properties (privado del servidor).
 * Se puede ejecutar manualmente desde la consola del editor de Apps Script.
 * Contraseñas iniciales sugeridas: 'RacAutosol2026!' y 'AnalistaAutosol2026!'.
 */
function configurarContrasenas(racPass, analistaPass) {
  const props = PropertiesService.getScriptProperties();
  let salt = props.getProperty(SECURITY_SALT_KEY);
  if (!salt) {
    salt = Utilities.getUuid();
    props.setProperty(SECURITY_SALT_KEY, salt);
  }
  if (racPass) {
    props.setProperty(RAC_HASH_KEY, hashPassword_(String(racPass).trim(), salt));
  }
  if (analistaPass) {
    props.setProperty(ANALISTA_HASH_KEY, hashPassword_(String(analistaPass).trim(), salt));
  }
  return { success: true, message: 'Contraseñas configuradas correctamente en Script Properties' };
}

function readPassFromConfig_(user) {
  try {
    const ss = SpreadsheetApp.getActive();
    if (!ss) return null;
    const sh = ss.getSheetByName('CONFIG');
    if (!sh || sh.getLastRow() < 2) return null;
    const rows = sh.getDataRange().getValues();
    const targetKey = user === 'RAC' ? 'PASS_RAC' : 'PASS_ANALISTA';
    const row = rows.find((r, i) => i > 0 && String(r[0]).trim().toUpperCase() === targetKey);
    if (!row) return null;
    const val = String(row[1] || '').trim();
    return val || null;
  } catch (_) {
    return null;
  }
}

function ensureDefaultAuth_() {
  const props = PropertiesService.getScriptProperties();
  let salt = props.getProperty(SECURITY_SALT_KEY);
  if (!salt) {
    salt = Utilities.getUuid();
    props.setProperty(SECURITY_SALT_KEY, salt);
  }
  // Si están definidas en la hoja CONFIG, se sincronizan
  const configRac = readPassFromConfig_('RAC');
  if (configRac) {
    props.setProperty(RAC_HASH_KEY, hashPassword_(configRac, salt));
  } else if (!props.getProperty(RAC_HASH_KEY)) {
    props.setProperty(RAC_HASH_KEY, hashPassword_('RacAutosol2026!', salt));
  }

  const configAnalista = readPassFromConfig_('ANALISTA');
  if (configAnalista) {
    props.setProperty(ANALISTA_HASH_KEY, hashPassword_(configAnalista, salt));
  } else if (!props.getProperty(ANALISTA_HASH_KEY)) {
    props.setProperty(ANALISTA_HASH_KEY, hashPassword_('AnalistaAutosol2026!', salt));
  }
}

function hashPassword_(password, salt) {
  const raw = salt + '::' + password;
  const digest = Utilities.computeDigest(Utilities.DigestAlgorithm.SHA_256, raw, Utilities.Charset.UTF_8);
  return digest.map(b => ('0' + (b & 0xFF).toString(16)).slice(-2)).join('');
}

function loginUser_(username, password) {
  ensureDefaultAuth_();
  const u = String(username || '').trim().toUpperCase();
  if (u !== 'RAC' && u !== 'ANALISTA') {
    return { success: false, error: 'Usuario no reconocido. Debe ser RAC o Analista.' };
  }
  const props = PropertiesService.getScriptProperties();
  const salt = props.getProperty(SECURITY_SALT_KEY);
  const targetKey = u === 'RAC' ? RAC_HASH_KEY : ANALISTA_HASH_KEY;
  const storedHash = props.getProperty(targetKey);
  const passFromConfig = readPassFromConfig_(u);

  const inputPass = String(password || '').trim();
  const computed = hashPassword_(inputPass, salt);

  const isValid = (storedHash && computed === storedHash) || (passFromConfig && inputPass === passFromConfig);
  if (!isValid) {
    return { success: false, error: 'Contraseña incorrecta.' };
  }

  const token = Utilities.getUuid().replace(/-/g, '') + Utilities.getUuid().replace(/-/g, '');
  const expiresAt = new Date(Date.now() + SESSION_EXPIRATION_DAYS * 24 * 60 * 60 * 1000).toISOString();
  const session = {
    user: u,
    createdAt: new Date().toISOString(),
    expiresAt: expiresAt
  };
  props.setProperty(SESSION_PREFIX + token, JSON.stringify(session));

  return {
    success: true,
    user: u,
    token: token,
    expiresAt: expiresAt
  };
}

function verifySession_(token) {
  if (!token || typeof token !== 'string') return null;
  const props = PropertiesService.getScriptProperties();
  const raw = props.getProperty(SESSION_PREFIX + token);
  if (!raw) return null;
  try {
    const session = JSON.parse(raw);
    if (!session || !session.expiresAt || !session.user) return null;
    if (new Date(session.expiresAt).getTime() < Date.now()) {
      props.deleteProperty(SESSION_PREFIX + token);
      return null;
    }
    return session;
  } catch (_) {
    return null;
  }
}

function logoutUser_(token) {
  if (token && typeof token === 'string') {
    PropertiesService.getScriptProperties().deleteProperty(SESSION_PREFIX + token);
  }
  return { success: true };
}

// ---- Autenticación por clave compartida (compatibilidad de transición) ----
function checkAuth_(p) {
  try {
    const ss = SpreadsheetApp.getActive();
    if (!ss) return false;
    const sh = ss.getSheetByName('CONFIG');
    if (!sh || sh.getLastRow() < 2) return false;
    const rows = sh.getDataRange().getValues();
    const row = rows.find((r, i) => i > 0 && String(r[0]).trim().toUpperCase() === 'ACCESS_KEY');
    if (!row) return false;
    const expected = String(row[1] || '').trim();
    if (!expected) return false;
    const received = String(p.key || '').trim();
    return received === expected;
  } catch (err) {
    Logger.log('Error en checkAuth_: ' + err.message);
    return false;
  }
}

// ---- Router ----

function route_(p, isWrite) {
  const lock = isWrite ? LockService.getScriptLock() : null;
  try {
    const a = p.action;

    // Login no requiere autenticación previa
    if (a === 'login') {
      return loginUser_(p.user, p.password);
    }

    // Verificación de sesión individual por token
    let authenticatedUser = null;
    const session = verifySession_(p.token);
    if (session) {
      authenticatedUser = session.user;
    } else if (checkAuth_(p)) {
      // Compatibilidad con clave compartida mientras se realiza la migración
      authenticatedUser = (p.user && (p.user === 'ANALISTA' || p.user === 'RAC')) ? p.user : 'RAC';
    } else {
      return { success: false, code: 401, error: 'NO_AUTORIZADO' };
    }

    if (a === 'logout') {
      return logoutUser_(p.token);
    }

    if (a === 'checkSession') {
      return { success: true, user: authenticatedUser };
    }

    if (lock) lock.waitLock(15000);

    if (a === 'setupSpreadsheet') return { success: true, data: setupSpreadsheet(), message: 'Hojas preparadas' };

    // NOTAS (compatibilidad total con versión previa + privacidad de pizarra RAC)
    if (a === 'getNotes') {
      let rows = readAll_('NOTAS');
      if (authenticatedUser === 'ANALISTA') {
        rows = rows.filter(n => {
          const r = String(n.RESPONSABLE || '').trim().toUpperCase();
          return r !== 'RAC' && r !== 'NELSON';
        });
      }
      return { success: true, data: rows };
    }
    if (a === 'getNote') {
      const found = readAll_('NOTAS').find(n => n.ID === p.id) || null;
      if (found && authenticatedUser === 'ANALISTA') {
        const r = String(found.RESPONSABLE || '').trim().toUpperCase();
        if (r === 'RAC' || r === 'NELSON') return { success: true, data: null };
      }
      return { success: true, data: found };
    }
    if (a === 'createNote')   return createNote_(Object.assign({}, p.data || {}, { ACTOR: authenticatedUser }));
    if (a === 'updateNote' || a === 'moveNote') return update_('NOTAS', p.id, p.data || {}, true);
    if (a === 'deleteNote')   return del_('NOTAS', p.id);
    if (a === 'archiveNote')  return update_('NOTAS', p.id, { ESTADO: 'ARCHIVADO', ARCHIVADO: true });
    if (a === 'completeNote') return update_('NOTAS', p.id, { ESTADO: 'HECHO', COMPLETADO_EN: new Date().toISOString() });
    if (a === 'reopenNote')   return update_('NOTAS', p.id, { ESTADO: 'PENDIENTE', COMPLETADO_EN: '' });

    // PERSONAS
    if (a === 'getPeople')    return { success: true, data: readAll_('PERSONAS').filter(x => x.ACTIVO !== false && x.ACTIVO !== 'FALSE') };
    if (a === 'createPerson') return createPerson_(p.data || {});
    if (a === 'updatePerson') return update_('PERSONAS', p.id, p.data || {});
    if (a === 'deletePerson') return update_('PERSONAS', p.id, { ACTIVO: false });

    // ACTIVIDAD (historial de cambios)
    if (a === 'getActivity') {
      let rows = readAll_('ACTIVIDAD');
      if (p.noteId) rows = rows.filter(r => r.NOTA_ID === p.noteId);
      return { success: true, data: rows.slice(-150) };
    }
    if (a === 'createActivity') return createActivity_(Object.assign({}, p.data || {}, { ACTOR: authenticatedUser }));

    // CHECKLIST
    if (a === 'getChecklist')        return { success: true, data: readAll_('CHECKLIST').filter(r => r.NOTA_ID === p.noteId) };
    if (a === 'createChecklistItem') return createChecklistItem_(p.data || {});
    if (a === 'updateChecklistItem') return update_('CHECKLIST', p.id, p.data || {}, true);
    if (a === 'deleteChecklistItem') return del_('CHECKLIST', p.id);

    // ETIQUETAS
    if (a === 'getTags') return { success: true, data: readAll_('ETIQUETAS') };

    // PLANIFICADOR DE CALIDAD (ACTIVIDADES + EJECUCIONES + EVENTOS - Lectura rápida unificada)
    if (a === 'getPlanner') {
      return {
        success: true,
        data: getPlannerFast_()
      };
    }

    if (a === 'upsertActivity')   return upsert_('ACTIVIDADES', p.id || (p.data && p.data.ID), p.data || {});
    if (a === 'batchUpsertActivities') return batchUpsertActivities_(p.data || []);
    if (a === 'deleteActivity')   return del_('ACTIVIDADES', p.id);

    // EJECUCIONES: El backend sella el operador autenticado que realizó o modificó la acción
    if (a === 'upsertExecution') {
      const execData = Object.assign({}, p.data || {});
      if (execData.ESTADO === 'REALIZADA' || execData.COMPLETADO_POR) {
        execData.COMPLETADO_POR = authenticatedUser;
        if (!execData.COMPLETADO_EN) execData.COMPLETADO_EN = new Date().toISOString();
      }
      return upsert_('EJECUCIONES', p.id || execData.ID, execData);
    }

    if (a === 'batchUpsertExecutions') {
      const items = Array.isArray(p.data) ? p.data.map(item => {
        const copy = Object.assign({}, item);
        if (copy.ESTADO === 'REALIZADA' || copy.COMPLETADO_POR) {
          copy.COMPLETADO_POR = authenticatedUser;
          if (!copy.COMPLETADO_EN) copy.COMPLETADO_EN = new Date().toISOString();
        }
        return copy;
      }) : [];
      return batchUpsertExecutions_(items);
    }

    if (a === 'deleteExecution')  return del_('EJECUCIONES', p.id);

    if (a === 'upsertEvent')      return upsert_('EVENTOS', p.id || (p.data && p.data.ID), p.data || {});
    if (a === 'deleteEvent')      return del_('EVENTOS', p.id);

    // PLAN DE CALIDAD 2027 (Hoja PLAN_CALIDAD_2027)
    if (a === 'getPlan2027') {
      return { success: true, data: readAll_('PLAN_CALIDAD_2027') };
    }
    if (a === 'seedPlan2027') {
      return seedPlan2027_(p.data || [], authenticatedUser);
    }
    if (a === 'upsertPlan2027Item') {
      const itemData = Object.assign({}, p.data || {}, { ACTUALIZADO_POR: authenticatedUser });
      return upsertPlan2027Item_(p.id || itemData.ID, itemData);
    }
    if (a === 'deletePlan2027Item') {
      return deletePlan2027Item_(p.id);
    }
    if (a === 'repairPlan2027Ids') {
      return repairPlan2027Ids_();
    }

    return { success: false, error: 'Acción no reconocida: ' + a };
  } catch (err) {
    return { success: false, error: err.message };
  } finally {
    if (lock) {
      try { lock.releaseLock(); } catch (_) {}
    }
  }
}

// ---- Setup / Migración no destructiva ----

function setupSpreadsheet() {
  const s = SpreadsheetApp.getActive();
  const created = [];
  Object.keys(HEADERS).forEach(name => {
    let sh = s.getSheetByName(name);
    if (!sh) {
      sh = s.insertSheet(name);
      sh.appendRow(HEADERS[name]);
      created.push(name + ' (nueva)');
    } else {
      const added = ensureSheetHeaders_(sh, HEADERS[name]);
      if (added.length) created.push(name + ': +' + added.join(','));
    }
  });
  initPeople_();
  const planSh = s.getSheetByName('PLAN_CALIDAD_2027');
  if (planSh) formatPlan2027Sheet_(planSh);
  return created.length ? created : ['Sin cambios'];
}

function getPlannerFast_() {
  const ss = SpreadsheetApp.getActive();
  const tz = ss.getSpreadsheetTimeZone() || 'America/Argentina/Jujuy';
  return {
    activities: readSheetDirect_(ss, 'ACTIVIDADES', tz),
    executions: readSheetDirect_(ss, 'EJECUCIONES', tz),
    events: readSheetDirect_(ss, 'EVENTOS', tz)
  };
}

function readSheetDirect_(ss, name, tz) {
  let sh = ss.getSheetByName(name);
  if (!sh) {
    if (HEADERS[name]) {
      sh = ss.insertSheet(name);
      sh.appendRow(HEADERS[name]);
    }
    return [];
  }
  const rows = sh.getDataRange().getValues();
  if (rows.length < 2) return [];
  const headers = rows[0].map(String);
  return rows.slice(1).map(row =>
    headers.reduce((obj, key, i) => {
      const val = row[i];
      if (val instanceof Date) {
        obj[key] = key.indexOf('FECHA') === 0
          ? Utilities.formatDate(val, tz, 'yyyy-MM-dd')
          : val.toISOString();
      } else {
        obj[key] = val;
      }
      return obj;
    }, {})
  );
}

function ensurePlannerSheets_() {
  const s = SpreadsheetApp.getActive();
  ['ACTIVIDADES', 'EJECUCIONES', 'EVENTOS'].forEach(name => {
    let sh = s.getSheetByName(name);
    if (!sh) {
      sh = s.insertSheet(name);
      sh.appendRow(HEADERS[name]);
    }
  });
}

// Agrega columnas faltantes al FINAL de la hoja, sin tocar los datos existentes.
function ensureSheetHeaders_(sheet, requiredHeaders) {
  if (sheet.getLastColumn() === 0) {
    sheet.appendRow(requiredHeaders);
    return requiredHeaders;
  }
  const existing = sheet.getRange(1, 1, 1, sheet.getLastColumn()).getValues()[0].map(String);
  const toAdd = requiredHeaders.filter(h => !existing.includes(h));
  toAdd.forEach(h => {
    const col = sheet.getLastColumn() + 1;
    sheet.getRange(1, col).setValue(h);
  });
  return toAdd;
}

function initPeople_() {
  const sh = SpreadsheetApp.getActive().getSheetByName('PERSONAS');
  if (!sh || sh.getLastRow() > 1) return;
  const now = new Date().toISOString();
  const defaults = ['RAC', 'Analista', 'Compartida'];
  defaults.forEach((name, i) => {
    sh.appendRow([Utilities.getUuid(), name, true, i, now, now]);
  });
}

// ---- Sheet utils ----

function getSheet_(name) {
  let sh = SpreadsheetApp.getActive().getSheetByName(name);
  if (!sh && HEADERS[name]) {
    sh = SpreadsheetApp.getActive().insertSheet(name);
    sh.appendRow(HEADERS[name]);
  }
  if (!sh) throw new Error('Hoja no encontrada: ' + name + '. Ejecutá setupSpreadsheet primero.');
  return sh;
}

function readAll_(name) {
  const sh = getSheet_(name);
  const rows = sh.getDataRange().getValues();
  if (rows.length < 2) return [];
  const headers = rows[0].map(String);
  const tz = SpreadsheetApp.getActive().getSpreadsheetTimeZone() || 'America/Argentina/Jujuy';
  return rows.slice(1).map(row =>
    headers.reduce((obj, key, i) => {
      const val = row[i];
      if (val instanceof Date) {
        obj[key] = key.indexOf('FECHA') === 0
          ? Utilities.formatDate(val, tz, 'yyyy-MM-dd')
          : val.toISOString();
      } else {
        obj[key] = val;
      }
      return obj;
    }, {})
  );
}

function appendRow_(name, obj) {
  const sh = getSheet_(name);
  const headers = sh.getRange(1, 1, 1, sh.getLastColumn()).getValues()[0].map(String);
  sh.appendRow(headers.map(k => {
    const v = obj[k];
    if (v === undefined || v === null) return '';
    // Prefijar fechas YYYY-MM-DD como texto plano para evitar desfasaje de zona horaria
    if (typeof v === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(v)) return "'" + v;
    return v;
  }));
}

// ---- CRUD genérico e idempotente ----

function upsert_(name, id, data) {
  const sh = getSheet_(name);
  ensureSheetHeaders_(sh, HEADERS[name] || []);
  const all = sh.getDataRange().getValues();
  const headers = all[0].map(String);
  const targetId = String(id || data.ID || Utilities.getUuid());
  const now = new Date().toISOString();
  const rowIdx = all.findIndex((row, i) => i > 0 && cellIdMatches_(row[0], targetId));

  if (rowIdx < 1) {
    const obj = Object.assign({ ID: targetId, CREADO_EN: now, ACTUALIZADO_EN: now }, data, { ID: targetId });
    appendRow_(name, obj);
    return { success: true, data: obj, message: 'Creado' };
  }

  data.ACTUALIZADO_EN = data.ACTUALIZADO_EN || now;
  // Si el ID en la celda era una Date, reescribirlo como texto plano para futuras ediciones
  if (all[rowIdx][0] instanceof Date) {
    sh.getRange(rowIdx + 1, 1).setValue(normalizePlanCell_('ID', targetId));
  }
  headers.forEach((key, colIdx) => {
    if (Object.prototype.hasOwnProperty.call(data, key)) {
      const v = data[key];
      const cellVal = (typeof v === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(v)) ? "'" + v : (v === undefined || v === null ? '' : v);
      sh.getRange(rowIdx + 1, colIdx + 1).setValue(cellVal);
    }
  });
  return { success: true, data: Object.assign({ ID: targetId }, data), message: 'Actualizado' };
}

function batchUpsertActivities_(items) {
  if (!Array.isArray(items) || !items.length) return { success: true, data: [] };
  const sh = getSheet_('ACTIVIDADES');
  ensureSheetHeaders_(sh, HEADERS.ACTIVIDADES);
  const all = sh.getDataRange().getValues();
  const headers = all[0].map(String);
  const existingMap = new Map();
  for (let i = 1; i < all.length; i++) {
    existingMap.set(String(all[i][0]), i + 1);
  }
  const now = new Date().toISOString();
  items.forEach(item => {
    if (!item || !item.ID) return;
    const id = String(item.ID);
    const rowNum = existingMap.get(id);
    if (!rowNum) {
      const obj = Object.assign({ ID: id, CREADO_EN: now, ACTUALIZADO_EN: now }, item);
      appendRow_('ACTIVIDADES', obj);
      existingMap.set(id, sh.getLastRow());
    } else {
      item.ACTUALIZADO_EN = item.ACTUALIZADO_EN || now;
      headers.forEach((key, colIdx) => {
        if (Object.prototype.hasOwnProperty.call(item, key)) {
          const v = item[key];
          const cellVal = (typeof v === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(v)) ? "'" + v : (v === undefined || v === null ? '' : v);
          sh.getRange(rowNum, colIdx + 1).setValue(cellVal);
        }
      });
    }
  });
  return { success: true, data: { count: items.length } };
}

function batchUpsertExecutions_(items) {
  if (!Array.isArray(items) || !items.length) return { success: true, data: [] };
  const sh = getSheet_('EJECUCIONES');
  ensureSheetHeaders_(sh, HEADERS.EJECUCIONES);
  const all = sh.getDataRange().getValues();
  const headers = all[0].map(String);
  const existingMap = new Map();
  for (let i = 1; i < all.length; i++) {
    existingMap.set(String(all[i][0]), i + 1);
  }
  const now = new Date().toISOString();
  items.forEach(item => {
    if (!item || !item.ID) return;
    const id = String(item.ID);
    const rowNum = existingMap.get(id);
    if (!rowNum) {
      // Solo insertar si no existe (no pisar estados ya completados por otro usuario)
      const obj = Object.assign({ CREADO_EN: now, ACTUALIZADO_EN: now }, item);
      appendRow_('EJECUCIONES', obj);
      existingMap.set(id, sh.getLastRow());
    }
  });
  return { success: true, data: { count: items.length } };
}

function update_(name, id, data, createIfMissing) {
  const sh = getSheet_(name);
  const all = sh.getDataRange().getValues();
  const headers = all[0].map(String);
  const rowIdx = all.findIndex((row, i) => i > 0 && String(row[0]) === String(id));
  if (rowIdx < 1) {
    if (createIfMissing && id) return upsert_(name, id, data);
    return { success: false, error: 'Registro no encontrado: ' + id };
  }
  data.ACTUALIZADO_EN = data.ACTUALIZADO_EN || new Date().toISOString();
  headers.forEach((key, colIdx) => {
    if (Object.prototype.hasOwnProperty.call(data, key)) {
      sh.getRange(rowIdx + 1, colIdx + 1).setValue(data[key]);
    }
  });
  return { success: true, data: Object.assign({ ID: id }, data), message: 'Actualizado' };
}

function del_(name, id) {
  const sh = getSheet_(name);
  const all = sh.getDataRange().getValues();
  const rowIdx = all.findIndex((row, i) => i > 0 && String(row[0]) === String(id));
  if (rowIdx < 1) return { success: true, data: { id }, message: 'Ya eliminado' };
  sh.deleteRow(rowIdx + 1);
  return { success: true, data: { id }, message: 'Eliminado' };
}

// ---- Creadores específicos (idempotentes por ID) ----

function createNote_(data) {
  const now = new Date().toISOString();
  const id = data.ID || Utilities.getUuid();
  const sh = getSheet_('NOTAS');
  const all = sh.getDataRange().getValues();
  if (all.some((r, i) => i > 0 && String(r[0]) === String(id))) {
    return update_('NOTAS', id, data, true);
  }
  const obj = Object.assign({
    ID: id,
    TEXTO: '', DESCRIPCION: '', ESTADO: 'PENDIENTE',
    FECHA: '', HORA: '', CATEGORIA: 'General', PRIORIDAD: 'NORMAL',
    RESPONSABLE: '', COLOR: 'yellow', FIJADA: false,
    X: 120, Y: 120, ANCHO: 264, ALTO: 155,
    CREADO_EN: now, ACTUALIZADO_EN: now,
    COMPLETADO_EN: '', ARCHIVADO: false, RECORDATORIO: false,
    REPETICION: '', ORDEN: 0, TIPO: 'NOTA'
  }, data, { ID: id });
  appendRow_('NOTAS', obj);
  return { success: true, data: obj, message: 'Nota creada' };
}

function createPerson_(data) {
  const now = new Date().toISOString();
  const existing = readAll_('PERSONAS');
  const name = String(data.NOMBRE || '').trim().toLowerCase();
  const found = existing.find(p => String(p.NOMBRE).trim().toLowerCase() === name);
  if (found) return { success: true, data: found, message: 'Persona ya existente' };
  const obj = Object.assign({
    ID: data.ID || Utilities.getUuid(),
    NOMBRE: '', ACTIVO: true, ORDEN: existing.length,
    CREADO_EN: now, ACTUALIZADO_EN: now
  }, data);
  appendRow_('PERSONAS', obj);
  return { success: true, data: obj, message: 'Persona creada' };
}

function createActivity_(data) {
  const obj = Object.assign({
    ID: data.ID || Utilities.getUuid(),
    NOTA_ID: '', ACCION: '', DETALLE: '',
    ANTES: '', DESPUES: '', ACTOR: '',
    CREADO_EN: new Date().toISOString()
  }, data);
  appendRow_('ACTIVIDAD', obj);
  return { success: true, data: obj };
}

function createChecklistItem_(data) {
  const id = data.ID || Utilities.getUuid();
  const sh = getSheet_('CHECKLIST');
  const all = sh.getDataRange().getValues();
  if (all.some((r, i) => i > 0 && String(r[0]) === String(id))) {
    return update_('CHECKLIST', id, data, true);
  }
  const obj = Object.assign({
    ID: id,
    NOTA_ID: '', TEXTO: '', COMPLETADO: false, ORDEN: 0
  }, data, { ID: id });
  appendRow_('CHECKLIST', obj);
  return { success: true, data: obj };
}

// ---- Plan de Calidad 2027 (PLAN_CALIDAD_2027) ----

function normalizePlanCell_(key, val) {
  if (val === undefined || val === null) return '';
  if (key === 'ID') {
    const s = String(val).trim();
    return s ? "'" + s : '';
  }
  if (key === 'MESES' || key === 'DIAS') {
    const s = key === 'MESES'
      ? (Array.isArray(val) ? val.join(',') : String(val).trim())
      : (typeof val === 'object' ? JSON.stringify(val) : String(val).trim());
    return s ? "'" + s : '';
  }
  if (typeof val === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(val)) return "'" + val;
  return val;
}

function cellIdMatches_(cellVal, targetId) {
  const t = String(targetId || '').trim();
  if (!t) return false;
  if (cellVal instanceof Date) {
    return cellVal.toISOString() === t;
  }
  return String(cellVal || '').trim() === t;
}

function deletePlan2027Item_(id) {
  const sh = getSheet_('PLAN_CALIDAD_2027');
  const all = sh.getDataRange().getValues();
  for (let i = 1; i < all.length; i++) {
    if (cellIdMatches_(all[i][0], id)) {
      sh.deleteRow(i + 1);
      return { success: true, data: { id, deleted: 1 }, message: 'Eliminado' };
    }
  }
  return { success: true, data: { id, deleted: 0 }, message: 'Ya eliminado' };
}

/**
 * Repara IDs que Google Sheets convirtió en fecha (ej. "8-8" -> Date) y elimina
 * filas duplicadas viejas conservando siempre la versión más reciente.
 */
function repairPlan2027Ids_() {
  const sh = getSheet_('PLAN_CALIDAD_2027');
  ensureSheetHeaders_(sh, HEADERS.PLAN_CALIDAD_2027);
  const all = sh.getDataRange().getValues();
  if (all.length < 2) return { success: true, data: [], message: 'Sin registros' };

  const headers = all[0].map(String);
  const byKey = new Map();
  const orderKeys = [];
  let fixedDates = 0;
  let removedDupes = 0;

  for (let i = 1; i < all.length; i++) {
    const row = all[i];
    const rawId = row[0];
    let key;
    let cleanId;
    if (rawId instanceof Date) {
      key = rawId.toISOString();
      cleanId = 'p-' + (rawId.getMonth() + 1) + '-' + rawId.getDate() + '-' + i;
      fixedDates++;
    } else {
      const s = String(rawId || '').trim();
      if (!s) continue;
      key = s;
      cleanId = /^\d{4}-\d{2}-\d{2}T/.test(s) ? 'p-' + s.slice(5, 10) + '-' + i : s;
    }

    const obj = {};
    headers.forEach((h, idx) => { obj[h] = row[idx]; });

    if (byKey.has(key)) {
      // Conservar el ID limpio del registro previo y pisar con la versión más reciente
      const prev = byKey.get(key);
      obj.ID = prev.ID;
      byKey.set(key, obj);
      removedDupes++;
    } else {
      obj.ID = cleanId;
      byKey.set(key, obj);
      orderKeys.push(key);
    }
  }

  const finalRows = orderKeys.map((k, idx) => {
    const obj = byKey.get(k);
    if (!obj.ORDEN) obj.ORDEN = idx + 1;
    return headers.map(h => normalizePlanCell_(h, obj[h]));
  });

  if (all.length > 1) {
    sh.getRange(2, 1, all.length - 1, headers.length).clearContent();
    if (all.length - 1 > finalRows.length) {
      sh.deleteRows(finalRows.length + 2, (all.length - 1) - finalRows.length);
    }
  }
  if (finalRows.length) {
    sh.getRange(2, 1, finalRows.length, headers.length).setValues(finalRows);
  }
  formatPlan2027Sheet_(sh);
  return {
    success: true,
    data: readAll_('PLAN_CALIDAD_2027'),
    message: 'Reparados ' + fixedDates + ' IDs y eliminados ' + removedDupes + ' duplicados'
  };
}

function repararIdsPlan2027() {
  return repairPlan2027Ids_();
}

function formatPlan2027Sheet_(sh) {
  try {
    const headers = HEADERS.PLAN_CALIDAD_2027;
    const cols = headers.length;
    sh.setFrozenRows(1);

    const headerRange = sh.getRange(1, 1, 1, cols);
    headerRange
      .setBackground('#19344b')
      .setFontColor('#ffffff')
      .setFontWeight('bold')
      .setHorizontalAlignment('center')
      .setVerticalAlignment('middle');
    sh.setRowHeight(1, 30);

    const widths = [95, 220, 260, 130, 95, 130, 135, 145, 105, 110, 120, 320, 70, 120, 155, 155, 180];
    widths.forEach((w, idx) => {
      if (idx < cols) sh.setColumnWidth(idx + 1, w);
    });

    const lastRow = sh.getLastRow();
    if (lastRow > 1) {
      const dataRange = sh.getRange(2, 1, lastRow - 1, cols);
      dataRange.setVerticalAlignment('middle');
      sh.getRange(2, 1, lastRow - 1, 1).setNumberFormat('@'); // ID siempre texto plano
      sh.getRange(2, 7, lastRow - 1, 1).setNumberFormat('@'); // MESES siempre texto plano
      if (cols >= 17) sh.getRange(2, 17, lastRow - 1, 1).setNumberFormat('@'); // DIAS siempre texto plano
      sh.getRange(2, 3, lastRow - 1, 1).setWrap(true);
      sh.getRange(2, 12, lastRow - 1, 1).setWrap(true);

      const bandings = sh.getBandings();
      if (!bandings || bandings.length === 0) {
        sh.getRange(1, 1, lastRow, cols)
          .applyRowBanding(SpreadsheetApp.BandingTheme.LIGHT_GREY, true, false)
          .setHeaderRowColor('#19344b')
          .setFirstRowColor('#ffffff')
          .setSecondRowColor('#f6f8fa');
      }
    }

    if (!sh.getFilter()) {
      sh.getRange(1, 1, Math.max(lastRow, 1), cols).createFilter();
    }
  } catch (err) {
    Logger.log('Error formateando PLAN_CALIDAD_2027: ' + err.message);
  }
}

function seedPlan2027_(items, actor) {
  const sh = getSheet_('PLAN_CALIDAD_2027');
  ensureSheetHeaders_(sh, HEADERS.PLAN_CALIDAD_2027);
  if (sh.getLastRow() > 1) {
    return { success: true, data: readAll_('PLAN_CALIDAD_2027'), message: 'Ya inicializada' };
  }
  if (!Array.isArray(items) || !items.length) {
    formatPlan2027Sheet_(sh);
    return { success: true, data: [], message: 'Sin registros para sembrar' };
  }

  const headers = sh.getRange(1, 1, 1, sh.getLastColumn()).getValues()[0].map(String);
  const now = new Date().toISOString();
  const rows = items.map((item, idx) => {
    const obj = Object.assign({
      ID: item.ID || Utilities.getUuid(),
      EJE: '',
      NOMBRE: '',
      ALCANCE: 'Jujuy y Salta',
      TIPO: 'plan',
      FRECUENCIA: 'Mensual',
      MESES: '',
      TIPO_PROYECTO: '',
      PRIORIDAD: 'Sin definir',
      ESTADO: 'Pendiente',
      RESPONSABLE: 'Sin asignar',
      NOTAS: '',
      ORDEN: idx + 1,
      ACTUALIZADO_POR: actor || 'RAC',
      CREADO_EN: now,
      ACTUALIZADO_EN: now
    }, item, {
      ORDEN: item.ORDEN !== undefined && item.ORDEN !== '' ? item.ORDEN : idx + 1,
      ACTUALIZADO_POR: actor || 'RAC',
      CREADO_EN: item.CREADO_EN || now,
      ACTUALIZADO_EN: now
    });
    return headers.map(k => normalizePlanCell_(k, obj[k]));
  });

  sh.getRange(2, 1, rows.length, headers.length).setValues(rows);
  formatPlan2027Sheet_(sh);
  return { success: true, data: readAll_('PLAN_CALIDAD_2027'), message: 'Plan 2027 cargado (' + rows.length + ' registros)' };
}

function upsertPlan2027Item_(id, data) {
  const sh = getSheet_('PLAN_CALIDAD_2027');
  ensureSheetHeaders_(sh, HEADERS.PLAN_CALIDAD_2027);
  const all = sh.getDataRange().getValues();
  const headers = all[0].map(String);
  const targetId = String(id || data.ID || Utilities.getUuid());
  const now = new Date().toISOString();
  const rowIdx = all.findIndex((row, i) => i > 0 && cellIdMatches_(row[0], targetId));

  if (rowIdx < 1) {
    const obj = Object.assign({
      ID: targetId,
      EJE: '',
      NOMBRE: '',
      ALCANCE: 'Jujuy y Salta',
      TIPO: 'plan',
      FRECUENCIA: 'Mensual',
      MESES: '',
      TIPO_PROYECTO: '',
      PRIORIDAD: 'Sin definir',
      ESTADO: 'Pendiente',
      RESPONSABLE: 'Sin asignar',
      NOTAS: '',
      ORDEN: Math.max(all.length, 1),
      ACTUALIZADO_POR: '',
      CREADO_EN: now,
      ACTUALIZADO_EN: now
    }, data, { ID: targetId });
    sh.appendRow(headers.map(k => normalizePlanCell_(k, obj[k])));
    if (sh.getLastRow() === 2) formatPlan2027Sheet_(sh);
    return { success: true, data: obj, message: 'Creado' };
  }

  data.ACTUALIZADO_EN = data.ACTUALIZADO_EN || now;
  // Si el ID en la celda era una Date, reescribirlo como texto plano para futuras ediciones
  if (all[rowIdx][0] instanceof Date) {
    sh.getRange(rowIdx + 1, 1).setValue(normalizePlanCell_('ID', targetId));
  }
  headers.forEach((key, colIdx) => {
    if (Object.prototype.hasOwnProperty.call(data, key)) {
      sh.getRange(rowIdx + 1, colIdx + 1).setValue(normalizePlanCell_(key, data[key]));
    }
  });
  return { success: true, data: Object.assign({ ID: targetId }, data), message: 'Actualizado' };
}
