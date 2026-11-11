# Maquettes fixes — refonte « Le fil au jardin »

Maquettes HTML statiques (pas le site final), rendues en images dans `rendus/`.

| Fichier | Contenu |
|---|---|
| `le-fil.html`, `herbier.html` | Premières pistes d'accueil |
| `gazon.html` → `gazon-v3.html` | Accueil « Le fil au jardin », itérations (v3 = retenue) |
| `gazon-crepuscule.html` | Accueil, ambiance crépuscule |
| `gazon-mobile.html` | Accueil mobile (390 px) |
| `menu.html`, `contact.html` | Panneaux Menu (+) et Contact |
| `404.html` | 404 « Pas encore développée » |
| `projet.html` | Page projet, mise en page générée depuis l'ordre des images |

`lawn.jpg` est une herbe provisoire tirée d'une photo (elle sera en 3D).

Re-générer les rendus : `node shot.cjs gazon-v3,menu,projet:1440:900:1` depuis ce dossier
(format `nom:largeur:hauteur:échelle`, Playwright requis).
