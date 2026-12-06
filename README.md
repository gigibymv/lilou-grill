# Lilou Grill

Commandez du maquereau, de la carpe, des saucisses ou des brochettes. Suivez la préparation en ligne, puis retirez votre commande au comptoir.

## Lancer la démo

Node.js 24 ou plus récent est requis.

```sh
npm ci
npm run build
npm start
```

Ouvrez le menu sur `http://localhost:3000/`. Les photos, les portions et les prix sont indicatifs.

- À la confirmation d’une commande, le nom complet et le numéro de téléphone permettent de créer un compte et d’y enregistrer la commande. Le statut de chaque commande se met à jour dans `/mon-compte`. Le client peut définir un mot de passe pour se reconnecter sur un autre appareil. Si le numéro saisi appartient déjà à un compte, le client choisit de se connecter ou de commander en invité : la commande invitée garde le téléphone et son lien de suivi privé, sans être ajoutée au compte existant. Les nouveaux numéros doivent respecter le format de leur pays ; les comptes existants gardent leur accès.
- `/equipe` permet de modifier le menu et de traiter les commandes. Le mot de passe de démo est `LilouDemo2026!`.

Pour modifier l’interface avec rechargement automatique, laissez le serveur tourner et lancez `npm run dev` dans un second terminal. Vite transmet par défaut les appels API au port 3000. Pour utiliser un autre port, réglez `VITE_API_TARGET`. Lancez `npm test` pour vérifier l’API.

## Mettre le restaurant en ligne

Définissez `DEMO=false`, `ADMIN_PASSWORD` (12 caractères minimum) et `PICKUP_ADDRESS`. Sous HTTPS, activez `SECURE_COOKIE=true`. Le serveur écoute par défaut sur `0.0.0.0:3000`. Réglez `HOST` ou `PORT` si nécessaire.

Pour demander le paiement Orange Money avant la préparation, définissez `ORANGE_MONEY_NUMBER` avec le numéro qui reçoit les transferts, au format `+237` suivi de neuf chiffres. Le client copie le numéro dans le suivi de sa commande et transmet la référence du transfert. Dans `/equipe`, vérifiez la référence et le montant dans Orange Money avant de cliquer sur **Valider le paiement**. Si le client n’a pas transmis de référence ou s’est trompé, saisissez celle que vous avez vérifiée avec **Saisir la référence vérifiée** : elle remplace celle du client. Après l’annulation d’une commande payée, effectuez le remboursement dans Orange Money, puis cliquez sur **Consigner le remboursement** ; le client voit l’état et la commande ne peut plus être réactivée. Aucun paiement ni remboursement n’est automatique. Sans cette variable, les nouvelles commandes sont payables au comptoir.

Avec `DEMO=true`, définissez `ORANGE_MONEY_NUMBER="+237 000 000 000"` pour essayer le parcours avec une référence fictive. Le mode démo affiche toujours ce numéro fictif lorsque le paiement est activé.

Le catalogue, les commandes et les comptes sont enregistrés dans SQLite. Choisissez un `DB_PATH` distinct de celui de la démo sur un volume persistant et sauvegardé. Le chemin par défaut est `data/lilou.sqlite`.

Une nouvelle base en mode réel démarre avec un menu vide. Dans l’espace équipe, ajoutez des plats ou des accompagnements, leurs portions et leurs prix en F CFA. Vous pouvez choisir une photo depuis votre appareil ou renseigner le lien direct d’une image. L’application compresse les photos choisies sur l’appareil et les enregistre avec le produit dans SQLite ou D1.

## Cloudflare Workers Free et D1

Le Worker sert l’interface et l’API. D1 stocke les commandes et les comptes. Un Durable Object effectue le hachage des mots de passe avec les mêmes paramètres que le serveur Node et limite les tentatives de connexion.

Pour tester localement, mettez un mot de passe de test dans `.dev.vars` sous le nom `ADMIN_PASSWORD`, puis lancez ces commandes. Le Worker accepte 6 caractères minimum quand `DEMO=true`. Hors démonstration, utilisez au moins 12 caractères.

```sh
npm ci
npm run build
npx wrangler d1 migrations apply DB --local
node cloudflare/demo-sql.mjs > /tmp/lilou-demo.sql
npx wrangler d1 execute DB --local --file /tmp/lilou-demo.sql
npm run cloudflare:dev
```

Pour vérifier une base de démonstration locale, lancez `npm run cloudflare:smoke` avec `LILOU_WORKER_URL=http://localhost:8787` et `LILOU_LOCAL_ADMIN_PASSWORD` réglé sur le mot de passe de test. Le script crée des commandes et des comptes de test.

Pour le déploiement, associez `DB` à une base D1 de votre compte et appliquez les migrations avec `npx wrangler d1 migrations apply DB --remote` avant de déployer le Worker. La migration `0006_orange_money.sql` ajoute les champs de paiement après la migration de réactivation des commandes, puis `0007_guest_checkout_and_refunds.sql` ajoute le suivi des commandes invitées, de l’origine de la référence et des remboursements consignés. En mode démo, importez le menu d’exemple avec `npx wrangler d1 execute DB --remote --file /tmp/lilou-demo.sql`. Configurez `ADMIN_PASSWORD` comme secret Cloudflare et renseignez `PICKUP_ADDRESS` avant de passer `DEMO` à `false`. Sur le Worker de production, définissez `ORANGE_MONEY_NUMBER` avec le numéro réel lorsque le catalogue est prêt à recevoir de vraies commandes. Une nouvelle base D1 démarre sans commandes ni comptes.
