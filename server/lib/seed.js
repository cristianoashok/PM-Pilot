'use strict';
/* The one ready-made account on a fresh install: Test and demo (an Admin with no projects, so new ones can be created).
   Only the salt and the scrypt hash are here, never the password. It is created only when there are no accounts at all,
   and only when the host asks for it (the server entry and the desktop app do; tests do not). Set PMP_NO_SEED=1 to turn it off.
   Change its password after the first sign-in (File > People with access) or delete it once you have your own account. */
const SEED = { email: 'testdemo', name: 'Test and demo', role: 'admin', salt: '5awhHITWwCGXY3A9rHRPcw', hash: 'JydJuQRJ4WnfGltwe2tEhvYoT7w45Rgy4Vg3E4HUa-fJ0IPAzg6MBUE_pjrn9Sfn7e5Iy_ILi2JFmJfj9U4u2Q' };
function seedDemo(auth, cfg) {
  if (!cfg || cfg.mode !== 'local' || !cfg.seedDemo || Object.keys(auth.users).length) return false;
  auth.users[SEED.email] = { name: SEED.name, role: SEED.role, salt: SEED.salt, hash: SEED.hash, created: new Date().toISOString(), seeded: true }; auth._save(); return true;
}
module.exports = { seedDemo, SEED };
