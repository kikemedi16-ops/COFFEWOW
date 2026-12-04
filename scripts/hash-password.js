'use strict';
// Genera el valor para ADMIN_PASSWORD_HASH.
// Uso:  node scripts/hash-password.js "TuNuevaContraseña"
//  o:   docker compose run --rm app node scripts/hash-password.js "TuNuevaContraseña"
const crypto = require('node:crypto');
const pw = process.argv[2];
if (!pw) { console.error('Uso: node scripts/hash-password.js "TuNuevaContraseña"'); process.exit(1); }
const iter = 210000;
const salt = crypto.randomBytes(16);
const hash = crypto.pbkdf2Sync(pw, salt, iter, 32, 'sha256');
console.log(`pbkdf2_sha256:${iter}:${salt.toString('hex')}:${hash.toString('hex')}`);
