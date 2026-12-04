const fs = require('fs/promises');
const path = require('path');
const config = require('./config');

// Antrean tunggal lintas file agar operasi relasi (activities <-> expenses) bersifat atomik tanpa race condition
let dataQueue = Promise.resolve();

function withDataLock(fn) {
  const next = dataQueue.then(fn, fn);
  dataQueue = next.catch(() => {});
  return next;
}

async function readJSONUnlocked(filePath, defaultValue = []) {
  try {
    const data = await fs.readFile(filePath, 'utf-8');
    return JSON.parse(data);
  } catch (err) {
    if (err.code === 'ENOENT') {
      await writeJSONUnlocked(filePath, defaultValue);
      return defaultValue;
    }
    throw err;
  }
}

async function writeJSONUnlocked(filePath, data) {
  await fs.mkdir(path.dirname(filePath), { recursive: true });
  const serialized = JSON.stringify(data, null, 2) + '\n';
  const tmpPath = `${filePath}.${process.pid}.${Date.now()}.tmp`;
  await fs.writeFile(tmpPath, serialized, 'utf-8');
  try {
    await fs.rename(tmpPath, filePath);
  } catch (err) {
    await fs.copyFile(tmpPath, filePath);
    await fs.unlink(tmpPath).catch(() => {});
  }
}

function readJSON(filePath, defaultValue = []) {
  return withDataLock(() => readJSONUnlocked(filePath, defaultValue));
}

function writeJSON(filePath, data) {
  return withDataLock(() => writeJSONUnlocked(filePath, data));
}

function updateJSON(filePath, mutator, defaultValue = []) {
  return withDataLock(async () => {
    const items = await readJSONUnlocked(filePath, defaultValue);
    const ctx = {
      getActivities: () => readJSONUnlocked(config.FILES.ACTIVITIES, []),
      getExpenses: () => readJSONUnlocked(config.FILES.EXPENSES, [])
    };
    const outcome = await mutator(items, ctx);
    if (outcome && outcome.commit === false) {
      return outcome;
    }
    const nextData = outcome && outcome.data !== undefined ? outcome.data : items;
    await writeJSONUnlocked(filePath, nextData);
    return outcome;
  });
}

function nextId(items) {
  if (!Array.isArray(items) || items.length === 0) return 1;
  return items.reduce((max, item) => Math.max(max, Number(item.id) || 0), 0) + 1;
}

module.exports = {
  getActivities: () => readJSON(config.FILES.ACTIVITIES, []),
  saveActivities: (data) => writeJSON(config.FILES.ACTIVITIES, data),
  updateActivities: (mutator) => updateJSON(config.FILES.ACTIVITIES, mutator, []),
  getExpenses: () => readJSON(config.FILES.EXPENSES, []),
  saveExpenses: (data) => writeJSON(config.FILES.EXPENSES, data),
  updateExpenses: (mutator) => updateJSON(config.FILES.EXPENSES, mutator, []),
  getUsers: () => readJSON(config.FILES.USERS, []),
  saveUsers: (data) => writeJSON(config.FILES.USERS, data),
  nextId
};
