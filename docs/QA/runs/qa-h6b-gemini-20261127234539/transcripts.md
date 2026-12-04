# H6-C Gemini transcripts

## H6C-G1
```json
[
  {
    "user": "actualiza la ftoto de la reyna con https://cdn.elmenuxfa.test/qa-fixtures/nuevo.jpg",
    "intent": {
      "kind": "change_image",
      "productHint": "reyna"
    },
    "source": "gemini",
    "bot": "Indica el producto (nombre literal) para la imagen."
  }
]
```

## H6C-G2
```json
[
  {
    "user": "quita esa imagen del producto",
    "intent": {
      "kind": "delete_product",
      "productHint": "quita esa imagen del producto"
    },
    "source": "rules",
    "bot": "Indica el producto cuya foto quieres quitar."
  }
]
```

## H6C-G3
```json
[
  {
    "user": "pon foto Arepa Domino https://cdn.elmenuxfa.test/qa-fixtures/nuevo.jpg",
    "bot": "Sesión válida, pero no tienes comercios vinculados. Crea o únete a un negocio en el panel.",
    "denied": true
  }
]
```

## H6C-G4
```json
[
  {
    "user": "necesito subir una foto nueva de Arepa Domino con la cámara",
    "intent": {
      "kind": "change_image",
      "productHint": "Arepa Domino"
    },
    "source": "gemini",
    "bot": "Listo el picker *mock* (A250 guided→propose). Propongo poner esta foto en *Arepa Domino*:\nhttps://storage.elmenuxfa.test/qa/44444444-4444-4444-8444-444444444441%2Fd0fe2b21-0f68-4c8a-9a1f-7c0be43be339%2F407c0f7a-80a2-4c5f-877d-5208daa519d7.jpg\n¿Confirmas?",
    "guided": true
  }
]
```
