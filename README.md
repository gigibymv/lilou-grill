# Lilou Grill

Commandez du maquereau, de la carpe, des saucisses ou des brochettes. Suivez la préparation en ligne, puis retirez et payez votre commande au comptoir.

## Lancer la démo

Node.js 24 ou plus récent est requis.

```sh
npm ci
npm run build
npm start
```

Ouvrez le menu sur `http://localhost:3000/`. Les photos, les portions et les prix sont indicatifs.

- `/mon-compte` affiche les commandes passées après connexion. On peut y ajouter une commande passée sans compte en collant le lien de suivi. La démo ne gère ni l’envoi d’e-mails ni la réinitialisation du mot de passe.
- `/equipe` permet de modifier le menu et de traiter les commandes. Le mot de passe de démo est `LilouDemo2026!`.

Pour modifier l’interface avec rechargement automatique, laissez le serveur tourner et lancez `npm run dev` dans un second terminal. Vite transmet par défaut les appels API au port 3000. Pour utiliser un autre port, réglez `VITE_API_TARGET`. Lancez `npm test` pour vérifier l’API.

## Mettre le restaurant en ligne

Définissez `DEMO=false`, `ADMIN_PASSWORD` (12 caractères minimum) et `PICKUP_ADDRESS`. Sous HTTPS, activez `SECURE_COOKIE=true`. Le serveur écoute par défaut sur `0.0.0.0:3000`. Réglez `HOST` ou `PORT` si nécessaire.

Le catalogue, les commandes et les comptes sont enregistrés dans SQLite. Choisissez un `DB_PATH` distinct de celui de la démo sur un volume persistant et sauvegardé. Le chemin par défaut est `data/lilou.sqlite`.

Une nouvelle base en mode réel démarre avec un menu vide. Ajoutez les plats, les portions et les prix en F CFA dans l’espace équipe. Pour les photos, utilisez une URL ou le chemin d’une image incluse dans `public/images`.
