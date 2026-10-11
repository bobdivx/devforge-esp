#!/usr/bin/env node

const BASE_URL = process.env.BASE_URL || 'https://devforge-esp.jeser.app';

const PAGES_TO_CHECK = [
  '/',
  '/accueil',
  '/connexion',
  '/appareils',
  '/appareils/flash',
  '/appareils/composants',
  '/appareils/flash',
  '/appareils/fiche',
  '/catalogue',
  '/projets',
  '/projets/nouveau',
  '/lab',
  '/admin',
  '/admin/wifi',
  '/admin/mqtt',
  '/admin/reglages',
  '/admin/comptes',
  '/admin/firmwares',
  '/admin/home-assistant',
  '/admin/catalogue',
  '/demarrage',
  '/inscription',
];

async function checkPage(path) {
  const url = `${BASE_URL}${path}`;
  try {
    const response = await fetch(url, {
      method: 'HEAD',
      headers: { 'User-Agent': 'DevForge-LinkChecker/1.0' },
    });
    return { path, status: response.status, ok: response.ok };
  } catch (err) {
    return { path, status: 0, ok: false, error: err.message };
  }
}

async function main() {
  console.log(`🔍 Vérification des liens sur ${BASE_URL}\n`);
  
  const results = await Promise.all(PAGES_TO_CHECK.map(checkPage));
  
  const broken = results.filter(r => !r.ok || r.status === 404);
  const working = results.filter(r => r.ok && r.status !== 404);
  
  console.log('✅ Pages OK:');
  working.forEach(({ path, status }) => {
    console.log(`  ${status} ${path}`);
  });
  
  if (broken.length > 0) {
    console.log('\n❌ Pages cassées:');
    broken.forEach(({ path, status, error }) => {
      console.log(`  ${status || 'ERR'} ${path}${error ? ` (${error})` : ''}`);
    });
  }
  
  console.log(`\n📊 Total: ${working.length} OK, ${broken.length} cassées`);
  
  return broken.length === 0 ? 0 : 1;
}

main()
  .then(exitCode => process.exit(exitCode))
  .catch(err => {
    console.error('Erreur:', err);
    process.exit(1);
  });
