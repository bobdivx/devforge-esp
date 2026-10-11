-- Désactiver compte démo admin@devforge.local en production (faille sécurité)
UPDATE users SET disabled = 1 WHERE email = 'admin@devforge.local';
