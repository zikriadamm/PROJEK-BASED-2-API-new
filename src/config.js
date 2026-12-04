const path = require('path');
const fs = require('fs');

// Parser .env murni berbasis fs bawaan Node.js (tanpa dependensi eksternal)
const envPath = path.join(__dirname, '..', '.env');
if (fs.existsSync(envPath)) {
  const envContent = fs.readFileSync(envPath, 'utf-8');
  envContent.split(/\r?\n/).forEach((line) => {
    const trimmed = line.trim();
    if (!trimmed || trimmed.startsWith('#')) return;
    const idx = trimmed.indexOf('=');
    if (idx === -1) return;
    const key = trimmed.substring(0, idx).trim();
    let val = trimmed.substring(idx + 1).trim();
    if ((val.startsWith('"') && val.endsWith('"')) || (val.startsWith("'") && val.endsWith("'"))) {
      val = val.slice(1, -1);
    }
    if (!process.env[key]) {
      process.env[key] = val;
    }
  });
}

const NODE_ENV = process.env.NODE_ENV || 'development';
const hasApiKey = Boolean(process.env.API_KEY);
const hasJwtSecret = Boolean(process.env.JWT_SECRET);

if (!hasApiKey || !hasJwtSecret) {
  if (NODE_ENV === 'production') {
    throw new Error(
      '[Config Error] API_KEY dan JWT_SECRET wajib diatur di environment saat NODE_ENV=production.'
    );
  }
  console.warn(
    '[Config Warning] API_KEY atau JWT_SECRET belum diatur di file .env. Memakai default template .env.example (hanya untuk development).'
  );
}

module.exports = {
  PORT: parseInt(process.env.PORT, 10) || 3000,
  API_KEY: process.env.API_KEY || 'ganti-dengan-api-key-anda',
  JWT_SECRET: process.env.JWT_SECRET || 'ganti-dengan-rahasia-jwt-minimal-32-karakter',
  CORS_ORIGIN: process.env.CORS_ORIGIN || '*',
  NODE_ENV,
  DATA_DIR: path.join(__dirname, '..', 'data'),
  FILES: {
    ACTIVITIES: path.join(__dirname, '..', 'data', 'activities.json'),
    EXPENSES: path.join(__dirname, '..', 'data', 'expenses.json'),
    USERS: path.join(__dirname, '..', 'data', 'users.json')
  }
};
