#!/usr/bin/env node
import { chromium } from 'playwright';

const BASE_URL = process.env.BASE_URL || 'https://devforge-esp.jeser.app';
const USERNAME = 'admin@devforge.local';
const PASSWORD = 'Admin123!';

const PAGES_TO_CHECK = [
  '/',
  '/accueil',
  '/connexion',
  '/appareils',
  '/appareils/flash',
  '/appareils/composants',
  '/catalogue',
  '/projets',
  '/lab',
  '/admin',
  '/admin/wifi',
  '/admin/mqtt',
  '/admin/reglages',
  '/admin/comptes',
  '/admin/firmwares',
  '/admin/home-assistant',
  '/admin/catalogue',
];

async function crawlLinks() {
  const browser = await chromium.launch({ headless: true });
  const context = await browser.newContext();
  const page = await context.newPage();

  console.log('🔐 Connexion...');
  await page.goto(`${BASE_URL}/connexion`);
  await page.fill('input[type="email"]', USERNAME);
  await page.fill('input[type="password"]', PASSWORD);
  await page.click('button[type="submit"]');
  await page.waitForURL(/\/(accueil|flotte|projets|lab|admin)/, { timeout: 5000 }).catch(() => {});

  const allLinks = new Set();
  const brokenLinks = [];
  const checkedUrls = new Set();

  for (const pagePath of PAGES_TO_CHECK) {
    const url = `${BASE_URL}${pagePath}`;
    console.log(`\n📄 Crawl ${pagePath}...`);
    
    try {
      const response = await page.goto(url, { waitUntil: 'networkidle', timeout: 10000 });
      
      if (response && response.status() !== 200) {
        console.log(`  ❌ ${response.status()} ${pagePath}`);
        brokenLinks.push({ page: pagePath, link: pagePath, status: response.status() });
        continue;
      }

      // Attendre un peu pour le JS
      await page.waitForTimeout(500);

      // Extraire tous les liens
      const links = await page.evaluate(() => {
        const anchors = Array.from(document.querySelectorAll('a[href]'));
        return anchors
          .map(a => a.getAttribute('href'))
          .filter(href => href && !href.startsWith('mailto:') && !href.startsWith('tel:'));
      });

      for (const link of links) {
        // Normaliser le lien
        let fullUrl;
        try {
          fullUrl = new URL(link, BASE_URL).href;
        } catch {
          continue;
        }

        // Ignorer les liens externes et les ancres
        if (!fullUrl.startsWith(BASE_URL) || fullUrl.includes('#')) {
          continue;
        }

        allLinks.add(fullUrl);
      }

      console.log(`  ✓ ${links.length} liens trouvés`);
    } catch (err) {
      console.log(`  ⚠️  Erreur: ${err.message}`);
    }
  }

  // Vérifier chaque lien unique
  console.log(`\n🔍 Vérification de ${allLinks.size} liens uniques...`);
  
  for (const link of Array.from(allLinks).sort()) {
    if (checkedUrls.has(link)) continue;
    checkedUrls.add(link);

    const path = link.replace(BASE_URL, '');
    
    try {
      const response = await page.goto(link, { waitUntil: 'domcontentloaded', timeout: 5000 });
      
      if (response && response.status() === 404) {
        console.log(`❌ 404: ${path}`);
        brokenLinks.push({ page: 'multiple', link: path, status: 404 });
      } else if (response && response.status() >= 400) {
        console.log(`⚠️  ${response.status()}: ${path}`);
        brokenLinks.push({ page: 'multiple', link: path, status: response.status() });
      }
    } catch (err) {
      console.log(`⚠️  Erreur ${path}: ${err.message}`);
    }
  }

  await browser.close();

  // Rapport
  console.log('\n' + '='.repeat(60));
  console.log('📊 RAPPORT CRAWL');
  console.log('='.repeat(60));
  console.log(`Pages crawlées: ${PAGES_TO_CHECK.length}`);
  console.log(`Liens trouvés: ${allLinks.size}`);
  console.log(`Liens cassés: ${brokenLinks.length}`);
  
  if (brokenLinks.length > 0) {
    console.log('\n❌ LIENS CASSÉS:');
    brokenLinks.forEach(({ page, link, status }) => {
      console.log(`  ${status} ${link} (trouvé sur: ${page})`);
    });
  } else {
    console.log('\n✅ Aucun lien cassé trouvé!');
  }

  return brokenLinks.length === 0 ? 0 : 1;
}

crawlLinks()
  .then(exitCode => process.exit(exitCode))
  .catch(err => {
    console.error('Erreur fatale:', err);
    process.exit(1);
  });
