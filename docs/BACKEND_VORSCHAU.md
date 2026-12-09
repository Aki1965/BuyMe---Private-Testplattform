# BuyMe Backend-Vorschau · Anmeldung, Profil und Testangebot

## Testen

Im Netlify-Deploy-Preview `/backend-preview.html` öffnen. Bei geschützter Vorschau zuerst mit dem Netlify-Teamkonto anmelden. Danach in BuyMe mit E-Mail-Adresse und Passwort eines bereits bestätigten Kontos aus **BuyMe Test** anmelden. Die Vorschauseite registriert selbst keine Konten. Ein bestehender bestätigter Supabase-Login kann verwendet werden. Die Vorschau enthält keine Kauf- oder Zahlungsfunktion.

Beim ersten Login erstellt die Serverfunktion über die Supabase-Datenbank die Verknüpfung in `buyme_private.accounts` und das Profil in `public.bm_profiles`. Wenn ein Name schon im bisherigen eigenen Testprofil steht, wird er beim ersten Anlegen übernommen. Sonst erscheint „BuyMe-Mitglied“. Wiederholte Anmeldungen überschreiben das Profil nicht. Der Browser liest über seine Supabase-Sitzung nur das eigene Profil. Das Tablet-Angebot für 49,90 € kommt aus `public.bm_catalog_offers` und ist unabhängig vom Login sichtbar.

## Dateien und Veröffentlichung

| Aktion | Datei |
|---|---|
| Anlegen | `backend-preview.html`, `css/backend-preview.css`, `js/backend-preview.js` |
| Anlegen | `netlify/functions/backend-profile.mjs` |
| Anlegen | `supabase/migrations/20261209201213_buyme_preview_profile_catalog.sql` |
| Anlegen | `tests/backend-profile.test.mjs`, `docs/BACKEND_VORSCHAU.md` |
| Aktualisieren | `scripts/build.mjs`, `scripts/check.mjs` |

Die Dateien in denselben GitHub-Zweig übernehmen. Netlify verwendet die vorhandene Konfiguration mit `npm run build`, Ausgabe `dist` und Funktionen in `netlify/functions`. Der Netlify-Deploy-Preview baut den GitHub-Stand automatisch. Zusätzliche Netlify-Umgebungsvariablen oder manuelle Datei-Uploads sind für diesen festen BuyMe-Teststand unnötig. Die Funktion gibt ausschließlich den öffentlichen Publishable Key des Testprojekts an den Browser. Ein Supabase-Secret oder `service_role`-Key ist hier nicht erforderlich. Der Funktionshandler ist auf den Netlify-Kontext `deploy-preview` beschränkt.

## SQL-Reihenfolge

1. Das bereits eingerichtete Kernschema und die bestehende Tabelle `buyme_test_profiles` müssen vorhanden sein.
2. Wenn die neue Migration im Zielprojekt noch nicht angewendet wurde, im Supabase-Projekt **BuyMe Test** das vollständige Skript `20261209201213_buyme_preview_profile_catalog.sql` einmal ausführen. Die SQL-Datei enthält sowohl die Profilfunktion als auch das fiktive Tablet-Angebot. Netlify führt SQL-Dateien nicht aus. Das vorhandene Kernschema wird nicht erneut ausgeführt.
3. Das Skript ist vorgesehen für das vorhandene BuyMe-Testprojekt. Für eine völlig neue Datenbank zuerst die Basismigration und das zuvor bereitgestellte Kernschema einspielen. Der ältere Rechnungsentwurf ist für diese Vorschau keine Voraussetzung. Die Datumspräfixe lokaler Migrationsdateien und die Registrierung durch einen entfernten Migrationsdienst können sich unterscheiden. Vor einem pauschalen Push aller Migrationen die tatsächliche Historie abgleichen.

## Abnahme

1. Direkt nach Öffnen erscheint „BuyMe Testangebot · Tablet“ für 49,90 €. Falls keine Zeile veröffentlicht ist, zeigt die Seite eine Meldung anstelle eines Ersatzangebots.
2. Mit einem bestätigten Supabase-Testkonto anmelden. „Mein Profil“ zeigt Name und E-Mail. Abmelden blendet die Profildaten aus.
3. In einem zweiten Browser dasselbe Konto benutzen und das gleiche Profil sehen. Ein anderes Konto sieht seine eigene Zeile. Gesperrte Konten dürfen keine neue Profilzeile erhalten. Diese Prüfung betrifft die Vorschauseite. Der bisherige lokale Marktplatz und sein Admin-Cockpit werden in dieser Etappe nicht auf Supabase umgeschaltet.
