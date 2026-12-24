# OpenKin

Ein kleines Programm für die Familienforschung. Es läuft im Browser auf Mac, Windows, iPhone und iPad.

- Stammbaum öffnen und sichern (GEDCOM, zum Beispiel aus Ahnenblatt, auch als `.bak`, wenn GEDCOM darin steckt)
- Vorfahren und Nachkommen ansehen, Personen suchen
- Personen, Fotos, Quellen und offene Fragen erfassen, KI-Bilder kennzeichnen
- Aktuellen Stand mit allen Fotos als Datei sichern und per Ziehen und Ablegen wieder laden
- Lücken und unstimmige Jahreszahlen finden

## Wo liegen die Daten?

Nur im Browser auf deinem Gerät. Das Programm hat keinen Server und schickt keine Familiendaten ab.
Eine Sicherheitsregel in `index.html` (Content Security Policy) lässt nur Verbindungen zur eigenen Adresse zu.

- Jedes Gerät hat seinen eigenen Stand. Zum Weitergeben sicherst du eine Datei und schickst sie weiter.
- Der Browser kann seinen Speicher löschen. Sichere deshalb nach jeder Änderung eine Datei.
- Andere Seiten unter derselben Adresse (`name.github.io`) können technisch auf denselben Speicher zugreifen.
- Echte Familiendaten gehören nicht in dieses Repository. `.gitignore` sperrt GEDCOM- und Ahnenblatt-Dateien.

## Entwickeln

Das Programm braucht keine Pakete und keinen Build.

```bash
npm start   # http://localhost:8137
npm test
```

Die Beispielfamilie ist frei erfunden. Ihre 20 Porträts sind mit KI (Google Gemini) erzeugt, zeigen keine echten Personen und sind im Programm als KI-Bild gekennzeichnet.

## Lizenz

Der Code steht unter der [MIT-Lizenz](LICENSE). Die Schrift Familjen Grotesk steht unter der [SIL Open Font License](schrift/OFL.txt).
