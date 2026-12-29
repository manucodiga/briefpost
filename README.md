# Briefpost

Private Briefpost fotografieren, kategorisieren und als To-do-Liste abarbeiten. Eine kleine Web-App (PWA) fürs iPhone, im gleichen Stil wie [Milchbuch](https://github.com/manucodiga/milchbuch).

- **Kein Backend, keine Datenbank auf einem Server, kein Konto.** Briefe und Fotos liegen nur auf dem Gerät (IndexedDB) und funktionieren offline.
- **Offen-Liste:** Alles, was «zu erledigen» und nicht abgehakt ist, sortiert nach Frist (überfällig, nächste 7 Tage, später, ohne Frist).
- **Erfassen:** mehrseitige Briefe fotografieren oder PDFs (z. B. aus Mails) im Original anhängen; Absender, Betreff, Kategorie, To-do, Frist, Notiz.
- **Archiv:** alle Briefe durchsuchen und filtern; Brief als PDF teilen.
- **Backup:** JSON-Datei über das Teilen-Menü, z. B. in Proton Drive.

## Installieren

Seite in Safari öffnen → Teilen → «Zum Home-Bildschirm». Ausführliche Anleitung in der App unter «?» bzw. in [hilfe.html](hilfe.html).

## Technik

Statische Dateien (HTML, CSS, JavaScript), Service Worker für Offline-Betrieb. PDF-Erzeugung mit [jsPDF](https://github.com/parallax/jsPDF) und [pdf-lib](https://github.com/Hopding/pdf-lib), beide MIT-lizenziert und im Ordner `vendor/` mitgeliefert.

Lizenz: MIT
