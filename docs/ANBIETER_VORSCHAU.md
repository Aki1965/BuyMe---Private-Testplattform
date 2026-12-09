# BuyMe Test · Anbieter, Freigabe und Versand

Im Netlify Deploy Preview `/backend-preview.html` öffnen. Der Hauptmarktplatz derselben Vorschau zeigt **Freigegebene BuyMe-Testangebote**. Testangebote aus Supabase sind dort mit Titel, Anbieter, Preis, Lieferzeit und Versandkosten je Land sichtbar. Die bisherigen, getrennten Demo-Angebote verwenden weiterhin ihren simulierten Checkout.

1. Mit dem bestätigten Supabase-Testkonto anmelden und unter **Anbieterbereich** einen Anbieternamen einreichen.
2. Mit einem getrennten bestätigten Konto für die Angebotsprüfung anmelden. Für dieses Konto muss in BuyMe Test einmalig der eng begrenzte Staff-Zugriff `moderation` eingerichtet werden. Für diese Rolle muss der Nutzer die Zwei-Faktor-Anmeldung mit einer Authenticator-App bestätigen. Das einreichende Konto darf seine Organisation und eigenen Angebote nicht moderieren.
3. Als Moderator den Anbieterantrag freigeben. Auf dem Anbieterkonto **Verwaltung aktualisieren** klicken und **Neues Testangebot** öffnen.
4. Titel, Beschreibung, Artikelpreis, Lieferzeit und Versandtarife für Deutschland und Österreich eintragen. Je Land kann der Verkäufer Liefergebiet ausschließen, 0,00 € oder exakte Kosten hinterlegen. Mindestens ein Land ist erforderlich.
5. Zur Prüfung einreichen. Als Moderator die Verwaltung aktualisieren und die aktuelle Angebotsrevision freigeben oder mit Begründung ablehnen. Nach Freigabe den Hauptmarktplatz öffnen. Bei Bedarf dort **Aktualisieren** wählen.
6. Änderung oder Pause durch den Anbieter nimmt die veröffentlichte Fassung aus dem Katalog. Eine Änderung wird als neue Revision zur Prüfung eingereicht. Ein vorhandener Ablehnungsgrund wird für die zuletzt geprüfte Revision angezeigt.

## Ein anderes Testkonto als Moderator berechtigen

Das zweite Konto zuerst einmal in der BuyMe-Backend-Vorschau anmelden, damit das interne Profil angelegt wird. In Supabase unter **Authentication → Users** die UUID genau dieses bestätigten Testkontos kopieren. Nur im Projekt **BuyMe Test** die UUID innerhalb der Anführungszeichen ersetzen und den folgenden Befehl ausführen:

```sql
insert into buyme_private.staff_permissions(account_id, permission)
select a.id, 'moderation'
from buyme_private.accounts a
join auth.users u on u.id = a.auth_user_id
where u.id = 'UUID-DES-GETRENNTEN-TESTKONTOS'::uuid
  and u.email_confirmed_at is not null and a.status = 'active'
on conflict do nothing
returning permission;
```

Diese Berechtigung gibt keine Rechte zur Buchhaltung oder Kontolöschung. Auf der Vorschauseite danach **Verwaltung aktualisieren**, **Zwei-Faktor-Anmeldung öffnen** und den Code der Authenticator-App bestätigen. Die Datenbank prüft die Rolle, den zweiten Faktor und die Trennung der beiden Konten selbst. Die App vergibt keine Moderatorrechte.

## Technischer Stand

Der Marktplatz liest die öffentliche, zeitlich begrenzte Projektion `bm_catalog_offers`. Die serverseitige Supabase-Funktion `bm_preview_offer_workflow` verwaltet Anbieteranträge, Angebotspreise, Versandtarife, Revisionen und Moderationsereignisse. Freigabe und Veröffentlichung werden atomar gespeichert. Die privaten zugrunde liegenden Tabellen sind für Browserzugriffe gesperrt. Der Browser verwendet weiterhin ausschließlich die öffentliche BuyMe-Testkonfiguration.

Die Zusatzmigration setzt das Kernschema und die Profilvorschau voraus. Im neuen Bereich sind Checkout, Zahlungsanbindung und Cashback-Buchung noch nicht enthalten.
