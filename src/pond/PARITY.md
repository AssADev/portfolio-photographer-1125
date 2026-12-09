# Jardin ↔ étang : comportements validés et code partagé

Le jardin (`src/garden`) est la référence : un comportement validé là-bas doit se retrouver sur l'étang
(`src/pond`), lu au même endroit plutôt que recopié.

## Déjà partagé

| Quoi | Où |
| --- | --- |
| Saisons, ordre, vie par saison | `garden/seasons.ts` |
| Fleurs semées : durée de vie (26–38 s), fermeture (2,2 s), la plus ancienne part plus tôt | `garden/sowing.ts` (`SOWN`) |
| Moteur de rendu, GPU | `garden/Renderer.ts`, `garden/gpu.ts` |
| Types et utilitaires TSL | `garden/shared.ts` |
| Givre de l'écran | `garden/post/Frost.ts` |
| Éventails (géométrie des feuilles), atlas d'insectes | `garden/world/fan.ts`, `garden/world/atlases.ts` |
| Saison et nuit choisies par le visiteur | store `$garden` (`season`, `dusk`), boutons `GardenControls` |
| Durée du passage jour ↔ nuit | `garden/dusk.ts` (`DUSK_TIME`) |
| Étalonnage (et sa nuit : désaturée, bleutée) | `garden/dusk.ts` (`graded`), réglé par chacun |
| Lucioles : clignotement, couleur chaude | `garden/dusk.ts` (`fireflyGlow`, `FIREFLY_LIGHT`) |
| Lucioles posées qui respirent | `garden/dusk.ts` (`RESTING_RHYTHM`, `restingGlow`) |
| Lumière des lucioles sur la scène (l'étang : au cinquième) | `garden/dusk.ts` (`glowsOf`) |

## Encore recopié

| Quoi | Jardin | Étang |
| --- | --- | --- |
| `between`, `onScreen` | `garden/world/Fauna.ts` | `pond/Flora.ts`, `pond/PondFauna.ts` |

## Écarts

Aucun connu.

- Passage jour ↔ nuit : 2,6 s pour les deux (`DUSK_TIME` dans `garden/dusk.ts`).
- `prefers-reduced-motion` : respecté par les deux. Saison et nuit changent d'un coup ; le pointeur ne fait rien
  pousser (et sur l'étang, pas de ronds dans l'eau au clic).
- Semis en glissant : 20 cm au jardin, 12 cm sur l'étang. Ce n'est pas un écart : à l'écran, cela fait environ 48 px et
  63 px, l'étang étant vu de plus près (1 px vaut environ 4,2 mm au jardin, 1,9 mm sur l'étang). Sur l'étang, l'écart
  de 20 cm entre deux plantes (`SPROUT.apart`) décide de toute façon.
