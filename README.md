# Ordini Amazon Card

Card Lovelace per il registro ordini Amazon. Richiede l'integrazione **Ordini Amazon** (repository `IgorPapusa/Ordini-Amazon`).

## Installazione con HACS
1. HACS → Frontend → menu ⋮ → **Repository personalizzati** → aggiungi questo repository, categoria **Dashboard**.
2. Installa **Ordini Amazon Card**.
3. Aggiungi la risorsa (se HACS non lo fa da solo): `/hacsfiles/ordini-amazon-card/ordini-card.js` (tipo: modulo JavaScript).

## Uso
```yaml
type: custom:igor-ordini-card
title: Ordini Amazon
```
Per la vista a Sezioni aggiungi `grid_options: { columns: full }`.
