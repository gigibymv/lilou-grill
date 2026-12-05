# Lilou Grill

Application de commande de poissons braisés et de grillades avec retrait au comptoir et paiement sur place. Le catalogue, les commandes, les comptes clients et les sessions sont stockés dans SQLite.

## Démarrer la démonstration

Avec Node.js 24 ou plus récent, installez les dépendances, compilez l’interface et lancez le serveur.

```sh
npm ci
npm run build
npm start
```

Le menu est disponible sur `http://localhost:3000/`. L’espace équipe est disponible sur `/equipe`, avec le mot de passe de démonstration `LilouDemo2026!`. Le menu de démonstration propose du maquereau braisé, de la carpe braisée, des saucisses grillées et des brochettes grillées. Les photos, les portions et les prix sont illustratifs.

L’espace client se trouve sur `/mon-compte`. Les commandes passées après connexion sont enregistrées dans l’historique du compte. Les commandes invitées peuvent y être ajoutées en collant leur lien de suivi. Le compte est accessible avec son adresse e-mail et son mot de passe. La démonstration ne prévoit pas d’envoi d’e-mails ni de réinitialisation du mot de passe.

Pour travailler sur l’interface avec rechargement automatique, laissez le serveur Node tourner et démarrez `npm run dev` dans un second terminal. Vite redirige les appels API vers le port 3000 par défaut. Configurez `VITE_API_TARGET` si le serveur utilise un autre port. Lancez `npm test` pour vérifier l’API.

## Préparer le catalogue réel

Définissez `DEMO=false`, le secret `ADMIN_PASSWORD` (12 caractères minimum) et l’adresse de retrait `PICKUP_ADDRESS` dans l’environnement du serveur. Utilisez un `DB_PATH` distinct de celui de la démonstration, sur un volume persistant et sauvegardé. Le chemin par défaut est `data/lilou.sqlite`. Une base neuve en mode réel démarre avec un catalogue vide.

Dans l’espace équipe, ajoutez les produits, les portions, les prix en XOF, les promotions et les photos. Une photo peut être fournie par URL ou sous forme de chemin vers une image incluse dans `public/images`. Derrière un point d’accès HTTPS, activez `SECURE_COOKIE=true` pour les sessions client et équipe. Le serveur écoute sur `0.0.0.0:3000` par défaut. `HOST` et `PORT` permettent de régler l’écoute.
