# Pulse Launcher — v0.7

Launcher de jeux pour Windows.

## Ce qu'il fait

- **Nouveau look (v0.6)** : barre d'icônes, recherche en haut (Ctrl+K), grande image du jeu en accueil, cartes « Continuer à jouer », filtres en pastilles, effets verre dépoli.

- **Détecte tout seul** tes jeux **Steam, Epic Games, Xbox, Ubisoft Connect, EA App, Rockstar, Battle.net, Riot Games et GOG**.
  Seules les plateformes où tu as des jeux apparaissent dans la barre de gauche.
- **Écran de démarrage** avec le logo Pulse animé.
- **Accueil** : ton dernier jeu en grand, tes stats rapides, tes jeux récents et tes favoris.
- **Bibliothèque** : recherche (Ctrl+F), tri, taille des jaquettes, filtres par plateforme.
- **Stats** : heures de jeu par semaine, top 5 de tes jeux, séries de jours de jeu et calendrier.
- **Fiche de jeu** : temps de jeu, dernière session, favori, jaquette, renommer, dossier,
  **masquer**, et les **actus et mises à jour** du jeu (récupérées sur Steam).
- **Jeux masqués** : cache un jeu sans le désinstaller. Il reste dans « Jeux masqués » pour le réafficher.
- **Trophées Pulse** : 22 trophées (bronze, argent, or, platine) à débloquer en jouant.
- **Roue « À quoi je joue ? »** : tire un jeu au hasard (option favoris seulement ou jeux peu joués).
- **Thèmes** : Néon, Rouge, Clair ou Perso (tu choisis tes 2 couleurs). Dans Paramètres → Apparence.
- **Fond animé** : l'image du jeu survolé, floutée, en arrière-plan.
- **Sons** au survol, au clic, au lancement d'un jeu et pour les trophées (désactivables, volume réglable).
- **Discord** : tes potes voient « Pulse Launcher — <ton jeu> » sur ton profil.

## Activer Discord (une seule fois)

1. Va sur https://discord.com/developers/applications et clique sur « New Application ».
2. Appelle-la **Pulse Launcher** (c'est ce nom qui s'affiche sur ton profil).
3. Copie l'« Application ID ».
4. Dans Pulse : Paramètres → Discord → colle l'ID et active l'option.
5. Bonus : dans « Rich Presence → Art Assets » de ton application Discord, ajoute `assets/icon.png`
   avec le nom **pulse** pour avoir le logo Pulse sur ton profil.

L'appli Discord doit être ouverte sur le PC (pas seulement dans le navigateur).

## Installer / mettre à jour

- **Mises à jour automatiques** : Pulse vérifie au démarrage (puis toutes les 4 h) s'il existe une nouvelle version
  sur GitHub, la télécharge et propose de redémarrer (bouton en haut de la fenêtre).
- **Première installation** : télécharge le Setup depuis https://github.com/ethan77340/pulse-launcher/releases/latest
- Fabrication manuelle (si besoin) : `CREER-L-INSTALLATEUR.bat`.

## Bon à savoir

- **Stats** : elles commencent à se remplir à partir de cette version. Le temps de jeu est suivi
  pour Steam et pour les jeux dont le launcher connaît le .exe (il regarde toutes les 30 s
  quels jeux tournent). Pulse doit être ouvert (ou réduit) pendant que tu joues.
- **Actus** : en anglais la plupart du temps (c'est ce que publient les studios sur Steam).
- **Battle.net / Ubisoft / EA** : le jeu se lance via leur launcher, qui doit être installé.

## Organisation du code

| Fichier | Rôle |
|---|---|
| `main.js` | Le « cerveau » : fenêtres, détection des jeux, lancement, suivi du temps, actus |
| `preload.js` | Le pont entre l'interface et `main.js` |
| `src/index.html`, `src/style.css`, `src/renderer.js` | L'interface |
| `src/splash.html`, `src/splash.css` | L'écran de démarrage animé |
| `src/sounds.js` | Les sons (fabriqués en direct, pas de fichiers audio) |
| `src/icons.js` | Les icônes de l'interface |
| `src/trophies.js` | La liste des trophées et leur calcul |
| `discord.js` | La connexion à Discord |
| `assets/icon.png`, `assets/icon.ico` | Le logo |

Tes données sont dans `%APPDATA%\Pulse Launcher\jeux.json`.
